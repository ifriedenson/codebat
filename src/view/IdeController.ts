import { Notice, TFile, normalizePath, setIcon } from "obsidian";
import type * as Monaco from "monaco-editor/esm/vs/editor/editor.api";
import { datasetKind, csvSummary, parseDatasetSummary } from "../ide/datasets";
import { findTodos } from "../ide/todo";
import { inspectPython, type Diagnostic } from "../ide/inspections";
import type { DebugCommand, DebugEvent } from "../ide/debugger";
import { RuffChecker } from "../ide/ruff";
import { parsePytestJson, pytestLocation } from "../ide/testing";
import { parseVariables } from "../ide/variables";
import { configPrelude, EMPTY_RUN_CONFIG, normalizeRunConfig } from "../ide/runConfigs";
import { GitReader } from "../ide/git";
import { GitCommitter, type GitCommitOptions, type GitCommitPreview, type GitCommitResult } from "../ide/gitWrite";
import { isTextLikePath, basenameOf, dirnameOf, normalizeVaultPath } from "../core/paths";
import { MAX_SYNC_FILE_BYTES, MAX_SYNC_TOTAL_BYTES } from "../constants";
import { planRun, type RunStep } from "../core/runPlan";
import type { Cell } from "../core/cells";
import type { TextEdit } from "../ide/refactor";
import { ML_PACKAGES } from "../ide/packages";
import { monaco } from "../editor/monaco";
import { storeDiagnostics } from "../editor/features";
import type { CodeBatView } from "./CodeBatView";
import { EMPTY_UI_STATE, type BottomTab, type IdeContext, type IdeUiState, type ToolTab } from "./context";
import { renderSidebar } from "./panels/sidebar";
import { renderBottom } from "./panels/bottom";
import {
	openCannotDialog,
	openExtractDialog,
	openRenameRefusal,
	openRunConfigDialog,
	openScopeRenameDialog,
	openSearchDialog,
	openShortcutsDialog,
} from "./dialogs";
import { appliedText, noUndoText, uiLanguage, undoneText } from "../ide/locale";
import { outlineRows } from "../ide/intelligence";
import type { RenameFile } from "../ide/rename";
import { discoverTestFiles } from "../ide/testDiscovery";
import type { RunCallbacks } from "../runtime/PythonRuntime";

export interface WorkbenchElements {
	toolStrip: HTMLElement;
	toolContent: HTMLElement;
	bottomStrip: HTMLElement;
	bottomContent: HTMLElement;
}

interface StepOutput {
	text: string[];
	images: string[];
}

const TOOLS: Array<{ tab: ToolTab; icon: string; label: string }> = [
	{ tab: "files", icon: "files", label: "Files" },
	{ tab: "packages", icon: "package", label: "Packages" },
	{ tab: "data", icon: "table", label: "Data" },
	{ tab: "outline", icon: "list-tree", label: "Outline" },
	{ tab: "problems", icon: "alert-circle", label: "Problems" },
	{ tab: "tests", icon: "flask-conical", label: "Tests" },
	{ tab: "git", icon: "git-branch", label: "Git" },
	{ tab: "todo", icon: "check-square", label: "TODO" },
	{ tab: "bookmarks", icon: "bookmark", label: "Bookmarks" },
];

const BOTTOMS: Array<{ tab: BottomTab; label: string }> = [
	{ tab: "output", label: "Output" },
	{ tab: "variables", label: "Variables" },
	{ tab: "debug", label: "Debug" },
	{ tab: "console", label: "Console" },
	{ tab: "tests", label: "Tests" },
];

export class IdeController implements IdeContext {
	state: IdeUiState = { ...EMPTY_UI_STATE };

	private tool: ToolTab = "files";
	private bottom: BottomTab = "output";
	private stepOutputs = new Map<number, StepOutput>();
	private zones = new Map<number, string>();
	private syncedRoots = new Map<string, string>();
	private syncedEpoch = -1;
	private readonly ruff = new RuffChecker(() => this.runtime.assets.ruffAssets());
	private currentStep = 0;
	private busyWith: string | null = null;
	private lastRename: { name: string; newName: string; files: Array<{ path: string; before: string; after: string }> } | null = null;

	constructor(
		private view: CodeBatView,
		private elements: WorkbenchElements,
	) {
		this.buildStrips();
		this.tool = (view.plugin.ide.lastTool as ToolTab) || "files";
		if (!TOOLS.some((item) => item.tab === this.tool)) this.tool = "files";
		this.setTool(this.tool);
		this.setBottom("output");
	}

	get app() {
		return this.view.app;
	}

	get runtime() {
		return this.view.plugin.runtime;
	}

	get settings() {
		return this.view.plugin.config;
	}

	get ide() {
		return this.view.plugin.ide;
	}

	saveIde(): void {
		this.view.plugin.saveIde();
	}

	saveSettings(): Promise<void> {
		return this.view.plugin.saveSettings();
	}

	private buildStrips(): void {
		for (const tool of TOOLS) {
			const button = this.elements.toolStrip.createEl("button", {
				cls: "codebat-tool-button",
			});
			button.setAttribute("aria-label", tool.label);
			button.setAttribute("title", tool.label);
			button.dataset.tool = tool.tab;
			setIcon(button, tool.icon);
			button.addEventListener("click", () => this.setTool(tool.tab));
		}
		for (const bottom of BOTTOMS) {
			const button = this.elements.bottomStrip.createEl("button", {
				cls: "codebat-bottom-tab",
				text: bottom.label,
			});
			button.dataset.bottom = bottom.tab;
			button.addEventListener("click", () => this.setBottom(bottom.tab));
		}
		this.markTabs();
	}

	private markTabs(): void {
		for (const button of this.elements.toolStrip.querySelectorAll<HTMLElement>("[data-tool]")) {
			button.toggleClass("is-active", button.dataset.tool === this.tool);
		}
		for (const button of this.elements.bottomStrip.querySelectorAll<HTMLElement>("[data-bottom]")) {
			button.toggleClass("is-active", button.dataset.bottom === this.bottom);
		}
	}

	setTool(tab: ToolTab): void {
		this.tool = tab;
		this.ide.lastTool = tab;
		if (tab !== "files") this.view.showSidebar();
		this.saveIde();
		this.markTabs();
		this.view.setFilesVisible(tab === "files");
		this.renderTools();
		if (tab === "tests" && this.state.testFiles.length === 0 && !this.state.testDiscoveryBusy) {
			void this.refreshTestTree();
		}
	}

	setBottom(tab: BottomTab): void {
		this.bottom = tab;
		this.markTabs();
		this.view.setOutputVisible(tab === "output");
		this.elements.bottomContent.toggleClass("is-hidden", tab === "output");
		if (tab !== "output") this.renderBottom();
		// A run refreshes variables in the background; opening the panel asks
		// again so a user who looks at it always sees the current interpreter.
		if (tab === "variables") void this.refreshVariables();
		if (tab === "tests" && this.state.testFiles.length === 0 && !this.state.testDiscoveryBusy) {
			void this.refreshTestTree();
		}
	}

	toolTab(): ToolTab {
		return this.tool;
	}

	bottomTab(): BottomTab {
		return this.bottom;
	}

	update(patch: Partial<IdeUiState>): void {
		Object.assign(this.state, patch);
		if (patch.diagnostics) this.paintDiagnostics(patch.diagnostics);
		this.renderTools();
		if (this.bottom !== "output") this.renderBottom();
	}

	private renderTools(): void {
		if (this.tool === "files") {
			this.elements.toolContent.empty();
			return;
		}
		renderSidebar(this.tool, this.elements.toolContent, this);
	}

	private renderBottom(): void {
		renderBottom(this.bottom, this.elements.bottomContent, this);
	}

	refresh(): void {
		this.renderTools();
		if (this.bottom !== "output") this.renderBottom();
	}

	private paintDiagnostics(diagnostics: Diagnostic[]): void {
		const model = this.editor()?.getModel();
		if (!model) return;
		storeDiagnostics(model, diagnostics);
		monaco.editor.setModelMarkers(
			model,
			"codebat",
			diagnostics.map((diagnostic) => ({
				severity:
					diagnostic.severity === "error"
						? monaco.MarkerSeverity.Error
						: diagnostic.severity === "warning"
							? monaco.MarkerSeverity.Warning
							: monaco.MarkerSeverity.Info,
				message: diagnostic.message,
				source: diagnostic.code,
				startLineNumber: diagnostic.line,
				startColumn: diagnostic.column,
				endLineNumber: diagnostic.endLine,
				endColumn: Math.max(diagnostic.endColumn, diagnostic.column + 1),
			})),
		);
	}

	notify(text: string): void {
		new Notice(text);
	}

	active(): { path: string; text: string } | null {
		const path = this.view.session.active;
		if (!path) return null;
		return { path, text: this.view.activeText() };
	}

	editor(): Monaco.editor.IStandaloneCodeEditor | null {
		return this.view.editorInstance();
	}

	async openPath(path: string, line?: number): Promise<void> {
		await this.view.openFile(path, { force: false });
		if (line) this.view.revealLine(line);
	}

	setEditorText(text: string): void {
		this.view.replaceActiveText(text);
	}

	pythonReady(): boolean {
		return this.runtime.snapshot().phase === "ready";
	}

	async readyPython(): Promise<boolean> {
		if (this.pythonReady()) return true;
		await this.view.installRuntime();
		return this.pythonReady();
	}

	installRuntime(): Promise<void> {
		return this.view.installRuntime();
	}

	request<T>(op: string, payload: unknown = {}): Promise<T> {
		return this.runtime.request<T>(op, payload);
	}

	// ------------------------------------------------------------- vault io

	async readText(path: string): Promise<string | null> {
		const file = this.app.vault.getAbstractFileByPath(normalizePath(path));
		if (file instanceof TFile) {
			try {
				return await this.app.vault.read(file);
			} catch {
				return null;
			}
		}
		try {
			return await this.app.vault.adapter.read(normalizePath(path));
		} catch {
			return null;
		}
	}

	async writeText(path: string, text: string): Promise<void> {
		const clean = normalizeVaultPath(path);
		const existing = this.app.vault.getAbstractFileByPath(clean);
		if (existing instanceof TFile) await this.app.vault.modify(existing, text);
		else await this.app.vault.create(clean, text);
	}

	async readBinary(path: string): Promise<ArrayBuffer | null> {
		const clean = normalizePath(path);
		try {
			return await this.app.vault.adapter.readBinary(clean);
		} catch {
			return null;
		}
	}

	async writeBinary(path: string, bytes: ArrayBuffer): Promise<void> {
		const clean = normalizeVaultPath(path);
		const existing = this.app.vault.getAbstractFileByPath(clean);
		const data = new Uint8Array(bytes);
		if (existing instanceof TFile) await this.app.vault.adapter.writeBinary(clean, data.buffer);
		else await this.app.vault.adapter.writeBinary(clean, data.buffer);
	}

	vaultPaths(kind: "text" | "python" | "data"): string[] {
		const paths: string[] = [];
		for (const file of this.app.vault.getFiles()) {
			if (file.path.split("/").some((segment) => segment.startsWith("."))) continue;
			if (kind === "text" && isTextLikePath(file.path)) paths.push(file.path);
			else if (kind === "python" && /\.pyi?$/.test(file.path)) paths.push(file.path);
			else if (kind === "data") {
				const type = datasetKind(file.path);
				if (type !== "unknown") paths.push(file.path);
			}
		}
		return paths.sort((a, b) => a.localeCompare(b));
	}

	/** Copy a folder into /vault so pandas, pytest and imports can see it. */
	async syncRoot(root: string): Promise<number> {
		const epoch = this.runtime.epoch();
		if (epoch !== this.syncedEpoch) {
			this.syncedRoots.clear();
			this.syncedEpoch = epoch;
		}
		const cleanRoot = normalizeVaultPath(root);
		const prefix = cleanRoot ? `${cleanRoot}/` : "";
		const files = this.app.vault
			.getFiles()
			.filter((file) => !cleanRoot || file.path === cleanRoot || file.path.startsWith(prefix))
			.filter((file) => {
				const type = datasetKind(file.path);
				return isTextLikePath(file.path) || type !== "unknown";
			})
			.slice(0, 500);
		const signature = files.map((file) => `${file.path}:${file.stat.size}`).join("|");
		if (this.syncedRoots.get(cleanRoot) === signature) return 0;
		const payload: Array<{ path: string; bytes: ArrayBuffer }> = [];
		let total = 0;
		for (const file of files) {
			if (file.stat.size > MAX_SYNC_FILE_BYTES) continue;
			if (total + file.stat.size > MAX_SYNC_TOTAL_BYTES) break;
			const bytes = await this.readBinary(file.path);
			if (!bytes) continue;
			total += bytes.byteLength;
			payload.push({ path: file.path, bytes });
		}
		const written = await this.runtime.syncVault("", payload);
		this.syncedRoots.set(cleanRoot, signature);
		return written;
	}

	applyEdits(edits: TextEdit[]): void {
		const editor = this.editor();
		if (!editor || edits.length === 0) return;
		const ordered = [...edits].sort((a, b) =>
			a.startLine === b.startLine ? b.startColumn - a.startColumn : b.startLine - a.startLine,
		);
		editor.executeEdits(
			"codebat",
			ordered.map((edit) => ({
				range: new monaco.Range(edit.startLine, edit.startColumn, edit.endLine, edit.endColumn),
				text: edit.text,
				forceMoveMarkers: true,
			})),
		);
		editor.focus();
	}

	// ------------------------------------------------------------- running

	async run(target: "file" | "cell" | "selection" | "all"): Promise<void> {
		const active = this.active();
		const editor = this.editor();
		if (!active || !editor) {
			this.notify("Open a file first.");
			return;
		}
		if (this.busyWith) {
			this.notify("A run is already in progress.");
			return;
		}
		if (!this.pythonReady() && !(await this.readyPython())) return;

		let steps: RunStep[];
		try {
			if (target === "selection") {
				const selection = editor.getSelection();
				const text = selection ? editor.getModel()?.getValueInRange(selection) ?? "" : "";
				if (!text.trim()) {
					this.notify("Select the code to run first.");
					return;
				}
				const dedented = dedent(text);
				const startLine = selection?.startLineNumber ?? 1;
				const cell: Cell = {
					index: 0,
					markerLine: startLine,
					regionEndLine: selection?.endLineNumber ?? startLine,
					startLine,
					endLine: selection?.endLineNumber ?? startLine,
					source: dedented,
					label: "Selection",
				};
				steps = [{ cell, code: "\n".repeat(startLine - 1) + dedented, label: "Selection" }];
			} else {
				steps = planRun(active.text, target === "cell" ? { kind: "cell", line: editor.getPosition()?.lineNumber ?? 1 } : { kind: target });
			}
		} catch (error) {
			this.view.appendError(error instanceof Error ? error.message : String(error), null);
			return;
		}

		const root = dirnameOf(active.path);
		try {
			await this.syncRoot(root);
		} catch (error) {
			this.notify(`Could not copy the folder into Python: ${error instanceof Error ? error.message : String(error)}`);
		}

		const config = this.runConfig(active.path);
		const prelude = configPrelude(config, active.path);
		const environment: Cell = {
			index: -1,
			markerLine: 1,
			regionEndLine: 1,
			startLine: 1,
			endLine: 1,
			source: prelude,
			label: "Environment",
		};
		const stepsWithConfig: RunStep[] = prelude
			? [{ cell: environment, code: prelude, label: "Environment" }, ...steps]
			: steps;

		this.setBottom("output");
		this.busyWith = "run";
		this.state.busy = "run";
		this.clearInlineOutput();
		this.stepOutputs.clear();
		this.currentStep = 0;
		this.view.appendOutput("run", `▶ ${target === "file" ? basenameOf(active.path) : steps.map((step) => step.label).join(" + ")}`);

		await this.runtime.run(
			stepsWithConfig,
			{
				onStep: (label) => {
					const index = this.currentStep;
					this.currentStep++;
					if (stepsWithConfig.length > 1 && label) this.view.appendOutput("step", `— ${label}`);
					this.stepOutputs.set(index, { text: [], images: [] });
				},
				onStdout: (text) => {
					this.view.appendOutput("stdout", text);
					this.stepOutputs.get(this.currentStep - 1)?.text.push(text);
				},
				onStderr: (text) => {
					this.view.appendOutput("stderr", text);
					this.stepOutputs.get(this.currentStep - 1)?.text.push(text);
				},
				onResult: (repr) => {
					this.view.appendOutput("result", `→ ${repr}`);
					this.stepOutputs.get(this.currentStep - 1)?.text.push(`→ ${repr}`);
				},
				onImage: (data) => {
					this.view.appendFigure(data);
					this.stepOutputs.get(this.currentStep - 1)?.images.push(data);
				},
				onError: (message, traceback) => this.view.appendError(message, traceback),
				onDone: (result) => {
					this.busyWith = null;
					this.state.busy = null;
					if (result.ok) this.view.appendOutput("muted", `Done in ${formatMs(result.durationMs)}`);
					// The runtime posts output while Python runs and resolves after the
					// worker accepts the job, so the cells must be flushed from onDone.
					if (target !== "file" && target !== "selection") this.flushInlineOutput(stepsWithConfig);
					this.refresh();
				},
			},
			{},
		);

		void this.refreshVariables();
		this.refreshDiagnostics();
	}

	async runConsole(code: string, callbacks: RunCallbacks): Promise<void> {
		if (!this.pythonReady()) {
			callbacks.onError?.("Python is not running. Set up the runtime first.", null);
			callbacks.onDone?.({ ok: false, stopped: false, durationMs: 0 });
			return;
		}
		const cell: Cell = {
			index: 0,
			markerLine: 1,
			regionEndLine: 1,
			startLine: 1,
			endLine: 1,
			source: code,
			label: "Console",
		};
		await this.runtime.run([{ cell, code, label: "Console" }], callbacks);
	}

	private flushInlineOutput(steps: readonly RunStep[]): void {
		for (let index = 0; index < steps.length; index++) {
			const step = steps[index];
			if (step.label === "Environment") continue;
			const output = this.stepOutputs.get(index);
			if (!output || (output.text.length === 0 && output.images.length === 0)) continue;
			this.showInlineOutput(step.cell, output);
		}
	}

	private showInlineOutput(cell: Cell, output: StepOutput): void {
		const editor = this.editor();
		if (!editor) return;
		const node = createDiv({ cls: "codebat-inline-output" });
		for (const text of output.text) {
			const line = node.createDiv({ cls: "codebat-inline-line" });
			line.setText(text.replace(/\n$/, ""));
		}
		for (const image of output.images) {
			const img = node.createEl("img", { cls: "codebat-inline-image" });
			img.src = `data:image/png;base64,${image}`;
			img.alt = "Figure";
		}
		this.view.setCellOutput(cell.index, {
			text: output.text.join(""),
			images: output.images,
		});
		const lines = Math.min(14, Math.max(2, output.text.length + 1)) + output.images.length * 9;
		editor.changeViewZones((accessor) => {
			const zoneId = accessor.addZone({
				afterLineNumber: cell.regionEndLine,
				heightInLines: lines,
				domNode: node,
			});
			const existing = this.zones.get(cell.regionEndLine);
			if (existing) {
				try {
					accessor.removeZone(existing);
				} catch {
					// the old zone was already dropped by Monaco
				}
			}
			this.zones.set(cell.regionEndLine, zoneId);
		});
	}

	clearInlineOutput(): void {
		const editor = this.editor();
		if (!editor || this.zones.size === 0) {
			this.zones.clear();
			return;
		}
		editor.changeViewZones((accessor) => {
			for (const zoneId of this.zones.values()) {
				try {
					accessor.removeZone(zoneId);
				} catch {
					// already gone
				}
			}
			this.zones.clear();
		});
	}

	// ------------------------------------------------------------- debugging

	async debugCurrent(): Promise<void> {
		const active = this.active();
		const editor = this.editor();
		if (!active || !editor) {
			this.notify("Open a file first.");
			return;
		}
		if (!/\.py$/.test(active.path)) {
			this.notify("The debugger runs Python files.");
			return;
		}
		if (!(await this.readyPython())) return;
		if (this.busyWith) {
			this.notify("A run is already in progress.");
			return;
		}
		try {
			await this.syncRoot(dirnameOf(active.path));
		} catch {
			// the run itself will report a missing import
		}
		const breakpoints = this.ide.breakpoints[active.path] ?? [];
		this.busyWith = "debug";
		this.state.busy = "debug";
		this.update({ busy: "debug", debug: null });
		this.setBottom("debug");
		const cell: Cell = {
			index: 0,
			markerLine: 1,
			regionEndLine: 1,
			startLine: 1,
			endLine: 1,
			source: active.text,
			label: "Debug",
		};
		await this.runtime.run(
			[{ cell, code: active.text, label: "Debug" }],
			{
				onStdout: (text) => this.view.appendOutput("stdout", text),
				onStderr: (text) => this.view.appendOutput("stderr", text),
				onError: (message, traceback) => this.view.appendError(message, traceback),
				onPause: (event) => this.onDebugPause(event),
				onDebugResult: (result) => {
					if (result.error) this.view.appendError(result.error, result.error);
				},
				onDone: () => {
					this.busyWith = null;
					this.state.busy = null;
					const debug = this.state.debug;
					this.update({
						busy: null,
						debug: debug ? { ...debug, paused: false } : null,
					});
				},
			},
			{ debug: true, live: true, breakpoints },
		);
	}

	private onDebugPause(event: DebugEvent): void {
		this.busyWith = "debug";
		this.state.busy = null;
		this.update({
			busy: null,
			debug: { events: [event], truncated: false, index: 0, live: true, paused: true },
		});
		this.view.revealLine(event.line);
		this.view.refreshRuntimeStatus();
	}

	debugCommand(command: DebugCommand): void {
		const debug = this.state.debug;
		if (!debug?.live || !debug.paused) return;
		this.runtime.debugCommand(command);
		this.update({ debug: { ...debug, paused: false } });
		this.view.refreshRuntimeStatus();
	}

	toggleBreakpoint(path: string, line: number): void {
		const lines = new Set(this.ide.breakpoints[path] ?? []);
		if (lines.has(line)) lines.delete(line);
		else lines.add(line);
		const sorted = [...lines].sort((a, b) => a - b);
		if (sorted.length === 0) delete this.ide.breakpoints[path];
		else this.ide.breakpoints[path] = sorted;
		this.saveIde();
		this.view.refreshBreakpoints();
		if (this.bottom === "debug") this.renderBottom();
	}

	// ------------------------------------------------------------- format/type

	async formatPython(source: string): Promise<string | null> {
		if (!this.pythonReady()) {
			this.notify("Set up Python before formatting with Black.");
			return null;
		}
		try {
			const result = await this.request<{ formatted?: string; missing?: boolean; error?: string }>(
				"format.black",
				{ source, lineLength: this.settings.formatLineLength },
			);
			if (result.missing) {
				this.notify("Loading Black from the offline runtime.");
				await this.request("packages.load", { names: ["black"] });
				const retry = await this.request<{ formatted?: string; missing?: boolean; error?: string }>(
					"format.black",
					{ source, lineLength: this.settings.formatLineLength },
				);
				if (retry.formatted) return retry.formatted;
				if (retry.error) this.notify(`Black: ${retry.error}`);
				return null;
			}
			if (result.error) {
				this.notify(`Black: ${result.error}`);
				return null;
			}
			return result.formatted ?? null;
		} catch (error) {
			this.notify(`Black is not available: ${error instanceof Error ? error.message : String(error)}`);
			return null;
		}
	}

	async format(): Promise<void> {
		const editor = this.editor();
		const active = this.active();
		if (!editor || !active) return;
		const formatted = await this.formatPython(active.text);
		if (formatted === null) return;
		this.setEditorText(formatted);
		this.notify("Formatted with Black.");
	}

	async ruffCheck(): Promise<void> {
		const active = this.active();
		if (!active) return;
		if (!(await this.readyPython())) return;
		this.update({ busy: "ruff" });
		try {
			const diagnostics = await this.ruff.check(active.text, this.settings.formatLineLength);
			this.update({ diagnostics, busy: null });
			this.setTool("problems");
			const errors = diagnostics.filter((item) => item.severity === "error").length;
			const warnings = diagnostics.length - errors;
			this.notify(
				diagnostics.length === 0
					? "Ruff found no problems."
					: `Ruff: ${errors} errors, ${warnings} warnings.`,
			);
		} catch (error) {
			this.update({ busy: null });
			this.notify(`Ruff is not available: ${error instanceof Error ? error.message : String(error)}`);
		}
	}

	async typeCheck(): Promise<void> {
		const active = this.active();
		if (!active) return;
		if (!(await this.readyPython())) return;
		try {
			const result = await this.request<{ output?: string; missing?: boolean; status?: number }>(
				"types.mypy",
				{ source: active.text, path: "/tmp/codebat_typecheck.py" },
			);
			if (result.missing) {
				this.notify("Loading mypy from the offline runtime.");
				await this.request("packages.load", { names: ["mypy"] });
				const retry = await this.request<{ output?: string; missing?: boolean }>("types.mypy", {
					source: active.text,
					path: "/tmp/codebat_typecheck.py",
				});
				this.applyMypyOutput(retry.output ?? "");
				return;
			}
			this.applyMypyOutput(result.output ?? "");
		} catch (error) {
			this.notify(`mypy is not available: ${error instanceof Error ? error.message : String(error)}`);
		}
	}

	private applyMypyOutput(output: string): void {
		const diagnostics: Diagnostic[] = [];
		const pattern = /^(?<file>.+?):(?<line>\d+):(?:(?<column>\d+):)?\s*(?<severity>error|warning|note):\s*(?<message>.*)$/gm;
		let match: RegExpExecArray | null;
		while ((match = pattern.exec(output)) !== null) {
			const groups = match.groups;
			if (!groups) continue;
			if (groups.severity === "note") continue;
			const line = Number(groups.line);
			const column = Number(groups.column ?? 1) || 1;
			diagnostics.push({
				line,
				column,
				endLine: line,
				endColumn: column + 1,
				severity: groups.severity === "error" ? "error" : "warning",
				code: "mypy",
				message: groups.message,
			});
		}
		const summary = output.trim().split("\n").slice(-1)[0] || "mypy finished.";
		this.notify(summary);
		this.update({ diagnostics: diagnostics.length > 0 ? diagnostics : [] });
	}

	refreshDiagnostics(): void {
		const active = this.active();
		if (!active) {
			this.update({ diagnostics: [] });
			return;
		}
		if (!/\.pyi?$/.test(active.path)) {
			this.update({ diagnostics: [] });
			return;
		}
		this.update({ diagnostics: inspectPython(active.text, { maxLineLength: this.settings.formatLineLength }) });
	}

	// ------------------------------------------------------------- packages

	async refreshPackages(): Promise<void> {
		const cached = await this.runtime.assets.cachedInfo();
		if (!this.pythonReady()) {
			this.update({ cacheBytes: cached?.bytes ?? 0, packages: [] });
			return;
		}
		try {
			const list = await this.request<Array<{ name: string; version: string; sizeBytes: number | null }>>(
				"packages.list",
				{},
			);
			this.update({ packages: Array.isArray(list) ? list : [], packageError: null, cacheBytes: cached?.bytes ?? 0 });
		} catch (error) {
			this.update({
				packages: [],
				cacheBytes: cached?.bytes ?? 0,
				packageError: error instanceof Error ? error.message : String(error),
			});
		}
	}

	async loadPackage(name: string): Promise<void> {
		if (!(await this.readyPython())) return;
		this.update({ busy: `load:${name}` });
		try {
			await this.request("packages.load", { names: [name] });
			await this.refreshPackages();
		} catch (error) {
			this.notify(`Could not load ${name}: ${error instanceof Error ? error.message : String(error)}`);
		} finally {
			this.update({ busy: null });
		}
	}

	async installPackage(name: string): Promise<void> {
		if (!(await this.readyPython())) return;
		this.notify(`Installing ${name} with micropip. This needs a network connection.`);
		this.update({ busy: `install:${name}` });
		try {
			const result = await this.runtime.installPackages([name]);
			const error = (result as { error?: string } | null)?.error;
			if (error) {
				this.notify(`${name} could not be installed: ${error.split("\n").slice(-2).join(" ")}`);
			} else {
				this.notify(`${name} is installed for this session.`);
			}
			await this.refreshPackages();
		} catch (error) {
			this.notify(`${name} could not be installed: ${error instanceof Error ? error.message : String(error)}`);
		} finally {
			this.update({ busy: null });
		}
	}

	async removePackage(name: string): Promise<void> {
		if (!this.pythonReady()) return;
		try {
			await this.request("packages.uninstall", { name });
			this.notify(`${name} was removed from memory. The wheel stays in the runtime cache.`);
		} catch (error) {
			this.notify(`Could not remove ${name}: ${error instanceof Error ? error.message : String(error)}`);
		}
		await this.refreshPackages();
	}

	async installWheel(file: File): Promise<void> {
		if (!/\.whl$/i.test(file.name)) {
			this.notify("Choose a .whl file.");
			return;
		}
		if (!(await this.readyPython())) return;
		try {
			const bytes = await file.arrayBuffer();
			await this.runtime.installWheel(file.name, bytes);
			this.notify(`${file.name} is installed for this session.`);
			await this.refreshPackages();
		} catch (error) {
			this.notify(`Could not install ${file.name}: ${error instanceof Error ? error.message : String(error)}`);
		}
	}

	// ------------------------------------------------------------- data

	async previewDataset(path: string): Promise<void> {
		const clean = normalizeVaultPath(path);
		const kind = datasetKind(clean);
		this.update({ dataPath: clean, dataBusy: true, data: null });
		if ((kind === "csv" || kind === "tsv") && !this.pythonReady()) {
			const text = (await this.readText(clean)) ?? "";
			this.update({ data: csvSummary(clean, text, kind), dataBusy: false });
			return;
		}
		if (!(await this.readyPython())) {
			this.update({ dataBusy: false });
			return;
		}
		try {
			await this.syncRoot(dirnameOf(clean));
			const text = await this.request<string>("data.profile", {
				path: clean,
				kind: kind === "unknown" ? "csv" : kind,
				previewRows: 8,
			});
			this.update({
				data: parseDatasetSummary(typeof text === "string" ? text : JSON.stringify(text), clean, kind),
				dataBusy: false,
			});
		} catch (error) {
			this.notify(`Could not read ${basenameOf(clean)}: ${error instanceof Error ? error.message : String(error)}`);
			this.update({ dataBusy: false });
		}
	}

	// ------------------------------------------------------------- variables

	async refreshVariables(): Promise<void> {
		if (!this.pythonReady()) {
			this.update({ variables: [] });
			return;
		}
		try {
			const text = await this.request<string>("vars.snapshot", {});
			this.update({ variables: parseVariables(typeof text === "string" ? text : JSON.stringify(text)) });
		} catch {
			// a restart between the run and this call is not an error worth a notice
		}
	}

	// ------------------------------------------------------------- tests

	async runTests(target?: string): Promise<void> {
		const active = this.active();
		const chosen = (target ?? this.state.testTarget ?? "").trim() || active?.path || "";
		if (!chosen) {
			this.notify("Choose a test file or folder.");
			return;
		}
		if (!(await this.readyPython())) return;
		this.setBottom("tests");
		this.update({ busy: "tests", testTarget: chosen, tests: null });
		const all = chosen === "__all__";
		const [pathPart, ...nodeParts] = chosen.split("::");
		const clean = all ? "" : normalizeVaultPath(pathPart);
		const node = nodeParts.length > 0 ? `::${nodeParts.join("::")}` : "";
		const file = clean ? this.app.vault.getAbstractFileByPath(clean) : null;
		const root = file instanceof TFile ? dirnameOf(clean) : clean;
		const name = file instanceof TFile ? `${basenameOf(clean)}${node}` : "";
		try {
			await this.syncRoot(root);
			// pytest is in the offline runtime cache but is not a base package;
			// load its wheel before the kernel imports it.
			try {
				await this.request("packages.load", { names: ["pytest"] });
			} catch {
				// tests.run reports a missing pytest with its own message
			}
			const started = performance.now();
			const text = await this.request<string>("tests.run", { root, target: name });
			const result = typeof text === "string" ? text : JSON.stringify(text);
			const summary = parsePytestJson(result);
			if (summary.durationMs === 0) summary.durationMs = performance.now() - started;
			this.update({ tests: summary, busy: null });
			this.notify(summary.total === 0 ? "pytest finished without tests." : `${summary.passed} passed, ${summary.failed} failed, ${summary.errors} errors.`);
		} catch (error) {
			this.notify(`pytest failed: ${error instanceof Error ? error.message : String(error)}`);
			this.update({ busy: null });
		}
	}

	async refreshTestTree(): Promise<void> {
		if (this.state.testDiscoveryBusy) return;
		this.update({ testDiscoveryBusy: true });
		try {
			const files: Array<{ path: string; text: string }> = [];
			for (const path of this.vaultPaths("python")) {
				if (!/^(test_.*|.*_test)\.py$/.test(basenameOf(path))) continue;
				const text = await this.readText(path);
				if (text !== null) files.push({ path, text });
				if (files.length >= 300) break;
			}
			this.update({ testFiles: discoverTestFiles(files), testDiscoveryBusy: false });
		} catch (error) {
			this.update({ testDiscoveryBusy: false });
			this.notify(`Could not discover tests: ${error instanceof Error ? error.message : String(error)}`);
		}
	}

	openRename(name?: string): void {
		const editor = this.editor();
		const active = this.active();
		if (!editor || !active) {
			this.notify("Open a file first.");
			return;
		}
		if (!/\.pyi?$/.test(active.path)) {
			openRenameRefusal(this, { code: "not_python", data: {} });
			return;
		}
		let position = editor.getPosition();
		if (name) {
			const row = outlineRows(active.text).find((item) => item.label === name);
			if (row) {
				const line = active.text.split(/\r?\n/)[row.line - 1] ?? "";
				const index = line.indexOf(name);
				editor.setPosition({ lineNumber: row.line, column: index >= 0 ? index + 1 : 1 });
				position = editor.getPosition();
			}
		}
		if (!position) {
			this.notify("Put the cursor on a name, or pick one in the outline.");
			return;
		}
		openScopeRenameDialog(this, { line: position.lineNumber, column: position.column });
	}

	async applyRename(files: readonly RenameFile[], name: string, newName: string): Promise<void> {
		const activePath = this.active()?.path;
		for (const file of files) {
			await this.writeText(file.path, file.after);
			if (file.path === activePath) this.setEditorText(file.after);
		}
		this.lastRename = {
			name,
			newName,
			files: files.map((file) => ({ path: file.path, before: file.before, after: file.after })),
		};
		this.notify(appliedText(uiLanguage(), name, newName, files.length));
		this.onModelChanged();
	}

	async undoLastRename(): Promise<void> {
		const language = uiLanguage();
		const record = this.lastRename;
		if (!record) {
			this.notify(noUndoText(language));
			return;
		}
		this.lastRename = null;
		const activePath = this.active()?.path;
		for (const file of record.files) {
			await this.writeText(file.path, file.before);
			if (file.path === activePath) this.setEditorText(file.before);
		}
		this.notify(undoneText(language, record.name));
		this.onModelChanged();
	}

	hasRenameUndo(): boolean {
		return this.lastRename !== null;
	}

	openExtractVariable(): void {
		openExtractDialog(this, "variable");
	}

	openExtractFunction(): void {
		openExtractDialog(this, "function");
	}

	// ------------------------------------------------------------- git

	async refreshGit(): Promise<void> {
		const active = this.active();
		if (!active) {
			this.notify("Open a file first.");
			return;
		}
		this.update({ gitBusy: true });
		try {
			const reader = new GitReader({
				exists: async (path) => this.app.vault.adapter.exists(normalizePath(path)),
				readText: async (path) => {
					try {
						return await this.app.vault.adapter.read(normalizePath(path));
					} catch {
						return null;
					}
				},
				readBinary: async (path) => {
					try {
						return await this.app.vault.adapter.readBinary(normalizePath(path));
					} catch {
						return null;
					}
				},
			});
			if (!(await reader.isRepository())) {
				this.update({ git: "This vault is not a git repository.", gitBusy: false });
				return;
			}
			const branch = await reader.branch();
			const head = await reader.head();
			const status = await reader.status(active.path, active.text);
			const diff = await reader.diff(active.path, active.text);
			const log = await reader.log(5);
			const lines: string[] = [];
			lines.push(`Branch: ${branch ?? "detached HEAD"}`);
			lines.push(head ? `HEAD: ${head.sha.slice(0, 8)} ${head.message.split("\n")[0]}` : "HEAD: no commits");
			lines.push(`Status: ${status.state}`);
			lines.push("");
			if (diff.length === 0) {
				lines.push("No difference from the last commit.");
			} else {
				for (const hunk of diff) {
					lines.push(hunk.header);
					for (const line of hunk.lines) {
						lines.push(`${line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "}${line.text}`);
					}
				}
			}
			if (log.length > 0) {
				lines.push("");
				lines.push("Recent commits:");
				for (const commit of log) lines.push(`${commit.sha.slice(0, 8)} ${commit.date.slice(0, 10)} ${commit.message.split("\n")[0]}`);
			}
			lines.push("");
			lines.push("Local commit only: CodeBat never pushes.");
			this.update({ git: lines.join("\n"), gitBusy: false });
		} catch (error) {
			this.update({
				git: `Git is not readable here: ${error instanceof Error ? error.message : String(error)}`,
				gitBusy: false,
			});
		}
	}

	private async ensureAdapterDir(path: string): Promise<void> {
		const parts = dirnameOf(path).split("/").filter(Boolean);
		let current = "";
		for (const part of parts) {
			current = current ? `${current}/${part}` : part;
			if (!(await this.app.vault.adapter.exists(current))) {
				await this.app.vault.adapter.mkdir(current);
			}
		}
	}

	private gitWriter(): GitCommitter {
		return new GitCommitter({
			exists: (path) => this.app.vault.adapter.exists(normalizePath(path)),
			readText: async (path) => {
				try {
					return await this.app.vault.adapter.read(normalizePath(path));
				} catch {
					return null;
				}
			},
			readBinary: async (path) => {
				try {
					return await this.app.vault.adapter.readBinary(normalizePath(path));
				} catch {
					return null;
				}
			},
			writeText: async (path, text) => {
				const clean = normalizePath(path);
				await this.ensureAdapterDir(clean);
				await this.app.vault.adapter.write(clean, text);
			},
			writeBinary: async (path, bytes) => {
				const clean = normalizePath(path);
				await this.ensureAdapterDir(clean);
				const copy = new Uint8Array(bytes.byteLength);
				copy.set(bytes);
				await this.app.vault.adapter.writeBinary(clean, copy.buffer);
			},
		});
	}

	async gitPreview(): Promise<{ preview: GitCommitPreview; includeNewPaths: string[] }> {
		const active = this.active();
		const includeNewPaths = active ? [active.path] : [];
		return { preview: await this.gitWriter().preview({ includeNewPaths }), includeNewPaths };
	}

	async commitGit(options: Omit<GitCommitOptions, "includeNewPaths">): Promise<GitCommitResult> {
		const active = this.active();
		if (!active) throw new Error("Open a file before you commit.");
		this.update({ gitBusy: true });
		try {
			const result = await this.gitWriter().commit({ ...options, includeNewPaths: [active.path] });
			await this.refreshGit();
			return result;
		} finally {
			this.update({ gitBusy: false });
		}
	}

	// ------------------------------------------------------------- todo

	async scanTodos(): Promise<void> {
		const items = [];
		for (const path of this.vaultPaths("text").slice(0, 400)) {
			if (!/\.(py|pyi|js|mjs|cjs|ts|tsx|md)$/.test(path)) continue;
			const text = await this.readText(path);
			if (!text) continue;
			items.push(...findTodos(path, text));
			if (items.length >= 400) break;
		}
		this.update({ todos: items, todoScanned: true });
	}

	// ------------------------------------------------------------- config

	runConfig(path: string) {
		return normalizeRunConfig(this.ide.runConfigs[path] ?? EMPTY_RUN_CONFIG);
	}

	setRunConfig(path: string, config: ReturnType<IdeContext["runConfig"]>): void {
		this.ide.runConfigs[path] = normalizeRunConfig(config);
		this.saveIde();
		this.notify(`Saved the run configuration for ${basenameOf(path)}.`);
	}

	showRunConfig(): void {
		openRunConfigDialog(this);
	}

	openSearch(): void {
		openSearchDialog(this);
	}

	openCannot(): void {
		openCannotDialog(this);
	}

	openShortcuts(): void {
		openShortcutsDialog(this);
	}

	/** Load the kept packages and refresh the panels once Python is ready. */
	async onReady(): Promise<void> {
		const bundled = this.ide.savedPackages.filter((name) =>
			ML_PACKAGES.some((spec) => spec.name === name && spec.support === "bundled"),
		);
		if (bundled.length > 0) {
			try {
				await this.request("packages.load", { names: bundled });
			} catch {
				// a missing package is reported in the panel when it is opened
			}
		}
		await this.refreshPackages();
		void this.refreshVariables();
		this.refreshDiagnostics();
	}

	/** Called by the view for every model change. */
	onModelChanged(): void {
		this.refreshDiagnostics();
		if (this.tool === "outline" || this.tool === "bookmarks") this.renderTools();
	}

	/** Feature adapter for Monaco's language providers. */
	featureView() {
		return {
			vocabulary: (): string[] => {
				const names = new Set<string>();
				for (const spec of ML_PACKAGES) names.add(spec.importName);
				for (const item of this.state.packages) names.add(item.name);
				return [...names];
			},
			hoverDoc: async (name: string): Promise<string | null> => {
				if (!this.pythonReady()) return null;
				try {
					const result = await this.request<{ signature?: string; documentation?: string; error?: string }>(
						"introspect",
						{ name },
					);
					if (!result || result.error || !result.signature) return null;
					const doc = result.documentation ? `\n\n${result.documentation}` : "";
					return `\`\`\`python\n${result.signature}\n\`\`\`${doc}`;
				} catch {
					return null;
				}
			},
			formatPython: async (source: string): Promise<string | null> => this.formatPython(source),
		};
	}

	/** Scroll source line a pytest failure points at. */
	async openTestFailure(file: string, message: string): Promise<void> {
		const path = file.replace(/^\/vault\//, "");
		if (!path) return;
		await this.openPath(path, pytestLocation(message, path) ?? 1);
	}

	setBusy(value: string | null): void {
		this.busyWith = value;
	}
}

function dedent(text: string): string {
	const lines = text.split(/\r?\n/);
	const widths = lines
		.filter((line) => line.trim())
		.map((line) => line.length - line.trimStart().length);
	const common = widths.length > 0 ? Math.min(...widths) : 0;
	return lines.map((line) => line.slice(common)).join("\n");
}

function formatMs(ms: number): string {
	if (ms < 1000) return `${Math.round(ms)} ms`;
	return `${(ms / 1000).toFixed(2)} s`;
}

