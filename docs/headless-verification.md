# Verification in a real Obsidian window

This page records how the "it runs" claim was checked. 0.3.1 is the first release tested in a real Xvfb display; 0.2.1 and 0.3.0 used headless Ozone. Both drive Obsidian 1.15.1 over the DevTools protocol.

## What is in `docs/screenshots/0.3.1`

| File | What it shows |
| --- | --- |
| `ml-run-1280.png` | `pd.read_csv` read 30 rows, scikit-learn `LogisticRegression` fitted with accuracy 1.0, and a matplotlib figure |
| `format-1280.png` | Black turned `def add( a,b ):` into `def add(a, b):` with no network |
| `mypy-1280.png` | mypy's error in the Problems panel and a squiggle at the argument |
| `packages-1280.png` | Package rows with versions, offline/online badges and the 211 MB cache |
| `packages-offline-1280.png` | The same panel scrolled to Black 24.4.2, offline |
| `packages-mypy-1280.png` | The same panel scrolled to mypy 1.9.0, offline |
| `data-1280.png` | Dataset browser: 30 rows × 5 columns, dtypes and the first rows |
| `variables-1280.png` | Live variables with types, values and the dataframe table |
| `debugger-1280.png` | A breakpoint at line 15, call stack and variables at the step |
| `pytest-1280.png` | 1 passed, 1 failed, with the failure text |
| `mobile-390.png` | The pane at 390 px with `isMobile=true`, the sidebar hidden and the editor visible |
| `cdp-verification.txt` | Timestamped transcript of the run |
| `cdp-console.txt` | Browser console capture |

## Environment

- Obsidian 1.15.1 (Linux `obsidian` binary from the AppImage) on Ubuntu 24.04.
- The VM has no root. Xvfb, its X libraries, `xkbcomp` and `proot` were unpacked into `/tmp/sysroot` and `/tmp/proot` with `apt-get download` + `dpkg-deb -x`.
- Xvfb 21.1.12 runs at 1280×800. `xkbcomp` needs `/usr/bin/xkbcomp` and `/usr/share/X11`; `proot` binds the user-space copies there without changing the host.
- Obsidian uses the same user-space sysroot for its libraries and fontconfig, a throwaway profile, and `--host-resolver-rules="MAP * ~NOTFOUND"` to block DNS.
- A throwaway vault at `/tmp/vault` contains `ml/data.csv`, `ml/train.py`, `ml/test_train.py`, `ml/format_sample.py`, `ml/type_sample.py`, `hello.py` and `notes/scratch.md`. The built plugin is copied to `/tmp/vault/.obsidian/plugins/codebat`.

```bash
# Xvfb, with the keyboard data and xkbcomp visible at their expected paths
LD_LIBRARY_PATH=/tmp/proot/usr/lib/x86_64-linux-gnu:/tmp/sysroot/usr/lib/x86_64-linux-gnu:/tmp/sysroot/lib/x86_64-linux-gnu \
  /tmp/proot/usr/bin/proot -0 \
  -b /tmp/sysroot/usr/share/X11:/usr/share/X11 \
  -b /tmp/sysroot/usr/bin/xkbcomp:/usr/bin/xkbcomp \
  /tmp/sysroot/usr/bin/Xvfb :99 -screen 0 1280x800x24 -xkbdir /usr/share/X11/xkb -nolisten tcp

DISPLAY=:99 XDG_RUNTIME_DIR=/tmp/xdg \
  LD_LIBRARY_PATH=/tmp/sysroot/usr/lib/x86_64-linux-gnu:/tmp/sysroot/lib/x86_64-linux-gnu \
  FONTCONFIG_FILE=/tmp/fonts.conf \
  ./obsidian --no-sandbox --disable-gpu --disable-gpu-compositing --disable-dev-shm-usage \
  --window-size=1280,800 --host-resolver-rules="MAP * ~NOTFOUND" \
  --remote-debugging-port=9222 --user-data-dir=/tmp/obs/ud
```

Without a window manager, Obsidian can restore a 300×200 window from its profile. `xdotool windowsize` makes the X window 1280×800; `scripts/verify-ide.mjs` then uses `Emulation.setDeviceMetricsOverride` for the exact page viewport.

## The run

`scripts/verify-ide.mjs` (Node, `ws` only) connects to the page and:

1. Sets 1280×800, asserts `app.isMobile === false`, and waits for the workspace, the vault and the CodeBat plugin.
2. Reuses the open CodeBat pane, starts the cached runtime, and asserts `3.12.1 · Pyodide 0.26.4`.
3. Shows the sidebar, writes a badly formatted `ml/format_sample.py`, runs Black, asserts `def add(a, b):\n    return a + b\n`, and saves it.
4. Writes `ml/type_sample.py`, runs mypy, asserts the `incompatible type` error, opens the Problems panel, and screenshots it.
5. Opens `ml/train.py`, runs it, and asserts `rows 30`, `accuracy 1.0` and at least one matplotlib image.
6. Opens the Packages panel, asserts the rows, and scrolls to Black and mypy for a second screenshot.
7. Opens the Data panel for `ml/data.csv`, asserts the table, then shows the Variables panel and the dataframe table.
8. Sets a breakpoint at line 15, starts the debugger, asserts `line 15` and a call stack, and screenshots the recorded run.
9. Runs pytest on `ml/test_train.py` and asserts one failure with its text.
10. Hides the sidebar, sets 390×844, sets `app.isMobile = true`, opens a full-width tab, and asserts the 390 px viewport and the 346 px pane.

The transcript and console are written next to the screenshots. A failed assertion exits non-zero and writes `failure.png`.

## Result

The 0.3.1 run completed every step:

- Black formatted the sample and mypy reported `Argument 1 to "double" has incompatible type "str"; expected "int"` while DNS was blocked. The first formatter use in that session came only from the cache.
- The ML script printed `rows 30 columns [...]`, `accuracy 1.0`, and rendered one figure.
- The Packages panel showed a 211 MB runtime cache, Black 24.4.2 and mypy 1.9.0 as offline.
- The Data panel showed 30 rows × 5 columns, the Variables panel showed the live `frame`, and the Debugger paused at line 15.
- pytest reported `1 passed · 1 failed`.
- The desktop pass reported `isMobile=false`; the phone pass reported `isMobile=true` at 390×844.
- Console capture contains only Obsidian's developer-console banner and a monospace font warning; there are no exceptions.

## 0.3.0 and earlier

The older headless runs and their screenshots remain in `docs/screenshots/0.3.0/` and in this folder. They used `--ozone-platform=headless` and a 181 MB runtime; they are history, not 0.3.1 evidence.

## What this proves and what it does not

Proven: the plugin loads in Obsidian 1.15.1, the pane renders in a real Xvfb window, Python 3.12.1 runs the ML stack offline, Black and mypy load offline, the data/variables/debugger/pytest panels work, and the same pane lays out at 390 px with `isMobile=true`.

Not covered:

- A physical phone or Obsidian's real mobile build. The 390 px pass uses CDP device metrics and sets `app.isMobile` in the running page.
- A live debugger pause; the debugger replays a recorded run.
- Git writes, parquet, PyTorch/TensorFlow and native packages.
- The consent dialog and a fresh 211 MB download; this run used the completed cache. The size and download plan are covered by unit tests and the exact cache metadata.
- Long sessions and very large files.
