# Headless verification

This is how the "it actually runs" claim was checked in a Linux VM with no display, and what it does and does not cover.

Files in this folder:

| File | What it is |
| --- | --- |
| `cdp-verification.txt` | Full timestamped transcript of the run |
| `cdp-console.txt` | Browser console output captured during the run |
| `codebat-pane-empty.png` | CodeBat docked in the right sidebar, nothing open |
| `codebat-consent.png` | The runtime setup dialog with size and source |
| `codebat-pane-open.png` | `hello.py` open in Monaco |
| `codebat-pane-run.png` | Output: stdout, pandas, `→ 4.0`, matplotlib figure |
| `codebat-pane-error.png` | `ZeroDivisionError` traceback with the line jump |
| `codebat-tab.png` | The same editor as a full-width tab |
| `codebat-tab-dark.png` | The tab with Obsidian's dark theme active |

## Environment

- Obsidian 1.15.1 (Linux AppImage, extracted with `--appimage-extract`).
- No X server and no Xvfb: Obsidian runs with `--ozone-platform=headless`, and the run is driven over the DevTools protocol on port 9222.
- The AppImage's bundled libraries do not match the bare Ubuntu image, so a user-space sysroot is assembled with `apt-get download` + `dpkg-deb -x` and exposed through `LD_LIBRARY_PATH`; fonts come from a small `fonts.conf`.
- A throwaway vault at `/tmp/vault` with `hello.py` and `notes/scratch.md`, the built plugin copied to `/tmp/vault/.obsidian/plugins/codebat`, and a fresh Obsidian profile.

```bash
./obsidian --no-sandbox --disable-gpu --ozone-platform=headless \
  --remote-debugging-port=9222 --user-data-dir=/tmp/obs/ud
```

The page is laid out at 1440×900 with `Emulation.setDeviceMetricsOverride`, because headless Ozone otherwise gives the window a tiny default size.

## The run

`scripts/verify-headless.mjs` (Node, `ws` only) connects to the page and:

1. Waits for the workspace, opens the vault, and confirms `codebat` is the loaded plugin.
2. Runs *Open CodeBat pane* through Obsidian's command API and waits for `.codebat-root`.
3. Presses **Set up Python**, asserts the dialog states `71.5 MB` and the jsDelivr URL, accepts, and waits for the ready state.
4. Asserts the pane shows `3.12.1 · Pyodide 0.26.4`.
5. Opens `hello.py` from the tree, asserts Monaco mounted, focuses Monaco's hidden input textarea, sends real keystrokes with CDP `Input.insertText`, and verifies the typed text arrived in Monaco's lines.
6. Presses **Run** and asserts stdout (`hello from codebat`), pandas (`pandas total 6`), the result (`→ 4.0`), `Done in`, and at least one `<img>` in the output.
7. Types `before the error` / `1/0`, runs, asserts the traceback text and line 2, and clicks the **line 2** jump control.
8. Types `while True: pass`, runs, waits for `looping`, presses **Stop**, asserts `Stopped.`, then runs again and asserts `after stop` — proving the interpreter restarts.
9. Types a final script, presses **Save**, and polls `/tmp/vault/hello.py` until the bytes on disk equal what was typed.
10. Runs *Open CodeBat in a new tab*, opens `hello.py` in that tab's tree, and screenshots the full-width editor.
11. Switches Obsidian to its dark theme, refreshes the editor colours and screenshots the dark render.

Any failed assertion makes the script exit non-zero and writes `codebat-failure.png` with the pane state.

## Latest result

The final run completed every step (numbers from `cdp-verification.txt`):

```
[0.1s] viewport: 1440x900
[0.1s] ok: codebat plugin loaded
[0.1s] ok: CodeBat pane visible
[1.8s] ok: consent dialog
[1.8s] consent dialog: … 71.5 MB … download once from https://cdn.jsdelivr.net/pyodide/v0.26.4/full/ …
[7.1s] ok: runtime ready
[7.1s] runtime status: 3.12.1 · Pyodide 0.26.4
[7.1s] ok: Monaco mounted
[7.7s] Monaco received the typed script
[12.0s] ok: run finished
[12.0s]   hello from codebat
[12.0s]   pandas total 6
[12.0s]   → 4.0
[12.0s]   Done in 4.28 s
[12.1s] matplotlib figures rendered: 1
[12.7s] traceback line: ZeroDivisionError: division by zero (line 2)
[12.7s] jump-to-line control: line 2
[14.9s] ok: run stopped
[20.3s] ok: interpreter restarted and ran
[20.9s] vault file now contains: "import numpy as np\nprint('saved by codebat', float(np.arange(4).sum()))"
[20.9s] ok: a second CodeBat pane in a tab
[22.0s] the dark theme rendered with colours read from Obsidian's variables
```

The console capture contains no plugin errors; the only line is Obsidian's own developer-console banner.

## 0.3.0 workbench run

The 0.2.1 screenshots above are still in this folder. The 0.3.0 run used the same AppImage and Xvfb-free setup at **1280×800** (`ismobile=false`) and **390×844** with mobile emulation (`ismobile=true`), against a throwaway vault with `ml/data.csv`, `ml/train.py` and `ml/test_train.py`.

| File | What it shows |
| --- | --- |
| `screenshots/0.3.0/ml-run-1280.png` | `pd.read_csv`, a scikit-learn `LogisticRegression` fit (`accuracy 1.0`) and a matplotlib figure |
| `screenshots/0.3.0/packages-1280.png` | Package rows with versions, offline/online badges, kept state and the 181 MB cache |
| `screenshots/0.3.0/data-1280.png` | Dataset browser: 30 rows × 5 columns, dtypes and preview |
| `screenshots/0.3.0/variables-1280.png` | Live variables with types and values |
| `screenshots/0.3.0/debugger-1280.png` | Breakpoint at line 15, call stack and variables at the step |
| `screenshots/0.3.0/pytest-1280.png` | 1 passed, 1 failed, with the failure text |
| `screenshots/0.3.0/mobile-390.png` | The pane at 390 px, 346 px wide, with the editor and output tabs |

The run was driven by `scripts/verify-ide.mjs`. It reuses the open pane, starts the cached runtime, runs the ML file, opens each panel, sets the breakpoint, runs pytest and changes the viewport. Console capture (`screenshots/0.3.0/cdp-console.txt`) contains only Obsidian's developer-console banner and a monospace font warning; there are no exceptions.

The runtime was already in the cache, so the screenshots show the workbench, not the consent dialog. The consent dialog and the download path are covered by the unit tests and by the 0.2.1 run above; the 0.3.0 runtime adds the ML wheels to that same download.

Not covered by this run: a real phone, a live pause (the debugger replays a recorded run), Git writes (read-only), parquet, PyTorch/TensorFlow, and Black/mypy, which need a network connection for their first install in a session.

## What this proves and what it does not

Proven: the plugin loads, the pane opens, the runtime download dialog is accurate, Python 3.12.1 runs numpy/pandas/matplotlib, Monaco receives real keystrokes, output and tracebacks render with working line jumps, Stop kills a runaway loop, save changes the file on disk, and a second pane works in a tab.

Not covered here:

- **Dark theme**: the dark render was screenshotted by toggling the theme on a running window, not by restarting Obsidian into a dark-theme profile; custom themes and snippets were not tried.
- **Mobile**: there is no mobile build in this VM; the degraded state is code-reviewed, not run.
- **Local-folder and plugin-folder runtime sources**: the source-selection code is unit-tested, but the end-to-end run used the download source.
- **Long sessions and very large files**: Monaco's virtualisation handles big files, but memory behaviour over hours was not measured.
