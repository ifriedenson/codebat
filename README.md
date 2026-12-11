# CodeBat

A Python and machine-learning workbench inside [Obsidian](https://obsidian.md): **Monaco** in a pane beside your notes, the vault as the project, and Python executed locally by [Pyodide](https://pyodide.org) in WebAssembly.

No server, no account, no telemetry, no AI. After one consented runtime download, Python and the ML stack run offline.

**Status: 0.5.0.** Desktop and mobile are allowed; the runtime is heavy on a phone. The exact checks for this version are in [CHANGELOG.md](CHANGELOG.md); the PyCharm comparison is in [docs/pycharm-parity.md](docs/pycharm-parity.md).

## What it does

- **Editor:** Monaco 0.52 bundled in `main.js`, Python highlighting, breadcrumbs, a symbol outline, a split pane, and a vault tree with new file, new folder, rename and delete.
- **Python:** Pyodide 0.26.4 / Python 3.12.1. Run the file, the selection or a `# %%` cell; arguments, working directory and environment are saved per file. Output shows stdout, stderr, the last value, tracebacks with a line jump, and matplotlib figures.
- **ML stack:** numpy, pandas, matplotlib, scipy, scikit-learn, statsmodels, sympy, Pillow, pytest, Black, mypy, seaborn and openpyxl load from the offline runtime cache.
- **Packages:** installed versions and sizes, runtime cache size, one-click load or install, local `.whl` install, a kept list saved with the vault, and a clear list of packages that cannot run in WebAssembly.
- **Data:** CSV, TSV, Excel and images with shape, columns, dtypes, null counts and the first rows. Parquet cannot work.
- **Notebooks:** `# %%` cells in a plain `.py` file, with run-this-cell and run-all buttons, a run glyph on each cell and output under each cell. `.ipynb` open/save in nbformat 4.5.
- **Debugger:** gutter breakpoints, Continue, Step over/into/out, Stop, live call stack and live variables. The Python worker pauses while the pane shows the current line.
- **Variables:** live globals, expandable containers, dataframe table.
- **Intelligence:** completion, definition, usages, rename, signature help, hover docs, outline.
- **Inspections:** undefined and unused names, shadowing, PEP 8 checks, Problems panel and quick fixes.
- **Formatting and types:** Black and mypy in WebAssembly, plus Ruff 0.17.7 checks. All three work offline from the runtime cache; Ruff results open in the Problems panel.
- **Tests:** a tree of test files, classes and tests. Run one test, one file or all; pass, fail, error, time and traceback; click a failure to jump to its line.
- **Refactor and search:** vault-wide rename with a diff preview, extract variable/function with a diff, and search and replace one or all matches in the vault or one folder. Every change shows a confirmation.
- **Git:** status, diff and log, plus one local commit for the open file and tracked changes. A preview and a confirmation checkbox come first. CodeBat never pushes.
- **Console:** a Python console in the same interpreter. It is not a shell.
- **Workbench:** TODO panel, bookmarks, shortcuts.

## Install

```bash
npm ci
npm run build
```

Copy `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/codebat/`, enable **CodeBat**, then run **CodeBat: Set up the Python runtime** once. Requires Obsidian 1.13.0 or newer.

The runtime is about **221 MiB** (231,724,785 bytes) because it includes the ML stack, Black, mypy, seaborn, openpyxl and Ruff. It can come from the pinned jsDelivr build, a `runtime/` folder in the plugin, or a local folder; the last two download nothing.

## What Pyodide is

[Pyodide](https://pyodide.org) is CPython compiled to WebAssembly. The Python runtime is a `.wasm` file that the pane loads and runs inside its own worker, next to your notes. There is no Python server, no local install and no connection needed after the one-time setup.

Base64 appears only as that runtime's transport: it carries the WebAssembly file and the offline Python packages from the cache into the worker. It is not encryption, not telemetry and not a way to hide code. Nothing else in the plugin uses it.

## What cannot work, and why

- PyTorch, TensorFlow, XGBoost, LightGBM, CatBoost and pyarrow need native kernels, a GPU or a compiler; there is no wasm32 build. Parquet therefore cannot be read.
- A shell, `pip`, `subprocess`, sockets and threads do not exist in the browser sandbox. CodeBat has a Python console, not a terminal. Git commit is built in; there is no Git command line and no push.
- Remote interpreters, databases, Jupyter servers, the extension marketplace and AI features are outside the offline, local design.

The same list is in the app: **What CodeBat cannot do**, and beside each greyed-out package.

## Verify

```bash
npm run verify   # typecheck, unit tests, production build
```

## Privacy

CodeBat has no telemetry and no account. The only network requests are the consented runtime download and the online packages you explicitly install with micropip. Git commits stay on this machine. Python runs in a worker that can be terminated at any time. Files are read and written inside the vault.

## Licence

MIT. See [LICENSE](LICENSE).
