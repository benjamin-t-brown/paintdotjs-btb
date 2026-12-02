# bb-outline-selection-001: Outline Selection (Effects > Selection)

After BoltBait's Outline Selection plugin (SelectionTools v5.0), ported from
`reference/decompiled/SelectionTools/SelectionTools/OutlineSelectionEffectPlugin.cs`.

## Result type (traced from the source)

Pixels only. `Render()` writes only pixels of the render rectangle, which lie inside the selection. It never
touches the selection. So the existing bitmap effect path is the right one: one `BitmapHistoryMemento`
("Outline Selection") per OK. The probe asserts that the selection bounds are unchanged after OK and Cancel.

Consequence of the source: the outline is drawn on the INSIDE of the selection edge (and of a hole's edge), not
outside it. Pixels outside the selection are never changed.

## What changed and where

Production call path: Effects menu > `EffectsMenu.CATEGORIES.selection` ("Selection" submenu, entry
`menu.effects.outlineSelectionEffect`) > `BitmapEffectAction.performAction()` rasterizes the document selection
once with `BitmapEffectEngine.createSelectionMask()` > `EffectConfigDialog.open()` (native dialog; preview calls
`BitmapEffectEngine.apply()`) > `definition.apply(source, w, h, values, mask)` =
`BitmapEffectEngine.outlineSelection()` > `maskResult()` > `present()` and the one history memento.

- `js/src/engine/document/effect/BitmapEffectEngine.js`: `outlineSelectionEffect` definition (controls in the
  plugin's order: Outline Width 1..10 = 2; outline color, default primary color, opaque, no alpha slider because the
  plugin hides it; Anti-alias, on; Preserve canvas edges, off) and `outlineSelection()`.
  - Brush matrix as in `GetMatrix`: 255 within the width, 0 from width+1, `trunc(255*(1-(d-w)))` between, 255 when
    Anti-alias is off.
  - Per selected pixel: the largest weight of any point of the (2w+1) window that is outside the selection or the
    canvas is the outline alpha; the opaque color is blended NORMAL over the pixel (PDN integer math).
  - Preserve canvas edges skips pixels within w of the canvas border.
  - The plugin's "scan only the two newest columns after a pixel without a hit" shortcut is ported as is. It differs
    from a full scan only right after a pixel skipped by Preserve canvas edges.
  - A summed-area table of the outside points skips windows without hits (same result, faster).
  - Selection coverage >= 128 counts as inside (the plugin's region is not anti-aliased). `maskResult()` still blends
    partly covered edge pixels (only possible for non-pixel-aligned selections such as ellipses).
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`: new `selection` category with this entry.
- `js/src/engine/document/history/action/actions/document/effect/BitmapEffectAction.js`: new optional definition field
  `fullSelectionNotice`, shown in the dialog when the selection mask is null (nothing or the whole canvas selected),
  the plugin's "Warning: Entire canvas selected." note. The existing `selectionNotice` behavior is unchanged.
- `assets/lang/en.json`: `effects.selection.submenu.name`, `outlineSelectionEffect.name` and
  `outlineSelectionEffect.fullSelectionNotice` (English only).
- `NOTICE.md`: credit line for BoltBait's Outline Selection.
- Icon: the prepared `assets/icons/bb_outline_selection_effect.png`.
- No new `js/src` files, so `gen-imports` / `headers` were not needed.

## Probe

`tests/smoke/bb-outline-selection-001.cjs`, run with
`node tools/agent_control/smoke.cjs --probe tests/smoke/bb-outline-selection-001.cjs --out build/bb-outline-selection-001/run2`
(result PASS; the first run, `run1`, failed on two probe bugs and one reference-model gap, all fixed in the probe,
none in production code).

Level: real mouse clicks on Effects > Selection > Outline Selection, OK and Cancel; real `page.fill` / checkbox
clicks in the dialog. The selection and layer pixels are set up and read through the app API.

What it asserts (expected values derived in the probe from the plugin source, not from production code):

- Menu: Selection submenu and entry with the icon loaded; all other Effects submenus and the Flip entries still there.
- Dialog: title, Outline Width 1..10 = 2, color = primary palette color, Anti-alias on, Preserve canvas edges off,
  no selects; no whole-canvas note with a selection; the note shows with no selection.
- Selection A (L shape: 300x250 rectangle with a 60x60 hole, union an offset 100x200 rectangle):
  hand-derived samples. Outside the edge and inside the hole: untouched. 1 and 2 px inside the edge and against the
  hole: red. 3 px inside: untouched. Concave-corner pixel (498,301): diagonal weight 43, giving (43,0,212,255).
  Width 4 without anti-alias: the same corner geometry gives 255.
- A full-layer comparison against a naive reference render (analytic selection predicate, plugin loop with its
  stateful shortcut): 0 mismatches for width 2 (3480 changed pixels), width 4 without AA (6942) and
  Preserve canvas edges with a canvas-corner selection (1467). Zero changed pixels outside the selection.
- Canvas border: a selection touching the canvas edge is outlined along the border; with Preserve canvas edges the
  border pixels stay while the selection edges inside the canvas are still outlined.
- Single undoable commit: each OK adds exactly one history entry and one undo restores the original image. Cancel
  after a live preview (preview observed showing the yellow outline) restores the image and adds no history entry.
  The selection state is unchanged after OK and after Cancel.

Artifacts: `build/bb-outline-selection-001/run2/bb-outline-selection-001/` (screenshots 01..11 and `console.log`
with the measured outputs above). `run1/` holds the failed first run.

## Left out / limitations

- The plugin's help button and its "Help" window (RTF resource) are not ported; the dialog has no help content.
- The window title "BoltBait's Outline Selection v5.0" is not shown; the dialog uses the standard effect title.
- Preview of large selections runs on the main thread (like the other first-party effects); it is cheap here
  (summed-area skip), but I did not measure timings.
- Observed vs inferred: the pixel math, history and menu results above were observed in the probe. That the
  plugin's visual result matches Paint.NET 5.x was not checked against a real Paint.NET run (no access); it follows the
  decompiled source.
- Pending: `verify.py --profile smoke` (the supervisor runs it).

## What to check

Draw a non-rectangular selection (for example a rectangle plus a second offset rectangle, minus a hole), then
Effects > Selection > Outline Selection. Expect the dialog with Outline Width (default 2), a color, Anti-alias
(checked) and Preserve canvas edges (unchecked). Pressing OK should draw a colored band just INSIDE the selection
edge and around the hole, leaving pixels outside the selection unchanged. The selection stays active, and Ctrl+Z
removes the whole effect in one step. With nothing selected, the dialog shows the "Entire canvas selected" warning;
Cancel changes nothing.
