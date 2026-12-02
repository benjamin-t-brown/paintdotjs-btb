# bb-temperature-001: Temperature/Tint adjustment

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`: the existing `temperatureAndTintEffect` definition (same
  action ID, so shortcut overrides still apply) now follows BoltBait's plugin:
  - Temperature -100..100 (default 0), Tint -100..100 (default 0), checkbox "Preview original image" (default off).
  - Pixel math: `R += temperature; B -= temperature; G += tint`, clamped to 0..255, alpha unchanged. With the checkbox
    on, pixels pass through unchanged. The old coefficients (0.8, 0.15, 0.55) were replaced.
  - Slider tracks use the existing `temperature` and `tint` CSS track styles. Icon: `bb_temperature_effect.png`.
- `js/src/interface/panel/header/main/menu/AdjustmentsMenu.js`: the menu icon is derived from the action ID, so I added
  a small `ICON_KEYS` override map (Posterize's special case moved into it) and pointed `temperatureAndTintEffect` at
  `bb_temperature_effect`. There is still one entry, in its old position.
- `assets/lang/en.json`: `temperatureAndTintEffect.name` is now "Temperature/Tint" (was "Temperature / Tint").
- `NOTICE.md`: one line crediting BoltBait.
- `tests/smoke/bb-temperature-001.cjs`: new probe.

Production call path: Adjustments menu (`AdjustmentsMenu.ADJUSTMENTS` / `createAdjustment`) -> action
`adjustment.temperatureAndTintEffect` -> generic effect dialog built from `DEFINITIONS.temperatureAndTintEffect.controls`
(`EffectConfigDialog`) -> `BitmapEffectEngine.apply` (per-pixel `transform`, selection mask applied there).
`EffectConfigDialog.js` needed no change: it already renders checkboxes and track styles.

## Port (reference/decompiled/Temperature/TemperatureEffect/TemperatureEffectPlugin.cs)

Defaults and ranges: `Int32Property(Amount1, 0, -100, 100)`, `Int32Property(Amount2, 0, -100, 100)`,
`BooleanProperty(Amount3, false)`. Render copies the source pixel and, when Amount3 is false, applies the shifts above
through `Clamp2Byte`. The plugin's own window title is "BoltBait's Temperature/Tint v4.6"; I kept the effect name as the
dialog title, as the other ports do.

## Probe and evidence

- `node tools/agent_control/smoke.cjs --probe tests/smoke/bb-temperature-001.cjs --out build/bb-temperature-001/probe`: PASS (observed).
- Artifacts: `build/bb-temperature-001/probe/bb-temperature-001/` (`console.log` with the measured patch values, 12 screenshots).
- Level: real mouse clicks open the menu and entry, tick the checkbox and press OK/Cancel. Slider values are typed into
  the number inputs with `page.fill`. History, selection and pixels are driven and read through the app API.
- Checked:
  - Exactly one Temperature/Tint entry, the `bb_temperature_effect.png` icon loads, other adjustments still listed.
  - Dialog: Temperature and Tint (-100..100, default 0), then "Preview original image" (unchecked). Temperature and tint track classes present.
  - Cancel after a preview adds no history entry and restores every pixel.
  - Each case commits one history entry, matches the Render loop on every pixel (800x600), and undo restores the original.
    The gray (128,128,128) and saturated (240,20,250) patches match hand-computed values:

    | case | gray | saturated |
    | --- | --- | --- |
    | neutral 0/0 | 128,128,128 | 240,20,250 |
    | warm +40 | 168,128,88 | 255,20,210 |
    | cool -40 | 88,128,168 | 200,20,255 |
    | tint +30 | 128,158,128 | 240,50,250 |
    | tint -30 | 128,98,128 | 240,0,250 |
    | +100 / tint -100 | 228,28,28 | 255,0,150 |
    | -100 / tint +100 | 28,228,228 | 140,120,255 |
    | checkbox on (40/30) | 128,128,128 | 240,20,250 |

  - Toggling the checkbox in an open dialog switches the live preview between the original and the effect.
  - Redo reapplies after undo.
  - Selection (rect 30,20 100x60): zero wrong pixels inside and outside across the whole image; edge pixels just outside the rectangle are untouched.
- `npm run lint`, `npx webpack --config webpack.config.js` and `verify.py --profile quick` pass (observed).
  `verify.py --profile smoke` is pending; the supervisor runs it.

## Decisions and caveats

- "Source-defined selection boundary": the plugin renders over the selection's ROIs, which paint.js models as the
  selection mask in `apply`. The probe uses a rectangle. Non-rectangular and antialiased edges blend by mask coverage, as
  for every built-in adjustment; I did not check them separately.
- The plugin has no checkbox label (the text sits in the description). I show it as a normal checkbox row below the sliders.
- The track gradients come from existing CSS (#6498ff to #ff891e for temperature). The plugin's end colors decode to
  #98baff and #ff890e. I did not change `css/window.css` as it is outside the task's file list.
- The old `assets/icons/temperature_and_tint_effect.png` is left in place, now unused.
- No new `js/src` files, so `gen-imports` and `headers` were not needed.

## What to check

Adjustments > Temperature/Tint (one entry, thermometer icon). Move Temperature right: red rises and blue falls by the
same amount (a mid gray at +40 becomes 168,128,88). Move Tint right: green rises. Tick "Preview original image": the
canvas shows the untouched image. OK adds one history entry, Undo restores the image. Cancel leaves the image and
history unchanged. With a selection, only the selection changes.
