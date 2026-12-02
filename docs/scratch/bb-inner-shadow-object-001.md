# bb-inner-shadow-object-001: Inner Shadow (Effects > Object)

After BoltBait's Inner Shadow plugin v5.0 (`InnerShadowEffectPlugin.cs`, ObjectTools). Credit added to NOTICE.md.

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`
  - New definition `innerShadowObjectEffect` (icon `bb_inner_shadow_object_effect.png`). Controls in the plugin's property
    order: Light Angle -180..180 (default -45), Shadow Length 1..100 (10), Blur Radius 0..50 (2), Shadow Strength 0..1 step
    0.01 (0.8), shadow color (black, no label, as in the plugin), checkbox "Keep original image" (on). The "No objects
    detected" note sits under Light Angle (`innerShadowObjectNotice()`, reusing the Outline Object test).
  - `motionBlurAlpha()`: Paint.NET's Motion Blur (not centered) on the alpha channel only. `innerShadowObject()`: the render path.
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`: `innerShadowObjectEffect` added to the `object` category.
- `assets/lang/en.json`: `innerShadowObjectEffect.name` ("Inner Shadow") and `.noObjectsNotice` (English only).
- `NOTICE.md`: one line in the third-party effect ports section.
- `EffectConfigDialog.js` needed no change (range, color, checkbox and source-notice controls already exist).

## Production call path

Effects menu > Object submenu > `menu.effects.innerShadowObjectEffect` > `EffectConfigDialog` (live preview through
`BitmapEffectAction`) > `BitmapEffectEngine.apply()` > `definition.apply` = `innerShadowObject(source, w, h, values)` >
`motionBlurAlpha()` > `gaussianBlur()` > `maskResult()` > one `BitmapHistoryMemento`. Cancel presents the saved source and
adds no history entry.

## Port notes (plugin behavior kept)

- Scratch: opaque black where source alpha is 0, transparent on every pixel with alpha != 0 (built from the whole layer,
  independent of the selection). Motion Blur (angle = Light Angle, distance = Shadow Length, centered off), then Gaussian
  Blur (radius = Blur Radius); only the blurred alpha is read.
- Shadow alpha = trunc(blurred alpha * Shadow Strength). Keep original on: normal blend of (shadow color, shadow alpha) over
  the source pixel, result alpha = source alpha. Off: the shadow color with alpha = min(source alpha, shadow alpha).
- Consequence (source-defined): with the default angle -45 the motion blur samples up and to the left of each pixel, so the
  shadow falls on object pixels that have transparent pixels up-left of them: the top and left interior edges of an
  object, and the bottom and right sides of a hole. Transparent source pixels always stay transparent (exterior unchanged).
- Selection: the plugin renders only the selection's rows from a whole-layer scratch, so the selection border is NOT an
  object edge (unlike Bevel Object); pixels outside the selection are restored by `maskResult()`.

## Probe and artifacts

`tests/smoke/bb-inner-shadow-object-001.cjs`, run with
`node tools/agent_control/smoke.cjs --probe tests/smoke/bb-inner-shadow-object-001.cjs --out build/bb-inner-shadow-object-001/run1` (PASS, first run).
Screenshots and `console.log` (measured values) are in `build/bb-inner-shadow-object-001/run1/bb-inner-shadow-object-001/`
(menu, dialog defaults, each run, hole fixture `17-hole.png`, selection `19-selected.png`).

Level: real mouse clicks for the menu, the entry, the checkbox, OK and Cancel; `page.fill` for numbers and colors; pixels,
history and selections through the app API. Expected values are derived by hand from the plugin source in the probe header,
using Blur Radius 0 so the Gaussian kernel does not enter the arithmetic.

| Check | Derived | Measured |
|---|---|---|
| Top (350,200) / left (300,240), strength 1, keep | 26,0,0,255 | 26,0,0,255 both |
| Two rows in (350,202) | 93,0,0,255 | 93,0,0,255 |
| Corner (300,200) | 21,0,0,255 | 21,0,0,255 |
| Bottom (350,279), right (399,240), interior | source 255,0,0,255 | 255,0,0,255 |
| Strength 0.8 (350,200) | 72,0,0,255 | 72,0,0,255 |
| Keep off, (350,200) / interior | 0,0,0,229 / transparent | 0,0,0,229 / 0,0,0,0 |
| Keep off, #ff8000, strength 0.5 | 255,128,0,114 | 255,128,0,114 |
| Angle 135, bottom / right; top / left | shadowed (26); unchanged | 26,0,0,255 both; 255,0,0,255 both |
| Hole fixture: below (350,250), right (360,240) | 26,0,0,255 | 26,0,0,255 both |
| Hole fixture: above (350,229), left (339,240), hole (350,240) | unchanged / transparent | same |
| Exterior pixels changed (all runs) | 0 | 0 |
| Selection x 320..379, y 190..229: (350,200); (320,210); (319,200) | shadowed; unchanged; unchanged | 26,0,0,255; 255,0,0,255; 255,0,0,255; 0 pixels differ outside |
| Blur Radius 50 (350,200), qualitative | differs from 26 by > 20 | 110,0,0,255 |
| Dialog | Light Angle -180..180 = -45; Length 1..100 = 10; Blur 0..50 = 2; Strength 0..1 = 0.8; black color; keep on; no note on a layer with objects | same; empty layer shows the note |
| History | OK = 1 entry, one undo restores; Cancel = 0 entries, original image | same |

## Left out / limitations

- Paint.NET's Motion Blur is not in `reference/`. `motionBlurAlpha()` is written from memory of that effect (endpoint
  `distance * (cos(angle + 180), -sin(angle + 180))`, `trunc((1 + distance) * 3 / 2)` points, bilinear samples, samples
  outside the image skipped, mean truncated). The direction convention (samples up-left at -45) and the point count are
  inferred; the probe's expected values use the same model, so they confirm the port, not Paint.NET itself. Paint.NET's
  fixed-point bilinear rounding may differ by 1 (the probe tolerance is 2..3).
- The Gaussian blur is this project's existing `gaussianBlur()` (sigma = radius / 3, the convention the other ports use); its
  kernel is not derived by hand, so Blur Radius > 0 is only checked qualitatively.
- The plugin's help button and window title ("BoltBait's Object Inner Shadow v5.0") are not reproduced; the dialog title is
  "Inner Shadow". The plugin's angle chooser, strength gradient slider and color wheel are replaced by this project's native
  range and color inputs.
- Speed: Motion Blur is O(width * height * trunc((1 + Length) * 3 / 2)); at Length 100 on 800x600 that is about 72M sample
  reads per render. Not measured; the probe's Length 10 runs are quick.
- `verify.py --profile quick` passed; `verify.py --profile smoke` is pending (the supervisor runs it).

## What to check

Effects > Object > Inner Shadow (inner shadow icon). With a layer holding an opaque object on transparency:
1. The dialog shows Light Angle (-45), Shadow Length (10), Blur Radius (2), Shadow Strength (0.8), a black color and
   "Keep original image" (on). On an all-transparent layer the "No objects detected" note shows.
2. The preview darkens the object's top and left inner edges (and the bottom and right sides of any hole). The transparent
   area around and inside the object stays transparent. Changing Light Angle to 135 moves the shadow to the bottom and right.
3. Keep original off shows only the shadow color (the rest of the object becomes transparent). OK adds one history entry and
   Ctrl+Z removes it; Cancel leaves the image and history unchanged. With a selection, only the selected area changes.
4. Unverified against real Paint.NET: the exact shadow direction and falloff (see the Motion Blur note above).
