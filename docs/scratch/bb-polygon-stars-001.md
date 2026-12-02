# bb-polygon-stars-001: Polygon / Stars (Effects > Render)

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`: new built-in `polygonStarsEffect` (icon
  `bb_polygon_stars_effect.png`), `polygonStars()` and the helper `polygonThinLine()`, a port of BoltBait's
  Polygon / Stars v4.5 render (`reference/decompiled/Polygon/PolygonEffect/PolygonEffectPlugin.cs`).
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`: `polygonStarsEffect` added to the Render category.
- `assets/lang/en.json`: `polygonStarsEffect.name` = "Polygon / Stars".
- `NOTICE.md`: Polygon / Stars credited to BoltBait.
- `EffectConfigDialog.js` needed no change: the generic dialog already renders range, color and checkbox controls.
- New probe: `tests/smoke/bb-polygon-stars-001.cjs`.

## Production call path

Effects menu click -> `EffectsMenu.createCategory("render", ...)` -> `createBuiltInEntry("polygonStarsEffect")`
(action `menu.effects.polygonStarsEffect`, registered by `ActionRegistry` from `BitmapEffectEngine.EFFECTS`)
-> `BitmapEffectAction.performAction` -> `EffectConfigDialog.open` (generic controls) ->
`BitmapEffectEngine.apply` -> `definition.apply` -> `polygonStars(source, w, h, values, mask)` ->
`maskResult` (restores pixels outside the selection) -> one history entry.

## Port details (from the source)

- Controls, in the plugin's property order, with the plugin's `OnCreatePropertyCollection` defaults and ranges
  (the class field initializers 1.0 / 45 are overwritten by the property values and are not the defaults):
  Vertices 3..100 = 5; Star depth 0..1 = 0 (step 0.01); Size/Orientation 0.01..1 = 0.9 (step 0.01);
  angle -180..180 = 90; Line width 1..100 = 2; color = palette primary (fallback black); Anti-Aliased = on.
- Geometry is framed by the selection bounds (whole image with no selection). Center = bounds center with integer
  halves (`(right - left) / 2 + left`). Radius = `min(cx - left, cy - top) * Size`.
- Vertex `i` is at `(360 / n * i - Angle)` degrees: `x = r cos + cx`, `y = r sin + cy`. Angle 90 puts vertex 0 straight up.
- Each vertex joins the one `skip` steps on: `skip = trunc((n - 0.5) / 2 * depth) + 1`, minus one when it reaches
  `(n - 0.5) / 2`. Depth 0 is the polygon; depth 1 is the densest star (pentagram for 5, hexagram for 6).
- Strokes use round caps in the chosen opaque color, drawn over the source (not filled; the shape is an outline).
- Anti-aliased: canvas 2D strokes (round caps) on a transparent canvas, composited over the source with
  source-over rounding. Not anti-aliased with width 1: the plugin's `DrawThinLine`, ported (starts at the truncated
  vertex, steps along the longer axis, rounds half up). Not anti-aliased with width > 1: see limitations.

## Deviations and limitations

- **Angle control.** The plugin's angle chooser has an empty label and is a dial; paint.js has no dial in the generic
  dialog, so it is a slider labelled "Angle". Values and range match.
- **Color alpha.** The plugin's color is forced opaque (`ToOpaqueInt32`), so no alpha slider is needed.
- **Aliased wide lines (inferred).** GDI+'s non-anti-aliased rasterizer for width > 1 is not in the decompiled
  source. I light every pixel whose center is within half the line width of the segment (a capsule, so round caps).
  This matches GDI+ closely but not necessarily pixel for pixel.
- **Anti-aliased edges (inferred).** Edge coverage comes from the browser's canvas rasterizer, not GDI+, so edge
  pixel values can differ slightly from Paint.NET. Geometry (vertices, lines, orientation) is the same.
- **Dialog values persist.** The dialog remembers the last-used values within a session (existing app behavior,
  not changed here); the palette primary color only seeds the first open.
- The selection bound is the bounding box of the selection mask, as the plugin's `GetBoundsInt`. Non-rectangular
  selections use the bounding box for geometry and the mask for coverage.
- The plugin's help window and cancellation checks are not ported (no equivalent in the generic dialog).

## Probe and artifacts

`node tools/agent_control/smoke.cjs --probe tests/smoke/bb-polygon-stars-001.cjs --out build/bb-polygon-stars-001/run2`
-> PASS. Artifacts: `build/bb-polygon-stars-001/run2/bb-polygon-stars-001/` (01-render-submenu, 02-dialog-defaults,
03-dialog-hexagon, 04-hexagon, 05-dialog-star, 06-star-antialiased, 07-dialog-selection, 08-selection, and
`console.log` with measured outputs). `run1/` is an earlier run that failed because the probe assumed the dialog
reset to defaults on each open; it keeps the last values. That was a probe bug, fixed with a `configure()` helper.

Level of each check:
- Real mouse input: Effects menu, Render submenu, entry click, the Anti-Aliased checkbox, OK / Cancel; number
  inputs via `page.fill` (input events). The native color picker was driven by setting the input value and dispatching `input`.
- App API (`page.evaluate`): selections, history length, undo/redo, pixel reads.

The expected geometry is derived in the probe from the plugin rule, not from the production code.

Observed (probe log): Render submenu lists Clouds | Grid / Checkerboard | Julia Fractal | Mandelbrot Fractal |
Polygon / Stars; icon loads. Dialog: Vertices 3..100 = 5, Star depth 0..1 step 0.01 = 0, Size/Orientation
0.01..1 = 0.9, Angle -180..180 = 90, Line width 1..100 = 2, one color input, Anti-Aliased checked.
- Cancel after changing values: no history entry, 0 changed pixels.
- Hexagon (whole 800x600, 6 vertices, depth 0, size 0.9, angle 90, width 3, aliased): center 400,300, radius 270;
  full-image comparison against the capsule rule: 0 wrong of 480000, 4856 stroke pixels. Each of the 6 vertices and
  6 edge midpoints is red; none of the 6 `i -> i+2` chord midpoints is; the top vertex pixel is red; the center is
  untouched (outline, not filled). One history entry; undo restores 0 changed pixels; redo reapplies.
- Pentagram (whole image, 5 vertices, depth 1, size 0.8, angle 0, width 4, anti-aliased): derived skip 2, vertex 0
  to the right. All 5 vertices and 5 `i -> i+2` midpoints are red; the 5 pentagon-edge midpoints are not; 6798 solid
  and 4424 blended edge pixels; the corners, the center and a far point are unchanged. One history entry; undo restores.
- Offset selection (rect 53,41 201x119; pentagram, width 1, aliased): center 153,100, radius 53.10, 452 changed
  pixels, all inside [53,254) x [41,160); zero changed outside; the top vertex pixel is (153,46) (the plugin truncates
  the vertex 46.9). Pixels just outside the rectangle edges and the image corners are unchanged. One history entry; undo restores.

Inferred, not observed: GDI+ pixel parity for aliased width > 1 and for anti-aliased edges (see limitations).
I did not compare against a running Paint.NET.

Checks run by me: `npm run lint` (ok), `npm run check-headers` (ok), `npx webpack --config webpack.config.js` (ok),
`verify.py --profile quick` (PASS), the focused probe (PASS). `verify.py --profile smoke`: pending, run by the supervisor.
`gen-imports` and `headers` were not needed (no `js/src` files added).

## What to check

Open an image, choose Effects > Render > Polygon / Stars. Expected: the pentagon icon and a dialog with Vertices (5),
Star depth (0), Size/Orientation (0.9), Angle (90), Line width (2), a color input (the primary color) and a checked
Anti-Aliased box. The preview shows a pentagon outline with one vertex straight up. Raise Star depth to 1: a
pentagram. Set Angle to 0: a vertex points right. Clear Anti-Aliased with Line width 1: hard single-pixel lines.
Make an off-center rectangular selection and apply: the shape is centered in and sized by the selection, and nothing
outside it changes. Cancel leaves the image and history unchanged; OK adds one "Polygon / Stars" history entry that
Undo removes.
