# Changelog

All notable changes to CodeBat. The version in `manifest.json` is the version of the plugin; tags match it exactly.

## 0.3.1 — 2026-12-11

Black and mypy now work offline; the last open parity rows are closed.

### Added

- Black 24.4.2 in the offline runtime, with click 8.1.7, pathspec 0.12.1, platformdirs 4.2.2 and mypy_extensions 1.0.0.
- mypy 1.9.0 in the offline runtime, with typing_extensions 4.12.2 and mypy_extensions 1.0.0.
- `src/runtime/offlineWheels.ts` pins every extra wheel URL, byte size and SHA-256. The runtime cache stores those files and `prepare` counts them in the consent size.
- `RUNTIME_BUNDLE_VERSION` and `CacheMeta.runtimeBuild` record which bundle produced a cache.
- Tests for the extra-wheel manifest, size total, file names and Black/mypy package rows.

### Changed

- Black's pure-Python wheels are unpacked from the cache into a private site folder on first use. mypy's wasm wheel loads from the Pyodide lock. Both paths use no network.
- The Packages panel lists Black and mypy as offline packages. Seaborn and openpyxl are still online-only.
- The runtime download is about 211 MiB (220,900,964 bytes). The consent dialog states it before anything is fetched.
- The online micropip path now loads micropip explicitly before installing seaborn, openpyxl or a local wheel.
- The Xvfb verification script covers Black, mypy, the sidebar panels, packages scrolled to Black/mypy, desktop `isMobile=false` and phone `isMobile=true`.

### Fixed

- Unpacking the formatter wheels no longer leaves `site`, `path`, `archive` or `_codebat_wheel_paths` in the user's globals.
- Formatting and type checking no longer fall back to an online install when the wheel is missing.

### Verification for this version

- `npm run verify` passes: typecheck, 297 unit tests in 25 files, production build. `main.js` is 4,073,406 bytes, under the 5 MB target.
- Offline proof: Obsidian 1.15.1 was restarted with `--host-resolver-rules="MAP * ~NOTFOUND"` and the runtime was ready from the cache after 10 seconds. Black formatted `def add( a,b ):` to `def add(a, b):`, and mypy reported `Argument 1 to "double" has incompatible type "str"; expected "int"` in the Problems panel. Neither the format nor the type check made a network request.
- Full in-app Xvfb run at 1280×800 with `isMobile=false`: `pd.read_csv` read 30 rows, scikit-learn `LogisticRegression` fitted with accuracy 1.0, one matplotlib figure rendered, the Data panel showed 30 rows × 5 columns, the Variables panel showed the live frame, the Debugger paused at line 15 with a call stack and locals, and pytest reported 1 passed and 1 failed. The Packages panel showed a 211 MB runtime cache and Black/mypy as offline.
- Phone pass at 390×844 with `isMobile=true`: the pane was 346 px wide, the sidebar was hidden, and the editor, output tabs and breakpoint were usable. Screenshots are in `docs/screenshots/0.3.1/`.
- Console capture contains only Obsidian's developer-console banner and a monospace font warning; there are no exceptions.

## 0.3.0 — 2026-12-11

A Python and machine-learning workbench, not only an editor with a runtime.

### Added

- Packages panel: installed versions and sizes, runtime cache size, one-click load of bundled wheels, micropip install of online wheels, local `.whl` install, a kept list saved with the vault, and greyed-out entries with reasons for packages that cannot run in WebAssembly.
- The offline runtime now includes scipy, scikit-learn, statsmodels, sympy, Pillow and pytest, and loads them from the cache when a script imports them.
- Data panel for CSV, TSV, Excel and images: shape, columns, dtypes, null counts and the first rows. CSV previews work before Python starts.
- Run configurations per file: arguments, working directory and environment, applied through a literal-only Python prelude. Run file, selection or cell.
- The vault folder is copied into `/vault` for Python, so local data files and imports work.
- Notebook cells show their output under the cell; `.ipynb` files open and save in nbformat 4.5 with code, markdown, raw, text and PNG outputs.
- Debugger: gutter breakpoints, Continue, Step over, Step into, Step out, call stack and locals on a recorded run.
- Variables panel with expandable values and a dataframe table.
- Code intelligence: completion, definition, usages, rename, signature help, hover docs, outline and breadcrumbs.
- Offline inspections with a Problems panel and quick fixes.
- Black formatting and mypy type checking in WebAssembly, installed with micropip on first use.
- pytest panel with clickable failures.
- Extract variable, extract function, rename and vault-wide search.
- Read-only Git panel: status, diff against HEAD and recent commits.
- Python console in the same interpreter.
- TODO panel, bookmarks, split editor, file operations in the tree, and shortcuts that avoid Obsidian's own.
- `docs/pycharm-parity.md` and an in-app **What CodeBat cannot do** dialog share one list of limits.

### Changed

- The runtime download is now about 181 MiB (189,725,715 bytes) because it includes the ML stack. The consent dialog states the size before anything is fetched.
- `isDesktopOnly` is false: the pane and the editor work on mobile, and the runtime is allowed there with the same consent. The ML runtime is heavy on a phone.
- The release now also uploads `SHA256SUMS`, as requested for 0.3.0.

### Verification for this version

- `npm run verify` passes: typecheck, 293 unit tests in 24 files, production build.
- The Python kernel was compiled with CPython 3.12.3 and exercised without Pyodide: `_codebat_run` returned 5 for `x = 2; y = 3; x + y`, the variables snapshot and `inspect.signature(len)` worked, and a 9-event debug trace was recorded with no error.
- The in-app Obsidian run used the cached 0.3.0 runtime in a real window at 1280×800 and 390×844. It ran `pd.read_csv` on a 30-row CSV, fitted scikit-learn `LogisticRegression` (accuracy 1.0), drew a matplotlib figure, listed the package versions and 181 MB cache, showed the dataset shape and dtypes, listed 10 live variables, stopped the debugger at line 15 with a call stack and locals, and ran pytest (1 passed, 1 failed). The screenshots are in `docs/screenshots/0.3.0/` and the steps are in `docs/headless-verification.md`.
- The captured console has no exceptions: only Obsidian's developer-console banner and a monospace font warning.

## 0.2.1 — 2026-12-09

Fixes for the plugin scanner, and a runtime start that uses no `eval`.

### Changed

- `manifest.json` description no longer contains the word "Obsidian": it now reads "A code pane with the Monaco editor and local Python: Pyodide in WebAssembly, no server and no install."
- The Pyodide loader and `pyodide.asm.js` are now started with `importScripts` from blob URLs built from the runtime files. The plugin contains no `eval` and no `new Function`.
- User code is passed as an argument to a Python function that is fetched once from `pyodide.globals`. The last expression becomes an assignment through `ast`, so one `exec` runs the cell and its repr is read back.
- Runtime downloads use Obsidian's `requestUrl` instead of `fetch`, so they work where `fetch` is blocked.
- Headings in settings and in the dialogs use `Setting.setName(...).setHeading()` instead of raw `h2`/`h3` elements.
- Inline styles are replaced by a CSS class and `setCssProps`; the removed `!important` rule is now a more specific selector.
- The pane leaf is left where the user put it on unload, and the command names no longer repeat the plugin name.
- A release now uploads exactly `main.js`, `manifest.json` and `styles.css`, and the workflow publishes a build provenance attestation for `main.js` and `styles.css`.

### Verification for this version

- `npm run verify` passes: typecheck, 52 unit tests, production build.
- The Python runner was checked with CPython 3.12 on seven snippets; the results match 0.2.0 (the `print` case returns `None`, which the pane hides by design).
- The new worker path ran Pyodide 0.26.4 / Python 3.12.1 in Chromium: `add(2, 3)` → `5`, and a numpy call → `6`, with the wheel served from memory. The headless Obsidian rig was not available in this session, so the in-app CDP run was not repeated for 0.2.1.

## 0.2.0 — 2026-12-08

First working release: the editor, the runtime and the file workflow are all in place.

### Added

- Monaco 0.52 bundled into `main.js`, with Python syntax highlighting and a theme built from Obsidian's CSS variables (light and dark).
- CodeBat pane in the right sidebar (ribbon icon and command) and a full-tab variant.
- Vault file tree limited to text and code files, with a filter, folders, file creation, opening, editing and saving back to the same path.
- Unsaved indicator, persisted drafts restored after a restart, and confirmation before closing or switching away from unsaved work.
- Pyodide 0.26.4 / Python 3.12.1 runtime loaded from a local cache, a plugin `runtime/` folder or a local folder; the default is a one-time consented download of 71.5 MiB (74,940,963 bytes) from the pinned jsDelivr build.
- Consent dialog with size and source, a progress bar, and an offline IndexedDB cache.
- `# %%` cells, Run file, Run cell, Run all, and keyboard shortcuts.
- Output pane for stdout, stderr, last-expression values, and tracebacks with line numbers and jump-to-line.
- Stop that terminates the worker; the next run starts a fresh interpreter.
- numpy, pandas and matplotlib; figures rendered as images in the output pane.
- Honest failure states: a desktop-only notice on mobile and an in-pane error with retry when the runtime cannot load.
- 52 unit tests over the pure core (cells, run plans, paths, tree, session, output, tracebacks, runtime plan) and a CDP verification script.

### Verified in a headless Obsidian 1.15.1

- Typing into Monaco and running `numpy`/`pandas`/`matplotlib` code produced `hello from codebat`, `pandas total 6`, `→ 4.0` and a rendered figure.
- `1/0` produced `ZeroDivisionError: division by zero (line 2)` with a working line jump.
- Stop killed an infinite loop in about a second; the next run restarted Python and executed.
- Saving wrote exactly the editor buffer to the vault file on disk.
- The full-tab view opened with its own tree and Monaco.

## 0.1.0

Initial scaffold: build pipeline, plugin skeleton and the pure core with its first tests. Never released.
