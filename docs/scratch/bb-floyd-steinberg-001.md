# bb-floyd-steinberg-001: Floyd-Steinberg Dithering (Effects > Stylize)

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`
  - New definition `floydSteinbergDitheringEffect` (icon `bb_floyd_steinberg_effect.png`) in `EFFECTS`, after Halftone.
  - New `floydSteinbergDithering()`, `floydSteinbergKernel()` and `floydSteinbergPalette()` next to `orderedDither`.
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`: id added to the `stylize` category. Ordered Dither stays in `color`.
- `assets/lang/en.json`: `floydSteinbergDitheringEffect.name` = "Floyd-Steinberg Dithering".
- `NOTICE.md`: line crediting BoltBait (FloydSteinbergDithering plugin) in "Third-party effect ports".
- `EffectConfigDialog.js` needed no change: the existing select and range rows give the plugin's layout.
- Probe: `tests/smoke/bb-floyd-steinberg-001.cjs`.

## Production call path

Effects menu > Stylize > Floyd-Steinberg Dithering (`EffectsMenu.createBuiltInEntry`) -> action `menu.effects.floydSteinbergDitheringEffect`
(registered from `BitmapEffectEngine.EFFECTS` in `ActionRegistry`) -> `BitmapEffectAction.performAction` opens `EffectConfigDialog`,
previews and commits through `BitmapEffectEngine.apply` -> `definition.apply` -> `floydSteinbergDithering()` -> `maskResult` (selection).
It renders on the main thread; no worker.

## Behavior (ported from `FloydSteinbergDitheringEffectPlugin.cs`)

- Controls: palette list (7 choices, default Black & White), method list (Floyd-Steinberg 1/16 default, Custom 1/32), Brightness / Contrast
  -100..100 default 0, second slider -100..100 default 0. The plugin's lists and second slider have no label. The lists stay unlabelled.
  The second slider is labelled "Contrast", as the existing B&W+ and Color Balance ports do (my choice, not the plugin's).
- Render: Brightness / Contrast over the whole layer, rounded to bytes. Then a scan-order walk over the whole layer. Gray palettes (the first three)
  first desaturate with `(7471 B + 38470 G + 19595 R) >> 16`. The nearest palette entry is chosen by squared RGB distance, the first entry wins ties.
  The error goes to unvisited neighbors as `(error * multiply) >> shift`, clamped to a byte on every add. Alpha is kept.
- Standard: right 7/16, lower-left 3/16, below 5/16, lower-right 1/16. Custom: right 1/4, +2 right 1/8, lower-left 1/8, below 1/4, lower-right 1/8,
  lower +2 right 1/32, two below 1/16, two below +1 right 1/32.
- Kept quirks of the plugin: the lower-left share is skipped for x = 1 (the plugin tests `j - 1 > left`), so column 0 never gets it. The "4 Colors CMYK"
  palette has five entries. The 64-color list has a few repeated or off-by-one entries (kept as is).
- Selection boundary: the plugin dithers the whole layer and copies only the selected rect. Here `maskResult` does that, so error flows in from outside the selection.

## Evidence

- Probe: `node tools/agent_control/smoke.cjs --probe tests/smoke/bb-floyd-steinberg-001.cjs --out build/bb-floyd-steinberg-001/probe` -> PASS (about 30 s).
  Screenshots and `console.log` in `build/bb-floyd-steinberg-001/probe/bb-floyd-steinberg-001/`. Measured values in `build/bb-floyd-steinberg-001/measured.json`.
- Level: real mouse input for the menu, Stylize submenu, entry, OK and Cancel. `page.selectOption` and `page.fill` for dialog controls. Pixels, history and selection read through the app API.
  Palette-exactness and three palette/method combinations are direct `BitmapEffectEngine.apply` calls (marked in the probe).
- Observed:
  - Menu: Stylize lists Edge Detect | Emboss | Floyd-Steinberg Dithering | Halftone | Relief. The icon loads.
  - Dialog: seven palette choices, two methods, defaults and ranges as above.
  - Hand-derived samples (derivations are in the probe), all matching:
    - Uniform gray 100, standard: row 0 = 0,255,0,0,255,0 and (0,1) = white, which proves the column-0 skip.
    - Uniform gray 100, custom: row 0 = 0,0,255,0,0,255.
    - Brightness +20: row 0 = 0,255,0,255.
    - Contrast 100: brightness 28 gives all white, 27 all black.
    - Two-row color fixture (Windows palette, both methods): red, green, lime, blue.
  - Independent reference renderer (typed in the probe from the C# source) vs the whole 800x600 layer: 0 differing pixels for ramp x {B&W, 4 gray, 8 gray}, texture x {CMYK, Windows16, Custom16, Pebble64} standard, Windows16 custom and (direct) CMYK/Custom16/Pebble64 custom.
  - Palette tables: images made of each palette's exact colors come out unchanged for both methods.
  - Ramp band means stay within 4 of the ramp mean (see `bandMeans` in measured.json).
  - Selection (53,41,202,117): 0 pixels changed outside, 0 inside differ from the whole-layer dither, and 11848 inside pixels would differ if only the cropped rect were dithered.
  - Cancel: no history entry, pixels restored, values not remembered. OK: exactly one entry. One Undo restores the pixels.

## Limitations / not done

- Brightness / Contrast uses the engine's shared float version (rounded at the end). Paint.NET's own version uses an integer lookup table, so a rare 1-level difference in the adjusted source is possible. The probe checks B/C only at exact points (+20 on 100, contrast 100 threshold).
- The probe's reference renderer does not model Brightness / Contrast. Dialog runs with non-zero B/C are checked against hand values.
- The plugin's help button and rtz help text were not ported. Only English strings were added.
- The `verify.py --profile smoke` gate is pending (run by the supervisor). `verify.py --profile quick` passed (lint, headers, imports, build). No `js/src` file was added, so `gen-imports` was not needed.
- Not tested: partly transparent pixels (alpha is passed through; canvas premultiplication can change RGB at alpha < 255), and selections with feathered edges (they go through the shared `maskResult`).

## What to check

Open an image, choose Effects > Stylize > Floyd-Steinberg Dithering. The dialog shows two lists (palette, method) and Brightness / Contrast and Contrast sliders. The default (Black & White, 1/16) turns the image into a black and white dither. A gradient keeps its average brightness. Switch to "16 Color Original Windows Palette" and the image uses only those 16 colors. Switching to the Custom (1/32) method changes the dot pattern. With a rectangular selection, only the selection changes and the edges match the surroundings. OK adds one "Floyd-Steinberg Dithering" history entry. Cancel leaves the image and history unchanged. Effects > Color > Ordered Dither is unchanged.
