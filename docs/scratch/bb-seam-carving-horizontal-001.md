# bb-seam-carving-horizontal-001: Effects > Photo > Seam Carving - Horizontal

Port of BoltBait's Seam Carving - Horizontal (SeamCarving plugin v4.5), `reference/decompiled/SeamCarving/SeamCarvingEffect/SeamCarvingEffectHPlugin.cs` and `myUtils.cs` (`FindNearestColor`). The plugin's display name is "Seam Carving - Horizontal" (its internal `StaticName` "Reduce Height" is not used).

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`
  - `EFFECTS.seamCarvingHorizontalEffect` (icon `bb_seam_carving_horizontal_effect.png`): one control, `amount` "Amount to cut", integer 0..200, default 1. It also carries `selectionNotice`.
  - `seamCarve(source, width, height, amount, vertical)`: the algorithm. `vertical = false` is this entry; `vertical = true` is the exact transpose (the plugin's Vertical file is the same code with x and y swapped), so the second stage only needs a definition that passes `true`. No Vertical entry is registered.
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`: id added to the `photo` category.
- `assets/lang/en.json`: `seamCarvingHorizontalEffect.name` and `.selectionNotice` (the plugin's note text, verbatim).
- `NOTICE.md`: credit line for BoltBait.
- `js/src/interface/window/dialog/EffectConfigDialog.js`: a generic `options.notice` paragraph (class `effect-config-notice`, below the controls).
- `js/src/engine/document/history/action/actions/document/effect/BitmapEffectAction.js`: passes `notice` (the definition's `selectionNotice`, through `i18n`) to the dialog only when a selection is active. `selectionMask` is `null` for no selection or a full-canvas one, so it matches the plugin's "single region equal to the surface bounds" test.
- `DocumentWorkspace.js` needed no change.

Production call path: Effects menu > Photo > "Seam Carving - Horizontal" (`menu.effects.seamCarvingHorizontalEffect`) > `BitmapEffectAction.performAction` > `EffectConfigDialog.open` (live preview via `onPreview`) > `BitmapEffectEngine.apply()` > `seamCarve()` > `maskResult()` limits the result to the selection > one `BitmapHistoryMemento`.

## Source behavior as ported

- **Size**: the surface never changes size. The plugin copies the source into `wrk`, cuts `Amount` seams from `wrk`, and `Render` copies `wrk` into the destination for the selection's rectangles. A cut shifts the pixels below the seam up one row; the vacated last row becomes `ColorBgra.Transparent` (0,0,0,0). So "reduced height" is shown as `Amount` transparent rows at the bottom.
- **Selection**: the seams are computed over the whole source surface. The selection only decides which result pixels are written (`maskResult()` here). Inside the selection the result equals the whole-image carve; outside it the image is unchanged. This is not a carve of the selection. The plugin shows a note when the selection is not the whole image: "Note: This effect is not designed to work with selections. Press Ctrl-D to deselect before running this effect." It is shown the same way here.
- **Seam search** (per cut): for each start row `j` whose column-0 pixel has alpha 255, walk columns 1..W-1. The candidates are straight, up (if `y > 0`) and down (only if `y < H - 2`, the plugin's own bound, so the lowest row is never entered from above). A missing or non-opaque candidate is not eligible. If none of the three is opaque the seam is dropped. The step takes the opaque candidate with the smallest squared RGB distance to the previously chosen pixel. Ties go straight first, then up, then down, because each later one replaces only on strict `<`. The first start row with the strictly lowest total cost wins.
- When no seam exists, the plugin skips the cut and its message box tells the user. Here the remaining cuts are skipped and the image keeps the cuts made so far (same pixels as the plugin).
- Not ported: the plugin's two message boxes ("no unprotected paths" / "maximum safe paths cut"), help text and window title. An optimisation that does not change results: a seam is abandoned once its cost reaches the best so far (cost only grows and a later start must be strictly cheaper).

## Probe

`tests/smoke/bb-seam-carving-horizontal-001.cjs`, run with `node tools/agent_control/smoke.cjs --probe tests/smoke/bb-seam-carving-horizontal-001.cjs --out build/bb-seam-carving-horizontal-001/run2`: **PASS** (observed). Run 1 failed because I had added the effect to the worker list (see Limitations); that was reverted. Artifacts: `build/bb-seam-carving-horizontal-001/run2/bb-seam-carving-horizontal-001/` (12 screenshots and `console.log` with the dialog dumps and measurements).

Levels: real mouse clicks on Effects, the Photo submenu, the entry and OK / Cancel; `page.fill` for the number input; selection, history and pixels set or read through the app API.

Fixtures (expected values derived in the probe, not from production code):
- **stripe**: 800x600 noise (adjacent pixels never equal) with one color C along a staircase, row `450 + floor(x / 200)`. It is the only zero-cost seam, so exactly that staircase must be removed, including the diagonal steps. Expected output: `y < seam ? src(x, y) : y < 599 ? src(x, y + 1) : transparent`.
- **rows**: one flat color per row, column 0 transparent in rows 0..9. Every straight seam costs 0, so the tie rule picks the first start row that is opaque in column 0: row 10.
- A second, independent transcription of the C# (lists, no pruning) is run on the original pixels for Amount 3 and for the rows fixture.

Observed:
- Menu: Photo lists Combined Adjustments, Glow, Landscape, Meme Maker, Red Eye Removal, Remove Dust, Seam Carving - Horizontal, Sharpen, Soften Portrait, Straighten, Vignette, Vignette+; the prepared icon loads in the menu and the dialog title.
- Dialog: one label "Amount to cut", one slider with a number box 0..200 step 1, value 1; no other controls; no notice without a selection; with a selection the notice shows (`05-dialog-selection.png`).
- Cancel after Amount 3: the preview changed more than 100000 pixels, after Cancel 0 pixels differ, no history entry, size still 800x600.
- Amount 1 (no selection): 0 mismatching pixels out of 480000 against the derived result (118800 pixels changed). Size stays 800x600; bottom row transparent at x = 0, 199, 200, 399, 400, 799. Hand samples: (0,450) holds old (0,451); (250,451) holds old (250,452); (799,452) unchanged and (799,453) holds old (799,454). One Undo restores the original.
- Selection (100,440) 300x80, Amount 1: inside the selection 0 mismatches against the whole-image carve (20800 pixels changed), outside 0 changed. (150,519), the selection's last row, holds old (150,520) (not transparent), and (150,599) outside is untouched, which shows the carve is not limited to the selection. One history entry; one Undo restores.
- Amount 0: one history entry, 0 pixels change. Amount 3: 3 cuts, 0 mismatches against the reference port; the last 3 rows transparent, row 596 opaque; one history entry; one Undo restores.
- rows fixture: row 0 unchanged, rows 0..9 unchanged, row 10 cut ((0,10) and (500,10) hold old row 11), last row transparent, 0 mismatches against the reference port.

Checks run: `npm run lint` (clean), `npm run check-headers` (OK), `npx webpack --config webpack.config.js` (OK), `python3 tools/agent_control/verify.py --profile quick` (PASS). `verify.py --profile smoke` is **pending** (the supervisor runs it). `npm run gen-imports` was not needed (no new source files).

## Limitations / left out

- **Runs on the main thread.** Amount 200 on a large photo can take several seconds per preview; the cost is about `Amount x width x height` steps. I first added the effect to the worker list in `BitmapEffectAction` (as Oil Painting and Bokeh are), but the worker failed at startup with `ReferenceError: LayerProperties is not defined`. Cause (observed): a static initializer in `BitmapEffectEngine.js:414` (`LayerProperties.BLEND_MODES`, from other, uncommitted work in this tree) is evaluated when the worker re-evaluates the class body. I reverted my addition. Inferred, not tested: Oil Painting and Bokeh hit the same failure and fall back to the main thread after the error ("Effect worker failed; using the main thread" in the log). This is outside my scope; the lead may want a separate task.
- Dialog notice text is plain text in the dialog body; the plugin shows it as the control's description. The plugin's selection test compares region scans, here it is "selection is not the full canvas"; a non-rectangular selection shows the notice as well (not sampled).
- Premultiplied versus straight alpha: only fully opaque pixels (alpha 255) take part in the search, where both agree.
- Sums above int range (very wide images) overflow in C# and not here; not relevant below about 11000 px wide.

## What to check

Effects > Photo > Seam Carving - Horizontal (prepared icon).
1. With no selection it opens with one slider "Amount to cut", 0..200, value 1, and no note. With a selection (rectangle tool) the note "not designed to work with selections / Press Ctrl-D" appears below the slider.
2. Press OK with 1 on a photo: the image keeps its size; every column loses one pixel along a low-contrast path from left to right, the content below moves up one row, and one row of transparency (checkerboard) appears along the bottom edge. Raising the amount to N gives N transparent rows at the bottom. 0 changes nothing.
3. Cancel (button, X or Esc) after moving the slider: the image goes back to the original and no history entry is added. OK adds one "Seam Carving - Horizontal" entry; one Undo removes it.
4. With a selection: the cut is still found over the whole image; only the selected area is changed, and its bottom row takes the pixels from just below it (not transparency). Everything outside the selection stays as it was.
