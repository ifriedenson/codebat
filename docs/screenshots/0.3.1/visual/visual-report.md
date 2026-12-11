# CodeBat 0.3.1 visual proof

Run by the visual-rig subagent. No product source was edited. 41 PNGs were saved and every one was opened and inspected.

## Rig

- Xvfb 21.1.12 on `:100`, 1280×800, Obsidian 1.15.1.
- Fresh vault `/tmp/visual031`, fresh profile `/tmp/obs-visual031`, CDP port 9224.
- Shipped files downloaded from the `0.3.1` release, not a local build:
  - `main.js` 4,073,406 bytes, SHA-256 `5a257add…d978c3b5`
  - `manifest.json` 0.3.1
  - `styles.css` 25,675 bytes
- The consent dialog downloaded the full 211 MB runtime (44 files) in this profile. The runtime was not copied from another rig.
- Desktop: 1280×800, `app.isMobile=false`.
- Phone: 390×844, `app.isMobile=true`, Obsidian side bars collapsed.
- Dark theme `obsidian` and light theme `moonstone`.
- Console: 0 `console.error` and 0 uncaught exceptions. The only console warning is Obsidian's monospace optimisation warning (61 times).
- Persistence: `hello.py` was edited in CodeBat, saved with the Save button, checked on disk (`51` bytes), Obsidian was restarted, and the file reopened with the same two lines.

## Screens checked

| # | Screen | View / theme |
| --- | --- | --- |
| 01 | Runtime consent, before install | 1280 dark |
| 02 | Runtime download at 44/44, 100% | 1280 dark |
| 03 | Runtime ready, no file open | 1280 dark |
| 04 | File tree and `train.py` in Monaco | 1280 dark |
| 05 | Run output: 30 rows, accuracy 1.0, figure starts | 1280 dark |
| 05b | Figure, scrolled and output pane enlarged | 1280 dark |
| 06 | Infinite loop stopped: `Python stopped`, `Stopped.` | 1280 dark |
| 07 | Console command `print(2+2)` → `4` | 1280 dark |
| 08 | Data panel, `ml/data.csv`, 30×5, dtypes | 1280 dark |
| 09 | Variables, live `features` and `frame` | 1280 dark |
| 10 | Debugger at breakpoint line 15, controls, stack, locals | 1280 dark |
| 11 | Debugger Step over (line 16, 12/20) | 1280 dark |
| 11b | Debugger Continue to 20/20 | 1280 dark |
| 12 | pytest 1 passed, 1 failed | 1280 dark |
| 13 | Black formatted `format_sample.py` | 1280 dark |
| 14 | mypy error in Problems | 1280 dark |
| 15 | CodeBat settings page | 1280 dark |
| 16 | “What CodeBat cannot do” dialog | 1280 dark |
| 17 | Editor, light theme | 1280 light |
| 18 | Run output, light theme | 1280 light |
| 19 | Data panel, light theme | 1280 light |
| 20 | Variables, light theme | 1280 light |
| 21 | Debugger, light theme | 1280 light |
| 21b | Debugger variables, light theme | 1280 light |
| 22 | pytest, light theme | 1280 light |
| 23 | Black, light theme | 1280 light |
| 24 | mypy Problems, light theme | 1280 light |
| 25 | Settings, light theme | 1280 light |
| 26 | Cannot dialog, light theme | 1280 light |
| 27 | Phone editor, dark | 390 dark |
| 28 | Phone file tree, dark | 390 dark |
| 29 | Phone run output, dark | 390 dark |
| 30 | Phone Data panel, dark | 390 dark |
| 31 | Phone Variables, dark | 390 dark |
| 32 | Phone debugger at line 15, dark | 390 dark |
| 33 | Phone pytest, dark | 390 dark |
| 34 | Phone Settings window, dark | 390 dark |
| 35 | Phone Cannot dialog, dark | 390 dark |
| 36 | Phone editor, light | 390 light |
| 37 | Restarted Obsidian, saved `hello.py` reopened | 1280 light |
| 38 | New file dialog, Cancel | 1280 light |
| 39 | Phone Black | 390 dark |
| 40 | Phone mypy Problems | 390 dark |

## Defects found

These are real 0.3.1 defects. I did not change source in this part.

1. **Cannot dialog says Black and mypy need a network.**  
   `src/ide/parity.ts:23` says “Both work, but their wheels are installed with micropip when first used and need a network connection then.” The shipped 0.3.1 runtime has both offline. Seen in 16 and 26. This is a false user-facing statement, not cosmetic.

2. **Console output is erased immediately after a command.**  
   `src/view/panels/bottom.ts:264` calls `ctx.refreshVariables()` in `onDone`; `src/view/IdeController.ts:161` calls `renderBottom()`, and `renderConsole()` rebuilds the log. The command runs, then the `>>> print(2+2)` and `4` disappear. Screenshot 07 needed a no-op `refreshVariables` to keep the output visible. This also clears the input while it is focused.

3. **Data panel fails after Python stops or restarts.**  
   `src/view/IdeController.ts:65` keeps `syncedRoots`; `syncRoot()` returns early at line 317 when the signature matches. After Stop/Restart the new interpreter has no `/vault`, but the cache still says it does. The first Data preview showed “0 rows × 0 columns — This file is not in the synced vault folder yet.” Clearing `syncedRoots` made the same file read 30×5. Screenshot 08 is after that workaround.

4. **Phone Data panel is unreadable at 390.**  
   At 390 the CodeBat sidebar is 150 px, while the table is 431 px. Only two columns are visible and there is no usable horizontal scroll. `styles.css:1457` sets the 150 px sidebar; `src/view/panels/sidebar.ts:187` renders a wide table with no responsive layout. Screenshot 30.

5. **Phone Settings is unreadable.**  
   Obsidian opens Settings in a separate window with a 980 px layout; at 390 CDP metrics that window is scaled down instead of reflowing. Text is far too small. This may be an Obsidian settings-window limitation, not CodeBat code, but a real phone must be checked. Screenshot 34.

6. **Long variable and debugger values are clipped.**  
   `src/view/panels/bottom.ts:202-204` and `src/view/panels/bottom.ts:69-71` put the whole repr in one row. At 1280 the class/function text is cut at the right edge; at 390 it is much worse. `styles.css:1138` has ellipsis overflow, but the row still gives the value no useful width. Seen in 10, 20, 21b, 31, 32. The call stack and Variables are hard to read.

7. **Phone code becomes unreadable when the tree or Problems is open.**  
   At 390 the default 150 px sidebar leaves roughly 196 px for code; with the sidebar I had left at 210 px it was 136 px. Monaco wraps almost every Python token onto its own line. Seen in 28, 30 and 40. The tree itself is readable; the code is not.

8. **Download progress label has poor contrast.**  
   `styles.css:503-505` uses `var(--text-faint)` below the bar; in 02 the “black-24.4.2… 44/44 100%” text is barely visible on dark. Cosmetic but real.

9. **Settings URL field clips the URL.**  
   The Download URL field shows only `https://cdn.jsdelivr.net/pyc…` at 1280. The field is a single-line input and the value can be scrolled, but the screenshot looks truncated. Seen in 15 and 25. Minor.

10. **Toasts cover toolbar controls.**  
    Black and mypy notices sit over the file title and More/Run buttons on 1280 and 390. Seen in 13, 14, 23, 24, 39, 40. Cosmetic.

## Rig note

With no window manager, `app.workspace.activeWindow` was undefined or pointed at an invisible Settings window, so Obsidian modals opened where the main page could not see them. Setting `app.workspace.activeWindow = window` before opening a modal made the consent, Cannot and New file dialogs visible on the main page. This is a rig/Xvfb condition, not a CodeBat source change. Settings itself opens a separate window.

## What this proves

- The shipped 0.3.1 plugin loads and downloads its full runtime in a clean vault.
- Desktop and phone layouts render in both themes.
- ML run, stop, output, figure, Data, Variables, debugger controls, pytest, Black, mypy, settings and dialogs were exercised.
- Save survives a full Obsidian restart.
- There are no console errors or uncaught exceptions.

Not covered: a physical phone, the real Obsidian mobile build, and a fix for the defects above. A 390 px emulated window is not a real phone.

## Independent inspection

The main agent reopened all 41 PNGs. The findings above are confirmed: 02 has a low-contrast progress label; 05b and 18 clip the figure; 08 and 30 hide most Data columns; 09, 10, 20, 21b, 31 and 32 cut long values; 15 and 25 clip the download URL; 27 to 40 squeeze phone code and settings; 39 and 40 put notices over the toolbar. These are defects in the shipped 0.3.1 files and are recorded as such. The 0.4.0 pass fixes the figure, Data, Variables, URL, phone layout and debugger defects; see `docs/screenshots/0.4.0/visual/visual-report.md`.
