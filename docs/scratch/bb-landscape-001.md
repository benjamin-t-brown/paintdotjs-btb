# bb-landscape-001: Landscape (Effects > Photo)

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`: new `landscapeEffect` definition (six sliders),
  `BitmapEffectEngine.landscape()` and a small shared `blendPixelInto()` (Paint.NET blend-op arithmetic
  on one straight pixel pair, using the existing `layerBlendChannel()`).
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`: `landscapeEffect` added to the `photo`
  category, after Glow. No other entry, action or shortcut touched.
- `assets/lang/en.json`: `landscapeEffect.name` = "Landscape".
- `NOTICE.md`: Landscape credited to BoltBait (Landscape plugin, "Sharpen Landscape") in the third-party list.
- `tests/smoke/bb-landscape-001.cjs`: focused probe.
- Icon: the prepared `assets/icons/bb_landscape_effect.png` (already present, not modified).

Production call path: Effects menu (`EffectsMenu.CATEGORIES.photo`) -> built-in effect action for
`landscapeEffect` -> `EffectConfigDialog` (native range + number rows, live preview) ->
`BitmapEffectEngine.apply()` -> `definition.apply` -> `BitmapEffectEngine.landscape()` -> `maskResult()`
for the selection -> one history entry on OK.

## Plugin pipeline as ported (LandscapeEffectPlugin.Render)

Controls and defaults are the plugin's `OnCreatePropertyCollection` values (not the C# field initialisers,
which differ: the field `Amount5` starts at 0, the property default is 50):

| Control | Range | Default |
|---|---|---|
| Position of Horizon | -1..1 (step 0.01) | -0.5 |
| Sky | 0..100 | 50 |
| Grass | 0..100 | 50 |
| Sharpen | 0..200 | 100 |
| Saturation | 0..100 | 50 |
| Final Multiply Adjustment | 0..100 | 50 |

Stage order, per pixel of the render rectangle (the selection bounds, or the whole image):

1. Gaussian Blur radius 1 of the source (the project's `gaussianBlur()`).
2. Sharpen: `src + (src - blurred) * Sharpen / 100` per colour channel, truncated and clamped to a byte;
   alpha is the blurred pixel's alpha. **Sharpen = 0 is "sharpen off".**
3. Hue/Saturation with saturation `100 + Saturation` (existing `hueSaturationLightness()`).
4. Multiply with sky colour (0,128,255); its alpha is `trunc((255 - 255*(y-top)/(horizon-top)) * Sky/100)`
   above the horizon, 0 on and below it.
5. Color Dodge with grass colour (0,128,0); alpha `trunc(255*(y-horizon)/(bottom-horizon) * Grass/100)`
   below the horizon, 0 on and above it.
6. Multiply the result with itself with alpha `trunc(FinalMultiply*255/100)`.

Horizon row = `Math.Round` (ties to even, existing `roundHalfToEven`) of `(Y+1)/2*(bottom-top)+top`, where
top/bottom are the **selection bounds**. That is the source-defined selection boundary: a selection moves
the horizon and the sky/grass gradients, and the blur still reads pixels outside it.
Alpha handling is the blend ops' (lower-only / upper-only / overlap, integer maths), so a transparent pixel
picks up the grass alpha below the horizon; this is kept as the plugin does it.

## Probe and artifacts

`node tools/agent_control/smoke.cjs --probe tests/smoke/bb-landscape-001.cjs --out build/bb-landscape-001/probe`
-> PASS. Artifacts: `build/bb-landscape-001/probe/bb-landscape-001/` (8 screenshots, `console.log` with the
measured values).

Level of each check:

- Real mouse input: Effects, the Photo submenu, the entry, OK and Cancel. Real DOM input: the six number
  inputs are filled with `page.fill`. Menu list, icon load, dialog title, labels, min/max/step and defaults
  are read from the real DOM.
- App API (`page.evaluate`): fixture, selection, pixels, history stack, undo/redo.
- Expected pixels: hand-derived samples on flat grey patches (arithmetic in the probe comments) and a
  per-pixel model written in the probe (own blend ops, own HSV truncation, own horizon maths). The model
  takes only the radius-1 blur from the app's `gaussianBlur()`.

Measured (from `console.log`): default run 0 mismatches over 480000 pixels (476000 changed), horizon row
150; Sharpen 0 run 0 mismatches; custom run (horizon 0.3, Sky 80, Grass 30, Sharpen 150, Saturation 20,
Final 70) 0 mismatches, horizon row 390; selection run [100,400) x [200,400) 0 mismatches, horizon row 250,
58000 pixels changed (the selection holds 60000; the rest happen to map to their original value, and the model
agrees on every pixel), pixels outside the selection unchanged.
Hand samples (default values): horizon row grey 128 -> 95,95,95; top row grey 200 -> 68,117,176; bottom row
grey 200 -> 176,213,176; transparent pixel at y=320 -> 0,117,0,151; selection top row -> 68,117,176 and
selection bottom row -> 176,213,176.
Sharpen on vs off: 15863 pixels differ in colour; flat patches are identical; the dark pixel next to the white
band is 47,138,25 with Sharpen 100 and 47,138,26 with Sharpen 0.
One history entry per OK; Cancel (after changing values) adds none and leaves every byte unchanged; undo and
redo verified.

## Limitations and inferences

- **Sharpen is subtle here (observed).** The plugin calls Paint.NET's own Gaussian Blur with radius 1. I used
  the project's `gaussianBlur()` (sigma = radius/3 via the canvas blur), as Dream and Gaussian Blur+ do. At
  radius 1 that blur is close to the identity, so Sharpen changes only ~16000 of 480000 pixels in the
  fixture and by 1-2 levels at edges. If Paint.NET's radius-1 blur is wider (I recall a [1,2,1]-style kernel
  in older versions, not verified), the real effect will sharpen visibly more. Fixing this means changing the
  shared blur helper or adding a Paint.NET-exact blur; not done, outside this task.
- Partly transparent pixels are compared with ±2 in the probe because the canvas stores premultiplied pixels
  and rounds on read-back. Opaque pixels are exact against the model.
- The Hue/Saturation step reuses the existing integer-HSV helper; I did not check it against Paint.NET.
- "Position of Horizon" is a plain slider (-1..1). The plugin's control is a 2-D pad with a thumbnail of the
  image, but only its vertical value is read; the horizontal value is dropped. The dialog has no pad control.
- The plugin's Sky/Grass gradient bars, Saturation slider style, help window and dialog title ("BoltBait's
  Sharpen Landscape v4.6") were not ported; the native dialog title is "Landscape".
- The dialog remembers the last confirmed values across openings (existing behaviour).
- Non-rectangular selections: the render rectangle is the selection's bounding box, as in the plugin
  (`GetBoundsInt()`); the mask is applied afterwards. Only a rectangular selection is tested.

## Other checks

- `npm run lint`, `npx webpack --config webpack.config.js`, `npm run check-headers`,
  `python3 tools/agent_control/verify.py --profile quick`: pass.
- `verify.py --profile smoke`: pending, the supervisor runs it.
- No new `js/src` file, so `gen-imports` was not needed.

## What to check

Effects > Photo > Landscape (icon next to the name). Dialog has six sliders: Position of Horizon (-1..1,
-0.5), Sky (50), Grass (50), Sharpen (0..200, 100), Saturation (50), Final Multiply Adjustment (50). On a
landscape photo, the area above the horizon row (a quarter of the way down by default) gets a blue sky tint
fading out towards the horizon, the area below gets a green tint growing towards the bottom; moving Position
of Horizon moves the boundary. Sharpen 0 disables sharpening (the effect should be a slight edge crispness
at 100; subtle, see Limitations). With a rectangle selected, the horizon and tints are relative to the
selection, not the image. OK adds one history entry; Cancel adds none; Ctrl+Z restores the image.
