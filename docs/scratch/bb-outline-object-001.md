# bb-outline-object-001: Outline Object (Effects > Object)

After BoltBait's Outline Object plugin v5.0 (`OutlineObjectEffectPlugin.cs`, ObjectTools). Outline Edge
(`outlineEffect`, the existing "Outline" entry) and every other Object action are untouched.

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`
  - New definition `outlineObjectEffect` (icon `bb_outline_object_effect.png`). Controls in the plugin's
    order: Outline Width 1..10 (default 2), outline color (default the primary color), Alpha 0..255
    (default 128). The plugin's color wheel carries alpha. The native color input does not, so alpha is a
    separate slider, the same approach as HSV Gradients and Vignette+. The plugin's default color alpha is 128.
  - `outlineObject()` is the render path. The layer's alpha is blurred with the project's Gaussian blur
    (radius = Outline Width). Per pixel the blurred alpha becomes the halo alpha
    `blurredAlpha * max(1, alpha) / 8` (integer division, clamped to 255, forced to 255 once non-zero when alpha is 255).
    The halo uses the outline color and sits under the source in a normal blend, as the plugin does with
    `normalOp.Apply(outline, source)`. Opaque pixels never change. Transparent pixels, including holes and
    the area outside the silhouette, and semitransparent edge pixels gain the outline behind them. The
    blur reads the whole layer, so the existing `maskResult()` keeps only the selected result pixels.
  - `outlineObjectNotice()` ports the plugin's "No objects detected" test (needs a pixel with A = 0 and one with A > 0).
- `js/src/interface/window/dialog/EffectConfigDialog.js`: a generic control may carry `sourceNotice(source)`.
  The dialog shows the returned text under that control (under Outline Width, where the plugin puts it). Existing dialogs are unaffected.
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`: `outlineObjectEffect` added to the `object` category.
- `assets/lang/en.json`: `outlineObjectEffect.name` and `.noObjectsNotice` (English only).
- `NOTICE.md`: BoltBait credit line.

## Production call path

Effects menu > Object submenu > `menu.effects.outlineObjectEffect` (registered for every `BitmapEffectEngine.EFFECTS`
entry in `ActionRegistry`) > `BitmapEffectAction` > `EffectConfigDialog.open` (live preview) > `BitmapEffectEngine.apply`
> `definition.apply` = `outlineObject()` > `maskResult()` > one `BitmapHistoryMemento`. Cancel presents the saved source and adds no history entry.

## Probe and evidence

`tests/smoke/bb-outline-object-001.cjs`, run as
`node tools/agent_control/smoke.cjs --probe tests/smoke/bb-outline-object-001.cjs --out build/bb-outline-object-001/run2`
(PASS). Artifacts: `build/bb-outline-object-001/run2/bb-outline-object-001/` (13 screenshots and `console.log` with the measured rows).
`run1/` is the first attempt, which failed on a flawed assertion in the probe. A leak check ignored that
the semitransparent strip legitimately blends blue; it was fixed in the probe, not in production.

Level: real mouse clicks for the Effects menu, the Object submenu, the entry, OK and Cancel. Number and color controls use `page.fill` (real input events).
Fixture, selection and pixel reads go through the app API.

Fixture: transparent 800x600 layer. An opaque red square at x/y 200..399 has a transparent 40x40 hole at 280..319.
A semitransparent blue strip (alpha 100) is at x 400..401. Expected values are derived from the plugin source and geometry, not from production code:

- The blurred-alpha profile of a straight hard edge is `255 * Phi(-d / sigma)` with sigma = radius / 3.
  Measured outline alpha at 0.5, 1.5, 2.5 and 3.5 px outside the edge (width 6, colorAlpha 8, so outline alpha = blurred alpha):
  102, 57, 26, 10. Derived: 102, 58, 27, 10 (tolerance 8).
- Alpha 0 still draws, as `blurredAlpha / 8`. This is the plugin's `max(1, alpha) / 8` quirk, asserted at the edge.
- Width 3, opaque yellow:
  - The pixel beside the silhouette is `255,255,0,255`.
  - The outline extent is 3 px, and 6 px for width 6.
  - Opaque red pixels are unchanged.
  - The pixel inside the hole against its edge is the outline color. The middle of the hole stays alpha 0.
  - The semitransparent edge pixel is `155,155,100,255`, derived by hand as outline behind alpha 100.
- Selection (250,150,300x300): inside it the result equals the unselected result pixel for pixel (2160 alpha changes); outside it equals the original.
  The outline left of the selection is not drawn.
- One OK = one history entry, and one undo restores the fixture exactly. Cancel after a preview adds no history and restores the fixture.
- Defaults and ranges read from the dialog: Outline Width 2 (1..10), color = primary color, Alpha 128 (0..255), no other controls.
- The empty-layer note is shown with the plugin's text. It is absent on a layer that has objects.
- The menu entry is named "Outline Object", its prepared icon loads, and Switch Alpha to Gray, Drop Shadow, Switch Gray to Alpha, Morphology and Outline are all still present.

## Checks run

`npm run gen-imports` (no change), `npm run lint`, `npm run check-headers`, `npx webpack --config webpack.config.js`,
`python3 tools/agent_control/verify.py --profile quick` (PASS), the probe above (PASS).
`verify.py --profile smoke`: **pending**, run by the supervisor.

## Limitations and unknowns

- Paint.NET's own Gaussian Blur is not available, so the blur is the project's (`gaussianBlur`, sigma = radius / 3, native canvas blur).
  Edge profiles match the derived Gaussian within 1 level, but exact byte equality with Paint.NET is not claimed.
  That is an inference from the project convention, not an observation of Paint.NET.
- The color alpha is a separate slider (no alpha in the native color input), in line with other BoltBait ports here.
- The plugin help button and "BoltBait's Outline Object v5.0" window title are not reproduced; the dialog title is "Outline Object".
- The effect does not run in a worker (not needed at width <= 10).
- Non-English language files have no entry for the new strings; they fall back to English.

## What to check

Effects > Object > Outline Object (yellow-circle icon).

1. On a layer with a shape on transparency, the dialog shows Outline Width (default 2), a color swatch (primary color) and Alpha (default 128).
   The preview draws the outline only outside the shape (and inside holes). The shape's own pixels do not change.
2. Raise Alpha to 255 for a solid outline of about Outline Width px. At low Alpha the outline fades (Alpha 8 matches the blurred edge).
3. OK adds one "Outline Object" history entry; Ctrl+Z removes it entirely. Cancel leaves the image and history unchanged.
4. On an empty or fully opaque layer the dialog shows the "No objects detected on this layer" note under Outline Width.
5. With a selection active, only the selected area changes.
