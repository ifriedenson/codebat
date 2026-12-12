/**
 * The PyCharm parity list that the UI shows. docs/pycharm-parity.md holds the
 * same rows with the long reasons; this is the short form for the "What CodeBat
 * cannot do" dialog, so a limitation is never hidden.
 */

export type ParityState = "yes" | "partial" | "cannot";

export interface ParityRow {
	feature: string;
	state: ParityState;
	detail: string;
}

export const PARITY_ROWS: ParityRow[] = [
	{ feature: "Editor, tabs and split view", state: "partial", detail: "Monaco, two panes side by side, breadcrumbs and symbol outline. No tab strip inside the pane." },
	{ feature: "Run configurations", state: "yes", detail: "Run file, selection or cell; arguments, working directory and environment saved per file." },
	{ feature: "Notebook cells", state: "yes", detail: "# %% cells in a plain .py file, run-this-cell and run-all buttons, a run glyph per cell, output under each cell, .ipynb open and save." },
	{ feature: "Debugger", state: "yes", detail: "Pauses the running Python worker: breakpoints, step over/into/out, continue, live variables and call stack. Stop ends the run." },
	{ feature: "Variables and dataframe view", state: "yes", detail: "Live variables, expandable lists and dicts, dataframe table." },
	{ feature: "Code completion and navigation", state: "yes", detail: "Standard library and installed names, local definitions, usages, scoped rename, signature help, hover, outline." },
	{ feature: "Inspections and quick fixes", state: "partial", detail: "Offline PEP 8, unused and undefined names, shadowing. Not PyCharm's full inspection set." },
	{ feature: "Black, mypy and Ruff", state: "yes", detail: "All three run offline from the runtime bundle. Ruff checks use WebAssembly and report in the Problems panel." },
	{ feature: "Test runner", state: "yes", detail: "Tree of test files, classes and tests; run one, a file or all; pass, fail, error, time and traceback; click to jump." },
	{ feature: "Refactor and search", state: "yes", detail: "Rename resolved by Python's ast, extract variable/function with a diff, and search/replace one or all in the vault or one folder, each with confirmation." },
	{ feature: "Scope-aware rename", state: "yes", detail: "F2 asks Python's ast what the name is: local, parameter, module name, definition or import. Only the bound uses change, imports in other files change with it, and a dynamic use (getattr, globals, exec, import *) is refused with the reason." },
	{ feature: "Git", state: "partial", detail: "Status, diff, log and one local commit with a confirm step. CodeBat never pushes or changes the author config." },
	{ feature: "Terminal", state: "partial", detail: "A Python console, not a shell. It runs Python one-liners in the same interpreter. No shell commands and no pip." },
	{ feature: "Packages", state: "partial", detail: "Bundled ML stack, seaborn and openpyxl load offline. Other extras install from PyPI with micropip while online. There is no uninstall from disk." },
	{ feature: "Data files", state: "partial", detail: "CSV, Excel and images. Parquet and pyarrow cannot run in WebAssembly." },
	{ feature: "Version control UI", state: "partial", detail: "Git panel with status, diff, log and a confirmed local commit. No push, pull, branch or merge." },
	{ feature: "Remote interpreters, servers and databases", state: "cannot", detail: "CodeBat is offline by design: no server, no remote host, no database connection." },
	{ feature: "GPU and CUDA", state: "cannot", detail: "WebAssembly has no GPU access. PyTorch, TensorFlow and XGBoost cannot run." },
	{ feature: "Native extensions and subprocesses", state: "cannot", detail: "No compiled wheels, no subprocess, no sockets and no threads beyond the browser's own." },
	{ feature: "Plugins and extension marketplace", state: "cannot", detail: "A single Obsidian plugin; it cannot load PyCharm plugins or CodeBat extensions." },
	{ feature: "AI features", state: "cannot", detail: "There is no AI and no telemetry. Nothing leaves the vault." },
	{ feature: "Profiler", state: "partial", detail: "cProfile can be run from the Python console and its output printed. There is no flame graph." },
	{ feature: "Coverage", state: "partial", detail: "coverage.py runs from the console; the pytest panel does not draw a coverage report." },
];

export function cannotRows(): ParityRow[] {
	return PARITY_ROWS.filter((row) => row.state === "cannot");
}
