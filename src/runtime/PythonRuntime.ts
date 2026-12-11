import pyodideWorkerSource from "virtual:codebat-worker:pyodide";
import { BASE_PACKAGES } from "../constants";
import type { RunStep } from "../core/runPlan";
import type { DebugCommand, DebugEvent } from "../ide/debugger";
import {
	RuntimeAssets,
	type PreparedRuntime,
	type ProgressUpdate,
	type RuntimeHost,
} from "./runtimeAssets";

export type RuntimePhase = "cold" | "preparing" | "ready" | "running" | "stopped" | "error";

export interface RuntimeSnapshot {
	phase: RuntimePhase;
	pythonVersion: string | null;
	pyodideVersion: string | null;
	error: string | null;
	progress: ProgressUpdate | null;
	message: string | null;
}

export interface RunCallbacks {
	onStep?: (label: string) => void;
	onStdout?: (text: string) => void;
	onStderr?: (text: string) => void;
	onResult?: (repr: string) => void;
	onImage?: (dataUrl: string) => void;
	onError?: (message: string, traceback: string | null) => void;
	onTrace?: (trace: string) => void;
	onPause?: (event: DebugEvent) => void;
	onDebugResult?: (result: { stopped?: boolean; error?: string | null }) => void;
	onDone?: (result: { ok: boolean; stopped: boolean; durationMs: number }) => void;
}

export interface RunOptions {
	debug?: boolean;
	live?: boolean;
	breakpoints?: number[];
}

interface PendingCall {
	resolve: (value: unknown) => void;
	reject: (error: Error) => void;
}

function bytesToBase64(bytes: ArrayBuffer): string {
	const view = new Uint8Array(bytes);
	let binary = "";
	const chunk = 0x8000;
	for (let index = 0; index < view.length; index += chunk) {
		binary += String.fromCharCode(...view.subarray(index, index + chunk));
	}
	return btoa(binary);
}

interface InitHook {
	resolve: () => void;
	reject: (error: Error) => void;
}

const INIT_TIMEOUT_MS = 120_000;

export class PythonRuntime {
	readonly assets: RuntimeAssets;

	private worker: Worker | null = null;
	private starting: Promise<void> | null = null;
	private active: { runId: string; callbacks: RunCallbacks } | null = null;
	private initHook: InitHook | null = null;
	private pending = new Map<string, PendingCall>();
	private callChain: Promise<unknown> = Promise.resolve();
	private listeners = new Set<(snapshot: RuntimeSnapshot) => void>();
	private debugControl: Int32Array | null = null;
	private runtimeEpoch = 0;
	private state: RuntimeSnapshot = {
		phase: "cold",
		pythonVersion: null,
		pyodideVersion: null,
		error: null,
		progress: null,
		message: null,
	};

	constructor(host: RuntimeHost) {
		this.assets = new RuntimeAssets(host);
	}

	snapshot(): RuntimeSnapshot {
		return { ...this.state };
	}

	subscribe(listener: (snapshot: RuntimeSnapshot) => void): () => void {
		this.listeners.add(listener);
		listener(this.snapshot());
		return () => this.listeners.delete(listener);
	}

	/** Changes whenever the worker is replaced, so cached vault copies expire. */
	epoch(): number {
		return this.runtimeEpoch;
	}

	private setState(patch: Partial<RuntimeSnapshot>): void {
		this.state = { ...this.state, ...patch };
		for (const listener of this.listeners) listener(this.snapshot());
	}

	async ensureStarted(onProgress?: (update: ProgressUpdate) => void): Promise<void> {
		if (this.state.phase === "ready" || this.state.phase === "running") return;
		if (this.starting) return this.starting;
		this.starting = this.start(onProgress).finally(() => {
			this.starting = null;
		});
		return this.starting;
	}

	private createWorker(): Worker {
		const blob = new Blob([pyodideWorkerSource], { type: "text/javascript" });
		const url = URL.createObjectURL(blob);
		try {
			return new Worker(url);
		} finally {
			URL.revokeObjectURL(url);
		}
	}

	private async start(onProgress?: (update: ProgressUpdate) => void): Promise<void> {
		this.runtimeEpoch += 1;
		this.setState({ phase: "preparing", error: null, progress: null, message: "Preparing Python" });

		let prepared: PreparedRuntime;
		try {
			prepared = await this.assets.prepare((update) => {
				this.setState({ progress: update, message: update.message });
				onProgress?.(update);
			});
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.setState({ phase: "error", error: message, progress: null });
			throw error;
		}

		this.setState({ progress: null, message: "Starting the Python interpreter" });

		const worker = this.createWorker();
		this.worker = worker;
		worker.onmessage = (event: MessageEvent) => this.handleMessage(event.data as Record<string, unknown>);
		worker.onerror = (event: ErrorEvent) => {
			this.failRun(event.message || "The Python worker crashed.");
		};

		const ready = new Promise<void>((resolve, reject) => {
			this.initHook = { resolve, reject };
		});

		const timer = window.setTimeout(() => {
			if (this.initHook) {
				this.initHook.reject(new Error("Python did not start within two minutes."));
				this.initHook = null;
				this.disposeWorker();
			}
		}, INIT_TIMEOUT_MS);

		const buffers = prepared.files.map((file) => file.bytes);
		worker.postMessage(
			{
				type: "init",
				files: prepared.files.map((file) => [file.name, file.bytes]),
				packages: [...BASE_PACKAGES],
			},
			buffers,
		);

		try {
			await ready;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.setState({ phase: "error", error: message, message: null });
			this.disposeWorker();
			throw error;
		} finally {
			window.clearTimeout(timer);
		}

		this.setState({ phase: "ready", message: null, error: null });
	}

	private handleMessage(message: Record<string, unknown>): void {
		switch (message.type) {
			case "ready": {
				this.setState({
					phase: "ready",
					pythonVersion: String(message.pythonVersion ?? ""),
					pyodideVersion: String(message.pyodideVersion ?? ""),
					message: null,
					error: null,
				});
				const hook = this.initHook;
				this.initHook = null;
				hook?.resolve();
				return;
			}
			case "init-error": {
				const error = new Error(String(message.message ?? "Python failed to start."));
				const hook = this.initHook;
				this.initHook = null;
				hook?.reject(error);
				return;
			}
			case "status": {
				this.setState({ message: String(message.message ?? "") });
				return;
			}
			case "step":
				this.active?.callbacks.onStep?.(String(message.label ?? ""));
				return;
			case "stdout":
				this.active?.callbacks.onStdout?.(String(message.text ?? ""));
				return;
			case "stderr":
				this.active?.callbacks.onStderr?.(String(message.text ?? ""));
				return;
			case "result":
				this.active?.callbacks.onResult?.(String(message.repr ?? ""));
				return;
			case "image":
				this.active?.callbacks.onImage?.(String(message.data ?? ""));
				return;
			case "error": {
				const text = String(message.message ?? "Python error");
				this.active?.callbacks.onError?.(text, text);
				return;
			}
			case "trace":
				this.active?.callbacks.onTrace?.(String(message.trace ?? ""));
				return;
			case "debug-pause":
				this.active?.callbacks.onPause?.(message.event as DebugEvent);
				return;
			case "debug-result": {
				let result: { stopped?: boolean; error?: string | null } = {};
				try {
					result = typeof message.result === "string" ? JSON.parse(message.result) : {};
				} catch {
					result = {};
				}
				this.active?.callbacks.onDebugResult?.(result);
				return;
			}
			case "response": {
				const requestId = String(message.requestId ?? "");
				const pending = this.pending.get(requestId);
				if (!pending) return;
				this.pending.delete(requestId);
				if (!message.ok) {
					pending.reject(new Error(String(message.error ?? "Python failed to answer.")));
					return;
				}
				const text = String(message.value ?? "null");
				try {
					pending.resolve(JSON.parse(text) as unknown);
				} catch {
					pending.resolve(text);
				}
				return;
			}
			case "done": {
				const active = this.active;
				this.active = null;
				this.debugControl = null;
				this.setState({ phase: "ready" });
				active?.callbacks.onDone?.({
					ok: Boolean(message.ok),
					stopped: false,
					durationMs: Number(message.durationMs ?? 0),
				});
				return;
			}
			default:
				return;
		}
	}

	private failRun(message: string): void {
		const active = this.active;
		this.active = null;
		this.setState({ phase: "error", error: message, message: null });
		active?.callbacks.onError?.(message, null);
		active?.callbacks.onDone?.({ ok: false, stopped: false, durationMs: 0 });
		if (this.initHook) {
			const hook = this.initHook;
			this.initHook = null;
			hook.reject(new Error(message));
		}
		this.rejectPending(message);
		this.disposeWorker();
	}

	private rejectPending(message: string): void {
		for (const call of this.pending.values()) call.reject(new Error(message));
		this.pending.clear();
	}

	/**
	 * One kernel operation. Calls are serialised so two panels cannot send
	 * Python work at the same time. Requires a ready interpreter: a panel must
	 * never start a download the user has not agreed to.
	 */
	request<T = unknown>(op: string, payload: unknown = {}): Promise<T> {
		if (!this.worker || this.state.phase !== "ready") {
			return Promise.reject(new Error("Python is not running. Set up the runtime first."));
		}
		const task = (): Promise<T> =>
			new Promise<T>((resolve, reject) => {
				const requestId = `call-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
				this.pending.set(requestId, {
					resolve: resolve as (value: unknown) => void,
					reject,
				});
				this.worker?.postMessage({ type: "call", requestId, op, payload });
			});
		const next = this.callChain.then(task, task);
		this.callChain = next.then(
			() => undefined,
			() => undefined,
		);
		return next;
	}

	/** Copy vault files into /vault inside Python (bounded by the caller). */
	async syncVault(root: string, files: Array<{ path: string; bytes: ArrayBuffer }>): Promise<number> {
		const payload = files.map((file) => ({
			path: root ? `${root}/${file.path}` : file.path,
			base64: bytesToBase64(file.bytes),
		}));
		const result = await this.request<{ written?: number; error?: string }>("vault.sync", { files: payload });
		if (result && typeof result.error === "string") throw new Error(result.error);
		return result?.written ?? 0;
	}

	async installPackages(names: string[]): Promise<unknown> {
		await this.request("packages.load", { names: ["micropip"] });
		return this.request("packages.install", { names });
	}

	async installWheel(fileName: string, bytes: ArrayBuffer): Promise<unknown> {
		const safe = fileName.replace(/[^A-Za-z0-9._-]/g, "_");
		await this.request("packages.load", { names: ["micropip"] });
		return this.request("packages.install", {
			wheel: bytesToBase64(bytes),
			wheelPath: `/tmp/codebat-wheels/${safe}`,
		});
	}

	async run(steps: RunStep[], callbacks: RunCallbacks, options: RunOptions = {}): Promise<void> {
		if (this.active) {
			callbacks.onError?.("A run is already in progress. Press Stop first.", null);
			callbacks.onDone?.({ ok: false, stopped: false, durationMs: 0 });
			return;
		}

		if (!this.worker || this.state.phase !== "ready") {
			try {
				await this.ensureStarted();
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				callbacks.onError?.(message, null);
				callbacks.onDone?.({ ok: false, stopped: false, durationMs: 0 });
				return;
			}
		}

		const worker = this.worker;
		if (!worker) {
			callbacks.onError?.("Python is not available.", null);
			callbacks.onDone?.({ ok: false, stopped: false, durationMs: 0 });
			return;
		}

		const runId = `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
		const control = options.live ? new SharedArrayBuffer(16) : undefined;
		this.debugControl = control ? new Int32Array(control) : null;
		this.active = { runId, callbacks };
		this.setState({ phase: "running", message: null });
		worker.postMessage({
			type: "run",
			runId,
			steps: steps.map((step) => ({ label: step.label, code: step.code })),
			debug: options.debug === true,
			live: options.live === true,
			breakpoints: options.debug ? (options.breakpoints ?? []) : [],
			control,
		});
	}

	/** Send a step command to the blocked worker. */
	debugCommand(command: DebugCommand): void {
		const control = this.debugControl;
		if (!control) return;
		const commands: Record<DebugCommand, number> = {
			continue: 0,
			over: 1,
			into: 2,
			out: 3,
			stop: 4,
		};
		Atomics.store(control, 1, commands[command]);
		Atomics.store(control, 0, 1);
		Atomics.notify(control, 0);
	}

	stop(): void {
		if (this.state.phase !== "running" && !this.active) return;
		const active = this.active;
		this.active = null;
		this.debugControl = null;
		this.rejectPending("Python was stopped.");
		this.disposeWorker();
		this.setState({ phase: "stopped", message: null, error: null });
		active?.callbacks.onDone?.({ ok: false, stopped: true, durationMs: 0 });
	}

	async restart(): Promise<void> {
		this.disposeWorker();
		this.setState({ phase: "cold", error: null, message: null });
		await this.ensureStarted();
	}

	async clearCache(): Promise<void> {
		await this.assets.clearCache();
	}

	dispose(): void {
		this.active = null;
		this.rejectPending("Python was shut down.");
		this.disposeWorker();
		this.listeners.clear();
	}

	private disposeWorker(): void {
		this.debugControl = null;
		if (this.worker) {
			this.worker.onmessage = null;
			this.worker.onerror = null;
			this.worker.terminate();
			this.worker = null;
		}
	}
}
