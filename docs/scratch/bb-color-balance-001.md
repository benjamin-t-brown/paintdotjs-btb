# bb-color-balance-001: Color Balance adjustment

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`
  - New `colorBalanceEffect` definition (five ranges, -100..100, default 0: `cyanRed`, `magentaGreen`,
    `yellowBlue`, `brightness`, `contrast`).
  - The inline Brightness / Contrast pixel math was moved unchanged into `static brightnessAndContrast(...)`.
    The existing `brightnessAndContrastAdjustment` now calls it, so Color Balance reuses it.
- `js/src/interface/panel/header/main/menu/AdjustmentsMenu.js`: `colorBalanceEffect` added after Brightness / Contrast.
- `assets/lang/en.json`: `colorBalanceEffect.name = "Color Balance"`. Slider labels are literals, as with Transparency.
- `NOTICE.md`: one line under "Third-party effect ports".
- `tests/smoke/bb-color-balance-001.cjs`: new probe.

Production call path: Adjustments menu (`AdjustmentsMenu.ADJUSTMENTS`) -> action `adjustment.colorBalanceEffect`
-> generic effect config dialog built from `DEFINITIONS.colorBalanceEffect.controls` -> `BitmapEffectEngine.apply`
(per-pixel `transform`, selection mask applied there). Icon: `assets/icons/color_balance_effect.png`.

## Port (reference/decompiled/ColorBalance/.../ColorBalanceEffectPlugin.cs, Render)

1. Paint.NET Brightness / Contrast runs first with Amount4 = brightness and Amount5 = contrast. The plugin
   leaves the fifth control's label empty; it is the contrast.
2. Then, per pixel: `r += A1; g -= A1/2; b -= A1/2; g += A2; r -= A2/2; b -= A2/2; b += A3; r -= A3/2; g -= A3/2`.
   The halves are C# integer divisions, so I used `Math.trunc`. The result is clamped to 0..255 and alpha is unchanged.

## Probe and evidence

- `node tools/agent_control/smoke.cjs --probe tests/smoke/bb-color-balance-001.cjs --out build/bb-color-balance-001/probe`: PASS.
- Artifacts: `build/bb-color-balance-001/probe/bb-color-balance-001/` (`console.log`, 4 screenshots).
- Level: real mouse clicks open the menu and entry and press OK/Cancel. Slider values are typed into the number
  inputs with `page.fill`. History, pixels and selection are driven and read through the app API.
- Checked:
  - The menu entry and icon load, and the other adjustments are still listed.
  - The dialog has 5 rows, each -100..100 with default 0.
  - Cancel after a preview adds no history entry and restores the pixels.
  - Defaults leave all pixels unchanged and add 1 history entry.
  - Cyan-Red +40 matches the formula on every pixel with 0 tolerance. At the sample (313,352), 100,150,139 became
    140,130,119, so red rose by exactly 40 and green and blue dropped by 20.
  - Odd values -31/25/-15 match (this covers the truncation).
  - Brightness 20 / Contrast 30 / Cyan-Red 10 match within 1 on every pixel.
  - A selection changes only the selected rectangle.
  - Undo restores the original and redo reapplies it, each with one history entry per apply.
- `npm run lint` and `verify.py --profile quick` pass (observed). `verify.py --profile smoke` is pending; the supervisor runs it.

## Decisions and caveats

- The plugin labels are padded text such as "Cyan      Red", with the end names sitting at the slider ends. This UI has
  one label per row, so I used "Cyan - Red", "Magenta - Green", "Yellow - Blue".
- The plugin's fourth label is "Brightness / Contrast" and its fifth is empty. I kept the fourth literally and
  labelled the fifth "Contrast". This reads a little awkwardly, because the fourth slider is brightness only. If you
  prefer "Brightness" / "Contrast", it is a two-string change in `BitmapEffectEngine.js`.
- The Brightness / Contrast step reuses this app's existing port. It is not independently checked against Paint.NET 5's
  own table-based version; the probe replicates the same formula, with 1 allowed for rounding.
- Gradient slider tracks (optional) were not done.
- No new `js/src` files, so `gen-imports` and `headers` were not needed.

## What to check

Adjustments > Color Balance. Drag Cyan - Red to +40 on a mid-tone image. Red should rise by 40 and green and blue
fall by 20 per pixel. Brightness / Contrast and Contrast should behave like the Brightness / Contrast adjustment.
OK adds one history entry, and Undo restores the image. With a selection, only the selection changes.
