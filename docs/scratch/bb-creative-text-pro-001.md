# bb-creative-text-pro-001: Creative Text Pro, stage 2 (Texture, amount, rotate / zoom, Add color, hue / saturation)

Source of truth: `reference/decompiled/CreativeTextPro/CreativeTextProEffect/CreativeTextProEffectPlugin.cs`
(read only, nothing copied or executed). Plan: `docs/plans/bb-creative-text-pro.md` stage 2.

## What changed

- `js/src/engine/document/effect/creativetext/CreativeTextPreset.js` (new): the 54 entries of the plugin's
  `VariationOptions` enum in the plugin's order, with how each is applied (none, relief blend, Color Burn solid,
  texture, clipboard), the `turn` flag for plugin cases 19, 41, 42, 50, 51, and the plugin's enable lists.
- `CreativeTextNoise.js` (new): tileable hash / value / fbm / cellular noise helpers for the materials.
- `CreativeTextMaterial.js` (new): original procedural material families (listed in `measurements.json` under
  `families`) that build the 278 x 278 wrapped tile for
  each of the 45 textured entries (cached per entry).
- `CreativeTextSurface.js` (new): the plugin's Render loop after the lighting: blend / burn / texture with wrapped
  bilinear sampling, rotate / zoom, Sepia (Add color), hue and saturation.
- `BitmapEffectEngine.js`: `creativeTextProEffect` now has a lazy `controls` getter (the preset class loads after the
  engine file), `acquireSource` for the clipboard image, and `creativeTextPro(..., acquired)` ends in
  `CreativeTextSurface.apply`.
- `index.html` (script tags from `npm run gen-imports`), `NOTICE.md` (scope of the existing entry).
- `tests/smoke/bb-creative-text-base-001.cjs`: three assertions that listed the dialog's controls exactly now use
  `startsWith`, because stage 2 appends controls (the stage-1 rendering assertions are unchanged and pass).
- No new i18n keys: control labels are literals as in stage 1 (see limitations).

## Production call path

Effects menu > Text Formations > Creative Text Pro (`EffectsMenu.js`, icon `assets/icons/bb_creative_text_pro_effect.png`)
-> `BitmapEffectAction` (reads the clipboard through `acquireSource` when the dialog opens)
-> `EffectConfigDialog` (controls, enable rules via `readOnlyUnlessAny` / `readOnlyWhen`, live preview, OK / Cancel)
-> `BitmapEffectEngine.apply()` -> `creativeTextPro()` (text raster, emboss relief, stage 1)
-> `CreativeTextSurface.apply()` (stage 2) -> `maskResult()` (selection boundary) -> one history entry.

## Controls and rules (traced to the source)

Defaults and ranges: Texture None; Amount 75 [0..100]; Rotate off; Zoom 1 [0.1..1.25]; Add color off;
hue 0 [-180..180]; saturation 100 [0..200].

| Control | Enabled when (plugin rule) |
| --- | --- |
| Amount | texture is not None |
| Rotate, Zoom | texture is not None, Subtle..Bright, Copper Solid or Gold Solid |
| Add color | None, Subtle, Dark, Chrome, Light, Bright, Diamond Plate, Cement, Zebra |
| Hue | Add color on, or one of 45 textured entries (all but None, the 5 blends, both solids, Zebra) |
| Saturation | as Hue, plus Copper Solid and Gold Solid |

The probe checks all of this for all 54 entries against name lists written in the probe from the plugin source.

## Preset accounting (54 of 54)

| Index | Entries | How rendered |
| --- | --- | --- |
| 0 | None | no surface |
| 1-5 | Subtle, Dark, Chrome, Light, Bright | relief blended with its own inverse: Overlay, Multiply, Difference, Lighten, Screen |
| 6, 13 | Copper Solid (160,106,96), Gold Solid (255,215,0) | Color Burn |
| 7-12 | Copper Pipe, Rough, Hammered, Sheet, Brass, Brass Dark | tube, rough, dimples, brushed, brushed, brushed |
| 14-16 | Gold Shiny, Glitter, Foil | tube, speckle, crinkle |
| 17-19 | Rust 1-3 | rough, rough, streaks (3 turns) |
| 20-21 | Diamond Plate, Rusted | plate with rust 0 / 1 (only 20 is Add color capable) |
| 22-27 | Cement, Concrete, Stippled, Hammered, Mottled, Galvanized | rough, speckle, speckle, dimples, rough, spangle |
| 28-29 | Glass 1-2 | translucent glass |
| 30-35 | Rock 1-6 | granite x3, cracked x3 |
| 36-37 | Marble 1-2 | marble |
| 38-39 | Wood Light / Dark | wood rings |
| 40-42 | Leopard, Tiger, Zebra | rosettes, stripes (41, 42 turn) |
| 43-46 | Snake 1-4 | scales |
| 47-49 | Turtle, Tortoise Shell, Splatter | plates, blotches, splatter (transparent ground) |
| 50-52 | Candy Cane, Peppermint, Check | candy (turns), pinwheel (turns), check |
| 53 | Apply Clipboard Image | the clipboard image, wrapped |

The true-rotation ("turn") set is 19, 41, 42, 50, 51 (`turn: true` in `CreativeTextPreset.js`); every other textured
entry rotates by transposition.

## Evidence

Probe: `tests/smoke/bb-creative-text-pro-001.cjs`. Last passing run: `build/bb-creative-text-pro-001/run5/`
(screenshots incl. `01-families.png` contact sheet of all 54 entries on one glyph, dialog and result shots);
numbers in `build/bb-creative-text-pro-001/measurements.json`. Stage-1 regression run:
`build/bb-creative-text-pro-001/stage1-regression/` (PASS).

Observed (measured in the running app):

- Dialog: 54 list entries with the plugin's labels, defaults and ranges above, and the enable state of six controls for
  every entry (0 mismatches).
- Blends on gray 100 (inverse 155) at 100%: Subtle 122, Dark 61, Chrome 55, Light 155, Bright 194; 50% and 0% as
  expected from Paint.NET's formulas; Copper Solid / Gold Solid Color Burn values and 40% blend match.
- Texture transforms at four coordinates each, exact to 1 level: plain, rotate (transpose), rotate (turn, cases 19
  and 42), zoom 0.5, zoom 0.5 + turn. Alpha is scaled by `trunc(texAlpha * amount)`.
- Amount scales the effect 0, 26, 53, 104 (distance from relief at 0 / 25 / 50 / 100%).
- Splatter keeps the relief where it is transparent (47601 of 77284 px) and tints where opaque.
- A translucent text edge (alpha 77) keeps alpha 77 under a texture.
- Clipboard texture 2 x 2 wraps correctly; no clipboard image leaves the relief unchanged.
- Add color on gray 128 = Sepia 146 / 128 / 111 (+-1); ignored outside its list; hue +120 turns copper by exactly 120.0
  degrees, +60 turns the added color by 60.0; saturation 0 is gray, 200 > 100 > 0; Copper Solid ignores hue, follows
  saturation.
- 45 textures, all 278 x 278, tile (largest wrap-step <= largest interior step for every texture and axis).
- Full-tile glyph renders: closest pair None / Subtle 5.7 mean level difference; every texture differs from None by
  at least 7.8 (Concrete).
- Real UI on a selection {100,150,300,200} and a moved one {160,190,...}: stem pixels equal the Overlay of the
  texture sampled at absolute image coordinates (Copper Pipe 75%, Rust 3 rotated + zoom 0.5, both exact to 1 level);
  nothing outside the selection changes; each OK adds exactly one history entry; undo restores the image; Cancel
  after a live preview adds no entry and restores the pixels.

Inferred (not observed against the plugin):

- Blend rounding (Paint.NET's blend ops are used with `Math.round`; the plugin's integer rounding may differ by 1).
- Hue / saturation are implemented in float; the host's own Hue / Saturation quantises HSV to 0..100 integers, which
  would band the textures, so the plugin's exact output may differ by a few levels.
- The plugin applies a disabled hue slider's value for Zebra (quirk kept); not observed in the plugin itself.

## Limitations (exact parity)

1. Textures are original procedural materials, not the plugin's embedded PNGs. The families match the names
   (copper, rust, rock, marble, wood, snake, leopard...) but the pixels differ; this is the largest parity gap and
   cannot be closed without the plugin's images. Colours, scale and seams of the 278 x 278 tile were chosen by me.
2. Hard-edged materials (Check, Candy Cane, Tiger, Zebra) have a pattern edge at the tile seam, so the seam check is
   weaker for them (it only requires no step larger than the tile's own largest step).
3. Splatter is sparse by design (about 32% fully opaque and 62% fully transparent in the tile); on a small glyph in a corner of the image it can leave
   the text almost untouched.
4. Clipboard: the image is read once when the dialog opens. A browser may prompt for clipboard permission on every
   open. An empty or unreadable clipboard means no texture, as in the plugin. Not exercised with a real image in the
   UI (only the 2 x 2 direct test).
5. Labels: Amount / Zoom / Color - Hue / Saturation Adjustment and the list labels are plain literals, as in stage 1,
   without the plugin's tab padding; no new `assets/lang/` keys were added.
6. Stage-1 limitations carry over (text raster and font, light model approximations).
7. Edge pixels of the glyph sit at the relief extremes (near 0 or 255), where Overlay keeps them neutral, so the
   texture tint shows on flat and sloped surfaces but barely on the outline.

## Not run

- `python3 tools/agent_control/verify.py --profile smoke`: pending, the supervisor runs it.
- Webpack build: run by the quick profile (passes, size warnings only).

## What to check

1. Effects > Text Formations > Creative Text Pro: icon, then pick Copper Pipe, Marble 1, Zebra, Check, Splatter in
   turn on a big word and judge whether each reads as its name (these are my own materials, not the plugin's images).
2. Toggle Rotate and move Zoom on Rust 3 / Zebra; move Amount; with None or Zebra tick Add color and use hue /
   saturation.
3. Pick Apply Clipboard Image with an image copied in paint.js, and note whether the browser asks for permission.
4. Cancel after changing the texture: the image must return and the History panel must stay unchanged.
5. Open `build/bb-creative-text-pro-001/run5/bb-creative-text-pro-001/01-families.png` for the 54-entry contact sheet.
