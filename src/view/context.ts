import type { App } from "obsidian";
import type * as Monaco from "monaco-editor/esm/vs/editor/editor.api";
import type { CodeBatSettings } from "../constants";
import type { IdeState } from "../ide/state";
import type { Diagnostic } from "../ide/inspections";
import type { VariableNode } from "../ide/variables";
import type { RunConfig } from "../ide/runConfigs";
import type { TextEdit } from "../ide/refactor";
import type { RenameFile } from "../ide/rename";
import type { DebugCommand, DebugEvent } from "../ide/debugger";
import type { GitCommitOptions, GitCommitPreview, GitCommitResult } from "../ide/gitWrite";
import type { TestRunSummary } from "../ide/testing";
import type { DiscoveredFile } from "../ide/testDiscovery";
import type { DatasetSummary } from "../ide/datasets";
import type { InstalledPackage } from "../ide/packages";
import type { TodoItem } from "../ide/todo";
import type { PythonRuntime, RunCallbacks } from "../runtime/PythonRuntime";

export type ToolTab =
	| "files"
	| "packages"
	| "data"
	| "outline"
	| "problems"
	| "tests"
	| "git"
	| "todo"
	| "bookmarks";

export type BottomTab = "output" | "variables" | "debug" | "console" | "tests";

export interface DebugViewState {
	events: DebugEvent[];
	truncated: boolean;
	error?: string;
	index: number;
	live?: boolean;
	paused?: boolean;
}

export interface IdeUiState {
	diagnostics: Diagnostic[];
	variables: VariableNode[];
	packages: InstalledPackage[];
	packageError: string | null;
	cacheBytes: number;
	debug: DebugViewState | null;
	git: string | null;
	gitBusy: boolean;
	tests: TestRunSummary | null;
	testTarget: string;
	testFiles: DiscoveredFile[];
	testDiscoveryBusy: boolean;
	data: DatasetSummary | null;
	dataPath: string | null;
	dataBusy: boolean;
	todos: TodoItem[];
	todoScanned: boolean;
	busy: string | null;
}

export const EMPTY_UI_STATE: IdeUiState = {
	diagnostics: [],
	variables: [],
	packages: [],
	packageError: null,
	cacheBytes: 0,
	debug: null,
	git: null,
	gitBusy: false,
	tests: null,
	testTarget: "",
	testFiles: [],
	testDiscoveryBusy: false,
	data: null,
	dataPath: null,
	dataBusy: false,
	todos: [],
	todoScanned: false,
	busy: null,
};

/**
 * What the panels need from the view. Keeping it in one interface lets the
 * panels be plain render functions with no access to the editor internals.
 */
export interface IdeContext {
	app: App;
	runtime: PythonRuntime;
	settings: CodeBatSettings;
	ide: IdeState;
	state: IdeUiState;
	saveIde(): void;
	saveSettings(): Promise<void>;
	update(patch: Partial<IdeUiState>): void;
	notify(text: string): void;
	active(): { path: string; text: string } | null;
	editor(): Monaco.editor.IStandaloneCodeEditor | null;
	openPath(path: string, line?: number): Promise<void>;
	setEditorText(text: string): void;
	setTool(tab: ToolTab): void;
	setBottom(tab: BottomTab): void;
	toolTab(): ToolTab;
	bottomTab(): BottomTab;
	refresh(): void;
	pythonReady(): boolean;
	readyPython(): Promise<boolean>;
	installRuntime(): Promise<void>;
	request<T>(op: string, payload?: unknown): Promise<T>;
	syncRoot(root: string): Promise<number>;
	readText(path: string): Promise<string | null>;
	writeText(path: string, text: string): Promise<void>;
	readBinary(path: string): Promise<ArrayBuffer | null>;
	writeBinary(path: string, bytes: ArrayBuffer): Promise<void>;
	vaultPaths(kind: "text" | "python" | "data"): string[];
	applyEdits(edits: TextEdit[]): void;
	run(target: "file" | "cell" | "selection" | "all"): Promise<void>;
	runTests(target?: string): Promise<void>;
	refreshTestTree(): Promise<void>;
	openRename(name?: string): void;
	applyRename(files: readonly RenameFile[], name: string, newName: string): Promise<void>;
	undoLastRename(): Promise<void>;
	hasRenameUndo(): boolean;
	openExtractVariable(): void;
	openExtractFunction(): void;
	debugCurrent(): Promise<void>;
	debugCommand(command: DebugCommand): void;
	format(): Promise<void>;
	typeCheck(): Promise<void>;
	ruffCheck(): Promise<void>;
	runConsole(code: string, callbacks: RunCallbacks): Promise<void>;
	openSearch(): void;
	runConfig(path: string): RunConfig;
	setRunConfig(path: string, config: RunConfig): void;
	refreshPackages(): Promise<void>;
	loadPackage(name: string): Promise<void>;
	installPackage(name: string): Promise<void>;
	removePackage(name: string): Promise<void>;
	installWheel(file: File): Promise<void>;
	previewDataset(path: string): Promise<void>;
	refreshGit(): Promise<void>;
	gitPreview(): Promise<{ preview: GitCommitPreview; includeNewPaths: string[] }>;
	commitGit(options: Omit<GitCommitOptions, "includeNewPaths">): Promise<GitCommitResult>;
	refreshVariables(): Promise<void>;
	scanTodos(): Promise<void>;
	showRunConfig(): void;
}
