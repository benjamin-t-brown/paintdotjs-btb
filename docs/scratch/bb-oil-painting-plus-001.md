# bb-oil-painting-plus-001: Oil Painting+ (Effects > Artistic)

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`
  - `EFFECTS.oilPaintingPlusEffect`: three range controls, icon `bb_oil_painting_plus_effect.png`.
    Shadow Amount 1..10 (5), Brush Size 1..10 (5), Shadow Detail 1..10 (3). These are the plugin's
    `Int32Property` defaults and ranges (the `5, 5, 3` in `OnCreatePropertyCollection`; the field
    initializers `6, 3, 4` are overwritten before any render).
  - `oilPaintingPlus()`: the render path. Helpers: `oilPaintingPlusPaint()`, `oilPaintingPlusShadow()`,
    `oilPlusOil()`, `oilPlusMedian()`, `roundHalfToEven()`, `oilPlusRgbToHsv()`, `oilPlusHsvToRgb()`.
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`: `oilPaintingPlusEffect` added to `artistic`. Oil Painting is untouched.
- `assets/lang/en.json`: `oilPaintingPlusEffect.name` = "Oil Painting+".
- `NOTICE.md`: Oil Painting+ credited to BoltBait (OilPaintingPlus plugin).
- `tests/smoke/bb-oil-painting-plus-001.cjs`: the probe.

## Production call path

Effects menu click → Artistic submenu → `menu.effects.oilPaintingPlusEffect` (`EffectsMenu.createBuiltInEntry`) →
`BitmapEffectAction.performAction` → `EffectConfigDialog.open` (three sliders with number fields) →
`BitmapEffectEngine.apply` → `oilPaintingPlus()` → `maskResult()` for the selection → one `BitmapHistoryMemento`.

## Port of the reference (OilPaintingPlusEffectPlugin)

The plugin does little pixel math itself. It drives three Paint.NET built-in effects and adds an HSV filter and a repeated Multiply:

1. `pas` = Oil Painting (brush = Brush Size, coarseness 50) of the source, then per pixel: hue snapped to the nearest 10° (`Math.Round`, halves to even), saturation kept, `v = min(1, v*100/300 + 1 - 0.3 + 0.1)`, alpha kept. Ported literally, including `EvanRGBtoHSV` / `EvanHSVtoRGB` and byte truncation.
2. `top` = Pencil Sketch (tip = Shadow Detail, color range = 2 × Shadow Detail) of Median(Brush Size, 50) of the source.
3. Render: `dst` = Median(2 × Brush Size, 50) of `pas` over the selection bounds, then `dst = Multiply(dst, top)` Shadow Amount times.

How each built-in is realised here (the built-ins are not in `reference/`, so these are inferred):

- Oil Painting: new `oilPlusOil()`. Neighborhood is the existing Oil Painting effect's circle, `dx² + dy² <= ((2r+1)² + 2) / 4`, **clipped** at the image border (outside pixels are not counted). Intensity is the mean of R, G, B into 53 buckets (`round(50/255 * 252 + 4)`, the same slider position as the Oil Painting effect's default). The most frequent bucket wins and the lowest bucket wins a tie. The output is that bucket's per-channel average, truncated.
- Median: new `oilPlusMedian()`, square window, clipped at the border, value at index `floor((count-1)/2)` per channel including alpha.
- Pencil Sketch: the app's existing `pencilSketch()` (its Gaussian blur is the canvas filter).
- Multiply: lower = current result, upper = `top`. Alpha uses the same integer blend math as Dream and Remove Dust, colors use the rounded byte product.

I did not reuse `oilPaint()` or `percentileBlur()` because both replicate edge pixels at the border. Changing them would alter other effects. The mean-of-RGB intensity and the circle shape are taken from the existing Oil Painting effect. The clipped neighborhood and the truncated average are my reading of Paint.NET's behavior, not something I could check.

## Evidence (observed)

Probe: `node tools/agent_control/smoke.cjs --probe tests/smoke/bb-oil-painting-plus-001.cjs --out build/bb-oil-painting-plus-001/run2` gave PASS (an earlier run1 failed on my wrong expectation for black, see below). Artifacts: `build/bb-oil-painting-plus-001/run2/bb-oil-painting-plus-001/` (9 screenshots and `console.log`).

Levels:

- Part 1 is direct engine calls on tiny fixtures compared with a model written in the probe: Oil stage, Median stage, posterize stage and the whole pipeline.
- Part 2 is real mouse clicks for menu, submenu, entry, OK and Cancel, with typed input (`page.fill`) in the number fields. Pixel, history and selection checks use the app API.

Measured:

- Controls: Shadow Amount / Brush Size / Shadow Detail, min 1, max 10, step 1, values 5 / 5 / 3. Title "Oil Painting+". Artistic lists Dream | Ink Sketch | Linocut | Mosaic | Oil Painting | Oil Painting+ | Pencil Sketch | Pointillism | Stained Glass. The icon loaded.
- 8×6 multicolor fixture, five colors in buckets 4, 8, 20, 24, 51: the Oil stage equals the model exactly (worst difference 0) for radius 1 and radius 2.
- Tie: a 3×3 block with 4 dark pixels and 4 white ones around a green center: the lower bucket wins, the result is (64,0,0,255).
- Clipped border: corner (0,0) sees four singles (buckets 51, 24, 20, 8) and the lowest, green (0,120,0), wins. A replicated border would give white.
- Geometry, radius 2 on a 5×5 image: the 21 circle pixels hold 10 dark and 11 white, the 4 square corners are dark. White wins, so the corners are outside the neighborhood.
- Posterize stage is within 1 level of an independent standard-HSV model. Hue 45° (200,150,0) goes to 40° (half to even), giving G = 170, not 212. Grays: 250 → 255, 100 → 237, black → **203**, not 204: in doubles `1.0 - 0.3 + 0.1` is 0.7999999999999999, so 203.99 truncates, as it does in the plugin's C#. My first probe expectation (204) was wrong and was corrected.
- Median stage equals the clipped model for radius 1 and 3.
- Whole pipeline at (Amount, Brush, Detail) = (1,1,1), (3,2,2), (5,3,3): worst difference 0 against `Multiply^A(Median(2×Brush) of Posterize)`. The Pencil Sketch layer in that model comes from the app's own `pencilSketch` (not independent).
- UI, document 800×600, 24 px color blocks: defaults run adds exactly 1 history entry, takes about 3.3 s, equals `oilPaintingPlus()` on the original with 0 differing values. Undo, redo and a second undo restore/reapply correctly. Typed 2 / 2 / 6 adds 1 entry and equals the engine result.
- Cancel with Brush Size 2 previewed: pixels changed while open, afterwards 0 pixels differ and no history entry.
- Selection (100,96) 60×48: 2880 pixels changed, 0 outside. Inside equals the whole-image result including edge rows and columns. Pixels just outside on all four sides keep their source values.

Build checks: `npm run lint`, `npm run check-headers` clean; `npm run gen-imports` and `npx webpack --config webpack.config.js` ran (no new `js/src` files).

## Limitations / not done

- Paint.NET's Oil Painting, Median and Pencil Sketch are inferred (see above), so values are not verified against Paint.NET's own output. Likely differences: intensity weights, coarseness-to-bucket mapping, rounding of the average, and Median window shape. Pencil Sketch is the app's version.
- The pipeline runs on the main thread (the worker list in `BitmapEffectAction.js` is outside this task's files). A default preview on 800×600 takes about 3 s, so large images will feel slow while dragging sliders.
- The selection result is `maskResult` blending, as for other effects; a feathered selection edge blends rather than hard-cuts.
- The plugin's help window and "BoltBait's Oil Painting+ v4.6" title text are not ported.
- `verify.py --profile smoke` is pending (the supervisor runs it).

## What to check

Open an image, then Effects > Artistic > Oil Painting+ (the entry has the prepared palette icon; Oil Painting is still listed above it). The dialog shows three sliders: Shadow Amount 5, Brush Size 5, Shadow Detail 3, each 1..10. The preview should look like painted blobs with dark shadow outlines and hues snapped to 10° steps. Raising Shadow Amount darkens the shading, Brush Size makes the blobs larger, Shadow Detail changes the outline fineness. OK adds one "Oil Painting+" history entry, Cancel restores the image with no entry. With a rectangle selection only the selection changes. Expect a few seconds of preview time on larger images.
