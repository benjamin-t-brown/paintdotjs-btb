# bb-vignette-plus-001: Vignette+ (Effects > Photo)

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`: new built-in `vignettePlusEffect`
  (icon `bb_vignette_plus_effect.png`) and `vignettePlus()`, a port of BoltBait's Vignette+ v4.6 render
  (`reference/decompiled/VignettePlus/.../VignettePlusEffectPlugin.cs`). The existing `vignetteEffect` is untouched.
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`: `vignettePlusEffect` added to the Photo category.
- `assets/lang/en.json`: `vignettePlusEffect.name` = "Vignette+".
- `NOTICE.md`: Vignette+ credited to BoltBait.
- `EffectConfigDialog.js` needed no change: the generic dialog already renders range and color controls.
- New probe: `tests/smoke/bb-vignette-plus-001.cjs`.

## Production call path

Effects menu click -> `EffectsMenu.createCategory("photo", ...)` -> `createBuiltInEntry("vignettePlusEffect")`
(action `menu.effects.vignettePlusEffect`, registered by `ActionRegistry` from `BitmapEffectEngine.EFFECTS`)
-> `BitmapEffectAction.performAction` -> `EffectConfigDialog.open` (generic controls) ->
`BitmapEffectEngine.apply` -> `definition.apply` -> `vignettePlus(source, w, h, values, mask)` ->
`maskResult` (restores pixels outside the selection) -> one history entry.

## Port details (from the source)

- Controls: Center (vector, -1..1 each, default 0,0; step 0.01), Color (default black), Radius (0.01..1.5, default 0.5, step 0.01).
- Everything is framed by the selection bounds (whole image with no selection). The vignette center is
  `left + w * (1 + X) / 2`, `top + h * (1 + Y) / 2` (Y positive = down, as in the source). Clear radius =
  `max(w, h) / 2 * Radius`. Outer radius = distance from the bounds center to the bounds' bottom right corner
  `* (1 + Radius)`.
- The distance uses truncated whole-pixel offsets. Beyond the outer radius the color is laid over the pixel at
  the color's alpha. Between the radii the alpha is `255 * (1 - cos(pi * t)) / 2 * colorAlpha / 255`, truncated,
  with `t = (d - inner) / (outer - inner)`. Inside the clear radius the pixel is untouched.
- The source's `Amount4` field (default 1.0) is declared but never read or exposed, so it is not ported.

## Deviations and limitations

- **Alpha slider.** The plugin's color wheel includes alpha, and the render uses it. The native color input is
  `#rrggbb` only, so alpha is a separate "Alpha" slider (0..255, default 255, matching the plugin's opaque
  black). Control labels "Center X", "Center Y" and "Alpha" are mine; the plugin labels only "Center" and "Radius".
- **No on-canvas center picker.** The plugin's Center control is a point picker with a thumbnail of the
  selection (`ControlInfoPropertyNames` 15); paint.js has no such control in the generic dialog, so the center
  is two sliders/number boxes. The values and ranges match.
- **Blend rounding (inferred).** `NormalBlendOp` is not in the decompiled plugin. I implemented standard
  source-over with Paint.NET-style integer rounding. For an opaque source the result is
  `trunc((src * (255 - a) + color * a) / 255)`. The probe allows +-1 per channel against its float expectation.
- The selection bound is the bounding box of the selection mask, as the source's `SelectionBounds`. Non-rectangular
  selections therefore use the bounding box for geometry and the mask for coverage.

## Probe and artifacts

`node tools/agent_control/smoke.cjs --probe tests/smoke/bb-vignette-plus-001.cjs --out build/bb-vignette-plus-001/run2`
-> PASS. Artifacts: `build/bb-vignette-plus-001/run2/bb-vignette-plus-001/` (screenshots 01-photo-submenu,
02-dialog-defaults, 03-dialog-offset, 04-offset-center, 05-dialog-selection, 06-selection, and `console.log`
with the measured outputs). `run1/` is an earlier run that failed two spot-sample assertions because
the probe assumed a 400x300 document; the document is 800x600. That was a probe bug and is fixed.

Level of each check:
- Real mouse input: Effects menu, Photo submenu, entry click, OK/Cancel clicks; number inputs via `page.fill`
  (input events). The native color picker was driven by setting the input value and dispatching `input`.
- App API (`page.evaluate`): selections, history length, undo/redo, pixel reads.

Observed (probe log): Photo submenu lists Glow | Red Eye Removal | Sharpen | Soften Portrait | Straighten |
Vignette | Vignette+. Dialog: Center X/Y -1..1 default 0, Alpha 0..255 default 255, Radius 0.01..1.5 default 0.5,
color #000000. Offset-center case (whole 800x600, center 0.5/-0.4, radius 0.25): 0 mismatching pixels out of
480000, 434051 changed, 13868 solid. Selection case (rect 53,41 201x119, center -0.25/0.5, color #3366cc, alpha
160, radius 0.3): 0 mismatches, 19871 changed. Cancel: no history entry, pixels identical. Each OK adds exactly
one history entry; undo restores the original, redo reapplies. Pixels just outside the selection
(52,41), (254,100), (100,40), (100,160), plus the image corners, are unchanged; all four corners of the
selection are vignetted. The expected pixels are computed in the probe from the plugin formulas independently
of the production code.

Inferred, not observed: behavior of the exact original Paint.NET `NormalBlendOp` on semi-transparent source
pixels (the probe uses an opaque source).

Checks run by me: `npm run lint` (ok), `npm run check-headers` (ok), `npx webpack --config webpack.config.js`
(ok), `verify.py --profile quick` (PASS), the focused probe (PASS). `verify.py --profile smoke`: pending, run by the supervisor.

## What to check

Open an image, choose Effects > Photo > Vignette+. Expected: the prepared icon, a dialog with Center X, Center Y
(-1..1), Color (black), Alpha (255), Radius (0.5). Move Center X to 0.5 and Center Y to -0.4: the darkened
region should be farthest from the upper right and darkest at the lower left. Make a non-square rectangular
selection and apply: only the selection changes, and the vignette is centered and sized by the
selection. Cancel leaves the image and history unchanged; OK adds one "Vignette+" history entry that Undo removes.
