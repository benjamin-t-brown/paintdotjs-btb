# bb-hue-saturation-plus-001: Hue/Saturation+ adjustment

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`: new `hueSaturationPlusEffect` definition (icon
  `bb_hue_saturation_plus_effect.png`) and static helpers `hueSaturationPlus`, `hueSaturationLightness`, `rgbToHsv`,
  `hsvToRgb`. The existing `hueAndSaturationAdjustment` is untouched and stays a separate menu entry.
- `js/src/interface/panel/header/main/menu/AdjustmentsMenu.js`: `hueSaturationPlusEffect` added after Hue / Saturation;
  `ICON_KEYS` points it at `bb_hue_saturation_plus_effect`.
- `assets/lang/en.json`: `hueSaturationPlusEffect.name` = "Hue/Saturation+".
- `NOTICE.md`: one line crediting BoltBait (HueSatPlus plugin).
- `tests/smoke/bb-hue-saturation-plus-001.cjs`: new probe.
- No `js/src` files added, so `gen-imports` and `headers` were not needed. `EffectConfigDialog.js` and the CSS needed
  no change (checkboxes, `readOnlyUnless` and the `hue`, `hue-shift`, `saturation`, `saturation-adjustment`,
  `lightness`, `alpha` slider tracks already exist).

Production call path: Adjustments menu (`AdjustmentsMenu.ADJUSTMENTS` / `createAdjustment`) -> action
`adjustment.hueSaturationPlusEffect` (registered by `ActionRegistry` from `BitmapEffectEngine.DEFINITIONS`) -> generic
effect dialog built from the definition's `controls` (`EffectConfigDialog`) -> `BitmapEffectEngine.apply` -> per-pixel
`transform` -> `hueSaturationPlus` (selection mask applied in `apply`).

## Port (reference/decompiled/HueSatPlus/HueSatPlusEffect/HueSatPlusEffectPlugin.cs)

Controls, in plugin order, with its defaults and ranges:

| Plugin | Label | Range / default |
| --- | --- | --- |
| Amount1 | From Hue | 0..360, 0 |
| Amount2 | To Hue | 0..360, 360 |
| Amount3 | Also select gray pixels (only adjust Lightness/Alpha) | checkbox, on |
| Amount4 | From Saturation | 0..100, 0 |
| Amount5 | To Saturation | 0..100, 100 |
| Amount6 | Hue Adjustment | -180..180, 0 |
| Amount7 | Saturation Adjustment | -100..100, 0 |
| Amount8 | Lightness Adjustment | -100..100, 0 |
| Amount9 | Alpha Adjustment | -100..100, 0 |
| Amount10 | Preview original image | checkbox, off; when on, Amount1..9 are read-only |

Render, per pixel (all from the plugin source):

- Preview original: pixel copied unchanged.
- If From Hue > To Hue the two are swapped and the band is inverted (that is how the hue wrap works: From 340 To 10
  selects hue > 340 or < 10). Same for saturation.
- Non-gray pixel (R, G, B not all equal): adjusted only if A > 0 and hue is in the band (inclusive) and saturation is in
  the band (inclusive), using the integer HSV hue and saturation of the source pixel. The adjustment is
  `HueSaturationLightness(hue, saturation + 100, lightness)`; the alpha is then adjusted.
- Gray pixel: adjusted only if A > 0 and the checkbox is on, with `HueSaturationLightness(0, 100, lightness)` and the same
  alpha adjustment. The hue and saturation sliders do not affect gray.
- Alpha: negative `A + A * amount / 100`, positive `A + (255 - A) * amount / 100`, truncated to a byte. Unselected pixels
  and A = 0 pixels keep their alpha.

Inferred, not observed in the plugin: the plugin calls Paint.NET's `HueSaturationLightness` and `HsvColor`, which are not
in the decompile. I wrote them from my memory of Paint.NET 3.36.7's `UnaryPixelOps.HueSaturationLightness`,
`RgbColor.ToHsv` and `HsvColor.ToRgb` (the version this project ports), and had no source for them to check against.
Pieces I am relying on:
integer hue 0..359 and saturation/value 0..100, each truncated; saturation by scaling the distance from the byte intensity
`(7471*B + 38470*G + 19595*R) >> 16` by `satDelta*1024/100` in 1024ths; hue added and wrapped into 0..360 (360 is kept and
renders as 0); lightness as a blend with white or black over 256 with weight `|lightness|*255/100`. One visible
consequence: the HSV round trip quantizes, so a selected gray 128 becomes 127. If Paint.NET 5's operators differ (for
example, a floating-point HSV), pixel values will differ by a few levels. I have no 5.x source to check that.

## Probe and evidence

- `node tools/agent_control/smoke.cjs --probe tests/smoke/bb-hue-saturation-plus-001.cjs --out build/bb-hue-saturation-plus-001/probe`: PASS (observed).
- Artifacts: `build/bb-hue-saturation-plus-001/probe/bb-hue-saturation-plus-001/` (`console.log` with every measured patch
  value, 24 screenshots). Screenshot names repeat for the +/- cases: `17`/`18` are lightness +50/-50, `20`/`21` alpha
  +50/-50, `19` saturation -100.
- Level: real mouse clicks open the menu and entry, tick the checkboxes and press OK/Cancel. Slider values are typed into
  the number inputs with `page.fill`. Pixels, history and the selection are driven and read through the app API.
- Fixture: 800x600 ramp background plus ten 40x40 patches: red, orange (255,128,0), green, blue, 255,0,40 (hue 350),
  gray 128, pale 200,155,155 (saturation 22), translucent blue (alpha 128), translucent gray, and a transparent red.
- Checked:
  - One Hue/Saturation+ entry, `bb_hue_saturation_plus_effect.png` loads, Hue / Saturation and the other adjustments are still listed.
  - Dialog: the ten controls with the labels, ranges, defaults and slider tracks in the table above. Ticking Preview original
    image disables the other nine controls; clearing it enables them again.
  - Cancel after a preview adds no history entry and restores every pixel. The live preview rendered in 414 ms (800x600).
  - 19 committed cases, each adds exactly one history entry, matches an in-probe per-pixel model on all 480,000 pixels, matches
    hand-worked patch values (the working is in the probe's comments), and Undo restores the original. Strict cases also assert that
    every unselected patch is untouched.
  - Band boundaries, from the observed log: hue band 30..30 changes only orange (hue 30); 31..360 leaves orange alone and changes green, blue
    and the hue-350 patch; 0..29 changes red and pale (hue 0) but not orange. Saturation 22..22 changes only pale; 23..100 leaves pale alone; 0..21
    changes nothing. Inverted bands (140..100, 100..23) select everything outside. Hue wrap: From 340 To 10 changes red, pale and the
    hue-350 patch, not orange, green or blue.
  - Hue wrap in the rotation: blue (240) +120 = 360 gives red; 350 +120 gives 110 -> (42,255,0); orange +120 -> (0,255,127).
  - Gray: with the checkbox off gray stays 128; on, a band that selects no color still changes gray to 127 and the hue/saturation
    sliders do nothing to it; lightness +50 -> 190, -50 -> 63.
  - Alpha: translucent blue 128 -> 191 (+50) and 64 (-50); opaque 255 -> 127 (-50); a transparent pixel stays transparent;
    a pixel outside the band keeps its alpha.
  - Ticking Preview original image in an open dialog shows the original; clearing it brings the effect back. Redo reapplies.
  - Selection (rect 30,20 200x60): zero wrong pixels inside and outside across the whole image.
- `npm run lint`, `npx webpack --config webpack.config.js` and `verify.py --profile quick` pass (observed).
  `verify.py --profile smoke` is pending; the supervisor runs it.

## Limitations and decisions

- The plugin's `--Select your conditions above then adjust below--` description (on To Saturation) is not shown. The generic dialog has
  no description line and I did not add one, to stay inside the task's file list.
- The plugin's From/To Hue sliders show a hue gradient and saturation sliders a saturation gradient; I reused the existing CSS tracks
  (`hue`, `hue-shift`, `saturation`, `saturation-adjustment`, `lightness`, `alpha`) and did not match the plugin's exact colors.
- The checkbox for gray has no separate label in the plugin; the text I show is its description.
- The probe's per-pixel model was written by me, so it is independent of the production code but not of my reading of the
  plugin. The hand-worked patch values are the check against that reading.
- Translucent pixels are compared within 2 levels (canvas premultiplied storage); alpha and opaque pixels are exact.
  A pixel with alpha 0 cannot carry a color on the canvas, so the "A > 0" gate is only checked as "stays alpha 0".
- Selection edges: only a rectangle was tested. Antialiased edges blend by coverage in `apply`, as for every adjustment.
- The old Hue / Saturation action and its shortcuts are unchanged. No shortcut was added for the new entry.

## What to check

Adjustments > Hue/Saturation+ (new entry under Hue / Saturation, with the BoltBait icon). The dialog lists From/To Hue,
the gray checkbox, From/To Saturation, Hue/Saturation/Lightness/Alpha Adjustment and Preview original image. Set Hue Adjustment
to 120: red becomes green, green becomes blue, blue becomes red; mid grays shift by one level (128 -> 127). Narrow From/To Hue to
around green: only greens change. Swap From and To: everything except that band changes. Untick the gray checkbox: gray pixels are
left alone. Move Alpha Adjustment: only selected, non-transparent pixels change alpha. Tick Preview original image: the canvas shows
the original and the other controls are disabled. OK adds one history entry, Undo restores the image, Cancel leaves everything
unchanged. With a selection, only the selection changes.
