import { Modal, Notice, Setting } from "obsidian";
import { groupMatches, searchInText, type SearchOptions } from "../ide/search";
import { PARITY_ROWS, cannotRows } from "../ide/parity";
import { formatArguments, parseArguments } from "../ide/runConfigs";
import { basenameOf } from "../core/paths";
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

export function openSearchDialog(ctx: IdeContext): void {
	const modal = new Modal(ctx.app);
	const { contentEl } = modal;
	contentEl.addClass("codebat-modal codebat-search-modal");
	new Setting(contentEl).setName("Search the vault").setHeading();

	const form = contentEl.createDiv({ cls: "codebat-search-form" });
	const input = form.createEl("input", { type: "search", cls: "codebat-search-input" });
	input.placeholder = "Text or regular expression";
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

	const run = async (): Promise<void> => {
		const query = input.value;
		generation++;
		const mine = generation;
		results.empty();
		if (!query) {
			summary.setText("");
			return;
		}
		const options: SearchOptions = {
			caseSensitive: caseInput.checked,
			regex: regexInput.checked,
			wholeWord: wordInput.checked,
		};
		const paths = ctx.vaultPaths("text").slice(0, 800);
		const matches = [];
		for (const path of paths) {
			const text = await ctx.readText(path);
			if (text === null) continue;
			matches.push(...searchInText(path, text, query, { ...options, maxResults: 50 }));
			if (matches.length >= 400) break;
		}
		if (mine !== generation) return;
		summary.setText(`${matches.length} match${matches.length === 1 ? "" : "es"} in ${new Set(matches.map((m) => m.path)).size} files`);
		if (matches.length === 0) {
			results.createDiv({ cls: "codebat-panel-empty", text: "No matches." });
			return;
		}
		for (const group of groupMatches(matches).slice(0, 80)) {
			results.createDiv({ cls: "codebat-search-file", text: group.path });
			for (const match of group.matches.slice(0, 30)) {
				const row = results.createDiv({ cls: "codebat-search-hit" });
				row.createSpan({ cls: "codebat-search-line", text: String(match.line) });
				row.createSpan({ text: match.text });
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
	const buttons = buttonRow(contentEl);
	const close = buttons.createEl("button", { text: "Close" });
	close.addEventListener("click", () => modal.close());
	modal.open();
	window.setTimeout(() => input.focus(), 30);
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
