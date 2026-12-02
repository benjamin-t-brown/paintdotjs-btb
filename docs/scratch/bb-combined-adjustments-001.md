# bb-combined-adjustments-001: Combined Adjustments

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`:
  - new `combinedAdjustmentsEffect` definition (icon `bb_combined_adjustments_effect.png`);
  - new static helpers `combinedAdjustments` (the stage pipeline), `integerBrightnessAndContrast`, `paintNetSepia`;
  - `grayByMethod` was extracted from `blackAndWhitePlus` (same formulas, same results; the Black and White+ probe
    still passes) so both effects share the six gray methods.
- `js/src/interface/panel/header/main/menu/AdjustmentsMenu.js`: `combinedAdjustmentsEffect` after Color Balance;
  `ICON_KEYS` maps it to `bb_combined_adjustments_effect`.
- `assets/lang/en.json`: `combinedAdjustmentsEffect.name` = "Combined Adjustments".
- `NOTICE.md`: one line crediting BoltBait (CombinedAdjustments plugin).
- `tests/smoke/bb-combined-adjustments-001.cjs`: new probe.
- No `js/src` file added (no `gen-imports` / `headers` needed). `EffectConfigDialog.js` needed no change: the select,
  checkbox, `readOnlyUnless` and slider-track support already existed.

Production call path: Adjustments menu (`AdjustmentsMenu.ADJUSTMENTS` / `createAdjustment`) -> action
`adjustment.combinedAdjustmentsEffect` (registered from `BitmapEffectEngine.DEFINITIONS`) -> generic effect dialog built from
the definition's `controls` (`EffectConfigDialog`) -> `BitmapEffectEngine.apply` (selection mask applied there) -> per-pixel
`transform` -> `combinedAdjustments`.

## Port (reference/decompiled/CombinedAdjustments/CombinedAdjustmentsEffect/CombinedAdjustmentsEffectPlugin.cs)

Controls, in plugin order:

| Plugin | Label here | Range / default |
| --- | --- | --- |
| Amount1 | Brightness / Contrast | -100..100, 0 |
| Amount2 | Contrast (blank in the plugin) | -100..100, 0 |
| Amount3 | Hue / Saturation / Lightness | -180..180, 0 |
| Amount4 | Saturation (blank in the plugin) | 0..200, 100 |
| Amount5 | Lightness (blank in the plugin) | -100..100, 0 |
| Amount6 | (no label) list | Color (no conversion) (default), Sepia, Black and White (Paint.NET / Luminosity / Average / Lightness / Maximum / Minimum Method) |
| Amount7 | Invert colors | checkbox, off |
| Amount8 | Preview original image | checkbox, off; when on, Amount1..7 are read-only |

Render, per pixel (plugin `Render`): preview original copies the pixel. Otherwise, in this order and byte to byte:
1. Brightness / Contrast (Amount1, Amount2);
2. Hue / Saturation / Lightness (Amount3, Amount4, Amount5);
3. Sepia (mode 1) or, for modes 2..7, a gray method applied only to non-gray pixels (gray pixels keep their value);
4. Invert colors (RGB only). Alpha is never changed.

Gray methods, as in the plugin: Paint.NET `0.299f/0.587f/0.114f` float sum truncated; Luminosity `0.2126f/0.7152f/0.0722f`;
Average `(R+G+B)/3.0` truncated; Lightness `(max+min)/2.0` truncated; Maximum; Minimum.

## Helpers reused or not

- Gray methods: shared (the plugin's formulas equal Black and White+'s, which already mirror the float arithmetic).
- Hue / Saturation / Lightness: reuses `hueSaturationLightness` (the Paint.NET `HueSaturationLightness` operator written for
  Hue/Saturation+), called with the plugin's saturation 0..200 directly.
- Brightness / Contrast: **not** reused. The existing `brightnessAndContrast` rounds a float intensity and divides in floating
  point; Paint.NET's adjustment uses the byte intensity `(7471*B + 38470*G + 19595*R) >> 16` and C# integer division
  (truncating toward zero). The probe has a case that tells them apart (contrast -50 on 200,100,50: integer 202,102,52, float
  201.5/101.5/51.5).
- Sepia: **not** reused. The existing `sepiaEffect` is a color matrix with an intensity slider; the plugin runs Paint.NET's
  `SepiaEffect` (Desaturate, then Level gammas).

## Inferred, not observed

The plugin calls Paint.NET's `BrightnessAndContrastAdjustment`, `HueAndSaturationAdjustment`, `SepiaEffect` and `Invert`; none
is in the decompile. I wrote them from my memory of Paint.NET 3.36.7 (the version this project ports) with no source to check
against:
- Brightness/Contrast: integer shift table as above.
- Hue/Saturation: the same operator as Hue/Saturation+ (integer HSV, saturation scaled in 1024ths around the byte intensity, lightness
  blend over 256). If Paint.NET 5 uses a different (e.g. floating-point) HSV, values differ by a few levels.
- Sepia: Desaturate (byte intensity) then Level gamma 1.2 / 1.0 / 0.8 for blue / green / red,
  `trunc(255 * fround(i/255)^gamma)`. The float32 division matters only for the green channel (gamma 1), where the value can
  land one level low; the probe's hand sample accepts 72 or 73 there (observed: 72).
- Invert: RGB complemented, alpha kept.

Decision (mine, not from the plugin): when hue = 0, saturation = 100 and lightness = 0 the Hue/Saturation stage is skipped. Run
through the integer HSV round trip it would change colors by up to a level or two (gray 128 -> 127) while the user asked for
nothing, so Color mode at defaults would not be a no-op. If the real Paint.NET 5 operator is exact at neutral settings (as I
believe, unverified), this matches it; if it is not, this is the one place the port is more faithful to the user's intent than to
the plugin.

Not ported: the plugin's help window (`OnWindowHelpButtonClicked`, an RTF help page) and the window title string
"BoltBait's Combined Adjustments v1.1"; the slider colors (black-white on brightness / lightness, hue and saturation gradients) reuse
the project's existing `lightness`, `contrast`, `hue-shift` and `saturation` tracks and do not match the plugin's exact colors.

## Probe and evidence

- `node tools/agent_control/smoke.cjs --probe tests/smoke/bb-combined-adjustments-001.cjs --out build/bb-combined-adjustments-001/probe`: PASS (observed).
- Artifacts: `build/bb-combined-adjustments-001/probe/bb-combined-adjustments-001/` (`console.log` with every measured patch value, 17 screenshots).
  Black and White+ regression probe: `build/bb-combined-adjustments-001/bw-regression/` (PASS).
- Level: real mouse clicks open the menu, the entry, tick the checkboxes and press OK/Cancel; slider values are typed into the number
  inputs with `page.fill`; the mode is chosen with `page.selectOption` (a DOM select, not a native popup). Pixels, history and
  selections are driven and read through the app API.
- Fixture: 800x600 ramp plus seven 40x40 patches: red, 200,100,50, gray 128, 40,120,200, a translucent 200,100,50, black, white.
- Checked:
  - One Combined Adjustments entry, `bb_combined_adjustments_effect.png` loads, 17 other adjustments still listed (no entry removed or reordered).
  - Dialog: eight controls with the labels, ranges, defaults and the eight list choices in the table above; Preview original image disables the
    other seven and clearing it enables them.
  - Cancel after a preview (sepia + invert, 472 ms to render 800x600) adds no history entry and restores every pixel.
  - 12 committed cases (defaults, color mode, integer contrast, sepia + invert, six gray methods, lightness + hue + invert, preview
    original), each adds exactly one history entry, matches the in-probe model on all 480,000 pixels, matches hand-worked values and Undo
    restores the original. Redo reapplies.
  - Hand-worked values observed (working is in the probe's comments): color mode B30 C-50 hue+120 on red 56,255,56; contrast -50 on
    200,100,50 gives 202,102,52 and gray 128 gives 127; sepia + invert (brightness 10, saturation 150, lightness +40) on gray 128 gives
    60,72,84; gray methods on 200,100,50 with brightness +10 give 134 / 127 / 126 / 135 / 210 / 60 and leave gray 138 alone; lightness
    method + hue +120 + invert on red gives 128.
  - Stage order: for the color-mode, sepia and lightness cases the probe also computes the result with the stages swapped (Hue/Saturation
    before Brightness/Contrast; Invert before the conversion) and asserts it differs from the observed pixel, so reordering the production
    stages would fail the fixture. This checks the production order against the model; it does not run a reordered production build.
  - Selection (rect 30,20 200x60, sepia + invert and other non-neutral controls): zero wrong pixels inside and outside the whole image; one
    history entry; Undo restores the original.
- `npm run lint`, `npx webpack --config webpack.config.js` and `verify.py --profile quick` pass (observed). `verify.py --profile smoke` is pending; the supervisor runs it.

## Limitations

- The probe's model was written by me, so it is independent of the production code but not of my reading of the plugin or of my memory of
  the Paint.NET operators (see Inferred above). The hand values are the check against transcription mistakes, not against a wrong memory.
- Translucent pixels are compared within 2 levels (canvas premultiplied storage); opaque and alpha values are exact. The translucent patch
  already reads 199,100,50 before any effect, from that storage.
- Selection edges: only a rectangle was tested. Antialiased edges blend by coverage in `apply`, as for every adjustment.
- The mode list has no label, as in the plugin.
- No shortcut was added; Hue / Saturation, Hue/Saturation+, Sepia and the other adjustments are unchanged.

## What to check

Adjustments > Combined Adjustments (new entry after Color Balance, with the BoltBait icon). At the defaults the preview equals the original.
Set Hue / Saturation / Lightness to 120: red becomes green. Choose "Sepia" and tick Invert colors: the image turns to inverted brown tones; with
a gray pixel at 128, brightness 10, saturation 150 and lightness 40 it reads 60,72,84. Pick each "Black and White" method: the image goes gray and
pixels that are already gray do not move. Raise Contrast with Brightness at 0 and compare with Brightness / Contrast: results can differ by a level (this
dialog uses integer rounding). Tick Preview original image: the canvas shows the original and the other seven controls are disabled. OK adds one
history entry, Undo restores the image, Cancel leaves everything unchanged. With a selection only the selection changes.
