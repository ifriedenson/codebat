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
 * as an argument to a Python function defined once by the bootstrap.
 */
import { DEFAULT_PACKAGES, VIRTUAL_RUNTIME_BASE } from "../constants";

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
}

type IncomingMessage = InitMessage | RunMessage;

interface PyodideApi {
	version?: string;
	runPython(code: string): unknown;
	runPythonAsync(code: string): Promise<unknown>;
	loadPackage(packages: string[], options?: { messageCallback?: (text: string) => void }): Promise<void>;
	setStdout(options: { batched: (text: string) => void }): void;
	setStderr(options: { batched: (text: string) => void }): void;
	globals: { get(name: string): unknown };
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

const BOOTSTRAP = `
import sys
import __main__

_codebat_globals = __main__.__dict__

def _codebat_run(source, filename):
    # The final expression becomes an assignment to a private name, and the
    # whole tree runs once with exec. Its repr is the value a REPL would show.
    import ast
    tree = ast.parse(source, filename=filename)
    captured = False
    if tree.body and isinstance(tree.body[-1], ast.Expr):
        last = tree.body.pop()
        tree.body.append(
            ast.Assign(
                targets=[ast.Name(id="_codebat_last_value", ctx=ast.Store())],
                value=last.value,
            )
        )
        captured = True
    ast.fix_missing_locations(tree)
    _codebat_globals.pop("_codebat_last_value", None)
    exec(compile(tree, filename, "exec"), _codebat_globals)
    if captured and "_codebat_last_value" in _codebat_globals:
        return repr(_codebat_globals["_codebat_last_value"])
    return None

def _codebat_figures():
    if "matplotlib" not in sys.modules:
        return []
    try:
        import base64
        import io
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        images = []
        for number in plt.get_fignums():
            figure = plt.figure(number)
            buffer = io.BytesIO()
            figure.savefig(buffer, format="png", bbox_inches="tight", dpi=110)
            images.append(base64.b64encode(buffer.getvalue()).decode("ascii"))
        plt.close("all")
        return images
    except Exception:
        return []

def _codebat_python_version():
    return sys.version.split()[0]

# Pyodide's default matplotlib backend draws into the page's DOM, which a
# worker does not have. Agg renders to a buffer we can turn into a PNG.
try:
    import os
    os.environ["MPLBACKEND"] = "Agg"
    import matplotlib
    matplotlib.use("Agg", force=True)
except Exception:
    pass
`;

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

	await pyodide.loadPackage(message.packages.length > 0 ? message.packages : [...DEFAULT_PACKAGES], {
		messageCallback: (text: string) => post({ type: "status", message: text }),
	});

	await pyodide.runPythonAsync(BOOTSTRAP);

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

async function runRequest(message: RunMessage): Promise<void> {
	if (!pyodide) {
		post({ type: "error", message: "Python is not running.", runId: message.runId });
		post({ type: "done", ok: false, durationMs: 0, runId: message.runId });
		return;
	}

	const startedAt = Date.now();
	let ok = true;

	try {
		for (const step of message.steps) {
			post({ type: "step", label: step.label, runId: message.runId });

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
		post({ type: "done", ok, durationMs: Date.now() - startedAt, runId: message.runId });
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
	}
};
