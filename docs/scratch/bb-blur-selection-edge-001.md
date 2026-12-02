# bb-blur-selection-edge-001: Blur Selection Edge (Effects > Selection)

After BoltBait's Blur Selection Edge plugin (SelectionTools v5.0), ported from
`reference/decompiled/SelectionTools/SelectionTools/BlurSelectionEdgeEffectPlugin.cs`.

## What the source does (traced)

- The property collection is EMPTY: no controls, choices, defaults or ranges. The plugin's effect flags are not
  `Configurable`, so Paint.NET runs it without a dialog.
- `Render()`: the host Gaussian Blur with radius 1 is rendered over the render rectangle (the selection). Then every
  pixel of the rectangle whose own point and its four neighbours (left, up, right, down) are all visible in the
  selection region gets the SOURCE pixel back.
- Result: what stays blurred is every selected pixel with at least one 4-neighbour outside the selection or outside
  the canvas, i.e. a 1-pixel band just INSIDE the selection edge (and around holes). The interior is the source.
  Pixels outside the selection are not in the render rectangle, so they keep the source; partly covered
  (anti-aliased) edge pixels are blended by their coverage in the final composite.
- Result type: pixels only; the selection never changes. So the existing bitmap-effect path applies (one
  `BitmapHistoryMemento` per OK).

## What changed and where

Production call path: Effects menu > `EffectsMenu.CATEGORIES.selection` (entry
`menu.effects.blurSelectionEdgeEffect`) > `BitmapEffectAction.performAction()` rasterizes the document selection once
with `BitmapEffectEngine.createSelectionMask()` > `EffectConfigDialog.open()` (preview calls
`BitmapEffectEngine.apply()`) > `definition.apply(source, w, h, values, mask)` =
`BitmapEffectEngine.blurSelectionEdge()` > `maskResult()` (clips to the selection, blends by coverage) > `present()`
and the one history memento.

- `js/src/engine/document/effect/BitmapEffectEngine.js`: `blurSelectionEdgeEffect` definition (no controls,
  `previewDialog: true`) and `blurSelectionEdge()`: the app's `gaussianBlur(source, w, h, 1, 0)`, then the source is
  copied back where the pixel and its four neighbours are all selected (coverage >= 128 counts as selected, as in
  Outline Selection; canvas outside = not selected; no selection = whole canvas selected).
- `js/src/engine/document/history/action/actions/document/effect/BitmapEffectAction.js`: one condition: an effect
  with no controls skips the dialog unless its definition sets `previewDialog`. All other effects behave as before.
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`: the entry added after Outline Selection in the existing
  `selection` category.
- `assets/lang/en.json`: `blurSelectionEdgeEffect.name` (English only).
- `NOTICE.md`: credit line for BoltBait's Blur Selection Edge.
- Icon: the prepared `assets/icons/bb_blur_selection_edge_effect.png` (loads, verified in the probe).
- No new `js/src` files, so `gen-imports` / `headers` were not needed. `Selection.js` did not need a change.

### Deviation from the plugin (decision for you)

Paint.NET applies this effect immediately, with no dialog. The task's acceptance asks for a dialog and for Cancel to
restore the image, so paint.js shows the standard OK / Cancel dialog with live preview and no controls (opt-in
through `previewDialog`). To get Paint.NET's immediate behavior, drop `previewDialog: true` from the definition.

## Probe

`tests/smoke/bb-blur-selection-edge-001.cjs`, run with
`node tools/agent_control/smoke.cjs --probe tests/smoke/bb-blur-selection-edge-001.cjs --out build/bb-blur-selection-edge-001/run2`
(PASS; `run1` failed only on a wrong probe threshold, strip size `> 2000` against the real 1734, fixed in the probe).

Level: real mouse clicks on Effects > Selection > Blur Selection Edge, OK and Cancel. Selections and layer pixels
are set up and read through the app API (not real canvas drags).

Observed (expected values derived from the plugin source in the probe, not from production code):

- Menu: entry "Blur Selection Edge" in the Selection submenu with the icon loaded; Outline Selection, the other
  Effects submenus and the Flip entries still present.
- Dialog: title "Blur Selection Edge", no rows and no inputs (the plugin has no controls).
- Selection A (L shape with a hole), high-contrast source with an alpha-128 region from x=480 (alpha edge at the
  selection edge): 1734 strip pixels; all 1734 changed; 0 interior pixels changed; 0 pixels outside the selection or
  in the hole changed. Hand samples: x=199 source, x=200 blurred, x=201 and x=202 source; hole edge x=299 blurred,
  x=300 (hole) source, x=360 blurred, x=361 source; top row y=150 blurred, y=151 source; concave corner (499,299)
  blurred; (499,350) next to the offset rectangle: source.
- Strip pixels equal the app's Gaussian Blur radius 1 (0 mismatches of 1734) and stay inside the min / max of the
  3x3 source neighbourhood on opaque neighbourhoods (0 violations). The kernel itself is the app's, not independently
  re-derived.
- Selection B (offset rectangle 100.25..300.25 x 100.25..250.25, anti-aliased): 696 strip pixels; edge columns
  (100: 75% covered, selected; 300: 25% covered, outside the plugin region) are blended by coverage:
  700 partly covered pixels, 0 beyond tolerance 2 of source + (blur - source) * coverage; (99,180) and (301,180)
  untouched; 0 interior or outside changes.
- No selection: only the canvas border (2796 pixels) is blurred; (1,300) and (400,1) stay source.
- Single undoable commit: each OK adds exactly one history entry, the selection is unchanged, one undo restores the
  original. Cancel after a live preview (preview observed blurring 1734 strip pixels) restores the image, adds no
  history entry and leaves the selection.

Artifacts: `build/bb-blur-selection-edge-001/run2/bb-blur-selection-edge-001/` (screenshots 01..05 and
`console.log` with the measured numbers). `npm run lint` is clean; `npx webpack --config webpack.config.js` built.

## Left out / limitations

- The plugin's controls: none exist, so none are shown.
- The blur is the app's Gaussian Blur at radius 1, which uses sigma = radius / 3, so the effect is subtle (for
  example blue 255 -> 251 at a 75% covered edge pixel in the probe). Paint.NET 5's own radius-1 kernel was not
  available to compare. If it is wider, the fix is in `gaussianBlur`, shared with other effects.
- The preview runs on the main thread like the other first-party effects; I did not measure timings.
- Not checked against a real Paint.NET run (no access); the boundary rule follows the decompiled source.
- Pending: `verify.py --profile smoke` (the supervisor runs it).

## What to check

Make a non-rectangular selection (for example a rectangle plus an offset rectangle, minus a hole), then
Effects > Selection > Blur Selection Edge. Expect a dialog with only OK / Cancel and a live preview. OK should blur
a 1-pixel band just inside the selection edge and around the hole, leave the interior and everything outside
unchanged, keep the selection, and add one history entry that Ctrl+Z removes. Cancel restores the image. With
nothing selected, only the canvas border pixels change. Zoom in on a high-contrast image to see the band, since the
blur is light.
