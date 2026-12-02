# bb-feather-selection-001: Feather Selection Pro (Effects > Selection)

After BoltBait's Feather Selection Pro plugin (SelectionTools v1.0), ported from
`reference/decompiled/SelectionTools/SelectionTools/FeatherSelectionEffectPlugin.cs`.

## What the source does (traced)

- Properties: `Amount1` Feather Radius, Int32, default 1, range 1..10; `Amount2` "Combine alpha", bool, default on.
  Nothing else. With the whole canvas selected the dialog adds a note under the radius ending "Error: Entire canvas
  selected."
- `PreRender`: a work image `wrk` is white everywhere and black inside the selection region. A Median (radius =
  Feather Radius, percentile 100, i.e. the neighbourhood maximum) grows the white into the selection by the radius.
  A Gaussian Blur with the same radius then blurs that. R of the result is the falloff: 0 deep inside the selection,
  255 at and beyond the eroded edge.
- `Render`: Combine alpha on: `alpha = trunc(alpha * (255 - R) / 255)` for every pixel. Off: a pixel with alpha > 0
  gets `255 - R`, a pixel with alpha 0 is copied. Colors never change.
- Inside / outside: the render rectangle is the selection, so only selected pixels are feathered. Pixels outside the
  selection and in holes keep the source. The selection is never changed (pixels only), so the existing
  bitmap-effect path applies: one `BitmapHistoryMemento` per OK. Without a selection the whole canvas is black, so
  nothing is feathered (the canvas border is not a selection edge).

## What changed and where

Production call path: Effects menu > `EffectsMenu.CATEGORIES.selection` (entry `menu.effects.featherSelectionEffect`)
> `BitmapEffectAction.performAction()` rasterizes the selection once (`BitmapEffectEngine.createSelectionMask()`;
`null` when the whole canvas is selected) > `EffectConfigDialog.open()` (preview calls `BitmapEffectEngine.apply()`,
shows `fullSelectionNotice` when the mask is `null`) > `definition.apply(source, w, h, values, mask)` =
`BitmapEffectEngine.featherSelection()` > `featherGrownMask()` > `maskResult()` (clips to the selection, blends partly
covered pixels by coverage) > `present()` and the one history memento.

- `js/src/engine/document/effect/BitmapEffectEngine.js`: `featherSelectionEffect` definition (Feather Radius 1..10
  default 1, Combine alpha default on, `fullSelectionNotice`) and `featherSelection()`. The Median-then-Gaussian
  stage already existed inside `featherObjectMask()` (Feather Object Pro, same author); I split it out into
  `featherGrownMask(white, width, height, growRadius, blurRadius)` and `featherObjectMask()` now calls it with the same
  numbers. A mask coverage of at least 128 counts as selected (as in Outline Selection / Blur Selection Edge).
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`: entry added after Blur Selection Edge in the `selection`
  category.
- `assets/lang/en.json`: `featherSelectionEffect.name` and `.fullSelectionNotice` (English only).
- `NOTICE.md`: credit line for BoltBait's Feather Selection Pro.
- Icon: prepared `assets/icons/bb_feather_selection_effect.png` (loads, checked in the probe).
- No new `js/src` files, so `gen-imports` / `headers` were not needed. `Selection.js`, `EffectConfigDialog.js` and
  `BitmapEffectAction.js` needed no change (the existing `fullSelectionNotice` hook is used).

## Probe

`tests/smoke/bb-feather-selection-001.cjs`, run with
`node tools/agent_control/smoke.cjs --probe tests/smoke/bb-feather-selection-001.cjs --out build/bb-feather-selection-001/run2`
(PASS). `run1` failed only on probe mistakes, fixed in the probe and not in production code: my menu-closing canvas
click cleared the selection before the dialog checks (so the note appeared and the preview changed 0 pixels); the
canvas's premultiplied alpha quantizes colors of pixels whose alpha was lowered; and the analytic corner coverage of
the anti-aliased selection differed from the rasterized one by rounding.

Level: real mouse clicks on Effects, the Selection submenu, the entry, the radius field (`page.fill`), the checkbox
and OK / Cancel. Selections and layer pixels are set up and read through the app API (not real canvas drags).

Observed (expected values re-derived in the probe from the plugin source by brute force; not taken from production
code):

- Menu: "Feather Selection Pro" with the icon loaded; Outline Selection, Blur Selection Edge, the other submenus and
  the Flip entries are still there.
- Dialog: title "Feather Selection Pro"; one number input "Feather Radius" value 1, min 1, max 10; one checkbox
  "Combine alpha" checked; no other controls; no note with a selection. With nothing selected the note ending "Error:
  Entire canvas selected." is shown.
- Fixture A (offset L shape with a hole): rectangle x 200..499 y 150..399, hole x 300..359 y 230..289, offset
  rectangle x 500..599 y 300..499, source alpha 255 (128 from x 480, 0 in a block).
  - Strength 1: 3462 pixels changed; all 91400 selected pixels match the brute-force plugin math (0 mismatches,
    tolerance 1 alpha); 0 pixels outside the selection or in the hole changed. Alpha along the left edge, the hole's
    left and right sides and the top edge from the first selected pixel: 3, 252, 255, 255, ... (untouched from
    k = 2r = 2, rising inward).
  - Strength 5: 17178 pixels changed, 0 mismatches, 0 outside changes. The same four edges give 1, 4, 16, 46, 97,
    158, 209, 239, 251, 254, 255, ... (k = 0..10): more transparent at the edge than at strength 1, untouched from
    k = 2r = 10, never decreasing inward. Pixels left of the edge keep alpha 255.
  - Combine alpha off (strength 3): matches the plugin math (0 mismatches); the alpha 128 pixel (490,200) becomes
    255, the alpha 0 pixel (230,200) stays 0. Combine on: (490,200) stays 128.
- Fixture B (offset rectangle 100.25..300.25 x 100.25..250.25, anti-aliased, strength 2): 29651 fully covered pixels
  match; 700 partly covered pixels equal `source + (feathered - source) * coverage` (0 beyond tolerance 2, coverage
  read from the app's rasterized selection); pixels outside unchanged. This is the visible-selection versus
  pixel-result distinction: the selection edge is anti-aliased, the plugin region is not, and the composite blends.
- Single undoable commit: each OK adds exactly one history entry, the selection is unchanged, one undo restores the
  original. Cancel after a live preview (17178 pixels previewed) restores the image, adds no history entry and keeps
  the selection.
- Regression: `tests/smoke/bb-feather-object-001.cjs` still passes after the shared-helper split
  (`build/bb-feather-selection-001/regress-feather-object/`).

Artifacts: `build/bb-feather-selection-001/run2/bb-feather-selection-001/` (screenshots 01..14, `console.log` with
the numbers above). `npm run lint` is clean; `npx webpack --config webpack.config.js` built.

## Left out / limitations

- The Gaussian kernel is the app's `gaussianBlur` (sigma = radius / 3), shared with other effects. The probe
  re-derives the Median stage and the alpha math independently but reuses this kernel, so a different Paint.NET 5
  kernel would show as different falloff values (for example alpha 3 at the first pixel at strength 1). Not compared
  with a real Paint.NET run (no access).
- The Median neighbourhood is the disc `dx^2 + dy^2 <= r^2`, as in Feather Object Pro here; Paint.NET's Median
  internals were not available.
- The plugin's help button / "BoltBait's Feather Selection Pro v1.0" window title and help text are not ported
  (native paint.js dialog).
- The preview runs on the main thread like other first-party effects; not timed. Strength 10 on a large canvas does
  one disc scan per pixel with a running row count, as Feather Object Pro does.
- Pending: `verify.py --profile smoke` (the supervisor runs it).

## What to check

Select a rectangle with a hole (or an offset union of rectangles) on an opaque layer, then
Effects > Selection > Feather Selection Pro. Expect a dialog with Feather Radius 1..10 (default 1), a "Combine alpha"
checkbox (on) and a live preview. OK should fade the pixels just inside the selection edge and around the hole to
transparent, rising back to opaque about twice the radius inward; leave everything outside the selection and inside
the hole untouched; keep the selection; and add one history entry that Ctrl+Z removes. A larger radius gives a
wider, more transparent edge. Cancel restores the image. With nothing selected the dialog shows the "Entire canvas
selected" note and the effect changes nothing. Combine alpha off makes every non-transparent pixel's alpha follow the
falloff alone (semi-transparent pixels become opaque inside). Zoom in on a checkerboard background to see the fade.
