# bb-feather-object-001: Feather Object Pro (Effects > Object)

After BoltBait's Feather Object Pro plugin v1.0 (`FeatherObjectEffectPlugin.cs`, ObjectTools). Credit added to NOTICE.md.

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`
  - New definition `featherObjectEffect` (icon `bb_feather_object_effect.png`). Controls in the plugin's order:
    Feather Radius 1..10 (default 2), then the checkbox "Combine alpha" (default on). The "No objects detected" note sits under
    the radius, as in the plugin (`featherObjectNotice()`, which reuses the Outline Object test).
  - `featherObject()` is the render path, `featherObjectMask()` the PreRender mask.
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`: `featherObjectEffect` added to the `object` category.
- `assets/lang/en.json`: `featherObjectEffect.name` ("Feather Object Pro") and `.noObjectsNotice` (English only).
- `NOTICE.md`: one line in the third-party effect ports section.
- `EffectConfigDialog.js` needed no change (checkbox and source-notice support already exist).

## Production call path

Effects menu > Object submenu > `menu.effects.featherObjectEffect` > `EffectConfigDialog` (live preview through
`BitmapEffectAction`) > `BitmapEffectEngine.apply()` > `definition.apply` = `featherObject(source, w, h, values, selectionMask)` >
`maskResult()` > one `BitmapHistoryMemento`. Cancel presents the saved source and adds no history entry.

## Port notes (plugin behavior kept)

- Feather Radius 3..10 (`Amount1`): gray mask = black where alpha > 0, white where alpha = 0; Median (percentile 100, radius r) then
  Gaussian Blur (radius r), with r = Amount1 - 2 (the plugin's `num = Amount1 - 1` for values above 2, then `num - 1`).
  Combine alpha on: `alpha = trunc(alpha * (255 - R) / 255)` for every pixel, color untouched. Off: pixels with alpha > 0 get
  `255 - R`, alpha-0 pixels are left exactly as they are. The feather only fades the object inward.
- Feather Radius 1: work image = alpha > 0 becomes 255 (alpha-0 pixels keep their source color).
  Feather Radius 2: work image alpha = 0 where blurred-mask R > 190 else 255, source colors kept (alpha-zero color preserved in the
  plugin's surface). Both then run the staircase edge anti-alias pass (the long `Render` block) ported formula for formula,
  including C# byte arithmetic: `(byte)double` keeps the low 8 bits of the truncated integer (negative and above-255 ramp values wrap,
  which the plugin relies on to mirror the ramp), `+=`/`-=` on alpha wrap, non-finite values are 0. A pixel that becomes partly
  opaque next to an opaque neighbor takes the neighbor's color. Combine alpha on: pixels that are still alpha 255 get the source
  pixel back (original alpha kept); off: the work pixel is kept, so the silhouette is fully opaque.
- Selection vs alpha edge: all scans and the guards `j > left`, `j < right - 1`, `i > top`, `i < bottom - 1` use the selection's
  bounding rectangle (`PluginPixels.selectionBounds`, the whole layer without a selection), exactly like
  `EnvironmentParameters.SelectionBounds`. An alpha edge is the 0 / 255 boundary of the silhouette and is found separately.
  The selection's exact shape is applied afterwards by `maskResult()`.

## Probe and artifacts

`tests/smoke/bb-feather-object-001.cjs`, run with `node tools/agent_control/smoke.cjs --probe tests/smoke/bb-feather-object-001.cjs --out build/bb-feather-object-001/run1` (PASS).
Screenshots and `console.log` (measured values) are in `build/bb-feather-object-001/run1/bb-feather-object-001/`.
(`failure.png` there is left from an earlier failed attempt of the same run, a probe selector bug I then fixed.)

Level: real mouse clicks for menu, entry, checkbox, OK and Cancel; `page.fill` for the radius; pixels, history and selection through the app API.
Expected values are derived by hand from the plugin source (header of the probe). Measured vs derived:

| Check | Derived | Measured |
|---|---|---|
| Radius 1, staircase (305, 224..227), Combine on | 95, 31, 0, 0 (red) | 95, 31, 0, 0 |
| Radius 1, opaque side (305, 220..223) | 255, 255, 224, 160 | 255, 255, 224, 160 |
| Radius 1, strip edge (401, 250) | alpha 222, blue | 222 |
| Radius 1, strip interior (400, 250) | on: 100 (source), off: 255 | 100, 255 |
| Radius 2, new top edge (340, 201) | 229; (340, 200) alpha 0 | 229; 0 |
| Radius 4, top edge y=200..203 (x=340), Gaussian sigma 2/3 | 3, 58, 197, 252 (+/-10) | 2, 51, 204, 253 |
| Radius 4, strip x=399/400/401, Combine on / off | on 197/23/1; off 197/58/3 (+/-10) | on 204/20/0; off 204/51/2 |
| Selection with left column x=305 | (305,224) alpha 0, (306,228) alpha 95, outside = original | 0, 95, 0 outside differences |
| Dialog | "Feather Radius" 1..10 = 2, one checkbox "Combine alpha" on, no other controls | same |
| History | OK = 1 entry, one undo restores, Cancel = 0 entries and original image | same |

## Left out / limitations

- Plugin help button and its "BoltBait's Feather Object Pro v1.0" window title are not reproduced; the dialog title is "Feather Object Pro".
- The plugin's Median uses Paint.NET's own Median kernel. I used a disc (per-row half width `floor(sqrt(r*r - dy*dy))`) since percentile 100 is a
  maximum; the project's `percentileBlur` is a square, so I did not reuse it. If Paint.NET's kernel rounds differently, radius 4+ edges can differ by a pixel (inferred, not checked).
- The Gaussian Blur is this project's (native canvas blur, sigma = radius / 3), not Paint.NET's; radius 3..10 alphas differ from the ideal
  Gaussian by up to 7 in the probe.
- The double-to-byte cast follows the .NET Framework / x64 behavior (low 8 bits). Newer .NET runtimes saturate that cast, which would
  make the ramps of the plugin non-feathering (alpha 255 / no change), so I treated wrap as the intended behavior (inferred from the formulas, which only make sense with wrap).
- Alpha-zero color: this app stores layers on canvases (premultiplied), so the hidden color under alpha 0 is always 0,0,0. The plugin's
  "keep the source color under alpha 0" therefore reads back as 0,0,0,0 (observed at radius 2, (340, 200)). Colors of partially transparent
  results are preserved up to premultiplication rounding.
- Division by zero in the ramp (a run of length 0 at the selection's last row or column) gives infinity or NaN in the plugin; both become alpha 0 here.
- `verify.py --profile smoke` is pending (the supervisor runs it). `verify.py --profile quick` passed.

## What to check

Effects > Object > Feather Object Pro (feather icon). With a layer holding a cut-out object on transparency:
1. The dialog shows Feather Radius (default 2, 1..10) and a checked "Combine alpha". On an all-transparent layer the "No objects detected" note shows.
2. Radius 1 or 2: the stair-stepped silhouette edge softens; radius 3..10: the object fades inward over about the radius. Combine alpha off at radius 1 or 2 makes semitransparent interior pixels opaque.
3. OK adds one history entry (the probe counts entries; I did not check its displayed name); Ctrl+Z removes it. Cancel leaves the image and history unchanged. With a rectangle selection, the selection's first column and row are not edge-feathered (plugin behavior).
