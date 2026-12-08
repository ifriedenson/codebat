/**
 * Python runs here, off the UI thread, so a runaway loop can be killed with
 * Worker.terminate() and the editor stays responsive.
 *
 * Pyodide normally fetches its own files. Every request it makes is intercepted
 * and answered from the files the plugin already collected (cache, local folder
 * or a consented one-time download), which is what makes CodeBat work offline.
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

/**
 * Electron can expose Node's `process` inside a worker. Pyodide decides it is
 * running under Node when it sees one and then tries `import("node:url")`,
 * which fails in a worker. Hide the global so Pyodide takes its web path.
 */
function hideNodeProcess(): void {
	const globalObject = globalThis as unknown as { process?: { browser?: boolean } };
	try {
		if (globalObject.process && typeof globalObject.process === "object") {
			try {
				globalObject.process.browser = true;
			} catch {
				// frozen process object; the defineProperty below is the real fix
			}
			try {
				Object.defineProperty(globalThis, "process", {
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

let pyodide: PyodideApi | null = null;

interface PyodideApi {
	version?: string;
	runPython(code: string): unknown;
	runPythonAsync(code: string): Promise<unknown>;
	loadPackage(packages: string[], options?: { messageCallback?: (text: string) => void }): Promise<void>;
	setStdout(options: { batched: (text: string) => void }): void;
	setStderr(options: { batched: (text: string) => void }): void;
}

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

function installFileServing(): void {
	const realFetch = scope.fetch.bind(scope) as typeof fetch;

	scope.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
		const url =
			typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url;
		if (url.startsWith(VIRTUAL_RUNTIME_BASE)) {
			const name = fileNameFromUrl(url);
			const bytes = filesByName.get(name);
			if (!bytes) throw new Error(`CodeBat's runtime is missing ${name}.`);
			return new Response(bytes as unknown as BodyInit, {
				status: 200,
				headers: {
					"Content-Type": contentTypeFor(name),
					"Content-Length": String(bytes.byteLength),
				},
			});
		}
		return realFetch(input as RequestInfo, init);
	};

	// The classic Pyodide loader asks for pyodide.asm.js through importScripts.
	// Serve it synchronously from memory instead of the network.
	scope.importScripts = (...urls: string[]): void => {
		for (const url of urls) {
			const name = fileNameFromUrl(url);
			const bytes = filesByName.get(name);
			if (!bytes) throw new Error(`CodeBat's runtime is missing ${name}.`);
			(0, eval)(new TextDecoder().decode(bytes));
		}
	};
}

const BOOTSTRAP = `
import sys
import __main__

_codebat_globals = __main__.__dict__

def _codebat_run(source, filename):
    import ast
    tree = ast.parse(source, filename=filename)
    last = None
    if tree.body and isinstance(tree.body[-1], ast.Expr):
        last = ast.Expression(tree.body.pop().value)
    exec(compile(tree, filename, "exec"), _codebat_globals)
    if last is not None:
        return repr(eval(compile(last, filename, "eval"), _codebat_globals))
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

	const loader = filesByName.get("pyodide.js");
	if (!loader) throw new Error("CodeBat's runtime is missing pyodide.js.");
	(0, eval)(new TextDecoder().decode(loader));

	const loadPyodide = (globalThis as unknown as { loadPyodide?: unknown }).loadPyodide;
	if (typeof loadPyodide !== "function") {
		throw new Error("The Pyodide loader did not expose loadPyodide().");
	}

	pyodide = (await (loadPyodide as (options: { indexURL: string }) => Promise<PyodideApi>)({
		indexURL: VIRTUAL_RUNTIME_BASE,
	})) as PyodideApi;

	if (!pyodide) throw new Error("Pyodide did not start.");

	pyodide.setStdout({ batched: (text: string) => post({ type: "stdout", text }) });
	pyodide.setStderr({ batched: (text: string) => post({ type: "stderr", text }) });

	await pyodide.loadPackage(message.packages.length > 0 ? message.packages : [...DEFAULT_PACKAGES], {
		messageCallback: (text: string) => post({ type: "status", message: text }),
	});

	pyodide.runPython(BOOTSTRAP);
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

			const repr = pyodide.runPython(
				`_codebat_run(${JSON.stringify(step.code)}, "<codebat>")`,
			);
			// Like a REPL, stay quiet when the last statement has no value.
			if (repr !== undefined && repr !== null && String(repr) !== "None") {
				post({ type: "result", repr: String(repr), runId: message.runId });
			}

			for (const image of asStringArray(pyodide.runPython("_codebat_figures()"))) {
				post({ type: "image", data: image, runId: message.runId });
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
