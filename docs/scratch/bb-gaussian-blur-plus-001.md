# bb-gaussian-blur-plus-001: Gaussian Blur+ (Effects > Blurs)

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`
  - New effect definition `gaussianBlurPlusEffect` (icon `bb_gaussian_blur_plus_effect.png`) with the plugin's
    controls: Radius 0..100 = 2; checkboxes Red, Green, Blue, Alpha (on), Use most opaque alpha (off);
    Blending Mode list = Normal. The list is built from `LayerProperties.BLEND_MODES` (14 modes).
  - `gaussianBlurPlus()`: the plugin's render path (`GaussianBlurPlusEffectPlugin.Render`).
  - `layerBlendChannel()`: per-channel layer blend formulas for the 14 modes.
  - `nativeGaussianBlur()`: one-line fix, `imageSmoothingEnabled = false` for the border padding strips (see below).
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`: the id is added to the Blurs category.
- `assets/lang/en.json`: `gaussianBlurPlusEffect.name` = "Gaussian Blur+".
- `NOTICE.md`: credit line for BoltBait (GaussianBlurPlus plugin).
- `tests/smoke/bb-gaussian-blur-plus-001.cjs`: the probe.

## Production call path

Effects menu > Blurs > Gaussian Blur+ (`EffectsMenu.CATEGORIES.blurring`) opens `EffectConfigDialog` for
`BitmapEffectEngine.EFFECTS.gaussianBlurPlusEffect`. The preview and OK call `BitmapEffectEngine.apply()`, which calls
`definition.apply` (`gaussianBlurPlus`), then `maskResult()` for the selection, and the action commits one history entry.

Render rule (from the decompiled plugin):
1. Gaussian Blur with the Radius runs on the source (existing `gaussianBlur`, sigma = Radius / 3).
2. Per pixel of the selection bounds (or the whole image), starting from the blurred pixel:
   unchecked R / G / B / A are copied back from the source; "Use most opaque alpha" takes max(blurred A, source A).
3. The pixel is blended with the chosen mode, source = lower layer, processed pixel = upper layer, at full opacity.
   Alpha is lower-only + upper (integer math, same as the Dream and Remove Dust ports).

## Edge treatment

The plugin's Gaussian Blur reads the whole source surface, so selected pixels next to the selection edge are blurred
with outside neighbors. Image borders use replicated edge pixels (the app's Gaussian Blur convention).

**Change to shared code:** the existing `nativeGaussianBlur` padded the border with strips stretched 1 -> padding pixels
with image smoothing on, which mixed the neighbor pixel into the padding. Measured before the fix (Radius 3, corner
impulse 220 on background 20): corner pixel R = 97 against 115.6 from the replicate model (right edge 70 vs 73).
After: 118 and 76 (model 115.6 / 73.0). This changes only the outermost few pixels of every effect that uses
`gaussianBlur` (Gaussian Blur, Dream, Sketch Blur and others) and makes them closer to a true replicated border.
All 20 smoke probes pass with it. Revert that one line if the previous border is wanted.

## Probe and evidence

`tests/smoke/bb-gaussian-blur-plus-001.cjs`, level: real clicks for menu, checkboxes and OK / Cancel; typed Radius;
`page.selectOption` for the list; pixels and history through the app API.
Artifacts: `build/bb-gaussian-blur-plus-001/run2/` (probe alone, screenshots and `console.log`),
`build/bb-gaussian-blur-plus-001/full/` (all probes). `run1/` is the first, failing run kept for the before numbers.

Fixture (800x600): opaque background rows with a color impulse at (200,100), a corner impulse (0,0) and a right edge
impulse; a transparent area with an alpha ramp (0..255) and an isolated half transparent pixel.
Expected values come from a separable Gaussian model in the probe (pixel-integrated weights, replicated border), not
from the production code.

Measured (observed):
- Menu: Blurs lists Gaussian Blur+ with the icon loaded; the other Blurs entries remain. Dialog: Radius 0..100 step 1
  default 2; Red, Green, Blue, Alpha checked; Use most opaque alpha unchecked; Blending Mode = Normal with 14 choices.
- Impulse peak (52,66,79) vs model (49.3,63.5,77.6); worst deviation over the 5x5 neighborhood 2.67 levels.
- Corner (0,0): 118,118,119 vs replicate model 115.6,116.5,117.4 (an ignore-outside border would give 81,89,97).
- Green off: Green unchanged on all opaque pixels; Red, Blue, Alpha identical to the all-channel result.
  Red and Blue off: the same for the other channels.
- Alpha ramp: with Alpha on, alpha follows blur + blend within 0 levels; pixel x=356 (source alpha 0) becomes 76
  (model 78.6). With Alpha off, every ramp pixel has alpha a + a(255-a)/255 exactly and x=356 stays 0,0,0,0.
- Use most opaque alpha: the isolated alpha-128 pixel becomes 192 exactly (138 without the option).
- Blending modes Multiply, Glow, Difference, Darken equal blend(source, blurred) within 1 level on the opaque area
  (largest deviation 0, 0.92, 0, 0).
- Selection [201,231) x [90,110): nothing outside changed; inside equals the whole-image result; pixel x=201 is
  blurred using the impulse at x=200 outside the selection, x=200 keeps the source.
- OK adds one history entry per run; undo restores the original; Cancel adds none and restores the pixels.

## Left out / limitations

- The blend mode list is the app's 14 layer blend modes. Paint.NET 5.x may offer more; the plugin uses its whole list.
- The blur is the app's existing Gaussian Blur (Chromium canvas filter, sigma = Radius / 3), not Paint.NET 5's own
  implementation; the probe tolerances (6 levels on colors, 3 on alpha) reflect that. I could not compare with real
  Paint.NET output.
- Blend formulas for Reflect, Glow, Negation, Xor follow `Surface.blendLayerChannel`; Color Burn, Color Dodge, Overlay,
  Screen are the standard formulas with integer rounding and may differ from Paint.NET by 1. Only Multiply, Glow,
  Difference and Darken are checked in the probe (inferred, not verified against Paint.NET for the rest).
- Rows within a few pixels of a transparent area: the blurred alpha is below 255 there, so the blend mixes colors by
  alpha; the blend probe compares only rows away from that boundary.
- The plugin's help window is not ported. Labels are plain strings like the other plugin ports (only the effect name is in `en.json`).
- `verify.py --profile smoke` is pending (run by the supervisor).

## What to check

Effects > Blurs > Gaussian Blur+: the dialog shows Radius (default 2), Red / Green / Blue / Alpha checked,
Use most opaque alpha unchecked, Blending Mode Normal. Uncheck Green and raise Radius on a colored photo: the
preview blurs without changing the green channel. Uncheck Alpha on a layer with soft edges: the edge transparency is
kept. Pick Multiply to darken. With a selection, pixels next to the selection edge blur using the outside neighbors.
Cancel restores the image with no history entry; OK adds a single undoable entry.
