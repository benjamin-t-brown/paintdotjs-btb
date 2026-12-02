# bb-dimensions-001: Dimensions (Effects > Render)

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`: new built-in `dimensionsEffect` (icon
  `bb_dimensions_effect.png`), `dimensions()` and `roundHalfEven()`, a port of BoltBait's Dimensions v1.3 render
  (`reference/decompiled/Dimensions/DimensionsEffect/DimensionsEffectPlugin.cs`). Also a new `text()` control factory.
- `js/src/interface/window/dialog/EffectConfigDialog.js`: the generic text input honors a control's `maxLength`
  (the plugin's Label is limited to 255; the old fixed limit of 4096 is the fallback).
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`: `dimensionsEffect` added to the Render category.
- `assets/lang/en.json`: `dimensionsEffect.name` = "Dimensions".
- `NOTICE.md`: Dimensions credited to BoltBait.
- New probe: `tests/smoke/bb-dimensions-001.cjs`.

## Production call path

Effects menu click -> `EffectsMenu.createCategory("render", ...)` -> `createBuiltInEntry("dimensionsEffect")`
(action `menu.effects.dimensionsEffect`, registered by `ActionRegistry` from `BitmapEffectEngine.EFFECTS`)
-> `BitmapEffectAction.performAction` -> `EffectConfigDialog.open` (generic controls, live preview) ->
`BitmapEffectEngine.apply` -> `definition.apply` -> `dimensions(source, w, h, values, mask)` ->
`maskResult` (restores pixels outside the selection) -> one history entry.

## Port details (from the source)

- Controls in the plugin's property order, with its `OnCreatePropertyCollection` defaults and ranges: Start Position
  (-0.9, 0) and End Position (0.9, 0), each -1..1 (the plugin's vector control is an X and a Y slider here, step
  0.01); Line Width 1..100 = 3; color = palette primary (fallback black), forced opaque as in the plugin; Label, text
  up to 255 characters, empty; Rotate Label = on; Ticks = on.
- Endpoints are fractions of the selection bounds (whole image with no selection):
  `pixel = round((v + 1) / 2 * extent) + origin`, with `Math.Round`'s half-to-even rule (`roundHalfEven`), so
  50.5 -> 50 and 58.5 -> 58.
- The rotation angle comes from the unrounded float endpoints (`atan2(dx, dy) - 90`, rotating by its negative), the
  drawing from the rounded ones, as the plugin does. The result is the line direction, clockwise in y-down space.
- Arrow heads: a filled triangle with its tip on the endpoint, 3 line widths long and 6 wide, its body running along
  the line, rotated about the tip. Start and end are mirror images.
- Ticks (if on): a bar one line width wide and 9 line widths tall in the head's frame, from 3 line widths before
  the tip to 6 after it. Start: x in [-w, 0]; end: x in [0, w] (the source's asymmetric rectangles, kept).
- Line: width = Line Width between the endpoints, anti-aliased.
- Label: Arial, `DpiY * (3 * width) / 72` px (4 line widths at 96 dpi), centered on the whole-pixel midpoint
  (`(x1 + x2) / 2` truncated). With Rotate Label on it is rotated by the line angle and not flipped, so reversed
  endpoints give upside-down text, as in the plugin. First a transparent stroke 3 line widths wide is cut around the
  glyphs (the source's `SourceCopy` pen) so the line does not run through the text; then the glyphs are filled.
- The layer is composited over the source with normal blending (source-over, rounding as the other ports).
- Coincident endpoints: the angle is 0, the two heads overlap, and no line is drawn. Not covered by a probe check.

## Deviations and limitations

- **No automatic distance.** The plugin does not measure anything: the Label is the text the user types, drawn as is.
  The task text mentions an "expected distance label"; I ported the source and did not add a computed label, as that
  would be a product decision. The probe checks the typed label ("88") at the midpoint.
- **Arrow-anchor caps (inferred).** The plugin sets GDI+ `ArrowAnchor` caps on the line. I draw the line with flat
  ends from the point where each head is one line width wide, which lies fully under the head, so it looks like the
  plugin's output; the exact GDI+ anchor shape was not available to compare.
- **Text metrics (inferred).** Glyphs come from the browser's canvas using Arial (fallbacks Helvetica / sans-serif),
  with the baseline placed so the line box is centered as GDI+'s centered `StringFormat` does (Arial ascent 0.905 em,
  descent 0.212 em). 96 dpi is assumed for `DpiY`. Glyph edges can differ from GDI+ by a pixel; geometry is the same.
- **Edge coverage (inferred).** Anti-aliasing comes from the canvas rasterizer, not GDI+.
- **Vector controls.** The plugin's preview-image position pickers are two sliders each; values and ranges match.
- The plugin's help window and cancellation checks are not ported (no equivalent in the generic dialog). The dialog
  remembers the last-used values within a session (existing behavior).

## Probe and artifacts

`node tools/agent_control/smoke.cjs --probe tests/smoke/bb-dimensions-001.cjs --out build/bb-dimensions-001/run1`
-> PASS. Artifacts: `build/bb-dimensions-001/run1/bb-dimensions-001/` (01-render-submenu, 02-dialog-defaults,
dialog and result screenshots for each case, and `console.log` with measured outputs).

Level of each check:
- Real mouse input: Effects menu, Render submenu, entry click, checkboxes, OK / Cancel. Number and text inputs via
  `page.fill` (input events). The native color picker was driven by setting the input value and dispatching `input`.
- App API (`page.evaluate`): selections, history length, undo, pixel reads.

Expected points are derived in the probe from the plugin rules (half-even endpoint rounding, head and tick
geometry, line direction), not from the production code.

Observed (probe log and assertions):
- Render submenu: Clouds | Dimensions | Grid / Checkerboard | Julia Fractal | Mandelbrot Fractal | Polygon / Stars;
  the `bb_dimensions_effect.png` icon loads. Dialog: the five number controls with the ranges and defaults above, one
  color, Label (255 limit, empty), Rotate Label and Ticks checked.
- Cancel after editing: no history entry, 0 changed pixels.
- Horizontal (whole 800x600, (-0.5, 0) -> (0.5, 0), width 4, ticks on): endpoints (200,300) and (600,300). Line
  rows 298..301 red, rows 297 and 302 untouched; both heads' interior red and just outside untouched; both ticks red
  at 10 above and 22 below the endpoint row and untouched 14 above / 26 below; left of the start tick and right of
  the end tick untouched. One history entry; undo restores all pixels. Ticks off: heads and line remain, ticks absent.
- Diagonal (-0.5,-0.5) -> (0.5,0.5) and the reversed order: line pixels red along the axis, red 0.4 px off it,
  untouched 6 px off it; heads red inside and untouched outside and beyond the tips, for both orders.
- Label "88" at the midpoint: 52 changed glyph pixels above the line row; the line is cut near the text (412,300 kept)
  and present beyond the halo (425,300). Vertical line: with Rotate Label off 13 changed pixels in a box right of the
  text's horizontal extent, with it on 0 (the text is turned along the line).
- Selection (53,41, 202x117, (-0.5,0) -> (0.5,0), width 2): half-even endpoints (103, 99) distinguish from half-up
  (104, 100): the tip column and the row below the line are untouched. 336 pixels changed, 0 outside the rectangle.
  One history entry; undo restores.
- Boundary (endpoints on the selection edges (53,99) and (255,99), ticks on): heads inside drawn, both ticks (outside
  the rectangle) and the pixels just outside untouched; 0 changed pixels outside. Undo restores.

Inferred, not observed: GDI+ pixel parity for glyphs, anti-aliased edges and the arrow-anchor caps. I did not
compare against a running Paint.NET. The coincident-endpoint case is derived from the source, not probed.

Checks run by me: `npm run lint` (ok), `npm run check-headers` (ok), `npx webpack --config webpack.config.js` (ok),
`verify.py --profile quick` (PASS), the focused probe (PASS). `verify.py --profile smoke`: pending, run by the
supervisor. `gen-imports` and `headers` were not needed (no `js/src` files added).

## What to check

Open an image, choose Effects > Render > Dimensions. Expected: the Dimensions icon and a dialog with Start Position
X/Y (-0.9, 0), End Position X/Y (0.9, 0), Line Width (3), a color input (the primary color), a Label field, and
checked Rotate Label and Ticks boxes. The preview shows a double-headed arrow across the image with a tick bar at each
end. Type a label such as "120 px": it appears centered on the line, with the line cut around it. Move the End
Position Y to 0.5: the arrow tilts and the label turns with it; clear Rotate Label and the text stays horizontal.
Clear Ticks to remove the end bars. Make a selection: the arrow is placed inside the selection's bounds and nothing
outside the selection changes. Cancel leaves the image and history unchanged; OK adds one "Dimensions" history entry
that Undo removes.
