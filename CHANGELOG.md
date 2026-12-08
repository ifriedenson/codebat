# Changelog

All notable changes to CodeBat. The version in `manifest.json` is the version of the plugin; tags match it exactly.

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
