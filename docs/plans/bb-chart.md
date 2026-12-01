# Chart or Graph port plan

The reference is `reference/decompiled/BBChart/BBChart/`. `EffectPlugin` renders a chart into the selection bounds using the settings made by `ChartBuilder`, `ChartDataForm`, and `EffectPluginConfigToken`. `ChartBuilder` selects Line initially and filters the chart types offered in its list. Record the exact options, defaults, and data rules from these sources before coding.

1. **Line chart and data editor (`bb-chart-base-001`).** Build a paint.js style effect dialog with a preview and an editable series and points model. Store plain validated data instead of the WinForms serializer format. Render the default line chart with Canvas, translate it to the selection bounds, and commit through the normal effect history. Probe edits, missing/invalid points, offset selections, Cancel, and Undo.
2. **Chart styles and settings (`bb-chart-001`).** Map each type offered by the reference and implement its data requirements, axes or radial layout, legend, labels, and colors. Keep the chart data and the preview synchronized when type changes. Probe a line, a bar and a radial chart plus round trips between configurations. Report any option that still lacks an implementation with the exact source path.

Use the project's existing form styles. Verify chart geometry and data mapping with a small fixed dataset and allow explicit font rasterization differences between platforms.
