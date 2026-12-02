# bb-seam-carving-vertical-001: Effects > Photo > Seam Carving - Vertical

Port of BoltBait's Seam Carving - Vertical (SeamCarving plugin v4.5), `reference/decompiled/SeamCarving/SeamCarvingEffect/SeamCarvingEffectPlugin.cs` and `myUtils.cs` (`FindNearestColor`). Display name "Seam Carving - Vertical" (`PluginSupportInfo`); the plugin's internal `StaticName` "Seam Carving - Reduce Width" is not used.

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`: `EFFECTS.seamCarvingVerticalEffect` (icon `bb_seam_carving_vertical_effect.png`), one control `amount` "Amount to cut", integer 0..200, default 1 (same as the plugin's `Int32Property(Amount1, 1, 0, 200)`), with `selectionNotice`. It calls the shared `seamCarve(source, width, height, amount, true)` written for the Horizontal stage. No algorithm change.
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`: `seamCarvingVerticalEffect` added to the `photo` category, right after Horizontal.
- `assets/lang/en.json`: `seamCarvingVerticalEffect.name` and `.selectionNotice` (plugin text, verbatim).
- `NOTICE.md`: credit line for BoltBait.
- `tests/smoke/bb-seam-carving-vertical-001.cjs` (new); `tests/smoke/bb-seam-carving-horizontal-001.cjs`: one assertion changed (it asserted "no Vertical entry yet"; it now asserts the Vertical entry is present). Nothing else in that probe changed.
- `EffectConfigDialog.js`, `BitmapEffectAction.js`, `DocumentWorkspace.js`: no change needed (the notice mechanism from the Horizontal stage is generic, driven by the definition's `selectionNotice`).

Production call path: Effects menu > Photo > "Seam Carving - Vertical" (`menu.effects.seamCarvingVerticalEffect`) > `BitmapEffectAction.performAction` > `EffectConfigDialog.open` (live preview) > `BitmapEffectEngine.apply()` > `seamCarve(..., true)` > `maskResult()` limits the result to the selection > one `BitmapHistoryMemento`.

## Orientation and differences from Horizontal (checked against the C#)

- Vertical plugin: start candidates are the columns `j` of row 0 (opaque only); the seam goes down rows 1..H-1 and may shift one column left, straight or right per row. Right neighbour only if `x < Width - 2` (the plugin's own bound, mirroring Horizontal's `y < Height - 2`). A cut removes one pixel per row: in row `l`, every `m >= list[l]` takes `wrk[m+1, l]`, and the last column becomes `Transparent`. This is `seamCarve` with `vertical = true` (`alongStep = width`, `acrossStep = 1`); I re-read the loop against the C# and the code matches.
- **Size**: unchanged. "Reduced width" shows as `Amount` transparent columns at the right edge (the bottom row stays opaque).
- Tie order: straight, left (-1), right (+1), each later one replacing only on strict `<`; first start column with the strictly lowest total cost wins.
- Selection: same as Horizontal. Seams are computed over the whole image; the selection only decides which result pixels are written. The plugin's note is shown when a selection is not the whole canvas (same limitation as Horizontal: the plugin's region-scan test vs. "mask is not null" here).
- Not ported: the plugin's two message boxes, help text, window title ("BoltBait's Vertical Seam Carving v4.5").

## Probe

`tests/smoke/bb-seam-carving-vertical-001.cjs`, run as `node tools/agent_control/smoke.cjs --probe tests/smoke/bb-seam-carving-vertical-001.cjs --out build/bb-seam-carving-vertical-001/run1`: **PASS** (observed). Artifacts: `build/bb-seam-carving-vertical-001/run1/bb-seam-carving-vertical-001/` (12 screenshots, `console.log`). Horizontal probe re-run after the change: **PASS** (`build/bb-seam-carving-vertical-001/horizontal-rerun/`).

Levels: real mouse clicks on Effects, the Photo submenu, the entry and OK / Cancel; `page.fill` for the number box; selection, history and pixels set or read through the app API.

Fixtures (expected values derived in the probe from the C#, not from production code). The 800x600 canvas makes the axes distinguishable (a transposed or Horizontal result would be caught):
- **stripe**: noise (adjacent pixels differ in channel 0 for every step the seam may take) with one color along the staircase column `650 + floor(y / 200)` (650, 651, 652; diagonal steps at rows 200 and 400). It is the only zero-cost seam. Expected: `x < seam(y) ? src(x,y) : x < 799 ? src(x+1,y) : transparent`.
- **cols**: a color per column, row 0 transparent for columns 0..9; every straight seam costs 0, so the tie rule must pick column 10.
- A second, independent line-by-line transcription of the Vertical C# (lists, no pruning) is run on the original pixels for Amount 3 and the cols fixture.

Observed (console.log and assertions):
- Photo lists ... Seam Carving - Horizontal | Seam Carving - Vertical | Sharpen ...; the Vertical icon loads in the menu and the dialog title; Horizontal keeps its own icon.
- Dialog: title "Seam Carving - Vertical", one label "Amount to cut", one slider with number box 0..200 step 1, value 1, no other controls, no notice without a selection. With a selection the notice shows (`05-dialog-selection.png`).
- Cancel after Amount 3: preview changed > 100000 pixels, after Cancel 0 pixels differ, no history entry, size 800x600.
- Amount 1, no selection: 0 mismatches out of 480000 against the derived result (89400 pixels changed); size stays 800x600; (799, y) transparent for y = 0, 199, 200, 399, 400, 599 and (798, y) opaque; the bottom row (100,599) stays opaque. Hand samples: (650,0) holds old (651,0); (649,199) unchanged and (650,199) holds old (651,199); (650,200) unchanged and (651,200) holds old (652,200) (the diagonal step); (651,250) holds old (652,250); (651,599) unchanged and (652,599) holds old (653,599). One Undo restores the original.
- Selection (640,100) 80x300, Amount 1: 0 mismatches against the whole-image carve inside and the original outside (20800 pixels changed); the selection's last column (719,150) holds old (720,150), not transparency; (799,150) outside is untouched, so the carve is not limited to the selection. One history entry; one Undo restores.
- Amount 0: one history entry, 0 pixels change. Amount 3: 3 cuts, 0 mismatches against the reference port; the last 3 columns transparent, column 796 opaque; one history entry; one Undo restores.
- cols fixture: columns 0..9 unchanged, column 10 cut ((10,0) and (10,400) hold old column 11), last column transparent, 0 mismatches against the reference port.

Checks run: `npm run lint` (clean), `npm run gen-imports` (no new source files; ran without effect), `npm run check-headers` (OK), `npx webpack --config webpack.config.js` (OK), `python3 tools/agent_control/verify.py --profile quick` (PASS). `verify.py --profile smoke` is **pending** (the supervisor runs it).

## Limitations / left out

- Same as Horizontal: runs on the main thread (cost about `Amount x width x height` steps); Amount 200 on a large photo can take seconds per preview. The effect worker could not be used (`LayerProperties is not defined` in the worker, reported in the Horizontal stage).
- The notice is shown for any non-full-canvas selection (plugin: region scans != surface bounds); a non-rectangular selection was not sampled.
- Only fully opaque pixels (alpha 255) take part in the search, where straight and premultiplied alpha agree.
- Not run: the plugin itself (reference DLLs are read-only and not executed); the reference comparison is my own transcription of the decompiled C#.

## What to check

Effects > Photo > Seam Carving - Vertical (scissors icon).
1. With no selection it opens with one slider "Amount to cut", 0..200, value 1, no note. With a selection (rectangle tool) the note "not designed to work with selections / Press Ctrl-D" appears below the slider.
2. OK with 1 on a photo: the image keeps its size; every row loses one pixel along a low-contrast path from top to bottom, the content to the right moves left one column, and one column of transparency (checkerboard) appears along the right edge. N gives N transparent columns on the right. 0 changes nothing. Compare with Seam Carving - Horizontal, which works on rows and leaves transparency at the bottom.
3. Cancel (button, X or Esc) after moving the slider: the image returns to the original and no history entry is added. OK adds one "Seam Carving - Vertical" entry; one Undo removes it.
4. With a selection: the seam is still found over the whole image; only the selected area changes, and its right column takes the pixels from just beside it (not transparency). Everything outside stays as it was.
