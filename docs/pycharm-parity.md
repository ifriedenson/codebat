# CodeBat and PyCharm: feature parity for machine learning

This page lists the PyCharm features a user looks for when they open CodeBat, whether 0.6.0 has them, and the plan. "Cannot" rows also appear in CodeBat's UI, in the **What CodeBat cannot do** dialog and beside the greyed-out package entries, so nobody waits for a feature that will never arrive.

Legend: **Yes** = works today. **Partial** = works with a limit that the UI states. **Cannot** = impossible under CodeBat's rules (offline, no server, browser-only, no AI, no telemetry). Plan: **now** = in 0.6.0, **later** = possible but not built, **never** = conflicts with the rules. Every row with plan **now** is built in 0.6.0; **Partial** is a stated limit, not an open item.

Counts for 0.6.0: **29 Yes**, **12 Partial** and **15 Cannot** in 56 rows. Version 0.5.0 had 28 Yes, 13 Partial and 15 Cannot in 56 rows.

| PyCharm feature | CodeBat 0.6.0 | Plan | Reason |
| --- | --- | --- | --- |
| Monaco-class editor, Python highlighting | Yes | now | Monaco 0.52 is bundled in `main.js`. |
| Split editor | Yes | now | A second Monaco pane on the same file, side by side. |
| Tabs for open files | Partial | later | Files are kept in memory; the pane shows one file per editor side, with a file tree instead of a tab strip. |
| Breadcrumbs and symbol outline | Yes | now | Monaco breadcrumbs plus the Outline panel. The panel lists classes, functions, methods, module variables and class attributes in order, with nesting; it updates as the file changes. |
| Project tree with file operations | Yes | now | Vault tree with new file, new folder, rename, delete and a filter. |
| Run configurations (args, working directory, environment) | Yes | now | Saved per file in the plugin data; applied through a literal-only Python prelude. |
| Run file / selection / cell | Yes | now | Toolbar, menu and keyboard shortcuts. |
| Notebook cells with Shift+Enter | Yes | now | A plain `.py` file split by `# %%`. The cell bar runs the current cell or all cells, and each cell has a run glyph. Output appears under its cell. Variables persist between runs in one interpreter; the file stays plain Python. |
| Open and save `.ipynb` | Yes | now | nbformat 4.5, code, markdown and raw cells, text and PNG outputs. |
| Debugger with breakpoints and stepping | Yes | now | Gutter breakpoints, step over/into/out, continue and stop. The worker pauses with `SharedArrayBuffer` and `Atomics.wait`; the call stack and locals are live. |
| Conditional and log breakpoints | Partial | later | Live pause exists. A condition or log expression needs a new UI and a tracer rule for each breakpoint. |
| Live variable view and dataframe table | Yes | now | Every global with type, value and expansion; dataframes open as a table. |
| DataFrame/array viewer like PyCharm's | Partial | later | Dataframe table and first 200 rows. No cell editing, no charts inside the table. |
| Code completion | Yes | now | Standard library, installed packages and names from the open file. Not type-inferred class members. |
| Go to definition | Partial | now | Functions, classes and variables in the open file; standard library names show their docs instead. |
| Vault-wide rename with preview | Yes | now | F2 or Shift+F6, or the Outline button. Python's own `ast` resolves the name, the panel lists every file and line it would change, and nothing is written until Apply. |
| Scope-aware rename | Yes | now | The name at the caret is resolved as a local, parameter, module name, definition or import. Only bound uses change: a shadowed local, an attribute, a keyword argument and a string stay as they are. Module-level renames follow `from x import name`, `import x.y as name` and `import x` + `x.name` into other vault files. `getattr`, `globals`, `exec`, `**` key unpacking, `from x import *` and builtins are refused with the reason. Whole rename undone in one step from the menu or the command palette. |
| Signature help and hover docs | Yes | now | Local signatures offline; hover asks Python's `inspect` when the runtime is ready. |
| Parameter hints for library calls | Partial | now | Python `inspect.signature` when the runtime is ready. |
| Inspections: undefined, unused, shadowing | Yes | now | Offline linter with quick fixes. |
| Full PyCharm inspection set | Partial | later | 800+ inspections are a project of their own. |
| PEP 8 style checks | Partial | now | Line length, trailing whitespace, tabs, `== None`, bare `except`, comma spacing, blank lines. |
| Black formatting | Yes | now | Black 24.4.2 is in the offline runtime. Its pure-Python wheel and dependencies are unpacked into a private site folder on first use, with no network. |
| mypy type checking | Yes | now | mypy 1.9.0 and its two pure dependencies are in the offline runtime. It loads from the cache on first use; errors appear in the Problems panel. |
| Ruff checks | Yes | now | Ruff 0.17.7 runs as WebAssembly from cached glue and wasm. It uses E4, E7, E9 and F rules and reports in the Problems panel. |
| Test runner tree | Yes | now | Finds `test_*.py` and `*_test.py` without starting Python. Shows files, classes and tests in a tree. Run one test, one file or all through pytest 8.1.1 in the offline runtime. Each row shows pass, fail, error or skip, the time taken, and the traceback; click a failure to jump to its line. |
| Test coverage report | Partial | later | `coverage.py` can run from the Python console; there is no coverage view. |
| Extract variable / extract function | Yes | now | Select an expression or lines, name it, inspect the diff, then confirm. Free names become function parameters. |
| Rename symbol | Yes | now | See scope-aware rename. F2 and Shift+F6 open the panel; the pane menu has the undo. |
| Search and replace across the vault | Yes | now | Search the whole vault or one folder, with text or regex, case and whole-word options. Results group by file with the line and its text; click to open. Replace one match or all matches after a confirmation that states the file and match counts. |
| Git status and diff | Yes | now | Read from the vault's `.git` with the browser's own decompression; no Git binary. |
| Git stage and commit | Yes | now | One local commit for the open file and tracked changes. A preview, author fields and a confirmation checkbox come first. CodeBat updates the branch ref and index, never pushes, and never changes Git config. |
| Python console | Yes | now | Argues with the same interpreter, keeps variables. It is not a shell. |
| Terminal and shell commands | Cannot | never | No subprocess in the browser. `ls`, `pip`, `git` and `python script.py` cannot run. |
| Pip install in a terminal | Partial | now | The Packages panel installs pure-Python wheels with micropip while online; there is no pip command line. |
| Package list with versions and disk use | Yes | now | Read from `importlib.metadata` and each wheel's RECORD. Remove a package from memory; the wheel stays in the runtime cache, and the panel says so. |
| Save the package list with the vault | Yes | now | Stored in the plugin data, restored when the pane opens. |
| Remote interpreter, SSH, Docker, WSL | Cannot | never | CodeBat is offline and has no server. |
| Database tools and SQL console | Cannot | never | No socket access; SQLite through Python's `sqlite3` is possible in code, but there is no database UI. |
| Django/Flask run configurations, web preview | Cannot | never | Needs a listening server. |
| Jupyter server and kernels | Cannot | never | No sockets; cells are emulated in one in-browser interpreter. |
| Extension marketplace and plugins | Cannot | never | A plugin cannot load PyCharm plugins or arbitrary code into the app. |
| AI assistant, code generation, chat | Cannot | never | CodeBat has no AI and sends no telemetry. |
| GPU and CUDA | Cannot | never | WebAssembly has no GPU access. |
| PyTorch, TensorFlow, XGBoost, LightGBM | Cannot | never | These need native kernels or CUDA; no wasm32 wheels exist. |
| Parquet and pyarrow | Cannot | never | pyarrow has no WebAssembly build. CSV and Excel work. |
| Native packages and wheels that compile C | Cannot | never | Pyodide needs wasm32 wheels; pip cannot compile inside the browser. |
| `subprocess`, sockets, threads | Cannot | never | The browser sandbox has no processes, no sockets and only cooperative concurrency. |
| Profiler with a flame graph | Partial | later | `cProfile` runs from the console; no graph. |
| TODO panel | Yes | now | TODO, FIXME, HACK, XXX and NOTE in Python and JavaScript comments across the vault. |
| Bookmarks | Yes | now | Stored with the vault; add, remove, jump. |
| Keyboard shortcuts like PyCharm's | Partial | now | The ones that do not clash with the app: Ctrl+Enter, Shift+Enter, Ctrl+Shift+Enter, Ctrl+S, Ctrl+Alt+L (format), Ctrl+Alt+D (debug), Ctrl+Shift+F (search). Listed in the Shortcuts dialog. |
| File templates and live templates | Cannot | later | Not in 0.4.0; snippets would need Monaco snippet support and a template UI. |
| Local history | Cannot | later | Obsidian keeps its own file history; CodeBat does not duplicate it. |
| SSH terminal, port forwarding, deployment | Cannot | never | No network stack beyond the app. |
| Settings sync and IDE-wide settings | Partial | now | Editor size, tab size, wrap, format length and runtime location in CodeBat settings. |

## Packages that work, and how

Bundled in the offline runtime (one consented download): numpy 1.26.4, pandas 2.2.0, matplotlib 3.5.2, scipy 1.12.0, scikit-learn 1.4.2, statsmodels 0.14.2, sympy 1.12, Pillow 10.2.0, pytest 8.1.1, Black 24.4.2, mypy 1.9.0, seaborn 0.13.2, openpyxl 3.1.5 and et_xmlfile 2.0.0, with their dependencies. They load from the same cache when a script imports them. Black, seaborn and openpyxl are extra cached wheels, not part of the Pyodide lock; mypy is in the lock and gets its two pure-Python dependencies from the extra wheels. All need no network: the wheels are unpacked from the cache into a private site folder. Ruff 0.17.7 is also cached as WebAssembly glue and wasm and runs on the UI thread. The one-time runtime is about 221 MiB (231,724,785 bytes).

Other pure-Python extras can still be installed with micropip while online. They last until Python restarts.

Cannot work: PyTorch, TensorFlow, XGBoost, LightGBM, CatBoost, pyarrow/fastparquet and any package that needs a compiler, a GPU or native code. The Packages panel shows each with the reason and no install button.

## Reading and writing data

CSV, TSV, Excel (with openpyxl), PNG/JPEG/GIF/BMP/WebP/TIFF (with Pillow) are read from the vault into a preview with shape, columns, dtypes, null counts and the first rows. Parquet cannot be read. Python reads the vault through a copy under `/vault`; a figure can be written back to the vault as a PNG from the output pane. A file written by `open()` inside Python stays in the sandbox until exported; CodeBat does not silently overwrite vault files.

## What the debugger really does

The Python worker runs the file with `sys.settrace`. At a breakpoint or step rule it calls into JavaScript, posts the current line, stack and locals, then blocks on `Atomics.wait` with a shared control buffer. The pane writes the chosen command into that buffer and notifies the worker. The program is still executing while it is paused, so variables are live and side effects wait for Continue or a step. Stop raises a private exception, ends the run and clears the pause.
