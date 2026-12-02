# Creative Text Pro port plan

The reference is `reference/decompiled/CreativeTextPro/CreativeTextProEffect/`. The source defines text, font, size, object output, lighting, softness and blur, surface variation and its controls, and color adjustments. The reference discovers installed fonts and combines text masks, several effects, and a texture catalog. Inventory its controls and variation dependencies before coding.

1. **Text and lighting (`bb-creative-text-base-001`).** Build a paint.js style dialog and deterministic text mask using the earlier text effects where practical. Implement the normal surface and text, font, size, object output, blur, softness, and light angle. Probe the text mask, an object on transparent pixels, a light-angle change, and Cancel and Undo on an offset selection.
2. **Surface variations (`bb-creative-text-pro-001`).** Add the named variation choices and their reference conditions, transform, strength, and color controls. Use original procedural material patterns for visual texture assets and record differences from the reference textures. If a pattern requires a missing asset decision, isolate it and record the exact dependency. Probe several families of variation, direction and strength changes, and translucent edges at fixed inputs.

Keep the dialog controls and the renderer independent so new variation algorithms can be tested with a small raster. Document browser font availability and how the fallback family is selected.
