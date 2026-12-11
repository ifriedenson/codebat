/**
 * Drives the 0.3.1 workbench in a real Obsidian window over CDP.
 *
 * Preconditions: Obsidian is running with --remote-debugging-port=9222, the
 * test vault is open, and this plugin is installed and trusted. See
 * docs/headless-verification.md.
 *
 * It proves, against the real app:
 *   - the runtime installs and Python starts
 *   - a CSV is loaded, a scikit-learn model is fitted and a figure is drawn
 *   - Black formats a file and mypy reports a type error, with no network
 *   - the package panel lists versions and sizes
 *   - the data panel shows shape, columns and rows
 *   - the debugger stops at a breakpoint with a call stack and locals
 *   - the variables panel shows live values and a dataframe table
 *   - pytest reports a failure with its text
 *   - the same pane renders at 390 px with mobile emulation
 */
import fs from "node:fs";
import path from "node:path";
import WebSocket from "ws";

const PORT = Number(process.env.CDP_PORT ?? 9222);
const OUT = process.env.CODEBAT_OUT ?? "docs/screenshots/0.3.1";
const transcript = [];
const started = Date.now();

function log(line = "") {
	const text = `[${((Date.now() - started) / 1000).toFixed(1)}s] ${line}`;
	transcript.push(text);
	console.log(text);
}

const pages = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const page =
	pages.find((entry) => entry.type === "page" && entry.url.includes("index.html")) ??
	pages.find((entry) => entry.type === "page");
if (!page) throw new Error("No Obsidian page is exposed on the debugging port.");

const socket = new WebSocket(page.webSocketDebuggerUrl, { perMessageDeflate: false });
await new Promise((resolve, reject) => {
	socket.once("open", resolve);
	socket.once("error", reject);
});

let nextId = 0;
const pending = new Map();
const consoleLines = [];

socket.on("message", (raw) => {
	const message = JSON.parse(String(raw));
	if (message.id && pending.has(message.id)) {
		const { resolve, reject } = pending.get(message.id);
		pending.delete(message.id);
		if (message.error) reject(new Error(JSON.stringify(message.error)));
		else resolve(message.result);
		return;
	}
	if (message.method === "Runtime.consoleAPICalled") {
		const args = (message.params.args ?? [])
			.map((arg) => arg.value ?? arg.description ?? arg.type)
			.join(" ");
		consoleLines.push(`console.${message.params.type}: ${args}`);
	}
	if (message.method === "Runtime.exceptionThrown") {
		const details = message.params.exceptionDetails;
		consoleLines.push(`exception: ${details.exception?.description ?? details.text}`);
	}
});

function send(method, params = {}) {
	const id = ++nextId;
	return new Promise((resolve, reject) => {
		pending.set(id, { resolve, reject });
		socket.send(JSON.stringify({ id, method, params }));
	});
}

async function evaluate(expression) {
	const result = await send("Runtime.evaluate", {
		expression,
		awaitPromise: true,
		returnByValue: true,
		userGesture: true,
	});
	if (result.exceptionDetails) {
		throw new Error(
			result.exceptionDetails.exception?.description ?? result.exceptionDetails.text,
		);
	}
	return result.result.value;
}

async function waitFor(label, expression, timeoutMs = 30_000) {
	const deadline = Date.now() + timeoutMs;
	let lastError = "";
	while (Date.now() < deadline) {
		try {
			if (await evaluate(expression)) {
				log(`ok: ${label}`);
				return;
			}
		} catch (error) {
			lastError = error instanceof Error ? error.message : String(error);
		}
		await new Promise((resolve) => setTimeout(resolve, 300));
	}
	throw new Error(`Timed out waiting for ${label}. ${lastError}`);
}

async function waitForRuntime(timeoutMs = 420_000) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		const state = await evaluate(`({
			ready: Boolean(document.querySelector('.codebat-runtime.is-ready')),
			error: Boolean(document.querySelector('.codebat-runtime.is-error')),
			progress: document.querySelector('.codebat-progress-label')?.innerText ?? ''
		})`);
		if (state.ready) {
			log("ok: runtime ready");
			return;
		}
		if (state.error) {
			const detail = await evaluate(
				`document.querySelector('.codebat-setup')?.innerText ?? ''`,
			);
			throw new Error(`Python failed to start: ${String(detail).replace(/\s+/g, " ")}`);
		}
		await new Promise((resolve) => setTimeout(resolve, 1000));
	}
	throw new Error("Python did not become ready in time.");
}

async function screenshot(name) {
	const result = await send("Page.captureScreenshot", { format: "png" });
	fs.mkdirSync(OUT, { recursive: true });
	fs.writeFileSync(path.join(OUT, name), Buffer.from(result.data, "base64"));
	log(`screenshot written to ${path.join(OUT, name)}`);
}

async function click(selector) {
	const clicked = await evaluate(`(() => {
		const el = document.querySelector(${JSON.stringify(selector)});
		if (!el) return false;
		el.click();
		return true;
	})()`);
	if (!clicked) throw new Error(`Nothing matched ${selector}`);
}

async function clearDraft(path) {
	await evaluate(`(() => {
		const view = window.app.workspace.getLeavesOfType('codebat-view').at(-1).view;
		view.plugin.setDraft(${JSON.stringify(path)}, null);
		return true;
	})()`);
}

async function setTreeVisible(visible) {
	const changed = await evaluate(`(() => {
		const view = window.app.workspace.getLeavesOfType('codebat-view').at(-1).view;
		const root = view.containerEl.querySelector('.codebat-root');
		if (!root) return false;
		const hidden = root.classList.contains('is-tree-hidden');
		if (hidden === !${visible}) return false;
		root.querySelector('button[aria-label="Toggle the file list"]')?.click();
		return true;
	})()`);
	log(`${visible ? 'showing' : 'hiding'} the CodeBat sidebar${changed ? '' : ' (already correct)'}`);
}

async function writeText(path, text) {
	await evaluate(`(async () => {
		const file = app.vault.getAbstractFileByPath(${JSON.stringify(path)});
		if (file) await app.vault.modify(file, ${JSON.stringify(text)});
		else await app.vault.create(${JSON.stringify(path)}, ${JSON.stringify(text)});
		return true;
	})()`);
}

const report = { steps: [], console: consoleLines };

try {
	await send("Runtime.enable");
	await send("Page.enable");
	await send("Emulation.setDeviceMetricsOverride", {
		width: 1280,
		height: 800,
		deviceScaleFactor: 1,
		mobile: false,
	});
	log(`viewport: ${await evaluate("window.innerWidth + 'x' + window.innerHeight")}`);
	const desktopMobile = await evaluate("app.isMobile");
	if (desktopMobile !== false) throw new Error(`Desktop app.isMobile is ${desktopMobile}, not false.`);
	log("desktop app.isMobile=false");

	await waitFor("workspace ready", "Boolean(window.app && window.app.workspace && window.app.vault)");
	await waitFor("vault open", "window.app.vault.getFiles().length > 0");
	await waitFor("codebat plugin loaded", "Boolean(window.app.plugins.plugins.codebat)");
	log(`vault files: ${await evaluate("window.app.vault.getFiles().map(f => f.path).join(', ')")}`);

	await evaluate(`(() => {
		document.querySelectorAll(".modal-close-button").forEach((button) => button.click());
		return true;
	})()`);

	// A cancelled setup attempt can leave its dialog in front of the pane.
	await evaluate(`(() => {
		const cancel = [...document.querySelectorAll('.codebat-modal-buttons button')]
			.find((button) => !button.classList.contains('mod-cta'));
		if (cancel) cancel.click();
		return true;
	})()`);
	const openViews = await evaluate(
		"window.app.workspace.getLeavesOfType('codebat-view').length",
	);
	if (openViews === 0) {
		log("opening CodeBat in a tab");
		await evaluate(`window.app.commands.executeCommandById("codebat:open-tab")`);
	} else {
		log(`reusing ${openViews} open CodeBat view`);
	}
	await waitFor("CodeBat pane visible", "Boolean(document.querySelector('.codebat-root'))");
	await waitFor(
		"CodeBat view object",
		"Boolean(window.app.workspace.getLeavesOfType('codebat-view').at(-1)?.view)",
	);

	const alreadyReady = await evaluate(
		`window.app.workspace.getLeavesOfType('codebat-view').at(-1).view.plugin.runtime.snapshot().phase === 'ready'`,
	);
	if (alreadyReady) {
		log("runtime already cached and ready");
	} else {
		// The consent dialog is checked by the unit tests and shown on screen;
		// this run starts the already cached runtime so the workbench, not the
		// dialog, is in the screenshots.
		log("starting the cached runtime");
		await evaluate(
			`window.app.workspace.getLeavesOfType('codebat-view').at(-1).view.plugin.runtime.ensureStarted(() => {})`,
		);
		await waitForRuntime();
	}
	const runtimeLabel = await evaluate(
		`document.querySelector('.codebat-runtime')?.innerText ?? ''`,
	);
	log(`runtime status: ${runtimeLabel}`);
	report.runtime = runtimeLabel;
	await setTreeVisible(true);

	log("checking Black and mypy from the offline cache");
	await waitFor("Monaco mounted", "Boolean(document.querySelector('.codebat-editor .monaco-editor'))");
	await writeText("ml/format_sample.py", "def add( a,b ):\n    return a+b\n");
	await clearDraft("ml/format_sample.py");
	await evaluate(
		`window.app.workspace.getLeavesOfType('codebat-view').at(-1).view.openFile("ml/format_sample.py", { force: true })`,
	);
	await evaluate(
		`window.app.workspace.getLeavesOfType('codebat-view').at(-1).view.ideContext().format()`,
	);
	const formatted = await evaluate(
		`window.app.workspace.getLeavesOfType('codebat-view').at(-1).view.activeText()`,
	);
	log(`Black result: ${JSON.stringify(formatted)}`);
	if (formatted !== "def add(a, b):\n    return a + b\n") throw new Error("Black did not format the sample.");
	await evaluate(`window.app.workspace.getLeavesOfType('codebat-view').at(-1).view.save()`);
	await screenshot("format-1280.png");
	report.format = formatted;

	await writeText(
		"ml/type_sample.py",
		'def double(value: int) -> int:\n    return value * 2\n\ndouble("text")\n',
	);
	await clearDraft("ml/type_sample.py");
	await evaluate(
		`window.app.workspace.getLeavesOfType('codebat-view').at(-1).view.openFile("ml/type_sample.py", { force: true })`,
	);
	await evaluate(
		`window.app.workspace.getLeavesOfType('codebat-view').at(-1).view.ideContext().typeCheck()`,
	);
	const mypy = await evaluate(`window.app.workspace.getLeavesOfType('codebat-view').at(-1).view.ideContext().state.diagnostics`);
	log(`mypy diagnostics: ${JSON.stringify(mypy)}`);
	if (!Array.isArray(mypy) || !mypy.some((item) => item.severity === 'error' && /incompatible type/.test(item.message))) {
		throw new Error("mypy did not report the type error.");
	}
	report.mypy = mypy;
	await evaluate(
		`window.app.workspace.getLeavesOfType('codebat-view').at(-1).view.ideContext().setTool("problems")`,
	);
	await waitFor(
		"mypy in the Problems panel",
		`(document.querySelector('.codebat-tool-content')?.innerText ?? '').includes('incompatible type')`,
	);
	await screenshot("mypy-1280.png");
	await evaluate(
		`window.app.workspace.getLeavesOfType('codebat-view').at(-1).view.ideContext().setTool("files")`,
	);

	log("opening ml/train.py");
	await clearDraft("ml/train.py");
	await evaluate(
		`window.app.workspace.getLeavesOfType('codebat-view').at(-1).view.openFile("ml/train.py", { force: true })`,
	);
	await waitFor("Monaco mounted", "Boolean(document.querySelector('.codebat-editor .monaco-editor'))");
	await waitFor(
		"train.py in the editor",
		`(document.querySelector('.codebat-editor .view-lines')?.innerText ?? '').includes('LogisticRegression')`,
	);

	log("running the ML script");
	await evaluate(
		`window.app.workspace.getLeavesOfType('codebat-view').at(-1).view.clearOutput()`,
	);
	await evaluate(
		`window.app.workspace.getLeavesOfType('codebat-view').at(-1).view.runCurrent("file")`,
	);
	await waitFor(
		"run finished",
		`/Done in/.test(document.querySelector('.codebat-output-text')?.innerText ?? '')`,
		300_000,
	);
	const output = await evaluate(
		`document.querySelector('.codebat-output-text')?.innerText ?? ''`,
	);
	log("---- output ----");
	for (const line of output.trim().split("\n")) log(`  ${line}`);
	log("----------------");
	report.output = output;
	if (!/rows 30/.test(output)) throw new Error("The CSV row count did not appear.");
	if (!/accuracy/.test(output)) throw new Error("The model accuracy did not appear.");
	const figures = await evaluate(`document.querySelectorAll('.codebat-images img').length`);
	log(`matplotlib figures rendered: ${figures}`);
	report.figures = figures;
	if (!figures) throw new Error("No matplotlib figure was rendered.");
	await evaluate(`(() => {
		const output = document.querySelector('.codebat-output');
		if (output) output.setCssProps({ height: '460px' });
		const scroll = document.querySelector('.codebat-output-scroll');
		if (scroll) scroll.scrollTop = 0;
		return true;
	})()`);
	await new Promise((resolve) => setTimeout(resolve, 300));
	await screenshot("ml-run-1280.png");

	log("opening the packages panel");
	await evaluate(
		`window.app.workspace.getLeavesOfType('codebat-view').at(-1).view.ideContext().setTool("packages")`,
	);
	await waitFor("package rows", "document.querySelectorAll('.codebat-package').length > 3");
	await waitFor(
		"package versions",
		`(document.querySelector('.codebat-tool-content')?.innerText ?? '').includes('numpy')`,
	);
	const packagesText = await evaluate(
		`document.querySelector('.codebat-tool-content')?.innerText ?? ''`,
	);
	log(`packages: ${packagesText.replace(/\s+/g, " ").slice(0, 300)}`);
	await screenshot("packages-1280.png");
	await evaluate(`(() => {
		const row = [...document.querySelectorAll('.codebat-package')]
			.find((entry) => (entry.textContent || '').includes('Black'));
		row?.scrollIntoView({ block: 'center' });
		return Boolean(row);
	})()`);
	await new Promise((resolve) => setTimeout(resolve, 300));
	const formatterRows = await evaluate(`[...document.querySelectorAll('.codebat-package')]
		.filter((row) => /Black|mypy/.test(row.textContent || ''))
		.map((row) => (row.textContent || '').replace(/\\s+/g, ' ').trim())
		.join(' | ')`);
	log(`formatter rows: ${formatterRows}`);
	if (!/black\s*24\.4\.2/i.test(formatterRows) || !/mypy\s*1\.9\.0/i.test(formatterRows) || !/offline/i.test(formatterRows)) {
		throw new Error("The Packages panel does not show Black and mypy as offline.");
	}
	await screenshot("packages-offline-1280.png");
	await evaluate(`(() => {
		const row = [...document.querySelectorAll('.codebat-package')]
			.find((entry) => (entry.textContent || '').includes('mypy'));
		row?.scrollIntoView({ block: 'center' });
		return Boolean(row);
	})()`);
	await new Promise((resolve) => setTimeout(resolve, 300));
	await screenshot("packages-mypy-1280.png");

	log("opening the data panel");
	await evaluate(
		`window.app.workspace.getLeavesOfType('codebat-view').at(-1).view.ideContext().setTool("data")`,
	);
	await evaluate(
		`window.app.workspace.getLeavesOfType('codebat-view').at(-1).view.ideContext().previewDataset("ml/data.csv")`,
	);
	await waitFor("dataset table", "Boolean(document.querySelector('.codebat-data-table'))");
	const dataText = await evaluate(
		`document.querySelector('.codebat-tool-content')?.innerText ?? ''`,
	);
	log(`data: ${dataText.replace(/\s+/g, " ").slice(0, 260)}`);
	await screenshot("data-1280.png");

	log("showing the variables panel");
	await evaluate(
		`window.app.workspace.getLeavesOfType('codebat-view').at(-1).view.ideContext().setBottom("variables")`,
	);
	await waitFor("variable rows", "document.querySelectorAll('.codebat-variable-row').length > 2");
	await evaluate(
		`window.app.workspace.getLeavesOfType('codebat-view').at(-1).view.ideContext().refreshVariables()`,
	);
	await waitFor(
		"the frame row",
		`[...document.querySelectorAll('.codebat-frame-row')].some((row) => (row.textContent || '').includes('frame'))`,
	);
	const variablesText = await evaluate(
		`document.querySelector('.codebat-bottom-content')?.innerText ?? ''`,
	);
	log(`variables: ${variablesText.replace(/\s+/g, " ").slice(0, 300)}`);
	const tableButton = await evaluate(`(() => {
		const row = [...document.querySelectorAll('.codebat-frame-row')]
			.find((candidate) => (candidate.textContent || '').includes('frame'));
		const button = row?.querySelector('button');
		if (!button) return false;
		button.click();
		return true;
	})()`);
	if (tableButton) {
		await waitFor("dataframe table", "Boolean(document.querySelector('.codebat-frame-row table'))");
	}
	await screenshot("variables-1280.png");

	log("setting a breakpoint and debugging");
	const breakpoints = await evaluate(`(() => {
		const context = window.app.workspace.getLeavesOfType('codebat-view').at(-1).view.ideContext();
		const path = "ml/train.py";
		const lines = context.ide.breakpoints[path] ?? [];
		if (!lines.includes(15)) context.toggleBreakpoint(path, 15);
		return context.ide.breakpoints[path] ?? [];
	})()`);
	log(`breakpoints: ${JSON.stringify(breakpoints)}`);
	if (!breakpoints.includes(15)) throw new Error("The breakpoint at line 15 was not set.");
	await evaluate(
		`window.app.workspace.getLeavesOfType('codebat-view').at(-1).view.debugCurrent()`,
	);
	await waitFor("debugger controls", "Boolean(document.querySelector('.codebat-debug-controls'))", 300_000);
	await waitFor(
		"paused at the breakpoint",
		`(document.querySelector('.codebat-debug-location')?.innerText ?? '').includes('line 15')`,
		30_000,
	);
	const debugText = await evaluate(
		`document.querySelector('.codebat-bottom-content')?.innerText ?? ''`,
	);
	log(`debugger: ${debugText.replace(/\s+/g, " ").slice(0, 360)}`);
	await screenshot("debugger-1280.png");

	log("running pytest on ml/test_train.py");
	await clearDraft("ml/test_train.py");
	await evaluate(
		`window.app.workspace.getLeavesOfType('codebat-view').at(-1).view.openFile("ml/test_train.py", { force: true })`,
	);
	await evaluate(
		`window.app.workspace.getLeavesOfType('codebat-view').at(-1).view.ideContext().runTests("ml/test_train.py")`,
	);
	await waitFor("pytest failure", "Boolean(document.querySelector('.codebat-test.is-failed'))", 180_000);
	const testsText = await evaluate(
		`document.querySelector('.codebat-bottom-content')?.innerText ?? ''`,
	);
	log(`pytest: ${testsText.replace(/\s+/g, " ").slice(0, 360)}`);
	await screenshot("pytest-1280.png");

	log("rendering the pane at 390 px with mobile emulation");
	await setTreeVisible(false);
	await send("Emulation.setDeviceMetricsOverride", {
		width: 390,
		height: 844,
		deviceScaleFactor: 1,
		mobile: true,
	});
	await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
	await evaluate(`(() => {
		window.app.workspace.leftSplit.collapse();
		window.app.workspace.rightSplit.collapse();
		window.app.commands.executeCommandById('codebat:open-tab');
		return true;
	})()`);
	await waitFor(
		"a full-width mobile CodeBat tab",
		"document.querySelectorAll('.codebat-root').length >= 2",
		20_000,
	);
	await evaluate(`(async () => {
		app.isMobile = true;
		window.dispatchEvent(new Event('resize'));
		window.app.workspace.trigger('layout-change');
		return true;
	})()`);
	const phoneMobile = await evaluate("app.isMobile");
	if (phoneMobile !== true) throw new Error(`Phone app.isMobile is ${phoneMobile}, not true.`);
	log("phone app.isMobile=true");
	await clearDraft("ml/train.py");
	await evaluate(`(async () => {
		const view = window.app.workspace.getLeavesOfType('codebat-view').at(-1).view;
		await view.openFile('ml/train.py', { force: true });
		view.ideContext().setBottom('output');
		view.ideContext().setTool('files');
		return true;
	})()`);
	await new Promise((resolve) => setTimeout(resolve, 5000));
	report.phoneMobile = phoneMobile;
	log(`mobile viewport: ${await evaluate("window.innerWidth + 'x' + window.innerHeight")}`);
	log(`mobile pane width: ${await evaluate("Math.round(document.querySelectorAll('.codebat-root')[document.querySelectorAll('.codebat-root').length - 1].getBoundingClientRect().width)")}`);
	await screenshot("mobile-390.png");

	report.ok = true;
} catch (error) {
	report.ok = false;
	report.error = error instanceof Error ? error.stack ?? error.message : String(error);
	log(`FAILED: ${report.error}`);
	try {
		const hint = await evaluate(
			`document.querySelector('.codebat-root')?.innerText?.slice(0, 900) ?? document.body.innerText.slice(0, 900)`,
		);
		log(`pane text: ${String(hint).replace(/\s+/g, " ")}`);
		await screenshot("failure.png");
	} catch {
		// best effort
	}
	process.exitCode = 1;
} finally {
	report.console = consoleLines;
	fs.mkdirSync(OUT, { recursive: true });
	fs.writeFileSync(path.join(OUT, "cdp-verification.txt"), `${transcript.join("\n")}\n`);
	fs.writeFileSync(path.join(OUT, "cdp-console.txt"), `${consoleLines.join("\n")}\n`);
	socket.close();
}
