# Level Horizon and Plumb Bob port plan

Read `reference/decompiled/LevelHorizon/LevelHorizonEffect/LevelHorizonEffectPlugin.cs`, especially the six properties and `Render`. The controls are two endpoints, guidelines, zoom, tiling, and preserve background. The reference maps normalized endpoints into the selected bounds and derives the angle before calling Rotate Zoom.

1. Add two draggable endpoints and equivalent numeric controls to the effect preview. Use paint.js preview coordinates, preserve keyboard access to the numeric fields, and check an offset selection and zoomed preview. Trace endpoint order, horizontal versus vertical intent, and the degenerate equal-endpoints case from the source.
2. Reuse the current Rotate Zoom math where the parameters agree. Keep the preview and final apply aligned with the reference options for guidelines, zoom, tiling, and preserve background. Commit through the existing effect action and history.
3. Probe a sloped horizontal line, a tilted vertical, coincident endpoints, edge pixels with tiling on and off, and cancellation. Assert the committed orientation, selection boundaries, and one Undo step.
