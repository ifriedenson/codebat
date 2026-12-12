import { Notice, Plugin, WorkspaceLeaf } from "obsidian";
import { BASE_PACKAGES, DEFAULT_SETTINGS, VIEW_TYPE, type CodeBatSettings } from "./constants";
import { DEFAULT_IDE_STATE, normalizeIdeState, type IdeState } from "./ide/state";
import { PythonRuntime } from "./runtime/PythonRuntime";
import { CodeBatSettingTab } from "./settings";
import { CodeBatView } from "./view/CodeBatView";
import { registerEditorFeatures } from "./editor/features";
import { openCannotDialog, openShortcutsDialog } from "./view/dialogs";

export interface CodeBatData {
	settings: CodeBatSettings;
	drafts: Record<string, string>;
	lastPath: string | null;
	ide: IdeState;
}

export default class CodeBatPlugin extends Plugin {
	data: CodeBatData = {
		settings: { ...DEFAULT_SETTINGS },
		drafts: {},
		lastPath: null,
		ide: { ...DEFAULT_IDE_STATE, savedPackages: [...BASE_PACKAGES] },
	};

	runtime!: PythonRuntime;

	private saveTimer: number | null = null;

	get config(): CodeBatSettings {
		return this.data.settings;
	}

	get ide(): IdeState {
		return this.data.ide;
	}

	async onload(): Promise<void> {
		await this.loadPluginData();
		registerEditorFeatures();

		// Monaco reports a cancelled token as a rejected promise when an editor
		// switches models. It is control flow, not a failure, and Obsidian would
		// otherwise print it as an uncaught error in the console.
		this.registerDomEvent(window, "unhandledrejection", (event) => {
			const reason: unknown = event.reason;
			if (typeof reason === "object" && reason !== null && "name" in reason && reason.name === "Canceled") {
				event.preventDefault();
			}
		});

		this.runtime = new PythonRuntime({
			app: this.app,
			manifest: this.manifest,
			settings: this.data.settings,
		});

		this.registerView(VIEW_TYPE, (leaf: WorkspaceLeaf) => new CodeBatView(leaf, this));

		this.addRibbonIcon("code-2", "Open CodeBat", () => {
			void this.activateView();
		});

		this.addCommand({
			id: "open-pane",
			name: "Open the code pane",
			callback: () => void this.activateView(),
		});

		this.addCommand({
			id: "open-tab",
			name: "Open in a new tab",
			callback: () => void this.activateView("tab"),
		});

		this.addCommand({
			id: "install-runtime",
			name: "Set up the Python runtime",
			callback: () => void this.installRuntime(),
		});

		this.addCommand({
			id: "rename-symbol",
			name: "Rename the name at the cursor",
			callback: () => void this.withActiveView((view) => view.ideContext().openRename()),
		});

		this.addCommand({
			id: "undo-rename",
			name: "Undo the last rename",
			callback: () => void this.withActiveView((view) => void view.ideContext().undoLastRename()),
		});

		this.addCommand({
			id: "search-vault",
			name: "Search the vault",
			callback: () => void this.withActiveView((view) => view.openSearch()),
		});

		this.addCommand({
			id: "run-file",
			name: "Run the current file",
			callback: () => void this.withActiveView((view) => view.runCurrent("file")),
		});

		this.addCommand({
			id: "run-cell",
			name: "Run the cell at the cursor",
			callback: () => void this.withActiveView((view) => view.runCurrent("cell")),
		});

		this.addCommand({
			id: "debug-file",
			name: "Debug the current file",
			callback: () => void this.withActiveView((view) => view.debugCurrent()),
		});

		this.addCommand({
			id: "format-file",
			name: "Format with Black",
			callback: () => void this.withActiveView((view) => view.formatCurrent()),
		});

		this.addCommand({
			id: "ruff-check",
			name: "Ruff check",
			callback: () => void this.withActiveView((view) => view.ruffCheck()),
		});

		this.addCommand({
			id: "shortcuts",
			name: "Show keyboard shortcuts",
			callback: () => void this.withActiveView((view) => view.showShortcuts()),
		});

		this.addCommand({
			id: "cannot-run",
			name: "Limits",
			callback: () => void this.withActiveView((view) => view.showCannot()),
		});

		this.addCommand({
			id: "clear-runtime-cache",
			name: "Clear the cached Python runtime",
			callback: async () => {
				await this.runtime.clearCache();
				new Notice("CodeBat removed its cached Python runtime.");
			},
		});

		this.addSettingTab(new CodeBatSettingTab(this.app, this));

		this.registerEvent(
			this.app.workspace.on("css-change", () => {
				for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
					if (leaf.view instanceof CodeBatView) leaf.view.refreshTheme();
				}
			}),
		);

		this.registerEvent(this.app.vault.on("create", () => this.refreshViews()));
		this.registerEvent(this.app.vault.on("delete", () => this.refreshViews()));
		this.registerEvent(this.app.vault.on("rename", () => this.refreshViews()));
	}

	onunload(): void {
		if (this.saveTimer !== null) {
			window.clearTimeout(this.saveTimer);
			this.saveTimer = null;
		}
		void this.savePluginData();
		this.runtime?.dispose();
		// The leaf stays where the user put it; removing it would close their pane.
	}

	private async withActiveView(run: (view: CodeBatView) => void): Promise<void> {
		const view = await this.activateView();
		if (view) run(view);
	}

	async activateView(mode: "sidebar" | "tab" = "sidebar"): Promise<CodeBatView | null> {
		// "Open in a new tab" always makes a second pane; the sidebar command
		// focuses the existing one when there is one.
		let leaf: WorkspaceLeaf | null =
			mode === "sidebar" ? (this.app.workspace.getLeavesOfType(VIEW_TYPE)[0] ?? null) : null;

		if (!leaf) {
			leaf =
				mode === "tab"
					? this.app.workspace.getLeaf("tab")
					: (this.app.workspace.getRightLeaf(false) ?? this.app.workspace.getLeaf(true));
			await leaf.setViewState({ type: VIEW_TYPE, active: true });
		}

		if (leaf) void this.app.workspace.revealLeaf(leaf);
		return leaf?.view instanceof CodeBatView ? leaf.view : null;
	}

	async installRuntime(): Promise<void> {
		const view = await this.activateView();
		await view?.installRuntime();
	}

	refreshViews(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
			if (leaf.view instanceof CodeBatView) leaf.view.refreshTree();
		}
	}

	refreshEditorPreferences(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
			if (leaf.view instanceof CodeBatView) leaf.view.applyPreferences();
		}
	}

	getDraft(path: string): string | null {
		return Object.prototype.hasOwnProperty.call(this.data.drafts, path)
			? this.data.drafts[path]
			: null;
	}

	setDraft(path: string, text: string | null): void {
		if (text === null) delete this.data.drafts[path];
		else this.data.drafts[path] = text;
		this.queueSave();
	}

	get lastPath(): string | null {
		return this.data.lastPath;
	}

	setLastPath(path: string | null): void {
		if (this.data.lastPath === path) return;
		this.data.lastPath = path;
		this.queueSave();
	}

	saveIde(): void {
		this.data.ide = normalizeIdeState(this.data.ide);
		this.queueSave();
	}

	async saveSettings(): Promise<void> {
		await this.savePluginData();
	}

	private queueSave(): void {
		if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
		this.saveTimer = window.setTimeout(() => {
			this.saveTimer = null;
			void this.savePluginData();
		}, 400);
	}

	private async loadPluginData(): Promise<void> {
		const raw = (await this.loadData()) as Partial<CodeBatData> | null;
		this.data = {
			settings: { ...DEFAULT_SETTINGS, ...(raw?.settings ?? {}) },
			drafts: { ...(raw?.drafts ?? {}) },
			lastPath: typeof raw?.lastPath === "string" ? raw.lastPath : null,
			ide: normalizeIdeState(raw?.ide),
		};
		if (this.data.ide.savedPackages.length === 0) {
			this.data.ide.savedPackages = [...BASE_PACKAGES];
		}
	}

	async savePluginData(): Promise<void> {
		await this.saveData(this.data);
	}

	showCannotDialog(): void {
		const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
		if (leaf?.view instanceof CodeBatView) openCannotDialog(leaf.view.ideContext());
		else new Notice("Open the CodeBat pane first.");
	}

	showShortcutsDialog(): void {
		const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
		if (leaf?.view instanceof CodeBatView) openShortcutsDialog(leaf.view.ideContext());
	}
}
