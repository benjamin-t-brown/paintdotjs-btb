# bb-inner-shadow-selection-001: Effects > Selection > Inner Shadow (R34)

After BoltBait's Selection Inner Shadow (SelectionTools v5.0,
`reference/decompiled/SelectionTools/SelectionTools/SelectionInnerShadowEffectPlugin.cs`).

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`
  - New action `innerShadowSelectionEffect` (distinct from `innerShadowObjectEffect`) with the plugin's controls in
    property order: Light Angle -180..180 (-45), Shadow Length 1..100 (10), Blur Radius 0..50 (2), Shadow Strength 0..1
    (0.8, step .01), shadow color (black, no label, as in the plugin), "Keep original image" (on). Icon
    `bb_inner_shadow_selection_effect.png`. `fullSelectionNotice` shows the plugin's "Warning: Entire canvas selected."
    note.
  - `innerShadowSelection()` is the render path. The scratch layer is opaque everywhere except the selected pixels (mask
    coverage >= 128, as in Bevel Selection), which are clear; the layer alpha is not read. It goes through the same
    motion blur + Gaussian blur as Object (`innerShadowBlurredAlpha()`, extracted from `innerShadowObject()`, whose
    behaviour is unchanged). Shadow alpha = trunc(blurredAlpha * strength). Keep on: normal blend of the shadow over the
    source, result alpha = blended alpha (the plugin does not clamp to the source alpha, unlike the Object plugin). Keep
    off: the shadow pixel alone, alpha not clamped to the source alpha. `maskResult()` restores pixels outside the
    selection, as for the other selection effects.
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`: `innerShadowSelectionEffect` added to the Selection submenu.
- `assets/lang/en.json`: `innerShadowSelectionEffect.name` and `.fullSelectionNotice`.
- `NOTICE.md`: credit line for Inner Shadow (Effects > Selection), BoltBait, SelectionTools v5.0.
- `tests/smoke/bb-inner-shadow-selection-001.cjs`: the probe.
- No new source files, so no `gen-imports` or `headers` change. `BitmapEffectAction.js`, `EffectConfigDialog.js` and
  `Selection.js` needed no change (they already handle `fullSelectionNotice` and the selection mask).

## Production call path

Effects menu click > `menu.effects.innerShadowSelectionEffect` (`EffectsMenu`) > `BitmapEffectAction` > `EffectConfigDialog`
(live preview via `BitmapEffectEngine.apply`) > `definition.apply` > `innerShadowSelection()` > `maskResult()` >
one history entry on OK. Cancel restores the source and adds no entry.

## Evidence

- Probe: `tests/smoke/bb-inner-shadow-selection-001.cjs`. Run: `node tools/agent_control/smoke.cjs --probe
  tests/smoke/bb-inner-shadow-selection-001.cjs --out build/bb-inner-shadow-selection-001/run` -> PASS.
- Artifacts: screenshots and `console.log` in `build/bb-inner-shadow-selection-001/run/bb-inner-shadow-selection-001/`,
  measured values in `build/bb-inner-shadow-selection-001/measured.json`.
- Level: menu, dialog, OK and Cancel by real mouse clicks; number, color and checkbox controls by `page.fill` / `page.click`;
  selections and pixels set and read through the app API (no real canvas drags). Expected values were derived by hand
  from the plugin arithmetic (derivations are in the probe header), not from production code.
- Observed: menu entry with the prepared icon and the other Selection entries intact; the Object submenu still has its
  own Inner Shadow with its own icon, dialog and result; dialog labels, ranges and defaults as listed above; whole-canvas
  warning shown and no shadow at the canvas edge; Cancel after a live preview restores the image with no history entry;
  angle 0 profile on a red 100x100 selection (350,300)=(22,0,0,255), (351)=(43,...), (359)=(234,...), (360) unchanged, right
  edge unchanged; angle 180 shadows the right edge, angle 90 the bottom edge, angle -45 (strength .8) top and left
  (72,0,0,255) with bottom and right unchanged; a moved selection moves the shadow; L-shaped selection shadows the edge
  facing the notch and not the joined edge; strength .5 with #ff8000 = (255,58,0,255); blur 20 spreads the shadow past the
  10 pixel length; source alpha 128 gives (11,0,0,244) (alpha above the source) and Keep off gives (255,128,0,233); a
  transparent block inside the selection casts no shadow; each run is exactly one history entry and one undo restores the
  original; Object Inner Shadow on a transparent layer with a red square still gives (22,0,0,255) at its left edge.
- Checks run: `npm run lint` (clean), `npx webpack --config webpack.config.js` (ok), `npm run check-headers` (ok),
  `verify.py --profile quick` (PASS). `verify.py --profile smoke`: pending (the supervisor runs it).

## Limitations / inferred

- The motion blur is Paint.NET's own effect, not in `reference/`; the project's existing `motionBlurAlpha()` (written from
  memory in the Object port, inferred) is reused, so the direction convention (angle 0 samples to the left, -45 up-left)
  is inherited from it and was not checked against Paint.NET. The probe's expected values follow that same convention.
- The Gaussian blur is the project's `gaussianBlur()`, not Paint.NET's kernel; the probe checks blur only qualitatively
  (blur 20 spreads past Shadow Length and softens the edge) and exactly only at blur 0.
- With no selection the whole canvas is the region; the scratch is clear everywhere, so nothing changes (matches the
  plugin's behaviour with the whole canvas selected, derived from the source, not tested in Paint.NET).
- The plugin's help window and window title text ("BoltBait's Selection Inner Shadow v5.0") are not ported.

## What to check

Effects > Selection > Inner Shadow (icon next to the name). Draw a rectangle selection on an opaque layer and open it:
Light Angle -45, Shadow Length 10, Blur Radius 2, Shadow Strength 0.8, black swatch, Keep original image checked. Expected:
a dark shadow falls into the selection along its top and left edges (angle -45), fading in about 10 pixels; changing the
Light Angle to 0 / 180 / 90 moves it to the left / right / bottom edge; nothing outside the selection changes. OK adds one
history entry (Undo removes it), Cancel restores the image. With nothing selected the dialog shows the "Entire canvas
selected" warning and the image does not change. Effects > Object > Inner Shadow still opens its own dialog.
