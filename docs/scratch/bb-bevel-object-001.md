# bb-bevel-object-001: Bevel Object (Effects > Object)

After BoltBait's Bevel Object plugin v5.0 (`BevelObjectPlugin.cs`, ObjectTools). Credit added to NOTICE.md.

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`
  - New definition `bevelObjectEffect` (icon `bb_bevel_object_effect.png`). Controls in the plugin's property order:
    Depth 1..50 (default 5), Highlight color (white), Shadow color (black), Strength 0..1 step 0.01 (default 0.5),
    checkbox "Use alternate lighting direction" (off), checkbox "Keep original image" (on). The "No objects detected"
    note sits under Depth (`bevelObjectNotice()`, reusing the Outline Object test).
  - `bevelObjectLighting()` is the plugin's scratch pass (PreRenderSelection, RenderHighlightsLeft / Right,
    PostRenderSelection). `bevelObject()` is the render path (BlurColorAndBlendOp.OnRender).
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`: `bevelObjectEffect` added to the `object` category.
- `assets/lang/en.json`: `bevelObjectEffect.name` ("Bevel Object") and `.noObjectsNotice` (English only).
- `NOTICE.md`: one line in the third-party effect ports section.
- `EffectConfigDialog.js` needed no change (color, range, checkbox and source-notice controls already exist).

## Production call path

Effects menu > Object submenu > `menu.effects.bevelObjectEffect` > `EffectConfigDialog` (live preview through
`BitmapEffectAction`) > `BitmapEffectEngine.apply()` > `definition.apply` = `bevelObject(source, w, h, values, selectionMask)`
> `bevelObjectLighting()` > `maskResult()` > one `BitmapHistoryMemento`. Cancel presents the saved source and adds no history entry.

## Port notes (plugin behavior kept)

- Scratch pass: alpha byte flags as in the plugin (1 = object pixel in the selection, 2 = "inner pixel" flag read from the
  previous row and previous pixel, 128 = a light was assigned); green 255 marks the highlight. The two scans are ported
  statement for statement, including the loop counters the plugin changes inside the loops (`k -= num3`, `l = 0`, ...).
  Default direction scans each row left to right; "alternate lighting direction" scans right to left and skips the first
  pixel of the row run (the plugin's `num2 > rect.Left`). Only the horizontal scan flips: the row loop still runs top to
  bottom, so the top edge stays highlighted and the bottom shaded in both directions (observed, and it follows the source).
- Light assignment in the default direction: an object's left / top edge (inside the object, plus one background pixel)
  gets the highlight, the right / bottom edge and the surrounding background get the shadow. Background pixels are lit too
  in the scratch (this is in the plugin); they only matter through the blur, because the result alpha is limited to the
  source alpha.
- Render: triangle weights 1..r+1..1 (r = Depth) in both directions over scratch pixels with alpha 255 (n) and, separately,
  green 255 (h). n = 0: Keep original gives the source pixel, otherwise transparent. Else
  coverage = trunc(n * 255 / (sum of weights)^2), index = trunc(h * 255 / n), color = lerp(shadow, highlight, index / 255),
  alpha = trunc(coverage * strength). Keep original: normal blend of that color over the source pixel, alpha limited to the
  source alpha. Off: the color with alpha limited to the source alpha. The plugin's sliding window and my direct separable sum
  produce the same counts.
- Selection: the plugin scans and renders only the selection's row runs (`GetRegionScansInt`); unselected pixels have no
  object flag, so the selection edge acts like an object edge. I use mask >= 128 as "inside the region" and restore the
  rest through `maskResult()`. Rows are processed per row run, which equals the plugin's scans for rectangles; for other
  shapes the plugin's rectangle merging could change evaluation order in rare cases (inferred, not checked).

## Probe and artifacts

`tests/smoke/bb-bevel-object-001.cjs`, run with
`node tools/agent_control/smoke.cjs --probe tests/smoke/bb-bevel-object-001.cjs --out build/bb-bevel-object-001/run2` (PASS).
Screenshots and `console.log` (measured values) are in `build/bb-bevel-object-001/run2/bb-bevel-object-001/`.
`run1` is a first run that failed on a wrong expectation of mine (I had assumed the alternate direction also swaps top and bottom;
the source flips only the horizontal scan), kept for the record. I also corrected an arithmetic slip in one derived sample.

Level: real mouse clicks for the menu, the entry, both checkboxes, OK and Cancel; `page.fill` for numbers and colors; pixels,
history and the selection through the app API. Expected values are derived by hand from the plugin source (header of the probe).

| Check | Derived | Measured |
|---|---|---|
| Left edge (300,240), strength 1, keep | 184,176,176,255 | 184,176,176,255 |
| Right edge (399,240) | 8,0,0,255 | 8,0,0,255 |
| Top (350,200) / bottom (350,279) | same as left / right | 184,176,176,255 / 8,0,0,255 |
| Inner (302,240) | 233,190,190,255 | 233,190,190,255 |
| Interior (350,240), keep | source 255,0,0,255 | 255,0,0,255 |
| Alternate direction, left / right | swapped (8,0,0 / 184,176,176) | 8,0,0,255 / 184,176,176,255 |
| Alternate direction, top / bottom | unchanged | 184,176,176 / 8,0,0 |
| Strength 0.5, keep off, left / right | 182,182,182,123 / 0,0,0,123 | same |
| Keep off, interior and background | transparent | 0,0,0,0 |
| Colors #ff8000 / #000080, keep off, left | 182,91,36,247 | 182,91,36,247 |
| Selection x 320..379, y 210..269: (320,240), (379,240), (350,210) | 255,141,141 / 114,0,0 / 255,141,141 | same |
| Pixels outside the selection | equal original | 0 differences |
| Dialog | Depth 1..50 = 5; Strength 0..1 = 0.5; white and black colors; alternate off, keep on; no other controls | same |
| History | OK = 1 entry, one undo restores; Cancel = 0 entries, original image | same |

## Left out / limitations

- The plugin's help button and window title ("BoltBait's Bevel Object v5.0") are not reproduced; the dialog title is "Bevel Object".
- The plugin's Strength control has a gradient slider and its colors a color wheel; this project's native range and color inputs are used.
- `ColorBgra.Lerp` truncation and Paint.NET's normal blend rounding are taken from memory of Paint.NET (not in `reference/`);
  results may differ by 1 in a channel (the probe uses a tolerance of 2..3).
- Alpha-zero color: layers are stored premultiplied, so a hidden color under alpha 0 reads back as 0,0,0.
- Speed: the render is O(width * height * Depth) (direct separable sums); not measured at Depth 50 on a large layer.
- `verify.py --profile quick` passed; `verify.py --profile smoke` is pending (the supervisor runs it).

## Retry: why the previous smoke gate failed

The previous gate reported 31/32. `bb-bevel-object-001` passed; the failing probe was the dependency's
`tests/smoke/bb-feather-object-001.cjs` ("the prepared icon loads"; console log showed `"loaded":false`). Both probes read
`image.complete && image.naturalWidth > 0` once, immediately after the menu opened, so they raced the first load of the menu icon.
The icon file exists, so this was timing, not a missing asset (inferred: the Feather probe passes on a rerun with the fix below).
Fix: both probes now poll up to 5 s for the icon to finish loading before asserting (`tests/smoke/bb-feather-object-001.cjs`,
`tests/smoke/bb-bevel-object-001.cjs`). No production code changed. `bb-outline-object-001.cjs` has the same single-read pattern and
passed last time; I left it alone (out of scope), but it may flake the same way.
Rechecked: `node tools/agent_control/smoke.cjs --probe tests/smoke/bb-feather-object-001.cjs --out build/bb-bevel-object-001/feather-recheck`
(PASS) and the bevel probe into `build/bb-bevel-object-001/final` (PASS); `npm run lint` clean. The full smoke gate is pending.

## What to check

Effects > Object > Bevel Object (bevel icon). With a layer holding a cut-out object on transparency:
1. The dialog shows Depth (5), Highlight color (white), Shadow color (black), Strength (0.5), "Use alternate lighting direction" (off)
   and "Keep original image" (on). On an all-transparent layer the "No objects detected" note shows.
2. The object's left and top edges get a light rim, the right and bottom edges a dark rim. Ticking the alternate direction moves the
   light rim to the right edge (top stays light, bottom dark).
3. Keep original off shows only the rim colors (interior becomes transparent). OK adds one history entry and Ctrl+Z removes it;
   Cancel leaves the image and history unchanged. With a selection, only the selected area changes and its border acts as an object edge.
