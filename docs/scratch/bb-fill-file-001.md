# bb-fill-file-001: Effects > Fill > Fill from File

Port of BoltBait's Fill From File plugin (v4.7), from
`reference/decompiled/FillFromFile/FillFromFileEffect/FillFromFileEffectPlugin.cs`.
It reuses the Fill from Clipboard tiling engine (`fillFromClipboard` + `bilinearSample`) with a file source.

## What changed and where

Production call path:

1. Effects menu -> **Fill** submenu -> `menu.effects.fillFromFileEffect` (`EffectsMenu.js`, `fill` list). The action is registered from `BitmapEffectEngine.EFFECTS` as for every effect.
2. `BitmapEffectAction.performAction` calls `definition.acquireSource()` once. For this effect it returns the persistent holder `BitmapEffectEngine.fillFromFileSource` (`{image: ImageData | null, name}`), passed as `acquired` to every render and to `EffectConfigDialog.open({acquired})`.
3. `EffectConfigDialog` has a new control type `file` (`createFileChooser`): a "Browse..." button, the chosen name and a status line. Clicking Browse opens an `<input type=file accept=".jpg,.jpeg,.png,.gif,.bmp">` (the plugin's four types).
4. The picked file goes to `control.load(file)` -> `DocumentIO.readImageData(file)` (new; the decode half of `readClipboardImageData`, which now calls it) -> existing `loadImage()` -> canvas -> `ImageData`. It never throws or alerts. On success the holder is updated and the preview re-renders; on failure (unreadable file) the previous choice and preview stay and the dialog shows an error line. A cancelled picker fires no change and does nothing.
5. Renderer: `fillFromFileEffect` definition's apply -> `BitmapEffectEngine.fillFromClipboard(..., acquired.image)`. With no image, `dst = src` (the plugin's `img == null` branch).
6. One history memento per commit (unchanged `BitmapEffectAction`); Cancel restores the source pixels and adds no entry.

Other edits: `assets/lang/en.json` (name, no-file and invalid-file strings), `NOTICE.md` (BoltBait credit), `BitmapEffectEngine.fileChooser()` control helper. Icon `assets/icons/bb_fill_file_effect.png` was prepared by the lead and is unchanged. No new source files, so no `gen-imports` change.

### Reference behavior kept

Controls and order match the plugin: Image File (jpg, png, gif, bmp), Placement (-2..2, default -1,-1; two sliders X/Y as in Fill from Clipboard), Zoom 0.01..10 = 1, Nearest neighbor sampling off, unlabelled tiling list (One copy only / Tiling / Vertical Mirror / Horizontal Mirror / Both). Anchor, sample math, mirroring, selection handling are those of Fill from Clipboard (see `bb-fill-clipboard-001.md`).

## Probe and evidence

`tests/smoke/bb-fill-file-001.cjs`, run as
`node tools/agent_control/smoke.cjs --probe tests/smoke/bb-fill-file-001.cjs --out build/bb-fill-file-001/smoke`: **PASS** (1/1).
Screenshots (19), `console.log`: `build/bb-fill-file-001/smoke/bb-fill-file-001/`. Fixtures (4x3 PNG with 12 distinct texels, and a text file named `.png`) and `measurements.json`: `build/bb-fill-file-001/`.

Test level (observed): real mouse clicks on Effects, Fill, the entry, Browse..., OK, Cancel; `page.fill` / `selectOption` for number inputs and the list; the file chooser is answered with `chooser.setFiles(<fixture path>)`, so the real `<input type=file>` change -> `DocumentIO` decode path runs. Pixels, history and selection come from the app API in the page.

Asserted (expected pixels are derived in the probe from the plugin rules):

- Menu: Fill lists "Fill from Clipboard" and "Fill from File"; the icon `bb_fill_file_effect.png` loads; other Effects submenus and Flip Vertical remain.
- Dialog: title, Image File row with Browse... and a "No image file chosen" status, Placement X/Y -2..2 default -1, Zoom 0.01..10 default 1, unchecked Nearest neighbor, five tiling choices in order; the picker accepts exactly `.jpg,.jpeg,.png,.gif,.bmp`.
- No file, an invalid file, and a cancelled picker: preview pixels unchanged (0 changed), error line shown for the invalid file, Cancel adds no history entry. After a valid file, an invalid file keeps the earlier choice and preview.
- Valid file: name shown, default stamp at the origin (48/48), placement (0,0) in all five tiling modes (475/475 each + four far pixels each); mirror-both copy (1,1) is texel (3,2); each commit is one history entry; undo restores the original.
- Selection 53,41 202x116 (anchor 101,58 from the image origin): 23432/23432 pixels match, none changed outside the selection, edge pixels 52/53, 254/255, 40/41, 156/157 as expected.
- Cancel after a changed preview restores the original pixels and adds no history entry. Reopening shows the previously chosen file.

Checks run: `npm run lint` (clean), `npx webpack --config webpack.config.js` (clean), `npm run check-headers` (ok), `verify.py --profile quick` (PASS, run before a final cosmetic edit that hides the empty status line; lint and the probe were rerun after it), the focused probe (PASS). `verify.py --profile smoke` is **pending**: the supervisor runs it.

Retry fix: the previous smoke gate failed 40/41 because `tests/smoke/bb-fill-clipboard-001.cjs` asserted the Fill submenu held exactly one entry; adding Fill from File made it two. That probe now asserts the first entry is Fill from Clipboard and that every entry is one of the two Fill entries. Re-run alone after the edit: `bb-fill-clipboard-001` PASS and `bb-fill-file-001` PASS (artifacts `build/bb-fill-file-001/clipboard-check/`, `build/bb-fill-file-001/probe/`). No production code changed in this retry.

## Decisions, inferences and limitations

- **Picker**: a plain `<input type=file>` is used (not `showOpenFilePicker`) so it behaves the same in the browser and Electron and can be driven by the probe. A native Electron dialog and a real OS file manager were not exercised.
- **No path**: browsers do not expose file paths, so the plugin's path string is replaced by the decoded image plus its name. The choice is kept for the session in a static holder (the plugin keeps its path), so Repeat Effect and reopening reuse it. It is not saved across restarts. Choosing a file and then pressing Cancel still leaves that file as the remembered choice for the next open (the effect itself is not applied).
- **Formats**: the picker lists jpg/png/gif/bmp as the plugin does; the decoder is the app's normal one, so a file renamed to another extension that the browser can decode is also accepted if chosen with "All files". Animated GIFs use the first frame (inferred from canvas drawing; not tested).
- **OK with no usable file** commits an unchanged image as one history entry (the plugin's `dst = src`); recorded in `measurements.json`. Cancel avoids it.
- **Menu name** "Fill from File" is the request's name; the plugin's `StaticName` is "From File".
- Placement thumbnail picker (BlankCanvas) and the plugin's help window are not reproduced. The bilinear sample is the inferred one documented in `bb-fill-clipboard-001.md`.
- Semi-transparent files pass through a canvas (`getImageData`), so colors can lose a little precision; the fixture is opaque.

## What to check

1. Effects > Fill > Fill from File. Expected: dialog "Fill from File", Image File row with Browse... and "No image file chosen", Placement X/Y -1, Zoom 1, Nearest neighbor off, "No Tiling - One copy only"; the image is unchanged in the preview.
2. Browse... and pick a small PNG/JPG/GIF/BMP: its name appears and the preview stamps it at the top-left. Set Placement 0,0 and "Tiling and Mirror Both Directions": copies mirror on alternate tiles from the image middle.
3. Pick a non-image file (rename a text file to `.png`): an error line appears, the previous choice and preview are kept. Cancel the picker: nothing changes.
4. OK is one history entry, Ctrl+Z restores; Cancel restores the image and adds nothing. With a selection only the selection changes.
