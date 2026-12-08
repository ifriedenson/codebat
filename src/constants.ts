export const VIEW_TYPE = "codebat-view";

/** Pinned Pyodide build. The runtime files must match this version exactly. */
export const PYODIDE_VERSION = "0.26.4";
export const PYODIDE_CDN_BASE = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;

/** Loaded on first run so numpy/pandas/matplotlib imports work. */
export const DEFAULT_PACKAGES = ["numpy", "pandas", "matplotlib"] as const;

/** IndexedDB cache of the runtime files, keyed by source + version. */
export const RUNTIME_CACHE_DB = "codebat-runtime";
export const RUNTIME_CACHE_STORE = "files";

/**
 * Pyodide asks for its files by URL. Inside the worker every one of those
 * requests is answered from memory/IndexedDB under this prefix, so nothing is
 * fetched at execution time and the plugin works offline.
 */
export const VIRTUAL_RUNTIME_BASE = `https://codebat.invalid/pyodide/v${PYODIDE_VERSION}/`;

/** Sub-folder of the plugin directory that may contain a shipped runtime. */
export const PLUGIN_RUNTIME_FOLDER = "runtime";

export const MAX_OUTPUT_CHARS = 400_000;

export type RuntimeSource = "plugin" | "cdn" | "local";

export interface CodeBatSettings {
	runtimeSource: RuntimeSource;
	cdnBaseUrl: string;
	localRuntimePath: string;
	editorFontSize: number;
	wordWrap: boolean;
	tabSize: number;
}

export const DEFAULT_SETTINGS: CodeBatSettings = {
	runtimeSource: "cdn",
	cdnBaseUrl: PYODIDE_CDN_BASE,
	localRuntimePath: "",
	editorFontSize: 13,
	wordWrap: false,
	tabSize: 4,
};
