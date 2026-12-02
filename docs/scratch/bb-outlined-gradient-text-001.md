# bb-outlined-gradient-text-001: Effects > Text Formations > Outlined / Gradient text

Port of BoltBait's Outlined / Gradient text (v4.6, "BoltBait's Outline/Gradient Text", copyright BoltBait & xod), `reference/decompiled/BBOutlinedGradientText/OutlinedGradientTextEffect/OutlinedGradientTextEffectPlugin.cs`.

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`
  - `EFFECTS.outlinedGradientTextEffect` (icon `bb_outlined_gradient_text_effect.png`): the plugin's controls.
  - `outlinedGradientText()`: the render path. Reusable helpers: `textFont()` (CSS font from the controls), `textLayout()` (centered, multi-line layout of a text block: baselines and glyph bounds), `readOnlyWhen()` and `fontChoiceControl()` (control builders); `text()` gained a `multiline` flag.
- `js/src/interface/window/dialog/EffectConfigDialog.js`: a `text` control with `multiline` is a `<textarea>`; a control with `readOnlyWhen` is disabled while another control has a given value (the plugin's `ReadOnlyBoundToValueRule`); `textarea` is disabled with the other inputs.
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`: new `textFormations` category with the effect (sorted after Stylize).
- `assets/lang/en.json`: `effects.textFormations.submenu.name` = "Text Formations", `outlinedGradientTextEffect.name` = "Outlined / Gradient text".
- `NOTICE.md`: credit line (BoltBait and xod).
- `BitmapEffectAction.js` needed no change (generic path).

Production call path: Effects menu > Text Formations > "Outlined / Gradient text" (`menu.effects.outlinedGradientTextEffect`) > `BitmapEffectAction.performAction` > `EffectConfigDialog.open` (live preview) > `BitmapEffectEngine.apply()` > `outlinedGradientText(source, width, height, values, mask)` > `maskResult()` limits it to the selection's shape > one history memento.

## Controls (plugin property collection)

| Control | Plugin | Here |
|---|---|---|
| Text (blank caption) | multi-line string, "Enter text here", 32767 chars | `<textarea>`, same default and limit |
| Font (blank) | installed fonts, Arial | list: Arial first, then the Text tool's fonts (bundled, system generics, imported); read when the dialog opens |
| Bold / Italics | bool, on / off | same |
| Font size (blank) | int 2..400, 72 | same |
| Outline | int 0..100, 8 | same |
| Outline color (blank) | default primary color | color input, default primary palette color |
| Fill type (blank) | Solid, Vertical, Horizontal, Diagonal, Reverse Diagonal Gradient Fill | same five choices, default Solid Fill |
| Primary fill color (blank) | default secondary palette color | same |
| Secondary Fill Color | default secondary palette color, read-only for Solid Fill | same |

Colors are opaque (the plugin forces alpha 255; the colors have no alpha control).

## Render path as ported

- Selection boundary: the text is centered on the selection bounds (whole image with no selection): `Math.Round(0.5 * size + origin)` with C# round-half-even (`roundHalfEven`). Drawing is clipped to the selection bounds (the plugin clips to its render rectangle) and `maskResult()` limits it to the selection's exact shape. Narrower selections with the same center therefore show an exact crop of the wider render.
- Layout: `StringAlignment.Center` both ways: every line is centered on the center x; the block of lines is centered on the center y. Empty text is a single space, as in the plugin. Size: em = points * 96 / 72 (the plugin uses `DpiY * size / 72`, 96 dpi assumed).
- Outline: with Outline > 0 the path is stroked first with a pen of that width, round joins, the outline color; the fill then covers the inside half, so Outline / 2 px show outside the glyphs.
- Fill: GDI+ `LinearGradientBrush` over the rectangle (X - 1, Y - 1, (int)W + 4, (int)H + 4) of the text path bounds, primary to secondary color (primary for both with Solid Fill). Vertical: t = v; Horizontal: t = u; Diagonal (ForwardDiagonal): t = (u + v) / 2; Reverse Diagonal (BackwardDiagonal): t = ((1 - u) + v) / 2 (u, v the position across / down the rectangle). Implemented with a canvas linear gradient along (a, b) / (a² + b²).
- Anti-aliased like `SmoothingMode.AntiAlias`; the drawing is composited over the image with `compositeOver()` (same as Calendar).

## Probe

`tests/smoke/bb-outlined-gradient-text-001.cjs`, run with `node tools/agent_control/smoke.cjs --probe tests/smoke/bb-outlined-gradient-text-001.cjs --out build/bb-outlined-gradient-text-001/run3`: **PASS** (observed). Artifacts: `build/bb-outlined-gradient-text-001/run3/bb-outlined-gradient-text-001/` (19 screenshots, `console.log` with the dialog dump and measurements). `run1` and `run2` failed because of probe bugs (the canvas click that closes menus cleared the selection; a 4-vs-3-channel color compare; an oversized two-line fixture; history baseline after selection entries). No production change followed from them.

Levels:
- Real mouse input: Effects menu, Text Formations submenu, entry, checkboxes, OK / Cancel; `page.fill` / `page.selectOption` for the text area, numbers, colors and lists.
- Selection, history and pixels: set and read through the app API (`page.evaluate`).

Fixture: bundled Noto Sans regular (loaded through `document.fonts` before use), text "HI", 100 pt (em 133.33 px), flat gray (200,200,200) image, selection (100,150) 300x200. Expected values come from the plugin source and the page's own `measureText`, not from production code.

Observed:
- Menu: Text Formations lists Outlined / Gradient text; `bb_outlined_gradient_text_effect.png` loads.
- Dialog defaults: text area "Enter text here" / 32767; Arial first in the font list with Noto Sans etc.; Bold on, Italics off; size 72 (2..400); Outline 8 (0..100); outline color = primary palette color; five fill choices, Solid default; both fill colors = secondary palette color; Secondary Fill Color disabled for Solid Fill and enabled after choosing a gradient.
- Cancel after changing text and outline: preview had drawn text; after Cancel 0 pixels differ from the original and no history entry.
- Solid + outline 8 (red outline, blue fill, a green secondary set beforehand): derived glyph bounds x 190.9..316.5, y 206.8..302 plus 4 px outline = ink box x 187..320, y 203..305 measured (within 2 px); stem interior exactly (0,0,255); 2 px outside the glyph edge exactly (255,0,0); 8 px out unchanged; row across the left H edge `200,200,200 205,180,180 236,69,69 255,0,0 255,0,0 170,0,85 0,0,255 ...` shows anti-aliased alpha edges at both the outline and fill boundaries; 0 changed pixels outside the selection; one undo restores the original.
- Selection boundary: the same text with selection (190,150) 120x200 (same center 250,250) equals the wide render over the whole selection (0 differing pixels, 7510 inked), ink touches x 190..309 only, 0 changed outside.
- Gradients (outline 0, red to blue, samples inside the H / I stems, expected from t above): Vertical (196,213) 233,0,22 vs 233,0,22; (310,296) 19,0,235 vs 19,0,236. Horizontal (196,234) 240,0,14 vs 240,0,15; (310,213) 15,0,240 vs 15,0,240. Diagonal (310,213) 124,0,131 vs 124,0,131 (mid color at the upper right). Reverse Diagonal (310,213) 237,0,18 vs 237,0,18 (start color at the upper right) and (196,213) 124,0,131. All within 1 per channel (the assertion allows 10).
- Two lines "H" / "I" in selection (100,100) 300x400: ink y 165..442 vs derived 165.8..443, x 213..286 vs 213.5..286.3; 0 changed outside.
- No selection: text centered on (400,300) at the derived position.
- Every run adds exactly one history entry; every undo restores the original (0 changed pixels).

## Left out / limitations

- No GDI+ here: text is drawn by the browser canvas, so glyph edges, hinting and the line pitch differ slightly from GDI+. The line pitch is the font's ascent + descent; GDI+ also adds the font's line gap (about 0.03 em for Arial), which a canvas cannot report, so multi-line blocks and single-line vertical placement can be off by about a pixel or two. Path bounds for the gradient rectangle come from canvas glyph bounds, not GDI+ `GetBounds`.
- Dpi is assumed 96.
- Font loading: bundled and imported fonts are used if they are loaded. A font not yet used is requested in the background (`document.fonts.load`) and the render that triggered it uses the fallback (Arial, then Helvetica / sans-serif); change any control to re-render once it has loaded. Arial itself depends on the machine (macOS and Windows have it).
- The plugin's help text and window title are not ported. Captions follow the plugin (most controls blank); the secondary-color label and Outline match it.
- The Bold checkbox on a font without a bold face is synthesized by the browser; not sampled in the probe (nor Italics). Non-rectangular selections use the generic `maskResult()` path; not sampled.
- `verify.py --profile smoke` is pending (the supervisor runs it). I ran lint, the webpack build and `verify.py --profile quick` (PASS).

## What to check

Effects > Text Formations > Outlined / Gradient text (prepared icon).
1. With a rectangular selection (not at the image center), open the effect: "Enter text here" in Arial bold 72, black outline of 8, white fill; the text is centered in the selection and cut off at the selection edge when larger.
2. Choose Vertical, Horizontal, Diagonal and Reverse Diagonal Gradient Fill: Secondary Fill Color becomes editable and the gradient runs top to bottom, left to right, upper left to lower right, upper right to lower left, over the text's extent.
3. Type two lines in the text box: both centered. Set Outline to 0: no outline. Change the font (e.g. Noto Sans), Bold, Italics.
4. Cancel after changing values: image restored, no new history entry. OK adds one "Outlined / Gradient text" entry; one Undo removes it. Nothing outside the selection changes.
