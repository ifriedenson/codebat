# Changelog

All notable changes to CodeBat. The version in `manifest.json` is the version of the plugin; tags match it exactly.

## 0.6.0 — 2026-12-12

Scope-aware rename. A rename now changes only the references that bind to the name, resolved with Python's own `ast` in the running interpreter.

### Added

- Scope resolution for rename: local, parameter, module-level name, function or class definition, and import. A local rename leaves a same-named global, a shadowed nested local, an object attribute, a keyword argument and a string unchanged.
- Vault-wide import awareness: `from pkg.core import name`, `import pkg.core as name` with `name.LIMIT`, and `import pkg.core` with `pkg.core.name` are updated in the importing files, each line shown before Apply.
- Rename panel opened with F2 or Shift+F6, from the pane menu, the command palette, and the Outline button. It lists file, line, the line now and the line after, with the count of changes and files. Apply and Cancel; nothing is written until Apply.
- One-step undo of the whole rename from the pane menu and the command palette.
- Refusals with a plain reason for `getattr` and friends, `globals()`, `locals()`, `vars()`, code in strings for `exec`/`eval`/`compile`, `**` key unpacking, `from x import *`, built-ins, object attributes, class attributes and methods, imports from outside the vault, and files that do not parse.
- The rename panel, refusals and notices are complete in English and Spanish, from the interface language; no English fallback.

### Changed

- The rename analyzer is `src/py/rename_analysis.py`, inlined into the kernel at build time and imported directly by the proof script, so the plugin and the tests run the same code.
- `npm run verify` now also runs the Python fixture proof (`npm run test:rename`); `npm run check` is an alias for it.
- The parity page moves Scope-aware rename from Partial to Yes: 29 Yes, 12 Partial and 15 Cannot in 56 rows.

### Verification for this version

- `npm run verify` passes: typecheck, 318 unit tests in 29 files, ten Python rename fixtures plus the shipped kernel op, production build.
- The Python proof compares the exact text after each rename, asserts every changed file still parses, asserts no unrelated line changed, and prints each refusal sentence.
- The headless Obsidian visual pass was not available in the build environment for this version.

## 0.5.0 — 2026-12-11

This release closes the five PyCharm gaps a Python user notices in the test runner, find and replace, outline, refactors and notebook cells.

### Added

- Test runner tree. CodeBat finds `test_*.py` and `*_test.py` without starting Python and shows files, classes and tests in a tree. Run one test, one file or all tests through Pyodide. Each row shows pass, fail, error or skip, the time it took and its traceback; click a failure to jump to the line. The pytest run continues after a module import error so the other files still report.
- Project-wide search and replace. Search the whole vault or one folder, with text or a regular expression, case and whole-word options. Results group by file with the line and its text; click to open at the line. Replace one match or all matches after a confirmation that states the file and match counts. Open files stay in sync.
- Vault-wide rename with a diff preview. Put the cursor on a name, or use the Rename button in the Outline. CodeBat finds whole-word uses in Python files, ignores strings and comments, shows the diff and waits for confirmation. The same dialog is available from the pane menu.
- Extract variable and extract function dialogs with a live diff and confirmation. They use the existing refactor engine, now wired to the menu and the editor selection.
- Notebook cell bar and run glyph. A `.py` file with `# %%` shows the cell count, Run this cell and Run all cells above the editor, and a run glyph on each cell. Output appears under its cell. The file remains plain Python; there is no new format and no JSON.
- Outline variables and nesting. The Outline lists top-level variables and class attributes as well as classes, methods and functions, with nesting. It refreshes on each model change.

### Fixed

- Cell output under the editor now appears after a run. The runtime resolves when the worker accepts a job, not when Python finishes, so the cells are flushed from the run's `onDone`.
- The cell bar sits above the editor in its own row instead of becoming a left-hand flex item.
- Multi-class `addClass` calls in the search and refactor dialogs are split; Obsidian 1.16 rejects a class token with a space.
- Test results map to the discovered tree when pytest reports a path relative to the run folder, not the vault.

### Verification for this version

- `npm run verify` passes: typecheck, 312 unit tests in 29 files, production build.
- The Xvfb visual pass uses Obsidian 1.15.1 at 1280×800 with `isMobile=false` and 390×844 with `isMobile=true`, in light and dark. Every screenshot was opened and checked. Screenshots are in `docs/screenshots/0.5.0/visual/`.
- In the live pane: a three-cell file ran with output under all three cells, the test tree ran 4 passed and 2 failed with times and tracebacks, a failed row jumped to its line, folder search returned 2 matches in 1 file, replace one changed one file, rename previewed 8 edits in 3 files, and extract variable applied a diff.

## 0.4.1 — 2026-12-11

This release clears every finding in Obsidian's automated scan of 0.3.1. The settings tab uses Obsidian's declarative API, Monaco's stylesheet ships inside `styles.css`, and the runtime guard keeps mobile from importing desktop-only Node modules.

### Changed

- `minAppVersion` is 1.13.0 in `manifest.json` and `versions.json`. The declarative settings API requires it, so this was smaller than replacing those calls.
- Settings use `getSettingDefinitions()`. The “Python” and “Editor” headings do not repeat the plugin name, and every option is searchable in Settings.
- Monaco's CSS is bundled into `styles.css` under `@scope (.codebat-root)`. The plugin no longer creates a `<style>` element or sets a style attribute that adds rules.
- Static styles use classes, and dynamic sizes use `setCssProps()`. The progress bar's zero width is a class.
- DOM nodes use `createDiv`, `createEl` and `createSpan`.
- Command callbacks that use `this` are bound. Commands appear under the `CodeBat` group in the command palette, so the palette reads `CodeBat: Run the current file`.
- The debugger's trace parser returns `null` or a typed array instead of `any`; unnecessary type assertions are gone.
- The release workflow prints the hashes and attaches only `main.js`, `manifest.json` and `styles.css`. It does not attach `SHA256SUMS`.

### Added

- README section on Pyodide: the Python runtime is a WASM file that runs offline in the pane, with no server. Base64 in the bundle only loads that WASM and the offline packages.

### Verification for this version

- `npm run verify` passes: typecheck, 305 unit tests in 27 files, production build.
- The 0.4.1 Xvfb screenshots are in `docs/screenshots/0.4.1/visual/`. Obsidian 1.15.1 ran at 1280×800 with `isMobile=false` and 390×844 with `isMobile=true`, in light and dark.
- Every screenshot was opened and checked before release.

## 0.4.0 — 2026-12-11

A live debugger, offline seaborn and openpyxl, offline Ruff checks, and local Git commits.

### Added

- Live debugger. The Pyodide worker pauses on a real breakpoint with `SharedArrayBuffer` and `Atomics.wait`. The pane supports Continue, Step over, Step into, Step out and Stop, and shows the live call stack and local variables.
- seaborn 0.13.2, openpyxl 3.1.5 and et_xmlfile 2.0.0 in the offline runtime as cached pure-Python wheels. Plotting and `.xlsx` read/write need no network after setup.
- Ruff 0.17.7 WebAssembly. Ruff checks run offline from cached glue and wasm, use the E4, E7, E9 and F rules, and report in the Problems panel. The pane menu and command list place Ruff next to Black and mypy.
- Git commit writer. The Git panel previews the changed tracked files and the open file if it is new, asks for the message and author, and requires a confirmation checkbox. It writes one local commit and never pushes.
- `docs/visual-rig.md`, the standard Xvfb visual check for every release.
- Tests for the Git writer and the Ruff diagnostic mapping.

### Changed
- The debugger no longer records and replays a run. It stops the interpreter at the breakpoint and resumes on each command.
- The runtime bundle also contains Ruff and the three extra wheels. It is about 221 MiB (231,724,785 bytes). `RUNTIME_BUNDLE_VERSION` is `0.4.0`.
- The Packages panel lists seaborn and openpyxl as bundled offline packages.
- Git status, diff and log still read the vault repository. The old read-only text now says that local commit is available and push is not.

### Fixed
- Console output stays visible after a command finishes. A background variable refresh no longer rebuilds the console log.
- The Data panel works after Stop or Restart. Cached vault copies expire when the worker is replaced.
- Phone layout: the CodeBat leaf fills the mobile drawer, a tool button reveals the sidebar, Data uses one card per row so all columns fit, long variable values wrap, and progress text has stronger contrast.
- The Git commit dialog opens; a space inside one `addClass` call made it throw before it rendered.
- Black loads again: the `BLACK_WHEELS` filter kept `mypy_extensions` in the cached set.
- Step into skips the `def` line that Python 3.12 reports first, so it stops on the first body line.
- The runtime status says `Paused`, not `Running`, while the worker is blocked at a breakpoint.
- The parity text no longer says Black and mypy need a network; the settings text no longer says Git commits cannot run.

### Verification for this version

- `npm run verify` passes: typecheck, 305 unit tests in 27 files, production build.
- The 0.4.0 Xvfb screenshots are in `docs/screenshots/0.4.0/visual/`. The final visual report lists every screen that was opened and checked.
- Live debugging was exercised in the real Pyodide 0.26.4 worker: breakpoint, Step into, Step over, Step out, Continue and Stop.
- seaborn and openpyxl imported from the offline cache, and openpyxl wrote a real `.xlsx` file.
- Ruff returned diagnostics for a sample file and opened the Problems panel. Git wrote a real local commit; `git status` was clean and `git fsck --strict` passed.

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
