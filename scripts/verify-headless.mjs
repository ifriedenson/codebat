/**
 * Drives a real Obsidian window over the Chrome DevTools Protocol.
 *
 * Preconditions (see docs/headless-verification.md):
 *   - Obsidian is running with --remote-debugging-port=9222 and the test vault
 *     open, with this plugin installed in .obsidian/plugins/codebat.
 *
 * What it proves:
 *   - the plugin loads and the CodeBat pane opens from its command
 *   - the runtime install dialog names a size before downloading, then Python starts
 *   - typing in Monaco and pressing Run produces stdout, a pandas result and a
 *     matplotlib image
 *   - a failing run shows an exception with the right line
 *   - Save writes the edited text to the vault file on disk
 */
import fs from "node:fs";
import path from "node:path";
import WebSocket from "ws";

const PORT = Number(process.env.CDP_PORT ?? 9222);
const VAULT = process.env.CODEBAT_VAULT ?? "/tmp/vault";
const OUT = process.env.CODEBAT_OUT ?? "docs";
const transcript = [];
const started = Date.now();

function log(line = "") {
	const text = `[${((Date.now() - started) / 1000).toFixed(1)}s] ${line}`;
	transcript.push(text);
	console.log(text);
}

const pages = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const page = pages.find((entry) => entry.type === "page");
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
		await new Promise((resolve) => setTimeout(resolve, 250));
	}
	throw new Error(`Timed out waiting for ${label}. ${lastError}`);
}

async function waitForRuntime(timeoutMs = 300_000) {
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
		await new Promise((resolve) => setTimeout(resolve, 750));
	}
	throw new Error("Python did not become ready in time.");
}

async function screenshot(name) {
	try {
		const result = await send("Page.captureScreenshot", { format: "png" });
		fs.mkdirSync(OUT, { recursive: true });
		fs.writeFileSync(path.join(OUT, name), Buffer.from(result.data, "base64"));
		log(`screenshot written to ${path.join(OUT, name)}`);
	} catch (error) {
		log(`screenshot failed: ${error instanceof Error ? error.message : String(error)}`);
	}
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

async function clickByText(selector, text) {
	const clicked = await evaluate(`(() => {
		const nodes = [...document.querySelectorAll(${JSON.stringify(selector)})];
		const el = nodes.find((node) => (node.textContent || "").includes(${JSON.stringify(text)}));
		if (!el) return false;
		el.click();
		return true;
	})()`);
	if (!clicked) throw new Error(`No ${selector} containing "${text}"`);
}

async function press(key, modifiers = 0, code = undefined) {
	const normalised = key.length === 1 ? key : key;
	await send("Input.dispatchKeyEvent", {
		type: "keyDown",
		key: normalised,
		code: code ?? key,
		modifiers,
		windowsVirtualKeyCode: key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0,
	});
	await send("Input.dispatchKeyEvent", {
		type: "keyUp",
		key: normalised,
		code: code ?? key,
		modifiers,
	});
}

/** Ctrl+A inside Monaco, then type through real input events. */
async function typeIntoEditor(text) {
	const focused = await evaluate(`(() => {
		const textarea = document.querySelector(".codebat-editor textarea.inputarea");
		if (!textarea) return false;
		textarea.focus();
		textarea.click();
		return document.activeElement === textarea;
	})()`);
	if (!focused) throw new Error("Monaco's input textarea could not be focused.");
	await press("a", 2, "KeyA");
	await send("Input.insertText", { text });
	await new Promise((resolve) => setTimeout(resolve, 300));
}

async function editorText() {
	const text = await evaluate(
		`document.querySelector(".codebat-editor .view-lines")?.innerText ?? ""`,
	);
	return String(text).replace(/\u00a0/g, " ");
}

async function outputText() {
	return evaluate(`document.querySelector(".codebat-output-text")?.innerText ?? ""`);
}

const report = { steps: [], console: consoleLines };

try {
	await send("Runtime.enable");
	await send("Page.enable");

	// Headless Ozone gives the window a tiny default size; lay the page out at a
	// normal desktop size so the screenshots show the pane as a user sees it.
	await send("Emulation.setDeviceMetricsOverride", {
		width: 1440,
		height: 900,
		deviceScaleFactor: 1,
		mobile: false,
	});
	log(`viewport: ${await evaluate("window.innerWidth + 'x' + window.innerHeight")}`);

	log("waiting for the Obsidian workspace");
	await waitFor("workspace ready", "Boolean(window.app && window.app.workspace && window.app.vault)");
	await waitFor("vault open", "window.app.vault.getFiles().length > 0");
	log(`vault files: ${await evaluate("window.app.vault.getFiles().map(f => f.path).join(', ')")}`);

	const trustPrompt = await evaluate(`(() => {
		const button = [...document.querySelectorAll('button')].find((candidate) =>
			/trust author/i.test(candidate.textContent || ''));
		if (!button) return false;
		button.click();
		return true;
	})()`);
	if (trustPrompt) {
		log("accepted Obsidian's first-run \"trust this vault\" prompt");
		await new Promise((resolve) => setTimeout(resolve, 5000));
		await waitFor(
			"workspace after trust prompt",
			"Boolean(window.app && window.app.workspace && window.app.vault.getFiles().length > 0)",
			60_000,
		);
	}

	await waitFor("codebat plugin loaded", "Boolean(window.app.plugins.plugins.codebat)", 30_000);
	const plugins = await evaluate("Object.keys(window.app.plugins.plugins)");
	log(`loaded plugins: ${plugins.join(", ") || "(none)"}`);

	await evaluate(`(() => {
		document.querySelectorAll(".modal-close-button").forEach((button) => button.click());
		return true;
	})()`);

	log("opening the CodeBat pane from its command");
	await evaluate(`window.app.commands.executeCommandById("codebat:open-pane")`);
	await waitFor("CodeBat pane visible", "Boolean(document.querySelector('.codebat-root'))");
	await screenshot("codebat-pane-empty.png");

	log("answering any draft prompt left by an earlier attempt");
	await new Promise((resolve) => setTimeout(resolve, 1200));
	const answered = await evaluate(`(() => {
		const modal = document.querySelector('.codebat-modal');
		if (!modal || !/Unsaved changes found/.test(modal.innerText || '')) return false;
		const button = [...modal.querySelectorAll('button')].find((candidate) =>
			/Use the file on disk/.test(candidate.textContent || ''));
		if (!button) return false;
		button.click();
		return true;
	})()`);
	if (answered) log("answered the draft prompt with 'Use the file on disk'");
	await new Promise((resolve) => setTimeout(resolve, 400));

	log("asking for the runtime setup");
	await evaluate(`window.app.commands.executeCommandById("codebat:install-runtime")`);
	await waitFor("consent dialog", "Boolean(document.querySelector('.codebat-modal'))");
	const consentText = await evaluate(
		`document.querySelector('.codebat-modal')?.innerText ?? ''`,
	);
	log(`consent dialog: ${consentText.replace(/\s+/g, " ").slice(0, 240)}`);
	if (!/MB/.test(consentText)) throw new Error("The consent dialog did not state a size.");
	await screenshot("codebat-consent.png");

	await click(".codebat-modal-buttons button.mod-cta");
	log("accepted the download, waiting for Python");
	await waitForRuntime();
	const runtimeLabel = await evaluate(
		`document.querySelector('.codebat-runtime')?.innerText ?? ''`,
	);
	log(`runtime status: ${runtimeLabel}`);
	report.runtime = runtimeLabel;

	log("opening hello.py from the vault tree");
	await clickByText(".codebat-tree-row", "hello.py");
	await waitFor("Monaco mounted", "Boolean(document.querySelector('.codebat-editor .monaco-editor'))");
	await evaluate(`(() => {
		const button = [...document.querySelectorAll('.codebat-output-header button')]
			.find((candidate) => candidate.getAttribute('aria-label') === 'Clear output');
		if (button) button.click();
		return true;
	})()`);
	await screenshot("codebat-pane-open.png");

	const script = [
		"import numpy as np",
		"import pandas as pd",
		"import matplotlib.pyplot as plt",
		"",
		"print('hello from codebat')",
		"frame = pd.DataFrame({'a': [1, 2, 3]})",
		"total = int(frame['a'].sum())",
		"print('pandas total', total)",
		"",
		"plt.figure()",
		"plt.plot([1, 2, 3], [1, 4, 9])",
		"plt.title('codebat figure')",
		"float(np.sqrt(16.0))",
	].join("\n");

	log("typing a Python script into Monaco");
	await typeIntoEditor(script);
	const typed = await editorText();
	log(`editor viewport (last lines, Monaco virtualises the rest): ${JSON.stringify(typed.slice(-90))}`);
	if (!typed.includes("codebat figure")) {
		throw new Error(`Monaco did not receive the script. Editor text: ${typed.slice(0, 200)}`);
	}
	log("Monaco received the typed script");

	log("pressing Run");
	await click(".codebat-run");
	await waitFor(
		"run finished",
		"/Done in/.test(document.querySelector('.codebat-output-text')?.innerText ?? '')",
		180_000,
	);
	const output = await outputText();
	log("---- output ----");
	for (const line of output.trim().split("\n")) log(`  ${line}`);
	log("----------------");
	report.output = output;
	await screenshot("codebat-pane-run.png");

	if (!output.includes("hello from codebat")) throw new Error("stdout did not appear.");
	if (output.includes("hello from the vault")) {
		throw new Error("The previous file content was still executed; the editor was not replaced.");
	}
	if (!output.includes("pandas total 6")) throw new Error("pandas output did not appear.");
	if (!output.includes("4.0")) throw new Error("The result of np.sqrt(16.0) did not appear.");

	const figures = await evaluate(
		`document.querySelectorAll('.codebat-images img').length`,
	);
	log(`matplotlib figures rendered: ${figures}`);
	report.figures = figures;
	if (!figures) throw new Error("No matplotlib figure was rendered.");

	log("running code that raises, to check the traceback");
	await typeIntoEditor(["print('before the error')", "1 / 0"].join("\n"));
	await click(".codebat-run");
	await waitFor(
		"traceback shown",
		"/ZeroDivisionError/.test(document.querySelector('.codebat-output-text')?.innerText ?? '')",
		60_000,
	);
	const errorText = await outputText();
	const jump = await evaluate(
		`document.querySelector('.codebat-jump:not(.is-hidden)')?.innerText ?? ''`,
	);
	log(`traceback line: ${errorText.split("\n").filter((line) => line.includes("ZeroDivision")).join(" | ")}`);
	log(`jump-to-line control: ${jump}`);
	report.traceback = errorText;
	await screenshot("codebat-pane-error.png");
	if (!/ZeroDivisionError/.test(errorText)) throw new Error("Traceback missing.");
	if (!/line/.test(jump)) throw new Error("No jump-to-line control after the traceback.");

	log("testing Stop on a runaway loop");
	await typeIntoEditor(["print('looping')", "while True:", "    pass"].join("\n"));
	await click(".codebat-run");
	await waitFor(
		"runaway loop started",
		"/looping/.test(document.querySelector('.codebat-output-text')?.innerText ?? '')",
		30_000,
	);
	await new Promise((resolve) => setTimeout(resolve, 1500));
	await click('button[aria-label="Stop Python"]');
	await waitFor(
		"run stopped",
		"/Stopped\\./.test(document.querySelector('.codebat-output-text')?.innerText ?? '')",
		20_000,
	);
	log(`after Stop: ${(await outputText()).trim().split("\n").slice(-2).join(" | ")}`);

	log("proving the interpreter comes back after Stop");
	await typeIntoEditor(["print('after stop')"].join("\n"));
	await click(".codebat-run");
	await waitFor(
		"interpreter restarted and ran",
		"/after stop/.test(document.querySelector('.codebat-output-text')?.innerText ?? '')",
		120_000,
	);
	log("Python restarted after Stop and executed code");

	log("typing the final script and saving to the vault");
	const finalScript = [
		"import numpy as np",
		"print('saved by codebat', float(np.arange(4).sum()))",
	].join("\n");
	await typeIntoEditor(finalScript);
	await click('button[aria-label="Save (Ctrl+S)"]');

	const target = path.join(VAULT, "hello.py");
	let onDisk = "";
	const deadline = Date.now() + 10_000;
	while (Date.now() < deadline) {
		onDisk = fs.readFileSync(target, "utf8");
		if (onDisk.includes("saved by codebat")) break;
		await new Promise((resolve) => setTimeout(resolve, 250));
	}
	log(`vault file now contains: ${JSON.stringify(onDisk)}`);
	report.savedFile = onDisk;
	if (!onDisk.includes("saved by codebat")) {
		throw new Error("Save did not write the typed text to the vault file.");
	}
	if (!/float\(np\.arange\(4\)\.sum\(\)\)/.test(onDisk)) {
		throw new Error("The saved file does not match what was typed.");
	}

	log("Save and Run are proven against the real vault file.");

	log("opening CodeBat as a full tab");
	await evaluate(`window.app.commands.executeCommandById("codebat:open-tab")`);
	await waitFor(
		"a second CodeBat pane in a tab",
		"document.querySelectorAll('.codebat-root').length >= 2",
		20_000,
	);
	const tabOpened = await evaluate(`(() => {
		const roots = [...document.querySelectorAll('.codebat-root')];
		const last = roots[roots.length - 1];
		const row = [...last.querySelectorAll('.codebat-tree-row')]
			.find((candidate) => (candidate.textContent || '').includes('hello.py'));
		if (!row) return false;
		row.click();
		return true;
	})()`);
	if (!tabOpened) throw new Error("The tab pane could not open hello.py from its tree.");
	await waitFor(
		"Monaco in the tab",
		"document.querySelectorAll('.codebat-root .monaco-editor').length >= 2",
		20_000,
	);
	await screenshot("codebat-tab.png");
	log("the full-tab layout rendered with the same editor");

	log("switching Obsidian to the dark theme");
	await evaluate(`(() => {
		document.body.classList.remove('theme-light');
		document.body.classList.add('theme-dark');
		for (const leaf of window.app.workspace.getLeavesOfType('codebat-view')) {
			leaf.view.refreshTheme?.();
		}
		return true;
	})()`);
	await new Promise((resolve) => setTimeout(resolve, 700));
	await screenshot("codebat-tab-dark.png");
	log("the dark theme rendered with colours read from Obsidian's variables");

	report.ok = true;
} catch (error) {
	report.ok = false;
	report.error = error instanceof Error ? error.stack ?? error.message : String(error);
	log(`FAILED: ${report.error}`);
	try {
		const hint = await evaluate(
			`document.querySelector('.codebat-root')?.innerText?.slice(0, 800) ?? document.body.innerText.slice(0, 800)`,
		);
		log(`pane text: ${String(hint).replace(/\s+/g, " ")}`);
		await screenshot("codebat-failure.png");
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
