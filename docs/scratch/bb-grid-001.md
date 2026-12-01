# bb-grid-001: Grid / Checkerboard render effect (R17)

## What changed

Port of BoltBait's Grid / Checkerboard plugin v4.5
(`reference/decompiled/GridCheckerboard/GridCheckerboardEffect/GridCheckerboardEffectPlugin.cs`).

- `js/src/engine/document/effect/BitmapEffectEngine.js`
  - New built-in `gridCheckerboardEffect` (icon `grid_checkerboard_effect.png`, already in `assets/icons/`),
    controls in plugin order: mode (`Draw a Grid` / `Draw a Checker board`), `Size` 1..1000 (10),
    `Line width` 1..100 (1), primary color, secondary choice (`Use source canvas for secondary color` /
    `Use a custom secondary color:`), secondary color.
  - `gridCheckerboard()` is the pixel math. Grid: a pixel is a line when, for some `k < lineWidth`,
    `(x-k) % size == 0 || (y-k) % size == 0`. Checkerboard: primary when column and row cell indexes
    (`floor(pos / size)`) have the same parity (top left cell is primary). Every other pixel is
    the custom secondary color or the source pixel. Coordinates are absolute layer coordinates, as in the plugin.
    Per-column and per-row line flags are precomputed, which gives the same result as the plugin's inner loop.
  - Helpers: `color(..., defaultFrom)`, `readOnlyUnless(control, key, value)`, `paletteColor(primary)`,
    and `defaults()` now calls a control's `defaultFrom` when present.
- `js/src/interface/window/dialog/EffectConfigDialog.js` (outside the listed production files, needed for the
  scope's "read-only"): generic controls with `readOnlyUnless` are disabled (and get the class
  `effect-config-readonly`) unless the named control has the given value. Refreshed on open and on every change.
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`: `gridCheckerboardEffect` added to `render`.
- `assets/lang/en.json`: `gridCheckerboardEffect.name` = "Grid / Checkerboard". The control labels are
  literal strings in the definition, like the other built-ins.
- `NOTICE.md`: one line under "Third-party effect ports".

Call path: Effects menu > Render > `EffectsMenu.CATEGORIES.render` > action `menu.effects.gridCheckerboardEffect`
(ActionRegistry) > `BitmapEffectAction.performAction` > `EffectConfigDialog.open` > `BitmapEffectEngine.apply`
(`definition.apply` > `gridCheckerboard`, then `maskResult` restores pixels outside the selection)
> one `BitmapHistoryMemento`.

## Colors

- Defaults: palette primary and secondary at dialog open, read from `FormRegistry.get("colorsForm")`
  (`mainColor` / `secondaryColor`); black and white if the palette is not available. Observed in the probe:
  with red/blue in the palette the dialog showed `#ff0000` / `#0000ff`. As for every built-in, the last
  values used are remembered and offered on the next open instead of the palette.
- The plugin's initial value keeps the palette alpha and the plugin writes the color's alpha. The built-in
  color control is an opaque `#rrggbb` input, so colors are written with alpha 255. Not checked: what happens
  in the plugin with a translucent palette color.

## Evidence

- Probe `tests/smoke/bb-grid-001.cjs`, artifacts `build/bb-grid-001/probe/bb-grid-001/` (screenshots,
  `console.log`); result `PASS bb-grid-001`, about 6 s. (`failure.png` in that folder is left from my first run, which
  failed on a wrong Cancel selector in the probe; the final run passed.)
- Real clicks: Effects, Render, entry, OK, Cancel, History via undo/redo API. Number inputs via `page.fill`, choice
  lists via `page.selectOption` (DOM events). The native color pickers cannot be clicked, so custom colors were set by
  assigning the input value and dispatching `input` (event level, not picker level). Pixels and history were read
  through the app API.
- Asserted: menu entry and icon; plugin labels, ranges and defaults; palette defaults; Line width disabled for
  checkerboard and secondary color disabled for source canvas, with re-enabling; Cancel adds no history and restores pixels;
  grid 10/1 compared on every pixel against the plugin's own loops (computed in the probe) plus sample pixels (line pixel
  is primary, between lines the source); grid 37/45 with custom colors (width larger than the first cell); checkerboard
  with source and with custom secondary inside a rectangular selection (outside unchanged); each apply adds exactly one
  history entry; undo restores the original pixels, redo reapplies.
- Checks run: `npm run lint` ok, `npx webpack --config webpack.config.js` ok, `npm run check-headers` ok,
  `verify.py --profile quick` PASS. `verify.py --profile smoke` is pending (the supervisor runs it). `gen-imports`
  and `headers` were not needed (no new `js/src` files).

## Left out / unknown

- Preview-time visual state: the disabled Line width slider and the disabled secondary color swatch are
  disabled in the DOM but have no extra styling beyond the browser default (the number box greys out, the slider
  and swatch look almost unchanged in `05-dialog-checkerboard-source.png`). CSS was out of scope.
- The plugin's help/about text (v4.5 copyright) is not shown.
- Worker rendering is not used for this effect, none is needed.

## What to check

Effects > Render > Grid / Checkerboard. Set the palette to two colors first.
1. Default dialog: grid, Size 10, Line width 1, the primary color field shows the palette primary, "Use source
   canvas..." selected, the secondary field is disabled. OK draws 1 px lines on a 10 px lattice (lines at x = 0, 10, 20...
   and y = 0, 10, 20...) and the image shows through between them.
2. Choose "Draw a Checker board": Line width greys out. OK gives 10 px cells, top left cell in the primary color, and
   the image in the alternate cells. Choosing "Use a custom secondary color:" enables the secondary color and fills
   the alternate cells with it.
3. With a selection, only the selection is changed. Ctrl+Z restores the image, with one history entry per apply.
Observed: all of the above through the probe. Inferred: the look of the native color picker popup.
