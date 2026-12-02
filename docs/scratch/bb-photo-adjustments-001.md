# bb-photo-adjustments-001: Combined Adjustments (Effects > Photo)

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`
  - new `EFFECTS.photoAdjustmentsEffect` (icon `bb_photo_adjustments_effect.png`), its own id, so it does not share an action
    with the Adjustments `combinedAdjustmentsEffect`;
  - new `photoAdjustments()` (render loop), `photoShadowContext()` and `photoShadowChannel()` (the plugin's shadow recovery).
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`: `photoAdjustmentsEffect` added to the `photo` category.
- `assets/lang/en.json`: `photoAdjustmentsEffect.name` = "Combined Adjustments".
- `NOTICE.md`: one line crediting BoltBait (PhotoAdjustments plugin).
- `tests/smoke/bb-photo-adjustments-001.cjs`: new probe.
- `EffectConfigDialog.js` needed no change (range rows, checkbox, `readOnlyUnless` and the `lightness`, `contrast`, `temperature`,
  `tint` and `saturation-adjustment` slider tracks already exist). No `js/src` file added, so no `gen-imports` / `headers` run.
- Icon: the prepared `assets/icons/bb_photo_adjustments_effect.png`, not modified.

Production call path: Effects menu (`EffectsMenu.CATEGORIES.photo`) -> action `menu.effects.photoAdjustmentsEffect`
(`ActionRegistry` registers every `BitmapEffectEngine.EFFECTS` entry) -> `EffectConfigDialog` built from the definition's controls
-> `BitmapEffectEngine.apply()` -> `definition.apply` -> `photoAdjustments()` -> `maskResult()` restores pixels outside the selection
-> one history entry on OK.

## Port (reference/decompiled/PhotoAdjustments/PhotoAdjustmentsEffect/PhotoAdjEffectPlugin.cs)

Controls, in plugin order (property collection values):

| Plugin | Label | Range / default |
| --- | --- | --- |
| Amount1 | Shadow Recovery | 0..200, 100 |
| Amount2 | Brightness | -100..100, 0 |
| Amount3 | Contrast | -100..100, 0 |
| Amount4 | Temperature | -20..20, 0 |
| Amount5 | Tint | -20..20, 0 |
| Amount6 | Saturation | -100..100, 0 |
| Amount7 | Final Multiply Adjustment | 0..100, 0 |
| Amount8 | Preview original image | checkbox, off; when on, Amount1..7 are read-only |

Render, per pixel of the render rectangle (selection bounds, or the whole image):

1. Gaussian Blur radius 12 of the source (the project's `gaussianBlur()`, as Dream, Gaussian Blur+ and Landscape use it).
2. Shadow recovery from the source pixel and the blurred pixel (the plugin's `num..num72` locals, 32-bit float with `Math.fround` after
   every operation). Constants in the plugin: shadow strength `Amount1/100`, highlight and blend terms 0, detail 0.2, limit
   (7.5 + 1) / 3. `Amount1 = 0` is "off" in the plugin's own terms (`num37 = 0`), and with it the stage returns the source colors.
   0 / 0 gives NaN, which C# `Clamp2Byte` casts to 0; the port does the same. Alpha is the source alpha.
3. Temperature (R + T, B - T) and Tint (G + Tint), clamped to bytes.
4. Hue/Saturation with saturation `100 + Saturation`, always applied, as in the plugin (existing `hueSaturationLightness()`).
   Unlike Adjustments > Combined Adjustments, this one is not skipped at the neutral setting, because the plugin always runs it
   (Saturation 0 still goes through the integer HSV round trip: gray 143 -> 142).
5. Multiply of the pixel with itself, alpha `trunc(Final Multiply * 255 / 100)` (existing `blendPixelInto("multiply", ...)`, the
   straight-color integer blend used by Landscape).
6. Brightness / Contrast over the finished rectangle (existing `integerBrightnessAndContrast()` from Combined Adjustments: the same
   Paint.NET stage, integer intensity and truncating division). Preview original image skips all of this and copies the source.

Helpers reused: Brightness / Contrast (integer) and Hue/Saturation from the Adjustments Combined Adjustments port, the blend helper
from Landscape. Not reused: the Adjustments sepia, gray methods and invert (this plugin has none of those stages).

## Selection boundary (source-defined)

The plugin renders the blur and the pixel loop over the rectangle it is handed (the selection bounds). The blur reads the whole source
surface, so pixels near the selection edge are blurred with outside neighbours; nothing else in the math depends on the bounds
(unlike Landscape there is no horizon or gradient). Pixels outside the selection stay as they were. The probe checks both: inside
matches a whole-image blur model, a blur that only saw the selection would differ, and outside pixels are untouched.

## Probe and artifacts

`node tools/agent_control/smoke.cjs --probe tests/smoke/bb-photo-adjustments-001.cjs --out build/bb-photo-adjustments-001/probe` -> PASS (observed).
Artifacts: `build/bb-photo-adjustments-001/probe/bb-photo-adjustments-001/` (`console.log` with the measured values, 9 screenshots).
`failure.png` in that folder is left from my first run (a probe bug in `readDialog` for the Adjustments dialog's list, fixed); I could not
delete it. The final run passed.

Level of each check:

- Real mouse input: the Adjustments menu and its Combined Adjustments entry, Effects > Photo and its entry, the Preview original image
  checkbox, OK and Cancel. Real DOM input: the seven number inputs are filled with `page.fill`. Menu texts, icon load, dialog labels,
  min/max/step, slider tracks, defaults and disabled state are read from the real DOM.
- App API (`page.evaluate`): fixture, selection, pixels, history stack, undo/redo.

Fixture: 800x600 textured background, flat gray 128 (x100..199, y100..199), flat 200,100,50 (x300..399, y100..199), an edge fixture
(x440..759, y300..449: saturated 180,60,40 on the left, midtone 120,125,130 on the right), a half transparent and a fully transparent patch.

Measured (from `console.log`):

- Both entries: Adjustments has exactly one `adjustment.combinedAdjustmentsEffect` (icon `bb_combined_adjustments_effect.png`) and opens the
  dialog whose first row is "Brightness / Contrast" with one list; Photo has one `menu.effects.photoAdjustmentsEffect`
  (icon `bb_photo_adjustments_effect.png`) and opens the dialog whose first row is "Shadow Recovery", no list, eight rows. The other Photo
  entries (Glow, Landscape, Red Eye Removal, Remove Dust, Sharpen, Soften Portrait, Straighten, Vignette, Vignette+) are still there.
- Dialog: labels, ranges, steps and defaults as in the table; ticking Preview original image disables the seven sliders, unticking enables them.
- Cancel after typing the mixed values: no history entry, 0 bytes differ from the original.
- Defaults, whole image: 0 mismatches against the model on 480000 pixels (478400 changed); one history entry; undo restores 0 bytes
  difference; redo matches again.
- Hand worked samples (arithmetic in the probe comments):
  - defaults, gray 128 -> 142,142,142 (observed 142,142,142,255);
  - Shadow 0, Brightness 20, Temperature 10, Tint -5, Saturation 0, Final Multiply 100: (200,100,50) -> 191,55,27 (observed 191,55,27,255).
- Mixed non-default values (Shadow 150, Brightness -10, Contrast 30, Temperature -8, Tint 6, Saturation 40, Final Multiply 60): 0 mismatches
  over 480000 pixels, one history entry.
- Stage order: on the edge fixture region (160x110) the same model with Brightness/Contrast moved before the multiply, or with
  Temperature/Tint moved after Saturation, disagrees with the production pixels on 17600 pixels each (asserted > 1000). So reordering
  those stages in production would fail the probe. This checks the production order against the model; it does not run a reordered build.
  Edge samples: left 197,26,9; right 70,98,109; at the edge 188,21,5 / 74,103,114.
- Selection [100,400) x [80,260), mixed values: 0 mismatches inside and outside; 54000 pixels changed; eight sampled outside pixels
  (including the neighbours of the corners) are unchanged and the four corner pixels changed; one history entry; undo restores 0 bytes difference.
- Preview original image: commits one history entry and leaves 0 bytes different.

## Other checks

- `npm run lint`, `npx webpack --config webpack.config.js`, `npm run check-headers` and `verify.py --profile quick`: pass (observed).
- `verify.py --profile smoke`: pending, the supervisor runs it.

## Limitations and inferences

- The probe's model is my own transcription of the plugin's `Render`, so it is independent of the production code but not of my reading
  of the C#. The two hand samples are the check against transcription mistakes.
- Paint.NET's own Gaussian Blur, Brightness/Contrast and Hue/Saturation are not in the decompile. The blur is the project's `gaussianBlur()`
  (sigma = radius / 3 through the canvas blur), which may be narrower than Paint.NET's radius 12 blur; the shadow recovery reads the blur,
  so real Paint.NET output near edges can differ by a few levels. Brightness/Contrast and Hue/Saturation are the Combined Adjustments
  port's versions, written from memory of Paint.NET 3.36.7 (see that report); not checked against Paint.NET 5.
- The plugin's unsafe cast of NaN/Infinity to byte is assumed to give 0 (NaN) and 255 (> 255), as on current .NET; seen only where a source
  or blurred channel is 0.
- Partly transparent pixels are compared with +-2 in the probe because the canvas stores premultiplied pixels; opaque pixels are exact.
- Only a rectangular selection was tested. Antialiased edges blend by coverage in `maskResult()`, as for every effect.
- Not ported: the plugin's help window and the title "BoltBait's Photo Adjustments v4.6"; the slider gradient colors are the project's
  existing tracks (`lightness`, `contrast`, `temperature`, `tint`, `saturation-adjustment`), not the plugin's exact colors. Shadow Recovery
  and Final Multiply Adjustment have the default track.
- The dialog remembers the last confirmed values across openings (existing behaviour).
- No shortcut added; other menu entries, actions and shortcuts untouched.

## What to check

Effects > Photo > Combined Adjustments (icon next to the name; the Adjustments menu still has its own, different Combined Adjustments with
a mode list). The dialog has Shadow Recovery (0..200, 100), Brightness, Contrast, Temperature (-20..20), Tint (-20..20), Saturation,
Final Multiply Adjustment (0..100) and Preview original image. On a photo with dark areas, Shadow Recovery 100 lifts shadows and
darker midtones; 0 leaves the colors alone (the other sliders still apply). Temperature up warms (more red, less blue), Tint up adds
green. Final Multiply Adjustment darkens and deepens the result. Tick Preview original image: the seven sliders grey out and the canvas
shows the original. OK adds one history entry, Ctrl+Z restores the image, Cancel adds nothing. With a rectangle selected only the
selection changes, and its edge shows no seam from the blur. Gray 128 at the default settings should read 142,142,142. This was observed
in the probe, not inferred.
