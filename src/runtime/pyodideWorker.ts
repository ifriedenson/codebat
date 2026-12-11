/**
 * Python runs here, off the UI thread, so a runaway loop can be killed with
 * Worker.terminate() and the editor stays responsive.
 *
 * Pyodide normally fetches its own files. Every request it makes is intercepted
 * and answered from the files the plugin already collected (cache, local folder
 * or a consented one-time download), which is what makes CodeBat work offline.
 *
 * The Pyodide loader is a classic script that expects the global scope. It is
 * started with importScripts from a blob URL, which is the same thing a script
 * tag does, and needs no eval. User code never reaches JavaScript: it is passed
 * as an argument to the kernel's Python function.
 */
import { BASE_PACKAGES, VIRTUAL_RUNTIME_BASE } from "../constants";
import { KERNEL_SOURCE } from "../py/kernel";
import { BLACK_WHEELS, EXTRA_WHEELS, OFFLINE_WHEELS, type OfflineWheel } from "./offlineWheels";

interface WorkerScope {
	postMessage(message: unknown, transfer?: Transferable[]): void;
	onmessage: ((event: MessageEvent) => void) | null;
	fetch: typeof fetch;
	importScripts?: (...urls: string[]) => void;
}

interface InitMessage {
	type: "init";
	files: Array<[string, ArrayBuffer]>;
	packages: string[];
}

interface RunMessage {
	type: "run";
	runId: string;
	steps: Array<{ label: string; code: string }>;
	debug?: boolean;
	live?: boolean;
	breakpoints?: number[];
	control?: SharedArrayBuffer;
}

interface CallMessage {
	type: "call";
	requestId: string;
	op: string;
	payload: unknown;
}

type IncomingMessage = InitMessage | RunMessage | CallMessage;

interface PyodideApi {
	version?: string;
	runPython(code: string): unknown;
	runPythonAsync(code: string): Promise<unknown>;
	loadPackage(
		packages: string[],
		options?: { messageCallback?: (text: string) => void; checkIntegrity?: boolean },
	): Promise<void>;
	loadPackagesFromImports(
		code: string,
		options?: { messageCallback?: (text: string) => void },
	): Promise<void>;
	setStdout(options: { batched: (text: string) => void }): void;
	setStderr(options: { batched: (text: string) => void }): void;
	globals: {
		get(name: string): unknown;
		set(name: string, value: unknown): void;
	};
	FS: {
		mkdirTree(path: string): void;
		writeFile(path: string, data: Uint8Array): void;
	};
}

interface PythonCallable {
	(...args: unknown[]): unknown;
	destroy?: () => void;
}

/**
 * Electron can expose Node's `process` inside a worker. Pyodide decides it is
 * running under Node when it sees one and then tries `import("node:url")`,
 * which fails in a worker. Hide the global so Pyodide takes its web path.
 */
function hideNodeProcess(): void {
	const host = self as unknown as { process?: { browser?: boolean } };
	try {
		if (host.process && typeof host.process === "object") {
			try {
				host.process.browser = true;
			} catch {
				// frozen process object; the defineProperty below is the real fix
			}
			try {
				Object.defineProperty(self, "process", {
					value: undefined,
					configurable: true,
					writable: true,
				});
			} catch {
				// not configurable: process.browser is the fallback
			}
		}
	} catch {
		// nothing else to try
	}
}

hideNodeProcess();

const scope = self as unknown as WorkerScope;
const filesByName = new Map<string, Uint8Array>();
const scriptUrls = new Map<string, string>();
const realImportScripts = scope.importScripts?.bind(scope);

let pyodide: PyodideApi | null = null;
let runSource: PythonCallable | null = null;
let listFigures: PythonCallable | null = null;
let busy = false;
let blackInstalled = false;
let mypyDepsInstalled = false;
const extraWheelsInstalled = new Set<string>();
let debugControl: Int32Array | null = null;
const loadedPackages = new Set<string>();

function post(message: unknown): void {
	scope.postMessage(message);
}

function fileNameFromUrl(url: string): string {
	const clean = url.split("#")[0].split("?")[0];
	const slash = clean.lastIndexOf("/");
	return decodeURIComponent(slash === -1 ? clean : clean.slice(slash + 1));
}

function contentTypeFor(name: string): string {
	if (name.endsWith(".wasm")) return "application/wasm";
	if (name.endsWith(".json")) return "application/json";
	if (name.endsWith(".js")) return "text/javascript";
	if (name.endsWith(".zip")) return "application/zip";
	return "application/octet-stream";
}

/** A blob URL for one runtime file, so it can be loaded as a script. */
function scriptUrlFor(name: string): string {
	const existing = scriptUrls.get(name);
	if (existing) return existing;
	const bytes = filesByName.get(name);
	if (!bytes) throw new Error(`CodeBat's runtime is missing ${name}.`);
	const url = URL.createObjectURL(new Blob([bytes], { type: "text/javascript" }));
	scriptUrls.set(name, url);
	return url;
}

function runClassicScript(name: string): void {
	if (!realImportScripts) {
		throw new Error("This browser does not let a worker load the Python runtime.");
	}
	realImportScripts(scriptUrlFor(name));
}

function installFileServing(): void {
	const realFetch = scope.fetch.bind(scope);

	scope.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
		const url =
			typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
		if (url.startsWith(VIRTUAL_RUNTIME_BASE)) {
			const name = fileNameFromUrl(url);
			const bytes = filesByName.get(name);
			if (!bytes) throw new Error(`CodeBat's runtime is missing ${name}.`);
			return new Response(bytes, {
				status: 200,
				headers: {
					"Content-Type": contentTypeFor(name),
					"Content-Length": String(bytes.byteLength),
				},
			});
		}
		return realFetch(input, init);
	};

	// The classic loader asks for pyodide.asm.js through importScripts. Point
	// that at a blob URL built from memory instead of the network.
	scope.importScripts = (...urls: string[]): void => {
		for (const url of urls) runClassicScript(fileNameFromUrl(url));
	};
}

function asStringArray(value: unknown): string[] {
	if (!value) return [];
	const proxy = value as { toJs?: () => unknown; destroy?: () => void };
	try {
		const js = typeof proxy.toJs === "function" ? proxy.toJs() : value;
		return Array.from(js as ArrayLike<unknown>).map((item) => String(item));
	} finally {
		if (typeof proxy.destroy === "function") proxy.destroy();
	}
}

function release(value: unknown): void {
	const proxy = value as { destroy?: () => void } | null;
	if (proxy && typeof proxy.destroy === "function") proxy.destroy();
}

/** Run one kernel operation. Payload values travel as globals, never as code. */
async function callKernel(op: string, payload: unknown): Promise<string> {
	if (!pyodide) throw new Error("Python is not running.");
	pyodide.globals.set("_codebat_op_value", op);
	pyodide.globals.set("_codebat_payload_value", JSON.stringify(payload ?? {}));
	const result = await pyodide.runPythonAsync(
		"_codebat_api_async(_codebat_op_value, _codebat_payload_value)",
	);
	const text = result === undefined || result === null ? "null" : String(result);
	release(result);
	return text;
}

async function loadFromImports(code: string): Promise<void> {
	if (!pyodide) return;
	if (/\b(seaborn|openpyxl)\b/.test(code)) {
		const wanted = EXTRA_WHEELS.filter((wheel) => !extraWheelsInstalled.has(wheel.name));
		if (wanted.length > 0) {
			await installPureWheels(wanted);
			for (const wheel of wanted) extraWheelsInstalled.add(wheel.name);
		}
	}
	try {
		await pyodide.loadPackagesFromImports(code);
	} catch {
		// An import of the user's own module is not a package. The import
		// statement itself will fail with Python's own message if it is wrong.
	}
}

/**
 * Pure-Python wheels are unzipped into a private site folder and that folder
 * is added to sys.path. It needs no installer, no dependency resolver and no
 * network; importlib.metadata still sees the .dist-info records.
 */
async function installPureWheels(wheels: readonly OfflineWheel[]): Promise<void> {
	if (!pyodide) throw new Error("Python is not running.");
	const missing = wheels.filter((wheel) => !filesByName.has(wheel.fileName));
	if (missing.length > 0) {
		throw new Error("The runtime cache is missing a formatter wheel. Set up the runtime again.");
	}

	const directory = "/tmp/codebat-offline-wheels";
	try {
		pyodide.FS.mkdirTree(directory);
	} catch {
		// already there from an earlier install in this worker
	}
	for (const wheel of wheels) {
		const bytes = filesByName.get(wheel.fileName);
		if (bytes) pyodide.FS.writeFile(`${directory}/${wheel.fileName}`, bytes);
	}
	pyodide.globals.set(
		"_codebat_wheel_paths",
		wheels.map((wheel) => `${directory}/${wheel.fileName}`),
	);
	await pyodide.runPythonAsync(`def _codebat_unpack(paths):
    import os, sys, zipfile
    site = "${directory}/site"
    os.makedirs(site, exist_ok=True)
    for path in paths:
        with zipfile.ZipFile(path) as archive:
            archive.extractall(site)
    if site not in sys.path:
        sys.path.insert(0, site)
_codebat_unpack(list(_codebat_wheel_paths))
del _codebat_unpack
del _codebat_wheel_paths
`);
}

async function installBlack(): Promise<void> {
	if (blackInstalled) return;
	if (!pyodide) throw new Error("Python is not running.");
	if (!loadedPackages.has("click")) {
		await pyodide.loadPackage(["click"], {
			messageCallback: (text: string) => post({ type: "status", message: text }),
		});
		loadedPackages.add("click");
	}
	await installPureWheels(BLACK_WHEELS);
	blackInstalled = true;
}

async function installMypyDeps(): Promise<void> {
	if (mypyDepsInstalled) return;
	await installPureWheels(
		OFFLINE_WHEELS.filter(
			(wheel) => wheel.name === "typing_extensions" || wheel.name === "mypy_extensions",
		),
	);
	mypyDepsInstalled = true;
}

async function initialise(message: InitMessage): Promise<void> {
	for (const url of scriptUrls.values()) URL.revokeObjectURL(url);
	scriptUrls.clear();
	filesByName.clear();
	for (const [name, bytes] of message.files) filesByName.set(name, new Uint8Array(bytes));

	for (const required of [
		"pyodide.js",
		"pyodide.asm.js",
		"pyodide.asm.wasm",
		"python_stdlib.zip",
		"pyodide-lock.json",
	]) {
		if (!filesByName.has(required)) throw new Error(`CodeBat's runtime is missing ${required}.`);
	}

	installFileServing();

	// Loads the classic Pyodide loader into the worker's global scope.
	runClassicScript("pyodide.js");

	const host = self as unknown as {
		loadPyodide?: (options: { indexURL: string }) => Promise<PyodideApi>;
	};
	const loadPyodide = host.loadPyodide;
	if (typeof loadPyodide !== "function") {
		throw new Error("The Pyodide loader did not expose loadPyodide().");
	}

	const started = await loadPyodide({ indexURL: VIRTUAL_RUNTIME_BASE });
	if (!started) throw new Error("Pyodide did not start.");
	pyodide = started;

	pyodide.setStdout({ batched: (text: string) => post({ type: "stdout", text }) });
	pyodide.setStderr({ batched: (text: string) => post({ type: "stderr", text }) });

	await pyodide.loadPackage([...BASE_PACKAGES], {
		messageCallback: (text: string) => post({ type: "status", message: text }),
	});
	for (const name of BASE_PACKAGES) loadedPackages.add(name);

	await pyodide.runPythonAsync(KERNEL_SOURCE);

	const runner = pyodide.globals.get("_codebat_run");
	if (typeof runner !== "function") {
		throw new Error("CodeBat's Python bootstrap did not define _codebat_run().");
	}
	runSource = runner as PythonCallable;

	const figures = pyodide.globals.get("_codebat_figures");
	if (typeof figures !== "function") {
		throw new Error("CodeBat's Python bootstrap did not define _codebat_figures().");
	}
	listFigures = figures as PythonCallable;

	const pythonVersion = String(pyodide.runPython("_codebat_python_version()"));

	post({
		type: "ready",
		pyodideVersion: String(pyodide.version ?? ""),
		pythonVersion,
	});
}

async function runRequest(message: RunMessage): Promise<void> {
	if (!pyodide) {
		post({ type: "error", message: "Python is not running.", runId: message.runId });
		post({ type: "done", ok: false, durationMs: 0, runId: message.runId });
		return;
	}

	busy = true;
	const startedAt = Date.now();
	let ok = true;

	try {
		if (message.debug && message.live) {
			if (!message.control) throw new Error("The live debugger has no control buffer.");
			debugControl = new Int32Array(message.control);
			const pause = (payload: string): string => {
				if (!debugControl) return "stop";
				Atomics.store(debugControl, 0, 0);
				post({ type: "debug-pause", event: JSON.parse(payload), runId: message.runId });
				const result = Atomics.wait(debugControl, 0, 0, 10 * 60 * 1000);
				if (result === "timed-out") return "stop";
				const commands = ["continue", "over", "into", "out", "stop"];
				return commands[Atomics.load(debugControl, 1)] ?? "continue";
			};
			pyodide.globals.set("_codebat_debug_pause_js", pause);
			post({ type: "step", label: "Debugging the live run", runId: message.runId });
			const source = message.steps.map((step) => step.code).join("\n");
			await loadFromImports(source);
			const text = await callKernel("debug.live", {
				source,
				breakpoints: message.breakpoints ?? [],
			});
			post({ type: "debug-result", result: text, runId: message.runId });
			post({ type: "done", ok: true, durationMs: Date.now() - startedAt, runId: message.runId });
			return;
		}

		if (message.debug) {
			post({ type: "step", label: "Recording the run", runId: message.runId });
			const source = message.steps.map((step) => step.code).join("\n");
			await loadFromImports(source);
			const text = await callKernel("debug.trace", {
				source,
				breakpoints: message.breakpoints ?? [],
			});
			post({ type: "trace", trace: text, runId: message.runId });
			post({ type: "done", ok: true, durationMs: Date.now() - startedAt, runId: message.runId });
			return;
		}

		for (const step of message.steps) {
			post({ type: "step", label: step.label, runId: message.runId });

			// Load any bundled package this code imports from the runtime cache.
			await loadFromImports(step.code);

			// The code goes in as a Python string argument. No JavaScript code
			// is built from it, so nothing here evaluates source.
			if (!runSource) throw new Error("Python is not ready.");
			const result = runSource(step.code, "<codebat>");
			const repr = result === undefined || result === null ? null : String(result);
			release(result);
			// Like a REPL, stay quiet when the last statement has no value.
			if (repr !== null && repr !== "None") {
				post({ type: "result", repr, runId: message.runId });
			}

			if (listFigures) {
				for (const image of asStringArray(listFigures())) {
					post({ type: "image", data: image, runId: message.runId });
				}
			}
		}
	} catch (error) {
		ok = false;
		const messageText = error instanceof Error ? error.message : String(error);
		post({ type: "error", message: messageText, runId: message.runId });
	} finally {
		if (debugControl) {
			debugControl = null;
			try {
				pyodide?.runPython("try:\n    del _codebat_debug_pause_js\nexcept NameError:\n    pass");
			} catch {
				// the worker may be shutting down
			}
		}
		busy = false;
		post({ type: "done", ok, durationMs: Date.now() - startedAt, runId: message.runId });
	}
}

async function callRequest(message: CallMessage): Promise<void> {
	const reply = (body: Record<string, unknown>): void =>
		post({ type: "response", requestId: message.requestId, ...body });

	if (!pyodide) {
		reply({ ok: false, error: "Python is not running." });
		return;
	}
	if (busy) {
		reply({ ok: false, error: "Python is busy. Stop the run first." });
		return;
	}

	busy = true;
	try {
		if (message.op === "packages.load") {
			const names = Array.isArray((message.payload as { names?: unknown }).names)
				? ((message.payload as { names: unknown[] }).names.filter(
						(item): item is string => typeof item === "string",
					))
				: [];
			const lockNames = names.filter(
				(name) => !["black", "mypy", "seaborn", "openpyxl"].includes(name),
			);
			const extra = lockNames.filter((name) => !loadedPackages.has(name));
			if (extra.length > 0) {
				await pyodide.loadPackage(extra, {
					messageCallback: (text: string) => post({ type: "status", message: text }),
				});
				for (const name of extra) loadedPackages.add(name);
			}
			if (names.includes("mypy") && !loadedPackages.has("mypy")) {
				await installMypyDeps();
				await pyodide.loadPackage(["mypy"], {
					messageCallback: (text: string) => post({ type: "status", message: text }),
				});
				loadedPackages.add("mypy");
			}
			if (names.includes("black")) {
				await installBlack();
				loadedPackages.add("black");
			}
			const extras = names.filter((name) => name === "seaborn" || name === "openpyxl");
			if (extras.length > 0) {
				const wanted = EXTRA_WHEELS.filter((wheel) => !extraWheelsInstalled.has(wheel.name));
				if (wanted.length > 0) await installPureWheels(wanted);
				for (const wheel of EXTRA_WHEELS) extraWheelsInstalled.add(wheel.name);
				for (const name of extras) loadedPackages.add(name);
			}
			reply({ ok: true, value: JSON.stringify({ loaded: names }) });
			return;
		}

		const text = await callKernel(message.op, message.payload);
		reply({ ok: true, value: text });
	} catch (error) {
		reply({ ok: false, error: error instanceof Error ? error.message : String(error) });
	} finally {
		busy = false;
	}
}

scope.onmessage = (event: MessageEvent): void => {
	const message = event.data as IncomingMessage;
	if (!message || typeof message !== "object") return;

	if (message.type === "init") {
		initialise(message).catch((error: unknown) => {
			post({
				type: "init-error",
				message: error instanceof Error ? error.message : String(error),
			});
		});
		return;
	}

	if (message.type === "run") {
		void runRequest(message);
		return;
	}

	if (message.type === "call") {
		void callRequest(message);
	}
};
