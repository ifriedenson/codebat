# Changelog

All notable changes to CodeBat. The version in `manifest.json` is the version of the plugin; tags match it exactly.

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
