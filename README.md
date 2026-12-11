# CodeBat

A Python and machine-learning workbench inside [Obsidian](https://obsidian.md): **Monaco** in a pane beside your notes, the vault as the project, and Python executed locally by [Pyodide](https://pyodide.org) in WebAssembly.

No server, no account, no telemetry, no AI. After one consented runtime download, Python and the ML stack run offline.

**Status: 0.3.1.** Desktop and mobile are allowed; the runtime is heavy on a phone. The exact checks for this version are in [CHANGELOG.md](CHANGELOG.md); the PyCharm comparison is in [docs/pycharm-parity.md](docs/pycharm-parity.md).

## What it does

- **Editor:** Monaco 0.52 bundled in `main.js`, Python highlighting, breadcrumbs, a symbol outline, a split pane, and a vault tree with new file, new folder, rename and delete.
- **Python:** Pyodide 0.26.4 / Python 3.12.1. Run the file, the selection or a `# %%` cell; arguments, working directory and environment are saved per file. Output shows stdout, stderr, the last value, tracebacks with a line jump, and matplotlib figures.
- **ML stack:** numpy, pandas, matplotlib, scipy, scikit-learn, statsmodels, sympy, Pillow, pytest, Black and mypy load from the offline runtime cache. Seaborn and openpyxl install with micropip while online.
- **Packages:** installed versions and sizes, runtime cache size, one-click load or install, local `.whl` install, a kept list saved with the vault, and a clear list of packages that cannot run in WebAssembly.
- **Data:** CSV, TSV, Excel and images with shape, columns, dtypes, null counts and the first rows. Parquet cannot work.
- **Notebooks:** `# %%` cells with output under each cell, and `.ipynb` open/save in nbformat 4.5.
- **Debugger:** gutter breakpoints, Continue, Step over/into/out, call stack and variables. It records the run and steps through the recording; the panel says so.
- **Variables:** live globals, expandable containers, dataframe table.
- **Intelligence:** completion, definition, usages, rename, signature help, hover docs, outline.
- **Inspections:** undefined and unused names, shadowing, PEP 8 checks, Problems panel and quick fixes.
- **Formatting and types:** Black and mypy in WebAssembly, bundled in the offline runtime and loaded from the cache on first use.
- **Tests:** pytest on a file or folder, with clickable failures.
- **Refactor and search:** extract variable/function, rename, vault-wide search.
- **Git:** status, diff and log, read-only from the vault repository.
- **Console:** a Python console in the same interpreter. It is not a shell.
- **Workbench:** TODO panel, bookmarks, shortcuts.

## Install

```bash
npm ci
npm run build
```

Copy `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/codebat/`, enable **CodeBat**, then run **CodeBat: Set up the Python runtime** once. Requires Obsidian 1.5.0 or newer.

The runtime is about **211 MiB** (220,900,964 bytes) because it includes the ML stack, Black and mypy. It can come from the pinned jsDelivr build, a `runtime/` folder in the plugin, or a local folder; the last two download nothing.

## What cannot work, and why

- PyTorch, TensorFlow, XGBoost, LightGBM, CatBoost and pyarrow need native kernels, a GPU or a compiler; there is no wasm32 build. Parquet therefore cannot be read.
- A shell, `pip`, `git`, `subprocess`, sockets and threads do not exist in the browser sandbox. CodeBat has a Python console, not a terminal.
- The debugger cannot pause a running WebAssembly thread; it records the run and replays it.
- Git is read-only: writing refs and the index from a plugin can corrupt a repository.
- Remote interpreters, databases, Jupyter servers, the extension marketplace and AI features are outside the offline, local design.

The same list is in the app: **What CodeBat cannot do**, and beside each greyed-out package.

## Verify

```bash
npm run verify   # typecheck, unit tests, production build
```

## Privacy

CodeBat has no telemetry and no account. The only network requests are the consented runtime download and the online packages you explicitly install with micropip. Python runs in a worker that can be terminated at any time. Files are read and written inside the vault.

## Licence

MIT. See [LICENSE](LICENSE).
