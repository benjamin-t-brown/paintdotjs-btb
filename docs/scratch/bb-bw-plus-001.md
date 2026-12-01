# bb-bw-plus-001: Black and White+ adjustment (R3)

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`
  - New `DEFINITIONS.blackAndWhitePlusEffect` (icon `black_and_white_plus_effect.png`): a method list
    (Paint.NET, Luminosity, Average, Lightness, Maximum, Minimum; default Paint.NET), Brightness / Contrast
    slider (-100..100, default -10) and Contrast slider (-100..100, default 10).
  - New static `blackAndWhitePlus(r, g, b, a, values)`. Ported from
    `reference/decompiled/BandWPlus/BandWPlusEffect/BandWPlusEffectPlugin.cs`: Paint.NET Brightness / Contrast
    first (the existing `brightnessAndContrast`, rounded and clamped to bytes, as Color Balance does), then
    pixels that are not already gray (R, G, B not all equal) become gray by the method:
    - Paint.NET: `trunc(0.299f*R + 0.587f*G + 0.114f*B)`, in 32-bit float (`Math.fround`)
    - Luminosity: same with 0.2126f / 0.7152f / 0.0722f
    - Average: `trunc((R+G+B)/3)`
    - Lightness: `trunc((max+min)/2)`
    - Maximum, Minimum: max, min of R, G, B
    Alpha is kept. `desaturateEffect` is untouched.
- `js/src/interface/panel/header/main/menu/AdjustmentsMenu.js`: `blackAndWhitePlusEffect` listed right after
  `desaturateEffect`.
- `assets/lang/en.json`: `blackAndWhitePlusEffect.name` = "Black and White+".
- `NOTICE.md`: one line under "Third-party effect ports".

Production call path: Adjustments menu click -> `AdjustmentsMenu.createAdjustment` ->
`ActionRegistry` action `adjustment.blackAndWhitePlusEffect` (registered from `BitmapEffectEngine.DEFINITIONS`)
-> `BitmapEffectAction.performAction` -> `EffectConfigDialog.open` -> `BitmapEffectEngine.apply`
(selection mask handled there) -> `blackAndWhitePlus`.

## Decisions and deviations

- The plugin leaves the method list and the contrast slider unlabelled. The method list has no label here; the
  contrast slider is labelled "Contrast", as Color Balance does for its fifth slider. The first slider uses the
  plugin's "Brightness / Contrast". Method names are the plugin's ("Paint.NET Method", ...).
- Brightness / Contrast is the repo's existing float port, not Paint.NET's integer table. The probe tolerates 1
  on the brightness/contrast cases. At 0 / 0 the step is exact.
- No new `js/src` file, so `gen-imports` was not needed.

## Probe

`tests/smoke/bb-bw-plus-001.cjs`, run with
`node tools/agent_control/smoke.cjs --probe tests/smoke/bb-bw-plus-001.cjs --out build/bb-bw-plus-001/run`:
PASS. Artifacts: `build/bb-bw-plus-001/run/bb-bw-plus-001/` (`console.log`, `01-adjustments-menu.png`,
`02-dialog.png`, `03-paintnet-method.png`).

Level: real mouse clicks for the menu, entry, OK and Cancel; real `selectOption` / `fill` input for the dialog
controls. Pixels, selections and history are prepared and read through the app API.

Observed:
- Menu: "Auto-Level | Black and White | Black and White+ | Brightness / Contrast | ...", icon loads.
- Dialog: six method labels, default Paint.NET; sliders -100..100 with defaults -10 and 10.
- Hard-coded gray values for known pixels (200,100,50), (255,0,0), (255,255,255), (128,128,128) at 0 / 0:
  Paint.NET 124,76,255,128; Luminosity 117,54,255,128; Average 116,85,255,128; Lightness 125,127,255,128;
  Maximum 200,255,255,128; Minimum 50,0,255,128. All six matched, and the whole 800x600 image matched the
  probe's own formula exactly for each method.
- Defaults (-10 / 10) and Lightness with 25 / -30 match within 1; a rectangular selection changes only the
  selection.
- Each apply added exactly one history entry; undo restored the original pixels every time; Cancel after a
  preview added nothing and restored pixels.
- Existing Black and White: one history entry and `round(0.299R + 0.587G + 0.114B)` on every pixel, as before.

Other checks run: `npm run lint`, `npm run check-headers`, `npx webpack --config webpack.config.js`,
`verify.py --profile quick` all passed. `verify.py --profile smoke`: pending (the supervisor runs it).

## Not verified

- No comparison against a real Paint.NET run of the plugin; pixel math was checked against the decompiled source
  by reading it, not by running the DLL.
- Float32 emulation (`Math.fround`) assumes the plugin's `float` arithmetic is not widened to double.

## What to check

Adjustments > Black and White+ (next to Black and White). Pick each method with Brightness / Contrast and
Contrast at 0: a colorful pixel such as (200,100,50) becomes gray 124 (Paint.NET), 117 (Luminosity), 116 (Average),
125 (Lightness), 200 (Maximum), 50 (Minimum). With the defaults (-10 / 10) the result is slightly higher in
contrast than the plain method. With a selection active, only the selection turns gray. Ctrl+Z restores it in
one step. Adjustments > Black and White still gives the same result as before.
