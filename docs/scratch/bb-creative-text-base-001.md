# bb-creative-text-base-001: Creative Text Pro, stage 1 (text and lighting)

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`
  - New definition `creativeTextProEffect` (next to `outlinedGradientTextEffect`), same `configurableSpatial` pattern, so the
    generic `EffectConfigDialog` and `BitmapEffectAction` are used unchanged (one history entry on OK, live preview,
    Cancel restores). Controls in the plugin's property order and with its defaults and ranges:
    "Apply to object instead of this text:" (off), text (multi-line, "Enter text here", 32767), font (Arial default),
    font size 10..500 (108), "Lighting - Size / Direction" 0..50 (4), light angle -180..180 (-45, step 0.001), "Soft" (off).
    Text, font and size are read-only while the object checkbox is on (`readOnlyWhen`).
  - Render path: `creativeTextPro()` -> `creativeTextCoverage()` (text mask) or the object branch, `creativeTextLayer()`
    (white layer), `creativeTextLighting()` (disc blur or Gaussian blur with Soft, then angled emboss). The renderer is
    separate from the dialog controls, so stage 2 can add surfaces on top of `creativeTextLighting()` output with a small raster.
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`: `creativeTextProEffect` added to `textFormations`.
- `assets/lang/en.json`: `creativeTextProEffect.name`. Icon: `assets/icons/bb_creative_text_pro_effect.png` (prepared, not changed).
- `NOTICE.md`: one line in the third-party effect ports section.
- `tests/smoke/bb-creative-text-base-001.cjs`: focused probe.

Production call path: Effects menu > Text Formations > Creative Text Pro -> `BitmapEffectAction` -> `EffectConfigDialog`
(generic controls) -> `BitmapEffectEngine.apply()` -> definition `apply` -> `creativeTextPro()` -> `maskResult()` (exact selection shape).

## Render path (from CreativeTextProEffectPlugin.cs, Normal texture)

1. Mask: black text, anti-aliased, drawn at the top left of the selection bounds. Output alpha = text coverage, so everything
   else in the selection becomes transparent (the plugin writes every pixel of its render rectangle).
2. Object mode: Desaturate, then Brightness/Contrast -100/-100, then Normal over white. For the brightness/contrast table this
   maps every color to gray 27 with its own alpha (derived by hand from Paint.NET's table: shift = 27 - intensity), so the layer is
   white with the object as gray 27 at its alpha. Output alpha = source alpha.
3. Blur: Unfocus (disc) with the lighting size, or Gaussian with Soft. These reuse `discBlur()` and `gaussianBlur()`.
4. Emboss at the light angle: gray = 128 + (int) sum of cos(r + k * 45 degrees) weights times intensity, center 0, edge neighbours
   skipped, clamped to a byte.
5. Pixel = gray, gray, gray with the alpha from step 1 or 2.

## Probe and artifacts

`node tools/agent_control/smoke.cjs --probe tests/smoke/bb-creative-text-base-001.cjs --out build/bb-creative-text-base-001/run2`
-> PASS (also after the fix to the probe's own model, see below). Screenshots and console log:
`build/bb-creative-text-base-001/run2/bb-creative-text-base-001/` (menu, defaults dialog, object dialog, each result);
measured values: `build/bb-creative-text-base-001/measurements.json`.

Level: real mouse clicks for the menu, OK, Cancel and checkboxes; `page.fill` / `page.selectOption` for text, number and font
inputs; pixels, selection and history through the app API. The first probe run failed because my own expected-value model did not
clamp the emboss to 0..255 like the byte output; I fixed the probe, not production code.

Observed (not inferred):
- Menu entry, prepared icon loaded, Outlined / Gradient text still in the same submenu.
- Defaults and ranges: 108 [10..500], 4 [0..50] "Lighting - Size / Direction", -45 [-180..180]; text "Enter text here" (32767), Arial,
  checkbox labels; text, font and size disabled with Apply to object on and enabled again when off.
- Cancel after editing: 0 history entries added, 0 changed pixels.
- Text "H", Noto Sans 100 pt, selection (100,150,300,200): alpha bounding box x 134..208, y 197..292 against the derived glyph
  box 135.2..208.0 x 197.8..293 (within 2 px); 481 translucent edge pixels; stem interior exactly gray 128 alpha 255;
  everything else in the selection alpha 0; 0 changed pixels outside the selection. One undo restores the image.
- Moving the selection by (60, 40) moves the text by (60, 40). A selection cutting the glyph leaves the outside unchanged.
- Object fixture (opaque 100x100 square + one column of alpha 128, lighting size 0): gray at five sampled pixels and the corner
  within 2 of the emboss derived in the probe from the plugin's weights; interior exactly 128; alpha 128 kept on the translucent
  pixel; transparent pixels stay transparent.
- Light angle -45 -> 135: edge gray 255 -> 0 (deviation from 128 flips sign, within 1).
- Lighting size 4: shaded run along the row widens from 1 pixel to 5 (255,238,221,175,136,128...); Soft gives a different
  profile (255,254,174,138,129,128...).

## Limitations and inferences (disclosed)

- **Not implemented here (stage 2, `bb-creative-text-pro-001`):** the Texture list (None is the only behavior), Amount, Rotate
  texture, Zoom, Add color, Color hue/saturation, and the texture images. The reference's 53 variation choices, their enable
  rules and the clipboard texture are all left out; the dialog has no Texture control yet.
- Inferred, not observed against the original plugin: (a) the 1/6 em left indent of GDI+ DrawString at a point origin;
  (b) the first baseline an ascent below the origin, and line pitch = ascent + descent (a canvas cannot report GDI+'s line gap,
  so multi-line text may be slightly tighter than the plugin); (c) the Emboss weights and clamp are Paint.NET's classic
  `EmbossEffect` from memory of its source, the reference DLL only calls the host's effect; (d) the read-only rule direction
  (text read-only when Object is on) follows the plugin's meaning, as the decompiled `ReadOnlyBoundToBooleanRule` parameter
  semantics are not documented in the source.
- Font availability: fonts come from `FontManager.getTextToolChoices()` (bundled, system and imported, Arial first) rather than
  the plugin's installed GDI+ font list. The CSS font falls back to `Arial, Helvetica, sans-serif` when the chosen family is not
  installed. A font used for the first time loads in the background (`document.fonts.load`); the render that triggered it uses
  the fallback and the next one the font, as in Outlined / Gradient text.
- The light angle is a slider with a number box (project convention) rather than the plugin's angle chooser dial.
- The version text of the plugin's config window ("Creative Text Pro v1.1", copyright) is not shown.
- Glyph anti-aliasing differs slightly between GDI+ and canvas, so edge pixel values will differ from the plugin by small amounts.

## Not run

`python3 tools/agent_control/verify.py --profile smoke` is pending (the supervisor runs it). `verify.py --profile quick` passed
(lint, version info, headers, imports, build).

## What to check

- Effects > Text Formations > Creative Text Pro: icon shown beside the name; the dialog has the object checkbox, text box, font
  list, size, "Lighting - Size / Direction", the angle and Soft.
- With a selection and a flat image, OK: the selection turns transparent except embossed gray text starting at the selection's
  top left; dragging the angle moves the highlight side; Soft changes the edge smoothness; Edit > Undo restores the original.
- Draw a shape on a transparent layer, select around it, tick "Apply to object instead of this text:" (text, font and size grey
  out), OK: an embossed gray version of the shape with its original alpha.
- Cancel leaves the image untouched.
