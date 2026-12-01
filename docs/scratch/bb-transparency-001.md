# bb-transparency-001: Adjustments > Transparency (R8)

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`: new `transparencyEffect` entry in `DEFINITIONS`
  (a per-pixel `configurable` definition, icon `transparency_effect.png`).
- `js/src/interface/panel/header/main/menu/AdjustmentsMenu.js`: `"transparencyEffect"` added to `ADJUSTMENTS`.
- `assets/lang/en.json`: `transparencyEffect.name` = "Transparency".
- `NOTICE.md`: one line in the existing "Third-party effect ports" section.
- `tests/smoke/bb-transparency-001.cjs`: the probe.

Production call path: Adjustments menu (`AdjustmentsMenu.ADJUSTMENTS`) -> `ActionRegistry` action
`adjustment.transparencyEffect` (registered from `BitmapEffectEngine.DEFINITIONS`) ->
`BitmapEffectAction.performAction` -> `EffectConfigDialog` (slider + checkbox) -> `BitmapEffectEngine.apply`
-> the definition's `transform`. The selection mask is handled by `apply` like every other built-in.

## Port notes (from reference/decompiled/Transparency/TransparencyEffect/TransparencyEffectPlugin.cs)

- Controls as in the plugin: amount slider -100..100, default 0, labelled "Transparent to Opaque" (the task's
  label; the plugin's own string is "Transparent    Opaque" with padding); checkbox "Ignore transparent
  pixels", default on.
- Math as in `Render`: amount < 0: `A + A * (amount / 100)`; amount >= 0: `A + (255 - A) * amount / 100`;
  clamped to 0..255 and truncated to a byte (`Clamp2Byte`), so the transform floors it.
- Checkbox meaning: on = pixels with alpha 0 are left untouched. Off = alpha-0 pixels take the RGB of the
  **secondary color** and get the same alpha formula (so a positive amount makes them visible, a negative
  amount leaves them at alpha 0). The secondary color is read once per apply through
  `FormRegistry.get("colorsForm").secondaryColor` (white if the form is missing), the same way
  `FillSelectionAction` reads it. The plugin reads `EnvironmentParameters.SecondaryColor`.
- Unlike the plugin, the selection edge is antialiased by the shared `apply` blend; that is the built-in
  behavior for every adjustment, not specific to this one.
- Left out: the plugin's help dialog (`.rtz` resource) and window title string.

## Probe and evidence

`node tools/agent_control/smoke.cjs --probe tests/smoke/bb-transparency-001.cjs --out build/bb-transparency-001/run2`
-> PASS. Artifacts: `build/bb-transparency-001/run2/bb-transparency-001/` (`console.log`, screenshots
`01-adjustments-menu.png`, `02-dialog.png`, `03-amount-40-ignore-on.png`, `04-amount-40-ignore-off.png`).
(`run1` failed only because the probe's Cancel selector hit the number-input stepper; fixed in the probe.)

Levels: real mouse clicks for Adjustments menu, the entry, the checkbox, OK and Cancel; the amount is typed
with `page.fill` into the number input (real input events). Pixels, history, selection and the secondary
color are set and read through the app API (`page.evaluate`).

Observed in the run:
- Menu lists Transparency (icon loads); dialog title "Transparency", slider label "Transparent to Opaque",
  range -100..100, value 0, checkbox "Ignore transparent pixels" checked.
- Cancel after a -50 preview: no history entry, original pixels restored.
- Amount 0: one history entry, pixels unchanged.
- Amount -50 (800x600 alpha ramp): every pixel matches the formula, sample (400,10) alpha 128 -> 64.
- Amount +40, Ignore on: every pixel matches; sample alpha rises; alpha-0 pixel stays alpha 0.
- Amount +40, Ignore off: every pixel matches; alpha-0 pixel becomes alpha 102 with secondary color (200,40,90).
- Selection (amount -70, Ignore off remembered from the previous run): only the rectangle changes, 0 wrong
  pixels outside.
- Every apply adds exactly one history entry; undo restores the original, redo reapplies (-50 case).
- Color channels of translucent pixels are compared with a tolerance (premultiplied canvas rounding, same
  allowance as bb-alpha-gray-001); alpha is compared exactly.

Checks run: `npm run lint` ok, `npm run check-headers` ok, `npx webpack --config webpack.config.js` ok,
`verify.py --profile quick` PASS. No new `js/src` file, so `gen-imports` was not needed.
`verify.py --profile smoke`: **pending** (the supervisor runs it).

## What to check

Adjustments > Transparency. Default: slider 0, "Ignore transparent pixels" checked. On a semi-transparent
layer, drag to -50: the layer gets more transparent; +50: more opaque; OK adds one "Transparency" history
step and Undo restores it. Uncheck the checkbox with a positive amount on an area with fully transparent
pixels (for example a new transparent layer): that area fills with the secondary color at the matching
opacity. Observed by the probe; the visual look of the secondary-color fill was seen only in the screenshot
`04-amount-40-ignore-off.png`, not verified by hand in a desktop window.
