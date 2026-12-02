# Backlog (proposed; nothing here is queued until the user approves)

Source: lead gap survey of the code on 2026-11-30, compared with Paint.NET 5.x from memory.
Items marked (?) need confirming against the user's Paint.NET DLLs in `reference/`. The user's own
list goes to `docs/requests/` and takes priority; merge it with this file before queueing.

Ids are provisional. Kinds: extension, shortcut, performance, fix.

## Shortcuts

Dispatch lives in `AppView.js:411-467`, which calls `ActionRegistry.dispatch` (a linear scan,
`ActionRegistry.js:228`). Defaults are set in `ActionRegistry.initialize`, and users can rebind them in
Settings > Keyboard (`localStorage["paintdotjs.shortcuts.v1"]`).

| Id | Item | Notes |
|---|---|---|
| sc-brush-size | `[` / `]` change brush size; with Ctrl, larger steps | Paint.NET core; tools with a width setting |
| sc-swap-colors | X swaps primary and secondary colors | Button exists today (`ColorsForm.js:128`) |
| sc-space-pan | Hold Space and drag to pan | Only middle-mouse pans today; must not fire while typing in text inputs or the Text tool |
| sc-next-image | Ctrl+Tab / Ctrl+Shift+Tab cycle open images | |
| sc-adjust-keys | Ctrl+Shift+T Brightness/Contrast, Ctrl+Shift+M Curves, Ctrl+Shift+H Hue/Saturation, Ctrl+L Levels, Ctrl+Shift+P Posterize, Ctrl+Shift+E Sepia | `adjustmentShortcuts` (`ActionRegistry.js:117`) |
| sc-image-keys | Ctrl+J rotate 180°, Ctrl+Shift+Z Rotate/Zoom, Ctrl+Shift+A actual size | Check that Ctrl+Shift+Z does not conflict with redo |
| sc-dispatch-map | Look up shortcuts in a combo-to-action map instead of a linear scan; rebuild the map when bindings change | Small perf/cleanliness item; behavior must stay identical |
| sc-misc (?) | Ctrl+Shift+W close all, Ctrl+Alt+R rulers, Ctrl+Q | Confirm against Paint.NET; Ctrl+Q may be meaningless in the browser |

## Effects and adjustments

New built-ins go in `BitmapEffectEngine` (`EFFECTS`/`DEFINITIONS`) and need the menu entry, an
`assets/lang/en.json` entry and an icon.

| Id | Item | Notes |
|---|---|---|
| fx-voronoi | Render > Voronoi Diagram | Missing |
| fx-outline-object | Object > Outline Object | Missing; the port's `outlineEffect` is the Stylize Outline Edge |
| fx-align-object | Object > Align Object | Missing |
| fx-vibrance (?) | Adjustments > Vibrance | Confirm it exists in Paint.NET 5 |
| fix-edge-angle | Edge Detect, Emboss and Relief gain an Angle control | Kernels are fixed today (`:450-452`) |
| fix-levels-channels | Levels keeps separate lookup tables per R/G/B channel | One table is shared today (`:609`) |
| fix-highlights-radius | Highlights/Shadows uses its `radius` control (local average) | The control is ignored today (`:83-98`) |
| fix-vignette-center | Vignette gains a center offset | |
| fix-clouds-blend | Clouds gains a blend mode and color options | |
| fix-categories | Move Frosted Glass to Distort, Reduce Noise to Noise and Outline Edge to Stylize, matching Paint.NET | Menu change only |

## Performance (ordered by expected payoff)

| Id | Item | Evidence |
|---|---|---|
| perf-pixel-alloc | Per-pixel path: stop allocating a result array and a rect object for each pixel | `BitmapEffectEngine.js:591-599` |
| perf-final-apply | Reuse the last preview on OK when the values have not changed | `BitmapEffectAction.js:303-316` |
| perf-history-region | Effect history saves only the selection bounds, not the full layer | `BitmapEffectAction.js:105` |
| perf-worker-reuse | Keep one preview Worker per dialog (or a pool) instead of a new Worker and re-parsed engine source per preview | `BitmapEffectAction.js:136-273` |
| perf-invalidate-merge | `Document.invalidate` merges dirty regions instead of replacing them, and composition is coalesced to once per frame | `Document.js:64`, `DocumentView.js:48-51` |
| perf-ants | Marching ants redraw only the selection overlay, not the full viewport every frame; cache the `getComputedStyle` call | `AppView.js:559`, `SurfaceBoxBaseRenderer.js:83`, `SelectionRenderer.js:44-75` |
| perf-stroke-end | Brush stroke end invalidates the stroke bounds rather than the whole layer; reuse the stroke surface | `DrawingTool.js:86,177` |
| perf-history-cap | Cap history memory (setting) and drop the oldest entries | `HistoryStack` has no limit |
| perf-preview-tiles (later) | Progressive or reduced-resolution preview for slow effects | Larger design item; plan it before queueing |

Every performance task measures before and after on a fixed synthetic image, and the output pixels
must be identical (see agent/RULES.md).

### Future desktop performance comparison

**perf-desktop-shell**. Evaluate ways to make paint.js start faster, feel more responsive, and use
less memory. This item is deferred for future queueing. See [request R1](../docs/requests/2026-11-30-3.md).

- Compare the same editor build in Electron, the existing PWA, and a minimal Tauri shell on the
  same machine and document. Record installer size, time to first usable canvas, idle and peak
  memory across the relevant processes, brush latency, and effect preview time on a fixed 4K image.
- Check file open and save, image clipboard, and keyboard shortcuts in the candidate shell. Record
  the work needed for window handling and updates. Confirm the results on each supported desktop
  platform before deciding on a migration.
- Profile large image buffers and undo history in the existing editor to see which optimizations
  would improve both desktop and web. Use the measurements to decide whether a shell port is worthwhile.

## Suggested first batch

These are small, independent and easy to verify, which is a good way to prove out the loop:
sc-swap-colors, sc-brush-size, sc-adjust-keys, fix-categories, perf-pixel-alloc, perf-final-apply.
