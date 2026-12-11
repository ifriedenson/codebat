# CodeBat 0.4.0 visual proof

Run by the main agent in the Xvfb rig. All 27 PNGs in this folder were opened and inspected.

## Rig

- Xvfb `:100`, Obsidian 1.15.1, CDP port 9224, profile `/tmp/obs-visual031`, vault `/tmp/visual040`.
- Shipped `main.js`, `styles.css` and `manifest.json` were copied into the vault plugin folder for every pass. A full `location.reload()` followed each build, because disabling and enabling the plugin did not always drop the old bundle.
- Desktop: 1279×799 image (1280×800 window). `app.isMobile=false`.
- Phone: 390×844 image, `isMobile=true` on the CDP device metrics and `app.emulateMobile(true)` in Obsidian.
- Dark theme `obsidian`; light theme `moonstone`.
- Runtime used the completed 221 MB cache. No download was repeated in this pass.
- The runtime used the completed cache. A separate CDP pass set `Network.emulateNetworkConditions` to `offline: true` and ran seaborn, openpyxl and Ruff; see `../offline-proof.txt`. All three passed with the network off.

## Screens inspected

| # | Screen | View / theme |
| --- | --- | --- |
| 01 | Runtime consent | 1280 dark |
| 02 | First run output | 1280 dark |
| 03 | First text output | 1280 dark |
| 04 | Text output, second state | 1280 dark |
| 05 | Figure starts | 1280 dark |
| 06 | Full iris figure | 1280 dark |
| 07 | Data panel, cards for 30×5 CSV | 1280 dark |
| 08 | Variables after a completed run | 1280 dark |
| 09 | Live debugger paused at line 7, `Paused` status | 1280 dark |
| 10 | Live Step into: line 3 in `add`, locals `a`, `b`, `total` | 1280 dark |
| 11 | Console `print(2+2)` → `4`, output kept | 1280 dark |
| 12 | Infinite loop stopped with `Stopped.` | 1280 dark |
| 13 | Ruff `E703` in Problems | 1280 dark |
| 14 | Black formatted `format_sample.py` | 1280 dark |
| 15 | mypy error in Problems | 1280 dark |
| 16 | seaborn 0.13.2 scatter plot | 1280 dark |
| 17 | openpyxl 3.1.5 write and read | 1280 dark |
| 18 | pytest 1 passed, 1 failed | 1280 dark |
| 19 | Settings page, full download URL | 1280 dark |
| 21 | matplotlib figure, light | 1280 light |
| 22 | Data cards, light | 1280 light |
| 23 | Settings page, light, full URL | 1280 light |
| 24 | Git commit dialog with confirm checkbox | 1280 light |
| 30 | Phone editor and run output | 390 dark |
| 31 | Phone Data cards | 390 dark |
| 32 | Phone live debugger at line 7 | 390 dark |
| 33 | Phone editor, light | 390 light |

## Defects and fixes made during this pass

1. **Figures were clipped.** The inline image had no height cap. Added `max-height: 60vh` and retook 05/06/21. The full figure is visible.
2. **Data tables were unreadable in a 210 px sidebar.** A table had five columns and a hidden horizontal scroll. Replaced it with one card per row, every column name and value on its own line. At 1280 and 390 all five fields are readable.
3. **Variable values were clipped or wrapped into the next row.** DataFrame reprs were huge. The kernel now reports `30 rows × 5 columns` and `Series · 30 values`; the row grid starts at the top and wraps values. Screens 08 and 10 are readable.
4. **The Git dialog threw `InvalidCharacterError` and never opened.** `contentEl.addClass("codebat-modal codebat-git-modal")` passes one token with a space. Split into two `addClass` calls. Dialog 24 opens, lists the two changes and requires the checkbox.
5. **Black failed with `No module named 'mypy_extensions'`.** The new `BLACK_WHEELS` filter dropped a required wheel. Added it to the filter; Black formats and the notice is visible in 14.
6. **Step into stopped on the `def` line.** Python 3.12 emits the definition line first. The tracer skips the first line event of a new frame; Step into now stops on line 3 with the body executed.
7. **Paused run still said `Running`.** The status bar now reads `Paused` while the live worker is blocked on `Atomics.wait`.
8. **Data and other tools were invisible when the file tree was hidden, including phone.** Selecting a non-files tool now reveals the sidebar. On phone the sidebar is 52vw, so the cards fit and the editor still has room.
9. **Phone settings and phone Data were unusable in the desktop window.** Obsidian's mobile drawer laid CodeBat on 327 px with drawer chrome over it. In mobile mode the CodeBat leaf now fills 100vw × 100vh inside the drawer, and the drawer header/tab strip is hidden while CodeBat is open.
10. **The Download URL was clipped.** The input is now 320 px wide; its client width equals its scroll width and the full URL is visible in 19 and 23. The settings description that said git commits "cannot run" was corrected to "a Git push".

## Left open

- Toasts from Black, mypy and Ruff still sit over the top toolbar for a few seconds. Obsidian controls the notice layer; the screenshots wait or accept the notice.
- The phone file label ellipsizes long names (`debug_dem…`). The full path is in the tooltip; the header has no room for the full name plus nine buttons at 390.
- Phone Settings is still a separate 980 px Obsidian window. It is readable when resized with `window.resizeTo(1280, 800)`; a real phone build was not available.
- Obsidian logs `Failed to load deferred view Error: Timeout` when the Settings window is created under Xvfb. The CodeBat console showed no exception of its own. This is an Obsidian window-timing error, not a CodeBat error.
- Screenshot 02 is the first-run output from the earlier part of the session; the new progress-contrast CSS was not re-exercised with a fresh 221 MB download.
- Physical phone, real Obsidian mobile build, packfile Git repositories and very large files were not tested.

## What this proves

- A real Python worker pauses mid-run under Xvfb, shows the paused line and locals, and steps into a function. It is not a replay.
- seaborn and openpyxl work from the bundled wheels without a download.
- Ruff, Black and mypy all run next to each other and write to Problems.
- Git commit opens a confirm dialog and never pushes.
- The pane is readable at 1280 in both themes and at 390 in dark and light.
