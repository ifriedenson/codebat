import { Modal, Notice, Setting } from "obsidian";
import {
	groupMatches,
	replaceInText,
	replaceMatchInText,
	searchInText,
	type SearchMatch,
	type SearchOptions,
} from "../ide/search";
import { PARITY_ROWS, cannotRows } from "../ide/parity";
import { formatArguments, parseArguments } from "../ide/runConfigs";
import {
	applyScopeRename,
	checkNewName,
	countEdits,
	withinAnalyseLimit,
	toCodePointColumn,
	MAX_RENAME_FILES,
	type PythonFile,
	type RenameRefusal,
	type ScopeRenamePlan,
	type ScopeRenameResponse,
} from "../ide/rename";
import {
	fileHeading,
	fill,
	kindText,
	panelText,
	refusalText,
	summaryText,
	uiLanguage,
} from "../ide/locale";
import { diffLines, previewLines } from "../ide/diff";
import { extractFunction, extractVariable, RefactorError, type Selection } from "../ide/refactor";
import { basenameOf, dirnameOf } from "../core/paths";
import type { IdeContext } from "./context";

function buttonRow(parent: HTMLElement): HTMLElement {
	return parent.createDiv({ cls: "codebat-modal-buttons" });
}

export function openCannotDialog(ctx: IdeContext): void {
	const modal = new Modal(ctx.app);
	const { contentEl } = modal;
	contentEl.empty();
	contentEl.addClass("codebat-modal");
	new Setting(contentEl).setName("What CodeBat cannot do").setHeading();
	contentEl.createEl("p", {
		cls: "codebat-modal-muted",
		text: "These need a server, a native library, a GPU or a feature the browser does not have. CodeBat shows the limit instead of pretending.",
	});
	const list = contentEl.createDiv({ cls: "codebat-cannot-list" });
	for (const row of cannotRows()) {
		const item = list.createDiv({ cls: "codebat-cannot-item" });
		item.createEl("strong", { text: row.feature });
		item.createEl("span", { text: row.detail });
	}
	const later = PARITY_ROWS.filter((row) => row.state === "partial");
	if (later.length > 0) {
		new Setting(contentEl).setName("Works with a limit").setHeading();
		const limited = contentEl.createDiv({ cls: "codebat-cannot-list" });
		for (const row of later) {
			const item = limited.createDiv({ cls: "codebat-cannot-item" });
			item.createEl("strong", { text: row.feature });
			item.createEl("span", { text: row.detail });
		}
	}
	const buttons = buttonRow(contentEl);
	const close = buttons.createEl("button", { text: "Close", cls: "mod-cta" });
	close.addEventListener("click", () => modal.close());
	modal.open();
}

export function openShortcutsDialog(ctx: IdeContext): void {
	const modal = new Modal(ctx.app);
	const { contentEl } = modal;
	contentEl.addClass("codebat-modal");
	new Setting(contentEl).setName("Keyboard shortcuts").setHeading();
	const rows: Array<[string, string]> = [
		["Ctrl/Cmd + Enter", "Run the file"],
		["Shift + Enter", "Run the cell at the cursor"],
		["Ctrl/Cmd + Shift + Enter", "Run all cells"],
		["Ctrl/Cmd + Shift + L", "Run the selection"],
		["Ctrl/Cmd + S", "Save"],
		["Ctrl/Cmd + Shift + F", "Search the vault"],
		["F2 / Shift + F6", "Rename the name at the cursor"],
		["Ctrl/Cmd + Alt + L", "Format with Black"],
		["Ctrl/Cmd + Alt + D", "Debug the file"],
		["Ctrl/Cmd + Alt + V", "Variables"],
		["Ctrl/Cmd + Alt + T", "Tests"],
		["Alt + Enter", "Quick fix at the cursor"],
		["Ctrl/Cmd + /", "Toggle comment (editor)"],
	];
	const table = contentEl.createEl("table", { cls: "codebat-shortcuts" });
	for (const [keys, action] of rows) {
		const row = table.createEl("tr");
		row.createEl("td").createEl("kbd", { text: keys });
		row.createEl("td", { text: action });
	}
	contentEl.createEl("p", {
		cls: "codebat-modal-muted",
		text: "CodeBat avoids shortcuts Obsidian already uses. Every action is also in the pane menu.",
	});
	const buttons = buttonRow(contentEl);
	const close = buttons.createEl("button", { text: "Close", cls: "mod-cta" });
	close.addEventListener("click", () => modal.close());
	modal.open();
}

export function openCommitDialog(ctx: IdeContext): void {
	const modal = new Modal(ctx.app);
	const { contentEl } = modal;
	contentEl.addClass("codebat-modal");
	contentEl.addClass("codebat-git-modal");
	new Setting(contentEl).setName("Commit to the vault repository").setHeading();
	contentEl.createEl("p", {
		cls: "codebat-modal-muted",
		text: "CodeBat writes one local commit. It does not stage anything else and it does not push.",
	});

	const status = contentEl.createDiv({ cls: "codebat-panel-note", text: "Reading the changes…" });
	const list = contentEl.createDiv({ cls: "codebat-git-changes" });
	const message = contentEl.createEl("input", {
		type: "text",
		cls: "codebat-modal-input",
	});
	message.placeholder = "Commit message";
	const name = contentEl.createEl("input", { type: "text", cls: "codebat-modal-input" });
	name.placeholder = "Author name";
	name.value = ctx.settings.gitAuthorName;
	const email = contentEl.createEl("input", { type: "email", cls: "codebat-modal-input" });
	email.placeholder = "Author email";
	email.value = ctx.settings.gitAuthorEmail;

	const confirm = contentEl.createEl("label", { cls: "codebat-git-confirm" });
	const checkbox = confirm.createEl("input", { type: "checkbox" });
	confirm.appendText(" I understand this writes a local commit and does not push.");

	const buttons = buttonRow(contentEl);
	const cancel = buttons.createEl("button", { text: "Cancel" });
	cancel.addEventListener("click", () => modal.close());
	const commit = buttons.createEl("button", { text: "Commit locally", cls: "mod-cta" });
	commit.disabled = true;
	let changes = 0;

	void (async () => {
		try {
			const preview = await ctx.gitPreview();
			changes = preview.preview.changes.length;
			status.setText(
				changes === 0
					? "No changes to commit."
					: `${changes} change${changes === 1 ? "" : "s"} on ${preview.preview.branch}.`,
			);
			for (const change of preview.preview.changes) {
				const row = list.createDiv({ cls: "codebat-git-change" });
				row.createSpan({ cls: `codebat-git-state is-${change.state}`, text: change.state[0].toUpperCase() });
				row.createSpan({ text: change.path });
			}
			commit.disabled = changes === 0 || !checkbox.checked;
		} catch (error) {
			changes = 0;
			status.setText(error instanceof Error ? error.message : String(error));
		}
	})();

	checkbox.addEventListener("change", () => {
		commit.disabled = changes === 0 || !checkbox.checked;
	});
	commit.addEventListener("click", () => {
		void (async () => {
			commit.disabled = true;
			cancel.disabled = true;
			try {
				const result = await ctx.commitGit({
					message: message.value,
					authorName: name.value,
					authorEmail: email.value,
				});
				ctx.settings.gitAuthorName = name.value.trim();
				ctx.settings.gitAuthorEmail = email.value.trim();
				await ctx.saveSettings();
				new Notice(`Committed ${result.sha.slice(0, 8)} on ${result.branch}. Nothing was pushed.`);
				modal.close();
			} catch (error) {
				new Notice(`Commit failed: ${error instanceof Error ? error.message : String(error)}`);
				commit.disabled = false;
				cancel.disabled = false;
			}
		})();
	});
	modal.open();
	window.setTimeout(() => message.focus(), 30);
}

function renderDiff(parent: HTMLElement, before: string, after: string): void {
	const lines = previewLines(diffLines(before, after));
	const block = parent.createEl("pre", { cls: "codebat-diff" });
	for (const line of lines) {
		const row = block.createDiv({ cls: `codebat-diff-line is-${line.kind}` });
		row.createSpan({ cls: "codebat-diff-sign", text: line.kind === "add" ? "+" : line.kind === "del" ? "-" : " " });
		row.createSpan({ text: line.text });
	}
}

function confirmChange(
	ctx: IdeContext,
	title: string,
	detail: string,
	onConfirm: () => void | Promise<void>,
): void {
	const modal = new Modal(ctx.app);
	const { contentEl } = modal;
	contentEl.addClass("codebat-modal");
	new Setting(contentEl).setName(title).setHeading();
	contentEl.createEl("p", { cls: "codebat-modal-muted", text: detail });
	const buttons = buttonRow(contentEl);
	const cancel = buttons.createEl("button", { text: "Cancel" });
	cancel.addEventListener("click", () => modal.close());
	const confirm = buttons.createEl("button", { text: "Confirm", cls: "mod-cta" });
	confirm.addEventListener("click", () => {
		confirm.disabled = true;
		modal.close();
		void onConfirm();
	});
	modal.open();
}

export function openSearchDialog(ctx: IdeContext): void {
	const modal = new Modal(ctx.app);
	const { contentEl } = modal;
	contentEl.addClass("codebat-modal");
	contentEl.addClass("codebat-search-modal");
	new Setting(contentEl).setName("Search and replace in the vault").setHeading();

	const form = contentEl.createDiv({ cls: "codebat-search-form" });
	const input = form.createEl("input", { type: "search", cls: "codebat-search-input" });
	input.placeholder = "Text or regular expression";
	const replacement = form.createEl("input", { type: "text", cls: "codebat-search-input" });
	replacement.placeholder = "Replace with (literal text)";
	const scopeRow = form.createDiv({ cls: "codebat-search-options" });
	const scopeLabel = scopeRow.createEl("label");
	scopeLabel.appendText("Folder ");
	const folder = scopeLabel.createEl("select", { cls: "dropdown" });
	folder.createEl("option", { text: "Whole vault", value: "" });
	const folders = [...new Set(ctx.vaultPaths("text").map((path) => dirnameOf(path)).filter(Boolean))].sort();
	for (const path of folders) folder.createEl("option", { text: path, value: path });
	const optionsRow = form.createDiv({ cls: "codebat-search-options" });
	const caseBox = optionsRow.createEl("label");
	const caseInput = caseBox.createEl("input", { type: "checkbox" });
	caseBox.appendText(" Case sensitive");
	const regexBox = optionsRow.createEl("label");
	const regexInput = regexBox.createEl("input", { type: "checkbox" });
	regexBox.appendText(" Regex");
	const wordBox = optionsRow.createEl("label");
	const wordInput = wordBox.createEl("input", { type: "checkbox" });
	wordBox.appendText(" Whole word");
	wordInput.checked = true;

	const summary = contentEl.createDiv({ cls: "codebat-search-summary" });
	const results = contentEl.createDiv({ cls: "codebat-search-results" });
	let timer: number | null = null;
	let generation = 0;
	let allMatches: SearchMatch[] = [];

	const textFor = async (path: string): Promise<string | null> => {
		const active = ctx.active();
		return active?.path === path ? active.text : ctx.readText(path);
	};

	const replaceMatches = async (matches: readonly SearchMatch[]): Promise<void> => {
		const byPath = new Map<string, SearchMatch[]>();
		for (const match of matches) {
			const list = byPath.get(match.path) ?? [];
			list.push(match);
			byPath.set(match.path, list);
		}
		const activePath = ctx.active()?.path;
		for (const [path, list] of byPath) {
			const text = await textFor(path);
			if (text === null) continue;
			const changed =
				list.length === 1
					? replaceMatchInText(text, list[0], replacement.value)
					: replaceInText(text, list, replacement.value);
			await ctx.writeText(path, changed);
			if (path === activePath) ctx.setEditorText(changed);
		}
		new Notice(`Replaced ${matches.length} match${matches.length === 1 ? "" : "es"} in ${byPath.size} file${byPath.size === 1 ? "" : "s"}.`);
		await run();
	};

	const run = async (): Promise<void> => {
		const query = input.value;
		generation++;
		const mine = generation;
		results.empty();
		allMatches = [];
		if (!query) {
			summary.setText("");
			return;
		}
		const options: SearchOptions = {
			caseSensitive: caseInput.checked,
			regex: regexInput.checked,
			wholeWord: wordInput.checked,
		};
		const prefix = folder.value ? `${folder.value}/` : "";
		const paths = ctx.vaultPaths("text").filter((path) => !prefix || path.startsWith(prefix)).slice(0, 1200);
		for (const path of paths) {
			const text = await textFor(path);
			if (text === null) continue;
			allMatches.push(...searchInText(path, text, query, { ...options, maxResults: 5000 - allMatches.length }));
			if (allMatches.length >= 5000) break;
		}
		if (mine !== generation) return;
		summary.setText(
			`${allMatches.length} match${allMatches.length === 1 ? "" : "es"} in ${new Set(allMatches.map((m) => m.path)).size} file${new Set(allMatches.map((m) => m.path)).size === 1 ? "" : "s"}${allMatches.length >= 5000 ? " (first 5,000)" : ""}`,
		);
		if (allMatches.length === 0) {
			results.createDiv({ cls: "codebat-panel-empty", text: "No matches." });
			return;
		}
		for (const group of groupMatches(allMatches).slice(0, 100)) {
			results.createDiv({ cls: "codebat-search-file", text: group.path });
			for (const match of group.matches.slice(0, 40)) {
				const row = results.createDiv({ cls: "codebat-search-hit" });
				row.createSpan({ cls: "codebat-search-line", text: String(match.line) });
				row.createSpan({ text: match.text });
				const one = row.createEl("button", { cls: "codebat-search-replace", text: "Replace" });
				one.setAttribute("aria-label", "Replace this match");
				one.addEventListener("click", (event) => {
					event.stopPropagation();
					confirmChange(
						ctx,
						"Replace one match?",
						`1 match in 1 file changes: ${match.path}:${match.line}.`,
						() => replaceMatches([match]),
					);
				});
				row.addEventListener("click", () => {
					modal.close();
					void ctx.openPath(match.path, match.line);
				});
			}
		}
	};

	input.addEventListener("input", () => {
		if (timer !== null) window.clearTimeout(timer);
		timer = window.setTimeout(() => {
			timer = null;
			void run();
		}, 180);
	});
	for (const box of [caseInput, regexInput, wordInput]) {
		box.addEventListener("change", () => void run());
	}
	folder.addEventListener("change", () => void run());
	const buttons = buttonRow(contentEl);
	const close = buttons.createEl("button", { text: "Close" });
	close.addEventListener("click", () => modal.close());
	const replaceAll = buttons.createEl("button", { text: "Replace all", cls: "mod-cta" });
	replaceAll.addEventListener("click", () => {
		if (allMatches.length === 0) return;
		const files = new Set(allMatches.map((match) => match.path)).size;
		confirmChange(
			ctx,
			"Replace all matches?",
			`${allMatches.length} match${allMatches.length === 1 ? "" : "es"} in ${files} file${files === 1 ? "" : "s"} change. Open files stay in sync with the vault.`,
			() => replaceMatches(allMatches),
		);
	});
	modal.open();
	window.setTimeout(() => input.focus(), 30);
}

function nameProblemText(language: ReturnType<typeof uiLanguage>, problem: string | null): string {
	switch (problem) {
		case "empty":
			return panelText(language, "problem_empty");
		case "syntax":
			return panelText(language, "problem_syntax");
		case "keyword":
			return panelText(language, "problem_keyword");
		case "same":
			return panelText(language, "problem_same");
		default:
			return "";
	}
}

/** Why CodeBat will not do this rename, in the language of the interface. */
export function openRenameRefusal(ctx: IdeContext, refusal: RenameRefusal): void {
	const language = uiLanguage();
	const modal = new Modal(ctx.app);
	const { contentEl } = modal;
	contentEl.addClass("codebat-modal");
	contentEl.addClass("codebat-rename-modal");
	new Setting(contentEl).setName(panelText(language, "refusedTitle")).setHeading();
	contentEl.createEl("p", { cls: "codebat-modal-muted", text: refusalText(language, refusal) });
	const buttons = buttonRow(contentEl);
	const close = buttons.createEl("button", { text: panelText(language, "close"), cls: "mod-cta" });
	close.addEventListener("click", () => modal.close());
	modal.open();
	window.setTimeout(() => close.focus(), 30);
}

async function readPythonFiles(ctx: IdeContext, paths: readonly string[]): Promise<PythonFile[]> {
	const active = ctx.active();
	const files: PythonFile[] = [];
	for (const path of paths) {
		const source = path === active?.path ? active.text : await ctx.readText(path);
		if (source !== null) files.push({ path, source });
	}
	if (active && !files.some((file) => file.path === active.path)) {
		files.push({ path: active.path, source: active.text });
	}
	return files;
}

/**
 * F2 / Shift+F6: ask Python what the name at the caret means, show every
 * proposed edit, and write nothing until Apply.
 */
export function openScopeRenameDialog(ctx: IdeContext, position: { line: number; column: number }): void {
	void (async () => {
		const active = ctx.active();
		const editor = ctx.editor();
		if (!active || !editor) {
			new Notice("Open a file first.");
			return;
		}
		const language = uiLanguage();
		const lineText = editor.getModel()?.getLineContent(position.line) ?? "";
		const column = toCodePointColumn(lineText, position.column);

		if (!(await ctx.readyPython())) {
			openRenameRefusal(ctx, { code: "python_off", data: {} });
			return;
		}

		const paths = ctx.vaultPaths("python");
		if (paths.length > MAX_RENAME_FILES) {
			openRenameRefusal(ctx, { code: "too_large", data: {} });
			return;
		}
		const notice = new Notice(panelText(language, "loading"), 0);
		try {
			const files = await readPythonFiles(ctx, paths);
			if (!withinAnalyseLimit(files)) {
				openRenameRefusal(ctx, { code: "too_large", data: {} });
				return;
			}
			const result = await ctx.request<ScopeRenameResponse>("rename.plan", {
				path: active.path,
				line: position.line,
				column,
				files,
			});
			if (!result || typeof result !== "object" || !("ok" in result)) {
				new Notice("Python did not answer the rename.");
				return;
			}
			if (!result.ok) {
				openRenameRefusal(ctx, result.refusal);
				return;
			}
			showRenamePanel(ctx, result, files);
		} catch (error) {
			new Notice(`The rename could not run: ${error instanceof Error ? error.message : String(error)}`);
		} finally {
			notice.hide();
		}
	})();
}

function showRenamePanel(
	ctx: IdeContext,
	plan: ScopeRenamePlan & { ok: true },
	sources: PythonFile[],
): void {
	const language = uiLanguage();
	const modal = new Modal(ctx.app);
	const { contentEl } = modal;
	contentEl.addClass("codebat-modal");
	contentEl.addClass("codebat-refactor-modal");
	contentEl.addClass("codebat-rename-modal");
	new Setting(contentEl)
		.setName(fill(panelText(language, "title"), { name: plan.name }))
		.setHeading();
	contentEl.createEl("p", { cls: "codebat-modal-muted", text: kindText(language, plan.kind, plan.owner) });
	contentEl.createEl("label", { cls: "codebat-rename-label", text: panelText(language, "heading") });
	const input = contentEl.createEl("input", { type: "text", cls: "codebat-modal-input" });
	input.value = plan.name;
	contentEl.createEl("p", { cls: "codebat-modal-muted", text: panelText(language, "note") });

	const summary = contentEl.createDiv({ cls: "codebat-refactor-summary" });
	const error = contentEl.createDiv({ cls: "codebat-refactor-error" });
	const list = contentEl.createDiv({ cls: "codebat-refactor-preview codebat-rename-list" });
	const buttons = buttonRow(contentEl);
	const cancel = buttons.createEl("button", { text: panelText(language, "cancel") });
	cancel.addEventListener("click", () => modal.close());
	const apply = buttons.createEl("button", { text: panelText(language, "apply"), cls: "mod-cta" });
	apply.disabled = true;

	let preview = applyScopeRename(sources, plan.edits, plan.name);
	let chosen = plan.name;

	const update = (): void => {
		error.setText("");
		list.empty();
		const check = checkNewName(plan.name, input.value);
		if (!check.ok) {
			preview = [];
			summary.setText("");
			apply.disabled = true;
			error.setText(nameProblemText(language, check.problem));
			return;
		}
		chosen = check.name;
		preview = applyScopeRename(sources, plan.edits, chosen);
		const edits = countEdits(preview);
		summary.setText(summaryText(language, edits, preview.length));
		list.createDiv({ cls: "codebat-rename-heading", text: panelText(language, "changes") });
		for (const file of preview) {
			list.createDiv({ cls: "codebat-refactor-file", text: fileHeading(language, file.path, file.changes.length) });
			for (const change of file.changes) {
				const row = list.createDiv({ cls: "codebat-rename-row" });
				row.createSpan({ cls: "codebat-rename-place", text: String(change.line) });
				const lines = row.createDiv({ cls: "codebat-rename-lines" });
				lines.createDiv({ cls: "codebat-rename-old", text: change.before });
				lines.createDiv({ cls: "codebat-rename-new", text: change.after });
			}
		}
		apply.disabled = edits === 0;
	};

	input.addEventListener("input", update);
	input.addEventListener("keydown", (event) => {
		if (event.key === "Enter" && !apply.disabled) apply.click();
	});
	apply.addEventListener("click", () => {
		if (preview.length === 0) return;
		const files = preview;
		const newName = chosen;
		apply.disabled = true;
		cancel.disabled = true;
		void (async () => {
			try {
				await ctx.applyRename(files, plan.name, newName);
				modal.close();
			} catch (caught) {
				apply.disabled = false;
				cancel.disabled = false;
				error.setText(`The rename could not be written: ${caught instanceof Error ? caught.message : String(caught)}`);
			}
		})();
	});

	update();
	modal.open();
	window.setTimeout(() => {
		input.focus();
		input.select();
	}, 30);
}

export function openExtractDialog(ctx: IdeContext, kind: "variable" | "function"): void {
	const editor = ctx.editor();
	const active = ctx.active();
	if (!editor || !active) {
		new Notice("Open a file first.");
		return;
	}
	const selection = editor.getSelection();
	if (!selection || selection.isEmpty()) {
		new Notice("Select code first.");
		return;
	}
	const chosen: Selection = {
		startLine: selection.startLineNumber,
		startColumn: selection.startColumn,
		endLine: selection.endLineNumber,
		endColumn: selection.endColumn,
	};
	const source = editor.getValue();
	const modal = new Modal(ctx.app);
	const { contentEl } = modal;
	contentEl.addClass("codebat-modal");
	contentEl.addClass("codebat-refactor-modal");
	new Setting(contentEl).setName(kind === "variable" ? "Extract variable" : "Extract function").setHeading();
	contentEl.createEl("p", {
		cls: "codebat-modal-muted",
		text: kind === "variable" ? "The selected expression becomes a new variable above its statement." : "The selected lines move into a new function and the call stays in place.",
	});
	const name = contentEl.createEl("input", { type: "text", cls: "codebat-modal-input" });
	name.placeholder = kind === "variable" ? "new_name" : "new_function";
	const preview = contentEl.createDiv({ cls: "codebat-refactor-preview" });
	const buttons = buttonRow(contentEl);
	const cancel = buttons.createEl("button", { text: "Cancel" });
	cancel.addEventListener("click", () => modal.close());
	const apply = buttons.createEl("button", { text: "Apply", cls: "mod-cta" });
	apply.disabled = true;
	let result: ReturnType<typeof extractVariable> | null = null;
	const update = (): void => {
		preview.empty();
		result = null;
		apply.disabled = true;
		if (!name.value.trim()) return;
		try {
			result = kind === "variable" ? extractVariable(source, chosen, name.value) : extractFunction(source, chosen, name.value);
			contentEl.querySelector(".codebat-refactor-error")?.remove();
			renderDiff(preview, source, result.preview);
			apply.disabled = false;
		} catch (error) {
			contentEl.querySelector(".codebat-refactor-error")?.remove();
			preview.createDiv({
				cls: "codebat-refactor-error",
				text: error instanceof RefactorError ? error.message : String(error),
			});
		}
	};
	name.addEventListener("input", update);
	apply.addEventListener("click", () => {
		if (!result) return;
		ctx.applyEdits(result.edits);
		modal.close();
		new Notice(kind === "variable" ? "Extracted the variable." : "Extracted the function.");
	});
	modal.open();
	window.setTimeout(() => name.focus(), 30);
}


export function openRunConfigDialog(ctx: IdeContext): void {
	const active = ctx.active();
	if (!active) {
		new Notice("Open a file first.");
		return;
	}
	const path = active.path;
	const current = ctx.runConfig(path);
	const modal = new Modal(ctx.app);
	const { contentEl } = modal;
	contentEl.addClass("codebat-modal");
	new Setting(contentEl).setName(`Run configuration for ${basenameOf(path)}`).setHeading();
	contentEl.createEl("p", {
		cls: "codebat-modal-muted",
		text: "CodeBat saves this with the vault. The working directory is relative to the vault; the arguments and environment go to Python as values, not as code.",
	});

	const args = contentEl.createEl("input", { type: "text", cls: "codebat-modal-input" });
	args.placeholder = "--input data.csv --limit 10";
	args.value = formatArguments(current.args);
	const cwd = contentEl.createEl("input", { type: "text", cls: "codebat-modal-input" });
	cwd.placeholder = "Folder in the vault (blank = the file's folder)";
	cwd.value = current.cwd;
	const env = contentEl.createEl("textarea", {
		cls: "codebat-modal-input codebat-env-input",
	});
	env.placeholder = "ONE_PER_LINE=value";
	env.value = Object.entries(current.env)
		.map(([key, value]) => `${key}=${value}`)
		.join("\n");

	const buttons = buttonRow(contentEl);
	const cancel = buttons.createEl("button", { text: "Cancel" });
	cancel.addEventListener("click", () => modal.close());
	const save = buttons.createEl("button", { text: "Save", cls: "mod-cta" });
	save.addEventListener("click", () => {
		const environment: Record<string, string> = {};
		for (const line of env.value.split(/\r?\n/)) {
			const index = line.indexOf("=");
			if (index <= 0) continue;
			const key = line.slice(0, index).trim();
			if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) environment[key] = line.slice(index + 1);
		}
		ctx.setRunConfig(path, { args: parseArguments(args.value), cwd: cwd.value.trim(), env: environment });
		modal.close();
		ctx.refresh();
	});
	modal.open();
	window.setTimeout(() => args.focus(), 30);
}
