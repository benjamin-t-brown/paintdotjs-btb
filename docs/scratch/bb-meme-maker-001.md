# bb-meme-maker-001: Effects > Photo > Meme Maker

Port of BoltBait's Meme Maker (v4.5, "BoltBait's Meme Maker", copyright 2018 BoltBait), `reference/decompiled/MemeMaker/MemeMakerEffect/MemeMakerEffectPlugin.cs`.

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`
  - `EFFECTS.memeMakerEffect` (icon `bb_meme_maker_effect.png`): the plugin's controls.
  - `memeMaker()`: the render path. Helpers `memeFont()` and `memeCaption()` (font, ascent / pitch, measured height). `memeFontFamily` is an optional static override of the font stack (used only by the probe).
  - Reused unchanged: `compositeOver()`, `gaussianBlur()`, `paletteColor()`, `PluginPixels.selectionBounds()`, the `text` multiline control. The Outlined / Gradient text `textLayout()` was **not** reused: its layout (centered on the selection, both ways) disagrees with this plugin's (top-aligned first line, bottom caption placed from the bottom edge, optional left alignment).
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`: `memeMakerEffect` added to the `photo` category (menu sorts it by name).
- `assets/lang/en.json`: `memeMakerEffect.name` = "Meme Maker".
- `NOTICE.md`: credit line for BoltBait.
- `EffectConfigDialog.js` and `BitmapEffectAction.js` needed no change (multiline text control and the generic effect path already exist). The effect action is registered by the generic loop in `ActionRegistry`.

Production call path: Effects menu > Photo > "Meme Maker" (`menu.effects.memeMakerEffect`) > `BitmapEffectAction.performAction` > `EffectConfigDialog.open` (live preview) > `BitmapEffectEngine.apply()` > `memeMaker(source, width, height, values, mask)` > `maskResult()` limits it to the selection's shape > one history memento.

## Controls (plugin property collection)

| Control | Plugin | Here |
|---|---|---|
| Top Text | multi-line string, "", 32767 | `<textarea>`, same |
| (blank) Top size | int 10..100, 36 | same |
| Bottom Text | multi-line string, "", 32767 | same |
| (blank) Bottom size | int 10..100, 36 | same |
| ALL CAPS | bool, on | same |
| Centered | bool, on | same |
| Use Primary/Secondary Colors | bool, off | same |
| Swap Colors | bool, off | same |
| Shadow | bool, off | same |

## Render path as ported

- Bounds: the selection bounds (whole image with no selection). Drawing is clipped to them; `maskResult()` limits it to the selection's exact shape.
- Captions are not wrapped. ALL CAPS upper-cases both (`toUpperCase`).
- x origin: Centered gives `Width / 2 + Left` (C# integer division) with every line centered on it; otherwise `Left` with left-aligned lines.
- Top caption: first line top at the selection top. Bottom caption: top at `(int)(Bottom - MeasureString height)` using the bottom size; a multi-line caption therefore grows upward. An empty caption has height 0 and draws nothing. Baseline = line top + font ascent; line pitch = ascent + descent.
- Size: em = points * 96 / 72 (the plugin uses `DpiY * size / 72`, 96 dpi assumed).
- Pen = size / 9 px, round joins, drawn first (centered on the glyph edge, size / 18 px outside), then the fill, top caption then bottom caption.
- Colors: outline black / fill white; Swap Colors swaps them. With Use Primary/Secondary Colors: outline primary, fill secondary (swapped by Swap Colors). Palette colors are read when the effect renders (as the plugin reads `EnvironmentParameters`); alpha of the palette color is not applied (`paletteColor()` returns `#rrggbb`).
- Shadow: both captions black on a transparent full-size layer, origin offset (+3, +3), pen size / 8, Gaussian blur radius 3 (`gaussianBlur()`), alpha * 0.4 truncated, composited over the image with Paint.NET's normal blend inside the selection bounds, then the captions on top.
- Anti-aliased like `SmoothingMode.AntiAlias`; the drawing is composited with `compositeOver()`.

## Probe

`tests/smoke/bb-meme-maker-001.cjs`, run with `node tools/agent_control/smoke.cjs --probe tests/smoke/bb-meme-maker-001.cjs --out build/bb-meme-maker-001/run4`: **PASS** (observed). Artifacts: `build/bb-meme-maker-001/run4/bb-meme-maker-001/` (24 screenshots and `console.log` with the dialog dump and measurements). `run1` to `run3` failed on probe expectations only (exact-black outline samples, a two-line ink assertion, the shadow sample point on a serif); no production change followed from them.

Levels:
- Real mouse input: Effects menu, Photo submenu, entry, the five checkboxes, OK / Cancel. `page.fill` for text areas and numbers.
- Selection, palette colors, history and pixels: set / read through the app API (`page.evaluate`).

Fixture: the plugin hard-codes Impact, so the probe pins `BitmapEffectEngine.memeFontFamily` to the bundled Noto Sans (loaded through `document.fonts`), 36 pt (em 48 px), flat gray (200,200,200) 800x600 image, selection (100,150) 300x200. Expected values are derived from the plugin source and the page's own `measureText`, not from production code.

Observed:
- Menu: Photo lists Combined Adjustments, Glow, Landscape, Meme Maker, Red Eye Removal, Remove Dust, Sharpen, Soften Portrait, Straighten, Vignette, Vignette+; the prepared icon loads.
- Dialog defaults: two empty text areas "Top Text" / "Bottom Text" with maxlength 32767; sizes 36 [10..100] twice; ALL CAPS on, Centered on, the other three off; no other controls.
- Cancel after typing text: preview drew ink; after Cancel 0 pixels differ from the original and no history entry.
- Centered, "hi" / "lo" (drawn HI / LO): origin x 250, top 150; bottom top = (int)(350 - 65) = 285. Ink boxes (outline included) top x 226..275, y 165..202 vs derived 226.7..276, 164.7..203; bottom x 222..279, y 299..338 vs derived 221.8..279.9, 299.2..338.5 (all within 2 px). H stem interior exactly (255,255,255); outline pixel next to the edge (32,32,32), 5 px out unchanged; row across the left H edge `200 199 159 32 213 255 255 255 255 102 81 185` shows anti-aliased edges; 0 changed pixels outside the selection; one undo restores the original.
- Selection boundary: selection (235,150) 30x200 (same x origin 250, top and bottom) equals the wide render over the whole selection (0 differing pixels, 1306 inked), ink only inside x 235..264 and reaching its edges; 0 changed outside.
- Not centered: ink x 102..151 (top) and 102..160 (bottom) from the selection left 100, matching the derived glyph bounds within 2 px.
- Two-line bottom caption "a" / "b", ALL CAPS off: top at (int)(350 - 130) = 220; ink y 243..338 vs derived 242.8..338.5; the top part of the selection untouched.
- Long caption (24 W) in the 300 px selection: ink x 100..399, cut exactly at the selection edges, 0 changed outside.
- Empty captions: 0 pixels change; the run still adds one history entry.
- Transparent layer: 1042 partially transparent edge pixels, all dark (outline color); stem opaque white; 5 px out stays alpha 0. The pixel next to the glyph reads (0,0,0,213).
- Colors: Swap gives black fill / white outline; palette primary red, secondary blue gives blue fill / red outline, swapped gives red fill / blue outline (outline samples within 40 of the pure color).
- Shadow: pixel (270,204) just under the I serif reads 124 against the derived 200 * 0.6 = 120 (tolerance 14); 12 px further down 200 (unchanged); stem still exact white; 0 changed outside the selection.
- Every run adds exactly one history entry and every undo restores the original.

## Left out / limitations

- No GDI+ here: text is drawn by the browser canvas, so glyph edges and hinting differ from GDI+. Canvas `fillText` and `strokeText` rasterize slightly differently, so the outline pixel right next to the glyph edge is anti-aliased (32 instead of 0 on gray) where GDI+ paths would be exact; the probe therefore allows 40 on those samples. The font's line gap cannot be read from a canvas, so the pitch (and the bottom caption's placement) can be off by about a pixel versus GDI+ (Impact adds about 0.011 em).
- Font: the plugin uses Impact. Here the stack is Impact, Haettenschweiler, Arial Narrow Bold, sans-serif; on a machine without Impact the fallback differs in width and height. Impact is not bundled. Fonts not yet loaded render with the fallback until the next re-render, as in Outlined / Gradient text.
- Dpi is assumed 96. `toUpperCase` differs from .NET's `ToUpper` for a few characters (for example the German sharp s).
- The shadow uses the app's Gaussian blur (a native canvas blur when available), not Paint.NET's exact Gaussian kernel; the 0.4 alpha scale and the composite follow the plugin. The shadow layer is not clipped to the selection, so shadow pixels inside the bounds can come from text outside them, as in the plugin.
- A trailing newline counts as an extra (empty) line for the bottom caption height; this is inferred from GDI+ behavior, not sampled.
- The plugin's help text and window title are not ported. Non-rectangular selections use the generic `maskResult()` path; not sampled. Palette color alpha is ignored.
- `verify.py --profile smoke` is pending (the supervisor runs it). I ran lint, `check-headers`, the webpack build and `verify.py --profile quick` (PASS).

## What to check

Effects > Photo > Meme Maker (prepared icon).
1. Open it with a rectangular selection (or none): two empty text boxes, sizes 36, ALL CAPS and Centered on. Type a top and bottom text: the top text hugs the selection top, the bottom text its bottom, both centered with a black outline and white fill (Impact where installed).
2. Type several lines in the bottom box: the block grows upward from the bottom edge. A very long line is cut off at the selection edge.
3. Centered off: both captions start at the selection's left edge. ALL CAPS off keeps the typed case.
4. Use Primary/Secondary Colors: outline = primary, fill = secondary; Swap Colors exchanges them (also without the palette option: white outline, black fill). Shadow: a soft dark shadow offset down and right of the captions.
5. Cancel after changing values: image restored, no new history entry. OK adds one "Meme Maker" entry; one Undo removes it. Nothing outside the selection changes.
