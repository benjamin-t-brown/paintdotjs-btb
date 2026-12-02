# bb-remove-dust-001: Remove Dust (Effects > Photo)

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`: new `removeDustEffect` definition (one choice
  list, `Dust Color`: White (default) / Black) and `BitmapEffectEngine.removeDust()`.
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`: `removeDustEffect` added to the `photo`
  category, after Red Eye Removal. No other entry, action or shortcut touched.
- `assets/lang/en.json`: `removeDustEffect.name` = "Remove Dust".
- `NOTICE.md`: Remove Dust credited to BoltBait (RemoveDust plugin) in the third-party ports list.
- `tests/smoke/bb-remove-dust-001.cjs`: focused probe.
- Icon: the prepared `assets/icons/bb_remove_dust_effect.png` (already present, not modified).

Production call path: Effects menu (`EffectsMenu.CATEGORIES.photo`) -> built-in effect action for
`removeDustEffect` -> `EffectConfigDialog` (native select control, live preview) ->
`BitmapEffectEngine.apply()` -> `definition.apply` -> `BitmapEffectEngine.removeDust()` -> `maskResult()`
for the selection -> one history entry on OK.

## What the plugin actually does (differs from the task text)

The task scope mentions a "threshold" and a "neighboring pixel scan". The decompiled source
(`RemoveDustEffectPlugin.cs`) has neither. Its only property is `Amount1`, a list choice labelled
"Dust Color" with White (default, value 0) and Black (value 1). `Render` walks each row of the render
rectangle with two pointers. The "left" pointer starts on the first pixel itself and then trails the
current pixel by one. Each output pixel is the Paint.NET blend op applied to (left source pixel, current
source pixel): `darkenOp` (layer blend mode 11) for White, `lightenOp` (mode 10) for Black, both at
opacity 255. Both operands are read from the source surface, never from the output.

I implemented exactly that; I did not invent a threshold. Consequences, all observed in the probe:

- White (Darken): a 1px light speck disappears; a 1px dark speck survives and grows one pixel to the
  right; light regions lose their left column; dark regions gain a column on the right.
- Black (Lighten): the mirror image.
- Only the horizontal neighbour is used, so a 1px-tall light line survives White mode (shortened on its
  left) and rows above/below a feature are untouched.
- Boundary: the first pixel of each row of the render rectangle pairs with itself, so it never reads a
  pixel outside the rectangle. With a selection, the rectangle is the selection bounds, so the pixel at
  the selection's left edge ignores the unselected pixel to its left.

## Probe and artifacts

`node tools/agent_control/smoke.cjs --probe tests/smoke/bb-remove-dust-001.cjs --out build/bb-remove-dust-001/probe`
-> PASS. Artifacts: `build/bb-remove-dust-001/probe/bb-remove-dust-001/` (7 screenshots, `console.log`
with the measured samples).

Level of each check:

- Real mouse input: opening Effects, the Photo submenu, the entry, OK and Cancel. The menu list, icon
  load, dialog title, control count, label, choices and default were read from the real DOM.
- Real DOM input: Dust Color set with `page.selectOption` (fires `change`).
- App API (`page.evaluate`): fixture setup, selection, pixels, history stack, undo/redo.
- Expected pixels are independent of the production code: hand-derived samples (strings in the probe)
  plus a floating point model of the pair rule compared on every pixel of the 800x600 image.

Measured (from `console.log`): White whole image 79 pixels changed, 0 mismatches; Black 82 changed, 0
mismatches; White inside the selection [150,250) x [90,130): 10 changed, 0 mismatches. One history entry
per OK; Cancel adds none and restores the original pixels; undo and redo verified.

Selection boundary check: the fixture has a dark pixel at (149,95) and a light pixel at (150,95).
Inside a selection starting at x=150 the light pixel stays 255 (pairs with itself); the whole-image run
would darken it. Pixels outside the selection, including ones the whole-image run changes, are unchanged.

## Other checks

- `npm run lint`, `npx webpack --config webpack.config.js`, `npm run check-headers`,
  `python3 tools/agent_control/verify.py --profile quick`: pass.
- `verify.py --profile smoke`: pending, the supervisor runs it.
- No new `js/src` file, so `gen-imports` was not needed.

## Limitations and inferences

- Inferred, not observed against Paint.NET: the lower/upper alpha weighting of the Lighten/Darken blend
  for partly transparent pixels follows the Paint.NET blend op formula as I know it
  (lower-only, upper-only and overlap weights, integer division). I cannot run the original, so
  partly transparent pixels are only checked to within 2 of a floating point model. Fully transparent
  pairs become (0,0,0,0), as the formula returns 0 when the total alpha is 0. Opaque pixels, which the
  plugin is used on in practice, are exact.
- Paint.NET renders in host-chosen rectangles. For a non-rectangular selection its per-row rectangles
  could start inside the selection bounds; here the left boundary is the selection's bounding box, and
  the selection mask is applied afterwards. The result inside a rectangular selection is exact; for
  irregular selections, pixels at the left edge of a row inside the bounds but not at the bounds' left
  edge use their (possibly unselected) left neighbour. Not tested.
- The plugin's help window, its dialog title ("BoltBait's Remove Dust v4.5") and its Paint.NET effect
  flags were not ported; the native dialog title is "Remove Dust".
- The dialog remembers the last confirmed choice across openings (existing behaviour, not changed).

## What to check

Effects > Photo > Remove Dust (icon next to the name). Dialog shows one list, "Dust Color", default
White, options White and Black. On an image with a few isolated light specks on a darker background,
White removes 1px light specks and leaves dark ones; Black does the opposite. The effect only looks at
the pixel to the left, so it shifts hard edges by one pixel and does not touch a thin horizontal light
line. With a rectangle selected, only the selection changes and its first column does not read the
pixel left of it. OK adds one history entry; Cancel adds none; Ctrl+Z restores the image.
