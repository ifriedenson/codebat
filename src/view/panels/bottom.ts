import { DebugSession, type DebugCommand } from "../../ide/debugger";
import { dataFrameNames } from "../../ide/variables";
import { parseVariableTable } from "../../ide/variables";
import { formatCell } from "../../ide/datasets";
import type { BottomTab, IdeContext } from "../context";
import { renderTests } from "./sidebar";

function el<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	cls: string | undefined,
	parent: HTMLElement,
): HTMLElementTagNameMap[K] {
	return parent.createEl(tag, cls ? { cls } : undefined);
}

function panelHeader(parent: HTMLElement, title: string, hint?: string): HTMLElement {
	const header = el("div", "codebat-panel-header", parent);
	header.createSpan({ cls: "codebat-panel-title", text: title });
	if (hint) header.createSpan({ cls: "codebat-panel-hint", text: hint });
	return header;
}

function smallNote(parent: HTMLElement, text: string): void {
	parent.createDiv({ cls: "codebat-panel-note", text });
}

function empty(parent: HTMLElement, text: string): void {
	parent.createDiv({ cls: "codebat-panel-empty", text });
}

function actionButton(parent: HTMLElement, text: string, onClick: () => void, cta = false): HTMLButtonElement {
	const button = parent.createEl("button", {
		text,
		cls: cta ? "mod-cta codebat-panel-button" : "codebat-panel-button",
	});
	button.addEventListener("click", onClick);
	return button;
}

function renderVariables(container: HTMLElement, ctx: IdeContext): void {
	panelHeader(container, "Variables", "live in the Python interpreter");
	const actions = el("div", "codebat-panel-actions", container);
	actionButton(actions, "Refresh", () => void ctx.refreshVariables(), true);
	if (!ctx.pythonReady()) {
		empty(container, "Set up Python, then run a file to see its variables.");
		return;
	}
	const nodes = ctx.state.variables;
	if (nodes.length === 0) {
		empty(container, "No variables yet. Run a file or a cell.");
		return;
	}

	const table = el("div", "codebat-variable-table", container);
	const renderNode = (node: typeof nodes[number], depth: number): void => {
		if (node.children.length > 0) {
			const details = table.createEl("details", { cls: "codebat-variable-group" });
			details.open = depth < 1;
			const summary = details.createEl("summary", { cls: "codebat-variable-row" });
			summary.setCssProps({ "padding-left": `${6 + depth * 12}px` });
			summary.createSpan({ cls: "codebat-variable-name", text: node.name });
			summary.createSpan({ cls: "codebat-variable-type", text: node.type });
			summary.createSpan({ cls: "codebat-variable-value", text: node.value });
			for (const child of node.children) renderNode(child, depth + 1);
			return;
		}
		const row = el("div", "codebat-variable-row", table);
		row.setCssProps({ "padding-left": `${6 + depth * 12}px` });
		row.createSpan({ cls: "codebat-variable-name", text: node.name });
		row.createSpan({ cls: "codebat-variable-type", text: node.type });
		row.createSpan({ cls: "codebat-variable-value", text: node.value });
	};
	for (const node of nodes) renderNode(node, 0);

	const frames = dataFrameNames(nodes);
	if (frames.length > 0) {
		const frameHeader = el("div", "codebat-panel-subheader", container);
		frameHeader.setText("Data frames");
		for (const name of frames) {
			const row = el("div", "codebat-frame-row", container);
			row.createSpan({ text: name });
			const button = row.createEl("button", { cls: "codebat-panel-button", text: "Table" });
			button.addEventListener("click", () => {
				void (async () => {
					row.empty();
					row.createSpan({ text: "Loading…" });
					try {
						const text = await ctx.request<string>("vars.table", { name });
						const parsed = parseVariableTable(typeof text === "string" ? text : JSON.stringify(text));
						row.empty();
						renderTable(row, parsed);
					} catch (error) {
						row.empty();
						row.createSpan({ text: error instanceof Error ? error.message : String(error) });
					}
				})();
			});
		}
	}
}

function renderTable(parent: HTMLElement, table: ReturnType<typeof parseVariableTable>): void {
	if (table.columns.length === 0) {
		parent.createSpan({ text: "No rows." });
		return;
	}
	const element = parent.createEl("table", { cls: "codebat-data-table is-scroll" });
	const head = element.createEl("thead").createEl("tr");
	for (const column of table.columns) head.createEl("th", { text: column });
	const body = element.createEl("tbody");
	for (const row of table.rows.slice(0, 200)) {
		const tr = body.createEl("tr");
		for (const cell of row) tr.createEl("td", { text: formatCell(cell) });
	}
	smallNote(parent, `${table.shape[0]} rows × ${table.shape[1]} columns${table.truncated ? " (first 200 shown)" : ""}`);
}

function renderDebug(container: HTMLElement, ctx: IdeContext): void {
	const state = ctx.state.debug;
	const live = state?.live === true;
	panelHeader(container, "Debugger", live ? "live pause" : "recorded run");
	const actions = el("div", "codebat-panel-actions", container);
	actionButton(actions, "Debug the file", () => void ctx.debugCurrent(), true);
	if (!state) {
		smallNote(
			container,
			"Set a breakpoint in the gutter, then press Debug the file. CodeBat pauses the running Python worker and shows its live variables.",
		);
		const active = ctx.active();
		const lines = active ? ctx.ide.breakpoints[active.path] ?? [] : [];
		if (lines.length > 0) smallNote(container, `Breakpoints at ${lines.join(", ")}.`);
		return;
	}
	if (ctx.state.busy === "debug" && !(live && state.paused)) {
		smallNote(container, "Running to the next breakpoint…");
		return;
	}
	if (state.error && state.events.length === 0) {
		smallNote(container, state.error);
		return;
	}
	const trace = { events: state.events, truncated: state.truncated, error: state.error };
	const session = live
		? null
		: new DebugSession(trace, ctx.ide.breakpoints[ctx.active()?.path ?? ""] ?? []);
	if (session) session.goTo(state.index);
	const current = live ? state.events[state.index] : session?.current();
	if (!current) {
		empty(container, live ? "Waiting for a breakpoint." : "The recording is empty.");
		return;
	}

	const controls = el("div", "codebat-debug-controls", container);
	const step = (command: DebugCommand): void => {
		if (live) {
			ctx.debugCommand(command);
			return;
		}
		if (command === "stop" || !session) return;
		const next = session.command(command);
		if (!next) {
			smallNote(container, "End of the recording.");
			return;
		}
		ctx.update({ debug: { ...state, index: session.currentIndex() } });
	};
	for (const [label, command] of [
		["Continue", "continue"],
		["Step over", "over"],
		["Step into", "into"],
		["Step out", "out"],
	] as const) {
		const button = controls.createEl("button", { cls: "codebat-panel-button", text: label });
		button.disabled = live && !state.paused;
		button.addEventListener("click", () => step(command));
	}
	if (live) {
		const stop = controls.createEl("button", { cls: "codebat-panel-button is-danger", text: "Stop" });
		stop.disabled = !state.paused;
		stop.addEventListener("click", () => step("stop"));
	}
	const progress = el("span", "codebat-debug-progress", controls);
	progress.setText(
		live
			? state.paused
				? "paused"
				: "running"
			: `${state.index + 1}/${state.events.length}${state.truncated ? " (truncated)" : ""}`,
	);

	const top = el("div", "codebat-debug-location", container);
	top.createSpan({ cls: "codebat-debug-line", text: `line ${current.line}` });
	top.createSpan({ cls: "codebat-debug-function", text: current.function });
	top.createSpan({ cls: "codebat-debug-kind", text: current.kind });
	if (current.exception) top.createSpan({ cls: "codebat-debug-exception", text: current.exception });
	top.addEventListener("click", () => {
		const active = ctx.active();
		if (active) void ctx.openPath(active.path, current.line);
	});

	const stackHeader = el("div", "codebat-panel-subheader", container);
	stackHeader.setText("Call stack");
	const stack = circleStack(current.stack);
	for (const frame of stack) {
		const row = el("div", "codebat-debug-frame", container);
		row.createSpan({ cls: "codebat-debug-frame-name", text: frame.function });
		row.createSpan({ cls: "codebat-debug-frame-line", text: `line ${frame.line}` });
		row.addEventListener("click", () => {
			const active = ctx.active();
			if (active) void ctx.openPath(active.path, frame.line);
		});
	}

	const localsHeader = el("div", "codebat-panel-subheader", container);
	localsHeader.setText("Variables at this step");
	if (!current.locals || current.locals.length === 0) {
		smallNote(container, current.locals ? "No local variables." : "No snapshot was kept for this step. Breakpoint steps always keep one.");
	} else {
		const list = el("div", "codebat-debug-locals", container);
		for (const local of current.locals) {
			const row = el("div", "codebat-variable-row", list);
			row.createSpan({ cls: "codebat-variable-name", text: local.name });
			row.createSpan({ cls: "codebat-variable-type", text: local.type });
			row.createSpan({ cls: "codebat-variable-value", text: local.value });
		}
	}
	if (state.error) smallNote(container, state.error);
	if (live && state.paused) {
		smallNote(container, "The worker is paused. Continue or step to let the program run again.");
	}
	if (session?.finished) smallNote(container, "The recording ended here.");
}

function circleStack(stack: Array<{ function: string; line: number }>): Array<{ function: string; line: number }> {
	return [...stack].reverse();
}

function renderConsole(container: HTMLElement, ctx: IdeContext): void {
	panelHeader(container, "Python console", "not a shell");
	const log = el("div", "codebat-console-log", container);
	const line = (text: string, cls = ""): void => {
		log.createDiv({ cls: `codebat-console-line ${cls}`.trim(), text });
		log.scrollTop = log.scrollHeight;
	};
	line("Python in the same interpreter as your file. No shell commands, no pip.", "muted");
	const form = el("div", "codebat-console-form", container);
	const prompt = form.createSpan({ cls: "codebat-console-prompt", text: ">>>" });
	void prompt;
	const input = form.createEl("input", { type: "text", cls: "codebat-console-input" });
	input.placeholder = "print(df.head())";
	const history: string[] = [];
	let historyIndex = 0;
	input.addEventListener("keydown", (event) => {
		if (event.key === "ArrowUp") {
			event.preventDefault();
			historyIndex = Math.max(0, historyIndex - 1);
			input.value = history[historyIndex] ?? "";
			return;
		}
		if (event.key === "ArrowDown") {
			event.preventDefault();
			historyIndex = Math.min(history.length, historyIndex + 1);
			input.value = history[historyIndex] ?? "";
			return;
		}
		if (event.key !== "Enter") return;
		event.preventDefault();
		const code = input.value.trim();
		if (!code) return;
		history.push(code);
		historyIndex = history.length;
		input.value = "";
		line(`>>> ${code}`, "input");
		if (!ctx.pythonReady()) {
			line("Python is not running. Press Set up Python in the pane first.", "error");
			return;
		}
		void ctx.runConsole(code, {
			onStdout: (text) => line(text.trimEnd()),
			onStderr: (text) => line(text.trimEnd(), "error"),
			onResult: (repr) => line(`→ ${repr}`, "result"),
			onImage: (data) => {
				const image = log.createEl("img", { cls: "codebat-figure", attr: { alt: "Figure" } });
				image.src = `data:image/png;base64,${data}`;
			},
			onError: (message) => line(message.trimEnd(), "error"),
			onDone: () => {
				log.scrollTop = log.scrollHeight;
			},
		});
	});
	const actions = el("div", "codebat-panel-actions", container);
	actionButton(actions, "Clear", () => {
		log.empty();
	});
	actionButton(actions, "Restart Python", () => {
		void (async () => {
			try {
				await ctx.runtime.restart();
				line("Python restarted. Variables are gone.", "muted");
			} catch (error) {
				line(error instanceof Error ? error.message : String(error), "error");
			}
		})();
	});
	smallNote(container, "cProfile and coverage.py can run here: import cProfile; cProfile.run('main()').");
	window.setTimeout(() => input.focus(), 20);
}

export function renderBottom(tab: BottomTab, container: HTMLElement, ctx: IdeContext): void {
	container.empty();
	switch (tab) {
		case "variables":
			renderVariables(container, ctx);
			return;
		case "debug":
			renderDebug(container, ctx);
			return;
		case "console":
			renderConsole(container, ctx);
			return;
		case "tests":
			renderTests(container, ctx);
			return;
		case "output":
			return;
	}
}

