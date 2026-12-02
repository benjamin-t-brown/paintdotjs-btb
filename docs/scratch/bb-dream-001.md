# bb-dream-001: Dream (Effects > Artistic)

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`
  - `EFFECTS.dreamEffect`: one range control, **Focus**, 0..100 step 1, icon `bb_dream_effect.png`.
  - `dreamDefaultFocus()`: the plugin's size-dependent default (10 below 1000 px source width, 50 from 1000 px). Wired through the control's `defaultFrom`, which `BitmapEffectEngine.defaults()` already honours.
  - `dream()`: the render path (see below).
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`: `dreamEffect` added to the `artistic` list. The menu entry and action are created from `EFFECTS` as for the other built-in effects.
- `assets/lang/en.json`: `dreamEffect.name` = "Dream".
- `NOTICE.md`: Dream credited to BoltBait (Dream plugin).
- `tests/smoke/bb-dream-001.cjs`: the probe.

## Production call path

Effects menu click → Artistic submenu → `menu.effects.dreamEffect` (`EffectsMenu.createBuiltInEntry`) → `BitmapEffectAction.performAction` → `EffectConfigDialog.open` (Focus slider + number) → `BitmapEffectEngine.apply` → `dream()` → `maskResult()` for the selection → one `BitmapHistoryMemento`.

## Port of the reference (DreamEffectPlugin.Render)

1. The plugin renders Paint.NET's Gaussian Blur with radius = Focus from the source into the destination. Here: `gaussianBlur(source, w, h, focus, 0)`, i.e. the app's own Gaussian Blur effect with its defaults (gamma 0, quality 2). It reads the whole source, so pixels near a selection edge are blurred with outside neighbours, as in Paint.NET where the effect's source is the full surface.
2. Over the render rectangle (selection bounds), each pixel becomes `DarkenBlendOp.Apply(src, blurred)`. The source is the lower layer, the blurred pixel the upper layer, both straight (non-premultiplied) colors. The integer alpha math is the same as in Remove Dust: `lowerOnly = a_l(255-a_u)` rounded, `total = lowerOnly + a_u`, `overlap = a_l*a_u` rounded, color = `(l*lowerOnly + u*(a_u-overlap) + min(l,u)*overlap)/total`, and `0,0,0,0` when `total` is 0.
3. Consequence of the blend: a partly transparent pixel gains alpha even with Focus 0 (a becomes a + a(255-a)/255, so 128 becomes 192). This follows the reference op, not an addition of mine.
4. Edge treatment: the Gaussian Blur effect's replicated border. The blur uses the canvas filter in Electron and the app's CPU fallback otherwise.

## Evidence (observed)

Probe: `node tools/agent_control/smoke.cjs --probe tests/smoke/bb-dream-001.cjs --out build/bb-dream-001/run1` gave PASS. Artifacts are in `build/bb-dream-001/run1/bb-dream-001/` (11 screenshots plus `console.log`).

Level: real mouse clicks for the menu, submenu, entry, OK and Cancel; real typed input for Focus (`page.fill` on the dialog's number field). Pixels, history and selection setup go through the app API. The size-dependent default is a direct call with a stubbed document width.

Measured (document 800x600):

- Menu: Artistic lists Dream | Ink Sketch | Linocut | Mosaic | Oil Painting | Pencil Sketch | Pointillism | Stained Glass. The icon `bb_dream_effect.png` loaded.
- Dialog: title "Dream", one control, label Focus, min 0, max 100, step 1, value 10.
- Defaults at widths 999 / 1000 / 4000: 10 / 50 / 50 (direct call).
- Cancel (Focus 60 previewing): history unchanged, 0 pixels differ from the original.
- Focus 0 (typed; exact derivation): 0 color mismatches and 0 alpha mismatches over the whole image. The semi-transparent patch (199,100,50,128) becomes (199,100,50,192). The transparent patch stays 0,0,0,0. The opaque boundary pixel is unchanged. Exactly 1 history entry, and undo restores the original.
- Default Focus 10: the row crossing a step edge deviates at most 0.54 levels from an independent normal-distribution model with sigma = Focus/3 (the model is in the probe, not read from production). At x=299 the result is (136,127,40,255) and at x=300 it is (30,60,129,255). The channel that is darker than its blur keeps the exact source value (blue 40 at x=299; red 30 and green 60 at x=300). Flat opaque interiors are within 1 level. The alpha-128 interior becomes alpha 192. No opaque channel is brighter than the source. Undo, redo and a second undo all behave.
- Focus 4: largest deviation from the model 0.86; 12384 pixels changed.
- Selection [296,336) x [100,140), default Focus: 520 pixels changed and 0 outside the selection. Every channel inside equals the whole-image run at the same position, which shows the blur reads outside pixels. x=295 (outside) is the source (220,180,40) while the whole-image run changed it to (203,169,40); x=296 (inside) is (192,162,40). Rows 99 and 140 are untouched at the edge column; rows 100 and 139 are changed. One history entry, and undo restores the original.

`npm run lint` and `npm run check-headers` are clean. `npm run gen-imports` and `npx webpack --config webpack.config.js` ran (no new `js/src` files, so no tag changes).

## Limitations / not done

- The Reset button in the dialog restores the control's static `defaultValue` (10), not the size-dependent default (50 on images 1000 px or wider). It would need a change to `EffectConfigDialog.js`, which is outside this task's production files. Opening the dialog does use the right default.
- The blur is the app's Gaussian Blur (radius to sigma = radius/3), not a byte-for-byte copy of Paint.NET's own kernel, so exact blurred values near edges depend on that effect. The model tolerance in the probe is 8 levels; the measured worst case was under 1.
- Premultiplied-alpha behavior of the blur is the canvas filter's (premultiplied internally), equal in result to Paint.NET's alpha-weighted blur but not tested against Paint.NET's own numbers.
- The plugin's Help window and its "BoltBait's Dream v4.6" title text are not ported. The dialog title is the effect name.
- `verify.py --profile smoke` is pending (the supervisor runs it).

## What to check

Open an image, then Effects > Artistic > Dream (the entry has the prepared cloud icon). The dialog shows one slider, Focus, 0..100. It defaults to 10 on images narrower than 1000 px and 50 on wider ones. Raise Focus and the preview should soften and glow, with the picture never brighter than the original on opaque pixels. OK adds one "Dream" history entry, and Cancel restores the image with no entry. With a rectangle selection, only the selection changes, and its edge pixels are softened using the pixels just outside it. Reset in the dialog goes back to 10 even on a wide image (known limitation).
