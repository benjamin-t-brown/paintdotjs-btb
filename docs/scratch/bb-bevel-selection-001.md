# bb-bevel-selection-001: Bevel Selection (Effects > Selection)

After BoltBait's Bevel Selection plugin v5.0 (SelectionTools), ported from
`reference/decompiled/SelectionTools/SelectionTools/BevelSelectionPlugin.cs`. Credit added to NOTICE.md.

## What the source does (traced)

- Properties in order: `BevelWidth` ("Depth", Int32, default 5, 1..50), `HighlightColor` (white), `ShadowColor` (black),
  `Strength` (double, default 0.5, 0..1), `Direction` ("Use alternate lighting direction", off), `KeepImage`
  ("Keep original image", on), `KeepAlpha` ("Keep original alpha", on). A `ReadOnlyBoundToBooleanRule` makes Keep
  original alpha read-only while Keep original image is off. With the whole canvas selected the dialog adds a note
  ending "Warning: Entire canvas selected."
- Geometry: `PreRenderSelection` sets the object flag on every pixel of the selection rectangles. Layer alpha is never
  read. Only selected pixels are scanned and lit; the two scans (`RenderHighlightsLeft` / `RenderHighlightsRight`) are
  the same scans as in Bevel Object.
- Render (`BlurColorAndBlendOp.OnRender`): the same triangle-weight blur as Bevel Object. The alpha rules differ:
  - Keep original image + Keep original alpha: normal blend of the light over the source, then alpha = source alpha.
  - Keep original image only: the blended alpha.
  - No Keep original image: the light color with its own alpha (`coverage * strength`), not limited to the source alpha.
    No lit pixel nearby gives transparent.

## What changed and where

- `js/src/engine/document/effect/BitmapEffectEngine.js`
  - `bevelSelectionEffect` definition (icon `bb_bevel_selection_effect.png`; controls above; `readOnlyUnless` ties Keep
    original alpha to Keep original image; `fullSelectionNotice`).
  - `bevelObjectLighting()` got a `useAlpha` argument (default true, so Bevel Object is unchanged). Bevel Selection
    passes false, so every selected pixel is an object pixel.
  - The blur / light / blend half of `bevelObject()` moved into `bevelRender(..., alphaMode)`, shared by
    `bevelObject()` (alphaMode "object", unchanged behavior) and the new `bevelSelection()` (alphaMode "selection",
    the alpha rules above).
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`: entry added to the `selection` category.
- `assets/lang/en.json`: `bevelSelectionEffect.name` and `.fullSelectionNotice` (English only).
- `NOTICE.md`: credit line. Icon: the prepared `assets/icons/bb_bevel_selection_effect.png`.
- No new `js/src` files (no `gen-imports` / `headers` needed). `EffectConfigDialog.js`, `BitmapEffectAction.js` and
  `Selection.js` needed no change (`readOnlyUnless` and `fullSelectionNotice` already exist).

## Production call path

Effects menu > Selection submenu > `menu.effects.bevelSelectionEffect` > `BitmapEffectAction.performAction()`
(rasterizes the selection once with `BitmapEffectEngine.createSelectionMask()`, `null` when the whole canvas is
selected) > `EffectConfigDialog.open()` (live preview through `BitmapEffectEngine.apply()`) >
`definition.apply` = `bevelSelection()` > `bevelObjectLighting(..., useAlpha = false)` > `bevelRender()` >
`maskResult()` (clips to the selection) > one `BitmapHistoryMemento`. Cancel presents the saved source and adds no
history entry.

## Probe and artifacts

`tests/smoke/bb-bevel-selection-001.cjs`, run with
`node tools/agent_control/smoke.cjs --probe tests/smoke/bb-bevel-selection-001.cjs --out build/bb-bevel-selection-001/run1`
(PASS on the first run). Screenshots 01..20 and `console.log` (measured values) are in
`build/bb-bevel-selection-001/run1/bb-bevel-selection-001/`.

Level: real mouse clicks for Effects, the Selection submenu, the entry, the checkboxes and OK / Cancel; `page.fill` for
numbers and colors. Selections, fixtures and pixel reads go through the app API (no real canvas drags). Expected values
are derived by hand from the plugin source (header of the probe), not from production code.

| Check | Derived | Measured |
|---|---|---|
| Rect selection x 320..379 y 210..269, uniform opaque red, strength 1: left (320,240) / top (350,210) | 255,141,141,255 | same |
| right (379,240) / bottom (350,269) | 114,0,0,255 | same |
| Interior; pixels just outside the selection; all pixels outside | source; source; 0 differences | same |
| Alternate direction: right / left / top / bottom | 255,141,141 / 156,0,0 (first pixel of the run not lit) / unchanged / unchanged | same |
| L shape (320,225) / (439,225) / notch-bottom (410,239) / beside notch (379,255) | 255,141,141 / 114,0,0 / 114,0,0 / 114,0,0 | same |
| L shape: notch (410,245), pixels outside the L | unchanged, 0 differences | same |
| Source alpha 128 at (320,240): Keep alpha on / off / Keep image off | 255,181,181,128 / 255,181,181,198 / 255,255,255,141 | same (off case 255,182,182,198, premultiply rounding) |
| Transparent block inside the selection | result equals the uniform run everywhere outside the block; block untouched | 0 differences |
| Colors #ff8000 / #000080, strength 0.5, Keep image off: left / right / interior | 255,128,0,70 / 0,0,128,70 / transparent | same |
| Dialog | Depth 1..50 = 5; Strength 0..1 = 0.5; white / black; alternate off, keep image on, keep alpha on; Keep alpha disabled when Keep image is off | same |
| Whole canvas | note ending "Warning: Entire canvas selected." | same |
| History | OK = 1 entry, one undo restores; Cancel after a live preview = 0 entries, original image | same |

Regression: `tests/smoke/bb-bevel-object-001.cjs` still passes after the shared-render split
(`build/bb-bevel-selection-001/regress-bevel-object/`). `npm run lint` is clean and `verify.py --profile quick`
passed. `verify.py --profile smoke` is pending (the supervisor runs it).

## Left out / limitations

- The plugin's help button, its window title ("BoltBait's Bevel Selection v5.0") and help text are not ported
  (native paint.js dialog). Strength and colors use this project's range and color inputs.
- Selection coverage of at least 128 counts as selected (the plugin's region is not anti-aliased, as in Outline
  Selection); `maskResult()` still blends partly covered edge pixels by coverage.
- The scans run per row run of the selection; the plugin runs per merged rectangle of the region. For rectangles and
  the L shape these agree; the evaluation order could differ for other shapes (inferred, not checked).
- Not checked against real Paint.NET (no access). `ColorBgra.Lerp` truncation and the normal blend rounding follow
  Bevel Object (from memory of Paint.NET); results may differ by 1 per channel.
- Speed: O(width * height * Depth) render like Bevel Object; not timed at Depth 50 on a large layer.

## What to check

Make a nonrectangular selection (for example two united rectangles or an ellipse) on an opaque layer, then
Effects > Selection > Bevel Selection (bevel icon).
1. The dialog shows Depth (5), Highlight color (white), Shadow color (black), Strength (0.5), "Use alternate lighting
   direction" (off), "Keep original image" (on) and "Keep original alpha" (on). Unticking Keep original image greys out
   Keep original alpha. With nothing selected the "Warning: Entire canvas selected." note shows.
2. The selection's left and top edges get a light rim, the right and bottom edges a dark rim, inside the selection only
   and independent of what the layer contains (a transparent hole in the layer gets no rim). Alternate direction swaps
   the light and dark side horizontally (top stays light, bottom dark).
3. On a semi-transparent layer, Keep original alpha keeps the layer alpha; with it off the rim raises the alpha.
   Keep original image off shows only the rim. OK adds one history entry and Ctrl+Z removes it; Cancel restores the image.
