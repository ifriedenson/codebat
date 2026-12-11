import { App, Modal, Setting } from "obsidian";
import { DEFAULT_PACKAGES } from "../constants";
import { formatBytes } from "../core/output";
import type { RuntimeAssets, RuntimeEstimate } from "../runtime/runtimeAssets";

class ConsentModal extends Modal {
	private settled = false;
	private resolve: (value: boolean) => void = () => undefined;

	constructor(
		app: App,
		private estimate: RuntimeEstimate,
		resolve: (value: boolean) => void,
	) {
		super(app);
		this.resolve = resolve;
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass("codebat-modal");
		new Setting(contentEl).setName("Set up Python for CodeBat").setHeading();

		const bytes = formatBytes(this.estimate.totalBytes);
		const size = this.estimate.exact ? bytes : `about ${bytes}`;
		const verb =
			this.estimate.source === "cdn" ? "download once from" : "read from";

		contentEl.createEl("p", {
			text: `CodeBat runs real Python locally with Pyodide (WebAssembly). To do that it needs ${size} of runtime files ${verb} ${this.estimate.sourceLabel}.`,
		});

		if (this.estimate.source === "cdn") {
			contentEl.createEl("p", {
				text: "That is the only network request CodeBat ever makes. The files are stored on this machine and reused offline; no account, no server, no telemetry.",
			});
		} else {
			contentEl.createEl("p", {
				text: "Nothing is downloaded. CodeBat only reads those files from your disk.",
			});
		}

		const packages = contentEl.createEl("p", { cls: "codebat-modal-muted" });
		packages.setText(
			`Includes Python and the machine-learning stack: ${DEFAULT_PACKAGES.join(", ")}. They load from this cache when a script imports them, so the ML work stays offline.`,
		);

		const buttons = contentEl.createDiv({ cls: "codebat-modal-buttons" });
		const cancel = buttons.createEl("button", { text: "Cancel" });
		cancel.addEventListener("click", () => this.finish(false));

		const install = buttons.createEl("button", { text: "Install", cls: "mod-cta" });
		install.addEventListener("click", () => this.finish(true));
		install.focus();
	}

	private finish(value: boolean): void {
		if (this.settled) return;
		this.settled = true;
		this.resolve(value);
		this.close();
	}

	onClose(): void {
		this.contentEl.empty();
		if (!this.settled) {
			this.settled = true;
			this.resolve(false);
		}
	}
}

/** Resolves true only when the user has seen the size and agreed. */
export async function confirmRuntimeInstall(app: App, assets: RuntimeAssets): Promise<boolean> {
	const estimate = await assets.estimate();
	return new Promise<boolean>((resolve) => {
		new ConsentModal(app, estimate, resolve).open();
	});
}
