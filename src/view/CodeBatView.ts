import {
	ItemView,
	Menu,
	Modal,
	Notice,
	Setting,
	TFile,
	WorkspaceLeaf,
	setIcon,
	type App,
} from "obsidian";
import { MAX_OUTPUT_CHARS, VIEW_TYPE } from "../constants";
import { formatBytes, describeRuntime, formatProgress } from "../core/output";
import { basenameOf, isTextLikePath, languageIdForPath, normalizeVaultPath, validateNewFilePath } from "../core/paths";

import { EditorSession } from "../core/session";
import {
	parseTraceback,
	frameLocation,
	tracebackHeadline,
	tracebackLine,
} from "../core/traceback";
import { buildTree, filterTree, type TreeNode } from "../core/tree";
import {
	applyCodeBatTheme,
	applyEditorPreferences,
	createCodeBatEditor,
	monaco,
	THEME_NAME,
} from "../editor/monaco";
import type CodeBatPlugin from "../main";
import type { ProgressUpdate } from "../runtime/runtimeAssets";
import type { RuntimeSnapshot } from "../runtime/PythonRuntime";
import { confirmRuntimeInstall } from "./RuntimeConsentModal";
import { IdeController } from "./IdeController";
import type { IdeContext } from "./context";
import { bindModel } from "../editor/features";
import {
	isNotebookPath,
	notebookToScript,
	parseNotebook,
	scriptToNotebook,
	type NotebookOutput,
} from "../ide/notebook";
import { splitCells } from "../core/cells";

function element<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	className?: string,
	parent?: HTMLElement,
): HTMLElementTagNameMap[K] {
	return (parent ?? document.body).createEl(tag, className ? { cls: className } : undefined);
}

class ChoiceModal extends Modal {
	private settled = false;
	private resolve: (value: string | null) => void;

	constructor(
		app: App,
		private config: {
			title: string;
			body?: string;
			choices: Array<{ label: string; value: string; cta?: boolean }>;
		},
		resolve: (value: string | null) => void,
	) {
		super(app);
		this.resolve = resolve;
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass("codebat-modal");
		new Setting(contentEl).setName(this.config.title).setHeading();
		if (this.config.body) contentEl.createEl("p", { text: this.config.body });

		const buttons = contentEl.createDiv({ cls: "codebat-modal-buttons" });
		for (const choice of this.config.choices) {
			const button = buttons.createEl("button", {
				text: choice.label,
				cls: choice.cta ? "mod-cta" : undefined,
			});
			button.addEventListener("click", () => this.finish(choice.value));
			if (choice.cta) button.focus();
		}
	}

	private finish(value: string | null): void {
		if (this.settled) return;
		this.settled = true;
		this.resolve(value);
		this.close();
	}

	onClose(): void {
		this.contentEl.empty();
		if (!this.settled) {
			this.settled = true;
			this.resolve(null);
		}
	}
}

function askChoice(
	app: App,
	config: {
		title: string;
		body?: string;
		choices: Array<{ label: string; value: string; cta?: boolean }>;
	},
): Promise<string | null> {
	return new Promise((resolve) => new ChoiceModal(app, config, resolve).open());
}

class NewFileModal extends Modal {
	private settled = false;
	private resolve: (value: string | null) => void;

	constructor(app: App, private startName: string, resolve: (value: string | null) => void) {
		super(app);
		this.resolve = resolve;
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass("codebat-modal");
		new Setting(contentEl).setName("New file").setHeading();
		contentEl.createEl("p", {
			text: "It is created in the vault, next to your notes. Folders are created as needed.",
		});
		const input = contentEl.createEl("input", { type: "text" });
		input.value = this.startName;
		input.addClass("codebat-modal-input");
		input.focus();
		input.select();

		const error = contentEl.createDiv({ cls: "codebat-modal-error" });

		const buttons = contentEl.createDiv({ cls: "codebat-modal-buttons" });
		const cancel = buttons.createEl("button", { text: "Cancel" });
		cancel.addEventListener("click", () => this.finish(null));
		const create = buttons.createEl("button", { text: "Create", cls: "mod-cta" });

		const submit = (): void => {
			const check = validateNewFilePath(input.value);
			if (!check.ok) {
				error.setText(check.reason);
				return;
			}
			this.finish(check.path);
		};
		create.addEventListener("click", submit);
		input.addEventListener("keydown", (event) => {
			if (event.key === "Enter") {
				event.preventDefault();
				submit();
			}
		});
	}

	private finish(value: string | null): void {
		if (this.settled) return;
		this.settled = true;
		this.resolve(value);
		this.close();
	}

	onClose(): void {
		this.contentEl.empty();
		if (!this.settled) {
			this.settled = true;
			this.resolve(null);
		}
	}
}

function askNewFileName(app: App, startName: string): Promise<string | null> {
	return new Promise((resolve) => new NewFileModal(app, startName, resolve).open());
}

export class CodeBatView extends ItemView {
	navigation = false;

	readonly plugin: CodeBatPlugin;
	readonly session = new EditorSession();
	private editor: monaco.editor.IStandaloneCodeEditor | null = null;
	private secondEditor: monaco.editor.IStandaloneCodeEditor | null = null;
	private models = new Map<string, monaco.editor.ITextModel>();
	private changeSubscription: monaco.IDisposable | null = null;
	private unsubscribeRuntime: (() => void) | null = null;
	private ide: IdeController | null = null;
	private toolStrip!: HTMLElement;
	private toolContent!: HTMLElement;
	private bottomStrip!: HTMLElement;
	private bottomContent!: HTMLElement;
	private secondHost!: HTMLElement;
	private breakpointDecorations: string[] = [];
	private cellDecorations: string[] = [];
	private notebookOutputs = new Map<number, NotebookOutput>();
	private readyHandled = false;
	private splitEnabled = false;
	private cellBar!: HTMLElement;
	private cellLabel!: HTMLElement;

	private treeQuery = "";
	private collapsed = new Set<string>();
	private runtimeInstalled = false;
	private runtimeBusy = false;
	private lastErrorLine: number | null = null;
	private outputChars = 0;
	private draftTimer: number | null = null;

	private fileLabel!: HTMLElement;
	private dirtyDot!: HTMLElement;
	private treeEl!: HTMLElement;
	private filterInput!: HTMLInputElement;
	private runtimeStatusEl!: HTMLElement;
	private editorHost!: HTMLElement;
	private emptyEl!: HTMLElement;
	private outputEl!: HTMLElement;
	private outputScroll!: HTMLElement;
	private outputPre!: HTMLElement;
	private outputImages!: HTMLElement;
	private outputStatus!: HTMLElement;
	private setupEl!: HTMLElement;
	private progressEl!: HTMLElement;
	private progressBar!: HTMLElement;
	private progressLabel!: HTMLElement;
	private runButton!: HTMLButtonElement;
	private stopButton!: HTMLButtonElement;
	private saveButton!: HTMLButtonElement;
	private jumpButton!: HTMLButtonElement;

	constructor(leaf: WorkspaceLeaf, plugin: CodeBatPlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string {
		return VIEW_TYPE;
	}

	getDisplayText(): string {
		const path = this.session.active;
		if (!path) return "CodeBat";
		return `${basenameOf(path)}${this.session.isDirty(path) ? " •" : ""}`;
	}

	getIcon(): string {
		return "code-2";
	}

	async onOpen(): Promise<void> {
		this.contentEl.empty();
		this.contentEl.addClass("codebat-root");
		this.buildLayout();

		// In the narrow right sidebar or on a phone the tree would leave no room
		// for code, so start collapsed; the panel-left button brings it back.
		if (this.isMobileLayout() || this.contentEl.getBoundingClientRect().width < 460) {
			this.contentEl.classList.add("is-tree-hidden");
		}

		this.ide = new IdeController(this, {
			toolStrip: this.toolStrip,
			toolContent: this.toolContent,
			bottomStrip: this.bottomStrip,
			bottomContent: this.bottomContent,
		});

		this.unsubscribeRuntime = this.plugin.runtime.subscribe((snapshot) => {
			this.onRuntimeSnapshot(snapshot);
		});

		this.mountEditor();
		this.refreshTree();
		this.showEmpty();

		const cached = await this.plugin.runtime.assets.cachedInfo();
		this.runtimeInstalled = Boolean(cached) || this.plugin.runtime.snapshot().phase === "ready";
		this.renderRuntimeState();

		await this.openInitialFile();
		this.renderRuntimeState();
		this.ide?.onModelChanged();
		if (this.plugin.ide.splitEditor) this.setSplit(true);

		// The first measurement can happen before Obsidian applies the phone
		// layout, so check again after the view has its final width.
		window.requestAnimationFrame(() => this.collapseNarrowSidebar());
	}

	private collapseNarrowSidebar(): void {
		if (!this.contentEl.isConnected) return;
		if (this.isMobileLayout() || this.contentEl.getBoundingClientRect().width < 460) {
			this.contentEl.classList.add("is-tree-hidden");
		}
	}

	private isMobileLayout(): boolean {
		return this.contentEl.ownerDocument.body.classList.contains("is-mobile");
	}

	async onClose(): Promise<void> {
		const path = this.session.active;
		if (path && this.session.isDirty(path)) {
			this.plugin.setDraft(path, this.session.text(path));
			new Notice(`CodeBat kept your unsaved changes to ${basenameOf(path)} as a draft.`);
		}
		this.unsubscribeRuntime?.();
		this.unsubscribeRuntime = null;
		this.changeSubscription?.dispose();
		this.changeSubscription = null;
		this.secondEditor?.dispose();
		this.secondEditor = null;
		this.editor?.dispose();
		this.editor = null;
		this.ide = null;
		for (const model of this.models.values()) model.dispose();
		this.models.clear();
	}

	refreshTheme(): void {
		applyCodeBatTheme();
		this.editor?.updateOptions({ theme: THEME_NAME });
		this.secondEditor?.updateOptions({ theme: THEME_NAME });
	}

	applyPreferences(): void {
		const preferences = {
			fontSize: this.plugin.config.editorFontSize,
			wordWrap: this.plugin.config.wordWrap,
			tabSize: this.plugin.config.tabSize,
		};
		if (this.editor) applyEditorPreferences(this.editor, preferences);
		if (this.secondEditor) applyEditorPreferences(this.secondEditor, preferences);
	}

	// ---------------------------------------------------------------- layout

	private buildLayout(): void {
		const root = this.contentEl;
		root.addClass("codebat-root");

		const toolbar = element("div", "codebat-toolbar", root);

		const treeToggle = element("button", "codebat-icon-button", toolbar);
		treeToggle.setAttribute("aria-label", "Toggle the file list");
		treeToggle.setAttribute("title", "Toggle the file list");
		setIcon(treeToggle, "panel-left");
		treeToggle.addEventListener("click", () => root.classList.toggle("is-tree-hidden"));

		const fileInfo = element("div", "codebat-file-info", toolbar);
		this.fileLabel = element("span", "codebat-file-name", fileInfo);
		this.fileLabel.setText("No file open");
		this.dirtyDot = element("span", "codebat-dirty", fileInfo);
		this.dirtyDot.setText("•");
		this.dirtyDot.setAttribute("title", "Unsaved changes");

		element("div", "codebat-spacer", toolbar);

		this.runButton = this.toolbarButton(toolbar, "play", "Run file (Ctrl+Enter)", () => {
			void this.run("file");
		});
		this.runButton.addClass("codebat-run");

		this.toolbarButton(toolbar, "list", "Run all cells", () => void this.run("all"));
		this.toolbarButton(toolbar, "bug", "Debug file (Ctrl+Alt+D)", () => void this.ide?.debugCurrent());
		this.toolbarButton(toolbar, "columns-2", "Split editor", () => this.setSplit(!this.splitEnabled));
		this.stopButton = this.toolbarButton(toolbar, "square", "Stop Python", () => this.stopRuntime());
		this.saveButton = this.toolbarButton(toolbar, "save", "Save (Ctrl+S)", () => void this.save());
		this.toolbarButton(toolbar, "file-plus", "New file", () => void this.newFile());
		this.toolbarButton(toolbar, "more-horizontal", "More actions", (event) => {
			this.openActionsMenu(event);
		});

		const main = element("div", "codebat-main", root);
		const sidebar = element("aside", "codebat-sidebar", main);

		this.toolStrip = element("div", "codebat-tool-strip", sidebar);

		this.filterInput = element("input", "codebat-filter", sidebar);
		this.filterInput.type = "search";
		this.filterInput.placeholder = "Filter files";
		this.filterInput.addEventListener("input", () => {
			this.treeQuery = this.filterInput.value;
			this.renderTree();
		});

		this.treeEl = element("div", "codebat-tree", sidebar);
		this.toolContent = element("div", "codebat-tool-content", sidebar);
		this.toolContent.addClass("is-hidden");
		this.runtimeStatusEl = element("div", "codebat-runtime", sidebar);

		const verticalSplitter = element("div", "codebat-splitter codebat-splitter-v", main);
		this.installVerticalSplitter(verticalSplitter, sidebar);

		const editorWrap = element("div", "codebat-editor-wrap", main);
		this.cellBar = element("div", "codebat-cell-bar", editorWrap);
		this.cellBar.addClass("is-hidden");
		const editorRow = element("div", "codebat-editor-row", editorWrap);
		this.editorHost = element("div", "codebat-editor", editorRow);
		this.secondHost = element("div", "codebat-editor codebat-editor-second", editorRow);


		this.cellLabel = element("span", "codebat-cell-label", this.cellBar);
		const runCellButton = element("button", "codebat-cell-action", this.cellBar);
		runCellButton.setText("▶ Run this cell");
		runCellButton.setAttribute("title", "Run the cell at the cursor (Shift+Enter)");
		runCellButton.addEventListener("click", () => void this.run("cell"));
		const runAllButton = element("button", "codebat-cell-action", this.cellBar);
		runAllButton.setText("▶▶ Run all cells");
		runAllButton.setAttribute("title", "Run every cell (Ctrl+Shift+Enter)");
		runAllButton.addEventListener("click", () => void this.run("all"));
		this.secondHost.addClass("is-hidden");
		this.emptyEl = element("div", "codebat-empty", editorRow);
		const emptyTitle = element("div", "codebat-empty-title", this.emptyEl);
		emptyTitle.setText("No file open");
		const emptyBody = element("div", "codebat-empty-body", this.emptyEl);
		emptyBody.setText("Pick a file from the list, or create one. CodeBat edits the file where it lives in your vault.");
		const createFirst = element("button", "mod-cta", this.emptyEl);
		createFirst.setText("Create a file");
		createFirst.addEventListener("click", () => void this.newFile());

		const horizontalSplitter = element("div", "codebat-splitter codebat-splitter-h", root);
		this.installHorizontalSplitter(horizontalSplitter);

		this.outputEl = element("section", "codebat-output", root);
		const outputHeader = element("div", "codebat-output-header", this.outputEl);
		const outputTitle = element("span", "codebat-output-title", outputHeader);
		outputTitle.setText("Output");
		this.outputStatus = element("span", "codebat-output-status", outputHeader);
		this.jumpButton = element("button", "codebat-jump", outputHeader);
		this.jumpButton.addClass("is-hidden");
		this.jumpButton.addEventListener("click", () => {
			if (this.lastErrorLine !== null) this.revealLine(this.lastErrorLine);
		});
		this.toolbarButton(outputHeader, "trash-2", "Clear output", () => this.clearOutput());
		this.toolbarButton(outputHeader, "chevrons-down-up", "Collapse output", () => {
			this.outputEl.classList.toggle("is-collapsed");
		});

		this.bottomStrip = element("div", "codebat-bottom-tabs", this.outputEl);

		this.progressEl = element("div", "codebat-progress", this.outputEl);
		this.progressEl.addClass("is-hidden");
		const progressTrack = element("div", "codebat-progress-track", this.progressEl);
		this.progressBar = element("div", "codebat-progress-bar", progressTrack);
		this.progressLabel = element("div", "codebat-progress-label", this.progressEl);

		this.outputScroll = element("div", "codebat-output-scroll", this.outputEl);
		this.setupEl = element("div", "codebat-setup", this.outputScroll);
		this.setupEl.addClass("is-hidden");
		this.outputPre = element("pre", "codebat-output-text", this.outputScroll);
		this.outputImages = element("div", "codebat-images", this.outputScroll);
		this.bottomContent = element("div", "codebat-bottom-content is-hidden", this.outputEl);
	}

	private toolbarButton(
		parent: HTMLElement,
		icon: string,
		label: string,
		onClick: (event: MouseEvent) => void,
	): HTMLButtonElement {
		const button = element("button", "codebat-icon-button", parent);
		button.setAttribute("aria-label", label);
		button.setAttribute("title", label);
		setIcon(button, icon);
		button.addEventListener("click", (event) => onClick(event));
		return button;
	}

	private installVerticalSplitter(handle: HTMLElement, sidebar: HTMLElement): void {
		handle.addEventListener("pointerdown", (event) => {
			event.preventDefault();
			const startX = event.clientX;
			const startWidth = sidebar.getBoundingClientRect().width;
			const move = (moveEvent: PointerEvent) => {
				const next = Math.min(460, Math.max(140, startWidth + moveEvent.clientX - startX));
				sidebar.setCssProps({ width: `${next}px` });
			};
			this.trackPointer(move);
		});
	}

	private installHorizontalSplitter(handle: HTMLElement): void {
		handle.addEventListener("pointerdown", (event) => {
			event.preventDefault();
			const startY = event.clientY;
			const startHeight = this.outputEl.getBoundingClientRect().height;
			const move = (moveEvent: PointerEvent) => {
				const next = Math.min(
					window.innerHeight * 0.75,
					Math.max(100, startHeight - (moveEvent.clientY - startY)),
				);
				this.outputEl.setCssProps({ height: `${next}px` });
			};
			this.trackPointer(move);
		});
	}

	private trackPointer(move: (event: PointerEvent) => void): void {
		const up = (): void => {
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", up);
		};
		window.addEventListener("pointermove", move);
		window.addEventListener("pointerup", up);
	}

	private openActionsMenu(event: MouseEvent): void {
		const menu = new Menu();
		menu.addItem((item) =>
			item
				.setTitle("Run cell at cursor")
				.setIcon("play")
				.onClick(() => void this.run("cell")),
		);
		menu.addItem((item) =>
			item
				.setTitle("Run selection")
				.setIcon("play")
				.onClick(() => void this.run("selection")),
		);
		menu.addItem((item) =>
			item
				.setTitle("Run configuration…")
				.setIcon("settings-2")
				.onClick(() => this.ide?.showRunConfig()),
		);
		menu.addItem((item) =>
			item
				.setTitle("Debug file")
				.setIcon("bug")
				.onClick(() => void this.ide?.debugCurrent()),
		);
		menu.addItem((item) =>
			item
				.setTitle("Format with Black")
				.setIcon("wand-2")
				.onClick(() => void this.ide?.format()),
		);
		menu.addItem((item) =>
			item
				.setTitle("Type check with mypy")
				.setIcon("shield-check")
				.onClick(() => void this.ide?.typeCheck()),
		);
		menu.addItem((item) =>
			item
				.setTitle("Ruff check")
				.setIcon("scan-search")
				.onClick(() => void this.ide?.ruffCheck()),
		);
		menu.addSeparator();
		menu.addItem((item) =>
			item
				.setTitle("Search the vault")
				.setIcon("search")
				.onClick(() => this.ide?.openSearch()),
		);
		menu.addItem((item) =>
			item
				.setTitle("Rename symbol… (F2)")
				.setIcon("pencil")
				.onClick(() => this.ide?.openRename()),
		);
		menu.addItem((item) =>
			item
				.setTitle("Undo the last rename")
				.setIcon("undo-2")
				.setDisabled(!this.ide?.hasRenameUndo())
				.onClick(() => void this.ide?.undoLastRename()),
		);
		menu.addItem((item) =>
			item
				.setTitle("Extract variable…")
				.setIcon("variable")
				.onClick(() => this.ide?.openExtractVariable()),
		);
		menu.addItem((item) =>
			item
				.setTitle("Extract function…")
				.setIcon("braces")
				.onClick(() => this.ide?.openExtractFunction()),
		);
		menu.addItem((item) =>
			item
				.setTitle(this.splitEnabled ? "Close the split editor" : "Split editor")
				.setIcon("columns-2")
				.onClick(() => this.setSplit(!this.splitEnabled)),
		);
		menu.addItem((item) =>
			item
				.setTitle("Keyboard shortcuts")
				.setIcon("keyboard")
				.onClick(() => this.ide?.openShortcuts()),
		);
		menu.addItem((item) =>
			item
				.setTitle("What CodeBat cannot do")
				.setIcon("info")
				.onClick(() => this.ide?.openCannot()),
		);
		menu.addSeparator();
		menu.addItem((item) =>
			item
				.setTitle("Save")
				.setIcon("save")
				.onClick(() => void this.save()),
		);
		menu.addItem((item) =>
			item
				.setTitle("New file")
				.setIcon("file-plus")
				.onClick(() => void this.newFile()),
		);
		menu.addSeparator();
		menu.addItem((item) => item.setTitle("Clear output").onClick(() => this.clearOutput()));
		menu.addItem((item) =>
			item
				.setTitle("Restart Python")
				.setIcon("refresh-cw")
				.onClick(() => void this.restartRuntime()),
		);
		menu.addItem((item) =>
			item
				.setTitle("Install the Python runtime")
				.setIcon("download")
				.onClick(() => void this.installRuntime()),
		);
		menu.addSeparator();
		menu.addItem((item) => item.setTitle("Close CodeBat").onClick(() => void this.closeWithConfirm()));
		menu.showAtMouseEvent(event);
	}

	// ---------------------------------------------------------------- editor

	private mountEditor(): void {
		this.editor = createCodeBatEditor(this.editorHost, {
			fontSize: this.plugin.config.editorFontSize,
			wordWrap: this.plugin.config.wordWrap,
			tabSize: this.plugin.config.tabSize,
		});

		this.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
			void this.run("file");
		});
		this.editor.addCommand(monaco.KeyMod.Shift | monaco.KeyCode.Enter, () => {
			void this.run("cell");
		});
		this.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.Enter, () => {
			void this.run("all");
		});
		this.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyL, () => {
			void this.run("selection");
		});
		this.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
			void this.save();
		});
		this.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Alt | monaco.KeyCode.KeyL, () => {
			void this.ide?.format();
		});
		this.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Alt | monaco.KeyCode.KeyD, () => {
			void this.ide?.debugCurrent();
		});
		this.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Alt | monaco.KeyCode.KeyV, () => {
			this.ide?.setBottom("variables");
		});
		this.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Alt | monaco.KeyCode.KeyT, () => {
			this.ide?.setBottom("tests");
		});
		this.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyF, () => {
			this.ide?.openSearch();
		});
		this.editor.addCommand(monaco.KeyCode.F2, () => {
			this.ide?.openRename();
		});
		this.editor.addCommand(monaco.KeyMod.Shift | monaco.KeyCode.F6, () => {
			this.ide?.openRename();
		});

		this.editor.onMouseDown((event) => {
			if (event.target.type !== monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN) return;
			const line = event.target.position?.lineNumber;
			const path = this.session.active;
			if (!line || !path) return;
			const glyph = event.target.element as HTMLElement | null;
			if (glyph?.classList.contains("codebat-cell-run")) {
				this.runCellAt(line);
				return;
			}
			this.ide?.toggleBreakpoint(path, line);
		});
	}

	private showModel(path: string, text: string): void {
		if (!this.editor) return;

		let model = this.models.get(path);
		if (!model) {
			model = monaco.editor.createModel(text, languageIdForPath(path));
			this.models.set(path, model);
		} else if (model.getValue() !== text) {
			model.setValue(text);
		}

		this.changeSubscription?.dispose();
		this.changeSubscription = model.onDidChangeContent(() => this.onEditorChanged());
		this.editor.setModel(model);
		this.secondEditor?.setModel(model);
		this.editor.updateOptions({ readOnly: false });
		if (this.ide) bindModel(model, path, this.ide.featureView());
		this.editor.focus();
		this.refreshBreakpoints();
		this.refreshCellDecorations();
		this.updateCellBar();
	}

	private onEditorChanged(): void {
		const path = this.session.active;
		if (!path || !this.editor) return;
		const text = this.editor.getModel()?.getValue() ?? "";
		this.session.setText(text, path);
		this.updateDirtyIndicators();
		this.scheduleDraft(path, text);
		this.ide?.clearInlineOutput();
		this.ide?.onModelChanged();
		this.refreshCellDecorations();
		this.updateCellBar();
	}

	private scheduleDraft(path: string, text: string): void {
		if (this.draftTimer !== null) window.clearTimeout(this.draftTimer);
		this.draftTimer = window.setTimeout(() => {
			this.draftTimer = null;
			this.plugin.setDraft(path, this.session.isDirty(path) ? text : null);
		}, 500);
	}

	private updateDirtyIndicators(): void {
		const path = this.session.active;
		const dirty = path ? this.session.isDirty(path) : false;
		this.dirtyDot.classList.toggle("is-hidden", !dirty);
		this.fileLabel.setText(path ? basenameOf(path) : "No file open");
		(this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
		this.renderTree();
		this.updateButtons();
	}

	private updateButtons(): void {
		const snapshot = this.plugin.runtime.snapshot();
		this.runButton.disabled = !this.session.active;
		this.stopButton.disabled = snapshot.phase !== "running";
		this.saveButton.disabled = !this.session.active;
	}

	private showEmpty(): void {
		this.emptyEl.classList.remove("is-hidden");
		this.editorHost.classList.add("is-hidden");
	}

	private showEditor(): void {
		this.emptyEl.classList.add("is-hidden");
		this.editorHost.classList.remove("is-hidden");
		const editor = this.editor;
		if (editor) window.requestAnimationFrame(() => editor.layout());
	}

	// ------------------------------------------------------------- files

	private async openInitialFile(): Promise<void> {
		const last = this.plugin.lastPath;
		if (last && this.app.vault.getAbstractFileByPath(last) instanceof TFile) {
			await this.openFile(last, { force: true });
		} else {
			this.showEmpty();
		}
	}

	async openFile(path: string, options: { force?: boolean } = {}): Promise<void> {
		const normalized = normalizeVaultPath(path);
		if (this.session.active === normalized) return;

		const current = this.session.active;
		if (current && this.session.isDirty(current) && !options.force) {
			const choice = await askChoice(this.app, {
				title: "Unsaved changes",
				body: `${basenameOf(current)} has changes that are not on disk yet.`,
				choices: [
					{ label: "Save and switch", value: "save", cta: true },
					{ label: "Discard and switch", value: "discard" },
					{ label: "Cancel", value: "cancel" },
				],
			});
			if (!choice || choice === "cancel") return;
			if (choice === "save") {
				const saved = await this.save();
				if (!saved) return;
			}
			if (choice === "discard") {
				this.session.discard(current);
				this.plugin.setDraft(current, null);
			}
		}

		const file = this.app.vault.getAbstractFileByPath(normalized);
		if (!(file instanceof TFile)) {
			new Notice(`CodeBat cannot open ${normalized}.`);
			return;
		}

		let text: string;
		try {
			text = await this.app.vault.read(file);
		} catch (error) {
			new Notice(`CodeBat could not read ${normalized}: ${error instanceof Error ? error.message : String(error)}`);
			return;
		}

		this.notebookOutputs.clear();
		if (isNotebookPath(normalized)) {
			try {
				const document = parseNotebook(text);
				text = notebookToScript(document);
				document.cells.forEach((cell, index) => {
					const textParts = cell.outputs.map((output) => output.text ?? "").filter(Boolean);
					const images = cell.outputs.flatMap((output) => output.images ?? []);
					const error = cell.outputs.map((output) => output.error ?? "").find(Boolean) ?? "";
					if (textParts.length > 0 || images.length > 0 || error) {
						this.notebookOutputs.set(index, {
							text: textParts.join("\n"),
							images,
							error: error || undefined,
						});
					}
				});
			} catch (error) {
				new Notice(`CodeBat could not read this notebook: ${error instanceof Error ? error.message : String(error)}`);
				return;
			}
		}

		const snapshot = this.session.open(normalized, text);
		let content = snapshot.text;

		const draft = this.plugin.getDraft(normalized);
		if (draft !== null && draft !== text) {
			const restore = await askChoice(this.app, {
				title: "Unsaved changes found",
				body: `CodeBat kept changes to ${basenameOf(normalized)} from a previous session.`,
				choices: [
					{ label: "Restore them", value: "restore", cta: true },
					{ label: "Use the file on disk", value: "disk" },
				],
			});
			if (restore === "restore") {
				this.session.restoreDraft(normalized, draft, text);
				content = draft;
			} else {
				this.plugin.setDraft(normalized, null);
			}
		}

		this.plugin.setLastPath(normalized);
		this.showEditor();
		this.showModel(normalized, content);
		this.updateDirtyIndicators();
		this.ide?.onModelChanged();
	}

	refreshTree(): void {
		this.renderTree();
	}

	private renderTree(): void {
		if (!this.treeEl) return;
		this.treeEl.empty();

		const files = this.app.vault
			.getFiles()
			.map((file) => file.path)
			.filter((path) => isTextLikePath(path));
		const tree = filterTree(buildTree(files), this.treeQuery);

		if (tree.length === 0) {
			const empty = element("div", "codebat-tree-empty", this.treeEl);
			empty.setText(this.treeQuery ? "No matching files." : "No text files in this vault yet.");
			return;
		}

		const walk = (nodes: TreeNode[], depth: number): void => {
			for (const node of nodes) {
				const row = element("div", "codebat-tree-row", this.treeEl);
				row.setCssProps({ "padding-left": `${8 + depth * 12}px` });

				if (node.kind === "folder") {
					row.addClass("is-folder");
					const icon = element("span", "codebat-tree-icon", row);
					setIcon(icon, this.collapsed.has(node.path) ? "chevron-right" : "chevron-down");
					const name = element("span", "codebat-tree-name", row);
					name.setText(node.name);
					row.addEventListener("click", () => {
						if (this.collapsed.has(node.path)) this.collapsed.delete(node.path);
						else this.collapsed.add(node.path);
						this.renderTree();
					});
					if (!this.collapsed.has(node.path)) walk(node.children, depth + 1);
				} else {
					row.addClass("is-file");
					if (node.path === this.session.active) row.addClass("is-active");
					const icon = element("span", "codebat-tree-icon", row);
					setIcon(icon, "file-code");
					const name = element("span", "codebat-tree-name", row);
					name.setText(node.name);
					if (this.session.isDirty(node.path)) {
						element("span", "codebat-tree-dirty", row).setText("•");
					}
					row.addEventListener("click", () => void this.openFile(node.path));
				}
			}
		};

		walk(tree, 0);
	}

	async save(): Promise<boolean> {
		const path = this.session.active;
		if (!path) return false;

		const file = this.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) {
			new Notice(`CodeBat cannot save ${basenameOf(path)}: the file no longer exists.`);
			return false;
		}

		const text = this.session.text(path);
		let diskText = text;
		if (isNotebookPath(path)) {
			try {
				diskText = scriptToNotebook(text, Object.fromEntries(this.notebookOutputs));
			} catch (error) {
				new Notice(`CodeBat could not write this notebook: ${error instanceof Error ? error.message : String(error)}`);
				return false;
			}
		}
		try {
			await this.app.vault.modify(file, diskText);
		} catch (error) {
			new Notice(`CodeBat could not save ${basenameOf(path)}: ${error instanceof Error ? error.message : String(error)}`);
			return false;
		}

		this.session.markSaved(path, text);
		this.plugin.setDraft(path, null);
		this.updateDirtyIndicators();
		new Notice(`Saved ${basenameOf(path)}`);
		return true;
	}

	async newFile(): Promise<void> {
		const suggested = this.session.active
			? `${basenameOf(this.session.active).replace(/\.[^.]+$/, "")}_new.py`
			: "untitled.py";
		const path = await askNewFileName(this.app, suggested);
		if (!path) return;

		const existing = this.app.vault.getAbstractFileByPath(path);
		if (existing) {
			new Notice(`${path} already exists.`);
			return;
		}

		try {
			const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
			if (folder && !this.app.vault.getAbstractFileByPath(folder)) {
				await this.app.vault.createFolder(folder);
			}
			await this.app.vault.create(path, "");
		} catch (error) {
			new Notice(`CodeBat could not create ${path}: ${error instanceof Error ? error.message : String(error)}`);
			return;
		}

		this.refreshTree();
		await this.openFile(path, { force: true });
	}

	private async closeWithConfirm(): Promise<void> {
		const path = this.session.active;
		if (path && this.session.isDirty(path)) {
			const choice = await askChoice(this.app, {
				title: "Close CodeBat?",
				body: `${basenameOf(path)} has unsaved changes.`,
				choices: [
					{ label: "Save and close", value: "save", cta: true },
					{ label: "Discard and close", value: "discard" },
					{ label: "Cancel", value: "cancel" },
				],
			});
			if (!choice || choice === "cancel") return;
			if (choice === "save") {
				const saved = await this.save();
				if (!saved) return;
			}
			if (choice === "discard") {
				this.session.discard(path);
				this.plugin.setDraft(path, null);
			}
		}
		this.leaf.detach();
	}

	// ------------------------------------------------------------- runtime

	private onRuntimeSnapshot(snapshot: RuntimeSnapshot): void {
		this.renderRuntimeState();
		if (snapshot.phase === "ready" && !this.readyHandled) {
			this.readyHandled = true;
			void this.ide?.onReady();
		}
		if (snapshot.phase === "cold" || snapshot.phase === "error") this.readyHandled = false;
	}

	refreshRuntimeStatus(): void {
		this.renderRuntimeState();
	}

	showSidebar(): void {
		this.containerEl.querySelector(".codebat-root")?.classList.remove("is-tree-hidden");
	}

	private renderRuntimeState(): void {
		if (!this.runtimeStatusEl) return;
		const snapshot = this.plugin.runtime.snapshot();
		let label = "Python not installed";
		let state = "is-idle";

		switch (snapshot.phase) {
			case "ready":
				label = describeRuntime(snapshot.pyodideVersion ?? "", snapshot.pythonVersion ?? "Python");
				state = "is-ready";
				break;
			case "preparing":
				label = snapshot.message ?? "Preparing Python";
				state = "is-busy";
				break;
			case "running":
				if (this.ide?.state.debug?.paused) {
					label = "Paused";
					state = "is-idle";
				} else {
					label = "Running";
					state = "is-busy";
				}
				break;
			case "stopped":
				label = "Python stopped";
				state = "is-idle";
				break;
			case "error":
				label = "Python unavailable";
				state = "is-error";
				break;
			default:
				label = this.runtimeInstalled ? "Python not started" : "Python not installed";
				break;
		}

		this.runtimeStatusEl.setText(label);
		this.runtimeStatusEl.className = `codebat-runtime ${state}`;
		this.outputStatus.setText(
			snapshot.phase === "ready"
				? describeRuntime(snapshot.pyodideVersion ?? "", snapshot.pythonVersion ?? "Python")
				: "",
		);
		this.updateButtons();
	}

	private async restartRuntime(): Promise<void> {
		try {
			await this.plugin.runtime.restart();
		} catch (error) {
			this.appendError(error instanceof Error ? error.message : String(error), null);
		}
	}

	private stopRuntime(): void {
		this.plugin.runtime.stop();
		this.append("muted", "Stopped.");
	}

	async installRuntime(): Promise<void> {
		if (this.runtimeBusy) return;
		this.ide?.setBottom("output");
		this.runtimeBusy = true;
		try {
			const agreed = await confirmRuntimeInstall(this.app, this.plugin.runtime.assets);
			if (!agreed) return;
			this.setupEl.classList.add("is-hidden");
			this.showProgress(true);
			await this.plugin.runtime.ensureStarted((update) => this.updateProgress(update));
			this.runtimeInstalled = true;
			const snapshot = this.plugin.runtime.snapshot();
			this.append("muted", `Python ${snapshot.pythonVersion ?? ""} is ready.`);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.renderRuntimeFailure(message);
		} finally {
			this.runtimeBusy = false;
			this.showProgress(false);
			this.renderRuntimeState();
		}
	}

	private showProgress(visible: boolean): void {
		this.progressEl.classList.toggle("is-hidden", !visible);
		if (!visible) {
			this.progressBar.addClass("is-zero");
			this.progressLabel.setText("");
		}
	}

	private updateProgress(update: ProgressUpdate): void {
		const percent =
			update.totalBytes > 0
				? Math.min(100, Math.round((update.receivedBytes / update.totalBytes) * 100))
				: null;
		this.progressBar.removeClass("is-zero");
		this.progressBar.setCssProps({ width: `${percent ?? 4}%` });
		const pieces = [update.message];
		if (update.fileCount > 0) pieces.push(`${update.fileIndex + 1}/${update.fileCount}`);
		pieces.push(percent !== null ? `${percent}%` : formatProgress(update.receivedBytes, 0));
		this.progressLabel.setText(pieces.filter(Boolean).join(" · "));
	}

	private renderRuntimeFailure(message: string): void {
		this.setupEl.empty();
		this.setupEl.classList.remove("is-hidden");
		const title = element("div", "codebat-setup-title", this.setupEl);
		title.setText("Python could not start");
		const detail = element("div", "codebat-setup-body", this.setupEl);
		detail.setText(message);
		const actions = element("div", "codebat-setup-actions", this.setupEl);
		const retry = element("button", "mod-cta", actions);
		retry.setText("Try again");
		retry.addEventListener("click", () => void this.installRuntime());
		const cacheNote = element("div", "codebat-setup-note", this.setupEl);
		cacheNote.setText("If a download was interrupted, clearing the cache in CodeBat settings and trying again usually fixes it.");
	}

	async renderSetup(): Promise<void> {
		this.setupEl.empty();
		this.setupEl.classList.remove("is-hidden");
		const estimate = await this.plugin.runtime.assets.estimate();
		const title = element("div", "codebat-setup-title", this.setupEl);
		title.setText("Python is not set up yet");
		const body = element("div", "codebat-setup-body", this.setupEl);
		const size = estimate.exact ? formatBytes(estimate.totalBytes) : `about ${formatBytes(estimate.totalBytes)}`;
		body.setText(
			`Running Python needs ${size} of runtime files from ${estimate.sourceLabel}. CodeBat asks once, stores them on this machine and then works offline.`,
		);
		const actions = element("div", "codebat-setup-actions", this.setupEl);
		const install = element("button", "mod-cta", actions);
		install.setText("Set up Python");
		install.addEventListener("click", () => void this.installRuntime());
		const note = element("div", "codebat-setup-note", this.setupEl);
		note.setText("numpy, pandas and matplotlib are included. No account and no server are involved.");
	}

	// ------------------------------------------------------------- running

	private async run(target: "file" | "cell" | "selection" | "all"): Promise<void> {
		await this.ide?.run(target);
	}

	// ------------------------------------------------------------- workbench

	ideContext(): IdeContext {
		if (!this.ide) throw new Error("CodeBat is not ready.");
		return this.ide;
	}

	editorInstance(): monaco.editor.IStandaloneCodeEditor | null {
		return this.editor;
	}

	activeText(): string {
		return this.session.text(this.session.active);
	}

	replaceActiveText(text: string): void {
		const model = this.editor?.getModel();
		if (model) model.setValue(text);
	}

	appendOutput(kind: string, text: string): void {
		this.append(kind, text);
	}

	appendFigure(base64: string): void {
		this.appendImage(base64);
	}

	setFilesVisible(visible: boolean): void {
		this.filterInput.classList.toggle("is-hidden", !visible);
		this.treeEl.classList.toggle("is-hidden", !visible);
		this.toolContent.classList.toggle("is-hidden", visible);
	}

	setOutputVisible(visible: boolean): void {
		this.outputScroll.classList.toggle("is-hidden", !visible);
		if (!visible) this.progressEl.classList.add("is-hidden");
	}

	refreshBreakpoints(): void {
		if (!this.editor) return;
		const path = this.session.active;
		const lines = path ? this.plugin.ide.breakpoints[path] ?? [] : [];
		this.breakpointDecorations = this.editor.deltaDecorations(
			this.breakpointDecorations,
			lines.map((line) => ({
				range: new monaco.Range(line, 1, line, 1),
				options: {
					isWholeLine: false,
					glyphMarginClassName: "codebat-breakpoint",
					glyphMarginHoverMessage: { value: "Breakpoint" },
				},
			})),
		);
	}

	refreshCellDecorations(): void {
		if (!this.editor) return;
		const model = this.editor.getModel();
		if (!model) return;
		const cells = splitCells(model.getValue());
		const markers = cells.filter(
			(cell) => cell.markerLine > 0 && model.getLineContent(cell.markerLine).trim().startsWith("#"),
		);
		const hasCells = markers.length > 0;
		this.cellDecorations = this.editor.deltaDecorations(
			this.cellDecorations,
			[
				...markers.map((cell) => ({
					range: new monaco.Range(cell.markerLine, 1, cell.markerLine, 1),
					options: {
						isWholeLine: true,
						className: "codebat-cell-line",
						linesDecorationsClassName: "codebat-cell-gutter",
					},
				})),
				...(hasCells
					? cells
							.filter((cell) => cell.source.trim() !== "")
							.map((cell) => ({
								range: new monaco.Range(cell.markerLine, 1, cell.markerLine, 1),
								options: {
									glyphMarginClassName: "codebat-cell-run",
									glyphMarginHoverMessage: { value: "Run this cell" },
								},
							}))
						: []),
			],
		);
	}

	private updateCellBar(): void {
		if (!this.cellBar) return;
		const path = this.session.active ?? "";
		const text = this.editor?.getModel()?.getValue() ?? "";
		const split = path.endsWith(".py") && text.split(/\r?\n/).some((line) => /^\s*#\s*%%/.test(line));
		this.cellBar.classList.toggle("is-hidden", !split);
		if (split) {
			const count = splitCells(text).filter((cell) => cell.source.trim() !== "").length;
			this.cellLabel.setText(`${count} cell${count === 1 ? "" : "s"}`);
		}
	}

	runCellAt(line: number): void {
		this.editor?.setPosition({ lineNumber: line, column: 1 });
		this.editor?.focus();
		void this.run("cell");
	}

	setCellOutput(index: number, output: NotebookOutput): void {
		if (isNotebookPath(this.session.active ?? "")) this.notebookOutputs.set(index, output);
	}

	setSplit(enabled: boolean): void {
		this.splitEnabled = enabled;
		this.contentEl.classList.toggle("is-split", enabled);
		this.secondHost.classList.toggle("is-hidden", !enabled);
		if (enabled && !this.secondEditor) {
			this.secondEditor = createCodeBatEditor(this.secondHost, {
				fontSize: this.plugin.config.editorFontSize,
				wordWrap: this.plugin.config.wordWrap,
				tabSize: this.plugin.config.tabSize,
			});
			const model = this.editor?.getModel();
			if (model) this.secondEditor.setModel(model);
		} else if (!enabled) {
			this.secondEditor?.dispose();
			this.secondEditor = null;
		}
		this.plugin.ide.splitEditor = enabled;
		this.plugin.saveIde();
		window.requestAnimationFrame(() => {
			this.editor?.layout();
			this.secondEditor?.layout();
		});
	}

	runCurrent(target: "file" | "cell" | "selection" | "all"): void {
		void this.run(target);
	}

	debugCurrent(): void {
		void this.ide?.debugCurrent();
	}

	formatCurrent(): void {
		void this.ide?.format();
	}

	ruffCheck(): void {
		void this.ide?.ruffCheck();
	}

	openSearch(): void {
		this.ide?.openSearch();
	}

	showShortcuts(): void {
		this.ide?.openShortcuts();
	}

	showCannot(): void {
		this.ide?.openCannot();
	}

	private append(kind: string, text: string): void {
		if (!text) return;
		const span = element("span", `codebat-out codebat-out-${kind}`, this.outputPre);
		span.setText(text.endsWith("\n") ? text : `${text}\n`);
		this.outputChars += span.textContent?.length ?? 0;
		this.trimOutput();
		this.scrollOutput();
	}

	private appendImage(base64: string): void {
		const image = element("img", "codebat-figure", this.outputImages);
		image.src = `data:image/png;base64,${base64}`;
		image.alt = "Matplotlib figure";
		while (this.outputImages.childElementCount > 20) {
			this.outputImages.firstElementChild?.remove();
		}
		this.scrollOutput();
	}

	appendError(message: string, traceback: string | null): void {
		const raw = traceback && traceback.trim() ? traceback : message;
		const parsed = parseTraceback(raw);

		if (!parsed) {
			this.append("error", raw);
			return;
		}

		this.append("error", tracebackHeadline(parsed));
		const userFrames = parsed.frames.filter((frame) => frame.isUserCode);
		if (userFrames.length > 0) {
			for (const frame of userFrames) {
				this.append(
					"trace",
					`  ${frameLocation(frame)}${frame.source ? `: ${frame.source}` : ""}`,
				);
			}
		} else {
			this.append("trace", raw);
		}

		const line = tracebackLine(parsed);
		if (line !== null) {
			this.lastErrorLine = line;
			this.jumpButton.setText(`line ${line}`);
			this.jumpButton.classList.remove("is-hidden");
		}
	}

	revealLine(line: number): void {
		if (!this.editor) return;
		this.editor.revealLineInCenter(line);
		this.editor.setPosition({ lineNumber: line, column: 1 });
		this.editor.focus();
	}

	private trimOutput(): void {
		while (this.outputChars > MAX_OUTPUT_CHARS && this.outputPre.firstChild) {
			const first = this.outputPre.firstChild;
			this.outputChars -= first.textContent?.length ?? 0;
			this.outputPre.removeChild(first);
		}
	}

	private scrollOutput(): void {
		this.outputScroll.scrollTop = this.outputScroll.scrollHeight;
	}

	clearOutput(): void {
		this.outputPre.empty();
		this.outputImages.empty();
		this.outputChars = 0;
		this.lastErrorLine = null;
		this.jumpButton.classList.add("is-hidden");
	}

}
