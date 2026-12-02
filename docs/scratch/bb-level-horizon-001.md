# bb-level-horizon-001: Level Horizon/Plumb Bob (Effects > Photo)

Port of BoltBait's Level Horizon/Plumb Bob (LevelHorizon plugin v4.6, `LevelHorizonEffectPlugin.cs`). Credited in NOTICE.md.

## What changed

| File | Change |
| --- | --- |
| `js/src/engine/document/effect/BitmapEffectEngine.js` | New `levelHorizonEffect` in `EFFECTS`; `vector()` control helper; `levelHorizonGeometry()`, `floatToString()`, `levelHorizon()`, `levelHorizonGuidelines()`. `ROTATE_ZOOM.apply` gained an optional `preserveBackground` flag (off by default, so Layers > Rotate/Zoom is unchanged). |
| `js/src/interface/panel/header/main/menu/EffectsMenu.js` | `levelHorizonEffect` added to the Photo category. Other entries are untouched. |
| `assets/lang/en.json` | `levelHorizonEffect.name` = "Level Horizon/Plumb Bob". |
| `js/src/interface/window/dialog/EffectConfigDialog.js` | New control type `vector` (`createVectorControl`). It is a thumbnail picker plus X and Y sliders and number boxes. The dialog redraws all vector pickers on any change, so each shows the other endpoint and the line between them. `createGenericControl` now receives the dialog options. |
| `js/src/interface/window/effect/VectorPicker.js` (new) | The thumbnail canvas. It shows the selection bounds, has a draggable "+", and supports arrow keys (0.01, or 0.1 with Shift) and read-only state. |
| `js/src/engine/document/history/action/actions/document/effect/BitmapEffectAction.js` | Passes `selectionBounds` to the dialog so the thumbnail shows the selection bounds. |
| `css/window.css` | Three small rules for the picker. This file is not in the task's `production_files` list; it was the only way to style the new canvas natively. |
| `NOTICE.md`, `index.html` (`gen-imports`) | Attribution line; script tag for `VectorPicker.js`. |
| `tests/smoke/bb-level-horizon-001.cjs` (new) | The probe. |

`js/src/engine/document/DocumentWorkspace.js` is on the task's file list but did not need changes.

## Production call path

Effects menu > Photo > "Level Horizon/Plumb Bob" runs the auto-registered action `menu.effects.levelHorizonEffect`. `ActionRegistry` registers every `BitmapEffectEngine.EFFECTS` entry. The rest of the path:

1. `BitmapEffectAction.performAction` reads the layer, builds the selection mask and opens `EffectConfigDialog.open({controls, selectionBounds, source, onPreview})`.
2. Each dialog change calls `preview(values)`, which calls `BitmapEffectEngine.apply`, then `definition.apply`, then `levelHorizon(source, w, h, values, mask)`. The preview is painted on the real layer.
3. `levelHorizon` takes the selection bounds from `PluginPixels.selectionBounds(mask)`; that is the whole layer when nothing is selected. With guidelines on it returns `levelHorizonGuidelines`. With guidelines off it calls `ROTATE_ZOOM.apply` with these values:
   - angle = -(geometry angle)
   - roll direction and amount = 0
   - pan = 0
   - zoom, sampling = linear
   - tiling = wrap if the Tiling box is checked, otherwise none
   - preserveBackground from the checkbox
4. `maskResult` limits the output to the selection.
5. OK commits through the existing `BitmapHistoryMemento`, giving one history entry. Cancel or Escape calls `present(source)` and adds no history entry.

## Port details

- **Endpoints:** normalized -1..1 in doubles, mapped into `Left + (v + 1) / 2 * (Right - Left)` (and the same for top/bottom), then rounded to float32, as in the C# `Render`.
- **Angle:** `atan2(dx, dy) * 180 / PI - 90` in float32; a zero vector gives 0. It counts as a horizon (↔) when the angle is in (-45, 45) or (-225, -135). Otherwise 90 is added and it is a plumb line (↕). In practice the effect turns start→end to point along +x for horizon-like lines, or along +y (top to bottom) otherwise. So swapping the endpoints of a horizon also flips the image by a half turn.
- **Guidelines:** a white 5 px line with a black dashed 2 px line over it. At each endpoint there is a 10 px cross, white 5 px with red 2 px on top. The text "↔ -5.710594°" is drawn at the top-left of the selection bounds, with a white +1,+1 shadow. The number format is C# float shortest round-trip, in `floatToString`.
- **Controls:** same order, defaults and ranges as the plugin.
  - Start (-0.9, -0.33) and End (0.9, -0.33), each -1..1 with 0.01 step in the number box.
  - Show guidelines (on), Zoom 0.06..16 (1), Tiling (off), Preserve background (off).
  - The endpoints are read-only unless guidelines are on. Zoom, Tiling and Preserve background are read-only while guidelines are on.
  - The captions and the "Move + for rough placement..." hint are the plugin's text.

## Probe and evidence

Run: `node tools/agent_control/smoke.cjs --probe tests/smoke/bb-level-horizon-001.cjs --out build/bb-level-horizon-001/run2` → **PASS** (about 15 s).
- Screenshots and console log: `build/bb-level-horizon-001/run2/bb-level-horizon-001/`. These include `02-dialog-defaults`, `03-horizon-guides`, `04-horizon-preview`, `05-plumb-preview`, `07-selection-preview`, `tiling`, `preserve` and `zoom`.
- `build/bb-level-horizon-001/run1/` is a failing first run, kept only as a record. In that run the probe's click on the guidelines checkbox missed because the dialog scrolls. The probe now scrolls controls into view first.

Level of each check:
- **Real input:** the menu path (Effects > Photo), the dialog OK and Cancel buttons, the guidelines, Tiling and Preserve checkboxes, and the thumbnail endpoint drags (mouse down, move, up on the picker canvas).
- **Real input via `page.locator().fill`:** the X/Y number boxes (typed values for the corner mapping, the coincident case and zoom).
- **App API:** the selection, history length, undo and pixel reads.

Expected values are derived independently of production code. The fixtures are unantialiased analytic images: sky/ground split by y = 300 + 0.1 (x − 400), and red/blue split by x = 400 + 0.1 (y − 300). The expected pixels come from inverse-mapping each sample through the rotation the geometry asks for, using the endpoint values read back from the dialog. Samples within 4 px of a fixture boundary or the canvas edge are skipped.

| Case | Result |
| --- | --- |
| Sloped horizon (right end lower), real drags | 1853 samples, 0 mismatches. Leveling angle 5.711° counterclockwise. Spot checks: (700,310) becomes ground and (100,290) becomes sky. An uncovered corner is transparent. |
| Tilted plumb line (bottom end right) | 1853 samples, 0 mismatches. -5.711° (clockwise). Spot checks at (390/410, 40/560). |
| Offset selection (200,100) 400x300, drags on the selection thumbnail | 1900 samples, 0 mismatches. Zero changed pixels outside the selection, in both the preview and the commit. |
| Selection corners typed (-1,-1) and (1,1) | Red cross arms at (200,105) and (599,395), the selection corners. |
| Text at top-left of the bounds | Dark text pixels in the selection corner. |
| Coincident endpoints (both at (0.25, -0.4)) | The preview and the commit leave zero changed pixels; one history entry. |
| Reversed endpoints | -174.289°, 1853 samples, 0 mismatches: leveled and upside down. |
| Tiling on | No transparent samples; all four corners opaque. |
| Preserve background on | No transparent samples; corners keep the original. |
| Zoom 2 | 1850 samples, 0 mismatches; commit equals the preview. |
| Cancel (after editing) | The history length is unchanged and every pixel is restored. |
| OK | Exactly +1 history entry; one Undo restores every pixel. |
| OK with guidelines left on | One entry containing the baked guides, as the plugin does. |
| Menu and dialog | Entry text and prepared icon `bb_level_horizon_effect.png` loaded; Landscape, Vignette, Glow, Sharpen, Meme Maker and both Seam Carving entries still listed. Defaults, ranges and read-only rules are asserted. |

Also run: `npm run gen-imports`, `npm run headers` (0 files needed updating), `npx webpack --config webpack.config.js` (built, only the usual size warnings), `npm run lint` (clean) and `npm run check-headers` (clean). **`verify.py --profile smoke` is pending**: the supervisor runs it. I did not run `verify.py --profile quick`.

## Limitations and inferences

- **Rotate Zoom pivot:** I did not see Paint.NET's own RotateZoom source. The rotation pivot is the layer center (what the existing paint.js Rotate/Zoom does), and the selection only masks the result. That is inferred, not observed in the plugin source.
- **Plugin booleans:** the plugin passes boolean Tiling and Preserve background to Paint.NET's RotateZoom. I mapped Tiling to the existing "Repeat" mode and Preserve background to "draw the unrotated layer underneath". The latter is also inferred.
- **Edge pixels:** edge samples within 4 px of the canvas or fixture edges are not asserted. Resampling filters differ from Paint.NET's, so pixel-exact equality was not tested.
- **Guide drawing:** GDI+ rendering differs from canvas anti-aliasing and dash geometry. The guide checks assert the red cross arm pixels and the presence of dark text, not the exact text pixels or the font.
- **Thumbnail:** one thumbnail per endpoint (each shows both points and the line), instead of the plugin's two identical thumbnails. The pointer sets the point wherever it is pressed, rounded to 3 decimals. There is no preview-quality mode for large layers.
- **Workers:** the effect runs on the main thread, like the other BoltBait effects here.

## What to check

1. Effects > Photo > Level Horizon/Plumb Bob. The title shows the prepared icon. You see two thumbnails and the preview shows red crosses, a dashed line and "↔ 0°" at the top-left.
2. Drag the "+" in each thumbnail onto a sloped horizon in your image (or use the X/Y sliders or number boxes; the arrow keys also nudge a focused thumbnail). The angle text updates live.
3. Untick "Show guidelines". The image should rotate to level the horizon. Zoom, Tiling and Preserve background become editable and the endpoints become read-only.
4. OK commits one history entry; Ctrl+Z undoes it. Cancel restores the image.
5. For a plumb line, put the Start at the top of a leaning post and the End at its bottom. After turning guidelines off, the post stands vertical. If you swap the endpoints of a horizon, the image turns upside down as well, which follows the plugin's source.
6. With a rectangle selection the endpoints map into the selection (the thumbnail shows only the selection), and pixels outside it stay unchanged.
