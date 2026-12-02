# bb-object-shadow-001: Object Shadow Pro (Effects > Object)

After BoltBait's Object Shadow Pro plugin v1.0 (`ObjectShadowEffectPlugin.cs`, ObjectTools). Credit added to NOTICE.md.
It is a separate action beside Drop Shadow; Drop Shadow and every other menu entry are unchanged.

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`
  - New definition `objectShadowEffect` (icon `bb_object_shadow_effect.png`). Controls in the plugin's property order:
    Light Direction -180..180 (-45), Shadow Offset 0.1..20 (2), Modern (off), "3D Shadow - Surface Angle / Offset" (off),
    surface angle -180..180 (0), roll direction -180..180 (-90), roll amount 0..90 (65), Pan X / Y -1..1 (0),
    Background Distance / Light Focus 0.6..16 (1), Focus 1..100 (4), Shadow Intensity 0..1 (0.5), "Use primary color
    instead of black" (off), "Keep shadow only" (off). The "No objects detected" note sits under Light Direction
    (`objectShadowNotice()`, same test as Outline Object).
  - Plugin enable rules: Light Direction, Offset and Modern are read-only while 3D is on; surface angle and pan are
    read-only while it is off; Background Distance and Focus are read-only when Modern is on and 3D is off.
  - New render code: `objectShadowSurface()` (Rotate / Zoom of the alpha), `objectShadowModernAlpha()` (Modern branch),
    `objectShadow()` (render path and compositing), new helper `readOnlyUnlessAny()`.
- `js/src/interface/window/dialog/EffectConfigDialog.js`: the read-only refresh understands `readOnlyUnlessAny`
  (enabled when any of several key/value pairs holds); needed for the Zoom / Focus rule.
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`: `objectShadowEffect` in the `object` category.
- `assets/lang/en.json`: `objectShadowEffect.name` ("Object Shadow Pro") and `.noObjectsNotice` (English only).
- `NOTICE.md`: one line in the third-party effect ports section.
- New files: `tests/smoke/bb-object-shadow-001.cjs`. No `js/src` file added, so no `gen-imports` change.

## Production call path

Effects menu > Object submenu > `menu.effects.objectShadowEffect` > `EffectConfigDialog` (live preview through
`BitmapEffectAction`) > `BitmapEffectEngine.apply()` > `definition.apply` = `objectShadow(source, w, h, values, mask)` >
(2D / 3D) `objectShadowSurface()` > `gaussianBlur()` or (Modern) `motionBlurAlpha()` > `objectShadowModernAlpha()` >
composition > `maskResult()` > one `BitmapHistoryMemento`. Cancel presents the saved source and adds no history entry.

## Port notes (plugin behavior kept)

- The shadow is built from the whole layer; the plugin renders only the selection, so an object outside the selection
  can shadow into it, and `maskResult()` restores everything outside. The selection border is not an object edge.
- 2D (3D off, Modern off): Rotate / Zoom with angles (0,0,0), pan `Offset * (cos(-angle), sin(-angle)) / 100`, zoom
  `1 / Background Distance`; alpha kept, color black; Gaussian blur radius Focus; shadow alpha = trunc(blurred alpha *
  Intensity).
- 3D: the same Rotate / Zoom with the surface angle (angle, roll direction, roll amount) and the Pan control.
- Modern (3D off): Motion Blur on the alpha (angle = Light Direction, distance = trunc(Offset * 10), not centered), every
  nonzero alpha becomes opaque, then the plugin's staircase-edge anti-aliasing is ported line for line including its byte
  arithmetic (low 8 bits of the truncated value, non-finite = 0, `+=` / `-=` wrap), limited to the selection bounds.
  Shadow alpha = trunc(ramp alpha * Intensity / 3) (the plugin's own /3, so Modern is fainter than 2D at equal Intensity).
- Compositing (all modes): shadow color (black, or the primary color with alpha 255). Keep shadow only: that color with the
  shadow alpha for every pixel (the object disappears). Off: the source pixel is blended over the shadow with Paint.NET's
  normal blend (the shadow is the lower layer), so the object stays on top and the shadow shows where the source is
  transparent or partly transparent.
- Labels: the plugin has empty labels for Offset, the 3D controls and Focus; this port labels them "Offset", "Surface
  angle" / "Roll direction" / "Roll amount", "Pan X" / "Pan Y" and "Focus". The plugin's "Shadow Intinsity" typo is shown
  as "Shadow Intensity". The plugin's angle chooser, vector and pan controls are native range / number inputs.

## Probe and artifacts

`tests/smoke/bb-object-shadow-001.cjs`, run with
`node tools/agent_control/smoke.cjs --probe tests/smoke/bb-object-shadow-001.cjs --out build/bb-object-shadow-001/run1`
(PASS on the first run). Screenshots and `console.log` (measured values) are in
`build/bb-object-shadow-001/run1/bb-object-shadow-001/` (menu `02`, defaults `03`, 3D dialog `04`, each run, selection `20`).

Level: real mouse clicks for the menu, the entry, the checkboxes, OK and Cancel; `page.fill` for numbers; pixels, history,
selections and the primary color through the app API. Expected values are derived by hand in the probe header from the
plugin source; Focus 1 and sample points 4+ px from each edge keep the Gaussian kernel out of the arithmetic.

| Check | Derived | Measured |
|---|---|---|
| Angle 0, offset 5 (object x 300..399, y 200..279): shadow (410,240); object (350,240); (428,240), (410,190) | 0,0,0,255; red; alpha 0 | same |
| Angle 90, offset 4, intensity 0.5 (up 12): (350,194); (350,180) | 0,0,0,127; alpha 0 | same |
| Angle 180, offset 5, shadow only: (290,240); (350,240); (385,240) | 0,0,0,255; 0,0,0,255; alpha 0 | same |
| Primary color (48,112,192), shadow only (410,240) | 48,112,192,255 | same |
| 3D, pan (-0.1, 0.2): (270,340), (350,340); (380,340), (350,275), (350,365) | shadow 255; alpha 0 | same |
| 3D squeeze: (350,285); (350,270); (350,300) | 0,0,0,255; red; alpha 0 | same |
| Modern angle 0, offset 2, intensity 1: (410,240); (419,240); (419,241); (425,240) | alpha 85; 84; 83; 0 | 85; 84; 83; 0 |
| Selection 405..440 x 230..249 (object outside it): (410,240); (404,240); (410,229) | shadowed; unchanged; unchanged | 0,0,0,255; alpha 0; alpha 0; 0 pixels differ outside |
| Dialog | defaults, ranges and enabled states above; 4 checkboxes, no color or select | same |
| History | OK = 1 entry, one undo restores; Cancel = 0 entries, original image | same |
| Empty layer | "No objects detected" note | same |

## Left out / limitations (inferred, not checked against Paint.NET)

- Paint.NET's Rotate / Zoom, Motion Blur and Gaussian Blur are not in `reference/`. I used this project's Layers > Rotate /
  Zoom mapping (rotate by the angle, squeeze by cos(roll amount) along the roll direction, scale, move by the pan, all
  about the layer center; bilinear, outside is transparent, no perspective), the Motion Blur model of the Inner Shadow port
  and this project's `gaussianBlur()`. The probe confirms the port against hand-derived geometry, not against Paint.NET.
- Pan units: I took pan 1.0 as half the layer size (x: width / 2, y: height / 2), so Offset 2 on 800x600 moves about 8 px.
  The real Rotate / Zoom pan scale is unknown to me; if it differs, every 2D / 3D offset scales by a constant factor. The
  direction (angle -45 = down-right, 90 = up) follows the plugin's formula and the Inner Shadow port.
- Zoom: the plugin passes `1 / Background Distance` as the Rotate / Zoom zoom; I scale the shadow by that factor (larger
  distance = smaller shadow). Whether Paint.NET's zoom parameter is a scale factor or its inverse is inferred.
- The 3D roll is an affine squeeze, not Paint.NET's perspective projection; shadow shape at high roll amounts will differ.
- The Modern anti-aliasing follows the decompiled code exactly but its byte casts of negative doubles use the low 8 bits
  (the same convention as the Feather Object port); real .NET behavior on that cast is platform dependent.
- Speed: Modern at Offset 20 (distance 200, 301 samples) on 800x600 is about 144M sample reads; not measured. Focus 100
  blurs are slow too. The probe's runs use small values.
- The plugin's help window and window title ("BoltBait's Object Shadow Pro v1.0") are not reproduced; the dialog title is
  "Object Shadow Pro". The plugin's Pan control background image is not reproduced.
- `verify.py --profile quick` passed; `verify.py --profile smoke` is pending (the supervisor runs it).

## What to check

Effects > Object > Object Shadow Pro (object shadow icon), on a layer with an opaque object on transparency:
1. The dialog lists Light Direction (-45), Offset (2), Modern, "3D Shadow", surface angle / pan, Background Distance (1),
   Focus (4), Shadow Intensity (0.5), "Use primary color instead of black" and "Keep shadow only". Surface angle and pan are
   greyed out until "3D Shadow" is ticked; Light Direction, Offset and Modern grey out when it is.
2. Default preview: a soft shadow down and to the right of the object, the object on top. Light Direction 90 puts it above
   the object; 180 to the left; Offset changes the distance. Keep shadow only removes the object and leaves just the shadow
   (alpha = Intensity). With the primary color ticked, the shadow takes the primary color.
3. Modern: a hard-edged sweep (Offset * 10 px long) with smoothed stair-step edges, fainter (Intensity / 3).
4. 3D: a flattened, tilted copy of the object (default surface angle) that Pan moves around.
5. OK adds one history entry and Ctrl+Z removes it; Cancel leaves the image and history unchanged. With a selection only
   the selected area changes, and an object outside the selection can still shadow into it.
6. Unverified against real Paint.NET: pan scale, zoom direction, 3D perspective and blur falloff (see limitations).
