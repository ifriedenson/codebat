import { Notice, TFile } from "obsidian";
import { formatBytes } from "../../core/output";
import { basenameOf } from "../../core/paths";
import {
	addSaved,
	BASE_PACKAGE_NAMES,
	buildPackageRows,
	ML_PACKAGES,
	removeSaved,
	UNSUPPORTED_PACKAGES,
} from "../../ide/packages";
import { outlineRows } from "../../ide/intelligence";
import { inspectPython } from "../../ide/inspections";
import { bookmarksForPath, toggleBookmark } from "../../ide/bookmarks";
import { summarize, type TestCaseResult } from "../../ide/testing";
import { shapeLabel } from "../../ide/datasets";
import type { ToolTab, IdeContext } from "../context";
import { openCommitDialog } from "../dialogs";

function el<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	cls: string | undefined,
	parent: HTMLElement,
): HTMLElementTagNameMap[K] {
	return parent.createEl(tag, cls ? { cls } : undefined);
}

function panelHeader(parent: HTMLElement, title: string): HTMLElement {
	const header = el("div", "codebat-panel-header", parent);
	header.createSpan({ cls: "codebat-panel-title", text: title });
	return header;
}

function empty(parent: HTMLElement, text: string): void {
	parent.createDiv({ cls: "codebat-panel-empty", text });
}

function smallNote(parent: HTMLElement, text: string): void {
	parent.createDiv({ cls: "codebat-panel-note", text });
}

function actionButton(parent: HTMLElement, text: string, onClick: () => void, cta = false): HTMLButtonElement {
	const button = parent.createEl("button", {
		text,
		cls: cta ? "mod-cta codebat-panel-button" : "codebat-panel-button",
	});
	button.addEventListener("click", onClick);
	return button;
}

function truncate(text: string, limit = 80): string {
	return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

function renderPackages(container: HTMLElement, ctx: IdeContext): void {
	panelHeader(container, "Packages");
	const actions = el("div", "codebat-panel-actions", container);
	actionButton(actions, "Refresh", () => void ctx.refreshPackages());
	const wheel = actions.createEl("button", { text: "Install wheel…", cls: "codebat-panel-button" });
	const fileInput = container.createEl("input", { type: "file" });
	fileInput.accept = ".whl";
	fileInput.addClass("is-hidden");
	fileInput.addEventListener("change", () => {
		const file = fileInput.files?.[0];
		if (file) void ctx.installWheel(file);
		fileInput.value = "";
	});
	wheel.addEventListener("click", () => fileInput.click());

	const totals = ctx.state.packages.reduce((sum, item) => sum + (item.sizeBytes ?? 0), 0);
	smallNote(
		container,
		`Runtime cache ${formatBytes(ctx.state.cacheBytes)} · wheels in memory ${formatBytes(totals)}`,
	);

	if (!ctx.pythonReady()) {
		const setup = el("div", "codebat-panel-setup", container);
		setup.createDiv({ text: "Set up Python to list versions and load packages." });
		actionButton(setup, "Set up Python", () => void ctx.installRuntime(), true);
	}

	const rows = buildPackageRows(ML_PACKAGES, ctx.state.packages, ctx.ide.savedPackages);
	for (const row of rows) {
		const card = el("div", "codebat-package", container);
		const top = el("div", "codebat-package-top", card);
		top.createSpan({ cls: "codebat-package-name", text: row.name });
		top.createSpan({
			cls: "codebat-package-version",
			text: row.installedVersion ?? row.version ?? "",
		});
		top.createSpan({
			cls: `codebat-badge ${row.support === "bundled" ? "is-offline" : "is-online"}`,
			text: row.support === "bundled" ? "offline" : "online",
		});
		if (row.saved) top.createSpan({ cls: "codebat-badge is-saved", text: "kept" });
		card.createDiv({ cls: "codebat-package-summary", text: row.summary });
		if (row.reason) card.createDiv({ cls: "codebat-package-reason", text: row.reason });
		const buttons = el("div", "codebat-package-actions", card);
		if (row.support === "bundled") {
			if (row.installed) {
				buttons.createSpan({ cls: "codebat-package-state", text: "loaded" });
			} else {
				actionButton(buttons, "Load", () => void ctx.loadPackage(row.name));
			}
		} else if (row.installed) {
			buttons.createSpan({ cls: "codebat-package-state", text: "installed this session" });
		} else {
			actionButton(buttons, "Install", () => void ctx.installPackage(row.name));
		}
		if (row.saved) {
			actionButton(buttons, "Stop keeping", () => {
				ctx.ide.savedPackages = removeSaved(ctx.ide.savedPackages, row.name);
				ctx.saveIde();
				ctx.refresh();
			});
		} else {
			actionButton(buttons, "Keep", () => {
				ctx.ide.savedPackages = addSaved(ctx.ide.savedPackages, row.name);
				ctx.saveIde();
				ctx.refresh();
			});
		}
		if (row.installed && !(BASE_PACKAGE_NAMES as readonly string[]).includes(row.name)) {
			actionButton(buttons, "Remove", () => void ctx.removePackage(row.name));
		}
	}

	if (ctx.state.packageError) smallNote(container, ctx.state.packageError);

	const cannotHeader = el("div", "codebat-panel-subheader", container);
	cannotHeader.setText("Cannot run in the browser");
	for (const spec of UNSUPPORTED_PACKAGES) {
		const card = el("div", "codebat-package is-cannot", container);
		const top = el("div", "codebat-package-top", card);
		top.createSpan({ cls: "codebat-package-name", text: spec.name });
		top.createSpan({ cls: "codebat-badge is-cannot", text: "cannot" });
		card.createDiv({ cls: "codebat-package-summary", text: spec.summary });
		if (spec.reason) card.createDiv({ cls: "codebat-package-reason", text: spec.reason });
	}
	smallNote(
		container,
		"Keeping a package saves it in the vault. Bundled packages load from the offline cache on start. Online packages are installed again after Python restarts, and that install needs a network connection.",
	);
}

function renderData(container: HTMLElement, ctx: IdeContext): void {
	panelHeader(container, "Data");
	const paths = ctx.vaultPaths("data");
	if (paths.length === 0) {
		empty(container, "No CSV, Excel or image files in this vault yet.");
		return;
	}
	const active = ctx.active()?.path;
	const select = container.createEl("select", { cls: "dropdown codebat-panel-select" });
	for (const path of paths) {
		const option = select.createEl("option", { text: path });
		option.value = path;
	}
	const initial = ctx.state.dataPath ?? (active && paths.includes(active) ? active : paths[0]);
	select.value = initial;
	const actions = el("div", "codebat-panel-actions", container);
	actionButton(actions, "Preview", () => void ctx.previewDataset(select.value), true);
	if (active && paths.includes(active) && /[.](csv|tsv)$/i.test(active)) {
		actionButton(actions, "Open in editor", () => {
			void ctx.openPath(active);
		});
	}

	const summary = ctx.state.data;
	if (!summary) {
		smallNote(container, "Pick a file. CSV previews work before Python starts; Excel and images need the runtime.");
		return;
	}
	if (ctx.state.dataBusy) smallNote(container, "Reading the file…");
	smallNote(container, `${basenameOf(summary.path)} · ${shapeLabel(summary)}${summary.truncated ? " (preview)" : ""}`);
	if (summary.note) smallNote(container, summary.note);

	if (summary.kind === "image") {
		const file = ctx.app.vault.getAbstractFileByPath(summary.path);
		if (file instanceof TFile) {
			const image = container.createEl("img", { cls: "codebat-data-image" });
			image.src = ctx.app.vault.getResourcePath(file);
			image.alt = basenameOf(summary.path);
		}
	}

	if (summary.columns.length > 0) {
		// The sidebar is narrow at every window size. Cards keep every value readable
		// without a table wider than the panel or a hidden horizontal scroll.
		const cards = container.createDiv({ cls: "codebat-data-cards" });
		for (const [index, row] of summary.preview.slice(0, 12).entries()) {
			const card = cards.createDiv({ cls: "codebat-data-card" });
			card.createDiv({ cls: "codebat-data-row", text: `row ${index + 1}` });
			const fields = card.createDiv({ cls: "codebat-data-fields" });
			for (let column = 0; column < summary.columns.length; column++) {
				const field = fields.createDiv({ cls: "codebat-data-field" });
				const name = summary.columns[column].name;
				field.createSpan({ cls: "codebat-data-name", text: name });
				const value = field.createSpan({ cls: "codebat-data-value", text: row[column] ?? "" });
				value.setAttribute("title", `${name}: ${row[column] ?? ""}`);
			}
		}
		if (summary.preview.length > 12) {
			smallNote(container, `Showing 12 of ${summary.preview.length} preview rows.`);
		}
		smallNote(
			container,
			summary.columns.map((column) => `${column.name}: ${column.dtype}`).join(" · "),
		);
	}
}

function renderOutline(container: HTMLElement, ctx: IdeContext): void {
	panelHeader(container, "Outline");
	const active = ctx.active();
	if (!active) {
		empty(container, "Open a file to see its symbols.");
		return;
	}
	const rows = outlineRows(active.text);
	if (rows.length === 0) {
		empty(container, "No functions, classes or variables yet.");
		return;
	}
	for (const row of rows) {
		const item = container.createDiv({ cls: `codebat-outline-row is-${row.kind}` });
		item.setCssProps({ "padding-left": `${8 + row.depth * 12}px` });
		item.createSpan({ cls: "codebat-outline-name", text: row.label });
		item.createSpan({ cls: "codebat-outline-line", text: String(row.line) });
		item.setAttribute("title", row.detail);
		item.addEventListener("click", () => {
			void ctx.openPath(active.path, row.line);
		});
		if (row.kind !== "variable") {
			const rename = item.createEl("button", { cls: "codebat-outline-rename", text: "Rename" });
			rename.setAttribute("aria-label", `Rename ${row.label} in the vault`);
			rename.addEventListener("click", (event) => {
				event.stopPropagation();
				ctx.openRename(row.label);
			});
		}
	}
}

function renderProblems(container: HTMLElement, ctx: IdeContext): void {
	panelHeader(container, "Problems");
	const active = ctx.active();
	const actions = el("div", "codebat-panel-actions", container);
	actionButton(actions, "Re-check", () => {
		ctx.update({
			diagnostics: active ? inspectPython(active.text, { maxLineLength: ctx.settings.formatLineLength }) : [],
		});
	});
	const diagnostics = ctx.state.diagnostics;
	if (diagnostics.length === 0) {
		empty(container, active ? "No problems found." : "Open a Python file to check it.");
		return;
	}
	const counts = { error: 0, warning: 0, info: 0 };
	for (const diagnostic of diagnostics) counts[diagnostic.severity]++;
	smallNote(
		container,
		`${counts.error} error${counts.error === 1 ? "" : "s"} · ${counts.warning} warning${counts.warning === 1 ? "" : "s"}`,
	);
	for (const diagnostic of diagnostics) {
		const row = el("div", `codebat-problem is-${diagnostic.severity}`, container);
		const head = el("div", "codebat-problem-head", row);
		head.createSpan({ cls: "codebat-problem-line", text: `line ${diagnostic.line}` });
		head.createSpan({ cls: "codebat-problem-code", text: diagnostic.code });
		row.createDiv({ cls: "codebat-problem-message", text: diagnostic.message });
		row.addEventListener("click", () => {
			if (active) void ctx.openPath(active.path, diagnostic.line);
		});
		if (diagnostic.fix) {
			const fix = row.createEl("button", { cls: "codebat-problem-fix", text: diagnostic.fix.title });
			fix.addEventListener("click", (event) => {
				event.stopPropagation();
				if (!active) return;
				ctx.applyEdits(
					diagnostic.fix?.edits.map((edit) => ({
						startLine: edit.line,
						startColumn: edit.startColumn,
						endLine: edit.line,
						endColumn: edit.endColumn,
						text: edit.text,
					})) ?? [],
				);
			});
		}
	}
}

export function renderTests(container: HTMLElement, ctx: IdeContext): void {
	panelHeader(container, "Tests");
	const actions = el("div", "codebat-panel-actions", container);
	actionButton(actions, "Discover", () => void ctx.refreshTestTree());
	actionButton(actions, "Run all", () => void ctx.runTests("__all__"), true);
	smallNote(container, "pytest runs inside the offline runtime. Run one test, one file or all tests. Click a failure to jump to its line.");

	if (ctx.state.testDiscoveryBusy) smallNote(container, "Finding test files…");
	if (ctx.state.busy === "tests") smallNote(container, "Running pytest…");

	const summary = ctx.state.tests;
	if (summary) {
		const head = el("div", "codebat-tests-summary", container);
		head.setText(summarize(summary));
		if (summary.total === 0) {
			smallNote(container, truncate(summary.raw.split("\n").slice(-8).join("\n"), 800));
		} else if (summary.raw.includes("ERROR collecting")) {
			smallNote(container, "Some test modules did not import. Run one file to see its traceback.");
		}
	}

	if (ctx.state.testFiles.length === 0) {
		if (!ctx.state.testDiscoveryBusy) empty(container, "No test_*.py or *_test.py files with tests in this vault.");
		return;
	}

	const results = new Map((summary?.cases ?? []).map((item) => [item.nodeId, item]));
	for (const file of ctx.state.testFiles) {
		const fileBox = container.createEl("details", { cls: "codebat-test-file" });
		fileBox.open = true;
		const fileHead = fileBox.createEl("summary", { cls: "codebat-test-file-head" });
		fileHead.createSpan({ cls: "codebat-test-file-name", text: file.path });
		fileHead.createSpan({ cls: "codebat-test-count", text: `${file.total}` });
		const runFile = fileHead.createEl("button", { cls: "codebat-test-run", text: "▶ File" });
		runFile.setAttribute("aria-label", `Run tests in ${file.path}`);
		runFile.addEventListener("click", (event) => {
			event.preventDefault();
			event.stopPropagation();
			void ctx.runTests(file.path);
		});

		for (const test of file.tests) renderTestRow(fileBox, file.path, test.name, test.nodeId, test.line, results, ctx);
		for (const klass of file.classes) {
			const classBox = fileBox.createEl("details", { cls: "codebat-test-class" });
			classBox.open = true;
			const classHead = classBox.createEl("summary", { cls: "codebat-test-class-head" });
			classHead.createSpan({ cls: "codebat-test-class-name", text: klass.name });
			classHead.createSpan({ cls: "codebat-test-count", text: `${klass.tests.length}` });
			for (const test of klass.tests) renderTestRow(classBox, file.path, test.name, test.nodeId, test.line, results, ctx);
		}
	}
}

function relativeResult(
	results: Map<string, TestCaseResult>,
	path: string,
	nodeId: string,
): TestCaseResult | undefined {
	const short = nodeId.split("::").slice(1).join("::");
	const base = path.split("/").pop() ?? path;
	for (const item of results.values()) {
		const itemShort = item.nodeId.split("::").slice(1).join("::");
		const itemBase = item.file.split("/").pop() ?? item.file;
		if (itemShort === short && (itemBase === base || item.nodeId.endsWith(nodeId))) return item;
	}
	return undefined;
}

function renderTestRow(
	parent: HTMLElement,
	path: string,
	name: string,
	nodeId: string,
	line: number,
	results: Map<string, TestCaseResult>,
	ctx: IdeContext,
): void {
	const result = results.get(nodeId) ?? relativeResult(results, path, nodeId);
	const row = el("div", `codebat-test is-${result?.outcome ?? "idle"}`, parent);
	const top = el("div", "codebat-test-head", row);
	const run = top.createEl("button", { cls: "codebat-test-run", text: "▶" });
	run.setAttribute("aria-label", `Run ${name}`);
	run.addEventListener("click", (event) => {
		event.stopPropagation();
		void ctx.runTests(nodeId);
	});
	const main = top.createDiv({ cls: "codebat-test-main" });
	main.createSpan({ cls: "codebat-test-name", text: name });
	const meta = main.createSpan({ cls: "codebat-test-meta" });
	meta.createSpan({ cls: "codebat-test-line", text: `line ${line}` });
	if (result) meta.createSpan({ cls: "codebat-test-duration", text: `${Math.round(result.durationMs)} ms` });
	if (result) top.createSpan({ cls: `codebat-test-state is-${result.outcome}`, text: result.outcome });
	row.addEventListener("click", () => void ctx.openPath(path, result?.line ?? line));
	if (result && (result.outcome === "failed" || result.outcome === "error") && result.message) {
		const message = row.createEl("pre", { cls: "codebat-test-message" });
		message.setText(result.message);
	}
}

function renderGit(container: HTMLElement, ctx: IdeContext): void {
	panelHeader(container, "Git");
	const actions = el("div", "codebat-panel-actions", container);
	actionButton(actions, "Read status and diff", () => void ctx.refreshGit(), true);
	actionButton(actions, "Commit locally", () => openCommitDialog(ctx));
	smallNote(
		container,
		"CodeBat can write one local commit for the open file and the tracked changes around it. It never pushes.",
	);
	if (ctx.state.gitBusy) smallNote(container, "Reading git…");
	const pre = container.createEl("pre", { cls: "codebat-panel-pre" });
	pre.setText(ctx.state.git ?? "Open a file, then read its status.");
}

function renderTodo(container: HTMLElement, ctx: IdeContext): void {
	panelHeader(container, "TODO");
	const actions = el("div", "codebat-panel-actions", container);
	actionButton(actions, "Scan the vault", () => void ctx.scanTodos(), true);
	if (!ctx.state.todoScanned) {
		smallNote(container, "Finds TODO, FIXME, HACK, XXX and NOTE in Python and JavaScript comments.");
		return;
	}
	if (ctx.state.todos.length === 0) {
		empty(container, "No TODO tags found.");
		return;
	}
	for (const item of ctx.state.todos) {
		const row = el("div", "codebat-todo", container);
		row.createSpan({ cls: `codebat-todo-kind is-${item.kind.toLowerCase()}`, text: item.kind });
		row.createSpan({ cls: "codebat-todo-text", text: truncate(item.text || "no note", 90) });
		row.createSpan({ cls: "codebat-todo-path", text: `${item.path}:${item.line}` });
		row.addEventListener("click", () => void ctx.openPath(item.path, item.line));
	}
}

function renderBookmarks(container: HTMLElement, ctx: IdeContext): void {
	panelHeader(container, "Bookmarks");
	const active = ctx.active();
	const editor = ctx.editor();
	const actions = el("div", "codebat-panel-actions", container);
	actionButton(actions, "Bookmark this line", () => {
		if (!active || !editor) {
			new Notice("Open a file first.");
			return;
		}
		const line = editor.getPosition()?.lineNumber ?? 1;
		const text = active.text.split(/\r?\n/)[line - 1] ?? "";
		ctx.ide.bookmarks = toggleBookmark(ctx.ide.bookmarks, { path: active.path, line, label: text.trim() });
		ctx.saveIde();
		ctx.refresh();
	}, true);
	if (ctx.ide.bookmarks.length === 0) {
		empty(container, "No bookmarks yet.");
		return;
	}
	for (const bookmark of ctx.ide.bookmarks) {
		const row = el("div", "codebat-bookmark", container);
		const head = el("div", "codebat-bookmark-head", row);
		head.createSpan({ cls: "codebat-bookmark-name", text: basenameOf(bookmark.path) });
		head.createSpan({ cls: "codebat-bookmark-line", text: String(bookmark.line) });
		if (bookmark.label) row.createDiv({ cls: "codebat-bookmark-text", text: truncate(bookmark.label) });
		row.addEventListener("click", () => void ctx.openPath(bookmark.path, bookmark.line));
		const remove = row.createEl("button", {
			cls: "codebat-bookmark-remove",
			text: "×",
		});
		remove.setAttribute("aria-label", "Remove bookmark");
		remove.addEventListener("click", (event) => {
			event.stopPropagation();
			ctx.ide.bookmarks = ctx.ide.bookmarks.filter(
				(item) => !(item.path === bookmark.path && item.line === bookmark.line),
			);
			ctx.saveIde();
			ctx.refresh();
		});
	}
	if (active && ctx.ide.bookmarks.some((item) => item.path === active.path)) {
		smallNote(container, `${bookmarksForPath(ctx.ide.bookmarks, active.path).length} in ${basenameOf(active.path)}.`);
	}
}

export function renderSidebar(tab: ToolTab, container: HTMLElement, ctx: IdeContext): void {
	container.empty();
	switch (tab) {
		case "files":
			return;
		case "packages":
			renderPackages(container, ctx);
			return;
		case "data":
			renderData(container, ctx);
			return;
		case "outline":
			renderOutline(container, ctx);
			return;
		case "problems":
			renderProblems(container, ctx);
			return;
		case "tests":
			renderTests(container, ctx);
			return;
		case "git":
			renderGit(container, ctx);
			return;
		case "todo":
			renderTodo(container, ctx);
			return;
		case "bookmarks":
			renderBookmarks(container, ctx);
			return;
	}
}
