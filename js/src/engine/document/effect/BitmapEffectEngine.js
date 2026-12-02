/*
 * paint.js, an unofficial JavaScript port of Paint.NET 3.36.7
 *
 * Original Paint.NET source:
 * Copyright (C) dotPDN LLC, Rick Brewster, and contributors.
 *
 * JavaScript port and port-specific changes:
 * Copyright (C) 2024-present LabyStudio.
 * https://github.com/LabyStudio
 *
 * The interface design and behavior target Paint.NET 5.2+.
 * Licensed under LICENSE.md. See NOTICE.md for full attribution.
 */

class BitmapEffectEngine {

    static gaussianNoiseTable = null;

    // The image chosen for Fill from File: {image: ImageData | null, name}.
    static fillFromFileSource = {image: null, name: ""};

    static DEFINITIONS = Object.freeze({
        autoLevel: this.instant("autoLevel", "auto_level.png", (r, g, b, a, _, state) => [
            this.stretch(r, state.min[0], state.max[0]),
            this.stretch(g, state.min[1], state.max[1]),
            this.stretch(b, state.min[2], state.max[2]), a
        ], data => this.channelExtents(data)),
        desaturateEffect: this.instant("desaturateEffect", "desaturate_effect.png", (r, g, b, a) => {
            const gray = Math.round(r * 0.299 + g * 0.587 + b * 0.114);
            return [gray, gray, gray, a];
        }),
        // After BoltBait's Black and White+ adjustment. The plugin first runs
        // Paint.NET's Brightness / Contrast (defaults -10 and 10), then turns
        // every pixel that is not already gray into gray with the chosen
        // method. The plugin leaves the method list and the contrast slider
        // unlabelled; the contrast slider is labelled here like Color Balance's.
        blackAndWhitePlusEffect: this.configurable("blackAndWhitePlusEffect", "black_and_white_plus_effect.png", [
            this.select("method", "", "paintNet", [
                ["paintNet", "Paint.NET Method"], ["luminosity", "Luminosity Method"],
                ["average", "Average Method"], ["lightness", "Lightness Method"],
                ["maximum", "Maximum Method"], ["minimum", "Minimum Method"]
            ]),
            this.range("brightness", "Brightness / Contrast", -100, 100, -10),
            this.range("contrast", "Contrast", -100, 100, 10)
        ], (r, g, b, a, values) => this.blackAndWhitePlus(r, g, b, a, values)),
        brightnessAndContrastAdjustment: this.configurable(
            "brightnessAndContrastAdjustment", "brightness_and_contrast_adjustment.png",
            [this.range("brightness", "Brightness", -100, 100, 0), this.range("contrast", "Contrast", -100, 100, 0)],
            (r, g, b, a, values) => this.brightnessAndContrast(r, g, b, a, values.brightness, values.contrast)
        ),
        // After BoltBait's Color Balance adjustment. The plugin first runs
        // Paint.NET's Brightness / Contrast on the pixel (sliders 4 and 5; the
        // plugin leaves the fifth unlabelled, it is the contrast), rounds to
        // bytes, then shifts the channels. The "/ 2" terms are C# integer
        // divisions and truncate toward zero.
        colorBalanceEffect: this.configurable("colorBalanceEffect", "color_balance_effect.png", [
            this.range("cyanRed", "Cyan - Red", -100, 100, 0),
            this.range("magentaGreen", "Magenta - Green", -100, 100, 0),
            this.range("yellowBlue", "Yellow - Blue", -100, 100, 0),
            this.range("brightness", "Brightness / Contrast", -100, 100, 0),
            this.range("contrast", "Contrast", -100, 100, 0)
        ], (r, g, b, a, values) => {
            const adjusted = this.brightnessAndContrast(r, g, b, a, values.brightness, values.contrast);
            const cyanRedHalf = Math.trunc(values.cyanRed / 2);
            const magentaGreenHalf = Math.trunc(values.magentaGreen / 2);
            const yellowBlueHalf = Math.trunc(values.yellowBlue / 2);
            const red = Math.round(Math.max(0, Math.min(255, adjusted[0])));
            const green = Math.round(Math.max(0, Math.min(255, adjusted[1])));
            const blue = Math.round(Math.max(0, Math.min(255, adjusted[2])));
            return [
                red + values.cyanRed - magentaGreenHalf - yellowBlueHalf,
                green - cyanRedHalf + values.magentaGreen - yellowBlueHalf,
                blue - cyanRedHalf - magentaGreenHalf + values.yellowBlue,
                a
            ];
        }),
        // After BoltBait's Combined Adjustments. Stages run in this order:
        // Brightness / Contrast, Hue / Saturation / Lightness, then Sepia or a
        // gray method (or no conversion), then Invert colors. The plugin leaves
        // the contrast, saturation, lightness and method labels blank; they are
        // named here. "Preview original image" leaves all pixels as they are and
        // disables the other controls.
        combinedAdjustmentsEffect: this.configurable(
            "combinedAdjustmentsEffect", "bb_combined_adjustments_effect.png", [
                this.readOnlyUnless(this.range("brightness", "Brightness / Contrast", -100, 100, 0, 1,
                    {track: "lightness"}), "previewOriginal", false),
                this.readOnlyUnless(this.range("contrast", "Contrast", -100, 100, 0, 1, {track: "contrast"}),
                    "previewOriginal", false),
                this.readOnlyUnless(this.range("hue", "Hue / Saturation / Lightness", -180, 180, 0, 1,
                    {track: "hue-shift"}), "previewOriginal", false),
                this.readOnlyUnless(this.range("saturation", "Saturation", 0, 200, 100, 1, {track: "saturation"}),
                    "previewOriginal", false),
                this.readOnlyUnless(this.range("lightness", "Lightness", -100, 100, 0, 1, {track: "lightness"}),
                    "previewOriginal", false),
                this.readOnlyUnless(this.select("mode", "", "color", [
                    ["color", "Color (no conversion)"], ["sepia", "Sepia"],
                    ["paintNet", "Black and White (Paint.NET Method)"],
                    ["luminosity", "Black and White (Luminosity Method)"],
                    ["average", "Black and White (Average Method)"],
                    ["lightness", "Black and White (Lightness Method)"],
                    ["maximum", "Black and White (Maximum Method)"],
                    ["minimum", "Black and White (Minimum Method)"]
                ]), "previewOriginal", false),
                this.readOnlyUnless(this.checkbox("invert", "Invert colors", false), "previewOriginal", false),
                this.checkbox("previewOriginal", "Preview original image", false)
            ],
            (r, g, b, a, values) => this.combinedAdjustments(r, g, b, a, values)
        ),
        curvesEffect: this.configurable("curvesEffect", "curves_effect.png", [
            this.select("channel", "Transfer Map", "luminosity", [
                ["luminosity", "Luminosity"], ["rgb", "RGB"]
            ]),
            this.curve("points", [[0, 0], [255, 255]]),
            this.curve("redPoints", [[0, 0], [255, 255]]),
            this.curve("greenPoints", [[0, 0], [255, 255]]),
            this.curve("bluePoints", [[0, 0], [255, 255]])
        ], (r, g, b, a, values, curves) => {
            switch (values.channel) {
                case "rgb": return [curves.red[r], curves.green[g], curves.blue[b], a];
                default: {
                    const luminance = r * .299 + g * .587 + b * .114;
                    const delta = curves.luminosity[Math.round(luminance)] - luminance;
                    return [r + delta, g + delta, b + delta, a];
                }
            }
        }, (_source, values) => ({
            luminosity: this.createCurveLookup(values.points),
            red: this.createCurveLookup(values.redPoints || values.points),
            green: this.createCurveLookup(values.greenPoints || values.points),
            blue: this.createCurveLookup(values.bluePoints || values.points)
        }), "curves"),
        exposureEffect: this.configurable("exposureEffect", "exposure_effect.png",
            [this.range("exposure", "Exposure", -5, 5, 0, 0.1)],
            (r, g, b, a, values) => {
                const scale = Math.pow(2, values.exposure);
                return [r * scale, g * scale, b * scale, a];
            }),
        highlightsAndShadowsEffect: this.configurable(
            "highlightsAndShadowsEffect", "highlights_and_shadows_effect.png", [
                this.range("shadows", "Shadows", -100, 100, 0),
                this.range("highlights", "Highlights", -100, 100, 0),
                this.range("clarity", "Clarity", -100, 100, 0),
                this.range("radius", "Radius", 1, 100, 20)
            ],
            (r, g, b, a, values) => {
                const luminance = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
                const shadow = (1 - luminance) * values.shadows * 1.6;
                const highlight = luminance * values.highlights * 1.6;
                const contrast = 1 + values.clarity / 200;
                const apply = channel => ((channel + shadow + highlight) - 127.5) * contrast + 127.5;
                return [apply(r), apply(g), apply(b), a];
            }
        ),
        hueAndSaturationAdjustment: this.configurable(
            "hueAndSaturationAdjustment", "hue_and_saturation_adjustment.png", [
                this.range("hue", "Hue", -180, 180, 0),
                this.range("saturation", "Saturation", 0, 200, 100),
                this.range("lightness", "Lightness", -100, 100, 0)
            ],
            (r, g, b, a, values) => {
                let [h, s, l] = this.rgbToHsl(r, g, b);
                h = (h + values.hue / 360 + 1) % 1;
                const saturation = values.saturation > 100
                    ? (values.saturation - 100) * 3 + 100
                    : values.saturation;
                s = this.clamp01(s * saturation / 100);
                l = this.clamp01(l + values.lightness / 100);
                const rgb = this.hslToRgb(h, s, l);
                return [rgb[0], rgb[1], rgb[2], a];
            }
        , null, "hueSaturation"),
        // After BoltBait's Hue/Saturation+ adjustment. From/To Hue (0..360) and
        // From/To Saturation (0..100) pick the pixels to adjust; a From larger
        // than To selects everything outside that band instead (the hue band
        // wraps through 0). Gray pixels are selected by the checkbox and only
        // get the lightness and alpha adjustments. Everything is read from the
        // Paint.NET HSV of the source pixel. "Preview original image" leaves
        // all pixels as they are and disables the other controls.
        hueSaturationPlusEffect: this.configurable(
            "hueSaturationPlusEffect", "bb_hue_saturation_plus_effect.png", [
                this.readOnlyUnless(this.range("fromHue", "From Hue", 0, 360, 0, 1, {track: "hue"}),
                    "previewOriginal", false),
                this.readOnlyUnless(this.range("toHue", "To Hue", 0, 360, 360, 1, {track: "hue"}),
                    "previewOriginal", false),
                this.readOnlyUnless(this.checkbox("selectGray", "Also select gray pixels (only adjust Lightness/Alpha)", true),
                    "previewOriginal", false),
                this.readOnlyUnless(this.range("fromSaturation", "From Saturation", 0, 100, 0, 1, {track: "saturation"}),
                    "previewOriginal", false),
                this.readOnlyUnless(this.range("toSaturation", "To Saturation", 0, 100, 100, 1, {track: "saturation"}),
                    "previewOriginal", false),
                this.readOnlyUnless(this.range("hue", "Hue Adjustment", -180, 180, 0, 1, {track: "hue-shift"}),
                    "previewOriginal", false),
                this.readOnlyUnless(this.range("saturation", "Saturation Adjustment", -100, 100, 0, 1,
                    {track: "saturation-adjustment"}), "previewOriginal", false),
                this.readOnlyUnless(this.range("lightness", "Lightness Adjustment", -100, 100, 0, 1, {track: "lightness"}),
                    "previewOriginal", false),
                this.readOnlyUnless(this.range("alpha", "Alpha Adjustment", -100, 100, 0, 1, {track: "alpha"}),
                    "previewOriginal", false),
                this.checkbox("previewOriginal", "Preview original image", false)
            ],
            (r, g, b, a, values) => this.hueSaturationPlus(r, g, b, a, values)
        ),
        invertAlphaEffect: this.instant("invertAlphaEffect", "invert_alpha_effect.png",
            (r, g, b, a) => [r, g, b, 255 - a]),
        invertColorsEffect: this.instant("invertColorsEffect", "invert_colors_effect.png",
            (r, g, b, a) => [255 - r, 255 - g, 255 - b, a]),
        levelsEffect: this.levelsDefinition(),
        posterizeAdjustment: this.configurable("posterizeAdjustment", "posterize_effect_icon.png", [
            this.range("red", "Red", 2, 64, 16), this.range("green", "Green", 2, 64, 16),
            this.range("blue", "Blue", 2, 64, 16), this.range("alpha", "Alpha", 2, 64, 16),
            this.checkbox("linked", "Linked", true)
        ], (r, g, b, a, values) => {
            const levels = key => values.linked ? values.red : values[key];
            return [this.posterize(r, levels("red")), this.posterize(g, levels("green")),
                this.posterize(b, levels("blue")), this.posterize(a, levels("alpha"))];
        }),
        sepiaEffect: this.configurable("sepiaEffect", "sepia_effect.png",
            [this.range("intensity", "Intensity", 0, 100, 100)],
            (r, g, b, a, values) => {
                const amount = values.intensity / 100;
                const sr = r * .393 + g * .769 + b * .189;
                const sg = r * .349 + g * .686 + b * .168;
                const sb = r * .272 + g * .534 + b * .131;
                return [r + (sr - r) * amount, g + (sg - g) * amount, b + (sb - b) * amount, a];
            }),
        // After BoltBait's Temperature/Tint adjustment. Temperature moves red up
        // and blue down by the same amount, tint moves green; the result is
        // clamped to bytes (the apply loop does that). The checkbox shows the
        // original image, as in the plugin, where it leaves every pixel as it is.
        temperatureAndTintEffect: this.configurable(
            "temperatureAndTintEffect", "bb_temperature_effect.png", [
                this.range("temperature", "Temperature", -100, 100, 0, 1, {track: "temperature"}),
                this.range("tint", "Tint", -100, 100, 0, 1, {track: "tint"}),
                this.checkbox("previewOriginal", "Preview original image", false)
            ],
            (r, g, b, a, values) => {
                if (values.previewOriginal) {
                    return [r, g, b, a];
                }
                return [r + values.temperature, g + values.tint, b - values.temperature, a];
            }
        ),
        // After BoltBait's Transparency adjustment. A negative amount scales the
        // alpha down towards 0, a positive amount raises it towards 255. With
        // "Ignore transparent pixels" on (the default) fully transparent pixels
        // are left alone; with it off they take the secondary color and the
        // same alpha change (so a positive amount makes them visible).
        transparencyEffect: this.configurable("transparencyEffect", "transparency_effect.png", [
            this.range("amount", "Transparent to Opaque", -100, 100, 0),
            this.checkbox("ignoreTransparent", "Ignore transparent pixels", true)
        ], (r, g, b, a, values, secondary) => {
            if (a === 0 && values.ignoreTransparent) {
                return [r, g, b, a];
            }
            // The plugin truncates the new alpha to a byte.
            const alpha = values.amount < 0
                ? a + a * (values.amount / 100)
                : a + (255 - a) * values.amount / 100;
            const clamped = Math.floor(Math.max(0, Math.min(255, alpha)));
            if (a === 0) {
                return [secondary[0], secondary[1], secondary[2], clamped];
            }
            return [r, g, b, clamped];
        }, () => {
            const colors = FormRegistry.get("colorsForm");
            const color = colors === null ? Color.WHITE : colors.secondaryColor;
            return [color.red, color.green, color.blue];
        })
    });

    static ROTATE_ZOOM = Object.freeze({
        id: "rotateZoomEffect",
        actionId: "menu.layers.rotateZoom",
        translationKey: "rotateZoomEffect.name",
        icon: "menu_layers_rotate_zoom_icon.png",
        dialog: "rotateZoom",
        controls: [
            this.range("angle", "Angle", -180, 180, 0, 0.1),
            this.range("rollDirection", "Roll direction", -180, 180, 0, 0.1),
            this.range("rollAmount", "Roll amount", 0, 90, 0, 0.1),
            this.range("panX", "Pan X", -10, 10, 0, 0.01),
            this.range("panY", "Pan Y", -10, 10, 0, 0.01),
            this.range("zoom", "Zoom", 0.06, 16, 1, 0.01, {exponential: true}),
            this.range("quality", "Quality", 1, 5, 2),
            this.select("sampling", "Sampling", "linear", [["linear", "Bilinear"], ["point", "Nearest Neighbor"]]),
            this.select("tiling", "Tiling", "transparent", [
                ["transparent", "None"], ["wrap", "Repeat"], ["mirror", "Mirror"]
            ])
        ],
        apply: (source, width, height, values) => {
            const input = document.createElement("canvas");
            input.width = width;
            input.height = height;
            input.getContext("2d").putImageData(source, 0, 0);
            const output = document.createElement("canvas");
            output.width = width;
            output.height = height;
            const context = output.getContext("2d");
            context.imageSmoothingEnabled = values.sampling !== "point";
            context.imageSmoothingQuality = "high";
            // "Preserve background" (used by Level Horizon): the unrotated
            // layer stays underneath, so uncovered corners keep the original.
            if (values.preserveBackground) {
                context.drawImage(input, 0, 0);
            }
            context.translate(
                width / 2 + values.panX / 20 * width,
                height / 2 + values.panY / 20 * height
            );
            // Paint.NET represents the roll control as an in-plane angle,
            // followed by the direction and amount of the 3D tilt. Projecting
            // that tilted plane back to 2D compresses it along the roll axis.
            const angle = values.angle * Math.PI / 180;
            const rollDirection = values.rollDirection * Math.PI / 180;
            const rollAmount = values.rollAmount * Math.PI / 180;
            context.rotate(-angle);
            context.rotate(rollDirection);
            context.scale(values.zoom * Math.cos(rollAmount), values.zoom);
            context.rotate(-rollDirection);
            if (values.tiling === "transparent") {
                context.drawImage(input, -width / 2, -height / 2);
            } else {
                for (let tileY = -2; tileY <= 2; ++tileY) {
                    for (let tileX = -2; tileX <= 2; ++tileX) {
                    context.save();
                    const mirrorX = values.tiling === "mirror" && Math.abs(tileX) % 2 === 1;
                    const mirrorY = values.tiling === "mirror" && Math.abs(tileY) % 2 === 1;
                    context.translate(tileX * width, tileY * height);
                    context.scale(mirrorX ? -1 : 1, mirrorY ? -1 : 1);
                    context.drawImage(input, -width / 2, -height / 2);
                    context.restore();
                }
                }
            }
            return context.getImageData(0, 0, width, height);
        }
    });

    // Paint.NET's effects are grouped independently from adjustments.  Spatial
    // effects use full ImageData renderers; color-only effects use the same
    // per-pixel pipeline as adjustments.
    static EFFECTS = Object.freeze({
        inkSketchEffect: this.configurableSpatial("inkSketchEffect", "ink_sketch_effect_icon.png", [
            this.range("ink", "Ink outline", 0, 100, 50),
            this.range("color", "Coloring", 0, 100, 50)
        ], (source, width, height, values) => this.inkSketch(source, width, height, values)),
        oilPaintingEffect: this.configurableSpatial("oilPaintingEffect", "oil_painting_effect.png", [
            this.range("brush", "Brush size", 1, 50, 10),
            this.range("granularity", "Coarseness", .01, 1, .2, .01),
            this.select("kernel", "Kernel shape", "circle", [["circle", "Circle"], ["square", "Square"]])
        ], (source, width, height, values) => this.oilPaint(source, width, height, values)),
        // After BoltBait's Oil Painting+ plugin (v4.6): three integer controls
        // (1..10), property order Amount1..Amount3, defaults 5, 5 and 3.
        oilPaintingPlusEffect: this.configurableSpatial("oilPaintingPlusEffect", "bb_oil_painting_plus_effect.png", [
            this.range("shadowAmount", "Shadow Amount", 1, 10, 5),
            this.range("brushSize", "Brush Size", 1, 10, 5),
            this.range("shadowDetail", "Shadow Detail", 1, 10, 3)
        ], (source, width, height, values, mask) => this.oilPaintingPlus(source, width, height, values, mask)),
        // After BoltBait's Pastel plugin (v4.6): Pastel Size 1..8 (default 3)
        // and Roughness 3..255 (default 50), property order Amount1, Amount2.
        pastelEffect: this.configurableSpatial("pastelEffect", "bb_pastel_effect.png", [
            this.range("size", "Pastel Size", 1, 8, 3),
            this.range("roughness", "Roughness", 3, 255, 50)
        ], (source, width, height, values) => this.pastel(source, width, height, values)),
        pencilSketchEffect: this.configurableSpatial("pencilSketchEffect", "pencil_sketch_effect_icon.png", [
            this.range("tip", "Pencil tip size", 1, 20, 2), this.range("range", "Color range", -20, 20, 0)
        ], (source, width, height, values) => this.pencilSketch(source, width, height, values)),
        linocutEffect: this.configurableSpatial("linocutEffect", "linocut_effect_icon.png", [
            this.select("lineMode", "Line mode", "parallel", [["parallel", "Parallel"], ["contour", "Contour"], ["crossHatch", "Crosshatch"]]),
            this.range("lineAngle", "Line angle", 0, 360, 45),
            this.range("lineSpacing", "Line spacing", 2, 64, 8, .5),
            this.range("contrast", "Contrast", .25, 4, 1, .05),
            this.range("gamma", "Gamma", .25, 4, 1, .05),
            this.range("roughness", "Roughness", 0, 100, 20),
            this.range("seed", "Seed", 0, 255, 0),
            this.color("inkColor", "Ink color", "#000000"),
            this.color("paperColor", "Paper color", "#f5f2e9")
        ], (source, width, height, values) => this.linocut(source, width, height, values)),
        mosaicEffect: this.configurableSpatial("mosaicEffect", "mosaic_effect_icon.png", [
            this.select("tileShape", "Tile shape", "square", this.mosaicShapeChoices()),
            this.select("tileColorMode", "Tile color mode", "average", [["average", "Average"], ["centerPixel", "Center Pixel"]]),
            this.range("tileSize", "Tile size", 4, 200, 24),
            this.range("anchorX", "Anchor X", -1, 1, 0, .01), this.range("anchorY", "Anchor Y", -1, 1, 0, .01),
            this.range("groutWidth", "Grout width", 0, 50, 4), this.color("groutColor", "Grout color", "#808080"),
            this.range("bevelDepth", "Bevel depth", 0, 100, 20), this.range("lightAngle", "Light angle", 0, 360, 135),
            this.range("lightnessJitter", "Lightness jitter", 0, 100, 15),
            this.range("positionJitter", "Position jitter", 0, 50, 10), this.range("seed", "Seed", 0, 255, 0)
        ], (source, width, height, values) => this.mosaic(source, width, height, values)),
        pointillismEffect: this.configurableSpatial("pointillismEffect", "pointillism_effect_icon.png", [
            this.range("cellSize", "Cell size", 3, 64, 12), this.range("cellFill", "Cell fill", 10, 200, 141),
            this.range("toneResponse", "Tone response", 0, 100, 100), this.range("placementJitter", "Placement jitter", 0, 100, 100),
            this.range("colorJitter", "Color jitter", 0, 100, 25), this.color("backgroundColor", "Background color", "#ffffff"),
            this.range("seed", "Seed", 0, 255, 0)
        ], (source, width, height, values) => this.pointillism(source, width, height, values)),
        stainedGlassEffect: this.configurableSpatial("stainedGlassEffect", "stained_glass_effect_icon.png", [
            this.range("cellSize", "Cell size", 2, 250, 20),
            this.select("cellColorMode", "Cell color mode", "average", [["average", "Average"], ["centerPixel", "Center Pixel"]]),
            this.range("borderWidth", "Border width", 0, 100, 15), this.range("bevelDepth", "Bevel depth", 0, 100, 50),
            this.range("lightAngle", "Light angle", 0, 360, 135), this.color("leadColor", "Lead color", "#000000"),
            this.range("seed", "Seed", 0, 255, 0)
        ], (source, width, height, values) => this.stainedGlass(source, width, height, values)),

        blurEffect: this.configurableSpatial("blurEffect", "blur_effect.png", [
            this.range("radius", "Radius", 0, 200, 2),
            this.range("gamma", "Gamma boost", -.99, 2, 0, .01),
            this.range("quality", "Quality", 1, 4, 2)
        ], (source, width, height, values) => this.gaussianBlur(
            source, width, height, values.radius, values.gamma, values.quality)),
        // After BoltBait's Gaussian Blur+ plugin (v4.2): Radius 0..100 = 2,
        // four channel checkboxes (Red, Green, Blue, Alpha, all on), "Use most
        // opaque alpha" (off) and a Blending Mode list (Normal). The plugin
        // renders Paint.NET's Gaussian Blur and then keeps the unchecked
        // channels from the source; see gaussianBlurPlus().
        gaussianBlurPlusEffect: this.configurableSpatial("gaussianBlurPlusEffect", "bb_gaussian_blur_plus_effect.png", [
            this.range("radius", "Radius", 0, 100, 2),
            this.checkbox("red", "Red", true),
            this.checkbox("green", "Green", true),
            this.checkbox("blue", "Blue", true),
            this.checkbox("alpha", "Alpha", true),
            this.checkbox("mostOpaqueAlpha", "Use most opaque alpha", false),
            this.select("blendMode", "Blending Mode", "normal",
                LayerProperties.BLEND_MODES.map(mode => [mode.value, mode.label]))
        ], (source, width, height, values, mask) => this.gaussianBlurPlus(source, width, height, values, mask)),
        bokehEffect: this.configurableSpatial("bokehEffect", "bokeh_effect_icon.png", [
            this.range("radius", "Radius", 0, 200, 25),
            this.range("gamma", "Gamma boost", -.99, 2, 0, .01),
            this.range("quality", "Quality", 1, 4, 3)
        ], (source, width, height, values) => this.discBlur(source, width, height, values.radius, values.gamma)),
        fragmentEffect: this.configurableSpatial("fragmentEffect", "fragment_effect_icon.png", [
            this.range("fragments", "Fragment count", 2, 200, 4), this.range("distance", "Distance", 0, 400, 8),
            this.range("rotation", "Rotation", 0, 360, 0)
        ], (source, width, height, values) => this.fragment(source, width, height, values)),
        medianBlurEffect: this.configurableSpatial("medianBlurEffect", "median_effect_icon.png", [
            this.range("radius", "Radius", 0, 100, 10), this.range("percentile", "Percentile", 0, 100, 50),
            this.range("quality", "Quality", 1, 9, 8)
        ], (source, width, height, values) => this.percentileBlur(source, width, height, values.radius, values.percentile)),
        motionBlurEffect: this.configurableSpatial("motionBlurEffect", "motion_blur_effect.png", [
            this.range("distance", "Distance", 1, 500, 10), this.range("angle", "Angle", -180, 180, 25)
        ], (source, width, height, values) => this.directionalBlur(source, width, height, values.distance, values.angle)),
        radialBlurEffect: this.configurableSpatial("radialBlurEffect", "radial_blur_effect.png", [
            this.range("angle", "Angle", -360, 360, 10), this.range("centerX", "Center X", -100, 100, 0),
            this.range("centerY", "Center Y", -100, 100, 0)
        ], (source, width, height, values) => this.radialBlur(source, width, height, values)),
        reduceNoiseEffect: this.configurableSpatial("reduceNoiseEffect", "reduce_noise_effect.png", [
            this.range("radius", "Radius", 0, 50, 10), this.range("strength", "Strength", 0, 1, .4, .01)
        ], (source, width, height, values) => this.reduceNoise(source, width, height, values)),
        sketchBlurEffect: this.configurableSpatial("sketchBlurEffect", "sketch_blur_effect_icon.png", [
            this.range("radius", "Radius", 0, 100, 25), this.range("percentile", "Percentile", 0, 100, 50),
            this.range("smoothness", "Smoothness", 1, 20, 3)
        ], (source, width, height, values) => this.sketchBlur(source, width, height, values)),
        squareBlurEffect: this.configurableSpatial("squareBlurEffect", "square_blur_effect.png", [
            this.range("radius", "Radius", 0, 300, 6), this.range("gamma", "Gamma boost", -.99, 2, 0, .01)
        ], (source, width, height, values) => this.squareBlur(source, width, height, values.radius, values.gamma)),
        surfaceBlurEffect: this.configurableSpatial("surfaceBlurEffect", "surface_blur_effect_icon.png", [
            this.range("radius", "Radius", 1, 50, 6), this.range("threshold", "Threshold", 1, 100, 15)
        ], (source, width, height, values) => this.surfaceBlur(source, width, height, values)),
        unfocusEffect: this.configurableSpatial("unfocusEffect", "unfocus_effect_icon.png", [
            this.range("radius", "Radius", 0, 200, 25)
        ], (source, width, height, values) => this.discBlur(source, width, height, values.radius, 0)),
        zoomBlurEffect: this.configurableSpatial("zoomBlurEffect", "zoom_blur_effect.png", [
            this.range("amount", "Amount", 0, 100, 10), this.range("centerX", "Center X", -100, 100, 0),
            this.range("centerY", "Center Y", -100, 100, 0)
        ], (source, width, height, values) => this.zoomBlur(source, width, height, values)),

        quantizeEffect: this.configurableSpatial("quantizeEffect", "quantize_effect_icon.png", [
            this.select("algorithm", "Algorithm", "wu", [["octree", "Octree"], ["wu", "Wu"]]),
            this.range("colors", "Color count", 2, 256, 256),
            this.range("dithering", "Dithering level", 0, 8, 7),
            this.range("alphaThreshold", "Alpha threshold", 0, 255, 128)
        ], (source, width, height, values) => this.quantize(source, width, height, values)),
        orderedDitherEffect: this.configurableSpatial("orderedDitherEffect", "ordered_dither_effect_icon.png", [
            this.select("matrix", "Matrix", "bayer8x8", this.orderedDitherChoices()),
            this.range("levels", "Levels", 2, 32, 4), this.range("strength", "Strength", 0, 100, 100),
            this.range("seed", "Seed", 0, 255, 0)
        ], (source, width, height, values) => this.orderedDither(source, width, height, values)),
        bulgeEffect: this.distortDefinition("bulgeEffect", "bulge_effect.png", "Amount", -300, 100, 45,
            (dx, dy, radius, value) => {
                const distance = Math.hypot(dx, dy);
                if (distance >= radius) {
                    return [dx, dy];
                }
                const falloff = 1 - distance / radius;
                const scale = 1 - value / 100 * falloff * falloff;
                return [dx * scale, dy * scale];
            }),
        crystalizeEffect: this.configurableSpatial("crystalizeEffect", "crystalize_effect_icon.png", [
            this.range("cell", "Cell size", 2, 250, 8), this.range("quality", "Quality", 1, 5, 3),
            this.range("seed", "Seed", 0, 255, 0)
        ], (source, width, height, values) => this.crystalize(source, width, height, values)),
        dentsEffect: this.configurableSpatial("dentsEffect", "dents_effect_icon.png", [
            this.range("scale", "Scale", 0, 200, 25), this.range("refraction", "Refraction", 0, 200, 50),
            this.range("detail", "Roughness", 0, 100, 10), this.range("turbulence", "Tension", 0, 100, 10),
            this.range("angle", "Angle", -180, 180, 0), this.range("quality", "Quality", 1, 5, 3),
            this.range("seed", "Seed", 0, 255, 0)
        ], (source, width, height, values) => this.dents(source, width, height, values)),
        pixelateEffect: this.configurableSpatial("pixelateEffect", "pixelate_effect.png", [
            this.range("cell", "Cell size", 1, 256, 2)
        ], (source, width, height, values) => this.pixelate(source, width, height, values.cell)),
        polarInversion: this.distortDefinition("polarInversion", "polar_inversion_effect.png", "Amount", -8, 8, 1, (dx, dy, radius, value) => {
            const distance2 = Math.max(Number.EPSILON, dx * dx + dy * dy);
            const inversion = radius * radius / distance2;
            const scale = 1 + (inversion - 1) * value;
            return [dx * scale, dy * scale];
        }),
        tileEffect: this.configurableSpatial("tileEffect", "tile_effect.png", [
            this.range("rotation", "Rotation", -180, 180, 30), this.range("tile", "Tile size", 1, 1600, 40),
            this.range("curvature", "Curvature", -200, 200, 8)
        ], (source, width, height, values) => this.tile(source, width, height, values)),
        twistEffect: this.distortDefinition("twistEffect", "twist_effect.png", "Amount", -200, 200, 30,
            (dx, dy, radius, value) => {
                const distance = Math.hypot(dx, dy);
                const falloff = Math.max(0, 1 - distance / radius);
                const angle = Math.atan2(dy, dx) + falloff * falloff * falloff * value / 100;
                return [Math.cos(angle) * distance, Math.sin(angle) * distance];
            }),
        turbulenceEffect: this.configurableSpatial("turbulenceEffect", "turbulence_effect_icon.png", [
            this.range("octaves", "Octaves", 1, 15, 4), this.range("period", "Period", .1, 1024, 100, .1),
            this.range("size", "Size", 1, 4096, 4096),
            this.select("noise", "Noise", "turbulence", [["fractal", "Fractal sum"], ["turbulence", "Turbulence"]]),
            this.range("seed", "Seed", 0, 255, 1)
        ], (_source, width, height, values) => this.turbulence(width, height, values)),
        spherizeEffect: this.configurableSpatial("spherizeEffect", "spherize_effect_icon.png", [
            this.range("amount", "Amount", -100, 100, 50), this.range("radius", "Radius", 1, 100, 100),
            this.range("centerX", "Center X", -2, 2, 0, .01), this.range("centerY", "Center Y", -2, 2, 0, .01),
            this.select("edgeMode", "Edge behavior", "clamp", [["clamp", "Clamp"], ["wrap", "Wrap"], ["mirror", "Reflect"], ["transparent", "Transparent"]]),
            this.range("quality", "Quality", 1, 5, 3)
        ], (source, width, height, values) => this.spherize(source, width, height, values)),
        wavesEffect: this.configurableSpatial("wavesEffect", "waves_effect_icon.png", [
            this.select("pattern", "Pattern", "linear", this.wavesPatternChoices()),
            this.select("waveform", "Waveform", "sine", this.wavesWaveformChoices()),
            this.range("amplitude", "Amplitude", -50, 50, 10, .1), this.range("waveLength", "Wavelength", .5, 200, 10, .1),
            this.range("lobes", "Lobes", 1, 64, 6), this.range("damping", "Damping", 0, 100, 0),
            this.range("angle", "Angle", -180, 180, 0), this.range("phase", "Phase", -180, 180, 0),
            this.range("centerX", "Center X", -2, 2, 0, .01), this.range("centerY", "Center Y", -2, 2, 0, .01),
            this.select("edgeMode", "Edge behavior", "mirror", [["clamp", "Clamp"], ["wrap", "Wrap"], ["mirror", "Reflect"], ["transparent", "Transparent"]]),
            this.range("quality", "Quality", 1, 5, 3)
        ], (source, width, height, values) => this.waves(source, width, height, values)),

        addNoiseEffect: this.configurableSpatial("addNoiseEffect", "add_noise_effect.png", [
            this.range("intensity", "Intensity", 0, 100, 64), this.range("saturation", "Color saturation", 0, 400, 100),
            this.range("coverage", "Coverage", 0, 100, 100), this.range("seed", "Seed", 0, 255, 0)
        ], (source, width, height, values) => this.addNoise(source, width, height, values)),
        frostedGlassEffect: this.configurableSpatial("frostedGlassEffect", "frosted_glass_effect.png", [
            this.range("maxRadius", "Maximum scatter radius", 0, 500, 3),
            this.range("minRadius", "Minimum scatter radius", 0, 500, 0),
            this.range("diffusion", "Diffusion", .01, 3, 1, .01),
            this.range("smoothness", "Smoothness", 1, 8, 2), this.range("seed", "Seed", 0, 255, 0)
        ], (source, width, height, values) => this.frostedGlass(source, width, height, values)),
        medianEffect: this.configurableSpatial("medianEffect", "median_effect_icon.png", [
            this.range("radius", "Radius", 0, 100, 10), this.range("percentile", "Percentile", 0, 100, 50),
            this.range("quality", "Quality", 1, 9, 8)
        ], (source, width, height, values) => this.percentileBlur(source, width, height, values.radius, values.percentile)),

        dropShadowEffect: this.configurableSpatial("dropShadowEffect", "drop_shadow_effect.png", [
            this.range("blur", "Blur radius", 0, 100, 10), this.range("distance", "Distance", 0, 100, 10),
            this.range("angle", "Angle", -180, 180, -45), this.range("opacity", "Opacity", 0, 1, .75, .01),
            this.checkbox("shadowOnly", "Shadow only", false)
        ], (source, width, height, values) => this.dropShadow(source, width, height, values)),
        morphologyEffect: this.configurableSpatial("morphologyEffect", "morphology_effect_icon.png", [
            this.range("width", "Width", 1, 100, 5), this.range("height", "Height", 1, 100, 5),
            this.checkbox("linked", "Linked", true),
            this.select("mode", "Operation", "dilate", [["dilate", "Dilate"], ["erode", "Erode"]])
        ], (source, width, height, values) => this.morphology(source, width, height, values)),
        outlineEffect: this.configurableSpatial("outlineEffect", "outline_effect_icon.png", [
            this.range("thickness", "Thickness", 1, 70, 3), this.range("intensity", "Intensity", 0, 100, 50),
            this.range("quality", "Quality", 1, 9, 8)
        ], (source, width, height, values) => this.outline(source, width, height, values)),
        // After BoltBait's Outline Object plugin (v5.0), in the Object submenu
        // (distinct from Outline Edge above). Controls in the plugin's order:
        // Outline Width 1..10 (default 2), then the outline color, which
        // defaults to the primary color with alpha 128. The plugin's color
        // wheel carries alpha; the native color input has none, so the alpha
        // is a separate 0..255 slider (default 128). The plugin shows a note
        // under Outline Width when the layer has no objects; see
        // outlineObjectNotice(). See outlineObject() for the render path.
        outlineObjectEffect: this.configurableSpatial("outlineObjectEffect", "bb_outline_object_effect.png", [
            {
                ...this.range("width", "Outline Width", 1, 10, 2),
                sourceNotice: source => this.outlineObjectNotice(source)
            },
            this.color("color", "", "#000000", () => this.paletteColor(true)),
            this.range("alpha", "Alpha", 0, 255, 128)
        ], (source, width, height, values) => this.outlineObject(source, width, height, values)),
        // After BoltBait's Outline Selection plugin (v5.0, SelectionTools), in
        // the Selection submenu. Controls in the plugin's property order:
        // Outline Width 1..10 (default 2), the outline color (default: the
        // primary color; the plugin hides the alpha slider, so the color is
        // opaque), the "Anti-alias" checkbox (default on) and the "Preserve
        // canvas edges" checkbox (default off). With the whole canvas
        // selected the plugin adds a warning note; fullSelectionNotice is
        // shown by the dialog then. The effect changes pixels only, never the
        // selection. See outlineSelection() for the render path.
        outlineSelectionEffect: {
            ...this.configurableSpatial("outlineSelectionEffect", "bb_outline_selection_effect.png", [
                this.range("width", "Outline Width", 1, 10, 2),
                this.color("color", "", "#000000", () => this.paletteColor(true)),
                this.checkbox("antiAlias", "Anti-alias", true),
                this.checkbox("preserveEdges", "Preserve canvas edges", false)
            ], (source, width, height, values, mask) => this.outlineSelection(source, width, height, values, mask)),
            fullSelectionNotice: "outlineSelectionEffect.fullSelectionNotice"
        },
        // After BoltBait's Blur Selection Edge plugin (v5.0, SelectionTools), in
        // the Selection submenu. The plugin's property collection is empty, so
        // there are no controls. Paint.NET runs it without a dialog; paint.js
        // opens the standard OK / Cancel preview dialog (previewDialog) so the
        // result can be previewed and cancelled. See blurSelectionEdge().
        blurSelectionEdgeEffect: {
            ...this.configurableSpatial("blurSelectionEdgeEffect", "bb_blur_selection_edge_effect.png", [],
                (source, width, height, values, mask) => this.blurSelectionEdge(source, width, height, mask)),
            previewDialog: true
        },
        // After BoltBait's Feather Selection Pro plugin (v1.0, SelectionTools),
        // in the Selection submenu. Controls in the plugin's order: Feather
        // Radius 1..10 (default 1) and the "Combine alpha" checkbox (default
        // on, its label is the checkbox text). With the whole canvas selected
        // the plugin adds an error note under the radius; fullSelectionNotice
        // is shown by the dialog then. The effect changes pixels only, never
        // the selection. See featherSelection() for the render path.
        featherSelectionEffect: {
            ...this.configurableSpatial("featherSelectionEffect", "bb_feather_selection_effect.png", [
                this.range("radius", "Feather Radius", 1, 10, 1),
                this.checkbox("combineAlpha", "Combine alpha", true)
            ], (source, width, height, values, mask) => this.featherSelection(source, width, height, values, mask)),
            fullSelectionNotice: "featherSelectionEffect.fullSelectionNotice"
        },
        // After BoltBait's Feather Object Pro plugin (v1.0, ObjectTools), in the
        // Object submenu. Controls in the plugin's order: Feather Radius 1..10
        // (default 2) and the "Combine alpha" checkbox (default on, its label is
        // the checkbox text). The plugin shows the same "No objects detected"
        // note as Outline Object under the radius; see featherObjectNotice().
        // See featherObject() for the render path.
        featherObjectEffect: this.configurableSpatial("featherObjectEffect", "bb_feather_object_effect.png", [
            {
                ...this.range("radius", "Feather Radius", 1, 10, 2),
                sourceNotice: source => this.featherObjectNotice(source)
            },
            this.checkbox("combineAlpha", "Combine alpha", true)
        ], (source, width, height, values, mask) => this.featherObject(source, width, height, values, mask)),
        // After BoltBait's Bevel Object plugin (v5.0, ObjectTools), in the Object
        // submenu. Controls in the plugin's property order: Depth 1..50 (default
        // 5), Highlight color (white), Shadow color (black), Strength 0..1
        // (default 0.5), the checkbox "Use alternate lighting direction" and the
        // checkbox "Keep original image" (default on). The plugin's "No objects
        // detected" note sits under Depth; see bevelObjectNotice(). See
        // bevelObject() for the render path.
        bevelObjectEffect: this.configurableSpatial("bevelObjectEffect", "bb_bevel_object_effect.png", [
            {
                ...this.range("depth", "Depth", 1, 50, 5),
                sourceNotice: source => this.bevelObjectNotice(source)
            },
            this.color("highlightColor", "Highlight color", "#ffffff"),
            this.color("shadowColor", "Shadow color", "#000000"),
            this.range("strength", "Strength", 0, 1, .5, .01),
            this.checkbox("alternate", "Use alternate lighting direction", false),
            this.checkbox("keep", "Keep original image", true)
        ], (source, width, height, values, mask) => this.bevelObject(source, width, height, values, mask)),
        // After BoltBait's Bevel Selection plugin (v5.0, SelectionTools), in the
        // Selection submenu. Controls in the plugin's property order: Depth
        // 1..50 (default 5), Highlight color (white), Shadow color (black),
        // Strength 0..1 (default 0.5), "Use alternate lighting direction" (off),
        // "Keep original image" (on) and "Keep original alpha" (on; read-only
        // while Keep original image is off, the plugin's
        // ReadOnlyBoundToBooleanRule). With the whole canvas selected the plugin
        // adds a warning note; fullSelectionNotice is shown by the dialog then.
        // The effect changes pixels only. See bevelSelection() for the render
        // path.
        bevelSelectionEffect: {
            ...this.configurableSpatial("bevelSelectionEffect", "bb_bevel_selection_effect.png", [
                this.range("depth", "Depth", 1, 50, 5),
                this.color("highlightColor", "Highlight color", "#ffffff"),
                this.color("shadowColor", "Shadow color", "#000000"),
                this.range("strength", "Strength", 0, 1, .5, .01),
                this.checkbox("alternate", "Use alternate lighting direction", false),
                this.checkbox("keep", "Keep original image", true),
                this.readOnlyUnless(this.checkbox("keepAlpha", "Keep original alpha", true), "keep", true)
            ], (source, width, height, values, mask) => this.bevelSelection(source, width, height, values, mask)),
            fullSelectionNotice: "bevelSelectionEffect.fullSelectionNotice"
        },
        // After BoltBait's Inner Shadow plugin (v5.0, SelectionTools), in the
        // Selection submenu, distinct from Object > Inner Shadow. Controls in
        // the plugin's property order: Light Angle -180..180 (default -45),
        // Shadow Length 1..100 (10), Blur Radius 0..50 (2), Shadow Strength
        // 0..1 (0.8), the shadow color (black, no label in the plugin) and the
        // checkbox "Keep original image" (on). With the whole canvas selected the
        // plugin adds a warning note under Light Angle; fullSelectionNotice is
        // shown by the dialog then. The effect changes pixels only. See
        // innerShadowSelection() for the render path.
        innerShadowSelectionEffect: {
            ...this.configurableSpatial("innerShadowSelectionEffect", "bb_inner_shadow_selection_effect.png", [
                this.range("angle", "Light Angle", -180, 180, -45),
                this.range("length", "Shadow Length", 1, 100, 10),
                this.range("blur", "Blur Radius", 0, 50, 2),
                this.range("strength", "Shadow Strength", 0, 1, .8, .01),
                this.color("color", "", "#000000"),
                this.checkbox("keep", "Keep original image", true)
            ], (source, width, height, values, mask) => this.innerShadowSelection(source, width, height, values, mask)),
            fullSelectionNotice: "innerShadowSelectionEffect.fullSelectionNotice"
        },
        // After BoltBait's Inner Shadow plugin (v5.0, ObjectTools), in the Object
        // submenu. Controls in the plugin's property order: Light Angle -180..180
        // (default -45), Shadow Length 1..100 (10), Blur Radius 0..50 (2), Shadow
        // Strength 0..1 (0.8), the shadow color (black, no label in the plugin) and
        // the checkbox "Keep original image" (on). The plugin's "No objects
        // detected" note sits under Light Angle; see innerShadowObjectNotice().
        // See innerShadowObject() for the render path.
        innerShadowObjectEffect: this.configurableSpatial("innerShadowObjectEffect", "bb_inner_shadow_object_effect.png", [
            {
                ...this.range("angle", "Light Angle", -180, 180, -45),
                sourceNotice: source => this.innerShadowObjectNotice(source)
            },
            this.range("length", "Shadow Length", 1, 100, 10),
            this.range("blur", "Blur Radius", 0, 50, 2),
            this.range("strength", "Shadow Strength", 0, 1, .8, .01),
            this.color("color", "", "#000000"),
            this.checkbox("keep", "Keep original image", true)
        ], (source, width, height, values) => this.innerShadowObject(source, width, height, values)),
        // After BoltBait's Object Shadow Pro plugin (v1.0, ObjectTools), in the
        // Object submenu, distinct from Drop Shadow. Controls in the plugin's
        // property order: Light Direction -180..180 (default -45), Shadow Offset
        // 0.1..20 (2), "Modern", the "3D Shadow" checkbox, the 3D surface
        // angle (roll angle, direction, amount) and pan, "Background Distance /
        // Light Focus" 0.6..16 (1), the focus blur radius 1..100 (4), the shadow
        // intensity 0..1 (0.5), "Use primary color instead of black" and "Keep
        // shadow only". The plugin disables Light Direction, Offset and Modern
        // while 3D is on, the surface angle and pan while it is off, and
        // Background Distance and Focus when Modern is on and 3D is off. Its
        // "No objects detected" note sits under Light Direction; see
        // objectShadowNotice(). See objectShadow() for the render path.
        objectShadowEffect: this.configurableSpatial("objectShadowEffect", "bb_object_shadow_effect.png", [
            this.readOnlyWhen({
                ...this.range("angle", "2D Shadow - Light Direction / Offset", -180, 180, -45),
                sourceNotice: source => this.objectShadowNotice(source)
            }, "make3D", true),
            this.readOnlyWhen(this.range("offset", "Offset", 0.1, 20, 2, 0.1), "make3D", true),
            this.readOnlyWhen(this.checkbox("modern", "Modern", false), "make3D", true),
            this.checkbox("make3D", "3D Shadow - Surface Angle / Offset", false),
            this.readOnlyUnless(this.range("rollAngle", "Surface angle", -180, 180, 0, 0.01), "make3D", true),
            this.readOnlyUnless(this.range("rollDirection", "Roll direction", -180, 180, -90, 0.01), "make3D", true),
            this.readOnlyUnless(this.range("rollAmount", "Roll amount", 0, 90, 65, 0.01), "make3D", true),
            this.readOnlyUnless(this.range("panX", "Pan X", -1, 1, 0, 0.01), "make3D", true),
            this.readOnlyUnless(this.range("panY", "Pan Y", -1, 1, 0, 0.01), "make3D", true),
            this.readOnlyUnlessAny(this.range("zoom", "Background Distance / Light Focus", 0.6, 16, 1, 0.01), [
                {key: "modern", value: false}, {key: "make3D", value: true}
            ]),
            this.readOnlyUnlessAny(this.range("focus", "Focus", 1, 100, 4), [
                {key: "modern", value: false}, {key: "make3D", value: true}
            ]),
            this.range("intensity", "Shadow Intensity", 0, 1, .5, .01),
            this.checkbox("primaryColor", "Use primary color instead of black", false),
            this.checkbox("shadowOnly", "Keep shadow only", false)
        ], (source, width, height, values, mask) => this.objectShadow(source, width, height, values, mask)),
        // After BoltBait's Paste Alpha plugin (v4.6), in the Object submenu.
        // Controls in the plugin's property order: the merge rule (replace
        // the current alpha / minimum of it and / multiply it with, the
        // plugin's unlabelled list, default replace), the source list
        // (shades of gray on the clipboard, default / alpha channel on the
        // clipboard), Placement (a vector, -2..2 each way, default (-1, -1);
        // an X and a Y slider here), Zoom 0.01..10 = 1, "Nearest neighbor
        // sampling" and "Invert calculation", both off. The clipboard image
        // is fetched by acquireSource before the dialog opens; the plugin
        // then finds no image and, here, requireSource makes OK commit
        // nothing. See pasteAlpha() for the render path.
        pasteAlphaEffect: {
            ...this.configurableSpatial("pasteAlphaEffect", "bb_paste_alpha_effect.png", [
                this.select("merge", "", "replace", [
                    ["replace", "Replace current alpha with"],
                    ["minimum", "Minimum of current alpha &"],
                    ["multiply", "Multiply current alpha with"]
                ]),
                this.select("source", "", "gray", [
                    ["gray", "Shades of gray on clipboard"],
                    ["alpha", "Alpha channel on clipboard"]
                ]),
                this.range("placementX", "Placement X", -2, 2, -1, .001),
                this.range("placementY", "Placement Y", -2, 2, -1, .001),
                this.range("zoom", "Zoom", .01, 10, 1, .001),
                this.checkbox("nearest", "Nearest neighbor sampling", false),
                this.checkbox("invert", "Invert calculation", false)
            ], (source, width, height, values, mask, acquired) =>
                this.pasteAlpha(source, width, height, values, acquired, mask)),
            acquireSource: () => DocumentIO.readClipboardImageData(),
            noSourceNotice: "pasteAlphaEffect.noImage",
            requireSource: true
        },
        // After BoltBait's Alpha to Gray plugin: the alpha channel becomes an opaque
        // gray. The plugin's single "Invert" checkbox is off by default, and in
        // that state the gray is inverted (255 - alpha); checking it gives alpha.
        alphaToGrayEffect: this.configurableSpatial("alphaToGrayEffect", "alpha_to_gray_effect.png", [
            this.checkbox("invert", "Invert", false)
        ], (source, width, height, values) => this.alphaToGray(source, width, height, values.invert)),
        // After BoltBait's Switch Gray to Alpha plugin: the pixel's gray value
        // (Paint.NET intensity) becomes alpha and the color becomes solid black
        // (deleting white) or solid white (deleting black).
        grayToAlphaEffect: this.configurableSpatial("grayToAlphaEffect", "gray_to_alpha_effect.png", [
            this.select("delete", "Switch gray to alpha by deleting", "white", [
                ["white", "White"], ["black", "Black"]
            ])
        ], (source, width, height, values) => this.grayToAlpha(source, width, height, values.delete === "black")),

        glowEffect: this.configurableSpatial("glowEffect", "glow_effect.png", [
            this.range("radius", "Radius", 1, 20, 6), this.range("brightness", "Brightness", -100, 100, 10),
            this.range("contrast", "Contrast", -100, 100, 10)
        ], (source, width, height, values) => this.glow(source, width, height, values)),
        // After BoltBait's Landscape plugin ("Sharpen Landscape" v4.6). Controls
        // and defaults are the plugin's property collection: Position of Horizon
        // (the plugin's vector control; only its vertical value is read, -1 = top
        // of the selection, 1 = bottom, default -0.5), Sky 0..100 = 50, Grass
        // 0..100 = 50, Sharpen 0..200 = 100 (0 turns sharpening off),
        // Saturation 0..100 = 50 and Final Multiply Adjustment 0..100 = 50.
        landscapeEffect: this.configurableSpatial("landscapeEffect", "bb_landscape_effect.png", [
            this.range("horizon", "Position of Horizon", -1, 1, -.5, .01),
            this.range("sky", "Sky", 0, 100, 50),
            this.range("grass", "Grass", 0, 100, 50),
            this.range("sharpen", "Sharpen", 0, 200, 100),
            this.range("saturation", "Saturation", 0, 100, 50),
            this.range("finalMultiply", "Final Multiply Adjustment", 0, 100, 50)
        ], (source, width, height, values, mask) => this.landscape(source, width, height, values, mask)),
        // After BoltBait's Photo Adjustments plugin ("Combined Adjustments" in
        // Effects > Photo, v4.6). Controls, ranges and defaults are the plugin's
        // property collection, in order: Shadow Recovery 0..200 = 100, Brightness
        // -100..100, Contrast -100..100, Temperature -20..20, Tint -20..20,
        // Saturation -100..100, Final Multiply Adjustment 0..100 (all 0) and
        // Preview original image. The plugin disables the seven sliders while
        // Preview original image is ticked. It has its own id so it does not
        // share an action with the Adjustments > Combined Adjustments entry.
        photoAdjustmentsEffect: this.configurableSpatial("photoAdjustmentsEffect", "bb_photo_adjustments_effect.png", [
            this.readOnlyUnless(this.range("shadowRecovery", "Shadow Recovery", 0, 200, 100),
                "previewOriginal", false),
            this.readOnlyUnless(this.range("brightness", "Brightness", -100, 100, 0, 1, {track: "lightness"}),
                "previewOriginal", false),
            this.readOnlyUnless(this.range("contrast", "Contrast", -100, 100, 0, 1, {track: "contrast"}),
                "previewOriginal", false),
            this.readOnlyUnless(this.range("temperature", "Temperature", -20, 20, 0, 1, {track: "temperature"}),
                "previewOriginal", false),
            this.readOnlyUnless(this.range("tint", "Tint", -20, 20, 0, 1, {track: "tint"}),
                "previewOriginal", false),
            this.readOnlyUnless(this.range("saturation", "Saturation", -100, 100, 0, 1,
                {track: "saturation-adjustment"}), "previewOriginal", false),
            this.readOnlyUnless(this.range("finalMultiply", "Final Multiply Adjustment", 0, 100, 0),
                "previewOriginal", false),
            this.checkbox("previewOriginal", "Preview original image", false)
        ], (source, width, height, values, mask) => this.photoAdjustments(source, width, height, values, mask)),
        redEyeRemoveEffect: this.configurable("redEyeRemoveEffect","red_eye_remove_effect.png", [
            this.range("tolerance", "Tolerance", 0, 100, 70), this.range("saturation", "Saturation", 0, 100, 90)
        ], (r, g, b, a, values) => {
            const limit = Math.max(g, b) * (1 + (100 - values.tolerance) / 100);
            return r > limit ? [(g + b) / 2, g, b, a] : [r, g, b, a];
        }),
        // After BoltBait's Remove Dust plugin (v4.5). The plugin has a single
        // "Dust Color" choice, White (the default) or Black, and no threshold:
        // each pixel is blended with the source pixel to its left using
        // Paint.NET's Darken (White) or Lighten (Black) layer blend, so a
        // one pixel wide speck of the dust color disappears.
        removeDustEffect: this.configurableSpatial("removeDustEffect", "bb_remove_dust_effect.png", [
            this.select("dustColor", "Dust Color", "white", [["white", "White"], ["black", "Black"]])
        ], (source, width, height, values, mask) => this.removeDust(source, width, height, values, mask)),
        sharpenEffect: this.configurableSpatial("sharpenEffect", "sharpen_effect.png", [
            this.range("amount", "Amount", 0, 10, 2, .1), this.range("threshold", "Threshold", 0, 1, 0, .01)
        ], (source, width, height, values) => this.sharpen(source, width, height, values.amount, values.threshold)),
        softenPortraitEffect: this.configurableSpatial("softenPortraitEffect", "soften_portrait_effect_icon.png", [
            this.range("softness", "Softness", 0, 10, 5), this.range("lighting", "Lighting", -20, 20, 0),
            this.range("warmth", "Warmth", 0, 20, 10)
        ], (source, width, height, values) => this.softenPortrait(source, width, height, values)),
        straightenEffect: this.configurableSpatial("straightenEffect", "straighten_effect.png", [
            this.range("angle", "Angle", -45, 45, 0, .1)
        ], (source, width, height, values) => this.rotate(source, width, height, values.angle)),
        vignetteEffect: this.configurableSpatial("vignetteEffect", "vignette_effect_icon.png", [
            this.range("strength", "Strength", 0, 1, 1, .01), this.range("radius", "Radius", .1, 4, .5, .01)
        ], (source, width, height, values) => this.vignette(source, width, height, values)),
        // After BoltBait's Vignette+ plugin (v4.6): the plugin's Center vector
        // (-1..1 each way, default 0), color (default black) and Radius
        // (0.01..1.5, default 0.5). The plugin's color wheel carries an alpha
        // channel that the render uses; the native color input has none, so it
        // is a separate Alpha slider (0..255, default 255 like the plugin's
        // opaque black).
        vignettePlusEffect: this.configurableSpatial("vignettePlusEffect", "bb_vignette_plus_effect.png", [
            this.range("centerX", "Center X", -1, 1, 0, .01), this.range("centerY", "Center Y", -1, 1, 0, .01),
            this.color("color", "Color", "#000000"),
            this.range("alpha", "Alpha", 0, 255, 255),
            this.range("radius", "Radius", .01, 1.5, .5, .01)
        ], (source, width, height, values, mask) => this.vignettePlus(source, width, height, values, mask)),

        cloudsEffect: this.configurableSpatial("cloudsEffect", "clouds_effect.png", [
            this.range("scale", "Scale", 2, 1000, 250), this.range("roughness", "Roughness", 0, 1, .5, .01),
            this.range("seed", "Seed", 0, 255, 0)
        ], (source, width, height, values) => this.clouds(source, width, height, values)),
        // After BoltBait's Grid / Checkerboard plugin (v4.5). The plugin leaves the
        // two choice lists and the two color pickers unlabelled and gives the
        // choices their names; the controls, defaults and ranges are the
        // plugin's. Line width only applies to the grid, and the custom secondary
        // color only applies when "Use a custom secondary color" is chosen.
        // Both colors default to the palette colors at dialog open.
        gridCheckerboardEffect: this.configurableSpatial("gridCheckerboardEffect", "grid_checkerboard_effect.png", [
            this.select("mode", "", "grid", [["grid", "Draw a Grid"], ["checkerboard", "Draw a Checker board"]]),
            this.range("size", "Size", 1, 1000, 10),
            this.readOnlyUnless(this.range("lineWidth", "Line width", 1, 100, 1), "mode", "grid"),
            this.color("primaryColor", "", "#000000", () => this.paletteColor(true)),
            this.select("secondaryMode", "", "source", [
                ["source", "Use source canvas for secondary color"],
                ["custom", "Use a custom secondary color:"]
            ]),
            this.readOnlyUnless(
                this.color("secondaryColor", "", "#ffffff", () => this.paletteColor(false)), "secondaryMode", "custom")
        ], (source, width, height, values) => this.gridCheckerboard(source, width, height, values)),
        juliaFractalEffect: this.fractalDefinition("juliaFractalEffect", "julia_fractal_effect_icon.png", true),
        mandelbrotFractalEffect: this.fractalDefinition("mandelbrotFractalEffect", "mandelbrot_fractal_effect_icon.png", false),
        // After BoltBait's Polygon / Stars plugin (v4.5). Controls, ranges and
        // defaults are the plugin's property collection (Vertices 3..100 = 5,
        // Star depth 0..1 = 0, Size/Orientation 0.01..1 = 0.9, angle -180..180
        // = 90, Line width 1..100 = 2, the palette primary color, Anti-Aliased
        // = on). The plugin's angle chooser has no label and no native
        // equivalent, so it is an "Angle" slider.
        polygonStarsEffect: this.configurableSpatial("polygonStarsEffect", "bb_polygon_stars_effect.png", [
            this.range("vertices", "Vertices", 3, 100, 5),
            this.range("starDepth", "Star depth", 0, 1, 0, .01),
            this.range("size", "Size/Orientation", .01, 1, .9, .01),
            this.range("angle", "Angle", -180, 180, 90),
            this.range("lineWidth", "Line width", 1, 100, 2),
            this.color("color", "", "#000000", () => this.paletteColor(true)),
            this.checkbox("antiAlias", "Anti-Aliased", true)
        ], (source, width, height, values, mask) => this.polygonStars(source, width, height, values, mask)),
        // After BoltBait's Dimensions plugin (v1.3). The plugin's two vector
        // properties (Start / End Position, -1..1 each way, defaults
        // (-0.9, 0) and (0.9, 0)) are an X and a Y slider each here; then Line
        // Width 1..100 = 3, the palette primary color, a Label of up to 255
        // characters, Rotate Label = on and Ticks = on. The plugin draws the
        // typed label as is; it does not measure the distance itself.
        dimensionsEffect: this.configurableSpatial("dimensionsEffect", "bb_dimensions_effect.png", [
            this.range("startX", "Start Position X", -1, 1, -.9, .01),
            this.range("startY", "Start Position Y", -1, 1, 0, .01),
            this.range("endX", "End Position X", -1, 1, .9, .01),
            this.range("endY", "End Position Y", -1, 1, 0, .01),
            this.range("lineWidth", "Line Width", 1, 100, 3),
            this.color("color", "", "#000000", () => this.paletteColor(true)),
            this.text("label", "Label", "", 255),
            this.checkbox("rotateLabel", "Rotate Label", true),
            this.checkbox("ticks", "Ticks", true)
        ], (source, width, height, values, mask) => this.dimensions(source, width, height, values, mask)),
        // After BoltBait's Flames plugin (Burninate, v4.6): Scale 2..1000 = 100,
        // Roughness 0..1 = 0.5 (the plugin leaves its label empty and shows it
        // under "Scale / Roughness"), a "Randomize" button for the 0..255 seed
        // (default 0) and Black and White = off. The plugin renders Clouds into
        // the destination, then Overlay-blends the desaturated source over it
        // and, unless Black and White is on, maps the result to fire colors.
        flamesEffect: this.configurableSpatial("flamesEffect", "bb_flames_effect.png", [
            this.range("scale", "Scale / Roughness", 2, 1000, 100),
            this.range("roughness", "", 0, 1, .5, .01),
            this.randomize("seed", "Randomize", 0, 255, 0),
            this.checkbox("blackAndWhite", "Black and White", false)
        ], (source, width, height, values) => this.flames(source, width, height, values)),
        // After BoltBait's HSV Gradients plugin (Gradient Effect v4.5): "From
        // Color / Alpha" and "To Color / Alpha" (the palette primary and
        // secondary colors), an "Alpha Only" checkbox, a style list (eight
        // spatial modes) and an interpolation type list (RGB, HSV short, HSV
        // long). The plugin leaves the lists unlabelled. Its color wheels carry
        // alpha; the native color input has none, so each color has a separate
        // 0..255 alpha slider (default 255, the opaque palette colors). The
        // plugin makes the type read-only while Alpha Only is on.
        hsvGradientsEffect: this.configurableSpatial("hsvGradientsEffect", "bb_hsv_gradients_effect.png", [
            this.color("fromColor", "From Color / Alpha", "#000000", () => this.paletteColor(true)),
            this.range("fromAlpha", "From Alpha", 0, 255, 255),
            this.color("toColor", "To Color / Alpha", "#ffffff", () => this.paletteColor(false)),
            this.range("toAlpha", "To Alpha", 0, 255, 255),
            this.checkbox("alphaOnly", "Alpha Only", false),
            this.select("style", "", "vertical", [
                ["vertical", "Vertical Style"],
                ["horizontal", "Horizontal Style"],
                ["diagonal", "Diagonal Style"],
                ["diagonalOther", "Diagnal (other) Style"],
                ["radialCorner", "Radial Corner Style"],
                ["radialSide", "Radial Side Style"],
                ["square", "Square Style"],
                ["conical", "Conical Style"]
            ]),
            this.readOnlyUnless(this.select("type", "", "rgb", [
                ["rgb", "RGB type"],
                ["hsvShort", "HSV (short) type"],
                ["hsvLong", "HSV (long) type"]
            ]), "alphaOnly", false)
        ], (source, width, height, values, mask) => this.hsvGradients(source, width, height, values, mask)),
        // After BoltBait's Dream plugin (v4.6): one integer control, "Focus",
        // 0..100. The plugin's default is 10 on images narrower than 1000
        // pixels and 50 on wider ones; defaultFrom picks it from the active
        // layer when the dialog opens, defaultValue (10) is the fallback.
        dreamEffect: this.configurableSpatial("dreamEffect", "bb_dream_effect.png", [
            this.range("focus", "Focus", 0, 100, 10, 1, {defaultFrom: () => this.dreamDefaultFocus()})
        ], (source, width, height, values, mask) => this.dream(source, width, height, values, mask)),
        // After BoltBait's Calendar plugin (Calendar Creator v4.6): Line Width
        // 1..100 = 2, Font Size 8..72 = 12, a month list (default the current
        // month; the plugin labels the entries "January (1)" ...), a year
        // 120 years either side of today (default the current year), and
        // seven checkboxes: Show surrounding days = on, Short day of week
        // labels = off, Show horizontal dividers = on, Show vertical dividers
        // = on, Week starts with Monday = off, Show weekends in Red = off,
        // Days align left = off. The plugin leaves the month, year and
        // checkbox captions blank and labels the checkboxes themselves. Month
        // and weekday names are fixed English (en-US) so the render does not
        // depend on the machine's locale.
        calendarEffect: this.configurableSpatial("calendarEffect", "bb_calendar_effect.png", [
            this.range("lineWidth", "Line Width", 1, 100, 2),
            this.range("fontSize", "Font Size", 8, 72, 12),
            {
                ...this.select("month", "", "1", this.calendarMonthNames().map((name, index) => [
                    String(index), name + " (" + (index + 1) + ")"
                ])),
                defaultFrom: () => String(new Date().getMonth())
            },
            this.range("year", "", new Date().getFullYear() - 120, new Date().getFullYear() + 120,
                new Date().getFullYear(), 1, {defaultFrom: () => new Date().getFullYear()}),
            this.checkbox("showSurroundingDays", "Show surrounding days", true),
            this.checkbox("shortDayLabels", "Short day of week labels", false),
            this.checkbox("horizontalDividers", "Show horizontal dividers", true),
            this.checkbox("verticalDividers", "Show vertical dividers", true),
            this.checkbox("mondayStart", "Week starts with Monday", false),
            this.checkbox("weekendsRed", "Show weekends in Red", false),
            this.checkbox("alignLeft", "Days align left", false)
        ], (source, width, height, values, mask) => this.calendar(source, width, height, values, mask)),
        // After BoltBait's Chart or Graph plugin (BBChart): the 19 chart types
        // of its list (ChartModel.TYPES), 3D, Key and the Explode list. The
        // plugin keeps its settings as WinForms chart serializer
        // XML; here they are plain values: title (hidden when empty), type
        // (Line is the plugin's initial choice), 3D, point colors and the
        // exploded points (pie like types), key (legend, off), X and Y
        // axis titles (empty), the column labels and the series (name, color,
        // points; the plugin's initial "Red Series" and "Blue Series" over
        // Sunday, Monday, Tuesday). The dialog is ChartEffectDialog, reached
        // through the definition's configure hook; the chart is rendered
        // into the selection bounds and replaces the pixels there.
        chartEffect: {
            ...this.configurableSpatial("chartEffect", "bb_chart_effect.png", [
                // defaultFrom: ChartModel is a separate file that may load
                // after this one, so the defaults are read when a dialog opens.
                {type: "chart", key: "title", defaultValue: "", defaultFrom: () => ChartModel.defaults().title},
                {type: "chart", key: "type", defaultValue: "line", defaultFrom: () => ChartModel.defaults().type},
                {type: "chart", key: "threeD", defaultValue: false, defaultFrom: () => ChartModel.defaults().threeD},
                {type: "chart", key: "key", defaultValue: false, defaultFrom: () => ChartModel.defaults().key},
                {type: "chart", key: "pointColors", defaultValue: [], defaultFrom: () => ChartModel.defaults().pointColors},
                {type: "chart", key: "explode", defaultValue: [], defaultFrom: () => ChartModel.defaults().explode},
                {type: "chart", key: "xTitle", defaultValue: "", defaultFrom: () => ChartModel.defaults().xTitle},
                {type: "chart", key: "yTitle", defaultValue: "", defaultFrom: () => ChartModel.defaults().yTitle},
                {type: "chart", key: "columns", defaultValue: [], defaultFrom: () => ChartModel.defaults().columns},
                {type: "chart", key: "series", defaultValue: [], defaultFrom: () => ChartModel.defaults().series}
            ], (source, width, height, values, mask) => this.chart(source, width, height, values, mask)),
            configure: options => ChartEffectDialog.open(options)
        },
        // After BoltBait's Fill From Clipboard plugin (v4.7), in the Fill
        // submenu. Controls in the plugin's order: Placement (a vector,
        // -2..2 each way, default (-1, -1); an X and a Y slider here, three
        // decimals like the plugin), Zoom 0.01..10 = 1, "Nearest neighbor
        // sampling" = off and an unlabelled tiling list (one copy, tiling,
        // vertical mirror, horizontal mirror, both). The clipboard image is
        // fetched by acquireSource (DocumentIO) before the dialog opens and
        // handed to the renderer as `acquired`; null means no image.
        fillFromClipboardEffect: {
            ...this.configurableSpatial("fillFromClipboardEffect", "bb_fill_clipboard_effect.png", [
                this.range("placementX", "Placement X", -2, 2, -1, .001),
                this.range("placementY", "Placement Y", -2, 2, -1, .001),
                this.range("zoom", "Zoom", .01, 10, 1, .001),
                this.checkbox("nearest", "Nearest neighbor sampling", false),
                this.select("tiling", "", "single", [
                    ["single", "No Tiling - One copy only"],
                    ["tile", "Tiling - No Mirroring"],
                    ["mirrorVertical", "Tiling with Vertical Mirror"],
                    ["mirrorHorizontal", "Tiling with Horizontal Mirror"],
                    ["mirrorBoth", "Tiling and Mirror Both Directions"]
                ])
            ], (source, width, height, values, mask, acquired) =>
                this.fillFromClipboard(source, width, height, values, mask, acquired)),
            acquireSource: () => DocumentIO.readClipboardImageData(),
            noSourceNotice: "fillFromClipboardEffect.noImage"
        },
        // After BoltBait's Fill From File plugin (v4.7), in the Fill submenu.
        // Controls in the plugin's order: the image file (jpg, png, gif or
        // bmp), then the same Placement, Zoom, Nearest neighbor sampling and
        // tiling list as Fill From Clipboard, rendered by the same engine. The
        // decoded file lives in a holder (acquired) that outlives the dialog,
        // like the plugin keeping its file path; without a usable file the
        // image is left unchanged.
        fillFromFileEffect: {
            ...this.configurableSpatial("fillFromFileEffect", "bb_fill_file_effect.png", [
                this.fileChooser("file", "Image File", ".jpg,.jpeg,.png,.gif,.bmp",
                    async file => {
                        const image = await DocumentIO.readImageData(file);
                        if (image !== null) {
                            this.fillFromFileSource.image = image;
                            this.fillFromFileSource.name = file.name;
                        }
                        return image !== null;
                    },
                    {empty: "fillFromFileEffect.noFile", invalid: "fillFromFileEffect.invalidFile"}),
                this.range("placementX", "Placement X", -2, 2, -1, .001),
                this.range("placementY", "Placement Y", -2, 2, -1, .001),
                this.range("zoom", "Zoom", .01, 10, 1, .001),
                this.checkbox("nearest", "Nearest neighbor sampling", false),
                this.select("tiling", "", "single", [
                    ["single", "No Tiling - One copy only"],
                    ["tile", "Tiling - No Mirroring"],
                    ["mirrorVertical", "Tiling with Vertical Mirror"],
                    ["mirrorHorizontal", "Tiling with Horizontal Mirror"],
                    ["mirrorBoth", "Tiling and Mirror Both Directions"]
                ])
            ], (source, width, height, values, mask, acquired) =>
                this.fillFromClipboard(source, width, height, values, mask,
                    acquired ? acquired.image : null)),
            acquireSource: () => this.fillFromFileSource
        },
        // After BoltBait's Outlined / Gradient text plugin (v4.6), in the
        // Text Formations submenu. Controls in the plugin's order: the text
        // (multi-line, default "Enter text here", up to 32767 characters), the font
        // (default Arial), Bold (on) and Italics (off), the font size 2..400
        // (default 72), Outline 0..100 (default 8), the outline color
        // (default the primary color), the fill type (Solid Fill, Vertical,
        // Horizontal, Diagonal and Reverse Diagonal Gradient Fill), the
        // primary fill color and the secondary fill color (both default to
        // the secondary palette color; the secondary one is read-only for a
        // Solid Fill). The plugin leaves every caption blank except Outline
        // and Secondary Fill Color; Bold and Italics label their checkboxes.
        outlinedGradientTextEffect: this.configurableSpatial(
            "outlinedGradientTextEffect", "bb_outlined_gradient_text_effect.png", [
                this.text("text", "", "Enter text here", 32767, true),
                this.fontChoiceControl("font", "", "Arial"),
                this.checkbox("bold", "Bold", true),
                this.checkbox("italic", "Italics", false),
                this.range("fontSize", "", 2, 400, 72),
                this.range("outline", "Outline", 0, 100, 8),
                this.color("outlineColor", "", "#000000", () => this.paletteColor(true)),
                this.select("fill", "", "solid", [
                    ["solid", "Solid Fill"],
                    ["vertical", "Vertical Gradient Fill"],
                    ["horizontal", "Horizontal Gradient Fill"],
                    ["diagonal", "Diagonal Gradient Fill"],
                    ["reverseDiagonal", "Reverse Diagonal Gradient Fill"]
                ]),
                this.color("fillColor", "", "#ffffff", () => this.paletteColor(false)),
                this.readOnlyWhen(
                    this.color("secondaryFillColor", "Secondary Fill Color", "#ffffff",
                        () => this.paletteColor(false)),
                    "fill", "solid")
            ], (source, width, height, values, mask) => this.outlinedGradientText(source, width, height, values, mask)),
        // After BoltBait and Welshblue's Creative Text Pro plugin (v1.1), in the
        // Text Formations submenu, stage 1 (text mask, object output and the
        // normal surface lighting) and stage 2 (the Texture list and its
        // controls, see below). Controls in the plugin's property order:
        // "Apply to object instead of this text:" (off), the text (multi-line,
        // default "Enter text here", up to 32767 characters), the font (default
        // Arial), the font size 10..500 (default 108), the lighting size
        // 0..50 (default 4, captioned "Lighting - Size / Direction"), the light
        // angle -180..180 (default -45, three decimals) and "Soft" (off). The
        // plugin makes the text, font and size read-only while the object
        // checkbox is on. Stage 2 adds, in the plugin's order: the "Texture"
        // list (54 entries, None default), its Amount 0..100 (75, read-only
        // for None), "Rotate texture 90°" and Zoom 0.1..1.25 (1, both
        // read-only for entries without a texture image), "Add color" (only
        // for the plain and relief entries, Diamond Plate, Cement and Zebra),
        // the hue slider -180..180 (0, "Color - Hue / Saturation Adjustment")
        // and the saturation slider 0..200 (100). The enable rules are the
        // plugin's property collection rules (CreativeTextPreset). The
        // clipboard image for the "Apply Clipboard Image" entry is read when
        // the dialog opens. See creativeTextPro() for the render path.
        // The controls are built on first use (a getter) because the
        // CreativeTextPreset class loads after this file.
        creativeTextProEffect: {
            id: "creativeTextProEffect",
            icon: "bb_creative_text_pro_effect.png",
            get controls() {
                return BitmapEffectEngine.creativeTextProControls();
            },
            apply: (source, width, height, values, mask, acquired) =>
                BitmapEffectEngine.creativeTextPro(source, width, height, values, mask, acquired),
            acquireSource: () => DocumentIO.readClipboardImageData()
        },
        // After BoltBait's Meme Maker plugin (v4.5), in the Photo submenu.
        // Controls in the plugin's order: the top caption (multi-line, up to
        // 32767 characters) and its size 10..100 (default 36), the bottom
        // caption and its size, then ALL CAPS (on), Centered (on), Use
        // Primary/Secondary Colors (off), Swap Colors (off) and Shadow (off).
        // The plugin captions only the two texts; the size sliders and the
        // checkbox captions stay blank except the checkbox labels.
        memeMakerEffect: this.configurableSpatial("memeMakerEffect", "bb_meme_maker_effect.png", [
            this.text("topText", "Top Text", "", 32767, true),
            this.range("topSize", "", 10, 100, 36),
            this.text("bottomText", "Bottom Text", "", 32767, true),
            this.range("bottomSize", "", 10, 100, 36),
            this.checkbox("allCaps", "ALL CAPS", true),
            this.checkbox("centered", "Centered", true),
            this.checkbox("usePaletteColors", "Use Primary/Secondary Colors", false),
            this.checkbox("swapColors", "Swap Colors", false),
            this.checkbox("shadow", "Shadow", false)
        ], (source, width, height, values, mask) => this.memeMaker(source, width, height, values, mask)),
        // After BoltBait's Seam Carving - Horizontal plugin (v4.5), in the
        // Photo submenu: one integer "Amount to cut" (0..200, default 1). The
        // plugin warns that it is not designed to work with selections;
        // selectionNotice is shown by the dialog when a selection is active.
        seamCarvingHorizontalEffect: {
            ...this.configurableSpatial(
                "seamCarvingHorizontalEffect", "bb_seam_carving_horizontal_effect.png", [
                    this.range("amount", "Amount to cut", 0, 200, 1)
                ], (source, width, height, values) => this.seamCarve(
                    source, width, height, values.amount, false)),
            selectionNotice: "seamCarvingHorizontalEffect.selectionNotice"
        },
        // After BoltBait's Seam Carving - Vertical plugin (v4.5,
        // SeamCarvingEffectPlugin.cs): the same single "Amount to cut" control
        // (0..200, default 1) and selection note. Its seam runs top to bottom
        // and removes one pixel per row, so the content moves left and the
        // last column becomes transparent: seamCarve() with vertical = true.
        seamCarvingVerticalEffect: {
            ...this.configurableSpatial(
                "seamCarvingVerticalEffect", "bb_seam_carving_vertical_effect.png", [
                    this.range("amount", "Amount to cut", 0, 200, 1)
                ], (source, width, height, values) => this.seamCarve(
                    source, width, height, values.amount, true)),
            selectionNotice: "seamCarvingVerticalEffect.selectionNotice"
        },
        // After BoltBait's Level Horizon/Plumb Bob plugin (v4.6), in the Photo
        // submenu. Controls in the plugin's property order: the starting and
        // ending endpoint (normalized -1..1 inside the selection bounds,
        // defaults (-0.9, -0.33) and (0.9, -0.33)), "Show guidelines" (on),
        // Zoom 0.06..16 (1), Tiling (off) and Preserve background (off). With
        // guidelines on the plugin only draws the guides; the endpoints are
        // read-only unless guidelines are on and the other three controls are
        // read-only while they are on. See levelHorizon() for the render path.
        levelHorizonEffect: this.configurableSpatial(
            "levelHorizonEffect", "bb_level_horizon_effect.png", [
                this.readOnlyUnless(this.vector("start", "Starting position (Left horizon or Top point)",
                    [-0.9, -0.33], ""), "guidelines", true),
                this.readOnlyUnless(this.vector("end", "Ending position (Right horizon or Bottom point)",
                    [0.9, -0.33], "Move + for rough placement. Use sliders for fine control."),
                "guidelines", true),
                this.checkbox("guidelines", "Show guidelines (turn off before clicking OK)", true),
                this.readOnlyUnless(this.range("zoom", "Zoom", 0.06, 16, 1, 0.01), "guidelines", false),
                this.readOnlyUnless(this.checkbox("tiling", "Tiling", false), "guidelines", false),
                this.readOnlyUnless(this.checkbox("preserveBackground", "Preserve background", false),
                    "guidelines", false)
            ], (source, width, height, values, mask) => this.levelHorizon(source, width, height, values, mask)),

        edgeDetectEffect: this.convolutionDefinition("edgeDetectEffect", "edge_detect_effect.png", [-1,-1,-1,-1,8,-1,-1,-1,-1], 0),
        embossEffect: this.convolutionDefinition("embossEffect", "emboss_effect.png", [-2,-1,0,-1,1,1,0,1,2], 128),
        reliefEffect: this.convolutionDefinition("reliefEffect", "relief_effect.png", [-1,-1,0,-1,0,1,0,1,1], 128),
        halftoneEffect: this.configurableSpatial("halftoneEffect", "halftone_effect_icon.png", [
            this.select("pattern", "Pattern", "dots", [["dots", "Dots"], ["diamond", "Diamond"], ["ellipse", "Ellipse"], ["square", "Square"], ["crosshatch", "Crosshatch"], ["lines", "Lines"]]),
            this.checkbox("monochrome", "Monochrome", false), this.range("cellSize", "Cell size", 2, 200, 8),
            this.range("angle", "Angle", -180, 180, 0), this.range("blackGeneration", "Black generation", 0, 100, 75),
            this.range("softness", "Softness", 0, 100, 0), this.range("quality", "Quality", 1, 5, 5)
        ], (source, width, height, values) => this.halftone(source, width, height, values)),
        // After BoltBait's Floyd-Steinberg Dithering (v4.6): a palette list, a
        // method list and Brightness / Contrast sliders (-100..100, default 0).
        // The plugin leaves the lists and the second slider unlabelled; the
        // second slider is labelled "Contrast" here like Color Balance's.
        floydSteinbergDitheringEffect: this.configurableSpatial(
            "floydSteinbergDitheringEffect", "bb_floyd_steinberg_effect.png", [
                this.select("palette", "", "blackWhite", [
                    ["blackWhite", "Black & White Palette"],
                    ["gray4", "4 shades of gray Palette"],
                    ["gray8", "8 shades of gray Palette"],
                    ["cmyk", "4 Colors CMYK Palette"],
                    ["windows16", "16 Color Original Windows Palette"],
                    ["custom16", "16 Color Custom Palette"],
                    ["pebble64", "Pebble Time 64 Color Palette"]
                ]),
                this.select("method", "", "floydSteinberg", [
                    ["floydSteinberg", "Floyd-Steinberg Dithering Method (1/16)"],
                    ["custom", "Custom Dithering Method (1/32)"]
                ]),
                this.range("brightness", "Brightness / Contrast", -100, 100, 0),
                this.range("contrast", "Contrast", -100, 100, 0)
            ], (source, width, height, values) => this.floydSteinbergDithering(source, width, height, values)),

        // After BoltBait's Flip plugin. These have no controls and are listed at
        // the root of the Effects menu (see EffectsMenu.ROOT_EFFECTS).
        flipHorizontalEffect: this.configurableSpatial(
            "flipHorizontalEffect", "flip_horizontal_effect.png", [],
            (source, width, height, _values, mask) => this.flip(source, width, height, mask, true)),
        flipVerticalEffect: this.configurableSpatial(
            "flipVerticalEffect", "flip_vertical_effect.png", [],
            (source, width, height, _values, mask) => this.flip(source, width, height, mask, false))
    });

    // Paint.NET's Brightness / Contrast for one pixel (shared by the
    // adjustment and by Color Balance). Returns unrounded channel values.
    static brightnessAndContrast(r, g, b, a, brightness, contrast) {
        const intensity = Math.round(r * 0.299 + g * 0.587 + b * 0.114);
        let multiply = 1;
        let divide = 1;
        if (contrast < 0) {
            multiply = contrast + 100;
            divide = 100;
        } else if (contrast > 0) {
            multiply = 100;
            divide = 100 - contrast;
        }
        if (divide === 0) {
            const value = intensity + brightness < 128 ? 0 : 255;
            return [value, value, value, a];
        }
        const adjustment = divide === 100
            ? (intensity - 127) * multiply / divide + 127 - intensity + brightness
            : (intensity - 127 + brightness) * multiply / divide + 127 - intensity;
        return [r + adjustment, g + adjustment, b + adjustment, a];
    }

    // Black and White+ for one pixel. Brightness / Contrast is rounded to
    // bytes first, as the plugin's output surface holds bytes. Pixels that are
    // already gray keep their value. The Paint.NET and Luminosity methods are
    // 32-bit float sums truncated to a byte (Math.fround mirrors C# float);
    // the others truncate a double result.
    static blackAndWhitePlus(r, g, b, a, values) {
        const adjusted = this.brightnessAndContrast(r, g, b, a, values.brightness, values.contrast);
        const red = Math.round(Math.max(0, Math.min(255, adjusted[0])));
        const green = Math.round(Math.max(0, Math.min(255, adjusted[1])));
        const blue = Math.round(Math.max(0, Math.min(255, adjusted[2])));
        const gray = this.grayByMethod(red, green, blue, values.method);
        return [gray, gray, gray, a];
    }

    // The six gray conversions shared by Black and White+ and Combined
    // Adjustments (the plugins' formulas are identical). A pixel that is
    // already gray keeps its value.
    static grayByMethod(red, green, blue, method) {
        if (red === green && green === blue) {
            return red;
        }
        const weighted = (wr, wg, wb) => Math.trunc(Math.fround(Math.fround(
            Math.fround(Math.fround(wr) * red) + Math.fround(Math.fround(wg) * green))
            + Math.fround(Math.fround(wb) * blue)));
        switch (method) {
            case "luminosity":
                return weighted(0.2126, 0.7152, 0.0722);
            case "average":
                return Math.trunc((red + green + blue) / 3);
            case "lightness":
                return Math.trunc((Math.max(red, green, blue) + Math.min(red, green, blue)) / 2);
            case "maximum":
                return Math.max(red, green, blue);
            case "minimum":
                return Math.min(red, green, blue);
            default:
                return weighted(0.299, 0.587, 0.114);
        }
    }

    // Combined Adjustments plugin render for one pixel. The stages run in the
    // plugin's order and each one hands bytes to the next: Brightness /
    // Contrast, Hue / Saturation, then Sepia or one of the gray methods, then
    // Invert colors. "Preview original image" copies the pixel unchanged.
    static combinedAdjustments(r, g, b, a, values) {
        if (values.previewOriginal) {
            return [r, g, b, a];
        }
        let pixel = this.integerBrightnessAndContrast(r, g, b, values.brightness, values.contrast);
        // At the neutral settings (hue 0, saturation 100, lightness 0) the stage
        // is left as an identity: the integer HSV round trip would otherwise
        // shift colors by a level or two for no requested change.
        if (values.hue !== 0 || values.saturation !== 100 || values.lightness !== 0) {
            const hueSaturation = this.hueSaturationLightness(
                pixel[0], pixel[1], pixel[2], a, values.hue, values.saturation, values.lightness);
            pixel = [hueSaturation[0], hueSaturation[1], hueSaturation[2]];
        }

        if (values.mode === "sepia") {
            pixel = this.paintNetSepia(pixel[0], pixel[1], pixel[2]);
        } else if (values.mode !== "color") {
            const gray = this.grayByMethod(pixel[0], pixel[1], pixel[2], values.mode);
            pixel = [gray, gray, gray];
        }
        if (values.invert) {
            pixel = [255 - pixel[0], 255 - pixel[1], 255 - pixel[2]];
        }
        return [pixel[0], pixel[1], pixel[2], a];
    }

    // Paint.NET's BrightnessAndContrastAdjustment on bytes (3.36.7): the shift
    // is built from the byte intensity with C# integer divisions, which
    // truncate toward zero, and each channel is clamped to a byte. The
    // existing brightnessAndContrast helper rounds the intensity and divides
    // in floating point, so it is not used for this stage.
    static integerBrightnessAndContrast(r, g, b, brightness, contrast) {
        const intensity = (7471 * b + 38470 * g + 19595 * r) >> 16;
        let multiply = 1;
        let divide = 1;
        if (contrast < 0) {
            multiply = contrast + 100;
            divide = 100;
        } else if (contrast > 0) {
            multiply = 100;
            divide = 100 - contrast;
        }
        if (divide === 0) {
            const value = intensity + brightness < 128 ? 0 : 255;
            return [value, value, value];
        }
        const shift = divide === 100
            ? Math.trunc((intensity - 127) * multiply / divide) + 127 - intensity + brightness
            : Math.trunc((intensity - 127 + brightness) * multiply / divide) + 127 - intensity;
        const clampByte = value => Math.max(0, Math.min(255, value));
        return [clampByte(r + shift), clampByte(g + shift), clampByte(b + shift)];
    }

    // Paint.NET's SepiaEffect (3.36.7): Desaturate (byte intensity), then a
    // Level with gammas 1.2 / 1.0 / 0.8 for blue / green / red. Each level
    // value is 255 * (value / 255) ^ gamma truncated to a byte; the division
    // is a 32-bit float division in the original.
    static paintNetSepia(r, g, b) {
        const intensity = (7471 * b + 38470 * g + 19595 * r) >> 16;
        const level = gamma => Math.max(0, Math.min(255,
            Math.trunc(255 * Math.pow(Math.fround(intensity / 255), gamma))));
        return [level(0.8), level(1.0), level(1.2)];
    }

    // Hue/Saturation+ plugin render loop for one pixel (see the definition).
    static hueSaturationPlus(r, g, b, a, values) {
        if (values.previewOriginal) {
            return [r, g, b, a];
        }
        let fromHue = values.fromHue;
        let toHue = values.toHue;
        let invertHue = false;
        if (fromHue > toHue) {
            [fromHue, toHue] = [toHue, fromHue];
            invertHue = true;
        }
        let fromSaturation = values.fromSaturation;
        let toSaturation = values.toSaturation;
        let invertSaturation = false;
        if (fromSaturation > toSaturation) {
            [fromSaturation, toSaturation] = [toSaturation, fromSaturation];
            invertSaturation = true;
        }

        // The plugin leaves the alpha untouched unless the pixel is selected.
        // Its alpha math truncates to a byte (Clamp2Byte).
        const adjustAlpha = alpha => {
            let result = alpha;
            if (values.alpha < 0) {
                result = alpha + alpha * (values.alpha / 100);
            } else if (values.alpha > 0) {
                result = alpha + (255 - alpha) * values.alpha / 100;
            }
            return Math.trunc(Math.max(0, Math.min(255, result)));
        };

        if (r !== g || r !== b || g !== b) {
            const [hue, saturation] = this.rgbToHsv(r, g, b);
            if (a > 0
                && (hue >= fromHue && hue <= toHue) !== invertHue
                && (saturation >= fromSaturation && saturation <= toSaturation) !== invertSaturation) {
                const adjusted = this.hueSaturationLightness(
                    r, g, b, a, values.hue, values.saturation + 100, values.lightness);
                return [adjusted[0], adjusted[1], adjusted[2], adjustAlpha(a)];
            }
        } else if (a > 0 && values.selectGray) {
            const adjusted = this.hueSaturationLightness(r, g, b, a, 0, 100, values.lightness);
            return [adjusted[0], adjusted[1], adjusted[2], adjustAlpha(a)];
        }
        return [r, g, b, a];
    }

    // Paint.NET's UnaryPixelOps.HueSaturationLightness (3.36.7): scales the
    // distance from the byte intensity by the saturation factor (1024ths),
    // rotates the integer HSV hue, then blends towards white or black by the
    // lightness. All divisions are integer divisions (truncating).
    static hueSaturationLightness(r, g, b, a, hueDelta, satDelta, lightness) {
        const satFactor = Math.trunc(satDelta * 1024 / 100);
        const clampByte = value => Math.max(0, Math.min(255, value));
        const intensity = (7471 * b + 38470 * g + 19595 * r) >> 16;
        const red = clampByte((intensity * 1024 + (r - intensity) * satFactor) >> 10);
        const green = clampByte((intensity * 1024 + (g - intensity) * satFactor) >> 10);
        const blue = clampByte((intensity * 1024 + (b - intensity) * satFactor) >> 10);

        let [hue, saturation, value] = this.rgbToHsv(red, green, blue);
        hue += hueDelta;
        while (hue < 0) {
            hue += 360;
        }
        while (hue > 360) {
            hue -= 360;
        }
        let rgb = this.hsvToRgb(hue, saturation, value);

        if (lightness !== 0) {
            const target = lightness > 0 ? 255 : 0;
            const blend = Math.trunc(Math.abs(lightness) * 255 / 100);
            rgb = rgb.map(channel => Math.trunc((channel * (255 - blend) + target * blend) / 256));
        }
        return [rgb[0], rgb[1], rgb[2], a];
    }

    // Paint.NET's RgbColor.ToHsv: integer hue 0..359, saturation and value
    // 0..100, each truncated.
    static rgbToHsv(r, g, b) {
        const red = r / 255;
        const green = g / 255;
        const blue = b / 255;
        const max = Math.max(red, green, blue);
        const delta = max - Math.min(red, green, blue);
        let hue = 0;
        let saturation = 0;
        if (max !== 0 && delta !== 0) {
            saturation = delta / max;
            if (red === max) {
                hue = (green - blue) / delta;
            } else if (green === max) {
                hue = 2 + (blue - red) / delta;
            } else {
                hue = 4 + (red - green) / delta;
            }
        }
        hue *= 60;
        if (hue < 0) {
            hue += 360;
        }
        return [Math.trunc(hue), Math.trunc(saturation * 100), Math.trunc(max * 100)];
    }

    // Paint.NET's HsvColor.ToRgb: channels are truncated to bytes.
    static hsvToRgb(hue, saturation, value) {
        const h = hue % 360;
        const s = saturation / 100;
        const v = value / 100;
        let r = v;
        let g = v;
        let b = v;
        if (s !== 0) {
            const position = h / 60;
            const sector = Math.floor(position);
            const fraction = position - sector;
            const p = v * (1 - s);
            const q = v * (1 - s * fraction);
            const t = v * (1 - s * (1 - fraction));
            switch (sector) {
                case 0: r = v; g = t; b = p; break;
                case 1: r = q; g = v; b = p; break;
                case 2: r = p; g = v; b = t; break;
                case 3: r = p; g = q; b = v; break;
                case 4: r = t; g = p; b = v; break;
                default: r = v; g = p; b = q; break;
            }
        }
        return [Math.trunc(r * 255), Math.trunc(g * 255), Math.trunc(b * 255)];
    }

    static instant(id, icon, transform, prepare = null) {
        return {id, icon, controls: [], transform, prepare};
    }

    static configurable(id, icon, controls, transform, prepare = null, dialog = null, dialogTitle = null) {
        return {id, icon, controls, transform, prepare, dialog, dialogTitle};
    }

    static configurableSpatial(id, icon, controls, apply) {
        return {id, icon, controls, apply};
    }

    static levelsDefinition() {
        return {
            id: "levelsEffect",
            icon: "levels_effect.png",
            dialog: "levels",
            dialogTitle: "Levels Adjustment",
            controls: [
                this.range("inputLow", "Input black point", 0, 254, 0),
                this.range("inputHigh", "Input white point", 1, 255, 255),
                this.range("gamma", "Gamma", 0.1, 10, 1, 0.01),
                this.range("outputLow", "Output black point", 0, 254, 0),
                this.range("outputHigh", "Output white point", 1, 255, 255),
                this.checkbox("red", "R", true),
                this.checkbox("green", "G", true),
                this.checkbox("blue", "B", true)
            ],
            apply: (source, width, height, values) => this.applyLevels(source, width, height, values)
        };
    }

    static blurDefinition(id, icon, label, min, max, defaultValue) {
        return this.configurableSpatial(id, icon, [this.range("radius", label, min, max, defaultValue)],
            (source, width, height, values) => this.boxBlur(source, width, height, values.radius));
    }

    static convolutionDefinition(id, icon, kernel, bias) {
        return this.configurableSpatial(id, icon, [],
            (source, width, height) => this.convolve(source, width, height, kernel, bias));
    }

    static distortDefinition(id, icon, label, min, max, defaultValue, mapper) {
        return this.configurableSpatial(id, icon, [this.range("amount", label, min, max, defaultValue)],
            (source, width, height, values) => this.distort(source, width, height, values.amount, mapper));
    }

    static fractalDefinition(id, icon, julia) {
        return this.configurableSpatial(id, icon, [
            this.range("zoom", "Zoom", 1, 100, 10), this.range("iterations", "Quality", 10, 500, 100)
        ], (_source, width, height, values) => this.fractal(width, height, values, julia));
    }

    static range(key, label, min, max, defaultValue, step = 1, options = {}) {
        return {type: "range", key, label, min, max, defaultValue, step, ...options};
    }

    static checkbox(key, label, defaultValue) {
        return {type: "checkbox", key, label, defaultValue};
    }

    // A point in -1..1 on both axes (the plugin's DoubleVectorProperty), kept
    // as [x, y]. The dialog shows a thumbnail with a movable "+" and X / Y
    // sliders; hint is a line of help text under the control.
    static vector(key, label, defaultValue, hint = "") {
        return {type: "vector", key, label, defaultValue, min: -1, max: 1, step: 0.01, hint};
    }

    // A file chooser (the plugin's FileChooser control): a Browse button and
    // the chosen file's name. The value is the file name; the decoded image is
    // kept in the definition's acquired holder, filled by load(file).
    static fileChooser(key, label, accept, load, notices) {
        return {type: "file", key, label, accept, load, notices, defaultValue: ""};
    }

    // A button that sets an integer value (a random seed) to a new random
    // number in min..max each time it is pressed. The value itself is kept in
    // the dialog values under key; pickRandomValue() chooses it.
    static randomize(key, label, min, max, defaultValue) {
        return {type: "randomize", key, label, min, max, defaultValue};
    }

    // A random integer in min..max that differs from current.
    static pickRandomValue(min, max, current) {
        const span = max - min + 1;
        let value = min + Math.min(span - 1, Math.floor(Math.random() * span));
        if (value === current && span > 1) {
            value = min + (value - min + 1) % span;
        }
        return value;
    }

    // A single line text field; maxLength limits the characters typed.
    // multiline shows a text area instead (line breaks are kept in the value).
    static text(key, label, defaultValue, maxLength = 4096, multiline = false) {
        return {type: "text", key, label, defaultValue, maxLength, multiline};
    }

    // defaultFrom, when given, supplies the default when a dialog opens (the
    // palette colors); defaultValue is the fallback and what Reset restores.
    static color(key, label, defaultValue, defaultFrom = null) {
        return {type: "color", key, label, defaultValue, defaultFrom};
    }

    // Marks a control read-only (disabled in the dialog) unless another
    // control's value equals the given one.
    static readOnlyUnless(control, key, value) {
        return {...control, readOnlyUnless: {key, value}};
    }

    // Marks a control read-only (disabled in the dialog) unless at least one
    // of the {key, value} pairs holds.
    static readOnlyUnlessAny(control, pairs) {
        return {...control, readOnlyUnlessAny: pairs};
    }

    // Marks a control read-only (disabled in the dialog) while another
    // control's value equals the given one.
    static readOnlyWhen(control, key, value) {
        return {...control, readOnlyWhen: {key, value}};
    }

    // The font list of Outlined / Gradient text. The choices are read when
    // the dialog opens (a getter), so fonts the user imported are included:
    // Arial first (the plugin's default), then the bundled, system and
    // imported fonts of the Text tool.
    static fontChoiceControl(key, label, defaultValue) {
        const control = this.select(key, label, defaultValue, []);
        Object.defineProperty(control, "choices", {
            enumerable: true,
            get: () => {
                const choices = [["Arial", "Arial"]];
                if (typeof FontManager !== "undefined") {
                    for (const [value, choiceLabel] of FontManager.getTextToolChoices()) {
                        if (value !== "Arial") {
                            choices.push([value, choiceLabel]);
                        }
                    }
                }
                return choices.map(([value, choiceLabel]) => ({value, label: choiceLabel}));
            }
        });
        return control;
    }

    // The palette primary or secondary color as "#rrggbb", or null if the
    // palette is not available (for example in a worker).
    static paletteColor(primary) {
        const colors = typeof FormRegistry === "undefined" ? null : FormRegistry.get("colorsForm");
        if (colors === null) {
            return null;
        }
        const color = primary ? colors.mainColor : colors.secondaryColor;
        return "#" + [color.red, color.green, color.blue]
            .map(channel => channel.toString(16).padStart(2, "0")).join("");
    }

    static mosaicShapeChoices() {
        return ["Square", "Rhombus", "Triangle", "Hexagon", "Octagon Square", "Cairo",
            "Snub Square", "Brick", "Herringbone", "Basketweave", "Fish Scale", "Polar",
            "Ashlar", "Pythagorean", "Versailles", "Mondrian", "Tetromino", "Pentomino",
            "Rhombille", "Cobblestone", "Penrose"].map(label => [
            label.replace(/ /g, "").replace(/^./, value => value.toLowerCase()), label
        ]);
    }

    static orderedDitherChoices() {
        return ["Bayer 2x2", "Bayer 4x4", "Bayer 8x8", "Bayer 16x16", "Spiral 4x4",
            "Spiral 8x8", "Dual Spiral 4x4", "Dual Spiral 8x8", "Blue Noise 16x16",
            "Blue Noise 32x32", "Blue Noise 64x64", "White Noise 8x8", "White Noise 16x16",
            "White Noise 32x32", "White Noise 64x64"].map(label => [
            label.toLowerCase().replace(/\s+/g, "").replace("x", "x"), label
        ]);
    }

    static wavesPatternChoices() {
        return [["linear", "Linear"], ["radial", "Radial"], ["longitudinalLinear", "Longitudinal Linear"],
            ["tangential", "Tangential"], ["squareRings", "Square Rings"], ["diamondRings", "Diamond Rings"],
            ["crossed", "Crossed"], ["angular", "Angular"], ["spiral", "Spiral"], ["fromEdges", "From Edges"]];
    }

    static wavesWaveformChoices() {
        return [["sine", "Sine"], ["triangle", "Triangle"], ["sawtooth", "Sawtooth"],
            ["square", "Square"], ["semicircle", "Semicircle"], ["harmonics", "Harmonics"],
            ["steppedSine", "Stepped Sine"]];
    }

    static select(key, label, defaultValue, choices) {
        return {
            type: "select", key, label, defaultValue,
            choices: choices.map(([value, choiceLabel]) => ({value, label: choiceLabel}))
        };
    }

    static curve(key, defaultValue) {
        return {type: "curve", key, defaultValue};
    }

    static defaults(definition) {
        return Object.fromEntries(definition.controls.map(control => [
            control.key,
            typeof control.defaultFrom === "function"
                ? (control.defaultFrom() || control.defaultValue)
                : Array.isArray(control.defaultValue)
                ? control.defaultValue.map(value => Array.isArray(value) ? [...value] : value)
                : control.defaultValue
        ]));
    }

    // acquired: the result of definition.acquireSource(), for effects that
    // render from an image fetched outside the layer (the clipboard). The
    // fetch is asynchronous, so BitmapEffectAction does it once and the
    // synchronous renderer receives the pixels here.
    static apply(source, width, height, definition, values, selection = null, acquired = null) {
        if (typeof definition.apply === "function") {
            const rendered = definition.apply(source, width, height, values,
                this.createSelectionMask(width, height, selection), acquired);
            return this.maskResult(source, rendered, width, height, selection);
        }
        const output = new ImageData(new Uint8ClampedArray(source.data), width, height);
        const state = definition.prepare === null ? null : definition.prepare(source.data, values);
        const mask = this.createSelectionMask(width, height, selection);

        for (let offset = 0, pixel = 0; offset < source.data.length; offset += 4, ++pixel) {
            const coverage = mask === null ? 255 : mask[pixel];
            if (coverage === 0) {
                continue;
            }
            const result = definition.transform(
                source.data[offset], source.data[offset + 1], source.data[offset + 2],
                source.data[offset + 3], values, state, {
                    x: pixel % width,
                    y: Math.floor(pixel / width),
                    width,
                    height
                }
            );
            const amount = coverage / 255;
            for (let channel = 0; channel < 4; ++channel) {
                output.data[offset + channel] = source.data[offset + channel]
                    + (result[channel] - source.data[offset + channel]) * amount;
            }
        }
        return output;
    }

    // Level Horizon/Plumb Bob geometry (BoltBait, v4.6, Render()). The
    // endpoints are mapped from -1..1 into the selection bounds (the whole
    // layer without a selection); the plugin does this in doubles and keeps
    // the results and the angle as 32-bit floats, hence the fround calls.
    // The angle is atan2(dx, dy) - 90 degrees (the arguments are in that
    // order in the source). The line counts as a horizon (arrow "↔") while
    // the angle is within (-45, 45) or (-225, -135); otherwise it is a plumb
    // line ("↕") and 90 degrees are added. Equal endpoints give angle 0.
    // The rotation passed to Rotate Zoom is the negated angle.
    static levelHorizonGeometry(values, bounds) {
        const f = Math.fround;
        const x1 = f((values.start[0] + 1) / 2 * bounds.width + bounds.x);
        const y1 = f((values.start[1] + 1) / 2 * bounds.height + bounds.y);
        const x2 = f((values.end[0] + 1) / 2 * bounds.width + bounds.x);
        const y2 = f((values.end[1] + 1) / 2 * bounds.height + bounds.y);
        const dx = f(x2 - x1);
        const dy = f(y2 - y1);
        let angle = 0;
        if (dx !== 0 || dy !== 0) {
            angle = f(f(f(f(Math.atan2(dx, dy)) * 180) / f(Math.PI)) - 90);
        }
        let direction = "↔";
        if (!(angle > -45 && angle < 45) && !(angle > -225 && angle < -135)) {
            angle = f(angle + 90);
            direction = "↕";
        }
        return {x1, y1, x2, y2, angle, direction};
    }

    // C# float.ToString(): the shortest text that reads back as the same float.
    static floatToString(value) {
        for (let digits = 1; digits <= 9; ++digits) {
            const text = value.toPrecision(digits);
            if (Math.fround(Number(text)) === value) {
                return String(Number(text));
            }
        }
        return String(value);
    }

    static levelHorizon(source, width, height, values, mask) {
        const bounds = PluginPixels.selectionBounds(mask, width, height);
        const geometry = this.levelHorizonGeometry(values, bounds);
        if (values.guidelines) {
            return this.levelHorizonGuidelines(source, width, height, geometry, bounds);
        }
        // Rotate Zoom with the negated angle, no roll or pan, the plugin's
        // zoom, and its Tiling and Preserve background switches (tiling
        // repeats the layer).
        return this.ROTATE_ZOOM.apply(source, width, height, {
            angle: Math.fround(-geometry.angle),
            rollDirection: 0,
            rollAmount: 0,
            panX: 0,
            panY: 0,
            zoom: values.zoom,
            quality: 2,
            sampling: "linear",
            tiling: values.tiling ? "wrap" : "transparent",
            preserveBackground: values.preserveBackground
        });
    }

    // The plugin's guide drawing: a white 5 px line with a black dashed 2 px
    // line on top between the endpoints, a 10 px cross at each endpoint (white
    // 5 px, then red 2 px) and the direction arrow with the angle at the
    // top-left of the selection bounds (white shadow at +1 +1, black text).
    static levelHorizonGuidelines(source, width, height, geometry, bounds) {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        context.putImageData(source, 0, 0);
        context.lineCap = "round";
        const line = (color, lineWidth, x1, y1, x2, y2, dash = []) => {
            context.strokeStyle = color;
            context.lineWidth = lineWidth;
            context.setLineDash(dash);
            context.beginPath();
            context.moveTo(x1, y1);
            context.lineTo(x2, y2);
            context.stroke();
        };
        const {x1, y1, x2, y2} = geometry;
        line("white", 5, x1, y1, x2, y2);
        line("black", 2, x1, y1, x2, y2, [6, 2]);
        for (const [color, lineWidth] of [["white", 5], ["red", 2]]) {
            for (const [x, y] of [[x1, y1], [x2, y2]]) {
                line(color, lineWidth, x - 10, y, x + 10, y);
                line(color, lineWidth, x, y - 10, x, y + 10);
            }
        }
        // 16 pt Arial at 96 dpi
        context.font = "21.333px Arial";
        context.textBaseline = "top";
        const text = geometry.direction + " " + this.floatToString(geometry.angle) + "°";
        context.fillStyle = "white";
        context.fillText(text, bounds.x + 1, bounds.y + 1);
        context.fillStyle = "black";
        context.fillText(text, bounds.x, bounds.y);
        return context.getImageData(0, 0, width, height);
    }

    // Seam Carving plugin (BoltBait, v4.5). The image keeps its size: each cut
    // removes one seam over the WHOLE source (the selection only limits which
    // result pixels are kept, through maskResult()), the pixels behind the seam
    // move up (vertical = false, "Horizontal": the seam runs left to right and
    // removes one pixel per column) or left (vertical = true, the plugin's
    // "Vertical" entry, its exact transpose), and the vacated last row (column)
    // becomes transparent.
    //
    // Seam search as in the plugin: a seam may only start on an opaque pixel of
    // the first column; the first start row with the lowest cost wins (strict
    // "<"). Each step looks at the pixel straight ahead and its two neighbours
    // (the lower one only while the row is below height - 2, the plugin's own
    // bound; a non-opaque or missing pixel is not a candidate) and takes the
    // opaque one whose squared RGB distance to the previously chosen pixel is
    // smallest; ties prefer straight, then up, then down. A seam with no
    // opaque candidate at some step is dropped. When no seam is left the
    // remaining cuts are skipped.
    static seamCarve(source, width, height, amount, vertical) {
        const output = new ImageData(new Uint8ClampedArray(source.data), width, height);
        const data = output.data;
        const pixels = new Uint32Array(data.buffer, data.byteOffset, width * height);
        const alongStep = vertical ? width : 1;
        const acrossStep = vertical ? 1 : width;
        const length = vertical ? height : width;
        const across = vertical ? width : height;
        const noPath = 2147483647;
        let path = new Int32Array(length);
        let best = new Int32Array(length);
        let channel = [0, 0, 0];

        for (let cut = 0; cut < amount; ++cut) {
            let bestCost = noPath;
            for (let start = 0; start < across; ++start) {
                let position = start;
                let first = start * acrossStep * 4;
                let valid = data[first + 3] === 255;
                let cost = 0;
                path[0] = position;
                channel[0] = data[first];
                channel[1] = data[first + 1];
                channel[2] = data[first + 2];
                for (let along = 1; valid && along < length; ++along) {
                    const middle = along * alongStep + position * acrossStep;
                    // The plugin's FindNearestColor order: straight ahead, then
                    // up (-1), then down (+1); each later one replaces only if
                    // strictly closer. Missing neighbours are -1.
                    const moves = [0, -1, 1];
                    const candidates = [
                        middle,
                        position > 0 ? middle - acrossStep : -1,
                        position < across - 2 ? middle + acrossStep : -1
                    ];
                    let distance = noPath;
                    let move = 0;
                    let chosen = -1;
                    for (let index = 0; index < 3; ++index) {
                        const candidate = candidates[index];
                        if (candidate >= 0 && data[candidate * 4 + 3] === 255) {
                            const dr = channel[0] - data[candidate * 4];
                            const dg = channel[1] - data[candidate * 4 + 1];
                            const db = channel[2] - data[candidate * 4 + 2];
                            const squared = dr * dr + dg * dg + db * db;
                            if (squared < distance) {
                                distance = squared;
                                move = moves[index];
                                chosen = candidate;
                            }
                        }
                    }
                    if (chosen < 0) {
                        valid = false;
                    } else {
                        cost += distance;
                        position += move;
                        path[along] = position;
                        channel[0] = data[chosen * 4];
                        channel[1] = data[chosen * 4 + 1];
                        channel[2] = data[chosen * 4 + 2];
                        // The cost only grows, and a later start must be strictly
                        // cheaper to win, so a seam at the best cost can stop here.
                        if (cost >= bestCost) {
                            valid = false;
                        }
                    }
                }
                if (valid && cost < bestCost) {
                    bestCost = cost;
                    const swap = best;
                    best = path;
                    path = swap;
                }
            }
            if (bestCost === noPath) {
                break;
            }
            for (let along = 0; along < length; ++along) {
                const base = along * alongStep;
                for (let line = best[along]; line < across; ++line) {
                    const target = base + line * acrossStep;
                    pixels[target] = line < across - 1 ? pixels[target + acrossStep] : 0;
                }
            }
        }
        return output;
    }

    // Mirrors the pixels inside the selection bounds about those bounds (Flip
    // plugin: dst[x, y] = src[right - 1 - (x - left), y] or the vertical
    // equivalent). A null mask means the whole image. Pixels outside the
    // selection are restored from the source by maskResult().
    static flip(source, width, height, mask, horizontal) {
        const bounds = PluginPixels.selectionBounds(mask, width, height);
        const output = new ImageData(new Uint8ClampedArray(source.data), width, height);
        const from = new Uint32Array(source.data.buffer, source.data.byteOffset, width * height);
        const to = new Uint32Array(output.data.buffer, output.data.byteOffset, width * height);
        const left = bounds.x;
        const top = bounds.y;
        const right = left + bounds.width;
        const bottom = top + bounds.height;

        for (let y = top; y < bottom; ++y) {
            const sourceY = horizontal ? y : bottom - 1 - (y - top);
            for (let x = left; x < right; ++x) {
                const sourceX = horizontal ? right - 1 - (x - left) : x;
                to[y * width + x] = from[sourceY * width + sourceX];
            }
        }
        return output;
    }

    // Alpha to Gray plugin: every pixel becomes an opaque gray equal to its
    // alpha (Invert checked) or to 255 - alpha (Invert unchecked, the default).
    static alphaToGray(source, width, height, invert) {
        const output = new ImageData(new Uint8ClampedArray(source.data), width, height);
        const data = output.data;
        for (let offset = 0; offset < data.length; offset += 4) {
            const gray = invert ? data[offset + 3] : 255 - data[offset + 3];
            data[offset] = gray;
            data[offset + 1] = gray;
            data[offset + 2] = gray;
            data[offset + 3] = 255;
        }
        return output;
    }

    // Gray to Alpha plugin: the Paint.NET intensity of each pixel becomes its
    // alpha. Deleting white gives solid black with alpha 255 - gray; deleting
    // black gives solid white with alpha gray.
    static grayToAlpha(source, width, height, deleteBlack) {
        const output = new ImageData(new Uint8ClampedArray(source.data), width, height);
        const data = output.data;
        const color = deleteBlack ? 255 : 0;
        for (let offset = 0; offset < data.length; offset += 4) {
            const gray = (7471 * data[offset + 2] + 38470 * data[offset + 1] + 19595 * data[offset]) >> 16;
            data[offset] = color;
            data[offset + 1] = color;
            data[offset + 2] = color;
            data[offset + 3] = deleteBlack ? gray : 255 - gray;
        }
        return output;
    }

    // Grid / Checkerboard plugin. Pixels are tested by their absolute position
    // in the layer (not relative to the selection). Grid: a pixel is a line
    // pixel when, for some k below the line width, (x - k) or (y - k) is a
    // multiple of the size, so lines grow right and down from the lattice
    // (C# remainders keep the dividend's sign, like JavaScript's %).
    // Checkerboard: a cell is primary when its column and row indexes
    // (position / size, truncated) have the same parity, so the cell at the
    // top left is primary. Non-line pixels get the custom secondary color or
    // keep the source pixel.
    static gridCheckerboard(source, width, height, values) {
        const output = new ImageData(new Uint8ClampedArray(source.data), width, height);
        const data = output.data;
        const parse = hex => [
            parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)
        ];
        const primary = parse(values.primaryColor);
        const secondary = parse(values.secondaryColor);
        const custom = values.secondaryMode === "custom";
        const size = values.size;
        const checkerboard = values.mode === "checkerboard";

        const columnLine = new Uint8Array(width);
        const rowLine = new Uint8Array(height);
        if (!checkerboard) {
            const mark = (line, length) => {
                for (let position = 0; position < length; ++position) {
                    for (let k = 0; k < values.lineWidth; ++k) {
                        if ((position - k) % size === 0) {
                            line[position] = 1;
                        }
                    }
                }
            };
            mark(columnLine, width);
            mark(rowLine, height);
        }

        for (let y = 0; y < height; ++y) {
            const rowIndex = Math.floor(y / size);
            for (let x = 0; x < width; ++x) {
                let isPrimary;
                if (checkerboard) {
                    isPrimary = (Math.floor(x / size) % 2 === 0) === (rowIndex % 2 === 0);
                } else {
                    isPrimary = columnLine[x] === 1 || rowLine[y] === 1;
                }
                const offset = (y * width + x) * 4;
                if (isPrimary) {
                    data[offset] = primary[0];
                    data[offset + 1] = primary[1];
                    data[offset + 2] = primary[2];
                    data[offset + 3] = 255;
                } else if (custom) {
                    data[offset] = secondary[0];
                    data[offset + 1] = secondary[1];
                    data[offset + 2] = secondary[2];
                    data[offset + 3] = 255;
                }
            }
        }
        return output;
    }

    static applyLevels(source, width, height, values) {
        const low = Math.min(values.inputLow, values.inputHigh - 1);
        const high = Math.max(values.inputHigh, low + 1);
        const outputLow = Math.min(values.outputLow, values.outputHigh - 1);
        const outputHigh = Math.max(values.outputHigh, outputLow + 1);
        const exponent = 1 / values.gamma;
        const lookup = new Uint8ClampedArray(256);

        // Levels is a channel lookup operation. Building the curve once avoids
        // allocating an array and evaluating Math.pow() for every pixel/channel.
        for (let value = 0; value < 256; ++value) {
            const normalized = Math.max(0, Math.min(1, (value - low) / (high - low)));
            lookup[value] = outputLow + Math.pow(normalized, exponent) * (outputHigh - outputLow);
        }

        const output = new ImageData(new Uint8ClampedArray(source.data), width, height);
        const data = output.data;
        for (let offset = 0; offset < data.length; offset += 4) {
            if (values.red) {
                data[offset] = lookup[data[offset]];
            }
            if (values.green) {
                data[offset + 1] = lookup[data[offset + 1]];
            }
            if (values.blue) {
                data[offset + 2] = lookup[data[offset + 2]];
            }
        }
        return output;
    }

    static maskResult(source, rendered, width, height, selection) {
        const mask = selection instanceof Uint8Array
            ? selection
            : this.createSelectionMask(width, height, selection);
        if (mask === null) {
            return rendered;
        }
        const output = new ImageData(new Uint8ClampedArray(source.data), width, height);
        for (let pixel = 0, offset = 0; pixel < mask.length; ++pixel, offset += 4) {
            const amount = mask[pixel] / 255;
            for (let channel = 0; channel < 4; ++channel) {
                output.data[offset + channel] = source.data[offset + channel]
                    + (rendered.data[offset + channel] - source.data[offset + channel]) * amount;
            }
        }
        return output;
    }

    static createSelectionMask(width, height, selection) {
        if (selection === null) {
            return null;
        }
        // Effect previews rasterize the document selection once and reuse the
        // resulting mask for each render. Do not treat that byte mask as a live
        // Selection object and try to call Selection methods on it.
        if (selection instanceof Uint8Array) {
            return selection;
        }
        if (selection.isEmpty()) {
            return null;
        }
        const path = selection.createPath();
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        context.fillStyle = "white";
        FillSelectionFunction.tracePath(context, path);
        context.fill("evenodd");
        path.dispose();
        const rgba = context.getImageData(0, 0, width, height).data;
        const mask = new Uint8Array(width * height);
        let fullySelected = true;
        for (let offset = 3, pixel = 0; offset < rgba.length; offset += 4, ++pixel) {
            mask[pixel] = rgba[offset];
            if (rgba[offset] !== 255) {
                fullySelected = false;
            }
        }
        return fullySelected ? null : mask;
    }

    static channelExtents(data) {
        const min = [255, 255, 255];
        const max = [0, 0, 0];
        for (let offset = 0; offset < data.length; offset += 4) {
            if (data[offset + 3] === 0) {
                continue;
            }
            for (let channel = 0; channel < 3; ++channel) {
                min[channel] = Math.min(min[channel], data[offset + channel]);
                max[channel] = Math.max(max[channel], data[offset + channel]);
            }
        }
        return {min, max};
    }

    static stretch(value, min, max) {
        return max <= min ? value : (value - min) * 255 / (max - min);
    }

    static posterize(value, levels) {
        return Math.round(Math.round(value / 255 * (levels - 1)) * 255 / (levels - 1));
    }

    static createCurveLookup(points) {
        const sorted = points
            .map(point => [Number(point[0]), Number(point[1])])
            .sort((a, b) => a[0] - b[0]);
        const secondDerivatives = new Float64Array(sorted.length);
        const temporary = new Float64Array(sorted.length);

        // Natural cubic spline, matching Paint.NET's SplineInterpolator.
        for (let index = 1; index < sorted.length - 1; ++index) {
            const width = sorted[index + 1][0] - sorted[index - 1][0];
            const ratio = (sorted[index][0] - sorted[index - 1][0]) / width;
            const pivot = ratio * secondDerivatives[index - 1] + 2;
            secondDerivatives[index] = (ratio - 1) / pivot;
            const rightSlope = (sorted[index + 1][1] - sorted[index][1])
                / (sorted[index + 1][0] - sorted[index][0]);
            const leftSlope = (sorted[index][1] - sorted[index - 1][1])
                / (sorted[index][0] - sorted[index - 1][0]);
            temporary[index] = (6 * (rightSlope - leftSlope) / width
                - ratio * temporary[index - 1]) / pivot;
        }
        for (let index = sorted.length - 2; index >= 0; --index) {
            secondDerivatives[index] = secondDerivatives[index] * secondDerivatives[index + 1]
                + temporary[index];
        }

        const lookup = new Uint8ClampedArray(256);
        let leftIndex = 0;
        for (let x = 0; x < lookup.length; ++x) {
            while (leftIndex < sorted.length - 2 && x > sorted[leftIndex + 1][0]) {
                ++leftIndex;
            }
            const left = sorted[leftIndex];
            const right = sorted[leftIndex + 1];
            const width = right[0] - left[0];
            const leftWeight = (right[0] - x) / width;
            const rightWeight = (x - left[0]) / width;
            lookup[x] = leftWeight * left[1] + rightWeight * right[1]
                + ((leftWeight ** 3 - leftWeight) * secondDerivatives[leftIndex]
                + (rightWeight ** 3 - rightWeight) * secondDerivatives[leftIndex + 1])
                * width * width / 6;
        }
        return lookup;
    }

    static randomState(seed = 0) {
        let state = this.hash32(Number(seed) | 0);
        const nextUint32 = () => {
            state += 0x6d2b79f5;
            let value = state;
            value = Math.imul(value ^ value >>> 15, value | 1);
            value ^= value + Math.imul(value ^ value >>> 7, value | 61);
            return (value ^ value >>> 14) >>> 0;
        };
        return {nextUint32, next: () => nextUint32() / 4294967296};
    }

    static getGaussianNoiseTable() {
        if (this.gaussianNoiseTable !== null) {
            return this.gaussianNoiseTable;
        }
        const table = new Float32Array(65536);
        const random = this.randomState(0x4e4f4953);
        for (let index = 0; index < table.length; index += 2) {
            const magnitude = Math.sqrt(-2 * Math.log(Math.max(Number.EPSILON, random.next())));
            const angle = Math.PI * 2 * random.next();
            table[index] = magnitude * Math.cos(angle);
            table[index + 1] = magnitude * Math.sin(angle);
        }
        this.gaussianNoiseTable = table;
        return table;
    }

    static sample(data, width, height, x, y, channel) {
        const sx = Math.max(0, Math.min(width - 1, Math.round(x)));
        const sy = Math.max(0, Math.min(height - 1, Math.round(y)));
        return data[(sy * width + sx) * 4 + channel];
    }

    static sampleLinear(data, width, height, x, y, channel) {
        const x0 = Math.floor(x), y0 = Math.floor(y);
        const tx = x - x0, ty = y - y0;
        const a = this.sample(data, width, height, x0, y0, channel);
        const b = this.sample(data, width, height, x0 + 1, y0, channel);
        const c = this.sample(data, width, height, x0, y0 + 1, channel);
        const d = this.sample(data, width, height, x0 + 1, y0 + 1, channel);
        return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
    }

    static mapImage(source, width, height, mapper) {
        const output = new ImageData(width, height);
        const sourceData = source.data;
        const outputData = output.data;
        const mapped = [0, 0];
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                mapper(x, y, mapped);
                const sx = mapped[0], sy = mapped[1];
                const offset = (y * width + x) * 4;
                const x0 = Math.floor(sx), y0 = Math.floor(sy);
                const tx = sx - x0, ty = sy - y0;
                const left = Math.max(0, Math.min(width - 1, x0));
                const right = Math.max(0, Math.min(width - 1, x0 + 1));
                const top = Math.max(0, Math.min(height - 1, y0));
                const bottom = Math.max(0, Math.min(height - 1, y0 + 1));
                const topLeft = (top * width + left) * 4;
                const topRight = (top * width + right) * 4;
                const bottomLeft = (bottom * width + left) * 4;
                const bottomRight = (bottom * width + right) * 4;
                for (let channel = 0; channel < 4; ++channel) {
                    const topValue = sourceData[topLeft + channel]
                        + (sourceData[topRight + channel] - sourceData[topLeft + channel]) * tx;
                    const bottomValue = sourceData[bottomLeft + channel]
                        + (sourceData[bottomRight + channel] - sourceData[bottomLeft + channel]) * tx;
                    outputData[offset + channel] = topValue + (bottomValue - topValue) * ty;
                }
            }
        }
        return output;
    }

    static boxBlur(source, width, height, radius) {
        radius = Math.max(0, Math.round(radius));
        if (radius === 0) {
            return new ImageData(new Uint8ClampedArray(source.data), width, height);
        }
        const horizontal = new Float32Array(source.data.length);
        const output = new ImageData(width, height);
        const diameter = radius * 2 + 1;
        for (let y = 0; y < height; ++y) {
            const sums = [0, 0, 0, 0];
            for (let x = -radius; x <= radius; ++x) {
                const sx = Math.max(0, Math.min(width - 1, x));
                const offset = (y * width + sx) * 4;
                for (let c = 0; c < 4; ++c) {
                    sums[c] += source.data[offset + c];
                }
            }
            for (let x = 0; x < width; ++x) {
                const offset = (y * width + x) * 4;
                for (let c = 0; c < 4; ++c) {
                    horizontal[offset + c] = sums[c] / diameter;
                }
                const removeX = Math.max(0, x - radius);
                const addX = Math.min(width - 1, x + radius + 1);
                for (let c = 0; c < 4; ++c) {
                    sums[c] += source.data[(y * width + addX) * 4 + c]
                        - source.data[(y * width + removeX) * 4 + c];
                }
            }
        }
        for (let x = 0; x < width; ++x) {
            const sums = [0, 0, 0, 0];
            for (let y = -radius; y <= radius; ++y) {
                const sy = Math.max(0, Math.min(height - 1, y));
                const offset = (sy * width + x) * 4;
                for (let c = 0; c < 4; ++c) {
                    sums[c] += horizontal[offset + c];
                }
            }
            for (let y = 0; y < height; ++y) {
                const offset = (y * width + x) * 4;
                for (let c = 0; c < 4; ++c) {
                    output.data[offset + c] = sums[c] / diameter;
                }
                const removeY = Math.max(0, y - radius);
                const addY = Math.min(height - 1, y + radius + 1);
                for (let c = 0; c < 4; ++c) {
                    sums[c] += horizontal[(addY * width + x) * 4 + c]
                        - horizontal[(removeY * width + x) * 4 + c];
                }
            }
        }
        return output;
    }

    static withGamma(source, width, height, gamma, operation) {
        if (!gamma) {
            return operation(source);
        }
        const exponent = 1 / (1 + gamma);
        const linear = new ImageData(width, height);
        for (let offset = 0; offset < source.data.length; offset += 4) {
            for (let channel = 0; channel < 3; ++channel) {
                linear.data[offset + channel] = Math.pow(source.data[offset + channel] / 255, exponent) * 255;
            }
            linear.data[offset + 3] = source.data[offset + 3];
        }
        const result = operation(linear);
        for (let offset = 0; offset < result.data.length; offset += 4) {
            for (let channel = 0; channel < 3; ++channel) {
                result.data[offset + channel] = Math.pow(result.data[offset + channel] / 255, 1 / exponent) * 255;
            }
        }
        return result;
    }

    static gaussianBoxRadii(sigma, passes) {
        // A sequence of box blurs converges on a Gaussian. Choose the two odd
        // box widths whose combined variance most closely matches sigma. This
        // keeps rendering O(width * height * passes), regardless of radius.
        const idealWidth = Math.sqrt(12 * sigma * sigma / passes + 1);
        let lowerWidth = Math.floor(idealWidth);
        if (lowerWidth % 2 === 0) {
            --lowerWidth;
        }
        lowerWidth = Math.max(1, lowerWidth);
        const upperWidth = lowerWidth + 2;
        const lowerPasses = Utility.clamp(Math.round(
            (12 * sigma * sigma - passes * lowerWidth * lowerWidth
                - 4 * passes * lowerWidth - 3 * passes)
            / (-4 * lowerWidth - 4)
        ), 0, passes);
        return Array.from({length: passes}, (_, index) =>
            ((index < lowerPasses ? lowerWidth : upperWidth) - 1) / 2);
    }

    static nativeGaussianBlur(source, width, height, sigma) {
        if (typeof document === "undefined") {
            return null;
        }
        const sourceCanvas = document.createElement("canvas");
        const sourceContext = sourceCanvas.getContext("2d", {alpha: true});
        const outputCanvas = document.createElement("canvas");
        const outputContext = outputCanvas.getContext("2d", {alpha: true});
        if (sourceContext === null || outputContext === null
            || !("filter" in outputContext)) {
            return null;
        }

        // Canvas filters are implemented by Chromium's native graphics stack
        // and are substantially faster than moving millions of samples through
        // JavaScript. Extend the edge pixels into the filter margin so the
        // result matches the CPU renderer's clamped-edge behavior.
        const padding = Math.ceil(sigma * 3);
        const paddedWidth = width + padding * 2;
        const paddedHeight = height + padding * 2;
        sourceCanvas.width = paddedWidth;
        sourceCanvas.height = paddedHeight;
        outputCanvas.width = width;
        outputCanvas.height = height;

        const imageCanvas = document.createElement("canvas");
        imageCanvas.width = width;
        imageCanvas.height = height;
        const imageContext = imageCanvas.getContext("2d", {alpha: true});
        if (imageContext === null) {
            return null;
        }
        imageContext.putImageData(source, 0, 0);
        sourceContext.drawImage(imageCanvas, padding, padding);
        if (padding > 0) {
            // The strips below stretch one pixel row or column to the padding
            // width. Smoothing would blend each stretched copy with its
            // neighbor, so the border would not be an exact replica of the
            // edge pixels.
            sourceContext.imageSmoothingEnabled = false;
            sourceContext.drawImage(imageCanvas, 0, 0, 1, height,
                0, padding, padding, height);
            sourceContext.drawImage(imageCanvas, width - 1, 0, 1, height,
                padding + width, padding, padding, height);
            sourceContext.drawImage(imageCanvas, 0, 0, width, 1,
                padding, 0, width, padding);
            sourceContext.drawImage(imageCanvas, 0, height - 1, width, 1,
                padding, padding + height, width, padding);
            sourceContext.drawImage(imageCanvas, 0, 0, 1, 1,
                0, 0, padding, padding);
            sourceContext.drawImage(imageCanvas, width - 1, 0, 1, 1,
                padding + width, 0, padding, padding);
            sourceContext.drawImage(imageCanvas, 0, height - 1, 1, 1,
                0, padding + height, padding, padding);
            sourceContext.drawImage(imageCanvas, width - 1, height - 1, 1, 1,
                padding + width, padding + height, padding, padding);
        }

        outputContext.filter = `blur(${sigma}px)`;
        if (outputContext.filter === "none") {
            return null;
        }
        outputContext.drawImage(sourceCanvas, -padding, -padding);
        outputContext.filter = "none";
        return outputContext.getImageData(0, 0, width, height);
    }

    static gaussianBlur(source, width, height, radius, gamma = 0, quality = 2) {
        const sigma = Math.max(0, Number(radius)) / 3;
        if (sigma < .01) {
            return new ImageData(new Uint8ClampedArray(source.data), width, height);
        }
        return this.withGamma(source, width, height, gamma, input => {
            let nativeResult = null;
            try {
                nativeResult = this.nativeGaussianBlur(input, width, height, sigma);
            } catch (_) {
                // Oversized canvases or constrained devices can reject the
                // native surface allocation. The bounded CPU path still works.
            }
            if (nativeResult !== null) {
                return nativeResult;
            }
            // Quality 1..4 maps to 2..5 passes. Even the fast setting is a
            // much closer Gaussian approximation than one box, while higher
            // settings smooth the small residual box profile at modest cost.
            const passes = Utility.clamp(Math.round(Number(quality)) || 2, 1, 4) + 1;
            let output = input;
            for (const boxRadius of this.gaussianBoxRadii(sigma, passes)) {
                output = this.boxBlur(output, width, height, boxRadius);
            }
            return output;
        });
    }

    static squareBlur(source, width, height, radius, gamma = 0) {
        return this.withGamma(source, width, height, gamma,
            input => this.boxBlur(input, width, height, radius));
    }

    static discBlur(source, width, height, radius, gamma = 0) {
        radius = Math.max(0, Math.round(radius));
        if (!radius) {
            return new ImageData(new Uint8ClampedArray(source.data), width, height);
        }
        return this.withGamma(source, width, height, gamma, input => {
            const output = new ImageData(width, height);
            const inputData = input.data;
            const outputData = output.data;
            const diameter = radius * 2 + 1;
            const halfWidths = new Int32Array(diameter);
            let count = 0;
            for (let row = 0; row < diameter; ++row) {
                const dy = row - radius;
                const halfWidth = Math.floor(Math.sqrt(radius * radius - dy * dy));
                halfWidths[row] = halfWidth;
                count += halfWidth * 2 + 1;
            }
            const rowOffsets = new Int32Array(diameter);
            for (let y = 0; y < height; ++y) {
                let totalR = 0, totalG = 0, totalB = 0, totalA = 0;
                // Build the disc at the left edge once. Moving one pixel to the
                // right then only removes and adds one sample per disc row.
                for (let row = 0; row < diameter; ++row) {
                    const sy = Math.max(0, Math.min(height - 1, y + row - radius));
                    const rowOffset = sy * width * 4;
                    rowOffsets[row] = rowOffset;
                    const halfWidth = halfWidths[row];
                    for (let dx = -halfWidth; dx <= halfWidth; ++dx) {
                        const sx = Math.max(0, Math.min(width - 1, dx));
                        const sampleOffset = rowOffset + sx * 4;
                        totalR += inputData[sampleOffset];
                        totalG += inputData[sampleOffset + 1];
                        totalB += inputData[sampleOffset + 2];
                        totalA += inputData[sampleOffset + 3];
                    }
                }
                for (let x = 0; x < width; ++x) {
                    const offset = (y * width + x) * 4;
                    outputData[offset] = totalR / count;
                    outputData[offset + 1] = totalG / count;
                    outputData[offset + 2] = totalB / count;
                    outputData[offset + 3] = totalA / count;
                    if (x + 1 >= width) {
                        continue;
                    }
                    for (let row = 0; row < diameter; ++row) {
                        const halfWidth = halfWidths[row];
                        const removeX = Math.max(0, x - halfWidth);
                        const addX = Math.min(width - 1, x + halfWidth + 1);
                        const rowOffset = rowOffsets[row];
                        const removeOffset = rowOffset + removeX * 4;
                        const addOffset = rowOffset + addX * 4;
                        totalR += inputData[addOffset] - inputData[removeOffset];
                        totalG += inputData[addOffset + 1] - inputData[removeOffset + 1];
                        totalB += inputData[addOffset + 2] - inputData[removeOffset + 2];
                        totalA += inputData[addOffset + 3] - inputData[removeOffset + 3];
                    }
                }
            }
            return output;
        });
    }

    static percentileBlur(source, width, height, radius, percentile = 50) {
        radius = Math.max(0, Math.round(radius));
        if (!radius) {
            return new ImageData(new Uint8ClampedArray(source.data), width, height);
        }
        const output = new ImageData(width, height);
        const histograms = new Uint32Array(256 * 4);
        const targetRatio = this.clamp01(percentile / 100);
        const diameter = radius * 2 + 1;
        const count = diameter * diameter;
        const target = Math.floor((count - 1) * targetRatio);
        for (let y = 0; y < height; ++y) {
            histograms.fill(0);
            for (let dy = -radius; dy <= radius; ++dy) {
                const sy = Math.max(0, Math.min(height - 1, y + dy));
                for (let dx = -radius; dx <= radius; ++dx) {
                    const sx = Math.max(0, Math.min(width - 1, dx));
                    const sampleOffset = (sy * width + sx) * 4;
                    for (let channel = 0; channel < 4; ++channel) {
                        ++histograms[channel * 256 + source.data[sampleOffset + channel]];
                    }
                }
            }
            for (let x = 0; x < width; ++x) {
                const offset = (y * width + x) * 4;
                for (let channel = 0; channel < 4; ++channel) {
                    const histogramOffset = channel * 256;
                    let total = 0, value = 0;
                    while (value < 255 && total + histograms[histogramOffset + value] <= target) {
                        total += histograms[histogramOffset + value++];
                    }
                    output.data[offset + channel] = value;
                }
                if (x + 1 >= width) {
                    continue;
                }
                const removeX = Math.max(0, x - radius);
                const addX = Math.min(width - 1, x + radius + 1);
                for (let dy = -radius; dy <= radius; ++dy) {
                    const sy = Math.max(0, Math.min(height - 1, y + dy));
                    const removeOffset = (sy * width + removeX) * 4;
                    const addOffset = (sy * width + addX) * 4;
                    for (let channel = 0; channel < 4; ++channel) {
                        --histograms[channel * 256 + source.data[removeOffset + channel]];
                        ++histograms[channel * 256 + source.data[addOffset + channel]];
                    }
                }
            }
        }
        return output;
    }

    static surfaceBlur(source, width, height, values) {
        const radius = Math.max(1, Math.round(values.radius));
        const threshold = values.threshold / 100 * 255;
        const output = new ImageData(width, height);
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
            const offset = (y * width + x) * 4;
            const centers = [source.data[offset], source.data[offset + 1],
                source.data[offset + 2], source.data[offset + 3]];
            const totals = [0, 0, 0, 0];
            const weightTotals = [0, 0, 0, 0];
            for (let dy = -radius; dy <= radius; ++dy) {
                const sy = Math.max(0, Math.min(height - 1, y + dy));
                for (let dx = -radius; dx <= radius; ++dx) {
                    const sx = Math.max(0, Math.min(width - 1, x + dx));
                    const sampleOffset = (sy * width + sx) * 4;
                    for (let channel = 0; channel < 4; ++channel) {
                        const sample = source.data[sampleOffset + channel];
                        const center = centers[channel];
                    const difference = Math.abs(sample - center);
                    if (difference <= threshold) {
                        const weight = 1 - difference / Math.max(1, threshold);
                            totals[channel] += sample * weight;
                            weightTotals[channel] += weight;
                        }
                    }
                }
            }
            for (let channel = 0; channel < 4; ++channel) {
                output.data[offset + channel] = weightTotals[channel]
                    ? totals[channel] / weightTotals[channel] : centers[channel];
            }
        }
        }
        return output;
    }

    static reduceNoise(source, width, height, values) {
        const filtered = this.surfaceBlur(source, width, height,
            {radius: values.radius, threshold: Math.max(1, values.strength * 100)});
        const output = new ImageData(width, height);
        for (let i = 0; i < source.data.length; ++i) {
            output.data[i] = source.data[i] + (filtered.data[i] - source.data[i]) * values.strength;
        }
        return output;
    }

    static sketchBlur(source, width, height, values) {
        const percentile = this.percentileBlur(source, width, height, values.radius, values.percentile);
        return this.gaussianBlur(percentile, width, height, values.smoothness, 0);
    }

    static convolve(source, width, height, kernel, bias = 0) {
        const output = new ImageData(width, height);
        const size = Math.sqrt(kernel.length);
        const radius = Math.floor(size / 2);
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
            const destination = (y * width + x) * 4;
            const totals = [0, 0, 0];
            for (let ky = 0; ky < size; ++ky) {
                const sy = Math.max(0, Math.min(height - 1, y + ky - radius));
                for (let kx = 0; kx < size; ++kx) {
                    const sx = Math.max(0, Math.min(width - 1, x + kx - radius));
                    const sampleOffset = (sy * width + sx) * 4;
                    const weight = kernel[ky * size + kx];
                    totals[0] += source.data[sampleOffset] * weight;
                    totals[1] += source.data[sampleOffset + 1] * weight;
                    totals[2] += source.data[sampleOffset + 2] * weight;
                }
            }
            output.data[destination] = totals[0] + bias;
            output.data[destination + 1] = totals[1] + bias;
            output.data[destination + 2] = totals[2] + bias;
            output.data[destination + 3] = source.data[destination + 3];
        }
        }
        return output;
    }

    static distort(source, width, height, amount, mapper) {
        const centerX = (width - 1) / 2;
        const centerY = (height - 1) / 2;
        const radius = Math.hypot(centerX, centerY);
        return this.mapImage(source, width, height, (x, y, output) => {
            const mapped = mapper(x - centerX, y - centerY, radius, amount);
            output[0] = mapped[0] + centerX;
            output[1] = mapped[1] + centerY;
        });
    }

    static dents(source, width, height, values) {
        const scale = Math.max(.1, values.scale);
        const angle = values.angle * Math.PI / 180;
        const cosine = Math.cos(angle), sine = Math.sin(angle);
        const refraction = values.refraction / 25;
        const octaves = Math.max(1, Math.round(1 + values.detail / 20));
        const noiseAt = (x, y) => {
            let sum = 0, amplitude = 1, normalization = 0, frequency = 1 / scale;
            for (let octave = 0; octave < octaves; ++octave) {
                sum += this.perlin(x * frequency, y * frequency, values.seed + octave) * amplitude;
                normalization += amplitude;
                frequency *= 2;
                amplitude *= .5 + values.turbulence / 200;
            }
            return sum / normalization;
        };
        return this.mapImage(source, width, height, (x, y, output) => {
            const rx = x * cosine - y * sine, ry = x * sine + y * cosine;
            const dx = noiseAt(rx + .5, ry) - noiseAt(rx - .5, ry);
            const dy = noiseAt(rx, ry + .5) - noiseAt(rx, ry - .5);
            output[0] = x + (dx * cosine + dy * sine) * refraction;
            output[1] = y + (-dx * sine + dy * cosine) * refraction;
        });
    }

    static pixelate(source, width, height, cellSize) {
        const cell = Math.max(1, Math.round(cellSize));
        const output = new ImageData(width, height);
        for (let top = 0; top < height; top += cell) {
            for (let left = 0; left < width; left += cell) {
            const right = Math.min(width, left + cell), bottom = Math.min(height, top + cell);
            const totals = [0, 0, 0, 0];
            let count = 0;
            for (let y = top; y < bottom; ++y) {
                for (let x = left; x < right; ++x) {
                const offset = (y * width + x) * 4;
                for (let channel = 0; channel < 4; ++channel) {
                    totals[channel] += source.data[offset + channel];
                }
                ++count;
            }
            }
            for (let y = top; y < bottom; ++y) {
                for (let x = left; x < right; ++x) {
                const offset = (y * width + x) * 4;
                for (let channel = 0; channel < 4; ++channel) {
                    output.data[offset + channel] = totals[channel] / count;
                }
            }
            }
        }
        }
        return output;
    }

    static quantize(source, width, height, values) {
        const histogram = new Map();
        for (let offset = 0; offset < source.data.length; offset += 4) {
            if (source.data[offset + 3] < values.alphaThreshold) {
                continue;
            }
            const key = (source.data[offset] >> 3) << 10 | (source.data[offset + 1] >> 3) << 5 | source.data[offset + 2] >> 3;
            const entry = histogram.get(key);
            if (entry) {
                ++entry.count;
                entry.r += source.data[offset]; entry.g += source.data[offset + 1]; entry.b += source.data[offset + 2];
            } else {
                histogram.set(key, {count: 1, r: source.data[offset], g: source.data[offset + 1], b: source.data[offset + 2]});
            }
        }
        const colors = [...histogram.values()].map(entry => ({
            count: entry.count, r: entry.r / entry.count, g: entry.g / entry.count, b: entry.b / entry.count
        }));
        if (colors.length === 0) {
            return new ImageData(new Uint8ClampedArray(source.data), width, height);
        }
        const boxes = [colors];
        const bounds = box => {
            let minR=255,minG=255,minB=255,maxR=0,maxG=0,maxB=0,total=0;
            for (const color of box) {
                minR=Math.min(minR,color.r); minG=Math.min(minG,color.g); minB=Math.min(minB,color.b);
                maxR=Math.max(maxR,color.r); maxG=Math.max(maxG,color.g); maxB=Math.max(maxB,color.b); total+=color.count;
            }
            return {ranges:[maxR-minR,maxG-minG,maxB-minB],total};
        };
        while (boxes.length < values.colors) {
            let splitIndex = -1, splitScore = -1, splitBounds = null;
            for (let i=0;i<boxes.length;++i) {
                if (boxes[i].length < 2) {
                    continue;
                }
                const boxBounds=bounds(boxes[i]);
                const score=Math.max(...boxBounds.ranges)*boxBounds.total;
                if(score>splitScore){splitIndex=i;splitScore=score;splitBounds=boxBounds;}
            }
            if(splitIndex<0) {
                break;
            }
            const box=boxes.splice(splitIndex,1)[0];
            const channel=splitBounds.ranges.indexOf(Math.max(...splitBounds.ranges));
            const keys=["r","g","b"];
            box.sort((a,b)=>a[keys[channel]]-b[keys[channel]]);
            let cumulative=0, cut=1;
            for(;cut<box.length;++cut){cumulative+=box[cut-1].count;if(cumulative>=splitBounds.total/2) {
                break;
            }}
            boxes.push(box.slice(0,cut),box.slice(cut));
        }
        const palette=boxes.map(box=>{
            let count=0,r=0,g=0,b=0;
            for(const color of box){count+=color.count;r+=color.r*color.count;g+=color.g*color.count;b+=color.b*color.count;}
            return [r/count,g/count,b/count];
        });
        const output = new ImageData(new Uint8ClampedArray(source.data), width, height);
        const errors = new Float32Array(source.data.length);
        const dither = values.dithering / 8;
        for(let y=0;y<height;++y) {
            for(let x=0;x<width;++x){
            const offset=(y*width+x)*4;
            if(source.data[offset+3]<values.alphaThreshold){output.data[offset+3]=0;continue;}
            const rgb=[0,1,2].map(c=>Math.max(0,Math.min(255,source.data[offset+c]+errors[offset+c])));
            let nearest=palette[0],distance=Infinity;
            for(const color of palette){const d=(rgb[0]-color[0])**2+(rgb[1]-color[1])**2+(rgb[2]-color[2])**2;if(d<distance){distance=d;nearest=color;}}
            for(let c=0;c<3;++c){
                output.data[offset+c]=nearest[c];
                const error=(rgb[c]-nearest[c])*dither;
                if(x+1<width) {
                    errors[offset+4+c]+=error*7/16;
                }
                if(y+1<height){if(x>0) {
                    errors[offset+(width-1)*4+c]+=error*3/16;
                }errors[offset+width*4+c]+=error*5/16;if(x+1<width) {
                    errors[offset+(width+1)*4+c]+=error/16;
                }}
            }
        }
        }
        return output;
    }

    static hash32(value) {
        let state = (Math.imul(value >>> 0, 747796405) + 2891336453) >>> 0;
        const word = Math.imul(((state >>> ((state >>> 28) + 4)) ^ state) >>> 0, 277803737) >>> 0;
        return ((word >>> 22) ^ word) >>> 0;
    }

    static coordinateRandom(seed, x, y, stream = 0) {
        let value = this.hash32(seed ^ stream);
        value = (Math.imul(value, 33) ^ this.hash32(x)) >>> 0;
        value = (Math.imul(value, 33) ^ this.hash32(y)) >>> 0;
        return this.hash32(value) / 4294967296;
    }

    static crystalize(source, width, height, values) {
        const cell = Math.max(2, values.cell);
        const seed = values.seed | 0;
        return this.mapImage(source, width, height, (x, y, output) => {
            const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
            let bestDistance = Infinity, bestX = x, bestY = y;
            for (let oy = -1; oy <= 1; ++oy) {
                for (let ox = -1; ox <= 1; ++ox) {
                const gx = cx + ox, gy = cy + oy;
                const fx = (gx + this.coordinateRandom(seed, gx, gy, 0x51ed)) * cell + .5;
                const fy = (gy + this.coordinateRandom(seed, gx, gy, 0xa7f3)) * cell + .5;
                const distance = (fx - x) ** 2 + (fy - y) ** 2;
                if (distance < bestDistance) {
                    bestDistance = distance;
                    bestX = fx;
                    bestY = fy;
                }
            }
            }
            output[0] = bestX;
            output[1] = bestY;
        });
    }

    static directionalBlur(source, width, height, distance, angle) {
        const output = new ImageData(width, height);
        const radians = angle * Math.PI / 180;
        const cosine = Math.cos(radians);
        const sine = Math.sin(radians);
        const samples = Math.min(31, Math.max(2, Math.round(distance) + 1));
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
            const offset = (y * width + x) * 4;
            const totals = [0, 0, 0, 0];
            for (let sample = 0; sample < samples; ++sample) {
                const delta = (sample / (samples - 1) - .5) * distance;
                const sx = Math.max(0, Math.min(width - 1, Math.round(x + cosine * delta)));
                const sy = Math.max(0, Math.min(height - 1, Math.round(y + sine * delta)));
                const sampleOffset = (sy * width + sx) * 4;
                totals[0] += source.data[sampleOffset];
                totals[1] += source.data[sampleOffset + 1];
                totals[2] += source.data[sampleOffset + 2];
                totals[3] += source.data[sampleOffset + 3];
            }
            for (let channel = 0; channel < 4; ++channel) {
                output.data[offset + channel] = totals[channel] / samples;
            }
        }
        }
        return output;
    }

    static radialBlur(source, width, height, values) {
        const centerX = width / 2 + values.centerX / 200 * width;
        const centerY = height / 2 + values.centerY / 200 * height;
        const radians = values.angle * Math.PI / 180;
        const samples = 12;
        const cosines = new Float64Array(samples);
        const sines = new Float64Array(samples);
        for (let sample = 0; sample < samples; ++sample) {
            const angle = radians * (sample / (samples - 1) - .5);
            cosines[sample] = Math.cos(angle);
            sines[sample] = Math.sin(angle);
        }
        return this.averageMapped(source, width, height, (x, y, sample, output) => {
            const dx = x - centerX, dy = y - centerY;
            output[0] = centerX + dx * cosines[sample] - dy * sines[sample];
            output[1] = centerY + dx * sines[sample] + dy * cosines[sample];
        }, samples);
    }

    static zoomBlur(source, width, height, values) {
        const centerX = width / 2 + values.centerX / 200 * width;
        const centerY = height / 2 + values.centerY / 200 * height;
        const samples = 12;
        const scales = Array.from({length: samples}, (_, sample) =>
            1 / (1 + values.amount / 100 * sample / (samples - 1)));
        return this.averageMapped(source, width, height, (x, y, sample, output) => {
            output[0] = centerX + (x - centerX) * scales[sample];
            output[1] = centerY + (y - centerY) * scales[sample];
        }, samples);
    }

    static averageMapped(source, width, height, mapper, samples) {
        const output = new ImageData(width, height);
        const mapped = [0, 0];
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
            const offset = (y * width + x) * 4;
            const totals = [0, 0, 0, 0];
            for (let sample = 0; sample < samples; ++sample) {
                mapper(x, y, sample, mapped);
                const sx = Math.max(0, Math.min(width - 1, Math.round(mapped[0])));
                const sy = Math.max(0, Math.min(height - 1, Math.round(mapped[1])));
                const sampleOffset = (sy * width + sx) * 4;
                totals[0] += source.data[sampleOffset];
                totals[1] += source.data[sampleOffset + 1];
                totals[2] += source.data[sampleOffset + 2];
                totals[3] += source.data[sampleOffset + 3];
            }
            for (let channel = 0; channel < 4; ++channel) {
                output.data[offset + channel] = totals[channel] / samples;
            }
        }
        }
        return output;
    }

    static fragment(source, width, height, values) {
        const samples = Math.min(16, values.fragments);
        const radians = values.rotation * Math.PI / 180;
        const offsets = Array.from({length: samples}, (_, sample) => {
            const angle = radians + sample * Math.PI * 2 / samples;
            return [Math.cos(angle) * values.distance, Math.sin(angle) * values.distance];
        });
        return this.averageMapped(source, width, height, (x, y, sample, output) => {
            output[0] = x + offsets[sample][0];
            output[1] = y + offsets[sample][1];
        }, samples);
    }

    static tile(source, width, height, values) {
        const radians = values.rotation * Math.PI / 180;
        const cosine = Math.cos(radians), sine = Math.sin(radians), size = values.tile;
        return this.mapImage(source, width, height, (x, y, output) => {
            let rx = x * cosine - y * sine;
            let ry = x * sine + y * cosine;
            const fold = coordinate => {
                let value = ((coordinate % (size * 2)) + size * 2) % (size * 2);
                if (value > size) {
                    value = size * 2 - value;
                }
                return value;
            };
            const bend = values.curvature / 200;
            rx += Math.sin(ry * Math.PI / size) * size * bend;
            ry += Math.sin(rx * Math.PI / size) * size * bend;
            output[0] = fold(rx);
            output[1] = fold(ry);
        });
    }

    static frostedGlass(source, width, height, values) {
        const minimum = Math.min(values.minRadius, values.maxRadius);
        const maximum = Math.max(values.minRadius, values.maxRadius);
        const exponent = Math.max(.01, values.diffusion);
        const minPow = Math.pow(minimum, exponent), maxPow = Math.pow(maximum, exponent);
        const samples = Math.max(1, values.smoothness | 0);
        return this.averageMapped(source, width, height, (x, y, sample, output) => {
            const angle = this.coordinateRandom(values.seed, x, y, sample * 2) * Math.PI * 2;
            const randomRadius = this.coordinateRandom(values.seed, x, y, sample * 2 + 1);
            const radius = Math.pow(minPow + randomRadius * (maxPow - minPow), 1 / exponent);
            output[0] = x + Math.cos(angle) * radius;
            output[1] = y + Math.sin(angle) * radius;
        }, samples);
    }

    static addNoise(source, width, height, values) {
        const output = new ImageData(new Uint8ClampedArray(source.data), width, height);
        const deviation = values.intensity * 1.275;
        const saturation = values.saturation / 100;
        const coverage = Utility.clamp(Number(values.coverage), 0, 100) / 100;
        if (deviation <= 0 || coverage <= 0) {
            return output;
        }

        // The effect visits every pixel in a fixed order, so a seeded stream is
        // deterministic without recalculating seven coordinate hashes per
        // pixel. A reusable Box-Muller table preserves the normal distribution
        // without evaluating logarithms and trigonometry for every pixel.
        const random = this.randomState(values.seed);
        const gaussian = this.getGaussianNoiseTable();
        const sourceData = source.data;
        const outputData = output.data;
        const fullCoverage = coverage >= 1;
        const coverageThreshold = coverage * 4294967296;
        for (let offset = 0; offset < sourceData.length; offset += 4) {
            if (!fullCoverage && random.nextUint32() >= coverageThreshold) {
                continue;
            }

            const redNoise = gaussian[random.nextUint32() & 0xffff];
            const greenNoise = gaussian[random.nextUint32() & 0xffff];
            const blueNoise = gaussian[random.nextUint32() & 0xffff];
            const luminance = redNoise * .299 + greenNoise * .587 + blueNoise * .114;

            outputData[offset] = sourceData[offset]
                + (luminance + (redNoise - luminance) * saturation) * deviation;
            outputData[offset + 1] = sourceData[offset + 1]
                + (luminance + (greenNoise - luminance) * saturation) * deviation;
            outputData[offset + 2] = sourceData[offset + 2]
                + (luminance + (blueNoise - luminance) * saturation) * deviation;
        }
        return output;
    }

    static sharpen(source, width, height, amount, threshold = 0) {
        const blurred = this.gaussianBlur(source, width, height, Math.max(.1, amount), 0);
        const output = new ImageData(width, height);
        const strength = amount / 2;
        for (let offset = 0; offset < source.data.length; ++offset) {
            const difference = source.data[offset] - blurred.data[offset];
            output.data[offset] = Math.abs(difference) / 255 < threshold
                ? source.data[offset]
                : source.data[offset] + difference * strength;
        }
        return output;
    }

    static glow(source, width, height, values) {
        const blurred = this.boxBlur(source, width, height, values.radius);
        const output = new ImageData(width, height);
        const contrast = 1 + values.contrast / 100;
        for (let offset = 0; offset < source.data.length; offset += 4) {
            for (let channel = 0; channel < 3; ++channel) {
                const screen = 255 - (255 - source.data[offset + channel]) * (255 - blurred.data[offset + channel]) / 255;
                output.data[offset + channel] = (screen - 127.5) * contrast + 127.5 + values.brightness;
            }
            output.data[offset + 3] = source.data[offset + 3];
        }
        return output;
    }

    static softenPortrait(source, width, height, values) {
        const output = this.boxBlur(source, width, height, values.softness);
        for (let offset = 0; offset < output.data.length; offset += 4) {
            output.data[offset] += values.lighting + values.warmth;
            output.data[offset + 1] += values.lighting;
            output.data[offset + 2] += values.lighting - values.warmth;
        }
        return output;
    }

    static rotate(source, width, height, angle) {
        const centerX = (width - 1) / 2, centerY = (height - 1) / 2;
        const radians = -angle * Math.PI / 180, cosine = Math.cos(radians), sine = Math.sin(radians);
        return this.mapImage(source, width, height, (x, y, output) => {
            const dx = x - centerX, dy = y - centerY;
            output[0] = centerX + dx * cosine - dy * sine;
            output[1] = centerY + dx * sine + dy * cosine;
        });
    }

    static vignette(source, width, height, values) {
        const output = new ImageData(new Uint8ClampedArray(source.data), width, height);
        const cx = width / 2, cy = height / 2;
        const maximum = Math.hypot(cx, cy) * values.radius;
        const start = maximum * .25;
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
            const amount = this.clamp01((Math.hypot(x - cx, y - cy) - start) / Math.max(1, maximum - start))
                * values.strength;
            const offset = (y * width + x) * 4;
            for (let channel = 0; channel < 3; ++channel) {
                output.data[offset + channel] = source.data[offset + channel] * (1 - amount);
            }
        }
        }
        return output;
    }

    // Vignette+ plugin. All geometry is in image pixels and framed by the
    // selection bounds (the whole image when nothing is selected): the
    // vignette center is the bounds center shifted by Center * half the bounds
    // size, the clear radius is half the longer bounds side times Radius, and
    // the outer radius is the distance from the bounds center to the bounds'
    // bottom right corner times (1 + Radius). The distance uses whole-pixel
    // offsets from the center (truncated). Beyond the outer radius the color
    // is laid over the pixel at its alpha; between the radii the alpha ramps
    // with (1 - cos(pi * t)) / 2. The color is blended with Paint.NET's normal
    // blend (source over). Pixels outside the selection are restored by
    // maskResult().
    static vignettePlus(source, width, height, values, mask) {
        const bounds = PluginPixels.selectionBounds(mask, width, height);
        const output = new ImageData(new Uint8ClampedArray(source.data), width, height);
        const data = output.data;
        const colorRed = parseInt(values.color.slice(1, 3), 16);
        const colorGreen = parseInt(values.color.slice(3, 5), 16);
        const colorBlue = parseInt(values.color.slice(5, 7), 16);
        const colorAlpha = values.alpha;
        const centerX = bounds.x + bounds.width * (1 + values.centerX) * .5;
        const centerY = bounds.y + bounds.height * (1 + values.centerY) * .5;
        const boundsCenterX = bounds.x + bounds.width * .5;
        const boundsCenterY = bounds.y + bounds.height * .5;
        const inner = Math.max(bounds.width, bounds.height) * .5 * values.radius;
        const outer = Math.hypot(bounds.x + bounds.width - boundsCenterX, bounds.y + bounds.height - boundsCenterY)
            * (1 + values.radius);
        const left = bounds.x;
        const right = bounds.x + bounds.width;
        const top = bounds.y;
        const bottom = bounds.y + bounds.height;

        for (let y = top; y < bottom; ++y) {
            const offsetY = Math.trunc(Math.abs(centerY - y));
            for (let x = left; x < right; ++x) {
                const offsetX = Math.trunc(Math.abs(centerX - x));
                const distance = Math.sqrt(offsetX * offsetX + offsetY * offsetY);
                let alpha;
                if (distance > outer) {
                    alpha = Math.trunc(255 * (colorAlpha / 255));
                } else if (distance >= inner) {
                    const ramp = (1 - Math.cos((distance - inner) / (outer - inner) * Math.PI)) / 2;
                    alpha = Math.trunc(255 * ramp * (colorAlpha / 255));
                } else {
                    continue;
                }
                if (alpha === 0) {
                    continue;
                }
                const offset = (y * width + x) * 4;
                const sourceAlpha = data[offset + 3];
                if (alpha === 255) {
                    data[offset] = colorRed;
                    data[offset + 1] = colorGreen;
                    data[offset + 2] = colorBlue;
                    data[offset + 3] = 255;
                    continue;
                }
                // Normal blend: the color (top) over the source pixel (bottom).
                let kept = sourceAlpha * (255 - alpha) + 128;
                kept = ((kept >> 8) + kept) >> 8;
                const total = kept + alpha;
                if (total === 0) {
                    continue;
                }
                data[offset] = Math.trunc((data[offset] * kept + colorRed * alpha) / total);
                data[offset + 1] = Math.trunc((data[offset + 1] * kept + colorGreen * alpha) / total);
                data[offset + 2] = Math.trunc((data[offset + 2] * kept + colorBlue * alpha) / total);
                data[offset + 3] = total;
            }
        }
        return output;
    }

    // Polygon / Stars plugin. The shape is framed by the selection bounds (the
    // whole image with no selection): the center is the bounds center (whole
    // pixels, integer halves), the radius is the smaller half-extent times
    // Size. Vertex i lies at angle (360 / vertices * i - Angle) degrees,
    // x = r cos + cx, y = r sin + cy, so Angle 90 puts vertex 0 straight up.
    // Each vertex is joined to the one `skip` steps on, with skip =
    // trunc((n - 0.5) / 2 * depth) + 1, lowered by one when it reaches
    // (n - 0.5) / 2: depth 0 draws the polygon, depth 1 the densest star.
    // Segments are stroked with round caps in the chosen opaque color over the
    // source. Anti-aliased strokes use the canvas; the non-anti-aliased
    // 1 pixel case is the plugin's own DrawThinLine, and wider aliased lines
    // light the pixels whose centers lie within half the width of the segment.
    // Pixels outside the selection are restored by maskResult().
    static polygonStars(source, width, height, values, mask) {
        const bounds = PluginPixels.selectionBounds(mask, width, height);
        const output = new ImageData(new Uint8ClampedArray(source.data), width, height);
        const vertices = values.vertices;
        const centerX = Math.trunc(bounds.width / 2) + bounds.x;
        const centerY = Math.trunc(bounds.height / 2) + bounds.y;
        const radius = Math.min(centerX - bounds.x, centerY - bounds.y) * values.size;
        const step = 360 / vertices;
        const limit = (vertices - .5) / 2;
        let skip = Math.trunc(limit * values.starDepth) + 1;
        if (skip >= limit) {
            --skip;
        }
        const color = [
            parseInt(values.color.slice(1, 3), 16),
            parseInt(values.color.slice(3, 5), 16),
            parseInt(values.color.slice(5, 7), 16)
        ];

        const segments = [];
        for (let i = 0; i < vertices; ++i) {
            const from = Math.PI * (step * i - values.angle) / 180;
            const to = Math.PI * (step * (i + skip) - values.angle) / 180;
            segments.push([
                radius * Math.cos(from) + centerX, radius * Math.sin(from) + centerY,
                radius * Math.cos(to) + centerX, radius * Math.sin(to) + centerY
            ]);
        }

        if (values.antiAlias) {
            const canvas = document.createElement("canvas");
            canvas.width = width;
            canvas.height = height;
            const context = canvas.getContext("2d");
            context.strokeStyle = "rgb(" + color.join(",") + ")";
            context.lineWidth = values.lineWidth;
            context.lineCap = "round";
            for (const [x1, y1, x2, y2] of segments) {
                context.beginPath();
                context.moveTo(x1, y1);
                context.lineTo(x2, y2);
                context.stroke();
            }
            const lines = context.getImageData(0, 0, width, height).data;
            const data = output.data;
            for (let offset = 0; offset < lines.length; offset += 4) {
                const alpha = lines[offset + 3];
                if (alpha === 0) {
                    continue;
                }
                // Source over: the stroke (top) over the source pixel.
                let kept = data[offset + 3] * (255 - alpha) + 128;
                kept = ((kept >> 8) + kept) >> 8;
                const total = kept + alpha;
                data[offset] = Math.trunc((data[offset] * kept + lines[offset] * alpha) / total);
                data[offset + 1] = Math.trunc((data[offset + 1] * kept + lines[offset + 1] * alpha) / total);
                data[offset + 2] = Math.trunc((data[offset + 2] * kept + lines[offset + 2] * alpha) / total);
                data[offset + 3] = total;
            }
            return output;
        }

        const plot = (x, y) => {
            if (x >= 0 && x < width && y >= 0 && y < height) {
                const offset = (y * width + x) * 4;
                output.data[offset] = color[0];
                output.data[offset + 1] = color[1];
                output.data[offset + 2] = color[2];
                output.data[offset + 3] = 255;
            }
        };
        for (const [x1, y1, x2, y2] of segments) {
            if (values.lineWidth === 1) {
                this.polygonThinLine(plot, Math.trunc(x1), Math.trunc(y1), Math.trunc(x2), Math.trunc(y2));
                continue;
            }
            const half = values.lineWidth / 2;
            const left = Math.max(0, Math.floor(Math.min(x1, x2) - half));
            const right = Math.min(width - 1, Math.ceil(Math.max(x1, x2) + half));
            const top = Math.max(0, Math.floor(Math.min(y1, y2) - half));
            const bottom = Math.min(height - 1, Math.ceil(Math.max(y1, y2) + half));
            const dx = x2 - x1;
            const dy = y2 - y1;
            const lengthSquared = dx * dx + dy * dy;
            for (let y = top; y <= bottom; ++y) {
                for (let x = left; x <= right; ++x) {
                    const along = lengthSquared === 0
                        ? 0
                        : Math.max(0, Math.min(1, ((x + .5 - x1) * dx + (y + .5 - y1) * dy) / lengthSquared));
                    if (Math.hypot(x + .5 - (x1 + dx * along), y + .5 - (y1 + dy * along)) <= half) {
                        plot(x, y);
                    }
                }
            }
        }
        return output;
    }

    // The plugin's DrawThinLine: steps along the longer axis one pixel at a
    // time (the first pixel at the start point, the rest rounded half up).
    static polygonThinLine(plot, x1, y1, x2, y2) {
        const dx = x2 - x1;
        const dy = y2 - y1;
        const longest = Math.abs(dx) > Math.abs(dy) ? dx : dy;
        if (longest < 0) {
            this.polygonThinLine(plot, x2, y2, x1, y1);
            return;
        }
        const stepX = dx / longest;
        const stepY = dy / longest;
        let x = x1;
        let y = y1;
        plot(Math.trunc(x), Math.trunc(y));
        for (let i = 1; i <= longest; ++i) {
            x += stepX;
            y += stepY;
            plot(Math.trunc(x + .5), Math.trunc(y + .5));
        }
    }

    // Dimensions plugin. The two positions are fractions of the selection
    // bounds (the whole image with no selection): pixel = round((v + 1) / 2 *
    // extent) + origin, rounded half to even like Math.Round. The arrow angle
    // comes from the unrounded float endpoints, the drawing from the rounded
    // ones. The plugin draws, on a cleared layer, a filled arrow head at each
    // end (a triangle 3 line widths long and 6 wide, tip on the endpoint,
    // pointing away from the line), optional tick bars (one line width wide,
    // from 3 line widths before the tip across to 6 line widths after it, in
    // the head's frame), the line, and the Label centered on the whole-pixel
    // midpoint in Arial at 3 line widths of points (4 line widths of pixels at
    // 96 dpi). The label is rotated along the line when Rotate Label is on
    // (it is not flipped, so reversed endpoints turn it upside down), and a
    // transparent stroke 3 line widths wide is cut around the glyphs first so
    // the line does not run through the text. The layer is then composited
    // over the source. Pixels outside the selection are restored by
    // maskResult().
    static dimensions(source, width, height, values, mask) {
        const bounds = PluginPixels.selectionBounds(mask, width, height);
        const output = new ImageData(new Uint8ClampedArray(source.data), width, height);
        const lineWidth = values.lineWidth;
        const toBounds = (fraction, origin, extent) => (fraction + 1) / 2 * extent + origin;

        // Float endpoints (angle only) and whole-pixel endpoints (drawing).
        const floatStartX = Math.fround(toBounds(values.startX, bounds.x, bounds.width));
        const floatStartY = Math.fround(toBounds(values.startY, bounds.y, bounds.height));
        const floatEndX = Math.fround(toBounds(values.endX, bounds.x, bounds.width));
        const floatEndY = Math.fround(toBounds(values.endY, bounds.y, bounds.height));
        const deltaX = Math.fround(floatEndX - floatStartX);
        const deltaY = Math.fround(floatEndY - floatStartY);
        let plugin = 0;
        if (deltaX !== 0 || deltaY !== 0) {
            plugin = Math.atan2(deltaX, deltaY) * 180 / Math.PI - 90;
        }
        // Matrix.RotateAt(-plugin): clockwise degrees in a y-down space,
        // which is also the direction of CanvasRenderingContext2D.rotate().
        const rotation = -plugin * Math.PI / 180;

        const x1 = this.roundHalfEven((values.startX + 1) / 2 * bounds.width) + bounds.x;
        const y1 = this.roundHalfEven((values.startY + 1) / 2 * bounds.height) + bounds.y;
        const x2 = this.roundHalfEven((values.endX + 1) / 2 * bounds.width) + bounds.x;
        const y2 = this.roundHalfEven((values.endY + 1) / 2 * bounds.height) + bounds.y;
        // C# integer division truncates toward zero.
        const labelX = Math.trunc((x1 + x2) / 2);
        const labelY = Math.trunc((y1 + y2) / 2);

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        context.fillStyle = values.color;
        context.strokeStyle = values.color;

        // Arrow heads, each drawn in a frame whose origin is its tip.
        const head = 3 * lineWidth;
        for (const [tipX, tipY, direction] of [[x1, y1, 1], [x2, y2, -1]]) {
            context.save();
            context.translate(tipX, tipY);
            context.rotate(rotation);
            context.beginPath();
            context.moveTo(0, 0);
            if (direction === 1) {
                context.lineTo(head, head);
                context.lineTo(head, -head);
            } else {
                context.lineTo(-head, -head);
                context.lineTo(-head, head);
            }
            context.closePath();
            if (values.ticks) {
                // Start: x in [-w, 0]; end: x in [0, w]; both y in [-3w, 6w].
                context.rect(direction === 1 ? -lineWidth : 0, -head, lineWidth, 2 * head * 1.5);
            }
            context.fill();
            context.restore();
        }

        // The line itself. The plugin's arrow-anchor caps end it inside the
        // heads; it is drawn here between the points where the head is one
        // line width wide, which is hidden under the heads.
        const length = Math.hypot(x2 - x1, y2 - y1);
        if (length > lineWidth) {
            const unitX = (x2 - x1) / length;
            const unitY = (y2 - y1) / length;
            context.lineWidth = lineWidth;
            context.lineCap = "butt";
            context.beginPath();
            context.moveTo(x1 + unitX * lineWidth / 2, y1 + unitY * lineWidth / 2);
            context.lineTo(x2 - unitX * lineWidth / 2, y2 - unitY * lineWidth / 2);
            context.stroke();
        }

        // Label.
        if (values.label !== "") {
            const emSize = 96 * (lineWidth * 3) / 72;
            context.save();
            context.translate(labelX, labelY);
            if (values.rotateLabel) {
                context.rotate(rotation);
            }
            context.font = emSize + "px Arial, Helvetica, sans-serif";
            context.textAlign = "center";
            context.textBaseline = "alphabetic";
            // GDI+ centers the line box (Arial: ascent .905 em, descent .212 em)
            // on the point, which puts the baseline .3465 em below it.
            const baseline = (.905 - (.905 + .212) / 2) * emSize;
            context.globalCompositeOperation = "destination-out";
            context.lineWidth = lineWidth * 3;
            context.lineJoin = "round";
            context.strokeStyle = "#000000";
            context.strokeText(values.label, 0, baseline);
            context.globalCompositeOperation = "source-over";
            context.fillText(values.label, 0, baseline);
            context.restore();
        }

        const lines = context.getImageData(0, 0, width, height).data;
        const data = output.data;
        for (let offset = 0; offset < lines.length; offset += 4) {
            const alpha = lines[offset + 3];
            if (alpha === 0) {
                continue;
            }
            // Source over: the drawing (top) over the source pixel.
            let kept = data[offset + 3] * (255 - alpha) + 128;
            kept = ((kept >> 8) + kept) >> 8;
            const total = kept + alpha;
            data[offset] = Math.trunc((data[offset] * kept + lines[offset] * alpha) / total);
            data[offset + 1] = Math.trunc((data[offset + 1] * kept + lines[offset + 1] * alpha) / total);
            data[offset + 2] = Math.trunc((data[offset + 2] * kept + lines[offset + 2] * alpha) / total);
            data[offset + 3] = total;
        }
        return output;
    }

    // Paste Alpha (BoltBait, v4.6) renderer. Only the alpha channel of the
    // layer changes; RGB is kept. `clip` is the clipboard image (an
    // ImageData) or null when the clipboard had none, which leaves the layer
    // unchanged (the action then commits nothing, see requireSource).
    //
    // Plugin rules kept, quirks included: the sample position of pixel
    // (x, y) is x' = ((placementX + 1) / 2 * clipHeight + x) * zoom and
    // y' = ((placementY + 1) / 2 * clipWidth + y) * zoom, so the offset on
    // x scales with the clipboard HEIGHT and the one on y with its WIDTH;
    // the offset is measured from the image origin, not the selection. The
    // sum is cast to single precision, multiplied by the single-precision
    // zoom, rounded half-to-even when nearest neighbor sampling is on, and
    // read with a bilinear sample that wraps around the clipboard image.
    // The sample is desaturated (intensity (7471 B + 38470 G + 19595 R) >> 16
    // as Paint.NET's Desaturate); the new alpha is that gray (source "gray")
    // or the sample's alpha ("alpha"), inverted when asked (255 - a), then
    // merged with the pixel's alpha: replace, minimum, or multiply (Paint.NET
    // FastScaleByteByte: x = a * b + 128, ((x >> 8) + x) >> 8).
    //
    // Inferred, not decompiled (Paint.NET's own Surface code): the wrapped
    // bilinear sample uses exact float weights and blends colors by alpha.
    static pasteAlpha(source, width, height, values, clip, mask = null) {
        const output = new ImageData(new Uint8ClampedArray(source.data), width, height);
        if (clip === null || clip === undefined) {
            return output;
        }
        const offsetX = (values.placementX + 1) / 2 * clip.height;
        const offsetY = (values.placementY + 1) / 2 * clip.width;
        const zoom = Math.fround(values.zoom);
        const useGray = values.source === "gray";
        const sample = [0, 0, 0, 0];
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                const pixel = y * width + x;
                if (mask !== null && mask[pixel] === 0) {
                    continue;
                }
                let sampleX = Math.fround(Math.fround(offsetX + x) * zoom);
                let sampleY = Math.fround(Math.fround(offsetY + y) * zoom);
                if (values.nearest) {
                    sampleX = Math.fround(this.roundHalfEven(sampleX));
                    sampleY = Math.fround(this.roundHalfEven(sampleY));
                }
                this.bilinearSampleWrapped(clip, sampleX, sampleY, sample);
                let alpha = useGray
                    ? (7471 * sample[2] + 38470 * sample[1] + 19595 * sample[0]) >> 16
                    : sample[3];
                if (values.invert) {
                    alpha = 255 - alpha;
                }
                const offset = pixel * 4;
                const current = source.data[offset + 3];
                if (values.merge === "minimum") {
                    alpha = Math.min(alpha, current);
                } else if (values.merge === "multiply") {
                    const product = alpha * current + 128;
                    alpha = ((product >> 8) + product) >> 8;
                }
                output.data[offset + 3] = alpha;
            }
        }
        return output;
    }

    // Bilinear sample of an ImageData into out = [r, g, b, a] where the
    // image repeats in both directions (the neighbor past an edge is the
    // texel on the opposite edge). Colors are weighted by alpha.
    static bilinearSampleWrapped(image, x, y, out) {
        const width = image.width, height = image.height, data = image.data;
        const x0 = Math.floor(x), y0 = Math.floor(y);
        const fractionX = x - x0, fractionY = y - y0;
        let alpha = 0, red = 0, green = 0, blue = 0;
        for (let corner = 0; corner < 4; ++corner) {
            const weightX = (corner & 1) === 0 ? 1 - fractionX : fractionX;
            const weightY = (corner & 2) === 0 ? 1 - fractionY : fractionY;
            const weight = weightX * weightY;
            if (weight === 0) {
                continue;
            }
            const texelX = (((x0 + (corner & 1)) % width) + width) % width;
            const texelY = (((y0 + (corner >> 1)) % height) + height) % height;
            const offset = (texelY * width + texelX) * 4;
            const texelAlpha = data[offset + 3] * weight;
            alpha += texelAlpha;
            red += data[offset] * texelAlpha;
            green += data[offset + 1] * texelAlpha;
            blue += data[offset + 2] * texelAlpha;
        }
        if (alpha === 0) {
            out[0] = out[1] = out[2] = out[3] = 0;
            return;
        }
        out[0] = Math.round(red / alpha);
        out[1] = Math.round(green / alpha);
        out[2] = Math.round(blue / alpha);
        out[3] = Math.round(alpha);
    }

    // Fill From Clipboard (BoltBait, v4.7) tiling renderer. It only maps
    // pixels; the clipboard image comes in as `tile` (an ImageData, or null
    // when the clipboard had no image: the plugin then copies the source).
    //
    // Plugin rules kept: the anchor is (placement + 1) / 2 of the SELECTION
    // BOUNDS' width and height measured from the image origin (not from the
    // selection's top-left corner); the sample position is
    // (pixel - anchor) / zoom in single precision; nearest neighbor rounds it
    // half-to-even; "One copy only" uses the plain bilinear sample (nothing
    // outside the copy: transparent), the tiling modes wrap the position into
    // the tile, mirror every odd copy (x: vertical mirror, y: horizontal
    // mirror, both) and use the clamped bilinear sample. The selection only
    // limits the written pixels (maskResult), so the pixels are computed
    // inside the selection bounds.
    //
    // Inferred, not decompiled (Paint.NET's own Surface code): the bilinear
    // sample here uses exact float weights, treats texels outside the tile
    // as transparent in single mode and replicates the edge texel in the
    // clamped mode, and blends colors by alpha.
    static fillFromClipboard(source, width, height, values, mask, tile) {
        const output = new ImageData(new Uint8ClampedArray(source.data), width, height);
        if (tile === null || tile === undefined) {
            return output;
        }
        let left = 0, top = 0, right = width, bottom = height;
        if (mask) {
            left = width;
            top = height;
            right = 0;
            bottom = 0;
            for (let pixel = 0; pixel < mask.length; ++pixel) {
                if (mask[pixel] !== 0) {
                    const x = pixel % width, y = Math.floor(pixel / width);
                    left = Math.min(left, x);
                    top = Math.min(top, y);
                    right = Math.max(right, x + 1);
                    bottom = Math.max(bottom, y + 1);
                }
            }
        }
        const selectionWidth = right - left;
        const selectionHeight = bottom - top;
        const anchorX = Math.fround((values.placementX + 1) / 2);
        const anchorY = Math.fround((values.placementY + 1) / 2);
        const scale = Math.fround(1 / values.zoom);
        const mode = ["single", "tile", "mirrorVertical", "mirrorHorizontal", "mirrorBoth"]
            .indexOf(values.tiling);
        const mirrorX = mode === 2 || mode === 4;
        const mirrorY = mode === 3 || mode === 4;
        const out = [0, 0, 0, 0];
        for (let y = top; y < bottom; ++y) {
            for (let x = left; x < right; ++x) {
                let sampleX = Math.fround(Math.fround(x - Math.fround(anchorX * selectionWidth)) * scale);
                let sampleY = Math.fround(Math.fround(y - Math.fround(anchorY * selectionHeight)) * scale);
                if (values.nearest) {
                    sampleX = Math.fround(this.roundHalfEven(sampleX));
                    sampleY = Math.fround(this.roundHalfEven(sampleY));
                }
                if (mode > 0) {
                    const copyX = Math.floor(Math.fround(sampleX / tile.width));
                    const copyY = Math.floor(Math.fround(sampleY / tile.height));
                    sampleX = Math.fround(sampleX - copyX * tile.width);
                    sampleY = Math.fround(sampleY - copyY * tile.height);
                    if (mirrorX && copyX % 2 !== 0) {
                        sampleX = Math.fround(tile.width - (sampleX + 1));
                    }
                    if (mirrorY && copyY % 2 !== 0) {
                        sampleY = Math.fround(tile.height - (sampleY + 1));
                    }
                }
                this.bilinearSample(tile, sampleX, sampleY, mode > 0, out);
                const offset = (y * width + x) * 4;
                output.data[offset] = out[0];
                output.data[offset + 1] = out[1];
                output.data[offset + 2] = out[2];
                output.data[offset + 3] = out[3];
            }
        }
        return output;
    }

    // Bilinear sample of an ImageData into out = [r, g, b, a]. clamped: the
    // position and the neighbor texels stay inside the image (edge texels are
    // repeated); otherwise texels outside the image are transparent. Colors
    // are weighted by alpha so transparent texels do not bleed their color.
    static bilinearSample(image, x, y, clamped, out) {
        const width = image.width, height = image.height, data = image.data;
        if (clamped) {
            x = Math.max(0, Math.min(width - 1, x));
            y = Math.max(0, Math.min(height - 1, y));
        }
        const x0 = Math.floor(x), y0 = Math.floor(y);
        const fractionX = x - x0, fractionY = y - y0;
        let alpha = 0, red = 0, green = 0, blue = 0;
        for (let corner = 0; corner < 4; ++corner) {
            const weightX = (corner & 1) === 0 ? 1 - fractionX : fractionX;
            const weightY = (corner & 2) === 0 ? 1 - fractionY : fractionY;
            const weight = weightX * weightY;
            if (weight === 0) {
                continue;
            }
            let texelX = x0 + (corner & 1), texelY = y0 + (corner >> 1);
            if (clamped) {
                texelX = Math.min(texelX, width - 1);
                texelY = Math.min(texelY, height - 1);
            } else if (texelX < 0 || texelY < 0 || texelX >= width || texelY >= height) {
                continue;
            }
            const offset = (texelY * width + texelX) * 4;
            const texelAlpha = data[offset + 3] * weight;
            alpha += texelAlpha;
            red += data[offset] * texelAlpha;
            green += data[offset + 1] * texelAlpha;
            blue += data[offset + 2] * texelAlpha;
        }
        if (alpha === 0) {
            out[0] = out[1] = out[2] = out[3] = 0;
            return;
        }
        out[0] = Math.round(red / alpha);
        out[1] = Math.round(green / alpha);
        out[2] = Math.round(blue / alpha);
        out[3] = Math.round(alpha);
    }

    // Math.Round(double): halves go to the even neighbor.
    static roundHalfEven(value) {
        const floor = Math.floor(value);
        const fraction = value - floor;
        if (fraction < .5) {
            return floor;
        }
        if (fraction > .5) {
            return floor + 1;
        }
        return floor % 2 === 0 ? floor : floor + 1;
    }

    // Fixed en-US month and weekday names (the plugin formats with the
    // machine's culture; the port pins it so a render is repeatable).
    static calendarMonthNames() {
        return ["January", "February", "March", "April", "May", "June", "July",
            "August", "September", "October", "November", "December"];
    }

    static calendarDayNames() {
        return ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    }

    // Calendar plugin render path. All geometry is in whole pixels from the
    // selection bounds (the whole image with no selection), with C# integer
    // division and (int) casts as Math.trunc:
    //   cellWidth  = (boundsWidth - 4 line) / 7 (7 columns, starting 1 line in)
    //   rowHeight  = (boundsHeight - 4 line - 2 text) / 6 (6 week rows)
    // where "text" is the line height of the Arial font (GDI+ MeasureString
    // height, 2355/2048 em: ascent 1854 + descent 434 + line gap 67 design
    // units) and the font size is in points (96 dpi: em = pt * 96 / 72). The
    // plugin draws, in black, the bold "<Month> <year>" title centered on the
    // bounds, a frame (square line caps) below it, a divider under the weekday
    // names, optional vertical and horizontal dividers, the seven weekday
    // names centered in their columns and 42 day numbers (6 weeks from the
    // first day of the week on or before the 1st). Days of other months are
    // black at alpha 64, or not drawn without "Show surrounding days"; with
    // "Show weekends in Red" Saturday and Sunday labels and numbers are red.
    // Day numbers sit against the right edge of their cell (the cell edge
    // minus the measured text width) or, with "Days align left", 5 pixels
    // from its left edge. The drawing is composited over the source and
    // pixels outside the selection are restored by maskResult().
    // GDI+ MeasureString pads the text by 1/6 em on each side and DrawString
    // starts the glyphs after the left padding; that padding is inferred, not
    // measured here (no GDI+ available).
    static calendar(source, width, height, values, mask) {
        const bounds = PluginPixels.selectionBounds(mask, width, height);
        const output = new ImageData(new Uint8ClampedArray(source.data), width, height);
        const lineWidth = values.lineWidth;
        const month = Number(values.month);
        const year = values.year;
        const day = 86400000;

        // Date of the first cell: the Sunday on or before the 1st, one day
        // later for Monday weeks (a week earlier when that skips the 1st).
        const first = new Date(Date.UTC(2000, 0, 1));
        first.setUTCFullYear(year, month, 1);
        let start = first.getTime() - first.getUTCDay() * day;
        if (values.mondayStart) {
            start += day;
            if (new Date(start).getUTCDate() === 2) {
                start -= 7 * day;
            }
        }
        const dateAt = offset => new Date(start + offset * day);

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        context.beginPath();
        context.rect(bounds.x, bounds.y, bounds.width, bounds.height);
        context.clip();

        const emSize = values.fontSize * 96 / 72;
        const regularFont = emSize + "px Arial, Helvetica, sans-serif";
        const boldFont = "bold " + regularFont;
        const textHeight = Math.fround(emSize * 2355 / 2048);
        const ascent = emSize * 1854 / 2048;
        const padding = emSize / 6;
        context.textBaseline = "alphabetic";
        context.fillStyle = "#000000";
        context.strokeStyle = "#000000";
        context.lineWidth = lineWidth;
        const textWidth = (text, font) => {
            context.font = font;
            return context.measureText(text).width + padding * 2;
        };
        // DrawString at (x, y): y is the top of the line box.
        const drawText = (text, font, x, y, centered, style) => {
            context.font = font;
            context.fillStyle = style;
            context.textAlign = centered ? "center" : "left";
            context.fillText(text, centered ? x : x + padding, y + ascent);
        };
        const drawLine = (x1, y1, x2, y2, cap) => {
            context.lineCap = cap;
            context.beginPath();
            context.moveTo(x1, y1);
            context.lineTo(x2, y2);
            context.stroke();
        };

        const middle = Math.trunc(bounds.width / 2) + bounds.x;
        const cellWidth = Math.trunc((bounds.width - lineWidth * 4) / 7);
        const right = bounds.x + lineWidth + cellWidth * 7;
        let headerHeight = Math.trunc(textHeight) + lineWidth * 2;
        const rowHeight = Math.trunc((bounds.height - lineWidth * 4 - textHeight * 2) / 6);
        const bottom = Math.trunc(textHeight * 2 + lineWidth * 2 + bounds.y + rowHeight * 6);
        const left = bounds.x + lineWidth;
        const frameTop = Math.trunc(textHeight + lineWidth + bounds.y);

        // Title and frame.
        drawText(this.calendarMonthNames()[month] + " " + year, boldFont, middle, bounds.y, true, "#000000");
        drawLine(left, frameTop, right, frameTop, "square");
        drawLine(left, frameTop, left, bottom, "square");
        drawLine(right, frameTop, right, bottom, "square");
        drawLine(left, bottom, right, bottom, "square");
        drawLine(left, Math.trunc(textHeight * 2 + lineWidth * 2 + bounds.y), right,
            Math.trunc(textHeight * 2 + lineWidth * 2 + bounds.y), "butt");

        // Weekday names.
        const names = this.calendarDayNames();
        const weekendColor = alpha => "rgba(255, 0, 0, " + alpha / 255 + ")";
        for (let i = 0; i < 7; ++i) {
            const weekday = dateAt(i).getUTCDay();
            const name = values.shortDayLabels ? names[weekday].slice(0, 3) : names[weekday];
            const weekend = values.weekendsRed && (weekday === 0 || weekday === 6);
            drawText(name, regularFont, bounds.x + lineWidth + Math.trunc(cellWidth / 2) + cellWidth * i,
                headerHeight + bounds.y, true, weekend ? weekendColor(255) : "#000000");
        }

        if (values.verticalDividers) {
            for (let i = 1; i <= 6; ++i) {
                const x = lineWidth + cellWidth * i + bounds.x;
                drawLine(x, Math.trunc((textHeight + lineWidth) * 2 + bounds.y), x, bottom, "butt");
            }
        }
        if (values.horizontalDividers) {
            for (let i = 1; i <= 5; ++i) {
                const y = Math.trunc(textHeight * 2 + lineWidth * 2 + rowHeight * i + bounds.y);
                drawLine(left, y, right, y, "butt");
            }
        }

        // Day numbers.
        headerHeight *= 2;
        for (let j = 0; j < 42; ++j) {
            const date = dateAt(j);
            const weekday = date.getUTCDay();
            let alpha = values.showSurroundingDays ? 64 : 0;
            if (date.getUTCMonth() === month) {
                alpha = 255;
            }
            const style = values.weekendsRed && (weekday === 0 || weekday === 6)
                ? weekendColor(alpha) : "rgba(0, 0, 0, " + alpha / 255 + ")";
            const text = String(date.getUTCDate());
            const x = values.alignLeft
                ? bounds.x + cellWidth * (j % 7) + 5
                : bounds.x + cellWidth * (j % 7 + 1) - textWidth(text, regularFont);
            drawText(text, regularFont, x, rowHeight * Math.trunc(j / 7) + headerHeight + bounds.y, false, style);
        }

        this.compositeOver(output.data, context.getImageData(0, 0, width, height).data);
        return output;
    }

    // Chart or Graph plugin, Render: the chart image has the size of the
    // selection bounds (the whole image without a selection) and every
    // pixel of the selection takes the chart pixel at its offset from the
    // bounds' top left corner (EffectPlugin.Render). maskResult() limits it
    // to the selection shape. The chart settings are validated first, so any
    // stored value renders something.
    static chart(source, width, height, values, mask) {
        const bounds = PluginPixels.selectionBounds(mask, width, height);
        const output = new ImageData(new Uint8ClampedArray(source.data), width, height);
        if (bounds.width > 0 && bounds.height > 0) {
            const canvas = ChartRenderer.render(values, bounds.width, bounds.height);
            const chart = canvas.getContext("2d").getImageData(0, 0, bounds.width, bounds.height).data;
            for (let row = 0; row < bounds.height; ++row) {
                const from = row * bounds.width * 4;
                const to = ((bounds.y + row) * width + bounds.x) * 4;
                output.data.set(chart.subarray(from, from + bounds.width * 4), to);
            }
        }
        return output;
    }

    // The CSS font shorthand of the Outlined / Gradient text plugin: the
    // chosen family (a generic family stays unquoted) with Arial as the
    // fallback the plugin uses when a font cannot be created. The size is the
    // plugin's em size in pixels (DpiY * points / 72 with DpiY 96).
    static textFont(values) {
        const generic = ["sans-serif", "serif", "monospace"];
        const family = generic.includes(values.font)
            ? values.font
            : '"' + String(values.font).replace(/["\\]/g, "") + '"';
        return (values.italic ? "italic " : "") + (values.bold ? "bold " : "")
            + (values.fontSize * 96 / 72) + "px " + family + ", Arial, Helvetica, sans-serif";
    }

    // The layout of the plugin's text: the text path is centered on the middle
    // of the selection bounds (C# Math.Round, halves to even, of 0.5 * size +
    // origin), every line centered horizontally and the block of lines
    // centered vertically (StringAlignment.Center both ways). The line pitch
    // is the font's ascent + descent; GDI+ also adds the font's line gap,
    // which a canvas cannot report, so that part is not modelled. Returns the
    // lines with their baselines and the bounds of the glyph geometry (the
    // path bounds the gradient rectangle is taken from).
    static textLayout(context, text, font, centerX, centerY) {
        context.font = font;
        context.textAlign = "center";
        context.textBaseline = "alphabetic";
        const sample = context.measureText("Hg");
        const em = parseFloat(font.slice(font.search(/[\d.]+px/)));
        const ascent = sample.fontBoundingBoxAscent === undefined ? em * 0.905 : sample.fontBoundingBoxAscent;
        const descent = sample.fontBoundingBoxDescent === undefined ? em * 0.212 : sample.fontBoundingBoxDescent;
        const lines = text.split("\n");
        const pitch = ascent + descent;
        const top = centerY - pitch * lines.length / 2;
        let left = Infinity;
        let right = -Infinity;
        let upper = Infinity;
        let lower = -Infinity;
        const placed = lines.map((line, index) => {
            const baseline = top + index * pitch + ascent;
            const metrics = context.measureText(line);
            if (line.trim() !== "") {
                left = Math.min(left, centerX - metrics.actualBoundingBoxLeft);
                right = Math.max(right, centerX + metrics.actualBoundingBoxRight);
                upper = Math.min(upper, baseline - metrics.actualBoundingBoxAscent);
                lower = Math.max(lower, baseline + metrics.actualBoundingBoxDescent);
            }
            return {line, baseline};
        });
        if (left > right) {
            left = right = centerX;
            upper = lower = centerY;
        }
        return {lines: placed, bounds: {x: left, y: upper, width: right - left, height: lower - upper}};
    }

    // Outlined / Gradient text plugin render path. The source image is copied
    // and the text drawn over it, clipped to the selection bounds (the plugin
    // clips to the render rectangle, which lies inside the selection;
    // maskResult() then limits it to the selection's exact shape). Anti-
    // aliased, like SmoothingMode.AntiAlias. With Outline above 0 the path is
    // stroked first with a pen of that width (round joins, centered on the
    // glyph edge, opaque outline color) and then filled, so half the outline
    // shows outside the glyphs. The fill is a GDI+ LinearGradientBrush over
    // the rectangle (X - 1, Y - 1, (int)Width + 4, (int)Height + 4) of the
    // path bounds, from the primary to the secondary fill color (the primary
    // for both with Solid Fill). The brush modes use GDI+'s scalable angle:
    //   Vertical: top to bottom, Horizontal: left to right,
    //   Diagonal (ForwardDiagonal): upper left to lower right,
    //   Reverse Diagonal (BackwardDiagonal): upper right to lower left,
    // where the color fraction of a diagonal is (u + v) / 2 (u and v the
    // position across and down the rectangle, 0..1, reversed in u for the
    // reverse diagonal), so the other diagonal's corners get the middle color.
    static outlinedGradientText(source, width, height, values, mask) {
        const bounds = PluginPixels.selectionBounds(mask, width, height);
        const output = new ImageData(new Uint8ClampedArray(source.data), width, height);
        const text = String(values.text).replace(/\r\n?/g, "\n") === ""
            ? " " : String(values.text).replace(/\r\n?/g, "\n");
        const font = this.textFont(values);
        if (typeof document.fonts !== "undefined" && typeof document.fonts.load === "function") {
            // A font that has not been used yet loads in the background; the
            // render that triggered it uses the fallback.
            document.fonts.load(font, text).catch(() => {});
        }

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        context.beginPath();
        context.rect(bounds.x, bounds.y, bounds.width, bounds.height);
        context.clip();

        const centerX = this.roundHalfEven(0.5 * bounds.width + bounds.x);
        const centerY = this.roundHalfEven(0.5 * bounds.height + bounds.y);
        const layout = this.textLayout(context, text, font, centerX, centerY);

        if (values.outline > 0) {
            context.lineWidth = values.outline;
            context.lineJoin = "round";
            context.strokeStyle = values.outlineColor;
            for (const {line, baseline} of layout.lines) {
                context.strokeText(line, centerX, baseline);
            }
        }

        const box = {
            x: Math.trunc(layout.bounds.x) - 1,
            y: Math.trunc(layout.bounds.y) - 1,
            width: Math.trunc(layout.bounds.width) + 4,
            height: Math.trunc(layout.bounds.height) + 4
        };
        let style = values.fillColor;
        if (values.fill !== "solid") {
            // t = a * x + b * y + c with t = 0 at the start corner and 1 at the
            // opposite one; a canvas gradient from P0 to P0 + (a, b) / |(a, b)|^2.
            let start = {x: box.x, y: box.y};
            let a = 0;
            let b = 0;
            if (values.fill === "vertical") {
                b = 1 / box.height;
            } else if (values.fill === "horizontal") {
                a = 1 / box.width;
            } else if (values.fill === "diagonal") {
                a = 1 / (2 * box.width);
                b = 1 / (2 * box.height);
            } else {
                start = {x: box.x + box.width, y: box.y};
                a = -1 / (2 * box.width);
                b = 1 / (2 * box.height);
            }
            const scale = a * a + b * b;
            const gradient = context.createLinearGradient(
                start.x, start.y, start.x + a / scale, start.y + b / scale);
            gradient.addColorStop(0, values.fillColor);
            gradient.addColorStop(1, values.secondaryFillColor);
            style = gradient;
        }
        context.fillStyle = style;
        for (const {line, baseline} of layout.lines) {
            context.fillText(line, centerX, baseline);
        }

        this.compositeOver(output.data, context.getImageData(0, 0, width, height).data);
        return output;
    }

    // The dialog controls of Creative Text Pro, in the plugin's property order
    // with its defaults, ranges and enable rules (see the definition).
    static creativeTextProControls() {
        const textured = CreativeTextPreset.pairs(CreativeTextPreset.texturedIndices());
        const addColor = {key: "addColor", value: true};
        return [
            this.checkbox("object", "Apply to object instead of this text:", false),
            this.readOnlyWhen(this.text("text", "", "Enter text here", 32767, true), "object", true),
            this.readOnlyWhen(this.fontChoiceControl("font", "", "Arial"), "object", true),
            this.readOnlyWhen(this.range("fontSize", "", 10, 500, 108), "object", true),
            this.range("blur", "Lighting - Size / Direction", 0, 50, 4),
            this.range("angle", "", -180, 180, -45, .001),
            this.checkbox("soft", "Soft", false),
            this.select("variation", "Texture", "normal", CreativeTextPreset.choices()),
            this.readOnlyWhen(this.range("variationPct", "Amount:", 0, 100, 75), "variation", "normal"),
            this.readOnlyUnlessAny(this.checkbox("rotate", "Rotate texture 90°", false), textured),
            this.readOnlyUnlessAny(this.range("zoom", "Zoom:", .1, 1.25, 1, .01), textured),
            this.readOnlyUnlessAny(this.checkbox("addColor", "Add color", false),
                CreativeTextPreset.pairs(CreativeTextPreset.ADD_COLOR)),
            this.readOnlyUnlessAny(
                this.range("colorAdjust", "Color - Hue / Saturation Adjustment", -180, 180, 0, 1, {track: "hue-shift"}),
                [addColor, ...CreativeTextPreset.pairs(CreativeTextPreset.HUE_ENTRIES)]),
            this.readOnlyUnlessAny(
                this.range("satAdjust", "", 0, 200, 100, 1, {track: "saturation-adjustment"}),
                [addColor, ...CreativeTextPreset.pairs(CreativeTextPreset.SATURATION_ENTRIES)])
        ];
    }

    // Creative Text Pro (CreativeTextProEffectPlugin.cs PreRender and
    // Render). The pipeline of the plugin:
    //   1. mask: the text is drawn black, anti-aliased, with its origin at the
    //      top left of the selection bounds (DrawString at a point) on a
    //      transparent layer; its alpha is the output alpha. GDI+ indents the
    //      text by 1/6 em (the default StringFormat padding) and starts the
    //      first line's baseline an ascent below the origin; the line gap of
    //      the font is not available to a canvas, so the pitch is ascent +
    //      descent.
    //   2. object output: the source is desaturated and brightness / contrast
    //      are set to -100 / -100, which turns every color pixel into gray 27
    //      with its own alpha; that is composited over opaque white, and the
    //      source alpha becomes the output alpha.
    //   3. the white layer is blurred by the lighting size, an Unfocus (disc)
    //      blur, or a Gaussian blur with Soft.
    //   4. the blurred layer is embossed at the light angle (Paint.NET's
    //      Emboss: gray = 128 + sum of the 3x3 weights times the pixel
    //      intensity), which is the Normal surface.
    //   5. each pixel is written as that gray with the mask (or object) alpha;
    //      pixels without text become transparent. maskResult() then limits
    //      the result to the selection's exact shape.
    //   6. stage 2: the relief is combined with the Texture entry, the Add color
    //      step and the hue / saturation adjustment (CreativeTextSurface).
    static creativeTextPro(source, width, height, values, mask, acquired = null) {
        const bounds = PluginPixels.selectionBounds(mask, width, height);
        const object = Boolean(values.object);
        let alpha = null;
        let layer = null;
        if (object) {
            alpha = new Uint8ClampedArray(width * height);
            const gray = new Uint8ClampedArray(source.data.length);
            for (let pixel = 0; pixel < alpha.length; ++pixel) {
                alpha[pixel] = source.data[pixel * 4 + 3];
                gray.fill(27, pixel * 4, pixel * 4 + 3);
                gray[pixel * 4 + 3] = alpha[pixel];
            }
            layer = this.creativeTextLayer(gray, width, height);
        } else {
            const text = this.creativeTextCoverage(width, height, bounds, values);
            alpha = text.alpha;
            layer = this.creativeTextLayer(text.color, width, height);
        }
        const relief = this.creativeTextLighting(layer, width, height, values);
        return CreativeTextSurface.apply(relief, alpha, width, height, values, acquired);
    }

    // GDI+ pads the text of DrawString with a point origin by 1/6 em.
    static creativeTextIndent(fontPoints) {
        return fontPoints * 96 / 72 / 6;
    }

    // The text mask: coverage (0..255) of the text at the plugin's origin.
    // Returns the coverage and the matching straight-alpha layer colors.
    static creativeTextCoverage(width, height, bounds, values) {
        const normalized = String(values.text).replace(/\r\n?/g, "\n");
        const text = normalized === "" ? " " : normalized;
        const font = this.textFont({font: values.font, bold: false, italic: false, fontSize: values.fontSize});
        if (typeof document.fonts !== "undefined" && typeof document.fonts.load === "function") {
            // A font that has not been used yet loads in the background; the
            // render that triggered it uses the fallback family.
            document.fonts.load(font, text).catch(() => {});
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        context.font = font;
        context.textAlign = "left";
        context.textBaseline = "alphabetic";
        const em = values.fontSize * 96 / 72;
        const sample = context.measureText("Hg");
        const ascent = sample.fontBoundingBoxAscent === undefined ? em * 0.905 : sample.fontBoundingBoxAscent;
        const descent = sample.fontBoundingBoxDescent === undefined ? em * 0.212 : sample.fontBoundingBoxDescent;
        context.fillStyle = "#000000";
        text.split("\n").forEach((line, index) => {
            context.fillText(line, bounds.x + this.creativeTextIndent(values.fontSize),
                bounds.y + index * (ascent + descent) + ascent);
        });
        const data = context.getImageData(0, 0, width, height).data;
        const alpha = new Uint8ClampedArray(width * height);
        const color = new Uint8ClampedArray(data.length);
        for (let pixel = 0; pixel < alpha.length; ++pixel) {
            alpha[pixel] = data[pixel * 4 + 3];
            color[pixel * 4 + 3] = alpha[pixel];
        }
        return {alpha, color};
    }

    // The opaque layer the lighting works on: the straight-alpha colors laid
    // over opaque white (the plugin clears the text surface to white first).
    static creativeTextLayer(color, width, height) {
        const layer = new ImageData(width, height);
        layer.data.fill(255);
        this.compositeOver(layer.data, color);
        return layer;
    }

    // Blur (Unfocus disc blur, or Gaussian blur with Soft) and Emboss of the
    // layer; returns one gray byte per pixel. The emboss weights are
    // cos(r + k * 45 degrees) around the center pixel with r the light angle,
    // neighbours outside the image are skipped, and the sum is truncated
    // toward zero before 128 is added.
    static creativeTextLighting(layer, width, height, values) {
        const blur = Math.max(0, Math.round(Number(values.blur)));
        const blurred = values.soft
            ? this.gaussianBlur(layer, width, height, blur, 0)
            : this.discBlur(layer, width, height, blur, 0);
        const r = Number(values.angle) * 2 * Math.PI / 360;
        const step = Math.PI / 4;
        const weights = [
            Math.cos(r + step), Math.cos(r + 2 * step), Math.cos(r + 3 * step),
            Math.cos(r), 0, Math.cos(r + 4 * step),
            Math.cos(r - step), Math.cos(r - 2 * step), Math.cos(r - 3 * step)
        ];
        const data = blurred.data;
        const intensity = new Uint8Array(width * height);
        for (let pixel = 0; pixel < intensity.length; ++pixel) {
            const offset = pixel * 4;
            intensity[pixel] = (7471 * data[offset] + 38470 * data[offset + 1] + 19595 * data[offset + 2]) >> 16;
        }
        const relief = new Uint8ClampedArray(width * height);
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let sum = 0;
                for (let fy = 0; fy < 3; ++fy) {
                    const sy = y - 1 + fy;
                    if (sy >= 0 && sy < height) {
                        for (let fx = 0; fx < 3; ++fx) {
                            const sx = x - 1 + fx;
                            if (sx >= 0 && sx < width) {
                                sum += weights[fy * 3 + fx] * intensity[sy * width + sx];
                            }
                        }
                    }
                }
                relief[y * width + x] = Math.trunc(sum) + 128;
            }
        }
        return relief;
    }

    // The Meme Maker font: the plugin hard-codes "Impact" at the given size in
    // points (em = DpiY * points / 72 with DpiY 96). memeFontFamily may be set
    // to a CSS family list to replace Impact (the smoke probe pins a bundled
    // font, since Impact is not installed everywhere).
    static memeFont(points) {
        const family = typeof this.memeFontFamily === "string"
            ? this.memeFontFamily
            : 'Impact, Haettenschweiler, "Arial Narrow Bold", sans-serif';
        return (points * 96 / 72) + "px " + family;
    }

    // Lays out one Meme Maker caption the way GDI+ AddString does with a
    // point origin: line i starts at origin.y + i * pitch, its baseline lies
    // the font's ascent below that, and every line is centered on x or starts
    // at x. The pitch is ascent + descent (the font's line gap is not
    // available to a canvas). height is MeasureString's height: the line count
    // times the pitch, 0 for an empty string.
    static memeCaption(context, text, points, centered) {
        const font = this.memeFont(points);
        context.font = font;
        context.textAlign = centered ? "center" : "left";
        context.textBaseline = "alphabetic";
        const sample = context.measureText("Hg");
        const em = points * 96 / 72;
        const ascent = sample.fontBoundingBoxAscent === undefined ? em * 0.905 : sample.fontBoundingBoxAscent;
        const descent = sample.fontBoundingBoxDescent === undefined ? em * 0.212 : sample.fontBoundingBoxDescent;
        const lines = text === "" ? [] : text.split("\n");
        return {font, points, ascent, pitch: ascent + descent, lines, height: lines.length * (ascent + descent)};
    }

    // Meme Maker plugin render path. The captions are drawn on a copy of the
    // image, clipped to the selection bounds (the plugin clips to its render
    // rectangle; maskResult() then limits it to the selection's shape):
    //   - ALL CAPS upper-cases both captions;
    //   - the top caption's first line starts at the selection top and the
    //     bottom caption at (int)(bottom - its measured height), so a
    //     multi-line bottom caption grows upward; Centered puts the x origin
    //     at Width / 2 + Left (integer division) with every line centered on
    //     it, otherwise the lines start at Left;
    //   - each caption is stroked with a pen of size / 9 pixels (round joins)
    //     and then filled, so about size / 18 px of outline shows outside;
    //   - colors: outline black and fill white, swapped by Swap Colors; with
    //     Use Primary/Secondary Colors the outline is the primary and the fill
    //     the secondary palette color, swapped likewise;
    //   - Shadow: both captions are drawn black on a transparent layer at +3,+3
    //     with a pen of size / 8, blurred (Gaussian blur, radius 3), their
    //     alpha scaled by 0.4 and composited under the captions over the
    //     selection bounds.
    static memeMaker(source, width, height, values, mask) {
        const bounds = PluginPixels.selectionBounds(mask, width, height);
        const output = new ImageData(new Uint8ClampedArray(source.data), width, height);
        const prepare = text => {
            const normalized = String(text).replace(/\r\n?/g, "\n");
            return values.allCaps ? normalized.toUpperCase() : normalized;
        };
        const topText = prepare(values.topText);
        const bottomText = prepare(values.bottomText);
        const topPoints = Number(values.topSize);
        const bottomPoints = Number(values.bottomSize);

        if (typeof document.fonts !== "undefined" && typeof document.fonts.load === "function") {
            // A font that has not been used yet loads in the background; the
            // render that triggered it uses the fallback.
            document.fonts.load(this.memeFont(topPoints), topText + bottomText).catch(() => {});
        }

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        const centered = Boolean(values.centered);
        const top = bounds.y;
        const x = centered ? Math.trunc(bounds.width / 2) + bounds.x : bounds.x;
        const topCaption = this.memeCaption(context, topText, topPoints, centered);
        const bottomCaption = this.memeCaption(context, bottomText, bottomPoints, centered);
        const bottomY = Math.trunc(bounds.y + bounds.height - bottomCaption.height);
        const draw = (target, offset, topPen, bottomPen, outline, fill) => {
            for (const [caption, y, pen] of [[topCaption, top, topPen], [bottomCaption, bottomY, bottomPen]]) {
                target.font = caption.font;
                target.textAlign = centered ? "center" : "left";
                target.textBaseline = "alphabetic";
                target.lineJoin = "round";
                target.lineWidth = pen;
                target.strokeStyle = outline;
                target.fillStyle = fill;
                caption.lines.forEach((line, index) => {
                    target.strokeText(line, x + offset, y + offset + index * caption.pitch + caption.ascent);
                });
                caption.lines.forEach((line, index) => {
                    target.fillText(line, x + offset, y + offset + index * caption.pitch + caption.ascent);
                });
            }
        };

        if (values.shadow) {
            const layer = document.createElement("canvas");
            layer.width = width;
            layer.height = height;
            const layerContext = layer.getContext("2d");
            draw(layerContext, 3, topPoints / 8, bottomPoints / 8, "#000000", "#000000");
            const blurred = this.gaussianBlur(layerContext.getImageData(0, 0, width, height), width, height, 3, 0);
            const shadow = blurred.data;
            for (let row = 0; row < height; ++row) {
                for (let column = 0; column < width; ++column) {
                    const offset = (row * width + column) * 4;
                    const inside = column >= bounds.x && column < bounds.x + bounds.width
                        && row >= bounds.y && row < bounds.y + bounds.height;
                    shadow[offset + 3] = inside ? Math.trunc(shadow[offset + 3] * 0.4) : 0;
                }
            }
            this.compositeOver(output.data, shadow);
        }

        let outline = values.swapColors ? "#ffffff" : "#000000";
        let fill = values.swapColors ? "#000000" : "#ffffff";
        if (values.usePaletteColors) {
            const primary = this.paletteColor(true) || "#000000";
            const secondary = this.paletteColor(false) || "#ffffff";
            outline = values.swapColors ? secondary : primary;
            fill = values.swapColors ? primary : secondary;
        }
        context.beginPath();
        context.rect(bounds.x, bounds.y, bounds.width, bounds.height);
        context.clip();
        draw(context, 0, topPoints / 9, bottomPoints / 9, outline, fill);
        this.compositeOver(output.data, context.getImageData(0, 0, width, height).data);
        return output;
    }

    // Source-over of a straight-alpha drawing onto the straight-alpha image
    // data, with Paint.NET's byte arithmetic (as in dimensions()).
    static compositeOver(data, lines) {
        for (let offset = 0; offset < lines.length; offset += 4) {
            const alpha = lines[offset + 3];
            if (alpha === 0) {
                continue;
            }
            let kept = data[offset + 3] * (255 - alpha) + 128;
            kept = ((kept >> 8) + kept) >> 8;
            const total = kept + alpha;
            data[offset] = Math.trunc((data[offset] * kept + lines[offset] * alpha) / total);
            data[offset + 1] = Math.trunc((data[offset + 1] * kept + lines[offset + 1] * alpha) / total);
            data[offset + 2] = Math.trunc((data[offset + 2] * kept + lines[offset + 2] * alpha) / total);
            data[offset + 3] = total;
        }
    }

    // Remove Dust plugin. The render walks each row of the render rectangle
    // (the selection bounds, or the whole image) with a pair of pointers: the
    // left pixel starts on the first pixel itself and then trails the current
    // pixel by one, so the first pixel of every row pairs with itself and
    // never reads outside the rectangle. Both operands come from the source,
    // not from already written output. The pair goes through Paint.NET's
    // Darken (White dust) or Lighten (Black dust) blend at full opacity, with
    // the left pixel as the lower layer. Pixels outside the selection are
    // restored by maskResult().
    static removeDust(source, width, height, values, mask) {
        const bounds = PluginPixels.selectionBounds(mask, width, height);
        const output = new ImageData(new Uint8ClampedArray(source.data), width, height);
        const from = source.data;
        const to = output.data;
        const darken = values.dustColor !== "black";
        const left = bounds.x;
        const right = bounds.x + bounds.width;
        const bottom = bounds.y + bounds.height;

        for (let y = bounds.y; y < bottom; ++y) {
            for (let x = left; x < right; ++x) {
                const current = (y * width + x) * 4;
                const previous = x === left ? current : current - 4;
                const lowerAlpha = from[previous + 3];
                const upperAlpha = from[current + 3];
                // Lower-only part, upper-only part and overlap of the two
                // alphas, as the blend ops compute them.
                let lowerOnly = lowerAlpha * (255 - upperAlpha) + 128;
                lowerOnly = ((lowerOnly >> 8) + lowerOnly) >> 8;
                const total = lowerOnly + upperAlpha;
                if (total === 0) {
                    to[current] = 0;
                    to[current + 1] = 0;
                    to[current + 2] = 0;
                    to[current + 3] = 0;
                    continue;
                }
                let overlap = lowerAlpha * upperAlpha + 128;
                overlap = ((overlap >> 8) + overlap) >> 8;
                const upperOnly = upperAlpha - overlap;
                for (let channel = 0; channel < 3; ++channel) {
                    const lower = from[previous + channel];
                    const upper = from[current + channel];
                    const blended = darken ? Math.min(lower, upper) : Math.max(lower, upper);
                    to[current + channel] = Math.trunc(
                        (lower * lowerOnly + upper * upperOnly + blended * overlap) / total);
                }
                to[current + 3] = total;
            }
        }
        return output;
    }

    // Dream plugin default for Focus: 10 below 1000 pixels of source width,
    // 50 from 1000 up. Null (so the control's own default applies) when no
    // document is open or the engine runs without the app, as in a worker.
    static dreamDefaultFocus() {
        const app = typeof window === "undefined" ? undefined : window.app;
        const workspace = app && typeof app.getActiveDocumentWorkspace === "function"
            ? app.getActiveDocumentWorkspace() : null;
        const layer = workspace ? workspace.getActiveLayer() : null;
        if (!layer || typeof layer.getSurface !== "function") {
            return null;
        }
        return layer.getSurface().getWidth() < 1000 ? 10 : 50;
    }

    // Dream plugin render path. The plugin renders Paint.NET's Gaussian Blur
    // with radius = Focus from the source into the destination, then walks the
    // render rectangle (the selection bounds, or the whole image) and replaces
    // each destination pixel with Darken(source, blurred): the source pixel is
    // the lower layer and the blurred pixel the upper layer, both straight
    // (non-premultiplied) colors. The blur reads the whole source surface, so
    // pixels near the selection edge are blurred with outside neighbors; the
    // blur's own edge treatment (replicated border) is the Gaussian Blur
    // effect's. Alpha follows the blend op: lower-only + upper alpha, so a
    // partly transparent pixel becomes a + a(255 - a)/255 even with Focus 0.
    // Pixels outside the selection are restored by maskResult().
    static dream(source, width, height, values, mask) {
        const bounds = PluginPixels.selectionBounds(mask, width, height);
        const blurred = this.gaussianBlur(source, width, height, Math.max(0, Math.round(values.focus)), 0);
        const output = new ImageData(new Uint8ClampedArray(source.data), width, height);
        const lowerData = source.data;
        const upperData = blurred.data;
        const to = output.data;
        const bottom = bounds.y + bounds.height;
        const right = bounds.x + bounds.width;

        for (let y = bounds.y; y < bottom; ++y) {
            for (let x = bounds.x; x < right; ++x) {
                const offset = (y * width + x) * 4;
                const lowerAlpha = lowerData[offset + 3];
                const upperAlpha = upperData[offset + 3];
                let lowerOnly = lowerAlpha * (255 - upperAlpha) + 128;
                lowerOnly = ((lowerOnly >> 8) + lowerOnly) >> 8;
                const total = lowerOnly + upperAlpha;
                if (total === 0) {
                    to[offset] = 0;
                    to[offset + 1] = 0;
                    to[offset + 2] = 0;
                    to[offset + 3] = 0;
                    continue;
                }
                let overlap = lowerAlpha * upperAlpha + 128;
                overlap = ((overlap >> 8) + overlap) >> 8;
                const upperOnly = upperAlpha - overlap;
                for (let channel = 0; channel < 3; ++channel) {
                    const lower = lowerData[offset + channel];
                    const upper = upperData[offset + channel];
                    to[offset + channel] = Math.trunc(
                        (lower * lowerOnly + upper * upperOnly + Math.min(lower, upper) * overlap) / total);
                }
                to[offset + 3] = total;
            }
        }
        return output;
    }

    // Blends one straight (non-premultiplied) pixel pair with Paint.NET's blend
    // op arithmetic, as in dream(): lower-only, upper-only and overlap weights
    // with integer alpha math, per channel (lower * lowerOnly + upper *
    // upperOnly + blended * overlap) / total, truncated. lower and upper are
    // [r, g, b, a]; the result is written to out (which may be lower).
    static blendPixelInto(mode, lower, upper, out) {
        const lowerAlpha = lower[3];
        const upperAlpha = upper[3];
        let lowerOnly = lowerAlpha * (255 - upperAlpha) + 128;
        lowerOnly = ((lowerOnly >> 8) + lowerOnly) >> 8;
        const total = lowerOnly + upperAlpha;
        if (total === 0) {
            out[0] = out[1] = out[2] = out[3] = 0;
            return out;
        }
        let overlap = lowerAlpha * upperAlpha + 128;
        overlap = ((overlap >> 8) + overlap) >> 8;
        const upperOnly = upperAlpha - overlap;
        for (let channel = 0; channel < 3; ++channel) {
            const lowerValue = lower[channel];
            const upperValue = upper[channel];
            const blended = this.layerBlendChannel(mode, lowerValue, upperValue);
            out[channel] = Math.trunc((lowerValue * lowerOnly + upperValue * upperOnly + blended * overlap) / total);
        }
        out[3] = total;
        return out;
    }

    // Landscape render path (LandscapeEffectPlugin.Render). The plugin renders
    // Paint.NET's Gaussian Blur (radius 1) from the source into the
    // destination, then for every pixel of the render rectangle (the selection
    // bounds, or the whole image):
    //   1. sharpen: each color channel becomes src + (src - blurred) * Sharpen
    //      / 100, truncated and clamped to a byte; the alpha is the blurred
    //      pixel's alpha;
    //   2. Hue/Saturation with saturation 100 + Saturation (hue, lightness 0);
    //   3. Multiply with a sky color (0, 128, 255) whose alpha fades from
    //      255 * Sky / 100 at the top of the bounds to 0 at the horizon, and
    //      is 0 below it;
    //   4. Color Dodge with a grass color (0, 128, 0) whose alpha is 0 down to
    //      the horizon and grows to 255 * Grass / 100 at the bottom;
    //   5. Multiply the result with itself, alpha set to Final Multiply
    //      Adjustment * 255 / 100.
    // The horizon row is Math.Round (ties to even) of (y + 1) / 2 * height +
    // top over the selection bounds, so a selection moves it. The blends use
    // the straight-color integer alpha math, so a transparent pixel picks up
    // the sky or grass alpha. Sharpen 0 keeps the source colors (the alpha is
    // still the blurred one). Pixels outside the selection are restored by
    // maskResult().
    static landscape(source, width, height, values, mask) {
        const clampInt = (value, min, max) => Math.max(min, Math.min(max, Math.round(value)));
        const horizonValue = Math.max(-1, Math.min(1, Number(values.horizon)));
        const sky = clampInt(values.sky, 0, 100);
        const grass = clampInt(values.grass, 0, 100);
        const sharpen = clampInt(values.sharpen, 0, 200);
        const saturation = clampInt(values.saturation, 0, 100);
        const finalMultiply = clampInt(values.finalMultiply, 0, 100);
        const bounds = PluginPixels.selectionBounds(mask, width, height);
        const top = bounds.y;
        const bottom = bounds.y + bounds.height;
        const right = bounds.x + bounds.width;
        const horizon = this.roundHalfToEven((horizonValue + 1) / 2 * (bottom - top) + top);
        const blurred = this.gaussianBlur(source, width, height, 1, 0);
        const output = new ImageData(new Uint8ClampedArray(source.data), width, height);
        const from = source.data;
        const blur = blurred.data;
        const to = output.data;
        const clampByte = value => Math.trunc(Math.max(0, Math.min(255, value)));
        const pixel = [0, 0, 0, 0];
        const skyPixel = [0, 128, 255, 0];
        const grassPixel = [0, 128, 0, 0];
        const selfPixel = [0, 0, 0, 0];
        const finalAlpha = Math.trunc(finalMultiply * 255 / 100);

        for (let y = top; y < bottom; ++y) {
            skyPixel[3] = y < horizon
                ? Math.trunc((255 - 255 * (y - top) / (horizon - top)) * (sky / 100))
                : 0;
            grassPixel[3] = y > horizon
                ? Math.trunc(255 * (y - horizon) / (bottom - horizon) * (grass / 100))
                : 0;
            for (let x = bounds.x; x < right; ++x) {
                const offset = (y * width + x) * 4;
                for (let channel = 0; channel < 3; ++channel) {
                    const original = from[offset + channel];
                    pixel[channel] = clampByte(original + (original - blur[offset + channel]) * sharpen / 100);
                }
                const adjusted = this.hueSaturationLightness(
                    pixel[0], pixel[1], pixel[2], blur[offset + 3], 0, 100 + saturation, 0);
                pixel[0] = adjusted[0];
                pixel[1] = adjusted[1];
                pixel[2] = adjusted[2];
                pixel[3] = adjusted[3];
                this.blendPixelInto("multiply", pixel, skyPixel, pixel);
                this.blendPixelInto("colorDodge", pixel, grassPixel, pixel);
                selfPixel[0] = pixel[0];
                selfPixel[1] = pixel[1];
                selfPixel[2] = pixel[2];
                selfPixel[3] = finalAlpha;
                this.blendPixelInto("multiply", pixel, selfPixel, pixel);
                to[offset] = pixel[0];
                to[offset + 1] = pixel[1];
                to[offset + 2] = pixel[2];
                to[offset + 3] = pixel[3];
            }
        }
        return output;
    }

    // Photo Adjustments render path (PhotoAdjEffectPlugin.Render). The plugin
    // renders Paint.NET's Gaussian Blur with radius 12 from the source into the
    // destination, then for every pixel of the render rectangle (the selection
    // bounds, or the whole image) in this order:
    //   1. shadow recovery from the source pixel and the blurred pixel (32-bit
    //      float math; photoShadowChannel), alpha from the source;
    //   2. Temperature (red + T, blue - T) and Tint (green + Tint), bytes;
    //   3. Hue/Saturation with saturation 100 + Saturation (always applied,
    //      as in the plugin; the integer HSV round trip may move a color a
    //      level even at 0);
    //   4. Multiply with itself, alpha trunc(Final Multiply * 255 / 100);
    //   5. Brightness / Contrast (integer version, as in Combined Adjustments)
    //      on the finished rectangle. Skipped by Preview original image, which
    //      copies the source pixel instead.
    // The blur reads the whole source surface, so pixels near the selection
    // edge use outside neighbors; nothing else depends on the selection bounds.
    // Pixels outside the selection are restored by maskResult().
    static photoAdjustments(source, width, height, values, mask) {
        const clampInt = (value, min, max) => Math.max(min, Math.min(max, Math.round(value)));
        const output = new ImageData(new Uint8ClampedArray(source.data), width, height);
        if (values.previewOriginal) {
            return output;
        }
        const shadowRecovery = clampInt(values.shadowRecovery, 0, 200);
        const brightness = clampInt(values.brightness, -100, 100);
        const contrast = clampInt(values.contrast, -100, 100);
        const temperature = clampInt(values.temperature, -20, 20);
        const tint = clampInt(values.tint, -20, 20);
        const saturation = clampInt(values.saturation, -100, 100);
        const finalMultiply = clampInt(values.finalMultiply, 0, 100);
        const bounds = PluginPixels.selectionBounds(mask, width, height);
        const blurred = this.gaussianBlur(source, width, height, 12, 0);
        const from = source.data;
        const blur = blurred.data;
        const to = output.data;
        const f = Math.fround;
        const clampByte = value => Math.max(0, Math.min(255, value));
        // C# Clamp2Byte: below 0 is 0, above 255 is 255, otherwise truncated
        // (NaN from a 0 / 0 converts to 0).
        const clampFloat = value => {
            if (value < 0) {
                return 0;
            }
            if (value > 255) {
                return 255;
            }
            return Number.isNaN(value) ? 0 : Math.trunc(value);
        };

        // Plugin constants (the plugin's locals num..num10).
        const shared = {
            strength: f(shadowRecovery / 100),
            highlight: 0,
            detail: f(20 / 100),
            recoveryBlend: 0,
            limit: f(f(f(75 / 10) + 1) / 3),
            shadowShape: f(1 + f(f(f(100 - f(100 * f(1.1))) * 2) / 100)),
            highlightShape: f(1 + f(f(f(100 - 0) * 2) / 100)),
            on: shadowRecovery > 0 ? 1 : 0
        };
        const pixel = [0, 0, 0, 0];
        const upper = [0, 0, 0, 0];
        const multiplyAlpha = Math.trunc(finalMultiply * 255.0 / 100.0);
        const bottom = bounds.y + bounds.height;
        const right = bounds.x + bounds.width;

        for (let y = bounds.y; y < bottom; ++y) {
            for (let x = bounds.x; x < right; ++x) {
                const offset = (y * width + x) * 4;
                const red = from[offset];
                const green = from[offset + 1];
                const blue = from[offset + 2];
                const alpha = from[offset + 3];
                const context = this.photoShadowContext(red, green, blue,
                    blur[offset], blur[offset + 1], blur[offset + 2], shared);
                pixel[0] = clampFloat(this.photoShadowChannel(red, context, shared));
                pixel[1] = clampFloat(this.photoShadowChannel(green, context, shared));
                pixel[2] = clampFloat(this.photoShadowChannel(blue, context, shared));
                pixel[0] = clampByte(pixel[0] + temperature);
                pixel[2] = clampByte(pixel[2] - temperature);
                pixel[1] = clampByte(pixel[1] + tint);
                const adjusted = this.hueSaturationLightness(
                    pixel[0], pixel[1], pixel[2], alpha, 0, 100 + saturation, 0);
                pixel[0] = adjusted[0];
                pixel[1] = adjusted[1];
                pixel[2] = adjusted[2];
                pixel[3] = alpha;
                upper[0] = pixel[0];
                upper[1] = pixel[1];
                upper[2] = pixel[2];
                upper[3] = multiplyAlpha;
                this.blendPixelInto("multiply", pixel, upper, pixel);
                const result = this.integerBrightnessAndContrast(pixel[0], pixel[1], pixel[2], brightness, contrast);
                to[offset] = result[0];
                to[offset + 1] = result[1];
                to[offset + 2] = result[2];
                to[offset + 3] = pixel[3];
            }
        }
        return output;
    }

    // Per-pixel values of the Photo Adjustments shadow recovery that every
    // channel shares: the source and blurred averages, the blurred color ratio
    // and the limits derived from them. All arithmetic is 32-bit float
    // (Math.fround after each operation), as in the plugin.
    static photoShadowContext(red, green, blue, blurRed, blurGreen, blurBlue, shared) {
        const f = Math.fround;
        const blurAverage = f(f(f(blurRed + blurGreen) + blurBlue) / 3);
        const average = f(f(f(red + green) + blue) / 3);
        const pull = f(f(f(blurAverage - average) * 50) / 100);
        const mid = f(average + pull);
        const ratioRed = f(f(blurRed * 1) / blurAverage);
        const ratioGreen = f(f(blurGreen * 1) / blurAverage);
        const ratioBlue = f(f(blurBlue * 1) / blurAverage);
        const spread = f(f(f(ratioRed + ratioGreen) + ratioBlue) / 3);
        let shadowLimit = f(f(50 / f(mid + 10)) - f(f(0.3) * shared.shadowShape));
        if (shadowLimit < 0) {
            shadowLimit = 0;
        }
        const shadow = Math.min(shared.limit, shadowLimit);
        const factor = f(1 + f(f(shadow * spread) * shared.strength));
        const gain = f(f(shared.on * factor) + f(f(1 + 1) * f(1 - shared.on)));
        const darkness = f(255 - average);
        let highlightLimit = f(f(50 / f(f(255 - mid) + 10)) - f(f(0.3) * shared.highlightShape));
        if (highlightLimit < 0) {
            highlightLimit = 0;
        }
        const highlight = Math.min(shared.limit, highlightLimit);
        const highlightFactor = f(1 + f(f(f(highlight * 1) * spread) * shared.highlight));
        const offset = f(f(darkness * highlightFactor) - darkness);
        return {average, shadow, spread, gain, highlight, offset};
    }

    // One channel of the Photo Adjustments shadow recovery: lifts the channel
    // by the gain, then pulls it back towards the average by the detail
    // factor. Returns the unclamped float result (0 / 0 gives NaN, as in C#).
    static photoShadowChannel(value, context, shared) {
        const f = Math.fround;
        const {average, shadow, spread, gain, highlight, offset} = context;
        const step = f(gain - 1);
        const lifted = f(value + f(average * step));
        const scaled = f(f(value * gain) - lifted);
        const blended = f(lifted + f(scaled * shared.recoveryBlend));
        const direct = f(value + f(f(f(f(f(value - average) * shared.recoveryBlend) * shadow) * spread) * step));
        const ratio = f(f(f(blended * shared.on) + f(direct * f(1 - shared.on))) / value);
        const base = f(value * ratio);
        const target = f(average - f(f(f(f(average - base) * shared.detail) * highlight) * spread));
        const reach = f(f(offset + average) - target);
        const scale = f(1 - f(reach / target));
        return f(base * scale);
    }

    // One color channel of Paint.NET's layer blend modes (lower = the pixel
    // underneath, upper = the pixel blended over it), as bytes. Mirrors the
    // channel formulas of Surface.blendLayerChannel for the modes it covers.
    static layerBlendChannel(mode, lower, upper) {
        const scaleByte = (left, right) => {
            const product = left * right + 128;
            return ((product >> 8) + product) >> 8;
        };
        const clampByte = value => Math.max(0, Math.min(255, Math.trunc(value)));
        switch (mode) {
            case "multiply":
                return scaleByte(lower, upper);
            case "additive":
                return Math.min(255, lower + upper);
            case "colorBurn":
                if (lower === 255) {
                    return 255;
                }
                return upper === 0 ? 0 : 255 - clampByte((255 - lower) * 255 / upper);
            case "colorDodge":
                return upper === 255 ? 255 : clampByte(lower * 255 / (255 - upper));
            case "reflect":
                return upper === 255 ? 255 : clampByte(lower * lower / (255 - upper));
            case "glow":
                return lower === 255 ? 255 : clampByte(upper * upper / (255 - lower));
            case "overlay":
                return lower < 128
                    ? clampByte(2 * lower * upper / 255)
                    : 255 - clampByte(2 * (255 - lower) * (255 - upper) / 255);
            case "difference":
                return Math.abs(lower - upper);
            case "negation":
                return 255 - Math.abs(255 - lower - upper);
            case "lighten":
                return Math.max(lower, upper);
            case "darken":
                return Math.min(lower, upper);
            case "screen":
                return lower + upper - scaleByte(lower, upper);
            case "xor":
                return lower ^ upper;
            default:
                return upper;
        }
    }

    // Gaussian Blur+ render path (GaussianBlurPlusEffectPlugin.Render). The
    // plugin renders Paint.NET's Gaussian Blur with the given Radius from the
    // source into the destination, then walks the render rectangle (the
    // selection bounds, or the whole image). Per pixel, starting from the
    // blurred pixel: every unchecked channel (Red, Green, Blue, Alpha) is
    // copied back from the source; "Use most opaque alpha" then takes the
    // larger of the two alphas; finally the pixel is blended with the chosen
    // layer blend mode, the source pixel as the lower layer and the processed
    // pixel as the upper layer (straight colors, integer alpha math as in the
    // Dream blend). The blur reads the whole source surface, so pixels near the
    // selection edge use outside neighbors, and the image border follows the
    // Gaussian Blur effect (edge pixels replicated). Pixels outside the
    // selection are restored by maskResult().
    static gaussianBlurPlus(source, width, height, values, mask) {
        const bounds = PluginPixels.selectionBounds(mask, width, height);
        const radius = Math.max(0, Math.min(100, Math.round(values.radius)));
        const blurred = this.gaussianBlur(source, width, height, radius, 0);
        const output = new ImageData(new Uint8ClampedArray(source.data), width, height);
        const lowerData = source.data;
        const upperData = blurred.data;
        const to = output.data;
        const bottom = bounds.y + bounds.height;
        const right = bounds.x + bounds.width;
        const keep = [!values.red, !values.green, !values.blue];

        for (let y = bounds.y; y < bottom; ++y) {
            for (let x = bounds.x; x < right; ++x) {
                const offset = (y * width + x) * 4;
                const lowerAlpha = lowerData[offset + 3];
                let upperAlpha = values.alpha ? upperData[offset + 3] : lowerAlpha;
                if (values.mostOpaqueAlpha) {
                    upperAlpha = Math.max(upperAlpha, lowerAlpha);
                }
                let lowerOnly = lowerAlpha * (255 - upperAlpha) + 128;
                lowerOnly = ((lowerOnly >> 8) + lowerOnly) >> 8;
                const total = lowerOnly + upperAlpha;
                if (total === 0) {
                    to[offset] = 0;
                    to[offset + 1] = 0;
                    to[offset + 2] = 0;
                    to[offset + 3] = 0;
                    continue;
                }
                let overlap = lowerAlpha * upperAlpha + 128;
                overlap = ((overlap >> 8) + overlap) >> 8;
                const upperOnly = upperAlpha - overlap;
                for (let channel = 0; channel < 3; ++channel) {
                    const lower = lowerData[offset + channel];
                    const upper = keep[channel] ? lower : upperData[offset + channel];
                    const blended = this.layerBlendChannel(values.blendMode, lower, upper);
                    to[offset + channel] = Math.trunc(
                        (lower * lowerOnly + upper * upperOnly + blended * overlap) / total);
                }
                to[offset + 3] = total;
            }
        }
        return output;
    }

    // Oil Painting+ stage 1 ("pas" in the plugin). The plugin renders Paint.NET's
    // Oil Painting (brush = Brush Size, coarseness 50 of 255) from the source,
    // then pushes every pixel through its HSV filter: hue snapped to the nearest
    // 10 degrees (ties to even, as Math.Round), saturation kept, and value
    // v -> min(1, v / 3 + 0.8). Alpha is kept. The coarseness fraction 50 / 255
    // is the same slider position as the Oil Painting effect's default.
    static oilPaintingPlusPaint(source, width, height, brushSize) {
        return this.oilPlusPosterize(this.oilPlusOil(source, width, height, brushSize));
    }

    // Pastel render path (PastelEffectPlugin.Render): Paint.NET's Oil Painting
    // with brush = Pastel Size and coarseness = Roughness (the Oil Painting
    // stage of Oil Painting+, with its bucket count taken from Roughness), then
    // the same per-pixel HSV filter. Both stages read the whole source; the
    // selection only decides which result pixels are kept (maskResult()).
    static pastel(source, width, height, values) {
        const size = Math.max(1, Math.min(8, Math.round(values.size)));
        const roughness = Math.max(3, Math.min(255, Math.round(values.roughness)));
        return this.oilPlusPosterize(this.oilPlusOil(source, width, height, size, roughness));
    }

    // The plugin's HSV filter, applied in place to an Oil Painting result.
    static oilPlusPosterize(painted) {
        const data = painted.data;
        const hueStep = 360 / 36;
        for (let offset = 0; offset < data.length; offset += 4) {
            const hsv = this.oilPlusRgbToHsv(data[offset], data[offset + 1], data[offset + 2]);
            const hue = hueStep * this.roundHalfToEven(hsv[0] / hueStep);
            const saturation = hsv[1] / 1;
            let value = hsv[2] * 100;
            value /= 30 * 10;
            value += 1 - 30 / 100 + 0.1;
            if (value > 1) {
                value = 1;
            }
            const rgb = this.oilPlusHsvToRgb(hue, saturation, value);
            data[offset] = rgb[0];
            data[offset + 1] = rgb[1];
            data[offset + 2] = rgb[2];
        }
        return painted;
    }

    // Oil Painting+ stage 2 ("top" in the plugin): Median (radius Brush Size,
    // percentile 50) of the source, then Pencil Sketch (tip Shadow Detail,
    // color range 2 * Shadow Detail) of that.
    static oilPaintingPlusShadow(source, width, height, brushSize, shadowDetail) {
        const median = this.oilPlusMedian(source, width, height, brushSize);
        return this.pencilSketch(median, width, height, {tip: shadowDetail, range: shadowDetail * 2});
    }

    // Oil Painting+ render path (OilPaintingPlusEffectPlugin.Render): Median
    // with radius 2 * Brush Size of the stage 1 result, then Multiply (lower =
    // that result, upper = the stage 2 shadow layer) Shadow Amount times, over
    // the selection bounds. Multiply uses the same integer alpha math as the
    // Dream and Remove Dust blends and a rounded byte product for the colors.
    // Pixels outside the selection are restored by maskResult().
    static oilPaintingPlus(source, width, height, values, mask) {
        const clampInt = value => Math.max(1, Math.min(10, Math.round(value)));
        const shadowAmount = clampInt(values.shadowAmount);
        const brushSize = clampInt(values.brushSize);
        const shadowDetail = clampInt(values.shadowDetail);
        const bounds = PluginPixels.selectionBounds(mask, width, height);
        const painted = this.oilPaintingPlusPaint(source, width, height, brushSize);
        const output = this.oilPlusMedian(painted, width, height, brushSize * 2);
        const shadow = this.oilPaintingPlusShadow(source, width, height, brushSize, shadowDetail).data;
        const to = output.data;
        const bottom = bounds.y + bounds.height;
        const right = bounds.x + bounds.width;
        const scaleByte = (left, rightValue) => {
            const product = left * rightValue + 128;
            return ((product >> 8) + product) >> 8;
        };

        for (let y = bounds.y; y < bottom; ++y) {
            for (let x = bounds.x; x < right; ++x) {
                const offset = (y * width + x) * 4;
                let red = to[offset];
                let green = to[offset + 1];
                let blue = to[offset + 2];
                let alpha = to[offset + 3];
                const upperAlpha = shadow[offset + 3];
                for (let pass = 0; pass < shadowAmount; ++pass) {
                    let lowerOnly = alpha * (255 - upperAlpha) + 128;
                    lowerOnly = ((lowerOnly >> 8) + lowerOnly) >> 8;
                    const total = lowerOnly + upperAlpha;
                    if (total === 0) {
                        red = green = blue = alpha = 0;
                        continue;
                    }
                    let overlap = alpha * upperAlpha + 128;
                    overlap = ((overlap >> 8) + overlap) >> 8;
                    const upperOnly = upperAlpha - overlap;
                    const upperRed = shadow[offset];
                    const upperGreen = shadow[offset + 1];
                    const upperBlue = shadow[offset + 2];
                    const nextRed = Math.trunc((red * lowerOnly + upperRed * upperOnly
                        + scaleByte(red, upperRed) * overlap) / total);
                    const nextGreen = Math.trunc((green * lowerOnly + upperGreen * upperOnly
                        + scaleByte(green, upperGreen) * overlap) / total);
                    const nextBlue = Math.trunc((blue * lowerOnly + upperBlue * upperOnly
                        + scaleByte(blue, upperBlue) * overlap) / total);
                    red = nextRed;
                    green = nextGreen;
                    blue = nextBlue;
                    alpha = total;
                }
                to[offset] = red;
                to[offset + 1] = green;
                to[offset + 2] = blue;
                to[offset + 3] = alpha;
            }
        }
        return output;
    }

    // Oil Painting at coarseness 50 with a clipped neighborhood: only pixels
    // inside the image are counted, nothing is replicated at the border. The
    // neighborhood is the Oil Painting effect's circle, a pixel at (dx, dy)
    // belongs to it when dx^2 + dy^2 <= ((2 * radius + 1)^2 + 2) / 4. Each
    // pixel's intensity (mean of R, G, B) selects one of 53 buckets
    // (round(50 / 255 * 252 + 4), the slider position of the Oil Painting
    // effect's default). The bucket with the most pixels wins, and the lowest
    // bucket wins a tie. The result is the winning bucket's per-channel
    // average, truncated like integer division.
    static oilPlusOil(source, width, height, radius, coarseness = 50) {
        const bins = Math.round(coarseness / 255 * 252 + 4);
        const data = source.data;
        const output = new ImageData(width, height);
        const limit = ((radius * 2 + 1) ** 2 + 2) / 4;
        const halfWidths = new Int32Array(radius * 2 + 1);
        for (let dy = -radius; dy <= radius; ++dy) {
            halfWidths[dy + radius] = Math.floor(Math.sqrt(Math.max(0, limit - dy * dy)));
        }
        const pixelBins = new Uint8Array(width * height);
        for (let pixel = 0, offset = 0; pixel < pixelBins.length; ++pixel, offset += 4) {
            const intensity = (data[offset] + data[offset + 1] + data[offset + 2]) / (3 * 256);
            pixelBins[pixel] = Math.min(bins - 1, Math.floor(intensity * bins));
        }
        const counts = new Int32Array(bins);
        const sums = new Int32Array(bins * 4);
        for (let y = 0; y < height; ++y) {
            const top = Math.max(0, y - radius);
            const bottom = Math.min(height - 1, y + radius);
            for (let x = 0; x < width; ++x) {
                counts.fill(0);
                sums.fill(0);
                for (let row = top; row <= bottom; ++row) {
                    const halfWidth = halfWidths[row - y + radius];
                    const left = Math.max(0, x - halfWidth);
                    const right = Math.min(width - 1, x + halfWidth);
                    for (let column = left; column <= right; ++column) {
                        const pixel = row * width + column;
                        const bin = pixelBins[pixel];
                        const offset = pixel * 4;
                        ++counts[bin];
                        sums[bin * 4] += data[offset];
                        sums[bin * 4 + 1] += data[offset + 1];
                        sums[bin * 4 + 2] += data[offset + 2];
                        sums[bin * 4 + 3] += data[offset + 3];
                    }
                }
                let mode = 0;
                for (let bin = 1; bin < bins; ++bin) {
                    if (counts[bin] > counts[mode]) {
                        mode = bin;
                    }
                }
                const destination = (y * width + x) * 4;
                const count = counts[mode];
                output.data[destination] = Math.trunc(sums[mode * 4] / count);
                output.data[destination + 1] = Math.trunc(sums[mode * 4 + 1] / count);
                output.data[destination + 2] = Math.trunc(sums[mode * 4 + 2] / count);
                output.data[destination + 3] = Math.trunc(sums[mode * 4 + 3] / count);
            }
        }
        return output;
    }

    // Median (percentile 50) with a clipped square neighborhood: each channel
    // (alpha too) takes the value at index floor((count - 1) / 2) of the sorted
    // pixels inside the image within radius of the pixel. Nothing is
    // replicated at the border.
    static oilPlusMedian(source, width, height, radius) {
        const data = source.data;
        const output = new ImageData(width, height);
        const histograms = new Int32Array(256 * 4);
        for (let y = 0; y < height; ++y) {
            const top = Math.max(0, y - radius);
            const bottom = Math.min(height - 1, y + radius);
            const changeColumn = (column, delta) => {
                for (let row = top; row <= bottom; ++row) {
                    const offset = (row * width + column) * 4;
                    histograms[data[offset]] += delta;
                    histograms[256 + data[offset + 1]] += delta;
                    histograms[512 + data[offset + 2]] += delta;
                    histograms[768 + data[offset + 3]] += delta;
                }
            };
            histograms.fill(0);
            for (let column = 0; column <= Math.min(radius, width - 1); ++column) {
                changeColumn(column, 1);
            }
            for (let x = 0; x < width; ++x) {
                const columns = Math.min(width - 1, x + radius) - Math.max(0, x - radius) + 1;
                const target = ((bottom - top + 1) * columns - 1) >> 1;
                const offset = (y * width + x) * 4;
                for (let channel = 0; channel < 4; ++channel) {
                    const base = channel * 256;
                    let total = histograms[base];
                    let value = 0;
                    while (total <= target) {
                        total += histograms[base + ++value];
                    }
                    output.data[offset + channel] = value;
                }
                if (x + radius + 1 < width) {
                    changeColumn(x + radius + 1, 1);
                }
                if (x - radius >= 0) {
                    changeColumn(x - radius, -1);
                }
            }
        }
        return output;
    }

    // Math.Round(value): halves go to the even neighbor.
    static roundHalfToEven(value) {
        const floor = Math.floor(value);
        const fraction = value - floor;
        if (fraction < .5) {
            return floor;
        }
        if (fraction > .5) {
            return floor + 1;
        }
        return floor % 2 === 0 ? floor : floor + 1;
    }

    // The plugin's EvanRGBtoHSV: hue in degrees (-999 for grays), saturation
    // and value in 0..1.
    static oilPlusRgbToHsv(r, g, b) {
        const red = r / 255;
        const green = g / 255;
        const blue = b / 255;
        const max = Math.max(red, green, blue);
        const min = Math.min(red, green, blue);
        const delta = max - min;
        if (max === 0) {
            return [-999, 0, 0];
        }
        const saturation = delta / max;
        if (max === min) {
            return [-999, saturation, max];
        }
        let hue;
        if (red === max) {
            hue = (green - blue) / delta * 60;
        } else if (green === max) {
            hue = (2 + (blue - red) / delta) * 60;
        } else {
            hue = (4 + (red - green) / delta) * 60;
        }
        if (hue < 0) {
            hue += 360;
        }
        return [hue, saturation, max];
    }

    // The plugin's EvanHSVtoRGB, with truncation to bytes.
    static oilPlusHsvToRgb(hue, saturation, value) {
        if (saturation === 0 || hue === -999) {
            const gray = Math.trunc(value * 255);
            return [gray, gray, gray];
        }
        if (hue >= 360) {
            hue -= Math.floor(hue / 360) * 360;
        }
        if (hue < 0) {
            hue += 360;
        }
        let red = value;
        let green = value;
        let blue = value;
        const sector = Math.floor(hue / 60);
        const fraction = hue / 60 - sector;
        const p = value * (1 - saturation);
        const q = value * (1 - fraction * saturation);
        const t = value * (1 - (1 - fraction) * saturation);
        if (sector === 0) {
            green = t;
            blue = p;
        } else if (sector === 1) {
            red = q;
            blue = p;
        } else if (sector === 2) {
            red = p;
            blue = t;
        } else if (sector === 3) {
            red = p;
            green = q;
        } else if (sector === 4) {
            red = t;
            green = p;
        } else if (sector === 5) {
            green = p;
            blue = q;
        }
        return [Math.trunc(red * 255), Math.trunc(green * 255), Math.trunc(blue * 255)];
    }

    static oilPaint(source, width, height, values) {
        const radius = Math.max(1, Math.ceil(values.brush));
        const bins = Math.max(4, Math.min(256, Math.round(values.granularity * 252 + 4)));
        const output = new ImageData(width, height);
        const sourceData = source.data;
        const outputData = output.data;
        const pixelBins = new Uint16Array(width * height);
        for (let pixel = 0, offset = 0; pixel < pixelBins.length; ++pixel, offset += 4) {
            const intensity = (sourceData[offset] + sourceData[offset + 1]
                + sourceData[offset + 2]) / (3 * 256);
            pixelBins[pixel] = Math.min(bins - 1, Math.floor(intensity * bins));
        }

        const halfWidths = new Int32Array(radius * 2 + 1);
        const circleLimit = ((radius * 2 + 1) ** 2 + 2) / 4;
        for (let dy = -radius; dy <= radius; ++dy) {
            halfWidths[dy + radius] = values.kernel === "circle"
                ? Math.floor(Math.sqrt(Math.max(0, circleLimit - dy * dy)))
                : radius;
        }
        const counts = new Uint32Array(bins);
        const sums = new Float64Array(bins * 4);
        for (let y = 0; y < height; ++y) {
            counts.fill(0);
            sums.fill(0);
            for (let dy = -radius; dy <= radius; ++dy) {
                const sy = Math.max(0, Math.min(height - 1, y + dy));
                const halfWidth = halfWidths[dy + radius];
                for (let dx = -halfWidth; dx <= halfWidth; ++dx) {
                    const sx = Math.max(0, Math.min(width - 1, dx));
                    const pixel = sy * width + sx;
                    const offset = pixel * 4;
                    const bin = pixelBins[pixel];
                    ++counts[bin];
                    sums[bin * 4] += sourceData[offset];
                    sums[bin * 4 + 1] += sourceData[offset + 1];
                    sums[bin * 4 + 2] += sourceData[offset + 2];
                    sums[bin * 4 + 3] += sourceData[offset + 3];
                }
            }
            for (let x = 0; x < width; ++x) {
                let mode = 0;
                for (let bin = 1; bin < bins; ++bin) {
                    if (counts[bin] > counts[mode]) {
                    mode = bin;
                }
                }
                const destination = (y * width + x) * 4;
                const count = Math.max(1, counts[mode]);
                outputData[destination] = sums[mode * 4] / count;
                outputData[destination + 1] = sums[mode * 4 + 1] / count;
                outputData[destination + 2] = sums[mode * 4 + 2] / count;
                outputData[destination + 3] = sums[mode * 4 + 3] / count;

                if (x + 1 >= width) {
                    continue;
                }
                for (let dy = -radius; dy <= radius; ++dy) {
                    const sy = Math.max(0, Math.min(height - 1, y + dy));
                    const halfWidth = halfWidths[dy + radius];
                    const removeX = Math.max(0, x - halfWidth);
                    const addX = Math.min(width - 1, x + halfWidth + 1);
                    const removePixel = sy * width + removeX;
                    const addPixel = sy * width + addX;
                    const removeOffset = removePixel * 4;
                    const addOffset = addPixel * 4;
                    const removeBin = pixelBins[removePixel];
                    const addBin = pixelBins[addPixel];
                    --counts[removeBin];
                    ++counts[addBin];
                    sums[removeBin * 4] -= sourceData[removeOffset];
                    sums[removeBin * 4 + 1] -= sourceData[removeOffset + 1];
                    sums[removeBin * 4 + 2] -= sourceData[removeOffset + 2];
                    sums[removeBin * 4 + 3] -= sourceData[removeOffset + 3];
                    sums[addBin * 4] += sourceData[addOffset];
                    sums[addBin * 4 + 1] += sourceData[addOffset + 1];
                    sums[addBin * 4 + 2] += sourceData[addOffset + 2];
                    sums[addBin * 4 + 3] += sourceData[addOffset + 3];
                }
            }
        }
        return output;
    }

    static inkSketch(source, width, height, values) {
        const kernel = [
            -1, -1, -5, -1, -1,
            -1, -1, -1, -1, -1,
            -1, -1, 30, -1, -1,
            -1, -1, -1, -1, -1,
            -1, -1, -1, -1, -1
        ];
        const edges = this.convolve(source, width, height, kernel, 0);
        const coloring = values.color / 100;
        const glow = this.glow(source, width, height, {
            radius: 6,
            brightness: -(coloring - .5) * 200,
            contrast: -(coloring - .5) * 200
        });
        const output = new ImageData(width, height);
        const threshold = values.ink / 100 * 255;
        for (let offset = 0; offset < source.data.length; offset += 4) {
            const edgeGray = edges.data[offset] * .299 + edges.data[offset + 1] * .587 + edges.data[offset + 2] * .114;
            const line = edgeGray > threshold ? 255 : 0;
            for (let channel = 0; channel < 3; ++channel) {
                output.data[offset + channel] = Math.min(line, glow.data[offset + channel]);
            }
            output.data[offset + 3] = source.data[offset + 3];
        }
        return output;
    }

    static pencilSketch(source, width, height, values) {
        const gray = new ImageData(width, height);
        for (let offset = 0; offset < source.data.length; offset += 4) {
            const value = source.data[offset] * .299 + source.data[offset + 1] * .587 + source.data[offset + 2] * .114;
            gray.data[offset] = gray.data[offset + 1] = gray.data[offset + 2] = value;
            gray.data[offset + 3] = source.data[offset + 3];
        }
        const blurred = this.gaussianBlur(source, width, height, values.tip * 1.5, 0);
        const output = new ImageData(width, height);
        for (let offset = 0; offset < source.data.length; offset += 4) {
            const blurredGray = blurred.data[offset] * .299 + blurred.data[offset + 1] * .587 + blurred.data[offset + 2] * .114;
            const adjusted = Math.max(0, Math.min(255, blurredGray + (values.range + 1) * 2.55));
            const inverted = 255 - adjusted;
            const base = gray.data[offset];
            const value = inverted >= 255 ? 255 : Math.min(255, base * 255 / (255 - inverted));
            output.data[offset] = output.data[offset + 1] = output.data[offset + 2] = value;
            output.data[offset + 3] = source.data[offset + 3];
        }
        return output;
    }

    static dropShadow(source, width, height, values) {
        const shadow = new ImageData(width, height);
        const radians = values.angle * Math.PI / 180;
        const offsetX = Math.cos(radians) * values.distance;
        const offsetY = -Math.sin(radians) * values.distance;
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
            const sx = x - offsetX, sy = y - offsetY;
            const offset = (y * width + x) * 4;
            shadow.data[offset + 3] = this.sampleLinear(source.data, width, height, sx, sy, 3) * values.opacity;
        }
        }
        const blurred = this.gaussianBlur(shadow, width, height, values.blur, 0);
        if (values.shadowOnly) {
            return blurred;
        }
        const output = new ImageData(new Uint8ClampedArray(blurred.data), width, height);
        for (let offset = 0; offset < source.data.length; offset += 4) {
            const alpha = source.data[offset + 3] / 255;
            for (let channel = 0; channel < 3; ++channel) {
                output.data[offset + channel] = source.data[offset + channel];
            }
            output.data[offset + 3] = (alpha + output.data[offset + 3] / 255 * (1 - alpha)) * 255;
        }
        return output;
    }

    static morphology(source, width, height, values) {
        const output = new ImageData(width, height);
        const radiusX = Math.floor((values.width - 1) / 2);
        const radiusY = Math.floor(((values.linked ? values.width : values.height) - 1) / 2);
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
            const offset = (y * width + x) * 4;
            const results = values.mode === "dilate" ? [0, 0, 0, 0] : [255, 255, 255, 255];
            for (let dy = -radiusY; dy <= radiusY; ++dy) {
                const sy = Math.max(0, Math.min(height - 1, y + dy));
                for (let dx = -radiusX; dx <= radiusX; ++dx) {
                    const sx = Math.max(0, Math.min(width - 1, x + dx));
                    const sampleOffset = (sy * width + sx) * 4;
                    for (let channel = 0; channel < 4; ++channel) {
                        results[channel] = values.mode === "dilate"
                            ? Math.max(results[channel], source.data[sampleOffset + channel])
                            : Math.min(results[channel], source.data[sampleOffset + channel]);
                    }
                }
            }
            for (let channel = 0; channel < 4; ++channel) {
                output.data[offset + channel] = results[channel];
            }
        }
        }
        return output;
    }

    static outline(source, width, height, values) {
        const edges = this.convolve(source, width, height, [-1,-1,-1,-1,8,-1,-1,-1,-1], 0);
        const output = values.thickness > 1 ? this.boxBlur(edges, width, height, values.thickness / 2) : edges;
        for (let offset = 0; offset < output.data.length; offset += 4) {
            for (let channel = 0; channel < 3; ++channel) {
                output.data[offset + channel] *= values.intensity / 100;
            }
        }
        return output;
    }

    // Outline Object render path (OutlineObjectEffectPlugin.Render). The
    // plugin renders Paint.NET's Gaussian Blur with Outline Width as radius
    // over the layer. Per pixel only the blurred alpha is kept: the color is
    // replaced by the outline color, the alpha becomes
    // blurredAlpha * max(1, colorAlpha) / 8 (integer division, clamped to
    // 255), forced to 255 when that is non-zero and the color alpha is 255.
    // That halo is the lower layer and the source pixel the upper layer of a
    // normal blend, so the outline appears behind the object: opaque pixels
    // stay as they are, transparent pixels (outside the silhouette and inside
    // holes) and the semitransparent edge gain the outline color. The blur
    // reads the whole layer; pixels outside the selection are restored by
    // maskResult().
    static outlineObject(source, width, height, values) {
        const radius = Math.max(1, Math.min(10, Math.round(values.width)));
        const colorAlpha = Math.max(0, Math.min(255, Math.round(values.alpha)));
        const [red, green, blue] = this.parseColor(values.color);
        const alphaOnly = new ImageData(width, height);
        for (let offset = 3; offset < source.data.length; offset += 4) {
            alphaOnly.data[offset] = source.data[offset];
        }
        const blurred = this.gaussianBlur(alphaOnly, width, height, radius, 0).data;
        const output = new ImageData(width, height);
        const from = source.data;
        const to = output.data;
        const scale = Math.max(1, colorAlpha);

        for (let offset = 0; offset < from.length; offset += 4) {
            let lowerAlpha = Math.min(255, Math.trunc(blurred[offset + 3] * scale / 8));
            if (lowerAlpha !== 0 && colorAlpha === 255) {
                lowerAlpha = 255;
            }
            const upperAlpha = from[offset + 3];
            let lowerOnly = lowerAlpha * (255 - upperAlpha) + 128;
            lowerOnly = ((lowerOnly >> 8) + lowerOnly) >> 8;
            const total = lowerOnly + upperAlpha;
            if (total === 0) {
                continue;
            }
            to[offset] = Math.trunc((red * lowerOnly + from[offset] * upperAlpha) / total);
            to[offset + 1] = Math.trunc((green * lowerOnly + from[offset + 1] * upperAlpha) / total);
            to[offset + 2] = Math.trunc((blue * lowerOnly + from[offset + 2] * upperAlpha) / total);
            to[offset + 3] = total;
        }
        return output;
    }

    // Outline Selection render path (OutlineSelectionEffectPlugin.Render). The
    // plugin only writes pixels of the render rectangle, i.e. pixels inside the
    // selection. For such a pixel it looks at every point of the
    // (2 * width + 1) square around it; a point outside the selection (or
    // outside the canvas) is a hit whose weight comes from a round brush
    // matrix: 255 within `width` of the center, 0 from `width + 1`, and in
    // between 255 * (1 - (distance - width)) truncated, or 255 when
    // Anti-alias is off. The strongest hit is the outline alpha; the outline
    // color (opaque) is blended NORMAL over the pixel. The outline therefore
    // lies on the INSIDE of the selection edge (and along the canvas edge,
    // unless Preserve canvas edges is on, which skips pixels within `width` of
    // the canvas border); the selection itself is unchanged. The plugin also
    // scans only the two newest columns of the window after a pixel without a
    // hit (equivalent to a full scan, except right after a pixel skipped by
    // Preserve canvas edges): this is ported as is. A selection point counts
    // as inside when its mask coverage is at least 128 (the plugin's region
    // is not anti-aliased); maskResult() still blends partly covered pixels.
    // A summed-area table of the outside points skips windows without hits.
    static outlineSelection(source, width, height, values, mask) {
        const radius = Math.max(1, Math.min(10, Math.round(values.width)));
        const [red, green, blue] = this.parseColor(values.color);
        const size = radius * 2 + 1;
        const matrix = new Int32Array(size * size);
        for (let i = 0; i < size; ++i) {
            for (let j = 0; j < size; ++j) {
                const distance = Math.sqrt((radius - i) * (radius - i) + (radius - j) * (radius - j));
                if (distance <= radius) {
                    matrix[i * size + j] = 255;
                } else if (distance >= radius + 1) {
                    matrix[i * size + j] = 0;
                } else {
                    matrix[i * size + j] = values.antiAlias
                        ? Math.trunc(255 * (1 - (distance - radius))) : 255;
                }
            }
        }

        // Outside points over the canvas padded by the radius on every side.
        const paddedWidth = width + 2 * radius;
        const paddedHeight = height + 2 * radius;
        const outside = new Uint8Array(paddedWidth * paddedHeight).fill(1);
        const selected = new Uint8Array(width * height);
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                const inside = mask === null || mask[y * width + x] >= 128;
                selected[y * width + x] = inside ? 1 : 0;
                if (inside) {
                    outside[(y + radius) * paddedWidth + x + radius] = 0;
                }
            }
        }
        const tableWidth = paddedWidth + 1;
        const table = new Int32Array(tableWidth * (paddedHeight + 1));
        for (let y = 0; y < paddedHeight; ++y) {
            let rowSum = 0;
            for (let x = 0; x < paddedWidth; ++x) {
                rowSum += outside[y * paddedWidth + x];
                table[(y + 1) * tableWidth + x + 1] = table[y * tableWidth + x + 1] + rowSum;
            }
        }
        // Outside points in padded columns left..right, rows top..bottom (inclusive).
        const countOutside = (left, right, top, bottom) => table[(bottom + 1) * tableWidth + right + 1]
            - table[top * tableWidth + right + 1] - table[(bottom + 1) * tableWidth + left]
            + table[top * tableWidth + left];

        const output = new ImageData(new Uint8ClampedArray(source.data), width, height);
        const from = source.data;
        const to = output.data;
        for (let y = 0; y < height; ++y) {
            let flag = true;
            for (let x = 0; x < width; ++x) {
                if (selected[y * width + x] === 0) {
                    // Not part of the render rectangle: the plugin never visits it.
                    flag = true;
                    continue;
                }
                let best = 0;
                let hit = false;
                const scanned = !values.preserveEdges
                    || (x < width - 1 - radius && y < height - 1 - radius && x > radius && y > radius);
                if (scanned) {
                    const firstColumn = flag ? x - radius : x + radius - 1;
                    // Padded window: column c maps to c + radius.
                    if (countOutside(firstColumn + radius, x + 2 * radius, y, y + 2 * radius) > 0) {
                        for (let k = y - radius; k <= y + radius; ++k) {
                            for (let l = firstColumn; l <= x + radius; ++l) {
                                if (outside[(k + radius) * paddedWidth + l + radius] === 1) {
                                    hit = true;
                                    best = Math.max(best, matrix[(l - (x - radius)) * size + k - (y - radius)]);
                                }
                            }
                        }
                    }
                }
                if (hit) {
                    const offset = (y * width + x) * 4;
                    const lowerAlpha = from[offset + 3];
                    const upperAlpha = best;
                    let lowerOnly = lowerAlpha * (255 - upperAlpha) + 128;
                    lowerOnly = ((lowerOnly >> 8) + lowerOnly) >> 8;
                    const total = lowerOnly + upperAlpha;
                    if (total === 0) {
                        to[offset] = 0;
                        to[offset + 1] = 0;
                        to[offset + 2] = 0;
                        to[offset + 3] = 0;
                    } else {
                        to[offset] = Math.trunc((from[offset] * lowerOnly + red * upperAlpha) / total);
                        to[offset + 1] = Math.trunc((from[offset + 1] * lowerOnly + green * upperAlpha) / total);
                        to[offset + 2] = Math.trunc((from[offset + 2] * lowerOnly + blue * upperAlpha) / total);
                        to[offset + 3] = total;
                    }
                    flag = true;
                } else {
                    flag = false;
                }
            }
        }
        return output;
    }

    // Blur Selection Edge render path (BlurSelectionEdgeEffectPlugin.Render).
    // The plugin renders the host Gaussian Blur with radius 1 over the render
    // rectangle, then walks every pixel of it and copies the SOURCE pixel back
    // when the pixel and its four neighbours (left, up, right, down) are all
    // visible in the selection region. What stays blurred is therefore every
    // selected pixel with at least one 4-neighbour outside the selection or
    // outside the canvas: the one-pixel band just inside the edge (and around
    // holes). Pixels outside the selection are never part of the render
    // rectangle; here maskResult() clips the result to the selection mask, so
    // they keep their source value and partly covered (anti-aliased) edge
    // pixels blend between source and blur. A mask coverage of at least 128
    // counts as selected for the neighbour test (the plugin's region is not
    // anti-aliased). Without a selection the whole canvas is selected, so
    // only the canvas border pixels stay blurred.
    static blurSelectionEdge(source, width, height, mask) {
        const output = this.gaussianBlur(source, width, height, 1, 0);
        const from = source.data;
        const to = output.data;
        const inside = (x, y) => x >= 0 && x < width && y >= 0 && y < height
            && (mask === null || mask[y * width + x] >= 128);
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                if (inside(x, y) && inside(x - 1, y) && inside(x, y - 1)
                    && inside(x + 1, y) && inside(x, y + 1)) {
                    const offset = (y * width + x) * 4;
                    to[offset] = from[offset];
                    to[offset + 1] = from[offset + 1];
                    to[offset + 2] = from[offset + 2];
                    to[offset + 3] = from[offset + 3];
                }
            }
        }
        return output;
    }

    // The plugin's note under Outline Width: objects are groups of
    // non-transparent pixels surrounded by transparent pixels, so a layer
    // needs at least one pixel with alpha 0 and one with alpha above 0.
    // Returns the note, or null when the layer has objects.
    static outlineObjectNotice(source) {
        let transparent = false;
        let opaque = false;
        for (let offset = 3; offset < source.data.length; offset += 4) {
            if (source.data[offset] === 0) {
                transparent = true;
            } else {
                opaque = true;
            }
            if (transparent && opaque) {
                return null;
            }
        }
        return i18n("outlineObjectEffect.noObjectsNotice");
    }

    // Feather Object Pro shows the same note as Outline Object (ObjectExists()
    // in the plugin): the layer needs a pixel with alpha 0 and one above 0.
    static featherObjectNotice(source) {
        return this.outlineObjectNotice(source) === null ? null : i18n("featherObjectEffect.noObjectsNotice");
    }

    // Bevel Object shows the same note as Outline Object.
    static bevelObjectNotice(source) {
        return this.outlineObjectNotice(source) === null ? null : i18n("bevelObjectEffect.noObjectsNotice");
    }

    // Bevel Object, first stage (BevelObjectPlugin.PreRenderSelection,
    // RenderHighlightsLeft / RenderHighlightsRight, PostRenderSelection). The
    // plugin keeps a scratch surface whose alpha byte holds three flags: bit 0
    // (value 1) marks an object pixel (source alpha not 0, inside the
    // selection), bit 1 (value 2) marks "this pixel was an inner pixel of the
    // scan", bit 7 (value 128) marks that a highlight or shadow was assigned.
    // The green byte is 255 where the assigned light was the highlight. Every
    // pixel ORs its light into the scratch, then PostRenderSelection turns the
    // alpha into 255 (assigned) or 0. Row scans run per selection row run, left
    // to right for the default direction (alternate off) and right to left,
    // skipping the first pixel of the run, for the alternate direction. The two
    // scans are ported statement for statement, including the loop counters the
    // plugin changes inside the loops. Returns {solid, green} (Uint8Array, one
    // byte per pixel; solid is 255 or 0).
    //
    // Bevel Selection (BevelSelectionPlugin) uses the same two scans; its
    // PreRenderSelection marks every selected pixel as an object pixel, whatever
    // the layer alpha is. That is the useAlpha = false case.
    static bevelObjectLighting(source, width, height, depth, alternate, selected, useAlpha = true) {
        const total = width * height;
        const alpha = new Uint8Array(total);
        const green = new Uint8Array(total);
        const inRegion = pixel => selected === null || selected[pixel] >= 128;
        for (let pixel = 0; pixel < total; ++pixel) {
            if (inRegion(pixel) && (!useAlpha || source.data[pixel * 4 + 3] !== 0)) {
                alpha[pixel] = 1;
            }
        }
        // light: 0 transparent, 1 highlight, 2 shadow (alpha 128, green 255 / 0)
        const lightAlpha = [0, 128, 128];
        const lightGreen = [0, 255, 0];

        const scanLeft = (i, left, right) => {
            let flag2 = false;
            for (let j = left; j < right; ++j) {
                let light = 0;
                let flag = true;
                let start = -depth;
                if (i > 0 && (alpha[(i - 1) * width + j] & 2) > 0) {
                    start = depth;
                }
                for (let k = start; k <= depth; ++k) {
                    let row = i + k;
                    if (row <= 0) {
                        k -= row;
                        row = 0;
                        light = 1;
                        flag = false;
                        continue;
                    }
                    if (row >= height) {
                        light = 2;
                        break;
                    }
                    let first = -depth;
                    if (flag2) {
                        first = depth;
                    }
                    for (let l = first; l <= depth; ++l) {
                        let column = j + l;
                        if (column <= 0) {
                            l -= column;
                            column = 0;
                            light = 1;
                            flag = false;
                            continue;
                        }
                        if (column >= width) {
                            light = 2;
                            break;
                        }
                        if ((alpha[row * width + column] & 1) === 0) {
                            flag = false;
                            light = 1;
                            if (k <= 0) {
                                k = 0;
                                break;
                            }
                            if (l > 0) {
                                light = 2;
                                k = depth;
                                break;
                            }
                            l = 0;
                        }
                    }
                }
                flag2 = flag;
                const pixel = i * width + j;
                alpha[pixel] |= lightAlpha[light] | (flag ? 2 : 0);
                green[pixel] |= lightGreen[light];
            }
        };

        const scanRight = (i, left, right) => {
            let flag2 = false;
            for (let x = right - 1; x > left; --x) {
                let light = 0;
                let flag = true;
                let start = -depth;
                if (i > 0 && (alpha[(i - 1) * width + x] & 2) > 0) {
                    start = depth;
                }
                for (let j = start; j <= depth; ++j) {
                    let row = i + j;
                    if (row <= 0) {
                        j -= row;
                        row = 0;
                        light = 1;
                        flag = false;
                        continue;
                    }
                    if (row >= height) {
                        light = 2;
                        break;
                    }
                    let first = depth;
                    if (flag2) {
                        first = -depth;
                    }
                    for (let m = first; m >= -depth; --m) {
                        let column = x + m;
                        if (column >= width) {
                            m -= column;
                            column = 0;
                            light = 1;
                            flag = false;
                        } else {
                            if (column <= 0) {
                                light = 2;
                                break;
                            }
                            if ((alpha[row * width + column] & 1) === 0) {
                                flag = false;
                                light = 1;
                                if (j <= 0) {
                                    j = 0;
                                    break;
                                }
                                if (m < 0) {
                                    light = 2;
                                    j = depth;
                                    break;
                                }
                                m = 0;
                            }
                        }
                    }
                }
                flag2 = flag;
                const pixel = i * width + x;
                alpha[pixel] |= lightAlpha[light] | (flag ? 2 : 0);
                green[pixel] |= lightGreen[light];
            }
        };

        for (let i = 0; i < height; ++i) {
            let x = 0;
            while (x < width) {
                if (!inRegion(i * width + x)) {
                    ++x;
                } else {
                    const left = x;
                    while (x < width && inRegion(i * width + x)) {
                        ++x;
                    }
                    if (alternate) {
                        scanRight(i, left, x);
                    } else {
                        scanLeft(i, left, x);
                    }
                }
            }
        }

        const solid = new Uint8Array(total);
        for (let pixel = 0; pixel < total; ++pixel) {
            solid[pixel] = (alpha[pixel] & 0x80) === 0 ? 0 : 255;
        }
        return {solid, green};
    }

    // Bevel Object render path (BevelObjectPlugin.BlurColorAndBlendOp.OnRender).
    // The lighting scratch above is blurred with triangle weights 1, 2 .. r+1 ..
    // 2, 1 (r = Depth) in both directions, counting only scratch pixels with
    // alpha 255 (and, separately, those with green 255, the highlight). With n =
    // weighted solid count and h = weighted highlight count: no solid pixel
    // nearby gives the source pixel (Keep original) or transparent; otherwise
    // the light color is lerp(shadow, highlight, trunc(h * 255 / n) / 255) with
    // alpha trunc(trunc(n * 255 / (sum of weights)^2) * strength). Keep original
    // blends that color over the source pixel (normal blend) and limits the
    // result alpha to the source alpha; otherwise the color is written with its
    // alpha limited to the source alpha. The first and the last pixels of the
    // row are not special in the plugin's sliding window, so the direct sum
    // here gives the same result. Pixels outside the selection are restored by
    // maskResult().
    static bevelObject(source, width, height, values, mask) {
        const depth = Math.max(1, Math.min(50, Math.round(values.depth)));
        const alternate = values.alternate === true;
        const selected = mask instanceof Uint8Array ? mask : null;
        const {solid, green} = this.bevelObjectLighting(source, width, height, depth, alternate, selected);
        return this.bevelRender(source, width, height, values, selected, solid, green, "object");
    }

    // Bevel Selection (BevelSelectionPlugin.OnSetRenderInfo / OnRender). The
    // geometry comes from the selection alone: every selected pixel is an
    // "object" pixel (mask coverage of at least 128, the plugin's region is not
    // anti-aliased), so the bevel follows the marching ants and the layer
    // alpha plays no part in where the light goes. Without a selection the
    // whole canvas is the region (the canvas edge acts as the selection edge).
    // The blur and blend are those of Bevel Object (bevelRender) with the
    // plugin's alpha rules: Keep original image + Keep original alpha keeps the
    // source alpha, Keep original image alone uses the blended alpha, and no
    // Keep original image writes the light color with its own alpha (not
    // limited to the source alpha). Pixels outside the selection are restored
    // by maskResult().
    static bevelSelection(source, width, height, values, mask) {
        const depth = Math.max(1, Math.min(50, Math.round(values.depth)));
        const alternate = values.alternate === true;
        const selected = mask instanceof Uint8Array ? mask : null;
        const {solid, green} = this.bevelObjectLighting(source, width, height, depth, alternate, selected, false);
        return this.bevelRender(source, width, height, values, selected, solid, green, "selection");
    }

    // The blur / light / blend half shared by Bevel Object and Bevel Selection.
    // alphaMode "object" limits the result alpha to the source alpha; "selection"
    // follows values.keepAlpha as described above.
    static bevelRender(source, width, height, values, selected, solid, green, alphaMode) {
        const depth = Math.max(1, Math.min(50, Math.round(values.depth)));
        const strength = Math.max(0, Math.min(1, Number(values.strength)));
        const keep = values.keep !== false;
        const keepAlpha = values.keepAlpha !== false;
        const [highlightRed, highlightGreen, highlightBlue] = this.parseColor(values.highlightColor);
        const [shadowRed, shadowGreen, shadowBlue] = this.parseColor(values.shadowColor);

        const size = depth * 2 + 1;
        const weights = new Int32Array(size);
        let weightSum = 0;
        for (let i = 0; i <= depth; ++i) {
            weights[i] = i + 1;
            weights[size - i - 1] = i + 1;
        }
        for (let i = 0; i < size; ++i) {
            weightSum += weights[i];
        }
        const weightTotal = weightSum * weightSum;

        // Lerp table (Paint.NET ColorBgra.Lerp truncates each channel).
        const lerp = (from, to, fraction) => Math.max(0, Math.min(255, Math.trunc(from + fraction * (to - from))));
        const table = [];
        for (let i = 0; i < 256; ++i) {
            table.push([
                lerp(shadowRed, highlightRed, i / 255),
                lerp(shadowGreen, highlightGreen, i / 255),
                lerp(shadowBlue, highlightBlue, i / 255)
            ]);
        }

        // Vertical pass: weighted counts per column.
        const columnSolid = new Int32Array(width * height);
        const columnLight = new Int32Array(width * height);
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let countSolid = 0;
                let countLight = 0;
                for (let l = 0; l < size; ++l) {
                    const row = y + l - depth;
                    if (row >= 0 && row < height && solid[row * width + x] === 255) {
                        countSolid += weights[l];
                        if (green[row * width + x] === 255) {
                            countLight += weights[l];
                        }
                    }
                }
                columnSolid[y * width + x] = countSolid;
                columnLight[y * width + x] = countLight;
            }
        }

        const output = new ImageData(new Uint8ClampedArray(source.data), width, height);
        const from = source.data;
        const to = output.data;
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                const pixel = y * width + x;
                if (selected !== null && selected[pixel] < 128) {
                    continue;
                }
                let countSolid = 0;
                let countLight = 0;
                for (let k = 0; k < size; ++k) {
                    const column = x + k - depth;
                    if (column >= 0 && column < width) {
                        countSolid += weights[k] * columnSolid[y * width + column];
                        countLight += weights[k] * columnLight[y * width + column];
                    }
                }
                const offset = pixel * 4;
                if (countSolid === 0) {
                    if (!keep) {
                        to[offset] = to[offset + 1] = to[offset + 2] = to[offset + 3] = 0;
                    }
                    continue;
                }
                const coverage = Math.trunc(countSolid * 255 / weightTotal);
                const color = table[Math.trunc(countLight * 255 / countSolid)];
                const lightAlpha = Math.trunc(coverage * strength) & 255;
                const sourceAlpha = from[offset + 3];
                if (keep) {
                    let lowerOnly = sourceAlpha * (255 - lightAlpha) + 128;
                    lowerOnly = ((lowerOnly >> 8) + lowerOnly) >> 8;
                    const totalAlpha = lowerOnly + lightAlpha;
                    if (totalAlpha === 0) {
                        to[offset] = to[offset + 1] = to[offset + 2] = to[offset + 3] = 0;
                    } else {
                        for (let channel = 0; channel < 3; ++channel) {
                            to[offset + channel] = Math.trunc(
                                (from[offset + channel] * lowerOnly + color[channel] * lightAlpha) / totalAlpha);
                        }
                        if (alphaMode === "object") {
                            to[offset + 3] = Math.min(totalAlpha, sourceAlpha);
                        } else {
                            to[offset + 3] = keepAlpha ? sourceAlpha : totalAlpha;
                        }
                    }
                } else {
                    to[offset] = color[0];
                    to[offset + 1] = color[1];
                    to[offset + 2] = color[2];
                    to[offset + 3] = alphaMode === "object" ? Math.min(lightAlpha, sourceAlpha) : lightAlpha;
                }
            }
        }
        return output;
    }

    // Inner Shadow shows the same note as Outline Object.
    static innerShadowObjectNotice(source) {
        return this.outlineObjectNotice(source) === null ? null : i18n("innerShadowObjectEffect.noObjectsNotice");
    }

    // Paint.NET's Motion Blur (Centered off) restricted to the alpha channel,
    // which is all Inner Shadow reads from it. The plugin's own source does
    // not contain this effect; it is Paint.NET's, written here from memory of
    // that effect (inferred, not checked against the reference): the end
    // point is (cos t, -sin t) * distance with t = angle + 180 degrees (in
    // float), the line gets trunc((1 + distance) * 3 / 2) evenly spaced sample
    // points from the pixel itself to the end point, a point outside the image
    // is skipped, the others are bilinear samples, and the result is the mean
    // of the samples (truncated). With angle -45 the samples lie up and to the
    // left of the pixel.
    static motionBlurAlpha(alpha, width, height, angle, distance) {
        const theta = (angle + 180) * 2 * Math.PI / 360;
        const endX = Math.fround(Math.fround(distance) * Math.fround(Math.cos(theta)));
        const endY = Math.fround(-distance * Math.sin(theta));
        const count = Math.trunc((1 + Math.trunc(distance)) * 3 / 2);
        const pointX = new Float64Array(count);
        const pointY = new Float64Array(count);
        for (let i = 0; i < count && count > 1; ++i) {
            pointX[i] = endX * i / (count - 1);
            pointY[i] = endY * i / (count - 1);
        }
        // The fractional part of a point does not depend on the pixel (pixel
        // coordinates are whole numbers), so each point's bilinear weights are
        // computed once.
        const baseX = new Int32Array(count);
        const baseY = new Int32Array(count);
        const weights = new Float64Array(count * 4);
        for (let i = 0; i < count; ++i) {
            baseX[i] = Math.floor(pointX[i]);
            baseY[i] = Math.floor(pointY[i]);
            const fractionX = pointX[i] - baseX[i];
            const fractionY = pointY[i] - baseY[i];
            weights[i * 4] = (1 - fractionX) * (1 - fractionY);
            weights[i * 4 + 1] = fractionX * (1 - fractionY);
            weights[i * 4 + 2] = (1 - fractionX) * fractionY;
            weights[i * 4 + 3] = fractionX * fractionY;
        }
        const output = new Uint8Array(width * height);
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let total = 0;
                let samples = 0;
                for (let i = 0; i < count; ++i) {
                    const sampleX = x + pointX[i];
                    const sampleY = y + pointY[i];
                    if (sampleX >= 0 && sampleY >= 0 && sampleX <= width - 1 && sampleY <= height - 1) {
                        const x0 = x + baseX[i];
                        const y0 = y + baseY[i];
                        const x1 = Math.min(width - 1, x0 + 1);
                        const y1 = Math.min(height - 1, y0 + 1);
                        total += alpha[y0 * width + x0] * weights[i * 4] + alpha[y0 * width + x1] * weights[i * 4 + 1]
                            + alpha[y1 * width + x0] * weights[i * 4 + 2] + alpha[y1 * width + x1] * weights[i * 4 + 3];
                        ++samples;
                    }
                }
                output[y * width + x] = samples > 0 ? Math.trunc(total / samples) : 0;
            }
        }
        return output;
    }

    // Inner Shadow render path (InnerShadowEffectPlugin.OnSetRenderInfo and
    // Render). The plugin builds a scratch layer that is opaque black
    // everywhere except on the object pixels (source alpha not 0), which are
    // transparent. That scratch is motion blurred (Light Angle, Shadow Length,
    // not centered) and then Gaussian blurred (Blur Radius); only the blurred
    // alpha is read. The shadow pixel is the shadow color with alpha =
    // trunc(blurredAlpha * Shadow Strength). Keep original: the shadow pixel
    // is blended over the source pixel (normal blend) and the result alpha is
    // the source alpha. Off: the shadow pixel with its alpha limited to the
    // source alpha. Because the scratch is opaque outside the object, the
    // shadow reaches into the object from the side the motion blur samples
    // (an edge that has transparent pixels up and to the left of it for the
    // default angle), and transparent source pixels always stay transparent.
    // The scratch is built from the whole layer and the plugin renders only
    // the selection's rows, so pixels outside the selection are restored by
    // maskResult().
    static innerShadowObject(source, width, height, values) {
        const angle = Math.max(-180, Math.min(180, Number(values.angle)));
        const length = Math.max(1, Math.min(100, Math.round(values.length)));
        const blur = Math.max(0, Math.min(50, Math.round(values.blur)));
        const strength = Math.max(0, Math.min(1, Number(values.strength)));
        const keep = values.keep !== false;
        const [red, green, blue] = this.parseColor(values.color);
        const from = source.data;

        const scratch = new Uint8Array(width * height);
        for (let pixel = 0; pixel < scratch.length; ++pixel) {
            scratch[pixel] = from[pixel * 4 + 3] !== 0 ? 0 : 255;
        }
        const blurred = this.innerShadowBlurredAlpha(scratch, width, height, angle, length, blur);

        const output = new ImageData(new Uint8ClampedArray(from), width, height);
        const to = output.data;
        for (let offset = 0; offset < from.length; offset += 4) {
            const shadowAlpha = Math.trunc(blurred[offset + 3] * strength) & 255;
            const sourceAlpha = from[offset + 3];
            if (keep) {
                // Paint.NET's normal blend: the shadow is the upper layer.
                let lowerOnly = sourceAlpha * (255 - shadowAlpha) + 128;
                lowerOnly = ((lowerOnly >> 8) + lowerOnly) >> 8;
                const totalAlpha = lowerOnly + shadowAlpha;
                if (totalAlpha === 0) {
                    to[offset] = to[offset + 1] = to[offset + 2] = 0;
                } else {
                    to[offset] = Math.trunc((from[offset] * lowerOnly + red * shadowAlpha) / totalAlpha);
                    to[offset + 1] = Math.trunc((from[offset + 1] * lowerOnly + green * shadowAlpha) / totalAlpha);
                    to[offset + 2] = Math.trunc((from[offset + 2] * lowerOnly + blue * shadowAlpha) / totalAlpha);
                }
                to[offset + 3] = sourceAlpha;
            } else {
                to[offset] = red;
                to[offset + 1] = green;
                to[offset + 2] = blue;
                to[offset + 3] = Math.min(sourceAlpha, shadowAlpha);
            }
        }
        return output;
    }

    // The motion blur + Gaussian blur half shared by both Inner Shadow
    // effects: the scratch alpha (255 = shadow caster) is motion blurred (Light
    // Angle, Shadow Length) and Gaussian blurred (Blur Radius). Returns the
    // blurred RGBA data; only its alpha is read.
    static innerShadowBlurredAlpha(scratch, width, height, angle, length, blur) {
        const moved = this.motionBlurAlpha(scratch, width, height, angle, length);
        const layer = new ImageData(width, height);
        for (let pixel = 0; pixel < moved.length; ++pixel) {
            layer.data[pixel * 4 + 3] = moved[pixel];
        }
        return this.gaussianBlur(layer, width, height, blur, 0).data;
    }

    // Inner Shadow (Selection) render path (SelectionInnerShadowEffectPlugin.
    // OnSetRenderInfo and Render). The scratch layer is opaque black
    // everywhere except on the selected pixels (mask coverage of at least
    // 128, the plugin's region is not anti-aliased), which are transparent;
    // the layer alpha plays no part. The scratch is motion blurred and
    // Gaussian blurred exactly as in Inner Shadow (Object), so the shadow
    // falls into the selection from the unselected side the motion blur
    // samples. Without a selection the whole canvas is the region: the
    // scratch is transparent everywhere and no shadow results. The shadow
    // pixel is the shadow color with alpha = trunc(blurredAlpha * Shadow
    // Strength). Keep original: the plugin's normal blend of the shadow over
    // the source pixel, whose alpha is the blended alpha (not limited to the
    // source alpha, unlike Object). Off: the shadow pixel itself, alpha not
    // limited to the source alpha. Pixels outside the selection are restored
    // by maskResult().
    static innerShadowSelection(source, width, height, values, mask) {
        const angle = Math.max(-180, Math.min(180, Number(values.angle)));
        const length = Math.max(1, Math.min(100, Math.round(values.length)));
        const blur = Math.max(0, Math.min(50, Math.round(values.blur)));
        const strength = Math.max(0, Math.min(1, Number(values.strength)));
        const keep = values.keep !== false;
        const [red, green, blue] = this.parseColor(values.color);
        const from = source.data;

        const scratch = new Uint8Array(width * height);
        for (let pixel = 0; pixel < scratch.length; ++pixel) {
            const selected = !(mask instanceof Uint8Array) || mask[pixel] >= 128;
            scratch[pixel] = selected ? 0 : 255;
        }
        const blurred = this.innerShadowBlurredAlpha(scratch, width, height, angle, length, blur);

        const output = new ImageData(new Uint8ClampedArray(from), width, height);
        const to = output.data;
        for (let offset = 0; offset < from.length; offset += 4) {
            const shadowAlpha = Math.trunc(blurred[offset + 3] * strength) & 255;
            if (keep) {
                const sourceAlpha = from[offset + 3];
                // Paint.NET's normal blend: the shadow is the upper layer.
                let lowerOnly = sourceAlpha * (255 - shadowAlpha) + 128;
                lowerOnly = ((lowerOnly >> 8) + lowerOnly) >> 8;
                const totalAlpha = lowerOnly + shadowAlpha;
                if (totalAlpha === 0) {
                    to[offset] = to[offset + 1] = to[offset + 2] = to[offset + 3] = 0;
                } else {
                    to[offset] = Math.trunc((from[offset] * lowerOnly + red * shadowAlpha) / totalAlpha);
                    to[offset + 1] = Math.trunc((from[offset + 1] * lowerOnly + green * shadowAlpha) / totalAlpha);
                    to[offset + 2] = Math.trunc((from[offset + 2] * lowerOnly + blue * shadowAlpha) / totalAlpha);
                    to[offset + 3] = totalAlpha;
                }
            } else {
                to[offset] = red;
                to[offset + 1] = green;
                to[offset + 2] = blue;
                to[offset + 3] = shadowAlpha;
            }
        }
        return output;
    }

    // Object Shadow Pro shows the same note as Outline Object.
    static objectShadowNotice(source) {
        return this.outlineObjectNotice(source) === null ? null : i18n("objectShadowEffect.noObjectsNotice");
    }

    // The plugin's Rotate / Zoom step on the whole layer (OnSetRenderInfo,
    // PreRender), reduced to the alpha channel: the result has black color
    // and the moved alpha. Paint.NET's Rotate / Zoom is not in reference/; the
    // mapping below is this project's Layers > Rotate / Zoom mapping (the
    // layer is rotated by the angle, squeezed by cos(roll amount) along the
    // roll direction and scaled by zoom, all about the layer center, then
    // moved by the pan), inverted and sampled bilinearly; samples outside the
    // layer are transparent (tiling off). Pan units are half the layer width
    // (x) and half the layer height (y). All of this is inferred.
    static objectShadowSurface(source, width, height, rollAngle, rollDirection, rollAmount, panX, panY, scale) {
        const angle = rollAngle * Math.PI / 180;
        const direction = rollDirection * Math.PI / 180;
        const squeeze = scale * Math.cos(rollAmount * Math.PI / 180);
        const cosAngle = Math.cos(angle);
        const sinAngle = Math.sin(angle);
        const cosDirection = Math.cos(direction);
        const sinDirection = Math.sin(direction);
        const centerX = width / 2;
        const centerY = height / 2;
        const shiftX = panX * width / 2;
        const shiftY = panY * height / 2;
        const from = source.data;
        const output = new ImageData(width, height);
        const alphaAt = (x, y) => x >= 0 && y >= 0 && x < width && y < height ? from[(y * width + x) * 4 + 3] : 0;
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                const qx = x - centerX - shiftX;
                const qy = y - centerY - shiftY;
                const rx = cosAngle * qx - sinAngle * qy;
                const ry = sinAngle * qx + cosAngle * qy;
                const ux = (cosDirection * rx + sinDirection * ry) / squeeze;
                const uy = (-sinDirection * rx + cosDirection * ry) / scale;
                const sx = centerX + cosDirection * ux - sinDirection * uy;
                const sy = centerY + sinDirection * ux + cosDirection * uy;
                if (sx > -1 && sy > -1 && sx < width && sy < height) {
                    const x0 = Math.floor(sx);
                    const y0 = Math.floor(sy);
                    const tx = sx - x0;
                    const ty = sy - y0;
                    const top = alphaAt(x0, y0) * (1 - tx) + alphaAt(x0 + 1, y0) * tx;
                    const bottom = alphaAt(x0, y0 + 1) * (1 - tx) + alphaAt(x0 + 1, y0 + 1) * tx;
                    output.data[(y * width + x) * 4 + 3] = Math.round(top * (1 - ty) + bottom * ty);
                }
            }
        }
        return output;
    }

    // Modern mode of Object Shadow Pro (PreRender and Render, Make3D off,
    // Modern on). The object is smeared with Paint.NET's Motion Blur (Light
    // Direction, distance trunc(Offset * 10), not centered); every pixel with
    // a nonzero blurred alpha becomes opaque. Render then walks that binary
    // shape and anti-aliases its staircase edges, row run by row run and
    // column run by column run, with ramp formulas whose byte arithmetic is
    // the plugin's (a double cast to byte keeps the low 8 bits, a non-finite
    // value is 0, += and -= on alpha wrap). The scans are limited to the
    // selection bounds. The shadow alpha is trunc(ramp alpha * Intensity / 3).
    // Returns one alpha per pixel (0 outside the selection bounds).
    static objectShadowModernAlpha(from, width, height, angle, offset, intensity, bounds) {
        const scratch = new Uint8Array(width * height);
        for (let pixel = 0; pixel < scratch.length; ++pixel) {
            scratch[pixel] = from[pixel * 4 + 3] > 0 ? 255 : 0;
        }
        const distance = Math.max(1, Math.min(200, Math.trunc(offset * 10)));
        const moved = this.motionBlurAlpha(scratch, width, height, angle, distance);
        const wrk = new Uint8Array(width * height);
        for (let pixel = 0; pixel < wrk.length; ++pixel) {
            wrk[pixel] = moved[pixel] > 0 ? 255 : 0;
        }

        const left = bounds.x;
        const top = bounds.y;
        const right = bounds.x + bounds.width;
        const bottom = bounds.y + bounds.height;
        const at = (x, y) => wrk[y * width + x];
        const toByte = value => Number.isFinite(value) ? Math.trunc(value) & 255 : 0;
        const middle = (a, b) => Math.trunc((a + b) / 2);
        // term(c, d, s, t): (c +- 0.5) / d + 0.5 * s / t, the plugin's ramp term
        const term = (c, d, s, t) => c / d + 0.5 * s / t;
        const result = new Uint8Array(width * height);
        for (let i = top; i < bottom; ++i) {
            for (let j = left; j < right; ++j) {
                let a = at(j, i);
                let num = 0;
                if (a > 0) {
                    for (let side = 1; side >= -1; side -= 2) {
                        if (j > left && j < right - 1 && a === 0 && at(j - side, i) === 255) {
                            let k = i;
                            while (at(j, k) === 0 && at(j - side, k) === 255 && k < bottom - 1) {
                                ++k;
                            }
                            let n3 = i;
                            while (at(j, n3) === 0 && at(j - side, n3) === 255 && n3 > top) {
                                --n3;
                            }
                            const mid = middle(k, n3);
                            const first = term(i + 0.5, n3 - k + 1, k + n3, -n3 + k - 1);
                            const second = term(i - 0.5, n3 - k + 1, k + n3, -n3 + k - 1);
                            if (at(j, n3) === 255 && i <= mid) {
                                a = toByte((first + second) * 127);
                            }
                            if (at(j, k) === 255 && i > mid) {
                                a = toByte(255 - (first + second) * 127);
                            }
                        }
                        if (j > left && j < right - 1 && at(j, i) === 255 && at(j - side, i) === 0) {
                            let l = i;
                            while (at(j, l) === 255 && at(j - side, l) === 0 && l < bottom - 1) {
                                ++l;
                            }
                            let n8 = i;
                            while (at(j, n8) === 255 && at(j - side, n8) === 0 && n8 > top) {
                                --n8;
                            }
                            const mid = middle(l, n8);
                            const first = term(i + 0.5, n8 - l + 1, l + n8, -n8 + l - 1);
                            const second = term(i - 0.5, n8 - l + 1, l + n8, -n8 + l - 1);
                            if (at(j, l) === 0 && i > mid) {
                                a = (a + toByte((first + second) * 127)) & 255;
                            }
                            if (at(j, n8) === 0 && i < mid) {
                                a = (a - toByte((first + second) * 127)) & 255;
                            }
                        }
                    }
                    for (let side = 1; side >= -1; side -= 2) {
                        if (i > top && i < bottom - 1 && a === 255 && at(j, i - side) === 0) {
                            let m = j;
                            while (at(m, i) === 255 && at(m, i - side) < 255 && m < right - 1) {
                                ++m;
                            }
                            let n14 = j;
                            while (at(n14, i) === 255 && at(n14, i - side) < 255 && n14 > left) {
                                --n14;
                            }
                            const mid = middle(m, n14);
                            if (at(n14, i) === 0 && j <= mid) {
                                const first = term(j + 0.5, m - n14 - 1, m + n14, n14 - m + 1);
                                const second = term(j - 0.5, m - n14 - 1, m + n14, n14 - m + 1);
                                if (j === mid) {
                                    a = toByte(255 - first / 2 * 127);
                                } else {
                                    a = (a + toByte((first + second) * 127)) & 255;
                                }
                            }
                            if (at(m, i) === 0 && j >= mid) {
                                const first = term(j + 0.5, n14 - m + 1, m + n14, m - n14 - 1);
                                const second = term(j - 0.5, n14 - m + 1, m + n14, m - n14 - 1);
                                if (j === mid) {
                                    a = toByte(255 - second / 2 * 127);
                                } else {
                                    a = (a + toByte((first + second) * 127)) & 255;
                                }
                            }
                        }
                        if (i > top && i < bottom - 1 && a === 0 && at(j, i - side) === 255) {
                            let n = j;
                            while (at(n, i) === 0 && at(n, i - side) === 255 && n < right - 1) {
                                ++n;
                            }
                            let n19 = j;
                            while (at(n19, i) === 0 && at(n19, i - side) === 255 && n19 > left) {
                                --n19;
                            }
                            const mid = middle(n, n19);
                            if (at(n, i) === 255 && j >= mid) {
                                const first = term(j + 0.5, n - n19 - 1, n + n19, n19 - n + 1);
                                const second = term(j - 0.5, n - n19 - 1, n + n19, n19 - n + 1);
                                a = j === mid ? toByte(first / 2 * 127) : toByte((first + second) * 127);
                            }
                            if (at(n19, i) === 255 && j <= mid) {
                                const first = term(j + 0.5, n19 - n + 1, n + n19, n - n19 - 1);
                                const second = term(j - 0.5, n19 - n + 1, n + n19, n - n19 - 1);
                                a = j === mid ? toByte(second / 2 * 127) : toByte((first + second) * 127);
                            }
                        }
                    }
                    num = a;
                }
                result[i * width + j] = toByte(num * (intensity / 3));
            }
        }
        return result;
    }

    // Object Shadow Pro render path (ObjectShadowEffectPlugin.OnSetRenderInfo,
    // PreRender and Render). A shadow alpha is made per pixel from the whole
    // layer, then composed:
    //   2D (3D off, Modern off): the layer alpha is moved by Shadow Offset in
    //     the Light Direction (a pan of Offset / 100 in the direction
    //     (cos(-angle), sin(-angle)), zoom 1 / Background Distance) and then
    //     Gaussian blurred by Focus; shadow alpha = trunc(blurred * Intensity).
    //   Modern (3D off): see objectShadowModernAlpha().
    //   3D: the same Rotate / Zoom, but with the surface angle (roll angle,
    //     direction, amount) and the Pan control instead of the offset.
    // The shadow color is black, or the primary color (alpha 255). Keep
    // shadow only: the result is the shadow color with the shadow alpha. Off:
    // the shadow is the lower layer and the source pixel is blended over it
    // (Paint.NET's normal blend), so the object is kept on top of its shadow.
    // The plugin renders only the selection but builds the shadow from the
    // whole layer, so an object outside the selection can still cast a shadow
    // into it; maskResult() restores everything outside the selection.
    static objectShadow(source, width, height, values, mask) {
        const clamp = (value, min, max) => Math.max(min, Math.min(max, Number(value)));
        const make3D = values.make3D === true;
        const modern = values.modern === true && !make3D;
        const angle = clamp(values.angle, -180, 180);
        const offset = clamp(values.offset, 0.1, 20);
        const zoom = clamp(values.zoom, 0.6, 16);
        const focus = Math.round(clamp(values.focus, 1, 100));
        const intensity = clamp(values.intensity, 0, 1);
        const palette = values.primaryColor === true ? this.paletteColor(true) : null;
        const [red, green, blue] = this.parseColor(palette || "#000000");
        const from = source.data;
        const pixels = width * height;

        const shadow = new Uint8Array(pixels);
        if (modern) {
            const bounds = PluginPixels.selectionBounds(mask, width, height);
            shadow.set(this.objectShadowModernAlpha(from, width, height, angle, offset, intensity, bounds));
        } else {
            let surface;
            if (make3D) {
                surface = this.objectShadowSurface(source, width, height,
                    clamp(values.rollAngle, -180, 180), clamp(values.rollDirection, -180, 180),
                    clamp(values.rollAmount, 0, 90), clamp(values.panX, -1, 1), clamp(values.panY, -1, 1), 1 / zoom);
            } else {
                const direction = -angle * Math.PI / 180;
                surface = this.objectShadowSurface(source, width, height, 0, 0, 0,
                    offset * Math.cos(direction) / 100, offset * Math.sin(direction) / 100, 1 / zoom);
            }
            const blurred = this.gaussianBlur(surface, width, height, focus, 0).data;
            for (let pixel = 0; pixel < pixels; ++pixel) {
                shadow[pixel] = Math.trunc(blurred[pixel * 4 + 3] * intensity) & 255;
            }
        }

        const output = new ImageData(new Uint8ClampedArray(from), width, height);
        const to = output.data;
        for (let pixel = 0, offsetData = 0; pixel < pixels; ++pixel, offsetData += 4) {
            const shadowAlpha = shadow[pixel];
            const sourceAlpha = from[offsetData + 3];
            if (values.shadowOnly === true || sourceAlpha === 0) {
                to[offsetData] = red;
                to[offsetData + 1] = green;
                to[offsetData + 2] = blue;
                to[offsetData + 3] = shadowAlpha;
            } else if (sourceAlpha === 255) {
                // fully opaque source pixel: it hides the shadow
                continue;
            } else {
                // Paint.NET's normal blend: the source is the upper layer.
                let lowerOnly = shadowAlpha * (255 - sourceAlpha) + 128;
                lowerOnly = ((lowerOnly >> 8) + lowerOnly) >> 8;
                const totalAlpha = lowerOnly + sourceAlpha;
                to[offsetData] = Math.trunc((red * lowerOnly + from[offsetData] * sourceAlpha) / totalAlpha);
                to[offsetData + 1] = Math.trunc((green * lowerOnly + from[offsetData + 1] * sourceAlpha) / totalAlpha);
                to[offsetData + 2] = Math.trunc((blue * lowerOnly + from[offsetData + 2] * sourceAlpha) / totalAlpha);
                to[offsetData + 3] = Math.min(255, totalAlpha);
            }
        }
        return output;
    }

    // The plugin's mask for Feather Radius > 1 (PreRender): a gray image that is
    // black where alpha > 0 and white where alpha is 0, grown with a Median
    // (percentile 100, which is the neighborhood maximum, so the white grows
    // and the object shrinks) and then Gaussian blurred, both with radius
    // r = num - 1 where num is the Feather Radius, minus one when it is above 2.
    // The Median neighborhood is a disc (per row half width floor(sqrt(r*r -
    // dy*dy))), which is what the maximum of a binary image needs; the white
    // test uses a running count per row so it stays fast. Returns the red
    // channel of the blurred image (the plugin only reads R).
    static featherObjectMask(source, width, height, featherRadius) {
        const num = featherRadius > 2 ? featherRadius - 1 : featherRadius;
        const white = new Uint8Array(width * height);
        for (let pixel = 0; pixel < white.length; ++pixel) {
            white[pixel] = source.data[pixel * 4 + 3] === 0 ? 1 : 0;
        }
        return this.featherGrownMask(white, width, height, num - 1, num - 1);
    }

    // The shared Median (percentile 100) plus Gaussian Blur stage of the two
    // feather plugins: `white` holds 1 for the white pixels of the gray image
    // (0 is black). The white grows by a disc of growRadius, then the gray
    // image is blurred with blurRadius. Returns the red channel (one byte per
    // pixel).
    static featherGrownMask(white, width, height, growRadius, blurRadius) {
        const radius = growRadius;
        // counts[y * (width + 1) + x] = count of white pixels left of x in row y.
        const counts = new Int32Array((width + 1) * height);
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                counts[y * (width + 1) + x + 1] = counts[y * (width + 1) + x] + white[y * width + x];
            }
        }
        const halfWidths = [];
        for (let dy = -radius; dy <= radius; ++dy) {
            halfWidths.push(Math.floor(Math.sqrt(radius * radius - dy * dy)));
        }
        const gray = new ImageData(width, height);
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let white = false;
                for (let row = 0; row < halfWidths.length && !white; ++row) {
                    const sy = y + row - radius;
                    if (sy >= 0 && sy < height) {
                        const left = Math.max(0, x - halfWidths[row]);
                        const right = Math.min(width - 1, x + halfWidths[row]);
                        white = counts[sy * (width + 1) + right + 1] - counts[sy * (width + 1) + left] > 0;
                    }
                }
                const offset = (y * width + x) * 4;
                gray.data[offset] = gray.data[offset + 1] = gray.data[offset + 2] = white ? 255 : 0;
                gray.data[offset + 3] = 255;
            }
        }
        const blurred = this.gaussianBlur(gray, width, height, blurRadius, 0).data;
        const red = new Uint8Array(width * height);
        for (let pixel = 0; pixel < red.length; ++pixel) {
            red[pixel] = blurred[pixel * 4];
        }
        return red;
    }

    // Feather Selection Pro render path (FeatherSelectionEffectPlugin.PreRender
    // and Render). The plugin builds a gray work image that is white
    // everywhere and black inside the selection region, grows the white with a
    // Median (percentile 100, the neighborhood maximum, so the black selection
    // shrinks by Feather Radius) and Gaussian blurs it with the same radius.
    // The red channel R of that image is the falloff: 0 deep inside the
    // selection, rising to 255 at and beyond the (eroded) edge. Render then
    // writes, for every pixel, the source pixel with a new alpha. Combine
    // alpha on: alpha = trunc(alpha * (255 - R) / 255). Off: a pixel with
    // alpha > 0 gets alpha = 255 - R, a pixel with alpha 0 is copied. The
    // colors never change.
    //
    // Inside and outside: the plugin's render rectangle is the selection, so
    // only selected pixels get the falloff; everything outside the selection
    // (and the holes) keeps the source. Here maskResult() clips the result to
    // the selection mask the same way, blending partly covered edge pixels by
    // coverage. A mask coverage of at least 128 counts as selected for the work
    // image (the plugin's region is not anti-aliased). The selection itself is
    // not changed, only pixels. Without a selection the whole canvas is black,
    // so nothing is feathered (the canvas edge is not an edge of the region).
    static featherSelection(source, width, height, values, mask) {
        const radius = Math.max(1, Math.min(10, Math.round(values.radius)));
        const combine = values.combineAlpha !== false;
        const white = new Uint8Array(width * height);
        for (let pixel = 0; pixel < white.length; ++pixel) {
            white[pixel] = mask === null || mask[pixel] >= 128 ? 0 : 1;
        }
        const red = this.featherGrownMask(white, width, height, radius, radius);
        const output = new ImageData(new Uint8ClampedArray(source.data), width, height);
        const from = source.data;
        const to = output.data;
        for (let pixel = 0, offset = 0; pixel < red.length; ++pixel, offset += 4) {
            if (combine) {
                to[offset + 3] = Math.trunc(from[offset + 3] * ((255 - red[pixel]) / 255));
            } else if (from[offset + 3] > 0) {
                to[offset + 3] = 255 - red[pixel];
            }
        }
        return output;
    }

    // Feather Object Pro render path (FeatherObjectEffectPlugin.PreRender and
    // Render). Two families, chosen by Feather Radius:
    //
    // Radius 3..10: the mask above is the feather. Combine alpha on: every
    // pixel keeps its color and gets alpha = trunc(alpha * (255 - R) / 255).
    // Off: pixels with alpha > 0 get alpha = 255 - R, pixels with alpha 0 are
    // left exactly as they are. The feather only fades the object inward.
    //
    // Radius 1 and 2: a work image holds the silhouette with a binary alpha
    // (radius 1: every pixel with alpha > 0 becomes 255; radius 2: alpha is 0
    // where the mask above is above 190, else 255; the colors, including the
    // color under alpha 0, are the source colors). Render then anti-aliases the
    // staircase edge of that silhouette. For each pixel next to an edge it
    // measures, along the run of edge pixels, how far the pixel is from the
    // run's ends, and sets a ramp alpha (up to about 127). The ramp formulas
    // are the plugin's, including its byte arithmetic: a double cast to byte
    // keeps the low 8 bits of the truncated integer (so a negative or
    // above-255 ramp value wraps, which the plugin relies on), a non-finite
    // value is 0, and += and -= on alpha wrap too. A pixel that becomes
    // transparent-to-partial takes the color of its opaque neighbor. Finally,
    // with Combine alpha on, pixels that are still alpha 255 in the work image
    // get the source pixel back (keeping their original alpha); with it off the
    // work pixel is kept, which makes the silhouette fully opaque.
    //
    // The plugin limits all scans to EnvironmentParameters.SelectionBounds
    // (the bounding rectangle of the selection, the whole layer without one):
    // the first and last column and row of that rectangle are never feathered
    // by the edge pass, and runs stop at it. That rectangle is not an alpha
    // edge; the alpha edge is the 0 / 255 boundary of the silhouette. The
    // selection's exact shape is applied afterwards by maskResult().
    static featherObject(source, width, height, values, mask) {
        const radius = Math.max(1, Math.min(10, Math.round(values.radius)));
        const combine = values.combineAlpha !== false;
        const from = source.data;
        const output = new ImageData(new Uint8ClampedArray(from), width, height);
        const to = output.data;

        if (radius > 2) {
            const red = this.featherObjectMask(source, width, height, radius);
            for (let pixel = 0, offset = 0; pixel < red.length; ++pixel, offset += 4) {
                if (combine) {
                    to[offset + 3] = Math.trunc(from[offset + 3] * ((255 - red[pixel]) / 255));
                } else if (from[offset + 3] > 0) {
                    to[offset + 3] = 255 - red[pixel];
                }
            }
            return output;
        }

        const wrk = new Uint8ClampedArray(from);
        if (radius === 1) {
            for (let offset = 3; offset < wrk.length; offset += 4) {
                if (wrk[offset] !== 0) {
                    wrk[offset] = 255;
                }
            }
        } else {
            const red = this.featherObjectMask(source, width, height, radius);
            for (let pixel = 0; pixel < red.length; ++pixel) {
                wrk[pixel * 4 + 3] = red[pixel] > 190 ? 0 : 255;
            }
        }

        const bounds = PluginPixels.selectionBounds(mask, width, height);
        const selectionLeft = bounds.x;
        const selectionTop = bounds.y;
        const selectionRight = bounds.x + bounds.width;
        const selectionBottom = bounds.y + bounds.height;
        const alphaAt = (x, y) => wrk[(y * width + x) * 4 + 3];
        const toByte = value => Number.isFinite(value) ? Math.trunc(value) & 255 : 0;
        const half = (a, b) => Math.trunc((a + b) / 2);
        // The two ramp terms of the plugin, c = pixel coordinate, d1 / d2 the
        // two run divisors and s the sum of the run's end coordinates.
        const termA = (c, d1, d2, s) => (c + 0.5) / d1 + 0.5 * s / d2;
        const termB = (c, d1, d2, s) => (c - 0.5) / d1 + 0.5 * s / d2;
        let valueR = 0;
        let valueG = 0;
        let valueB = 0;
        let valueA = 0;
        const setValue = (x, y) => {
            let offset = (y * width + x) * 4;
            valueR = wrk[offset];
            valueG = wrk[offset + 1];
            valueB = wrk[offset + 2];
            valueA = wrk[offset + 3];
        };

        for (let i = selectionTop; i < selectionBottom; ++i) {
            for (let j = selectionLeft; j < selectionRight; ++j) {
                setValue(j, i);
                // Horizontal edges
                for (let num = 1; num >= -1; num -= 2) {
                    const insideColumns = j > selectionLeft && j < selectionRight - 1;
                    if (insideColumns && valueA === 0 && alphaAt(j - num, i) === 255) {
                        let k = i;
                        while (alphaAt(j, k) === 0 && alphaAt(j - num, k) === 255 && k < selectionBottom - 1) {
                            ++k;
                        }
                        let top = i;
                        while (alphaAt(j, top) === 0 && alphaAt(j - num, top) === 255 && top > selectionTop) {
                            --top;
                        }
                        if (alphaAt(j, top) === 255 && i <= half(k, top)) {
                            const sum = termA(i, top - k + 1, -top + k - 1, k + top)
                                + termB(i, top - k + 1, -top + k - 1, k + top);
                            setValue(j - num, i);
                            valueA = toByte(sum * 127);
                        }
                        if (alphaAt(j, k) === 255 && i > half(k, top)) {
                            const sum = termA(i, top - k + 1, -top + k - 1, k + top)
                                + termB(i, top - k + 1, -top + k - 1, k + top);
                            setValue(j - num, i);
                            valueA = toByte(255 - sum * 127);
                        }
                    }
                    if (insideColumns && alphaAt(j, i) === 255 && alphaAt(j - num, i) === 0) {
                        let bottom = i;
                        while (alphaAt(j, bottom) === 255 && alphaAt(j - num, bottom) === 0
                            && bottom < selectionBottom - 1) {
                            ++bottom;
                        }
                        let top = i;
                        while (alphaAt(j, top) === 255 && alphaAt(j - num, top) === 0 && top > selectionTop) {
                            --top;
                        }
                        if (alphaAt(j, bottom) === 0 && i > half(bottom, top)) {
                            const sum = termA(i, top - bottom + 1, -top + bottom - 1, bottom + top)
                                + termB(i, top - bottom + 1, -top + bottom - 1, bottom + top);
                            valueA = (valueA + toByte(sum * 127)) & 255;
                        }
                        if (alphaAt(j, top) === 0 && i < half(bottom, top)) {
                            const sum = termA(i, top - bottom + 1, -top + bottom - 1, bottom + top)
                                + termB(i, top - bottom + 1, -top + bottom - 1, bottom + top);
                            valueA = (valueA - toByte(sum * 127)) & 255;
                        }
                    }
                }
                // Vertical edges
                for (let num = 1; num >= -1; num -= 2) {
                    const insideRows = i > selectionTop && i < selectionBottom - 1;
                    if (insideRows && valueA === 255 && alphaAt(j, i - num) === 0) {
                        let right = j;
                        while (alphaAt(right, i) === 255 && alphaAt(right, i - num) < 255
                            && right < selectionRight - 1) {
                            ++right;
                        }
                        let left = j;
                        while (alphaAt(left, i) === 255 && alphaAt(left, i - num) < 255 && left > selectionLeft) {
                            --left;
                        }
                        if (alphaAt(left, i) === 0 && j <= half(right, left)) {
                            const first = termA(j, right - left - 1, left - right + 1, right + left);
                            const second = termB(j, right - left - 1, left - right + 1, right + left);
                            if (j === half(right, left)) {
                                valueA = toByte(255 - first / 2 * 127);
                            } else {
                                valueA = (valueA + toByte((first + second) * 127)) & 255;
                            }
                        }
                        if (alphaAt(right, i) === 0 && j >= half(right, left)) {
                            const first = termA(j, left - right + 1, right - left - 1, right + left);
                            const second = termB(j, left - right + 1, right - left - 1, right + left);
                            if (j === half(right, left)) {
                                valueA = toByte(255 - second / 2 * 127);
                            } else {
                                valueA = (valueA + toByte((first + second) * 127)) & 255;
                            }
                        }
                    }
                    if (insideRows && valueA === 0 && alphaAt(j, i - num) === 255) {
                        let right = j;
                        while (alphaAt(right, i) === 0 && alphaAt(right, i - num) === 255
                            && right < selectionRight - 1) {
                            ++right;
                        }
                        let left = j;
                        while (alphaAt(left, i) === 0 && alphaAt(left, i - num) === 255 && left > selectionLeft) {
                            --left;
                        }
                        if (alphaAt(right, i) === 255 && j >= half(right, left)) {
                            setValue(j, i - num);
                            const first = termA(j, right - left - 1, left - right + 1, right + left);
                            const second = termB(j, right - left - 1, left - right + 1, right + left);
                            if (j === half(right, left)) {
                                valueA = toByte(first / 2 * 127);
                            } else {
                                valueA = toByte((first + second) * 127);
                            }
                        }
                        if (alphaAt(left, i) === 255 && j <= half(right, left)) {
                            setValue(j, i - num);
                            const first = termA(j, left - right + 1, right - left - 1, right + left);
                            const second = termB(j, left - right + 1, right - left - 1, right + left);
                            if (j === half(right, left)) {
                                valueA = toByte(second / 2 * 127);
                            } else {
                                valueA = toByte((first + second) * 127);
                            }
                        }
                    }
                }
                if (!combine || valueA !== 255) {
                    const offset = (i * width + j) * 4;
                    to[offset] = valueR;
                    to[offset + 1] = valueG;
                    to[offset + 2] = valueB;
                    to[offset + 3] = valueA;
                }
            }
        }
        return output;
    }

    static clouds(_source, width, height, values) {
        const output = new ImageData(width, height);
        const noise = new Float64Array(width * height);
        let amplitude = 1;
        let divisor = Math.floor(values.scale);
        for (let octave = 0; octave < 12 && amplitude > .03 && divisor > 0; ++octave) {
            this.accumulatePerlinOctave(noise, width, height, divisor,
                values.seed + octave, amplitude);
            divisor >>= 1;
            amplitude *= values.roughness;
        }
        for (let pixel = 0, offset = 0; pixel < noise.length; ++pixel, offset += 4) {
            const color = this.clamp01((noise[pixel] + 1) / 2) * 255;
            output.data[offset] = output.data[offset + 1] = output.data[offset + 2] = color;
            output.data[offset + 3] = 255;
        }
        return output;
    }

    // Flames plugin render path, in the plugin's stage order:
    //   1. Clouds (Scale, Roughness, Seed, Normal blend) fill the destination.
    //   2. The source pixel is desaturated (Paint.NET intensity, alpha kept).
    //   3. The desaturated pixel is Overlay-blended as the bottom layer under
    //      the clouds' pixel, so transparent source pixels show the clouds.
    //   4. Unless Black and White is on: B = clamp((G - 204) * 5), then
    //      G = clamp((G - 140) * 2.2173) from the blended G; R is kept.
    // The selection is applied by apply(), which restores pixels outside it.
    static flames(source, width, height, values) {
        const clouds = this.clouds(source, width, height, {
            scale: values.scale, roughness: values.roughness, seed: values.seed
        });
        const output = new ImageData(width, height);
        const clampToByte = value => value < 0 ? 0 : value > 255 ? 255 : Math.trunc(value);
        for (let offset = 0; offset < source.data.length; offset += 4) {
            // Desaturate
            const intensity = (7471 * source.data[offset + 2] + 38470 * source.data[offset + 1]
                + 19595 * source.data[offset]) >> 16;
            const alpha = source.data[offset + 3];
            const cloud = clouds.data[offset];
            // Overlay, with the desaturated source below the clouds
            const blended = intensity < 128
                ? Math.floor(2 * intensity * cloud / 255)
                : 255 - Math.floor(2 * (255 - intensity) * (255 - cloud) / 255);
            // The clouds are opaque, so the source's alpha weights the blend
            const gray = Math.floor((cloud * (255 - alpha) + blended * alpha) / 255);
            if (values.blackAndWhite) {
                output.data[offset] = output.data[offset + 1] = output.data[offset + 2] = gray;
            } else {
                output.data[offset] = gray;
                output.data[offset + 1] = clampToByte((gray - 140) * 2.2173);
                output.data[offset + 2] = clampToByte((gray - 204) * 5);
            }
            output.data[offset + 3] = 255;
        }
        return output;
    }

    // HSV Gradients plugin (BoltBait's Gradient Effect v4.5), the plugin's own
    // RGB <-> HSV helpers: hue in degrees, saturation and value in 0..1, and
    // hue -999 for a gray color (never used here: a gray end color switches
    // the interpolation to RGB, as the plugin does).
    static evanRgbToHsv(red, green, blue) {
        const r = red / 255;
        const g = green / 255;
        const b = blue / 255;
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const delta = max - min;
        let hue = -999;
        let saturation = 0;
        if (max !== 0) {
            saturation = delta / max;
            if (max !== min) {
                if (r === max) {
                    hue = (g - b) / delta * 60;
                } else if (g === max) {
                    hue = (2 + (b - r) / delta) * 60;
                } else {
                    hue = (4 + (r - g) / delta) * 60;
                }
                if (hue < 0) {
                    hue += 360;
                }
            }
        }
        return {hue, saturation, value: max};
    }

    static evanAngle(angle) {
        if (angle >= 360) {
            angle -= Math.floor(angle / 360) * 360;
        }
        if (angle < 0) {
            angle += 360;
        }
        return angle;
    }

    // Channel values are truncated, not rounded, like the plugin's (int) casts.
    static evanHsvToRgb(hue, saturation, value) {
        if (saturation === 0 || hue === -999) {
            const gray = Math.trunc(value * 255) & 255;
            return [gray, gray, gray];
        }
        if (hue >= 360) {
            hue = this.evanAngle(hue);
        }
        let r = value;
        let g = value;
        let b = value;
        const sector = Math.floor(hue / 60);
        const fraction = hue / 60 - sector;
        const p = value * (1 - saturation);
        const q = value * (1 - fraction * saturation);
        const t = value * (1 - (1 - fraction) * saturation);
        switch (sector) {
            case 0: g = t; b = p; break;
            case 1: r = q; b = p; break;
            case 2: r = p; b = t; break;
            case 3: r = p; g = q; break;
            case 4: r = t; g = p; break;
            case 5: g = p; b = q; break;
            default: break;
        }
        return [Math.trunc(r * 255) & 255, Math.trunc(g * 255) & 255, Math.trunc(b * 255) & 255];
    }

    // HSV Gradients plugin render path. The gradient is framed by the
    // selection bounds (the whole image with no selection). From and To are
    // colors with their own alpha; the pixel's alpha is always replaced by the
    // gradient's alpha, and with Alpha Only the colors are left alone. The
    // eight styles pick a position t along the gradient:
    //   vertical (y - top) / height, horizontal (x - left) / width,
    //   diagonal / diagonal (other): half of the colors' difference along each
    //   axis, the second one running the x half backward from the midpoint,
    //   radial corner / side: distance from the bounds center over the
    //   center-to-corner / smaller center-to-side distance, the To color
    //   beyond it, square: the smaller of the distances to the left/right and
    //   top/bottom edges over the half extents, conical: |atan2| / 180 degrees.
    // RGB interpolates each channel; the HSV types interpolate hue (short or
    // long way round), saturation and value. If either color is gray the plugin
    // falls back to RGB. Pixels outside the selection are restored by
    // maskResult().
    static hsvGradients(source, width, height, values, mask) {
        const bounds = PluginPixels.selectionBounds(mask, width, height);
        const output = new ImageData(new Uint8ClampedArray(source.data), width, height);
        const data = output.data;
        const toByte = value => Number.isFinite(value) ? Math.trunc(value) & 255 : 0;
        const parse = hex => [
            parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)
        ];
        const [r, g, b] = parse(values.fromColor);
        const [r2, g2, b2] = parse(values.toColor);
        const a = values.fromAlpha;
        const a2 = values.toAlpha;
        const alphaOnly = values.alphaOnly;
        const style = ["vertical", "horizontal", "diagonal", "diagonalOther", "radialCorner", "radialSide",
            "square", "conical"].indexOf(values.style);
        let type = ["rgb", "hsvShort", "hsvLong"].indexOf(values.type);
        const signA = a > a2 ? -1 : 1;
        const diffA = Math.abs(a2 - a);
        if ((r === g && r === b) || (r2 === g2 && r2 === b2)) {
            type = 0;
        }
        const from = this.evanRgbToHsv(r, g, b);
        const to = this.evanRgbToHsv(r2, g2, b2);
        const diffR = Math.abs(r2 - r);
        const diffG = Math.abs(g2 - g);
        const diffB = Math.abs(b2 - b);
        const signR = r > r2 ? -1 : 1;
        const signG = g > g2 ? -1 : 1;
        const signB = b > b2 ? -1 : 1;
        let diffH = 0;
        let signH = 1;
        if (type === 1) {
            if (Math.abs(from.hue - to.hue) > 180) {
                if (from.hue > to.hue) {
                    diffH = 360 - from.hue + to.hue;
                } else {
                    diffH = 360 - to.hue + from.hue;
                    signH = -1;
                }
            } else {
                diffH = Math.abs(from.hue - to.hue);
                if (from.hue > to.hue) {
                    signH = -1;
                }
            }
        } else if (type === 2) {
            if (Math.abs(from.hue - to.hue) > 180) {
                diffH = Math.abs(from.hue - to.hue);
                if (from.hue > to.hue) {
                    signH = -1;
                }
            } else if (from.hue > to.hue) {
                diffH = 360 - from.hue + to.hue;
            } else {
                diffH = 360 - to.hue + from.hue;
                signH = -1;
            }
        }
        const diffS = Math.abs(from.saturation - to.saturation);
        const signS = from.saturation > to.saturation ? -1 : 1;
        const diffV = Math.abs(from.value - to.value);
        const signV = from.value > to.value ? -1 : 1;
        // The plugin halves the integer channel differences with integer math
        const halfR = Math.trunc(diffR / 2);
        const halfG = Math.trunc(diffG / 2);
        const halfB = Math.trunc(diffB / 2);
        const halfA = Math.trunc(diffA / 2);
        const midR = r + signR * halfR;
        const midG = g + signG * halfG;
        const midB = b + signB * halfB;
        const midA = a + signA * halfA;
        const midHue = this.evanAngle(from.hue + signH * (diffH / 2));
        const midSaturation = from.saturation + signS * (diffS / 2);
        const midValue = from.value + signV * (diffV / 2);

        const left = bounds.x;
        const top = bounds.y;
        const right = bounds.x + bounds.width;
        const bottom = bounds.y + bounds.height;
        const gradientHeight = bottom - top;
        const gradientWidth = right - left;
        const centerX = Math.trunc(gradientWidth / 2) + left;
        const centerY = Math.trunc(gradientHeight / 2) + top;
        let radius = 0;
        if (style === 4) {
            radius = Math.sqrt((centerX - left) * (centerX - left) + (centerY - top) * (centerY - top));
        } else if (style === 5) {
            radius = Math.min(centerX - left, centerY - top);
        }
        // The pixel at position t along the plugin's linear ramp (RGB or HSV)
        const ramp = (t, pixel) => {
            if (!alphaOnly) {
                if (type === 0) {
                    pixel[0] = toByte(r + signR * (t * diffR));
                    pixel[1] = toByte(g + signG * (t * diffG));
                    pixel[2] = toByte(b + signB * (t * diffB));
                } else {
                    const rgb = this.evanHsvToRgb(this.evanAngle(from.hue + signH * (t * diffH)),
                        from.saturation + signS * (t * diffS), from.value + signV * (t * diffV));
                    pixel[0] = rgb[0];
                    pixel[1] = rgb[1];
                    pixel[2] = rgb[2];
                }
            }
            pixel[3] = toByte(a + signA * (t * diffA));
        };
        const pixel = [0, 0, 0, 0];

        for (let y = top; y < bottom; ++y) {
            for (let x = left; x < right; ++x) {
                const offset = (y * width + x) * 4;
                pixel[0] = data[offset];
                pixel[1] = data[offset + 1];
                pixel[2] = data[offset + 2];
                pixel[3] = data[offset + 3];
                const tx = (x - left) / gradientWidth;
                const ty = (y - top) / gradientHeight;
                switch (style) {
                    case 0:
                        ramp(ty, pixel);
                        break;
                    case 1:
                        ramp(tx, pixel);
                        break;
                    case 2:
                        if (!alphaOnly) {
                            if (type === 0) {
                                pixel[0] = toByte(toByte(r + signR * (ty * halfR)) + signR * (tx * halfR));
                                pixel[1] = toByte(toByte(g + signG * (ty * halfG)) + signG * (tx * halfG));
                                pixel[2] = toByte(toByte(b + signB * (ty * halfB)) + signB * (tx * halfB));
                            } else {
                                const hue = from.hue + signH * (ty * (diffH / 2));
                                const saturation = from.saturation + signS * (ty * (diffS / 2));
                                const value = from.value + signV * (ty * (diffV / 2));
                                const rgb = this.evanHsvToRgb(
                                    this.evanAngle(hue + signH * (tx * (diffH / 2))),
                                    saturation + signS * (tx * (diffS / 2)),
                                    value + signV * (tx * (diffV / 2)));
                                pixel[0] = rgb[0];
                                pixel[1] = rgb[1];
                                pixel[2] = rgb[2];
                            }
                        }
                        pixel[3] = toByte(toByte(a + signA * (ty * halfA)) + signA * (tx * halfA));
                        break;
                    case 3:
                        if (!alphaOnly) {
                            if (type === 0) {
                                pixel[0] = toByte(toByte(midR + signR * (ty * halfR)) - signR * (tx * halfR));
                                pixel[1] = toByte(toByte(midG + signG * (ty * halfG)) - signG * (tx * halfG));
                                pixel[2] = toByte(toByte(midB + signB * (ty * halfB)) - signB * (tx * halfB));
                            } else {
                                const hue = midHue + signH * (ty * (diffH / 2));
                                const saturation = midSaturation + signS * (ty * (diffS / 2));
                                const value = midValue + signV * (ty * (diffV / 2));
                                const rgb = this.evanHsvToRgb(
                                    this.evanAngle(hue - signH * (tx * (diffH / 2))),
                                    saturation - signS * (tx * (diffS / 2)),
                                    value - signV * (tx * (diffV / 2)));
                                pixel[0] = rgb[0];
                                pixel[1] = rgb[1];
                                pixel[2] = rgb[2];
                            }
                        }
                        pixel[3] = toByte(toByte(midA + signA * (ty * halfA)) - signA * (tx * halfA));
                        break;
                    case 4:
                    case 5: {
                        const distance = Math.sqrt((centerX - x) * (centerX - x) + (centerY - y) * (centerY - y));
                        if (distance < radius) {
                            ramp(distance / radius, pixel);
                        } else {
                            if (!alphaOnly) {
                                pixel[0] = r2;
                                pixel[1] = g2;
                                pixel[2] = b2;
                            }
                            pixel[3] = a2;
                        }
                        break;
                    }
                    case 6: {
                        const nearX = Math.min(Math.abs(x - left), Math.abs(x - right)) / (centerX - left);
                        const nearY = Math.min(Math.abs(y - top), Math.abs(y - bottom)) / (centerY - top);
                        ramp(nearX > nearY ? nearY : nearX, pixel);
                        break;
                    }
                    default: {
                        let angle = Math.atan2(y - centerY, x - centerX) * (180 / Math.PI);
                        if (angle < 0) {
                            angle *= -1;
                        }
                        ramp(angle / 180, pixel);
                        break;
                    }
                }
                data[offset] = pixel[0];
                data[offset + 1] = pixel[1];
                data[offset + 2] = pixel[2];
                data[offset + 3] = pixel[3];
            }
        }
        return output;
    }

    static accumulatePerlinOctave(output, width, height, divisor, seed, amplitude) {
        // All pixels in an octave reuse a comparatively small lattice of
        // gradient vectors. Precompute those gradients once instead of hashing
        // and evaluating sin/cos four times per pixel.
        const xCells = new Int32Array(width);
        const xFractions = new Float64Array(width);
        const xFades = new Float64Array(width);
        const yCells = new Int32Array(height);
        const yFractions = new Float64Array(height);
        const yFades = new Float64Array(height);
        let minCellX = Infinity, maxCellX = -Infinity;
        let minCellY = Infinity, maxCellY = -Infinity;
        const fade = value => value * value * value * (value * (value * 6 - 15) + 10);
        for (let x = 0; x < width; ++x) {
            const coordinate = (2 * x - width) / divisor;
            const cell = Math.floor(coordinate);
            const fraction = coordinate - cell;
            xCells[x] = cell;
            xFractions[x] = fraction;
            xFades[x] = fade(fraction);
            minCellX = Math.min(minCellX, cell);
            maxCellX = Math.max(maxCellX, cell);
        }
        for (let y = 0; y < height; ++y) {
            const coordinate = (2 * y - height) / divisor;
            const cell = Math.floor(coordinate);
            const fraction = coordinate - cell;
            yCells[y] = cell;
            yFractions[y] = fraction;
            yFades[y] = fade(fraction);
            minCellY = Math.min(minCellY, cell);
            maxCellY = Math.max(maxCellY, cell);
        }

        const latticeWidth = maxCellX - minCellX + 2;
        const latticeHeight = maxCellY - minCellY + 2;
        const gradientX = new Float64Array(latticeWidth * latticeHeight);
        const gradientY = new Float64Array(latticeWidth * latticeHeight);
        for (let gy = 0; gy < latticeHeight; ++gy) {
            for (let gx = 0; gx < latticeWidth; ++gx) {
            const cellX = minCellX + gx;
            const cellY = minCellY + gy;
            const hash = this.hash32((cellX & 0xffff)
                ^ Math.imul(cellY & 0xffff, 0x45d9f3b) ^ seed);
            const angle = hash / 4294967296 * Math.PI * 2;
            const index = gy * latticeWidth + gx;
            gradientX[index] = Math.cos(angle);
            gradientY[index] = Math.sin(angle);
        }
        }

        const rootTwo = 1.41421356237;
        for (let y = 0, pixel = 0; y < height; ++y) {
            const gy = yCells[y] - minCellY;
            const ty = yFractions[y];
            const v = yFades[y];
            for (let x = 0; x < width; ++x, ++pixel) {
                const gx = xCells[x] - minCellX;
                const tx = xFractions[x];
                const u = xFades[x];
                const topLeft = gy * latticeWidth + gx;
                const topRight = topLeft + 1;
                const bottomLeft = topLeft + latticeWidth;
                const bottomRight = bottomLeft + 1;
                const top = (gradientX[topLeft] * tx + gradientY[topLeft] * ty) * (1 - u)
                    + (gradientX[topRight] * (tx - 1) + gradientY[topRight] * ty) * u;
                const bottom = (gradientX[bottomLeft] * tx + gradientY[bottomLeft] * (ty - 1)) * (1 - u)
                    + (gradientX[bottomRight] * (tx - 1) + gradientY[bottomRight] * (ty - 1)) * u;
                output[pixel] += (top * (1 - v) + bottom * v) * rootTwo * amplitude;
            }
        }
    }

    static perlin(x, y, seed) {
        const x0 = Math.floor(x), y0 = Math.floor(y), tx = x - x0, ty = y - y0;
        const fade = value => value ** 3 * (value * (value * 6 - 15) + 10);
        const gradient = (gx, gy, dx, dy) => {
            const hash = this.hash32((gx & 0xffff) ^ Math.imul(gy & 0xffff, 0x45d9f3b) ^ seed);
            const angle = hash / 4294967296 * Math.PI * 2;
            return Math.cos(angle) * dx + Math.sin(angle) * dy;
        };
        const u = fade(tx), v = fade(ty);
        const top = gradient(x0, y0, tx, ty) * (1 - u) + gradient(x0 + 1, y0, tx - 1, ty) * u;
        const bottom = gradient(x0, y0 + 1, tx, ty - 1) * (1 - u)
            + gradient(x0 + 1, y0 + 1, tx - 1, ty - 1) * u;
        return (top * (1 - v) + bottom * v) * 1.41421356237;
    }

    static turbulence(width, height, values) {
        const output = new ImageData(width, height);
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
            let sum = 0, amplitude = 1, normalization = 0, frequency = 1 / values.period;
            for (let octave = 0; octave < values.octaves; ++octave) {
                let noise = this.perlin(x * frequency, y * frequency, values.seed + octave);
                if (values.noise === "turbulence") {
                    noise = Math.abs(noise) * 2 - 1;
                }
                sum += noise * amplitude;
                normalization += amplitude;
                amplitude *= .5;
                frequency *= 2;
            }
            const value = this.clamp01(sum / normalization * .5 + .5) * 255;
            const offset = (y * width + x) * 4;
            output.data[offset] = output.data[offset + 1] = output.data[offset + 2] = value;
            output.data[offset + 3] = 255;
        }
        }
        return output;
    }

    static fractal(width, height, values, julia) {
        const output = new ImageData(width, height);
        const scale = 4 / values.zoom;
        const iterations = Math.min(300, values.iterations);
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
            const px = (x / width - .5) * scale;
            const py = (y / height - .5) * scale;
            let zx = julia ? px : 0, zy = julia ? py : 0;
            const cx = julia ? -.745 : px, cy = julia ? .113 : py;
            let count = 0;
            while (zx * zx + zy * zy <= 4 && count < iterations) {
                const nextX = zx * zx - zy * zy + cx;
                zy = 2 * zx * zy + cy; zx = nextX; ++count;
            }
            const value = count === iterations ? 0 : count / iterations * 255 * 8;
            const offset = (y * width + x) * 4;
            output.data[offset] = value;
            output.data[offset + 1] = value * .55;
            output.data[offset + 2] = 255 - value;
            output.data[offset + 3] = 255;
        }
        }
        return output;
    }

    static parseColor(value) {
        const match = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(value || "");
        if (match === null) {
            return [0, 0, 0, 255];
        }
        const rgb = Number.parseInt(match[1], 16);
        return [rgb >>> 16, rgb >>> 8 & 255, rgb & 255,
            match[2] === undefined ? 255 : Number.parseInt(match[2], 16)];
    }

    // Floyd-Steinberg Dithering plugin. The plugin first runs Brightness /
    // Contrast over the whole layer, then walks every pixel in scan order
    // (top to bottom, left to right) over the whole layer, replaces it by the
    // nearest palette color (squared RGB distance, the first palette entry
    // wins ties) and adds the error to the pixels not yet visited. Each add
    // clamps to a byte. The three gray palettes first desaturate the pixel
    // with Paint.NET's integer intensity. Alpha is kept. A selection only
    // limits which of the finished pixels are copied (maskResult), so the
    // error still flows through the unselected part of the layer.
    static floydSteinbergDithering(source, width, height, values) {
        const palette = this.floydSteinbergPalette(values.palette);
        const grayscale = values.palette === "blackWhite" || values.palette === "gray4"
            || values.palette === "gray8";
        const kernel = this.floydSteinbergKernel(values.method === "custom");
        const output = new ImageData(new Uint8ClampedArray(source.data), width, height);
        const data = output.data;

        // Brightness / Contrast, rounded to bytes like the plugin's work surface
        for (let offset = 0; offset < data.length; offset += 4) {
            const adjusted = this.brightnessAndContrast(
                data[offset], data[offset + 1], data[offset + 2], data[offset + 3],
                values.brightness, values.contrast);
            for (let channel = 0; channel < 3; ++channel) {
                data[offset + channel] = Math.round(Math.max(0, Math.min(255, adjusted[channel])));
            }
        }

        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                const offset = (y * width + x) * 4;
                let red = data[offset];
                let green = data[offset + 1];
                let blue = data[offset + 2];
                if (grayscale) {
                    red = green = blue = (7471 * blue + 38470 * green + 19595 * red) >> 16;
                }

                // Nearest palette entry
                let best = 195076;
                let nearest = 0;
                for (let index = 0; index < palette.length; ++index) {
                    const entry = palette[index];
                    const dr = red - entry[0];
                    const dg = green - entry[1];
                    const db = blue - entry[2];
                    const distance = dr * dr + dg * dg + db * db;
                    if (distance < best) {
                        best = distance;
                        nearest = index;
                        if (distance < 1) {
                            break;
                        }
                    }
                }
                const chosen = palette[nearest];
                const errorRed = red - chosen[0];
                const errorGreen = green - chosen[1];
                const errorBlue = blue - chosen[2];

                // Error diffusion; the clamped array stores clamp each add
                for (const [dx, dy, multiply, shift] of kernel) {
                    const nx = x + dx;
                    const ny = y + dy;
                    // The plugin tests "j - 1 > left" for the lower-left neighbor,
                    // so the first column never receives error from column 1.
                    if (nx < width && ny < height && (dx >= 0 || nx > 0)) {
                        const target = (ny * width + nx) * 4;
                        data[target] += (errorRed * multiply) >> shift;
                        data[target + 1] += (errorGreen * multiply) >> shift;
                        data[target + 2] += (errorBlue * multiply) >> shift;
                    }
                }

                data[offset] = chosen[0];
                data[offset + 1] = chosen[1];
                data[offset + 2] = chosen[2];
            }
        }
        return output;
    }

    // Error shares as [dx, dy, multiply, shift]: share = (error * multiply) >> shift.
    static floydSteinbergKernel(custom) {
        if (custom) {
            return [[1, 0, 1, 2], [2, 0, 1, 3],
                [-1, 1, 1, 3], [0, 1, 1, 2], [1, 1, 1, 3], [2, 1, 1, 5],
                [0, 2, 1, 4], [1, 2, 1, 5]];
        }
        return [[1, 0, 7, 4], [-1, 1, 3, 4], [0, 1, 5, 4], [1, 1, 1, 4]];
    }

    // The plugin's palettes as [r, g, b], in the plugin's order (the order
    // decides ties). The "4 Colors CMYK" list really holds five colors, and
    // the 64 color list has a few repeated and off by one entries; all kept.
    static floydSteinbergPalette(name) {
        switch (name) {
            case "gray4":
                return [[255, 255, 255], [192, 192, 192], [128, 128, 128], [0, 0, 0]];
            case "gray8":
                return [0, 36, 72, 108, 144, 180, 216, 255].map(value => [value, value, value]);
            case "cmyk":
                return [[255, 255, 255], [0, 255, 255], [255, 255, 0], [255, 0, 255], [0, 0, 0]];
            case "windows16":
                return [[255, 255, 255], [192, 192, 192], [128, 128, 128], [0, 0, 0],
                    [255, 0, 0], [128, 0, 0], [255, 255, 0], [128, 128, 0],
                    [0, 255, 0], [0, 128, 0], [0, 255, 255], [0, 128, 128],
                    [0, 0, 255], [0, 0, 128], [255, 0, 255], [128, 0, 128]];
            case "custom16":
                return [[255, 255, 255], [211, 211, 211], [77, 77, 77], [0, 0, 0],
                    [255, 0, 0], [128, 0, 0], [255, 255, 0], [210, 105, 30],
                    [165, 42, 42], [50, 205, 50], [0, 100, 0], [135, 206, 250],
                    [0, 0, 255], [32, 32, 216], [255, 192, 255], [128, 0, 128]];
            case "pebble64":
                return [[0, 0, 0], [0, 0, 85], [0, 0, 170], [0, 0, 255],
                    [0, 85, 0], [0, 85, 85], [0, 85, 169], [0, 85, 255],
                    [0, 170, 0], [0, 170, 84], [0, 170, 170], [0, 170, 255],
                    [0, 255, 0], [1, 255, 85], [1, 255, 170], [1, 255, 255],
                    [85, 0, 0], [85, 0, 85], [85, 0, 170], [85, 0, 255],
                    [85, 85, 1], [85, 85, 85], [85, 85, 170], [85, 85, 255],
                    [85, 170, 0], [85, 170, 85], [85, 85, 170], [85, 170, 255],
                    [85, 255, 0], [85, 255, 85], [85, 255, 169], [85, 255, 255],
                    [170, 0, 0], [170, 0, 85], [170, 0, 170], [170, 1, 255],
                    [170, 85, 0], [169, 85, 85], [170, 85, 170], [170, 85, 255],
                    [170, 170, 1], [170, 170, 85], [170, 170, 170], [170, 170, 255],
                    [170, 255, 0], [170, 255, 85], [170, 255, 170], [170, 170, 255],
                    [255, 0, 0], [255, 0, 85], [255, 0, 170], [255, 0, 255],
                    [255, 85, 0], [255, 85, 84], [255, 85, 170], [255, 84, 255],
                    [255, 170, 0], [255, 170, 85], [255, 170, 170], [255, 170, 255],
                    [255, 255, 1], [255, 255, 85], [255, 255, 170], [255, 255, 255]];
            default:
                return [[0, 0, 0], [255, 255, 255]];
        }
    }

    static orderedDither(source, width, height, values) {
        const matrixName = values.matrix || "bayer8x8";
        const sizeMatch = /(2|4|8|16|32|64)x\1/.exec(matrixName);
        const size = Number(sizeMatch?.[1] || 8);
        const thresholds = this.orderedDitherThresholds(matrixName, size, values.seed >>> 0);
        const output = new ImageData(width, height);
        const levels = Math.max(2, values.levels | 0);
        const strength = values.strength / 100;
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                const offset = (y * width + x) * 4;
                const threshold = thresholds[(y % size) * size + x % size];
                for (let channel = 0; channel < 3; ++channel) {
                    const normalized = source.data[offset + channel] / 255;
                    const quantized = Math.floor(normalized * (levels - 1)
                        + threshold * strength + .5) / (levels - 1);
                    output.data[offset + channel] = quantized * 255;
                }
                output.data[offset + 3] = source.data[offset + 3];
            }
        }
        return output;
    }

    static orderedDitherThresholds(matrixName, size, seed) {
        this.orderedDitherThresholdCache ??= new Map();
        const cacheKey = `${matrixName}:${seed}`;
        const cached = this.orderedDitherThresholdCache.get(cacheKey);
        if (cached !== undefined) {return cached;}
        let ranks;
        if (matrixName.startsWith("bayer")) {
            ranks = new Int32Array(size * size);
            const bits = Math.log2(size);
            for (let y = 0; y < size; ++y) {
                for (let x = 0; x < size; ++x) {
                    let rank = 0;
                    for (let bit = 0; bit < bits; ++bit) {
                        const xBit = x >> bit & 1, yBit = y >> bit & 1;
                        rank = rank << 2 | (xBit ^ yBit) << 1 | yBit;
                    }
                    ranks[y * size + x] = rank;
                }
            }
        } else if (matrixName.startsWith("spiral") || matrixName.startsWith("dualspiral")) {
            const tables = {
                spiral4x4: [15, 4, 8, 12, 11, 0, 1, 5, 7, 3, 2, 9, 14, 10, 6, 13],
                spiral8x8: [61, 57, 45, 33, 28, 40, 52, 60, 53, 49, 27, 20, 16, 24, 48, 56,
                    41, 37, 15, 4, 8, 12, 36, 44, 31, 19, 11, 0, 1, 5, 21, 32,
                    34, 23, 7, 3, 2, 9, 17, 29, 46, 38, 14, 10, 6, 13, 39, 43,
                    58, 50, 26, 18, 22, 25, 51, 55, 62, 54, 42, 30, 35, 47, 59, 63],
                dualspiral4x4: [0, 1, 5, 6, 3, 2, 4, 7, 5, 6, 0, 1, 4, 7, 3, 2],
                dualspiral8x8: [15, 4, 8, 12, 19, 23, 26, 16, 11, 0, 1, 5, 25, 30, 31, 20,
                    7, 3, 2, 9, 22, 29, 28, 24, 14, 10, 6, 13, 18, 27, 21, 17,
                    19, 23, 26, 16, 15, 4, 8, 12, 25, 30, 31, 20, 11, 0, 1, 5,
                    22, 29, 28, 24, 7, 3, 2, 9, 18, 27, 21, 17, 14, 10, 6, 13]
            };
            ranks = tables[matrixName];
        } else if (matrixName.startsWith("white")) {
            ranks = this.createWhiteNoiseDitherRanks(size, seed);
        } else {
            ranks = this.createBlueNoiseDitherRanks(size, seed);
        }
        const rankCount = Math.max(...ranks) + 1;
        const thresholds = Float32Array.from(ranks, rank => (rank + .5) / rankCount - .5);
        this.orderedDitherThresholdCache.set(cacheKey, thresholds);
        return thresholds;
    }

    static mixDitherSeed(seed) {
        let mixed = Math.imul((seed | 0) - 1640531527, -1640531535) >>> 0;
        mixed = Math.imul((mixed ^ mixed >>> 15) >>> 0, 2246822519) >>> 0;
        mixed = (mixed ^ mixed >>> 13) >>> 0;
        return mixed === 0 ? 2654435769 : mixed;
    }

    static nextDitherRandom(state) {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        return state >>> 0;
    }

    static createWhiteNoiseDitherRanks(size, seed) {
        const ranks = Int32Array.from({length: size * size}, (_, index) => index);
        let state = this.mixDitherSeed(seed);
        for (let index = ranks.length - 1; index > 0; --index) {
            state = this.nextDitherRandom(state);
            const swapIndex = state % (index + 1);
            [ranks[index], ranks[swapIndex]] = [ranks[swapIndex], ranks[index]];
        }
        return ranks;
    }

    static createBlueNoiseDitherRanks(size, seed) {
        const count = size * size, initialCount = Math.floor(count / 10);
        const kernel = new Float64Array(count);
        for (let y = 0; y < size; ++y) {
            const dy = Math.min(y, size - y);
            for (let x = 0; x < size; ++x) {
                const dx = Math.min(x, size - x);
                kernel[y * size + x] = Math.exp(-(dx * dx + dy * dy) / 7.22);
            }
        }
        let filled = new Uint8Array(count), density = new Float64Array(count);
        const addPoint = (index, sign) => {
            const pointY = Math.floor(index / size), pointX = index % size;
            for (let y = 0; y < size; ++y) {
                const ky = (y - pointY + size) % size;
                for (let x = 0; x < size; ++x) {
                    const kx = (x - pointX + size) % size;
                    density[y * size + x] += sign * kernel[ky * size + kx];
                }
            }
        };
        const findExtreme = (wantFilled, wantMax) => {
            let result = -1, extreme = wantMax ? -Infinity : Infinity;
            for (let index = 0; index < count; ++index) {
                if (Boolean(filled[index]) === wantFilled
                    && (wantMax ? density[index] > extreme : density[index] < extreme)) {
                    extreme = density[index]; result = index;
                }
            }
            return result;
        };
        let state = this.mixDitherSeed(seed), placed = 0;
        while (placed < initialCount) {
            state = this.nextDitherRandom(state);
            const index = state % count;
            if (filled[index] === 0) {filled[index] = 1; addPoint(index, 1); ++placed;}
        }
        for (let index = 0; index < count; ++index) {
            const cluster = findExtreme(true, true);
            filled[cluster] = 0; addPoint(cluster, -1);
            const voidIndex = findExtreme(false, false);
            filled[voidIndex] = 1; addPoint(voidIndex, 1);
            if (voidIndex === cluster) {break;}
        }
        const initialFilled = filled.slice(), initialDensity = density.slice();
        const ranks = new Int32Array(count);
        for (let rank = initialCount - 1; rank >= 0; --rank) {
            const index = findExtreme(true, true);
            filled[index] = 0; addPoint(index, -1); ranks[index] = rank;
        }
        filled = initialFilled; density = initialDensity;
        for (let rank = initialCount; rank < count; ++rank) {
            const index = findExtreme(false, false);
            filled[index] = 1; addPoint(index, 1); ranks[index] = rank;
        }
        return ranks;
    }

    static linocut(source, width, height, values) {
        const output = new ImageData(width, height);
        const ink = this.parseColor(values.inkColor);
        const paper = this.parseColor(values.paperColor);
        const angle = values.lineAngle * Math.PI / 180;
        const cosine = Math.cos(angle), sine = Math.sin(angle);
        const spacing = Math.max(2, values.lineSpacing);
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                const offset = (y * width + x) * 4;
                const luma = (source.data[offset] * .299 + source.data[offset + 1] * .587
                    + source.data[offset + 2] * .114) / 255;
                const tone = this.clamp01((Math.pow(luma, values.gamma) - .5)
                    * values.contrast + .5);
                const noise = (this.coordinateRandom(values.seed | 0, x, y, 0x1a10) - .5)
                    * values.roughness / 100;
                const phase = ((x * cosine + y * sine) / spacing + noise + 10000) % 1;
                let carved = Math.abs(phase - .5) < tone * .5;
                if (values.lineMode === "crossHatch" && tone < .5) {
                    const phase2 = ((-x * sine + y * cosine) / spacing + noise + 10000) % 1;
                    carved ||= Math.abs(phase2 - .5) < (.5 - tone) * .5;
                } else if (values.lineMode === "contour") {
                    const gx = this.sample(source.data, width, height, x + 1, y, 0)
                        - this.sample(source.data, width, height, x - 1, y, 0);
                    const gy = this.sample(source.data, width, height, x, y + 1, 0)
                        - this.sample(source.data, width, height, x, y - 1, 0);
                    const contourPhase = ((x * Math.cos(Math.atan2(gy, gx))
                        + y * Math.sin(Math.atan2(gy, gx))) / spacing + 10000) % 1;
                    carved = Math.abs(contourPhase - .5) < tone * .5;
                }
                const color = carved ? paper : ink;
                output.data.set(color, offset);
                output.data[offset + 3] = source.data[offset + 3];
            }
        }
        return output;
    }

    static pointillism(source, width, height, values) {
        const background = this.parseColor(values.backgroundColor);
        const output = new ImageData(width, height);
        for (let offset = 0; offset < output.data.length; offset += 4) {
            output.data.set(background, offset);
        }
        const cell = values.cellSize;
        const jitter = values.placementJitter / 100 * cell * .45;
        for (let gy = -1; gy <= Math.ceil(height / cell); ++gy) {
            for (let gx = -1; gx <= Math.ceil(width / cell); ++gx) {
                const cx = (gx + .5) * cell + (this.coordinateRandom(values.seed, gx, gy, 1) - .5) * 2 * jitter;
                const cy = (gy + .5) * cell + (this.coordinateRandom(values.seed, gx, gy, 2) - .5) * 2 * jitter;
                const sx = Math.max(0, Math.min(width - 1, Math.round(cx)));
                const sy = Math.max(0, Math.min(height - 1, Math.round(cy)));
                const sampleOffset = (sy * width + sx) * 4;
                const luma = (source.data[sampleOffset] * .299 + source.data[sampleOffset + 1] * .587
                    + source.data[sampleOffset + 2] * .114) / 255;
                const tone = (1 - values.toneResponse / 100) + luma * values.toneResponse / 100;
                const radius = cell * values.cellFill / 200 * (.35 + .65 * tone);
                const colorNoise = (this.coordinateRandom(values.seed, gx, gy, 3) - .5)
                    * values.colorJitter * 2.55;
                const minimumX = Math.max(0, Math.floor(cx - radius));
                const maximumX = Math.min(width - 1, Math.ceil(cx + radius));
                const minimumY = Math.max(0, Math.floor(cy - radius));
                const maximumY = Math.min(height - 1, Math.ceil(cy + radius));
                for (let y = minimumY; y <= maximumY; ++y) {
                    for (let x = minimumX; x <= maximumX; ++x) {
                        if (Math.hypot(x + .5 - cx, y + .5 - cy) > radius) {continue;}
                        const offset = (y * width + x) * 4;
                        for (let channel = 0; channel < 3; ++channel) {
                            output.data[offset + channel] = source.data[sampleOffset + channel] + colorNoise;
                        }
                        output.data[offset + 3] = source.data[sampleOffset + 3];
                    }
                }
            }
        }
        return output;
    }

    static mosaic(source, width, height, values) {
        const output = new ImageData(width, height);
        const tile = values.tileSize;
        const grout = this.parseColor(values.groutColor);
        const anchorX = values.anchorX * width / 2, anchorY = values.anchorY * height / 2;
        const angle = values.tileShape === "rhombus" ? Math.PI / 4 : 0;
        const cosine = Math.cos(angle), sine = Math.sin(angle);
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                const rx = (x - anchorX) * cosine - (y - anchorY) * sine;
                const ry = (x - anchorX) * sine + (y - anchorY) * cosine;
                let cellX = Math.floor(rx / tile), cellY = Math.floor(ry / tile);
                if (["brick", "herringbone", "basketweave", "ashlar"].includes(values.tileShape)) {
                    cellX = Math.floor((rx - (cellY & 1) * tile / 2) / tile);
                }
                const localX = ((rx % tile) + tile) % tile;
                const localY = ((ry % tile) + tile) % tile;
                const edgeDistance = Math.min(localX, tile - localX, localY, tile - localY);
                const offset = (y * width + x) * 4;
                if (edgeDistance < values.groutWidth / 2) {
                    output.data.set(grout, offset);
                    continue;
                }
                const jitterX = (this.coordinateRandom(values.seed, cellX, cellY, 1) - .5)
                    * values.positionJitter / 50 * tile;
                const jitterY = (this.coordinateRandom(values.seed, cellX, cellY, 2) - .5)
                    * values.positionJitter / 50 * tile;
                const centerRX = (cellX + .5) * tile + jitterX;
                const centerRY = (cellY + .5) * tile + jitterY;
                const sampleX = (centerRX * cosine + centerRY * sine) + anchorX;
                const sampleY = (-centerRX * sine + centerRY * cosine) + anchorY;
                const jitter = (this.coordinateRandom(values.seed, cellX, cellY, 3) - .5)
                    * values.lightnessJitter * 2.55;
                const light = Math.cos(values.lightAngle * Math.PI / 180) * (localX / tile - .5)
                    + Math.sin(values.lightAngle * Math.PI / 180) * (localY / tile - .5);
                for (let channel = 0; channel < 3; ++channel) {
                    output.data[offset + channel] = this.sample(source.data, width, height,
                        sampleX, sampleY, channel) + jitter + light * values.bevelDepth;
                }
                output.data[offset + 3] = this.sample(source.data, width, height, sampleX, sampleY, 3);
            }
        }
        return output;
    }

    static stainedGlass(source, width, height, values) {
        const output = new ImageData(width, height);
        const lead = this.parseColor(values.leadColor);
        const cell = values.cellSize;
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                const gridX = Math.floor(x / cell), gridY = Math.floor(y / cell);
                let nearest = null, secondDistance = Infinity, nearestDistance = Infinity;
                for (let oy = -1; oy <= 1; ++oy) {
                    for (let ox = -1; ox <= 1; ++ox) {
                        const gx = gridX + ox, gy = gridY + oy;
                        const fx = (gx + this.coordinateRandom(values.seed, gx, gy, 1)) * cell;
                        const fy = (gy + this.coordinateRandom(values.seed, gx, gy, 2)) * cell;
                        const distance = Math.hypot(x - fx, y - fy);
                        if (distance < nearestDistance) {
                            secondDistance = nearestDistance; nearestDistance = distance;
                            nearest = [fx, fy, gx, gy];
                        } else if (distance < secondDistance) {secondDistance = distance;}
                    }
                }
                const offset = (y * width + x) * 4;
                const borderDistance = secondDistance - nearestDistance;
                if (borderDistance < values.borderWidth / 100 * cell) {
                    output.data.set(lead, offset);
                    continue;
                }
                const lighting = Math.min(1, borderDistance / Math.max(1, cell * .25))
                    * values.bevelDepth / 100;
                const lightDirection = Math.cos(values.lightAngle * Math.PI / 180)
                    * (x - nearest[0]) + Math.sin(values.lightAngle * Math.PI / 180) * (y - nearest[1]);
                for (let channel = 0; channel < 3; ++channel) {
                    output.data[offset + channel] = this.sample(source.data, width, height,
                        nearest[0], nearest[1], channel) + Math.sign(lightDirection) * lighting * 30;
                }
                output.data[offset + 3] = this.sample(source.data, width, height, nearest[0], nearest[1], 3);
            }
        }
        return output;
    }

    static remapEdge(value, size, mode) {
        if (mode === "wrap") {return ((value % size) + size) % size;}
        if (mode === "mirror") {
            const period = size * 2;
            const wrapped = ((value % period) + period) % period;
            return wrapped < size ? wrapped : period - wrapped - 1;
        }
        return Math.max(0, Math.min(size - 1, value));
    }

    static distortWithEdge(source, width, height, values, mapper) {
        const output = new ImageData(width, height);
        const point = [0, 0];
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                mapper(x, y, point);
                const destination = (y * width + x) * 4;
                if (values.edgeMode === "transparent"
                    && (point[0] < 0 || point[1] < 0 || point[0] >= width || point[1] >= height)) {continue;}
                const sx = this.remapEdge(point[0], width, values.edgeMode);
                const sy = this.remapEdge(point[1], height, values.edgeMode);
                for (let channel = 0; channel < 4; ++channel) {
                    output.data[destination + channel] = this.sampleLinear(source.data, width, height, sx, sy, channel);
                }
            }
        }
        return output;
    }

    static spherize(source, width, height, values) {
        const centerX = width / 2 + values.centerX * width / 2;
        const centerY = height / 2 + values.centerY * height / 2;
        const radius = Math.max(1, Math.min(width, height) / 2 * values.radius / 100);
        const amount = values.amount / 100;
        return this.distortWithEdge(source, width, height, values, (x, y, point) => {
            const dx = x - centerX, dy = y - centerY;
            const distance = Math.hypot(dx, dy);
            if (distance >= radius || distance === 0) {
                point[0] = x; point[1] = y; return;
            }
            const normalized = distance / radius;
            const full = amount >= 0
                ? 2 / Math.PI * Math.asin(normalized)
                : Math.sin(normalized * Math.PI / 2);
            const mappedDistance = (normalized + (full - normalized) * Math.abs(amount)) * radius;
            point[0] = centerX + dx * mappedDistance / distance;
            point[1] = centerY + dy * mappedDistance / distance;
        });
    }

    static waveValue(cycles, waveform) {
        const fraction = cycles - Math.floor(cycles);
        if (waveform === "triangle") {
            const shifted = cycles + .25 - Math.floor(cycles + .25);
            return 1 - 4 * Math.abs(shifted - .5);
        }
        if (waveform === "sawtooth") {
            const shifted = cycles + .5 - Math.floor(cycles + .5);
            return 2 * shifted - 1;
        }
        if (waveform === "square") {return fraction < .5 ? 1 : -1;}
        if (waveform === "semicircle") {
            const halfFraction = fraction < .5 ? fraction : fraction - .5;
            const x = halfFraction * 4 - 1;
            const lobe = Math.sqrt(Math.max(0, 1 - x * x));
            return fraction < .5 ? lobe : -lobe;
        }
        const radians = cycles * Math.PI * 2;
        if (waveform === "harmonics") {
            return (Math.sin(radians) + .5 * Math.sin(radians * 2)
                + .25 * Math.sin(radians * 4)) / 3;
        }
        if (waveform === "steppedSine") {return Math.floor(Math.sin(radians) * 4 + .5) / 4;}
        return Math.sin(radians);
    }

    static waves(source, width, height, values) {
        const usesCenter = !["linear", "longitudinalLinear", "crossed"].includes(values.pattern);
        const cx = width / 2 + (usesCenter ? values.centerX * width / 2 : 0);
        const cy = height / 2 + (usesCenter ? values.centerY * height / 2 : 0);
        const scale = Math.min(width, height);
        const amplitude = scale * values.amplitude / 100;
        const invWaveLength = 1 / Math.max(scale * values.waveLength / 100, Number.MIN_VALUE);
        const angle = values.angle * Math.PI / 180;
        const phase = values.phase / 360;
        const directionX = Math.cos(angle), directionY = -Math.sin(angle);
        const perpendicularX = -directionY, perpendicularY = directionX;
        const dampingLog2 = Math.log2(Math.max(.0001, Math.min(1, 1 - values.damping / 100)));
        return this.distortWithEdge(source, width, height, values, (x, y, point) => {
            const dx = x - cx, dy = y - cy;
            const radius = Math.hypot(dx, dy);
            const radialX = dx / Math.max(radius, .000001);
            const radialY = dy / Math.max(radius, .000001);
            let offsetX, offsetY, falloff = 1;
            if (values.pattern === "linear" || values.pattern === "longitudinalLinear") {
                const cycles = (dx * directionX + dy * directionY) * invWaveLength;
                const wave = this.waveValue(cycles + phase, values.waveform);
                const longitudinal = values.pattern === "longitudinalLinear";
                offsetX = (longitudinal ? directionX : perpendicularX) * wave;
                offsetY = (longitudinal ? directionY : perpendicularY) * wave;
            } else if (values.pattern === "crossed") {
                const cyclesAcross = (dx * perpendicularX + dy * perpendicularY) * invWaveLength;
                const cyclesAlong = (dx * directionX + dy * directionY) * invWaveLength;
                const across = this.waveValue(cyclesAcross + phase, values.waveform);
                const along = this.waveValue(cyclesAlong + phase, values.waveform);
                offsetX = directionX * across + perpendicularX * along;
                offsetY = directionY * across + perpendicularY * along;
            } else if (values.pattern === "fromEdges") {
                const spanLeft = Math.max(cx, .000001), spanRight = Math.max(width - cx, .000001);
                const spanTop = Math.max(cy, .000001), spanBottom = Math.max(height - cy, .000001);
                const nearLeft = x / spanLeft, nearRight = (width - x) / spanRight;
                const nearTop = y / spanTop, nearBottom = (height - y) / spanBottom;
                const nearX = Math.min(nearLeft, nearRight), nearY = Math.min(nearTop, nearBottom);
                const reference = Math.min(spanLeft, spanRight, spanTop, spanBottom);
                const cycles = Math.min(nearX, nearY) * reference * invWaveLength;
                const axisX = nearLeft < nearRight ? 1 : -1;
                const axisY = nearTop < nearBottom ? 1 : -1;
                const weightX = nearY / Math.max(nearX + nearY, .000001);
                const inwardX = axisX * weightX, inwardY = axisY * (1 - weightX);
                const inwardLength = Math.hypot(inwardX, inwardY);
                const wave = this.waveValue(cycles + phase, values.waveform);
                offsetX = inwardX / inwardLength * wave;
                offsetY = inwardY / inwardLength * wave;
                falloff = 2 ** (cycles * dampingLog2);
            } else {
                let cycles, dampingCycles;
                if (values.pattern === "squareRings") {
                    cycles = Math.max(Math.abs(dx), Math.abs(dy)) * invWaveLength;
                } else if (values.pattern === "diamondRings") {
                    cycles = (Math.abs(dx) + Math.abs(dy)) * invWaveLength / Math.sqrt(2);
                } else if (values.pattern === "angular") {
                    cycles = Math.atan2(dy, dx) / (Math.PI * 2) * values.lobes;
                } else if (values.pattern === "spiral") {
                    dampingCycles = radius * invWaveLength;
                    cycles = dampingCycles + Math.atan2(dy, dx) / (Math.PI * 2) * values.lobes;
                } else {
                    cycles = radius * invWaveLength;
                }
                if (dampingCycles === undefined) {dampingCycles = cycles;}
                const wave = this.waveValue(cycles + phase, values.waveform);
                if (values.pattern === "tangential") {
                    offsetX = -radialY * wave; offsetY = radialX * wave;
                } else {
                    offsetX = radialX * wave; offsetY = radialY * wave;
                }
                if (values.pattern !== "angular") {falloff = 2 ** (dampingCycles * dampingLog2);}
            }
            point[0] = x + offsetX * amplitude * falloff;
            point[1] = y + offsetY * amplitude * falloff;
        });
    }

    static halftone(source, width, height, values) {
        const output = new ImageData(width, height);
        const cell = values.cellSize;
        const angle = values.angle * Math.PI / 180;
        const cosine = Math.cos(angle), sine = Math.sin(angle);
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                const offset = (y * width + x) * 4;
                const rx = x * cosine - y * sine, ry = x * sine + y * cosine;
                const ux = ((rx / cell + .5) % 1 + 1) % 1 - .5;
                const uy = ((ry / cell + .5) % 1 + 1) % 1 - .5;
                const luma = (source.data[offset] * .299 + source.data[offset + 1] * .587
                    + source.data[offset + 2] * .114) / 255;
                let metric = Math.hypot(ux, uy) * 1.128;
                if (values.pattern === "square") {metric = Math.max(Math.abs(ux), Math.abs(uy)) * 2;}
                else if (values.pattern === "diamond") {metric = Math.abs(ux) + Math.abs(uy);}
                else if (values.pattern === "ellipse") {metric = Math.hypot(ux * .7, uy * 1.4) * 1.128;}
                else if (values.pattern === "lines") {metric = Math.abs(uy) * 2;}
                else if (values.pattern === "crosshatch") {metric = Math.min(Math.abs(ux), Math.abs(uy)) * 2;}
                const softness = values.softness / 100 * .5;
                const coverage = this.clamp01((1 - luma - metric + softness) / Math.max(.001, softness * 2 || .001));
                if (values.monochrome) {
                    const gray = 255 * (1 - coverage);
                    output.data[offset] = output.data[offset + 1] = output.data[offset + 2] = gray;
                } else {
                    const amount = coverage * values.blackGeneration / 100;
                    for (let channel = 0; channel < 3; ++channel) {
                        output.data[offset + channel] = source.data[offset + channel] * (1 - amount);
                    }
                }
                output.data[offset + 3] = source.data[offset + 3];
            }
        }
        return output;
    }

    static clamp01(value) {
        return Math.max(0, Math.min(1, value));
    }

    static rgbToHsl(r, g, b) {
        r /= 255; g /= 255; b /= 255;
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        let h = 0, s = 0;
        const l = (max + min) / 2;
        if (max !== min) {
            const d = max - min;
            s = l > .5 ? d / (2 - max - min) : d / (max + min);
            if (max === r) {
                h = (g - b) / d + (g < b ? 6 : 0);
            }
            else if (max === g) {
                h = (b - r) / d + 2;
            }
            else {
                h = (r - g) / d + 4;
            }
            h /= 6;
        }
        return [h, s, l];
    }

    static hslToRgb(h, s, l) {
        if (s === 0) {
            return [l * 255, l * 255, l * 255];
        }
        const q = l < .5 ? l * (1 + s) : l + s - l * s;
        const p = 2 * l - q;
        const hue = t => {
            if (t < 0) {
                ++t;
            }
            if (t > 1) {
                --t;
            }
            if (t < 1 / 6) {
                return p + (q - p) * 6 * t;
            }
            if (t < 1 / 2) {
                return q;
            }
            if (t < 2 / 3) {
                return p + (q - p) * (2 / 3 - t) * 6;
            }
            return p;
        };
        return [hue(h + 1 / 3) * 255, hue(h) * 255, hue(h - 1 / 3) * 255];
    }
}
