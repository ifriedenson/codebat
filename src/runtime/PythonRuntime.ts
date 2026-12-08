import pyodideWorkerSource from "virtual:codebat-worker:pyodide";
import { DEFAULT_PACKAGES } from "../constants";
import type { RunStep } from "../core/runPlan";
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
	onDone?: (result: { ok: boolean; stopped: boolean; durationMs: number }) => void;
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
	private listeners = new Set<(snapshot: RuntimeSnapshot) => void>();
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
				packages: [...DEFAULT_PACKAGES],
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
			case "done": {
				const active = this.active;
				this.active = null;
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
		this.disposeWorker();
	}

	async run(steps: RunStep[], callbacks: RunCallbacks): Promise<void> {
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
		this.active = { runId, callbacks };
		this.setState({ phase: "running", message: null });
		worker.postMessage({
			type: "run",
			runId,
			steps: steps.map((step) => ({ label: step.label, code: step.code })),
		});
	}

	stop(): void {
		if (this.state.phase !== "running" && !this.active) return;
		const active = this.active;
		this.active = null;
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
		this.disposeWorker();
		this.listeners.clear();
	}

	private disposeWorker(): void {
		if (this.worker) {
			this.worker.onmessage = null;
			this.worker.onerror = null;
			this.worker.terminate();
			this.worker = null;
		}
	}
}
