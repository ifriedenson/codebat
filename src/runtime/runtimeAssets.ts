import { normalizePath, requestUrl, type App, type PluginManifest } from "obsidian";
import {
	DEFAULT_PACKAGES,
	PLUGIN_RUNTIME_FOLDER,
	PYODIDE_CDN_BASE,
	PYODIDE_VERSION,
	type CodeBatSettings,
	type RuntimeSource,
} from "../constants";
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
 * Measured size of the pinned Pyodide build plus numpy, pandas and matplotlib
 * and their dependencies. Shown before the first download so the consent dialog
 * does not need to touch the network.
 */
export const APPROXIMATE_RUNTIME_BYTES = 74_940_963;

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
			(error) => {
				window.clearTimeout(timer);
				reject(error);
			},
		);
	});
}

function concatenate(chunks: Uint8Array[], total: number): ArrayBuffer {
	const out = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		out.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return out.buffer;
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
	 * Prefer a streaming fetch (it gives a real progress bar) and fall back to
	 * Obsidian's requestUrl, which bypasses CORS when the CSP forbids it.
	 */
	private async download(
		url: string,
		onProgress: (received: number, total: number) => void,
	): Promise<ArrayBuffer> {
		try {
			const response = await withTimeout(
				fetch(url, { cache: "no-store" }),
				60_000,
				`Timed out connecting to ${url}.`,
			);
			if (!response.ok) throw new Error(`HTTP ${response.status}`);
			if (!response.body) {
				const buffer = await response.arrayBuffer();
				onProgress(buffer.byteLength, buffer.byteLength);
				return buffer;
			}
			const totalHeader = Number(response.headers.get("content-length") ?? 0);
			const reader = response.body.getReader();
			const chunks: Uint8Array[] = [];
			let received = 0;
			for (;;) {
				const { done, value } = await reader.read();
				if (done) break;
				if (value) {
					chunks.push(value);
					received += value.byteLength;
					onProgress(received, totalHeader);
				}
			}
			return concatenate(chunks, received);
		} catch (error) {
			try {
				const response = await withTimeout(
					requestUrl({ url, method: "GET", throw: false }),
					180_000,
					`Timed out downloading ${url}.`,
				);
				if (response.status >= 400) {
					throw new Error(`HTTP ${response.status}`);
				}
				onProgress(response.arrayBuffer.byteLength, response.arrayBuffer.byteLength);
				return response.arrayBuffer;
			} catch (fallbackError) {
				const detail = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
				const first = error instanceof Error ? error.message : String(error);
				throw new Error(`Could not download ${url} (${first}; ${detail}).`);
			}
		}
	}

	private async remoteSize(url: string): Promise<number | null> {
		try {
			const response = await withTimeout(
				fetch(url, { method: "HEAD" }),
				15_000,
				`Timed out checking ${url}.`,
			);
			if (!response.ok) return null;
			const length = Number(response.headers.get("content-length") ?? 0);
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
			return {
				source,
				sourceLabel: this.cdnBase(),
				totalBytes: meta?.bytes ?? APPROXIMATE_RUNTIME_BYTES,
				exact: Boolean(meta),
			};
		}

		try {
			const { lock } = await this.readLock();
			const names = runtimeFileNames(lock, DEFAULT_PACKAGES);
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
		const names = runtimeFileNames(lock, DEFAULT_PACKAGES);

		const sizes = new Map<string, number | null>();
		if (source === "cdn") {
			await Promise.all(
				names.map(async (name) => {
					const cached = await this.cache.get(this.cacheKey(name));
					sizes.set(name, cached ? cached.byteLength : await this.remoteSize(`${this.cdnBase()}${name}`));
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
			let bytes: ArrayBuffer | null = null;

			if (source === "cdn") {
				bytes = await this.cache.get(this.cacheKey(name));
			} else {
				bytes = await this.readLocalFile(name);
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
				bytes = await this.download(`${this.cdnBase()}${name}`, (received) => {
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
			files.push({ name, bytes });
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
}
