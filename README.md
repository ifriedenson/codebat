# CodeBat

A code editor and a real Python runtime inside [Obsidian](https://obsidian.md): **Monaco** — the editor VS Code is built on — in a pane beside your notes, the vault itself as the file tree, and Python executed locally by [Pyodide](https://pyodide.org) in WebAssembly.

No server, no `pip install`, no account, no telemetry. After a one-time, consent-gated runtime download, CodeBat works offline.

**Status: 0.2.1, desktop only.** The behaviour below was exercised in a real Obsidian window over the Chrome DevTools Protocol for 0.2.0, not just unit-tested; that transcript is in [docs/cdp-verification.txt](docs/cdp-verification.txt) and the screenshots in [docs/](docs/). 0.2.1 changes how the runtime is started, so its Python path was checked again in Chromium with Pyodide 0.26.4 — see the CHANGELOG for exactly what was and was not re-run.

## What it does

**Editor**

- Ribbon button, *CodeBat: Open the code pane* (right sidebar) and *CodeBat: Open in a new tab* (full width).
- Monaco 0.52 is bundled into `main.js`; nothing is loaded from a CDN at runtime. Python syntax highlighting; colours are resolved from Obsidian's own CSS variables, so the editor follows the active light or dark theme.
- Vault file tree containing only text and code files (about 70 extensions, plus `Makefile`, `Dockerfile`, `Procfile`), with a filter box and collapsible folders. Dot-folders and `node_modules` never appear.
- Open, edit and save back to the same path; new files; an unsaved dot on the tab; drafts are kept when Obsidian closes and offered back on the next open; closing or switching files with unsaved changes asks first.

**Python**

- `# %%` cell markers. Run file (`Ctrl/Cmd+Enter`), Run cell at the cursor (`Shift+Enter`), Run all cells (`Ctrl/Cmd+Shift+Enter`), Save (`Ctrl/Cmd+S`).
- One interpreter per pane, so imports and variables persist between runs.
- Output pane shows stdout, stderr, the value of the last expression, and tracebacks with line numbers plus a **line N** button that jumps the editor to that line.
- **Stop** terminates the worker immediately — a `while True:` loop dies — and the next Run starts a fresh interpreter.
- Python 3.12.1 (Pyodide 0.26.4) with **numpy**, **pandas** and **matplotlib**. Matplotlib figures are rendered with the Agg backend, captured as PNGs and shown in the output pane.
- The Python version and Pyodide version are shown in the pane (`3.12.1 · Pyodide 0.26.4`).

**The runtime, honestly**

- Before anything is fetched, the setup dialog states the size — **71.5 MiB / 74,940,963 bytes** — and the exact source URL. A progress bar follows; files are cached in IndexedDB and served to Pyodide from memory afterwards, so later sessions start offline.
- Three sources, chosen in settings:
  - **Download once from the internet** (default: the pinned jsDelivr "full" build; the URL can be pointed at a mirror),
  - **Plugin folder** — put a Pyodide "full" build in `codebat/runtime/`,
  - **Local folder** — an absolute path to a Pyodide "full" build. Nothing is downloaded in these two modes.
- *Clear the cached Python runtime* frees the space again.

**Degradation**

- On mobile the pane says it is desktop-only and runs nothing, downloads nothing and writes nothing.
- If the runtime fails to load, the pane shows the failure and a retry instead of a half-working editor.

## Install (manual, 0.2.1)

CodeBat is not in the community catalogue yet.

```bash
npm ci
npm run build
```

Copy `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/codebat/`, then enable **CodeBat** in *Settings → Community plugins*. Run *CodeBat: Set up the Python runtime* (or press the button in the pane) once.

Requires Obsidian 1.5.0 or newer on desktop.

## Verification

```bash
npm run verify   # tsc --noEmit, 52 unit tests, production build
```

The end-to-end check drives a real Obsidian 1.15.1 window over CDP with a throwaway vault:

```bash
node scripts/verify-headless.mjs
```

It opens the pane, accepts the runtime setup, opens `hello.py`, types a script into Monaco, presses Run, asserts the stdout/pandas/`4.0`/figure output, checks a `ZeroDivisionError` traceback and its line jump, stops a runaway loop, proves the interpreter restarts, saves, and asserts the bytes on disk changed. It then opens the full-tab layout. Transcript and screenshots land in `docs/`. See [docs/headless-verification.md](docs/headless-verification.md) for the exact environment.

## Limits

- Desktop only (Monaco and a 71.5 MiB WASM runtime are not a phone experience).
- One file per run and no `input()`: CodeBat is an editor with a runtime, not a terminal.
- No language server: syntax highlighting and bracket matching come from Monaco, but there are no completions, linting or a debugger.
- Matplotlib uses Agg; interactive figures are not supported.
- The runtime download needs network access once. Air-gapped machines should use the plugin-folder or local-folder source.

## Privacy

CodeBat has no telemetry and no account. The only network request it can make is the consented runtime download (or whatever URL you configure); after that, Pyodide's file requests are answered from the local cache. It writes only inside the vault, and only to files you edited. Scripts run in a Web Worker that can be terminated at any time.

## Licence

MIT. See [LICENSE](LICENSE).
