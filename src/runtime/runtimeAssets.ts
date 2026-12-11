import {
	normalizePath,
	requestUrl,
	type App,
	type PluginManifest,
	type RequestUrlResponse,
} from "obsidian";
import {
	DEFAULT_PACKAGES,
	PLUGIN_RUNTIME_FOLDER,
	PYODIDE_CDN_BASE,
	PYODIDE_VERSION,
	RUNTIME_BUNDLE_VERSION,
	type CodeBatSettings,
	type RuntimeSource,
} from "../constants";
import { OFFLINE_WHEELS, wheelFor } from "./offlineWheels";
import type { RuffAssets } from "../ide/ruff";
import {
	LOCK_FILE,
	pythonVersionOf,
	runtimeFileNames,
	type PyodideLock,
} from "../core/runtimePlan";
import { RuntimeCache } from "./cache";

export interface RuntimeHost {
	app: App;
	manifest: PluginManifest;
	settings: CodeBatSettings;
}

export interface ProgressUpdate {
	phase: "resolving" | "downloading" | "ready";
	message: string;
	receivedBytes: number;
	totalBytes: number;
	fileIndex: number;
	fileCount: number;
}

export interface RuntimeFile {
	name: string;
	bytes: ArrayBuffer;
}

export interface PreparedRuntime {
	files: RuntimeFile[];
	totalBytes: number;
	downloadedBytes: number;
	sourceLabel: string;
	pythonVersion: string | null;
}

export interface RuntimeEstimate {
	source: RuntimeSource;
	sourceLabel: string;
	totalBytes: number;
	exact: boolean;
}

/**
 * Measured size of the pinned Pyodide build plus the ML stack (numpy, pandas,
 * matplotlib, scipy, scikit-learn, statsmodels, sympy, Pillow, pytest, click
 * and mypy), their dependencies and Black's pure-Python wheels. Shown before
 * the first download so the consent dialog does not need the network.
 */
export const APPROXIMATE_RUNTIME_BYTES = 231_724_785;

const RUFF_BASE = "https://cdn.jsdelivr.net/npm/@astral-sh/ruff-wasm-web@0.17.7/";
const RUFF_FILES = [
	{
		name: "ruff_wasm_bg.wasm",
		sha256: "7742fbaba5c0c703848fddaa6252909fe40c70f4143baf155bcb65817973a3e4",
		bytes: 10_233_297,
	},
	{
		name: "ruff_wasm.js",
		sha256: "8a90aec3c47c6d0b06a0930d2ff7be0b584e15fc7c09768f74717fc8b5103d0e",
		bytes: 26_641,
	},
] as const;

type RuffFile = (typeof RUFF_FILES)[number];

function ruffFile(name: string): RuffFile | null {
	return RUFF_FILES.find((file) => file.name === name) ?? null;
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function parseLock(bytes: ArrayBuffer): PyodideLock {
	const parsed = JSON.parse(new TextDecoder().decode(bytes)) as PyodideLock;
	if (!parsed || typeof parsed !== "object" || !parsed.packages) {
		throw new Error("This is not a valid Pyodide lock file.");
	}
	return parsed;
}

function withTimeout<T>(promise: Promise<T>, milliseconds: number, message: string): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		const timer = window.setTimeout(() => reject(new Error(message)), milliseconds);
		promise.then(
			(value) => {
				window.clearTimeout(timer);
				resolve(value);
			},
			(error: unknown) => {
				window.clearTimeout(timer);
				reject(error instanceof Error ? error : new Error(String(error)));
			},
		);
	});
}

export class RuntimeAssets {
	private cache = new RuntimeCache();

	constructor(private host: RuntimeHost) {}

	private get app(): App {
		return this.host.app;
	}

	private get settings(): CodeBatSettings {
		return this.host.settings;
	}

	cdnBase(): string {
		const base = (this.settings.cdnBaseUrl || PYODIDE_CDN_BASE).trim();
		return base.endsWith("/") ? base : `${base}/`;
	}

	sourceLabel(): string {
		switch (this.settings.runtimeSource) {
			case "plugin": {
				const dir = this.pluginRuntimeDir();
				return dir ? `the plugin's ${PLUGIN_RUNTIME_FOLDER}/ folder` : "the plugin folder";
			}
			case "local":
				return this.settings.localRuntimePath.trim() || "the local runtime folder";
			default:
				return this.cdnBase();
		}
	}

	private pluginRuntimeDir(): string | null {
		const dir = this.host.manifest.dir;
		return dir ? normalizePath(`${dir}/${PLUGIN_RUNTIME_FOLDER}`) : null;
	}

	private sourceKey(): string {
		if (this.settings.runtimeSource === "cdn") return `cdn:${this.cdnBase()}`;
		if (this.settings.runtimeSource === "local") return `local:${this.settings.localRuntimePath}`;
		return "plugin";
	}

	private cacheKey(name: string): string {
		return `${PYODIDE_VERSION}:${this.sourceKey()}:${name}`;
	}

	private async readLocalFile(name: string): Promise<ArrayBuffer | null> {
		let path: string | null = null;
		if (this.settings.runtimeSource === "plugin") {
			const dir = this.pluginRuntimeDir();
			path = dir ? normalizePath(`${dir}/${name}`) : null;
		} else if (this.settings.runtimeSource === "local") {
			const root = this.settings.localRuntimePath.trim();
			path = root ? normalizePath(`${root}/${name}`) : null;
		}
		if (!path) return null;
		try {
			const binary = await this.app.vault.adapter.readBinary(path);
			return binary;
		} catch {
			return null;
		}
	}

	private async localFileSize(name: string): Promise<number | null> {
		let path: string | null = null;
		if (this.settings.runtimeSource === "plugin") {
			const dir = this.pluginRuntimeDir();
			path = dir ? normalizePath(`${dir}/${name}`) : null;
		} else if (this.settings.runtimeSource === "local") {
			const root = this.settings.localRuntimePath.trim();
			path = root ? normalizePath(`${root}/${name}`) : null;
		}
		if (!path) return null;
		try {
			return (await this.app.vault.adapter.stat(path))?.size ?? null;
		} catch {
			return null;
		}
	}

	/**
	 * Obsidian's requestUrl, not fetch: it works in the app even where the page
	 * CSP blocks fetch to another origin. It cannot stream, so the callback
	 * reports the size once the file is complete.
	 */
	private assetUrl(name: string): string {
		const wheel = wheelFor(name);
		if (wheel) return wheel.url;
		if (ruffFile(name)) return `${RUFF_BASE}${name}`;
		return `${this.cdnBase()}${name}`;
	}

	private async download(
		url: string,
		onProgress: (received: number, total: number) => void,
	): Promise<ArrayBuffer> {
		let response: RequestUrlResponse;
		try {
			response = await withTimeout(
				requestUrl({ url, method: "GET", throw: false }),
				180_000,
				`Timed out downloading ${url}.`,
			);
		} catch (error) {
			const detail = error instanceof Error ? error.message : String(error);
			throw new Error(`Could not download ${url} (${detail}).`);
		}
		if (response.status >= 400) {
			throw new Error(`Could not download ${url} (HTTP ${response.status}).`);
		}
		const bytes = response.arrayBuffer;
		onProgress(bytes.byteLength, bytes.byteLength);
		return bytes;
	}

	private async remoteSize(url: string): Promise<number | null> {
		try {
			const response = await withTimeout(
				requestUrl({ url, method: "HEAD", throw: false }),
				15_000,
				`Timed out checking ${url}.`,
			);
			if (response.status >= 400) return null;
			const length = Number(response.headers["content-length"] ?? 0);
			return Number.isFinite(length) && length > 0 ? length : null;
		} catch {
			return null;
		}
	}

	private async readLock(): Promise<{ lock: PyodideLock; bytes: ArrayBuffer; fromCache: boolean }> {
		const cached = await this.cache.get(this.cacheKey(LOCK_FILE));
		if (cached) return { lock: parseLock(cached), bytes: cached, fromCache: true };

		if (this.settings.runtimeSource !== "cdn") {
			const local = await this.readLocalFile(LOCK_FILE);
			if (!local) {
				throw new Error(
					`${this.sourceLabel()} does not contain ${LOCK_FILE}. Point CodeBat at a Pyodide "full" build, or choose the download option in settings.`,
				);
			}
			return { lock: parseLock(local), bytes: local, fromCache: false };
		}

		const bytes = await this.download(`${this.cdnBase()}${LOCK_FILE}`, () => {});
		await this.cache.put(this.cacheKey(LOCK_FILE), bytes);
		return { lock: parseLock(bytes), bytes, fromCache: false };
	}

	/** Size and source for the consent dialog, without downloading anything. */
	async estimate(): Promise<RuntimeEstimate> {
		const source = this.settings.runtimeSource;
		if (source === "cdn") {
			const meta = await this.cache.getMeta();
			const exact = Boolean(meta && meta.runtimeBuild === RUNTIME_BUNDLE_VERSION);
			return {
				source,
				sourceLabel: this.cdnBase(),
				totalBytes: exact && meta ? meta.bytes : APPROXIMATE_RUNTIME_BYTES,
				exact,
			};
		}

		try {
			const { lock } = await this.readLock();
			const names = [
				...runtimeFileNames(lock, DEFAULT_PACKAGES),
				...OFFLINE_WHEELS.map((wheel) => wheel.fileName),
				...RUFF_FILES.map((file) => file.name),
			];
			const sizes = await Promise.all(names.map((name) => this.localFileSize(name)));
			const known = sizes.filter((size): size is number => typeof size === "number");
			return {
				source,
				sourceLabel: this.sourceLabel(),
				totalBytes: known.reduce((sum, size) => sum + size, 0),
				exact: known.length === names.length,
			};
		} catch {
			return {
				source,
				sourceLabel: this.sourceLabel(),
				totalBytes: APPROXIMATE_RUNTIME_BYTES,
				exact: false,
			};
		}
	}

	async cachedInfo(): Promise<{ files: number; bytes: number } | null> {
		const meta = await this.cache.getMeta();
		if (!meta) return null;
		return { files: meta.files, bytes: meta.bytes };
	}

	async clearCache(): Promise<void> {
		await this.cache.clear();
	}

	/** Everything Python needs, from cache, disk or the network (in that order). */
	async prepare(onProgress: (update: ProgressUpdate) => void): Promise<PreparedRuntime> {
		const source = this.settings.runtimeSource;
		onProgress({
			phase: "resolving",
			message: "Checking the runtime",
			receivedBytes: 0,
			totalBytes: 0,
			fileIndex: 0,
			fileCount: 0,
		});

		const { lock } = await this.readLock();
		const names = [
			...runtimeFileNames(lock, DEFAULT_PACKAGES),
			...OFFLINE_WHEELS.map((wheel) => wheel.fileName),
			...RUFF_FILES.map((file) => file.name),
		];

		const sizes = new Map<string, number | null>();
		if (source === "cdn") {
			await Promise.all(
				names.map(async (name) => {
					const cached = await this.cache.get(this.cacheKey(name));
					if (cached) {
						sizes.set(name, cached.byteLength);
						return;
					}
					const wheel = wheelFor(name);
					sizes.set(name, wheel ? wheel.bytes : await this.remoteSize(`${this.cdnBase()}${name}`));
				}),
			);
		} else {
			await Promise.all(
				names.map(async (name) => sizes.set(name, await this.localFileSize(name))),
			);
		}

		const plannedTotal = [...sizes.values()].reduce<number>((sum, size) => sum + (size ?? 0), 0);

		const files: RuntimeFile[] = [];
		let downloadedBytes = 0;
		let processedBytes = 0;

		for (let index = 0; index < names.length; index++) {
			const name = names[index];
			const wheel = wheelFor(name);
			const ruff = ruffFile(name);
			let bytes: ArrayBuffer | null = null;

			if (source === "cdn") {
				bytes = await this.cache.get(this.cacheKey(name));
			} else {
				bytes = await this.readLocalFile(name);
				if (!bytes && (wheel || ruff)) continue;
				if (!bytes) {
					throw new Error(
						`${this.sourceLabel()} is missing ${name}. CodeBat needs the complete Pyodide "full" build (pyodide.js, pyodide.asm.js, pyodide.asm.wasm, python_stdlib.zip, pyodide-lock.json and the wheels).`,
					);
				}
			}

			if (!bytes) {
				if (source !== "cdn") {
					throw new Error(`${this.sourceLabel()} is missing ${name}.`);
				}
				const url = this.assetUrl(name);
				bytes = await this.download(url, (received) => {
					onProgress({
						phase: "downloading",
						message: name,
						receivedBytes: processedBytes + received,
						totalBytes: plannedTotal,
						fileIndex: index,
						fileCount: names.length,
					});
				});
				downloadedBytes += bytes.byteLength;
				await this.cache.put(this.cacheKey(name), bytes);
			}

			processedBytes += bytes.byteLength;
			// Ruff is used by the UI thread. Its bytes stay in the cache, not
			// in the Python worker's memory.
			if (!ruff) files.push({ name, bytes });
			onProgress({
				phase: "downloading",
				message: name,
				receivedBytes: processedBytes,
				totalBytes: plannedTotal || processedBytes,
				fileIndex: index,
				fileCount: names.length,
			});
		}

		if (source === "cdn" && downloadedBytes > 0) {
			await this.cache.setMeta({
				files: files.length,
				bytes: processedBytes,
				updatedAt: Date.now(),
				runtimeBuild: RUNTIME_BUNDLE_VERSION,
			});
		}

		return {
			files,
			totalBytes: processedBytes,
			downloadedBytes,
			sourceLabel: this.sourceLabel(),
			pythonVersion: pythonVersionOf(lock),
		};
	}

	/** The Ruff glue and wasm live in the same offline cache as Pyodide. */
	async ruffAssets(): Promise<RuffAssets> {
		let glue: ArrayBuffer | null = null;
		let wasm: ArrayBuffer | null = null;
		for (const file of RUFF_FILES) {
			if (this.settings.runtimeSource === "cdn") {
				const cached = await this.cache.get(this.cacheKey(file.name));
				if (cached) {
					if (file.name.endsWith(".wasm")) wasm = cached;
					else glue = cached;
					continue;
				}
			}
			const local = await this.readLocalFile(file.name);
			if (local) {
				if (file.name.endsWith(".wasm")) wasm = local;
				else glue = local;
				continue;
			}
			if (this.settings.runtimeSource !== "cdn") {
				throw new Error(`${this.sourceLabel()} is missing ${file.name}. Run the setup again.`);
			}
			const bytes = await this.download(`${RUFF_BASE}${file.name}`, () => {});
			if (bytes.byteLength !== file.bytes || (await sha256Hex(bytes)) !== file.sha256) {
				throw new Error(`Ruff file ${file.name} failed its integrity check.`);
			}
			await this.cache.put(this.cacheKey(file.name), bytes);
			if (file.name.endsWith(".wasm")) wasm = bytes;
			else glue = bytes;
		}
		if (!glue || !wasm) throw new Error("Ruff is missing from the offline runtime.");
		return { glue: new TextDecoder().decode(glue), wasm };
	}
}
