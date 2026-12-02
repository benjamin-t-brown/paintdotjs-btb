# bb-hsv-gradients-001: Effects > Render > HSV Gradients

Port of BoltBait's HSV Gradients effect ("Gradient Effect v4.5", `reference/decompiled/HSVGradients/HSVGradientsEffect/GradientEffectEffectPlugin.cs`).

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`
  - `EFFECTS.hsvGradientsEffect` (icon `bb_hsv_gradients_effect.png`): the plugin's controls.
  - `hsvGradients()`: the render path. `evanRgbToHsv()`, `evanHsvToRgb()` and `evanAngle()` are the plugin's own RGB/HSV helpers.
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`: `hsvGradientsEffect` added to the Render group.
- `assets/lang/en.json`: `hsvGradientsEffect.name` = "HSV Gradients".
- `NOTICE.md`: credit line for BoltBait.
- `EffectConfigDialog.js` needed no change; the generic dialog already renders color, range, checkbox, select and read-only gating.

Production call path: Effects menu > Render > "HSV Gradients" (`menu.effects.hsvGradientsEffect`) > `BitmapEffectAction` > `EffectConfigDialog` (live preview) > `BitmapEffectEngine.apply()` > `hsvGradients(source, width, height, values, mask)` > `maskResult()` restores pixels outside the selection > one history entry.

## Controls (from the plugin's property collection)

| Control | Plugin | Here |
|---|---|---|
| From Color / Alpha | color wheel with alpha, default palette primary | color input (default palette primary) + "From Alpha" slider 0..255, default 255 |
| To Color / Alpha | same, default palette secondary | color input (default palette secondary) + "To Alpha" slider 0..255, default 255 |
| Alpha Only | checkbox, off | same |
| Style (unlabelled) | Vertical, Horizontal, Diagonal, Diagnal (other) [sic], Radial Corner, Radial Side, Square, Conical | same names and order, default Vertical |
| Type (unlabelled) | RGB type, HSV (short) type, HSV (long) type | same, default RGB |

The type list is read-only while Alpha Only is on. This is my reading of the plugin's `ReadOnlyBoundToBooleanRule(Amount7, Amount5, false)`, following the precedent in the Photo Adjustments port (rule source true = target read-only). It is functionally sensible, since Alpha Only ignores the type. I inferred it and did not observe the original.

## Render path as ported

- Gradient frame = selection bounds (whole image with no selection). Center = `trunc(size/2) + origin`.
- Per pixel the output alpha is always set from the gradient (the source alpha is replaced). With Alpha Only the colors stay as the source.
- If either end color is gray (R = G = B) the plugin forces RGB interpolation whatever the type; ported.
- RGB: `c + sign * (t * |c2 - c1|)`, truncated to a byte. HSV short and long take the hue the short or long way round, with saturation and value linear. HSV conversion truncates channels like the plugin's `(int)` casts.
- Styles: vertical / horizontal use y or x over the bounds size. Diagonal and Diagnal (other) use half of the integer channel difference along each axis, the other one from the midpoint with x run backward. Radial corner / side use distance over the center-to-corner / smaller center-to-side distance, and the To color (with its alpha) at or beyond that radius. Square uses the smaller of the left/right and top/bottom edge distances over the half extents. Conical uses `|atan2| / 180`.
- Last row / column reaches t = (n-1)/n, not 1, exactly as in the plugin (selection y 100..299: row 299 is t = 0.995, measured (1,0,253)).

## Probe

`tests/smoke/bb-hsv-gradients-001.cjs`, run with `node tools/agent_control/smoke.cjs --probe tests/smoke/bb-hsv-gradients-001.cjs --out build/bb-hsv-gradients-001/run1`: **PASS** (observed). Artifacts: `build/bb-hsv-gradients-001/run1/bb-hsv-gradients-001/` (15 screenshots and `console.log` with the measured samples).

Levels:
- Real mouse input: Effects > Render menu, entry click, OK / Cancel; `page.fill` on the alpha numbers, `page.selectOption` on the lists, clicks on the Alpha Only checkbox.
- DOM event only: the two color inputs (value assignment + `input` event; there is no real-input route for the native color picker).
- Direct method call: `BitmapEffectEngine.apply` in the last block.

Observed UI results (selection x/y 100..299, From red `#ff0000` to To blue `#0000ff`, vertical, so t = (y-100)/200), hand-derived and measured identical:

| t | RGB | HSV short | HSV long |
|---|---|---|---|
| 0 (y=100) | 255,0,0 | 255,0,0 | 255,0,0 |
| .25 (y=150) | 191,0,63 | 255,0,127 | 255,255,0 |
| .5 (y=200) | 127,0,127 | 255,0,255 | 0,255,0 |
| .75 (y=250) | 63,0,191 | 127,0,255 | 0,255,255 |

Also asserted from the UI:
- Menu entry present with the prepared icon loaded; other Render entries (Clouds, Grid / Checkerboard, Polygon / Stars, Dimensions, Flames) still listed.
- Dialog order, labels, ranges, defaults (palette colors, alpha 255, Vertical, RGB); the type list is disabled with Alpha Only on and enabled again after.
- Cancel after a live preview: no history entry, original pixels restored.
- Each of the three runs adds exactly one history entry, exactly the 200x200 selection changes (40,000 pixels), the pixels at x/y 99 and 300 are untouched, and undo restores the original in one step.
- Second style, Radial Side with From alpha 255 to To alpha 0: center (200,200) = opaque red; (250,200) ≈ (127,0,127) alpha 127; (200,101), distance 99, alpha 2..3; (200,100), distance exactly 100, and the corners are alpha 0 (the source's strict `distance < radius`).
- Alpha Only: alpha 127 at t = .5, colors within canvas rounding (measured 114,243,106 vs source 114,242,106; the canvas stores premultiplied pixels, so partial alpha is not exact in the page).
- No selection: row 0 is the From color, row 300 of 600 is the HSV-long midpoint (0,255,0).

Direct calls (not UI) on a 90x70 image with a 64x50 offset mask, from (210,70,30,a240) to (30,140,230,a40) (even channel and alpha differences, no gray): all 8 styles x 3 types compared against a reference written in the probe (different formulation: continuous t, chroma-based HSV conversion). Result: 24/24 combinations, worst difference 1 (truncation order), 0 pixels over 1, 0 changed outside the mask. Also exact: gray start color with HSV (long) equals the RGB result; Alpha Only leaves every color channel byte-identical; the gradient alpha replaces a fully transparent source pixel (255,0,0,200).

## Left out / limitations

- The plugin's color wheels carry alpha; the native color input does not, so each color has a separate alpha slider (same approach as Vignette+). The plugin's help dialog and window title text are not ported.
- Colors are stored straight (non-premultiplied) as everywhere in this project's effects; the original plugin writes Paint.NET surface values directly. Not compared further.
- Degenerate sizes: a 1-pixel-wide or high selection with Radial or Square styles divides by zero as the plugin does (JS gives Infinity/NaN, converted to 0 by the byte cast); not tested.
- `verify.py --profile smoke` is pending (the supervisor runs it). I ran lint, the webpack build and `verify.py --profile quick` (PASS).

## What to check

Effects > Render > HSV Gradients (icon is the prepared HSV gradient icon).
1. Make a rectangular selection, e.g. 200x200 at (100,100). Set From `#ff0000`, To `#0000ff`, Vertical Style. RGB type: the middle row of the selection is purple (127,0,127). HSV (short) type: magenta (255,0,255). HSV (long) type: green (0,255,0).
2. Style Radial Side with To Alpha 0: a red center fading out to a transparent circle inside the selection; the corners are transparent.
3. Tick Alpha Only: the type list greys out and only transparency changes, colors stay.
4. Cancel after changing values: image restored, no new history entry. OK adds one "HSV Gradients" entry; one Undo removes it.
