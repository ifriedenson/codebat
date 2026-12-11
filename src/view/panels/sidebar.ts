import { Notice, TFile } from "obsidian";
import { formatBytes } from "../../core/output";
import { basenameOf, dirnameOf } from "../../core/paths";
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
import { pytestLocation, summarize } from "../../ide/testing";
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
	const active = ctx.active();
	const defaultTarget = active ? `${dirnameOf(active.path) ? `${dirnameOf(active.path)}/` : ""}${basenameOf(active.path)}` : "";
	const input = container.createEl("input", {
		type: "text",
		cls: "codebat-panel-input",
	});
	input.placeholder = "A test file or folder in the vault";
	input.value = ctx.state.testTarget || defaultTarget;
	input.addEventListener("change", () => {
		ctx.state.testTarget = input.value.trim();
	});
	const actions = el("div", "codebat-panel-actions", container);
	actionButton(actions, "Run tests", () => void ctx.runTests(input.value.trim() || undefined), true);
	smallNote(container, "pytest runs inside the offline runtime. Click a failure to jump to its line.");

	if (ctx.state.busy === "tests") {
		smallNote(container, "Running pytest…");
		return;
	}
	const summary = ctx.state.tests;
	if (!summary) {
		empty(container, "No test run yet.");
		return;
	}
	const head = el("div", "codebat-tests-summary", container);
	head.setText(summarize(summary));
	if (summary.total === 0) {
		smallNote(container, truncate(summary.raw.split("\n").slice(-8).join("\n"), 800));
		return;
	}
	for (const item of summary.cases) {
		const row = el("div", `codebat-test is-${item.outcome}`, container);
		const top = el("div", "codebat-test-head", row);
		top.createSpan({ cls: "codebat-test-name", text: item.name });
		top.createSpan({ cls: "codebat-test-duration", text: `${Math.round(item.durationMs)} ms` });
		const line = item.line ?? pytestLocation(item.message, item.file);
		if (item.outcome !== "passed") {
			row.createDiv({ cls: "codebat-test-message", text: truncate(item.message, 600) });
		}
		row.addEventListener("click", () => {
			const path = item.file.replace(/^\/vault\//, "");
			const target = path || active?.path;
			if (target) void ctx.openPath(target, line ?? 1);
		});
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
