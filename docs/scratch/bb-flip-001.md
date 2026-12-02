# bb-flip-001: Flip Horizontal and Flip Vertical (R9 + R10)

Ported after BoltBait's Flip plugin (`reference/decompiled/Flip/Flip/FlipHEffect.cs`, `FlipVEffect.cs`).

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`
  - New `EFFECTS.flipHorizontalEffect` and `EFFECTS.flipVerticalEffect`: spatial definitions
    (`configurableSpatial`) with no controls, so no dialog opens (`BitmapEffectAction` takes the
    `controls.length === 0` path).
  - New `BitmapEffectEngine.flip(source, width, height, mask, horizontal)`. It is the plugin's pixel math:
    `dst[x, y] = src[right - 1 - (x - left), y]` (horizontal) and
    `dst[x, y] = src[x, bottom - 1 - (y - top)]` (vertical), where left/top/right/bottom are the
    selection bounds, taken from `PluginPixels.selectionBounds(mask, ...)`. No selection or a full
    selection gives a null mask and so the whole image.
  - Why spatial and not `instant`: `instant` transforms get one pixel at a time and cannot read another
    pixel. Selection handling is the existing `BitmapEffectEngine.apply` -> `maskResult`, which restores
    pixels outside the selection and blends antialiased edges, the same as the other built-ins.
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`
  - New `ROOT_EFFECTS` list. `createEffectEntries` builds the root entries from the built-in root
    effects plus root plugin effects, sorts them together by name, and adds them after a separator that
    follows the submenus. The separator only appears if there is at least one root entry.
  - The per-effect entry creation moved from `createCategory` into `createBuiltInEntry(id)`, which both
    paths use. Output for the existing submenus is unchanged.
- `assets/lang/en.json`: `flipHorizontalEffect.name` = "Flip Horizontal" and `flipVerticalEffect.name` =
  "Flip Vertical" (the plugin's labels). Icons are `assets/icons/flip_horizontal_effect.png` and
  `flip_vertical_effect.png`, as copied by the lead.
- `NOTICE.md`: new "Third-party effect ports" section with one line for each effect crediting BoltBait.
- `tests/smoke/bb-flip-001.cjs`: the probe (below).

Production call path: Effects menu click (`EffectsMenu.open`) -> root `DropEntry` created by
`createBuiltInEntry` -> `BitmapEffectAction.runPerformAction` -> `performAction` -> `BitmapEffectEngine.apply`
-> `definition.apply` -> `BitmapEffectEngine.flip`, then `maskResult` -> `BitmapHistoryMemento` pushed
to history (one entry per apply).

## Probe and artifacts

`node tools/agent_control/smoke.cjs --probe tests/smoke/bb-flip-001.cjs --out build/bb-flip-001/run2`
-> PASS. Artifacts: `build/bb-flip-001/run2/bb-flip-001/` (`console.log` and screenshots
`01-effects-menu-root-entries.png` through `05-flipVerticalEffect-selection.png`).

Level of each check (observed, not inferred):
- Real mouse clicks: opening Effects, clicking each entry.
- Read through the DOM after those clicks: entry order (nine submenus, a separator, then Flip Horizontal
  and Flip Vertical as the last entries) and that both icons load.
- Read through `getImageData()` on an 800x600 image where every pixel depends on x and y: every pixel
  compared with the expected mirror; with a selection (x=101, y=53, 211x97) pixels inside mirror about the
  selection bounds and pixels outside are byte-identical to the original.
- History checked through `getUndoStack().length`: exactly one entry per apply (with and without a
  selection). Undo restores the original pixels, redo reapplies. Flip Horizontal twice returns the
  original (two entries). The Repeat entry appears after a flip ran.
- Selections were set with the Selection API (`setContinuation` + `commitContinuation`), not the Rectangle
  Select tool, and undo/redo used `History.stepBackward/stepForward`, not the toolbar buttons.

Other checks run: `npm run lint` (clean), `npx webpack --config webpack.config.js` (ok),
`npm run check-headers` (ok), `verify.py --profile quick` (PASS). `verify.py --profile smoke` is pending; the
supervisor runs it.

## Left out / notes

- `npm run gen-imports` and `npm run headers` were not needed: no `js/src` files were added.
- Non-rectangular selections were not probed. The code path is the same (bounds from the mask, then
  `maskResult`), but I did not observe it. In the plugin, pixels inside the selection take their value from
  the mirrored position within the bounds, even when that position is outside the selection; this port does
  the same.
- Screenshot 01 was taken during the menu's fade-in, so the popup is semi-transparent; the entries are
  readable.
- The effect remembers no values and has no shortcut. It is registered like the other `EFFECTS`, so it also
  appears in the plugin API list (`paintDotJs.effects`) and can be repeated with Repeat.

## What to check

Effects menu: below the submenus and a separator, Flip Horizontal and Flip Vertical with their icons. Open an
image, click Flip Horizontal: the image mirrors left to right with no dialog, and History gets one
"Flip Horizontal" entry; Ctrl+Z reverts it. Make a rectangular selection and repeat: only the selected
region mirrors, about the selection's own edges. Flip Vertical does the same top to bottom.
