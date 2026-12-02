# bb-paste-alpha-001: Effects > Object > Paste Alpha

Port of BoltBait's Paste Alpha plugin (v4.6), from
`reference/decompiled/PasteAlpha/PasteAlphaEffect/PasteAlphaEffectPlugin.cs`.

## What changed and where

Production call path:

1. Effects menu -> **Object** submenu -> `menu.effects.pasteAlphaEffect` (`EffectsMenu.CATEGORIES.object`, `js/src/interface/panel/header/main/menu/EffectsMenu.js`). The action is registered from `BitmapEffectEngine.EFFECTS` (`ActionRegistry`), icon `assets/icons/bb_paste_alpha_effect.png` (prepared, unchanged).
2. `BitmapEffectAction.performAction` (`.../effect/BitmapEffectAction.js`): `definition.acquireSource` -> `DocumentIO.readClipboardImageData()` (existing path from Fill from Clipboard: native reader, `navigator.clipboard.read()`, in-app clipboard -> decode -> `ImageData`; never throws, `null` on denial/empty/text/undecodable) runs once before the layer is read. `null` shows the dialog notice `pasteAlphaEffect.noImage`.
3. The existing `EffectConfigDialog` renders the controls (no change needed). Each preview and the commit call `BitmapEffectEngine.apply(..., selectionMask, acquired)` -> `pasteAlphaEffect` definition -> `BitmapEffectEngine.pasteAlpha` + `bilinearSampleWrapped`; `maskResult` limits the result to the selection.
4. **New `requireSource` flag** (`BitmapEffectAction.js`): when the definition sets it and nothing was acquired, OK behaves like Cancel (restores the layer, returns `null`, no history entry). This is the "no result on clipboard denial" requirement. Fill from Clipboard is untouched (it still commits an unchanged image).
5. One history memento per commit, as for every effect.

Other edits: `assets/lang/en.json` (`pasteAlphaEffect.name`, `.noImage`), `NOTICE.md` (BoltBait credit line). `DocumentIO.js` and `EffectConfigDialog.js` needed no change.

### Reference behavior kept

| Item | Plugin | Here |
| --- | --- | --- |
| Merge list (unlabelled, first) | Replace current alpha with / Minimum of current alpha & / Multiply current alpha with; default replace | same labels and order, default replace |
| Source list (unlabelled) | Shades of gray on clipboard (default) / Alpha channel on clipboard | same |
| Placement | vector -2..2, default (-1,-1) | "Placement X" / "Placement Y" sliders, step 0.001, same range and default |
| Zoom | 0.01..10, default 1 | same |
| Checkboxes | "Nearest neighbor sampling", "Invert calculation", both off | same |
| Sample position | `x' = ((px+1)/2 * clipHeight + x) * zoom`, `y' = ((py+1)/2 * clipWidth + y) * zoom` (note the swapped dimensions; offset from the image origin, not the selection), single precision | same, including the swap |
| Nearest neighbor | `Math.Round` (half-even) | same |
| Sampling | `GetBilinearSampleWrapped` (clip repeats in both directions) | wrapped bilinear (inferred weights, below) |
| Gray source | Paint.NET `Desaturate`, then R (`(7471 B + 38470 G + 19595 R) >> 16`) | same |
| Alpha source | sample's alpha | same |
| Invert | `255 - a` | same |
| Merge | replace / `min(a, current)` / Multiply blend of `a` and current (`FastScaleByteByte`) | same |
| RGB | untouched, only alpha written | same (direct renderer call checks every pixel) |
| Selection | engine clips writes to the selection; sample offset does not depend on it | `maskResult`; the offset ignores the selection |

## Probe and evidence

`tests/smoke/bb-paste-alpha-001.cjs`, run as
`node tools/agent_control/smoke.cjs --probe tests/smoke/bb-paste-alpha-001.cjs --out build/bb-paste-alpha-001/smoke`:
**PASS** (1/1). Screenshots and `console.log` are under `build/bb-paste-alpha-001/smoke/bb-paste-alpha-001/`; measured per-run counts are in `build/bb-paste-alpha-001/measurements.json`.

Test level (observed):

- **Real input**: Effects menu, Object submenu and entry via mouse clicks; number inputs via `page.fill`; both lists via `selectOption`; checkboxes, OK and Cancel via mouse clicks.
- **App API in the page**: pixel reads, history length, undo, selection setup; one direct call of `BitmapEffectEngine.apply` per run for the RGB-identical check.
- **Simulated clipboard**: `navigator.clipboard.read` is replaced (image / denied / empty / text-only); the real `DocumentIO` read/decode path runs. The OS clipboard and the Electron `desktopFileActions` reader are **not** tested.

What it asserts. Expected alpha is derived in the probe from the plugin rules for the **whole 800x600 image** (480000 pixels), not from production code. The background alpha varies (40..239):

- Menu: Object lists Paste Alpha, Object Shadow Pro and Outline Object; icon loads; other Effects submenus and Flip Vertical remain.
- Dialog: title, two unlabelled lists with the plugin's choices and defaults, Placement X/Y -2..2 default -1, Zoom 0.01..10 default 1, both checkboxes off, no notice.
- A 5x4 clipboard (width != height): grayscale fixture (opaque, every texel different) and alpha fixture (alpha 20..249). Placement (0.5, 0.2) gives whole-texel positions (x offset 3 from the height 4, y offset 3 from the width 5): all six combinations of source x merge (invert on for two) match exactly, 0 mismatches of 480000 each; the swapped-dimension reading would differ on 480000 pixels, so the fixture does distinguish the plugin geometry.
- An opaque clip read as alpha, multiply: alpha unchanged.
- Zoom 0.5 nearest (half positions, half-even): exact. Zoom 0.5 bilinear: within 1.
- RGB preserved: the committed layer's RGB equals the original within premultiplication quantization (0 violations); a direct `apply` call shows RGB identical on every pixel.
- Selection 53,41 202x116 (gray, minimum, invert): whole-image match with pixels outside the selection unchanged (12715 changed); edge pixels at x 52/53, 254/255, y 40/41, 156/157 are unchanged/rendered as expected.
- Each commit adds exactly one history entry; undo restores the original; Cancel after a changed preview restores the original and adds no history.
- Denied / empty / text-only clipboard: the dialog shows the notice, the preview leaves the image unchanged, OK commits **0** history entries and no pixel changes.
- The live preview already equals the expected alpha (checked for the default and the gray-replace configuration).

Checks run: `npm run lint` (clean), `npx webpack --config webpack.config.js` (clean), `npm run check-headers` (ok), `python3 tools/agent_control/verify.py --profile quick` (PASS), the focused probe (PASS). `verify.py --profile smoke` is **pending**: the supervisor runs it. `gen-imports` was not needed (no new source file).

## Decisions, inferences and limitations

- **Bilinear sample is inferred**, not decompiled (it lives in Paint.NET's `Surface`): exact float weights, alpha-weighted color, wrap on both axes. Paint.NET's 16-bit weight quantization may differ by about 1 level on interpolated positions; whole-texel positions are exact.
- **No clipboard**: the plugin, with no image, samples white (alpha 255 -> replace makes the layer opaque). I treat that as "no result", per the task: the image stays unchanged and OK commits nothing (`requireSource`).
- **Placement control**: the vector becomes two sliders (project pattern); the plugin's placement thumbnail picker is not reproduced.
- **RGB at low alpha**: the layer is a browser canvas (premultiplied storage), so RGB of pixels whose alpha is lowered can lose a few levels of precision, and RGB of pixels with alpha 0 is lost. The renderer itself keeps RGB exactly (direct call). The probe tolerates quantization (limit `ceil(128/alpha)+1`) and skips pixels with alpha < 32.
- Semi-transparent clipboard colors go through a canvas decode (un-premultiplied by the browser), so gray-source results from a semi-transparent clip may be off by a level. The gray fixture is opaque; the alpha fixture only uses alpha.
- The clipboard is read once when the effect starts (the plugin reads it at every render setup); changing it while the dialog is open has no effect.
- Not run in a worker; one pass over the image (pixels outside the selection mask are skipped).
- Plugin help window ("BoltBait's Paste Alpha v4.6") is not reproduced.

## What to check

1. Copy a small image (File > Copy, or from another app), then Effects > Object > Paste Alpha. Expected: dialog "Paste Alpha" with lists "Replace current alpha with" and "Shades of gray on clipboard", Placement X/Y -1, Zoom 1, "Nearest neighbor sampling" and "Invert calculation" off. The preview makes the image transparent where the clipboard's gray is dark (replace), repeating the clipboard across the image.
2. Switch the source to "Alpha channel on clipboard" with a PNG that has transparency; try "Minimum of current alpha &" and "Multiply current alpha with" on a layer that already has partial alpha; tick "Invert calculation". Colors of the layer stay the same.
3. Move Placement (the x offset scales with the clipboard's height, the y offset with its width, as in the plugin) and Zoom; tick "Nearest neighbor sampling" for crisp edges.
4. With a rectangle selected, only the selection changes. OK is one history entry; Ctrl+Z restores the image; Cancel restores the image and adds nothing.
5. With no image on the clipboard (or denied permission): the dialog shows the notice, and OK leaves the image and history unchanged.
