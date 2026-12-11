import { App, PluginSettingTab, Setting } from "obsidian";
import { PYODIDE_CDN_BASE, type RuntimeSource } from "./constants";
import { formatBytes } from "./core/output";
import type CodeBatPlugin from "./main";

export class CodeBatSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private plugin: CodeBatPlugin,
	) {
		super(app, plugin);
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl).setName("Python").setHeading();

		const status = containerEl.createDiv({ cls: "codebat-settings-status" });
		status.setText("Checking the runtime…");
		void this.fillStatus(status);

		new Setting(containerEl)
			.setName("Runtime location")
			.setDesc(
				"Where the Pyodide files come from. A download happens once, after you agree to it, and is then cached on this machine.",
			)
			.addDropdown((dropdown) =>
				dropdown
					.addOption("cdn", "Download once from the internet")
					.addOption("plugin", "Plugin folder (runtime/)")
					.addOption("local", "Local folder")
					.setValue(this.plugin.settings.runtimeSource)
					.onChange(async (value) => {
						this.plugin.settings.runtimeSource = value as RuntimeSource;
						await this.plugin.saveSettings();
						this.display();
					}),
			);

		if (this.plugin.settings.runtimeSource === "cdn") {
			new Setting(containerEl)
				.setName("Download URL")
				.setDesc("The Pyodide “full” build to fetch. Point this at a mirror if you prefer.")
				.addText((text) => {
					text
						.setPlaceholder(PYODIDE_CDN_BASE)
						.setValue(this.plugin.settings.cdnBaseUrl)
						.onChange(async (value) => {
							this.plugin.settings.cdnBaseUrl = value.trim() || PYODIDE_CDN_BASE;
							await this.plugin.saveSettings();
						});
					text.inputEl.addClass("codebat-settings-wide");
				});
		}

		if (this.plugin.settings.runtimeSource === "local") {
			new Setting(containerEl)
				.setName("Local folder")
				.setDesc(
					"Absolute path to a Pyodide “full” build: pyodide.js, pyodide.asm.js, pyodide.asm.wasm, python_stdlib.zip, pyodide-lock.json and the wheels, all in one folder. Nothing is downloaded in this mode.",
				)
				.addText((text) => {
					text
						.setPlaceholder("/home/you/pyodide")
						.setValue(this.plugin.settings.localRuntimePath)
						.onChange(async (value) => {
							this.plugin.settings.localRuntimePath = value.trim();
							await this.plugin.saveSettings();
						});
					text.inputEl.addClass("codebat-settings-wide");
				});
		}

		new Setting(containerEl)
			.setName("Set up Python")
			.setDesc("Fetches (or reads) the runtime and starts the interpreter. The size and source are shown before anything starts.")
			.addButton((button) =>
				button
					.setButtonText("Set up now")
					.setCta()
					.onClick(async () => {
						await this.plugin.installRuntime();
						this.display();
					}),
			);

		new Setting(containerEl)
			.setName("Cached runtime")
			.setDesc("Removing the cache frees the disk space. Python then needs setting up again.")
			.addButton((button) =>
				button
					.setButtonText("Clear cache")
					.setWarning()
					.onClick(async () => {
						await this.plugin.runtime.clearCache();
						this.display();
					}),
			);

		new Setting(containerEl)
			.setName("What CodeBat cannot do")
			.setDesc("GPU packages, a shell, a Git push and remote interpreters cannot run inside the app. The list gives the reason for each one.")
			.addButton((button) =>
				button.setButtonText("Show the limits").onClick(() => this.plugin.showCannotDialog()),
			);

		new Setting(containerEl).setName("Editor").setHeading();

		new Setting(containerEl).setName("Font size").addSlider((slider) =>
			slider
				.setLimits(11, 20, 1)
				.setValue(this.plugin.settings.editorFontSize)
				.setDynamicTooltip()
				.onChange(async (value) => {
					this.plugin.settings.editorFontSize = value;
					await this.plugin.saveSettings();
					this.plugin.refreshEditorPreferences();
				}),
		);

		new Setting(containerEl).setName("Tab size").addDropdown((dropdown) =>
			dropdown
				.addOption("2", "2 spaces")
				.addOption("4", "4 spaces")
				.addOption("8", "8 spaces")
				.setValue(String(this.plugin.settings.tabSize))
				.onChange(async (value) => {
					this.plugin.settings.tabSize = Number(value) || 4;
					await this.plugin.saveSettings();
					this.plugin.refreshEditorPreferences();
				}),
		);

		new Setting(containerEl)
			.setName("Word wrap")
			.setDesc("Wrap long lines in the editor.")
			.addToggle((toggle) =>
				toggle.setValue(this.plugin.settings.wordWrap).onChange(async (value) => {
					this.plugin.settings.wordWrap = value;
					await this.plugin.saveSettings();
					this.plugin.refreshEditorPreferences();
				}),
			);

		new Setting(containerEl)
			.setName("Line length")
			.setDesc("The PEP 8 check and Black use this width.")
			.addSlider((slider) =>
				slider
					.setLimits(72, 120, 1)
					.setValue(this.plugin.settings.formatLineLength)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.plugin.settings.formatLineLength = value;
						await this.plugin.saveSettings();
					}),
			);

		const note = containerEl.createEl("p", { cls: "codebat-settings-note" });
		note.setText(
			"CodeBat has no telemetry and no server. The only network request it makes is the one-time runtime download from the URL above. Python then runs on this machine. Files are read and written inside this vault, plus the local runtime folder if you choose that option.",
		);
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
