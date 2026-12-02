# bb-flames-001: Effects > Render > Flames

Port of BoltBait's Flames (Burninate plugin, `BurninateEffectPlugin.cs`).

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`
  - `EFFECTS.flamesEffect` (icon `bb_flames_effect.png`). Controls, in plugin order:
    Scale / Roughness 2..1000 = 100, an unlabelled Roughness 0..1 = 0.5 (step 0.01), a "Randomize" seed
    button (seed 0..255, default 0), and Black and White = off.
  - `flames()` follows the plugin's stage order: Clouds (Scale, Roughness, Seed) fill the destination; the source
    is desaturated (`(7471 B + 38470 G + 19595 R) >> 16`); the desaturated pixel is Overlay-blended under the
    clouds, weighted by source alpha (transparent source pixels show the clouds, and the result is opaque); unless
    Black and White is on, `B = clamp((G - 204) * 5)`, then `G = clamp(trunc((G - 140) * 2.2173))`; R is kept.
  - New control kind `randomize(key, label, min, max, default)` and `pickRandomValue()`.
- `js/src/interface/window/dialog/EffectConfigDialog.js`: renders the `randomize` control as a button. Each press
  sets the seed to a new random integer in range (never the current one), then refreshes the preview.
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`: `flamesEffect` added to the render category.
- `assets/lang/en.json`: `flamesEffect.name`.
- `NOTICE.md`: Flames credited to BoltBait (Burninate plugin).
- `tests/smoke/bb-flames-001.cjs`: the probe.

Production call path: Effects menu (`EffectsMenu.createEffectEntries`) > Render > Flames entry, which is the
`menu.effects.flamesEffect` `BitmapEffectAction` registered in `ActionRegistry` from `BitmapEffectEngine.EFFECTS`.
The action opens `EffectConfigDialog.open`. Previews and OK call `BitmapEffectEngine.apply`, which calls
`definition.apply`, then `flames()`, then `maskResult()` (selection). OK commits one `BitmapHistoryMemento`; Cancel
calls `present(source)` and adds no history entry.

## Probe and artifacts

`node tools/agent_control/smoke.cjs --probe tests/smoke/bb-flames-001.cjs --out build/bb-flames-001/run1`
-> PASS. Screenshots and `console.log` (measured values) are in `build/bb-flames-001/run1/bb-flames-001/`.

Levels:
- **Real input (clicks)**: Effects menu, Render submenu, the Flames entry, number inputs (`page.fill`), Randomize
  and Black and White clicks, OK and Cancel.
- **Direct calls**: pixel reads, selection setup, undo and `BitmapEffectEngine.apply` for the seed fixture.

Observed:
- The menu lists Flames next to Clouds, Dimensions, Grid / Checkerboard, Julia, Mandelbrot and Polygon / Stars,
  and its icon loads.
- Dialog defaults are 100, 0.5, the Randomize button and Black and White unchecked, in the order Scale,
  Roughness, Randomize, Black and White.
- The fixed fixture is seed 77, reached by clicking Randomize with `Math.random` fixed in the page. It equals
  `BitmapEffectEngine.apply` with seed 77 (0 differing pixels).
- Over an 800x600 image (240000 opaque, 120000 transparent and 120000 half-transparent pixels), the output of both
  parameter sets matches the plugin rules re-derived in the probe, with 0 mismatches. The rules are desaturate,
  Overlay, alpha weight and the colour map. Set A is Scale 120, Roughness 0.6, seed 77, colour. Set B is Scale 40,
  Roughness 0.8, seed 200, Black and White.
  - Cloud map: the clouds themselves cannot be re-derived in the probe. The probe measures them by running the
    effect on an all-transparent layer, where the output is the cloud map. The compositing and colour stages are
    checked against that measured map.
  - Sample: opaque (10,10) with source 224,116,64 and cloud 175 gives 185,99,0. Transparent (700,10) with
    cloud 132 gives 132,0,0.
- Sets A and B differ in 476422 pixels. Running A twice gives identical output.
- Selection 53,41 202x117: 0 changed pixels outside. The corner pixels (53,41) and (254,157) match the rules.
  The pixels just outside, (52,41), (53,40), (255,157) and (254,158), are unchanged. Undo restores the original.
- Cancel: no history entry, original pixels restored, values not remembered.

## Limitations and inferences

- **Clouds stage (inferred)**: the plugin calls Paint.NET's own CloudsEffect with the palette colours. The
  decompiled plugin gives the Scale, Power and Seed values but no colours. This port uses the project's existing
  Clouds (black to white, opaque), which is the only reading that fits the plugin's grayscale-based colour map. The
  clouds pattern for a given seed will therefore not be pixel-identical to Paint.NET's.
- **Overlay rounding (inferred)**: the Overlay integer rounding and the alpha weighting are not verifiable from the
  decompiled plugin, which calls Paint.NET's `OverlayBlendOp`. Fully opaque and fully transparent pixels follow the
  formulas above. Results for half-transparent pixels may differ by 1 from Paint.NET.
- **Randomize (inferred)**: the plugin uses an `IncrementButton` labelled "Randomize" on the seed. This port picks a
  random seed in 0..255 on each press (this is my reading). The seed is not shown, as in the plugin. The probe
  fixes `Math.random` to get a repeatable seed.
- The plugin's help window (`FireHelp.rtz`) and its window title ("BoltBait's Fire Effect v4.6") are not ported.
  The dialog title is "Flames".

## What to check

Effects > Render > Flames. The dialog shows Scale / Roughness 100 and a 0.5 slider, a Randomize button and a
Black and White checkbox.
- Pressing Randomize changes the pattern in the preview each time.
- Black and White gives gray output.
- On a layer with transparent areas, those areas fill with flame-coloured clouds.
- With a selection, only the selection changes.
- OK adds one "Flames" history entry; Cancel adds none.

Pending: the supervisor's `verify.py --profile smoke`.
