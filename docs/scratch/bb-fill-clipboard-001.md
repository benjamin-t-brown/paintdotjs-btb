# bb-fill-clipboard-001: Effects > Fill > Fill from Clipboard

Port of BoltBait's Fill From Clipboard plugin (v4.7), from
`reference/decompiled/FillFromClipboard/FillFromClipboardEffect/FillFromClipboardEffectPlugin.cs`.

## What changed and where

Production call path:

1. Effects menu -> new **Fill** submenu (`EffectsMenu.CATEGORIES.fill`, `js/src/interface/panel/header/main/menu/EffectsMenu.js`) -> entry `menu.effects.fillFromClipboardEffect`. The action is registered automatically from `BitmapEffectEngine.EFFECTS` (`ActionRegistry`).
2. `BitmapEffectAction.performAction` (`.../effect/BitmapEffectAction.js`): if the definition has `acquireSource`, it awaits it **once, before the layer is read**, so every preview and the commit use the same pixels. If the result is `null`, the dialog gets `noSourceNotice`.
3. Source acquisition: `definition.acquireSource` -> `DocumentIO.readClipboardImageData()` (new, `js/src/io/DocumentIO.js`) -> existing `readClipboardImage()` (native file reader, `navigator.clipboard.read()`, then the in-app clipboard) -> `loadImage()` -> canvas -> `ImageData`. It never throws and never alerts; denied, empty, text-only or undecodable clipboards give `null`.
4. Renderer: `BitmapEffectEngine.apply(..., selectionMask, acquired)` passes `acquired` as the sixth argument of the definition's `apply` -> `BitmapEffectEngine.fillFromClipboard` (tiling) + `bilinearSample`. Acquisition and rendering are separate; the renderer is synchronous and only sees an `ImageData`.
5. The existing `EffectConfigDialog` renders the controls and the notice (no change needed there). One history memento is created per commit, as for every other effect.

Other edits: `assets/lang/en.json` (Fill submenu name, effect name, no-image notice), `NOTICE.md` (BoltBait credit line), icon `assets/icons/bb_fill_clipboard_effect.png` (prepared, unchanged).

### Reference behavior kept

| Item | Plugin | Here |
| --- | --- | --- |
| Placement | vector, -2..2, default (-1,-1), 3 decimals | "Placement X" / "Placement Y" sliders (step 0.001) |
| Zoom | 0.01..10, default 1 (sample = 1/zoom) | same |
| Nearest neighbor sampling | checkbox, off; `Math.Round` (half-even) | same, half-even |
| Tiling list (unlabelled) | One copy only / Tiling / Vertical Mirror (x flips) / Horizontal Mirror (y flips) / Both | same labels, same order, default one copy |
| Anchor | `(placement+1)/2 * selection-bounds size`, measured from the **image origin** (not the selection's corner) | same |
| No clipboard image | `dst = src` | same: the image is unchanged; the dialog shows a notice |
| Single copy | plain bilinear sample (nothing outside the stamp) | transparent outside the stamp |
| Tiling | wrap per copy, mirror odd copies, clamped bilinear | same |
| Selection | engine clips writes to the selection | `maskResult` blends by selection coverage; pixels computed inside the selection bounds |

## Probe and evidence

`tests/smoke/bb-fill-clipboard-001.cjs`, run as
`node tools/agent_control/smoke.cjs --probe tests/smoke/bb-fill-clipboard-001.cjs --out build/bb-fill-clipboard-001/smoke`:
**PASS** (1/1). Screenshots (28) and `console.log` are in `build/bb-fill-clipboard-001/smoke/bb-fill-clipboard-001/`; measured match counts are in `build/bb-fill-clipboard-001/measurements.json`.

Test level (observed):

- **Real input**: Effects menu, Fill submenu and entry via mouse clicks; number inputs via `page.fill`; the tiling list via `selectOption`; the checkbox, OK and Cancel via mouse clicks.
- **App API in the page**: pixel reads, history length, undo, selection setup.
- **Simulated clipboard**: `navigator.clipboard.read` is replaced in the page (image / denied / empty / text-only). The real `DocumentIO` read, decode and `ImageData` path runs; the OS clipboard is not used. A real OS clipboard (including the Electron `desktopFileActions` reader) is **not** tested.

What it asserts (expected pixels are derived in the probe from the plugin rules, not from production code):

- Menu: Fill lists exactly "Fill from Clipboard" with the icon loaded; the other Effects submenus and Flip Vertical are still present.
- Dialog: title, Placement X/Y (-2..2, default -1), Zoom (0.01..10, default 1), unchecked "Nearest neighbor sampling", unlabelled list with the five choices, no notice.
- A 4x3 asymmetric opaque tile (every texel different): default placement puts the stamp at the origin (preview, 48/48 pixels, then 96/96 after commit, transparent elsewhere); placement (0,0) in all five tiling modes (475/475 pixels each in a 25x19 box, plus four far pixels each); mirror-both copy (1,1) equals texel (3,2).
- Zoom 2 nearest (half-even rounding, 475/475); zoom 2 bilinear (whole-texel positions exact; half-texel and four-texel centers within 1 of the average, observed 39.5 -> 40).
- Selection 53,41 202x116 (anchor 101,58 from the image origin): 23432/23432 pixels match for both a mirror-both tiling and a single copy; zero changed pixels outside the selection; edge pixels at x 52/53, 254/255, y 40/41, 156/157 are unchanged/filled as expected; selected pixels away from the single stamp are transparent.
- Each commit adds exactly one history entry; undo restores the original pixels; Cancel after a changed preview restores the original pixels and adds no history entry.
- Denied / empty / text-only clipboards: the dialog shows the no-image notice, the preview leaves the image unchanged, OK leaves the pixels unchanged.

Checks run: `npm run lint` (clean), `npx webpack --config webpack.config.js` (clean), `npm run check-headers` (ok), `python3 tools/agent_control/verify.py --profile quick` (PASS), the focused probe above (PASS). `verify.py --profile smoke` is **pending**: the supervisor runs it.

## Decisions, inferences and limitations

- **Menu name**: the request table calls it "Fill from Clipboard"; the plugin's own `StaticName` is "From Clipboard". I used the request's name for the menu entry, dialog title and history entry. Rename in `en.json` (`fillFromClipboardEffect.name`) if you prefer the plugin's.
- **Placement control**: the plugin's vector control becomes two sliders (the project's pattern, as in Dimensions). The plugin's placement thumbnail (BlankCanvas.png picker) is not reproduced.
- **Bilinear sample is inferred**, not decompiled (it lives in Paint.NET's `Surface`): exact float weights, alpha-weighted color, texels outside the tile transparent in One-copy mode, edge texels repeated in the tiling modes. Paint.NET's internal 16-bit weight quantization may differ by about 1 level on interpolated pixels; whole-texel positions are exact.
- Single-precision float steps of the sample position follow the plugin (`Math.fround`).
- Semi-transparent clipboard pixels go through a canvas (`getImageData`), so their color is un-premultiplied by the browser and can lose a little precision. The probe tile is opaque.
- After a failed clipboard read, OK still commits an unchanged image as one history entry (observed: 1 entry), as the plugin's `dst = src`. Cancel avoids it.
- The effect is not run in a worker (`useWorker` is false for it); it takes one pass over the selection bounds.
- No text/file-copy handling beyond what `readClipboardImage()` already does. The clipboard is read at dialog open, so changing the clipboard while the dialog is open has no effect until the effect is reopened (the plugin reads it at each render setup).

## What to check

1. Copy any small image (File > Copy, or from another app), then Effects > Fill > Fill from Clipboard. Expected: dialog "Fill from Clipboard" with Placement X/Y (-1), Zoom 1, "Nearest neighbor sampling" off and a list "No Tiling - One copy only"; the preview shows the image stamped at the top-left, transparent elsewhere.
2. Choose "Tiling - No Mirroring", then the two mirror choices and "Tiling and Mirror Both Directions": copies flip in x / y / both on alternate tiles. Set Placement to 0,0: the tiling starts from the middle of the image (the middle of the selection's size, measured from the top-left of the image).
3. Tick "Nearest neighbor sampling" and set Zoom 2 or 0.5: crisp vs. smooth scaling. OK is one history entry; Ctrl+Z restores the image; Cancel restores the image and adds nothing.
4. With a rectangle selected, only the selection changes.
5. With nothing image-like on the clipboard (or after denying clipboard permission in a browser): the dialog shows "The clipboard does not contain an image..." and OK leaves the image unchanged.
