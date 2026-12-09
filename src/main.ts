import { Notice, Plugin, WorkspaceLeaf } from "obsidian";
import { DEFAULT_SETTINGS, VIEW_TYPE, type CodeBatSettings } from "./constants";
import { PythonRuntime } from "./runtime/PythonRuntime";
import { CodeBatSettingTab } from "./settings";
import { CodeBatView } from "./view/CodeBatView";

export interface CodeBatData {
	settings: CodeBatSettings;
	drafts: Record<string, string>;
	lastPath: string | null;
}

export default class CodeBatPlugin extends Plugin {
	data: CodeBatData = {
		settings: { ...DEFAULT_SETTINGS },
		drafts: {},
		lastPath: null,
	};

	runtime!: PythonRuntime;

	private saveTimer: number | null = null;

	get settings(): CodeBatSettings {
		return this.data.settings;
	}

	async onload(): Promise<void> {
		await this.loadPluginData();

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
		};
	}

	async savePluginData(): Promise<void> {
		await this.saveData(this.data);
	}
}
