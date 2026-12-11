import { App, PluginSettingTab, type SettingDefinitionItem } from "obsidian";
import { PYODIDE_CDN_BASE, type CodeBatSettings, type RuntimeSource } from "./constants";
import { formatBytes } from "./core/output";
import type CodeBatPlugin from "./main";

function isRuntimeSource(value: unknown): value is RuntimeSource {
	return value === "cdn" || value === "plugin" || value === "local";
}

export class CodeBatSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private plugin: CodeBatPlugin,
	) {
		super(app, plugin);
		this.containerEl.addClass("codebat-settings-tab");
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		return [
			{
				type: "group",
				heading: "Python",
				items: [
					{
						name: "Runtime status",
						desc: "The interpreter and the files in the offline cache.",
						render: (setting) => {
							const status = setting.settingEl.createDiv({ cls: "codebat-settings-status" });
							status.setText("Checking the runtime…");
							void this.fillStatus(status);
						},
					},
					{
						name: "Runtime location",
						desc: "Where the Pyodide files come from. A download happens once, after you agree to it, and is then cached on this machine.",
						control: {
							type: "dropdown",
							key: "runtimeSource",
							defaultValue: "cdn",
							options: {
								cdn: "Download once from the internet",
								plugin: "Plugin folder (runtime/)",
								local: "Local folder",
							},
						},
					},
					{
						name: "Download URL",
						desc: "The Pyodide “full” build to fetch. Point this at a mirror if you prefer.",
						visible: () => this.plugin.config.runtimeSource === "cdn",
						control: {
							type: "text",
							key: "cdnBaseUrl",
							placeholder: PYODIDE_CDN_BASE,
						},
					},
					{
						name: "Local folder",
						desc: "Absolute path to a Pyodide “full” build: pyodide.js, pyodide.asm.js, pyodide.asm.wasm, python_stdlib.zip, pyodide-lock.json and the wheels, all in one folder. Nothing is downloaded in this mode.",
						visible: () => this.plugin.config.runtimeSource === "local",
						control: {
							type: "text",
							key: "localRuntimePath",
							placeholder: "/home/you/pyodide",
						},
					},
					{
						name: "Set up Python",
						desc: "Fetches (or reads) the runtime and starts the interpreter. The size and source are shown before anything starts.",
						action: () => {
							void this.plugin.installRuntime().then(() => this.update());
						},
					},
					{
						name: "Cached runtime",
						desc: "Removing the cache frees the disk space. Python then needs setting up again.",
						action: () => {
							void this.plugin.runtime.clearCache().then(() => this.update());
						},
					},
					{
						name: "Limits",
						desc: "GPU packages, a shell, a Git push and remote interpreters cannot run inside the app. The list gives the reason for each one.",
						action: () => this.plugin.showCannotDialog(),
					},
				],
			},
			{
				type: "group",
				heading: "Editor",
				items: [
					{
						name: "Font size",
						control: {
							type: "slider",
							key: "editorFontSize",
							min: 11,
							max: 20,
							step: 1,
						},
					},
					{
						name: "Tab size",
						control: {
							type: "dropdown",
							key: "tabSize",
							options: {
								"2": "2 spaces",
								"4": "4 spaces",
								"8": "8 spaces",
							},
						},
					},
					{
						name: "Word wrap",
						desc: "Wrap long lines in the editor.",
						control: { type: "toggle", key: "wordWrap" },
					},
					{
						name: "Line length",
						desc: "The PEP 8 check and Black use this width.",
						control: {
							type: "slider",
							key: "formatLineLength",
							min: 72,
							max: 120,
							step: 1,
						},
					},
				],
			},
			{
				name: "Privacy",
				desc: "CodeBat has no telemetry and no server. The only network request it makes is the one-time runtime download from the URL above. Python then runs on this machine. Files are read and written inside this vault, plus the local runtime folder if you choose that option.",
			},
		];
	}

	getControlValue(key: string): unknown {
		const settings = this.plugin.config;
		switch (key) {
			case "runtimeSource":
				return settings.runtimeSource;
			case "cdnBaseUrl":
				return settings.cdnBaseUrl;
			case "localRuntimePath":
				return settings.localRuntimePath;
			case "editorFontSize":
				return settings.editorFontSize;
			case "tabSize":
				return String(settings.tabSize);
			case "wordWrap":
				return settings.wordWrap;
			case "formatLineLength":
				return settings.formatLineLength;
			default:
				return undefined;
		}
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		const settings: CodeBatSettings = this.plugin.config;
		switch (key) {
			case "runtimeSource":
				settings.runtimeSource = isRuntimeSource(value) ? value : "cdn";
				break;
			case "cdnBaseUrl":
				settings.cdnBaseUrl =
					typeof value === "string" && value.trim() ? value.trim() : PYODIDE_CDN_BASE;
				break;
			case "localRuntimePath":
				settings.localRuntimePath = typeof value === "string" ? value.trim() : "";
				break;
			case "editorFontSize":
				settings.editorFontSize =
					typeof value === "number" ? Math.min(20, Math.max(11, value)) : settings.editorFontSize;
				break;
			case "tabSize":
				settings.tabSize = Number(value) || 4;
				break;
			case "wordWrap":
				settings.wordWrap = value === true;
				break;
			case "formatLineLength":
				settings.formatLineLength =
					typeof value === "number"
						? Math.min(120, Math.max(72, value))
						: settings.formatLineLength;
				break;
		}
		await this.plugin.saveSettings();
		if (key === "runtimeSource") this.update();
		else this.plugin.refreshEditorPreferences();
	}

	private async fillStatus(target: HTMLElement): Promise<void> {
		const snapshot = this.plugin.runtime.snapshot();
		const cached = await this.plugin.runtime.assets.cachedInfo();
		const parts: string[] = [];
		if (snapshot.pythonVersion) {
			parts.push(`Python ${snapshot.pythonVersion} · Pyodide ${snapshot.pyodideVersion}`);
		}
		parts.push(cached ? `${formatBytes(cached.bytes)} cached in ${cached.files} files` : "no runtime cached yet");
		target.setText(parts.join(" · "));
	}
}
