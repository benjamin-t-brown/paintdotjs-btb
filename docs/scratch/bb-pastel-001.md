# bb-pastel-001: Pastel (Effects > Artistic)

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`
  - New `EFFECTS.pastelEffect` (icon `bb_pastel_effect.png`): **Pastel Size** 1..8 default 3, **Roughness** 3..255 default 50,
    both integers, in the plugin's property order (Amount1, Amount2). Taken from `PastelEffectPlugin.OnCreatePropertyCollection`.
  - New `pastel(source, width, height, values)`: Oil Painting (brush = Pastel Size, coarseness = Roughness) then the plugin's
    per-pixel HSV filter (hue to the nearest 10 degrees with ties to even, saturation kept, `v -> min(1, v / 3 + 0.8)`, alpha kept).
    Values are clamped to the plugin ranges.
  - Reuse: the filter loop of `oilPaintingPlusPaint` was moved unchanged into `oilPlusPosterize(painted)`, and `oilPlusOil` got an
    optional `coarseness` argument (default 50, so Oil Painting+ is unchanged). Pastel is those two helpers in sequence; the plugin's
    Oil Painting+ stage 1 is exactly this with Roughness fixed at 50.
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`: `pastelEffect` added to the Artistic list, after `oilPaintingPlusEffect`.
- `assets/lang/en.json`: `pastelEffect.name` = "Pastel". Control labels come from the definition, as for Oil Painting+.
- `NOTICE.md`: Pastel credited to BoltBait (PastelEffect plugin) in the third-party effect ports list.

## Production call path

Effects menu > Artistic > Pastel (`EffectsMenu.CATEGORIES.artistic`) -> `BitmapEffectAction` opens `EffectConfigDialog` from
`EFFECTS.pastelEffect.controls` -> live preview and commit call `BitmapEffectEngine.apply(...)` -> `definition.apply` ->
`BitmapEffectEngine.pastel` -> `oilPlusOil` -> `oilPlusPosterize`. The selection is applied afterwards by `maskResult()`; the
commit is one `BitmapHistoryMemento`. Cancel restores the layer through the dialog's existing cancel path.

## Selection boundary

The plugin renders only the selected rectangles but reads the whole source surface for the Oil Painting neighborhood. So a selected
edge pixel sees its unselected neighbors, and the inside equals the whole-image result at the same positions. `pastel()` computes the
whole image and `maskResult()` restores everything outside the selection. The probe checks both: inside the selection the result
equals the whole-image result, and nothing outside changed.

## Probe and artifacts

`tests/smoke/bb-pastel-001.cjs`, run with `node tools/agent_control/smoke.cjs --probe tests/smoke/bb-pastel-001.cjs --out build/bb-pastel-001/probe`
(PASS). Artifacts: `build/bb-pastel-001/probe/bb-pastel-001/` (screenshots 01-09 and `console.log` with the measured values).

Part 1 (direct engine calls, tiny fixtures) compares `pastel()` with a separate model in the probe (clipped circle, bucket
`floor(sum * bins / 768)`, lowest bucket on ties, standard HSV sector formulas). Observed:
- Hand-derived samples: (200,0,0) -> (255,0,0); (64,0,0) -> (225,0,0); (30,60,200) -> (38,74,255); (200,150,0) -> (255,170,0);
  grays 250 -> 255, 0 -> 203, 100 -> 237; alpha 77 stays 77.
- Roughness: four (60,0,0) and five (70,0,0). Roughness 3 (7 buckets) merges them -> 225; Roughness 255 (256 buckets) keeps the
  majority -> 227.
- Model comparison for size/roughness 1/50, 2/50, 3/50, 3/255, 8/3, 1/120: worst difference 0 or 1 level. The 1 comes from the byte
  truncation of the HSV math in floating point (for example green 243 vs 244 at one corner), so the probe allows 1.
- Tie block (4 DARK vs 4 WHITE) -> the lower bucket wins; clipped corner -> border pixels are not replicated; size 2 on a 5 x 5 image
  uses the circle (a square would give 225 instead of 255).
- Out-of-range values clamp to 1..8 and 3..255. Oil Painting+ stage 1 equals Pastel at coarseness 50.

Part 2 (real UI: mouse clicks on the menu, entry, OK and Cancel; values typed into the number fields; pixels, history and selection
through the app API) on an 800 x 600 fixture of 24 px blocks in five high-contrast colors:
- Artistic submenu lists Pastel with `bb_pastel_effect.png` loaded. The dialog is titled "Pastel" with exactly two sliders:
  Pastel Size 3 (1..8), Roughness 50 (3..255).
- Cancel after changing a value: the preview changed pixels, Cancel restored them, no history entry.
- Defaults (3, 50): exactly one history entry, 1.3 s; nine sample points (block interiors, block edges, image corners) match the
  independent model within 1 level (8 of 9 exactly); the whole layer equals the engine; undo, redo and a second undo behave.
- Non-default (5, 200), typed: one history entry; nine sample points match; differs from the defaults; undo restores.
- Selection (100,96, 60 x 48): 2880 pixels changed, 0 outside; inside equals the whole-image result including edge rows and columns;
  the three edge pixels match the model; the pixels just outside keep their source values; one undo restores.

## Not done / limitations

- The plugin's help window and its "BoltBait's Pastel Effect v4.6" title text are not ported.
- Bucket count: this project's Oil Painting maps coarseness to `round(c / 255 * 252 + 4)` buckets, and the earlier Oil Painting+
  task fixed 53 buckets for 50. Pastel applies the same mapping to the whole 3..255 range. I could not check Paint.NET's own Oil
  Painting code for other Roughness values (only the plugin DLL is in `reference/`), so the non-default Roughness mapping is inferred
  from that existing decision, not read from the original.
- The Oil Painting stage runs on the main thread (as Oil Painting+ does); size 8 on very large images will be slow.
- Smoke gate (`verify.py --profile smoke`): pending, run by the supervisor.

## What to check

Effects > Artistic > Pastel (icon in the menu). The dialog shows Pastel Size 3 (1..8) and Roughness 50 (3..255).
- Default OK: the image becomes brighter, flat, posterized colors; shadows are lifted (black becomes about 80% gray) and hues snap to
  10-degree steps; one History entry "Pastel"; Ctrl+Z restores the image.
- Raise Roughness toward 255: more distinct tones survive in each brush stroke; lower it toward 3: neighboring tones merge.
- Raise Pastel Size: broader strokes.
- Cancel: the image returns to the original, no History entry.
- With a selection: only the selected area changes, and its edge blends with the neighbors the way the whole-image result would.
