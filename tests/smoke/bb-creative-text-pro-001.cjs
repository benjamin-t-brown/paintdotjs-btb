// bb-creative-text-pro-001: Creative Text Pro, stage 2 (Texture list, Amount, Rotate / Zoom, Add color, hue and
// saturation), after BoltBait and Welshblue's Creative Text Pro plugin v1.1 (CreativeTextProEffectPlugin.cs).
// Levels, stated per section:
//   A. dialog (real mouse clicks for the menu and the dialog buttons; page.selectOption / page.fill for the list and
//      the numbers): the 54 list entries and their labels, the defaults and ranges, and the enable state of Amount,
//      Rotate, Zoom, Add color, hue and saturation for EVERY list entry against the property rules of the source
//      (lines 537-674 of the plugin: written below as name lists, not computed from production code).
//   B. renderer, direct method calls on small rasters (CreativeTextSurface.apply / BitmapEffectEngine.creativeTextPro):
//      the blend families, Color Burn solids, texture sampling transforms (rotate, turn, zoom), strength, translucent
//      texture alpha, the clipboard texture, Add color / hue / saturation, tiling and distinctness of the 45 original
//      procedural materials. Expected values are derived here from Paint.NET's blend formulas and the plugin's
//      Render loop, not from production code.
//   C. real UI: menu -> dialog -> OK with text "H" on an offset selection, pixel values of the glyph stem compared with
//      the texture sampled at ABSOLUTE image coordinates (the plugin samples with the image position, not the
//      selection position), single undoable commit, Cancel restores the image, nothing outside the selection changes.
// Texture pixels themselves are read from the production generator (they are original procedural materials, so there
// is no external reference image); everything around them (blend, alpha scaling, coordinates, zoom, rotation) is
// derived independently.
const fs = require('fs');

// Source enum order (VariationOptions) and the display names of the list, tabs and the "Amount:" tail removed.
const NAMES = ['Normal', 'Subtle', 'Dark', 'Chrome', 'Light', 'Bright', 'Copper', 'CopperPipe', 'Copper1', 'Copper2',
    'Copper3', 'Brass', 'Brass1', 'Gold', 'GoldShiny', 'GoldGlitter', 'GoldFoil', 'Rust1', 'Rust2', 'Rust3',
    'DiamondPlate1', 'DiamondPlate2', 'Cement', 'Concrete', 'Stipple', 'Hammered', 'Mottled', 'Galvanized', 'Glass1',
    'Glass2', 'Rock1', 'Rock2', 'Rock3', 'Rock4', 'Rock5', 'Rock6', 'Marble1', 'Marble2', 'WoodLight', 'WoodDark',
    'Leopard', 'Tiger', 'Zebra', 'Snake1', 'Snake2', 'Snake3', 'Snake4', 'Turtle', 'TortoiseShell', 'Splatter',
    'CandyCane', 'Peppermint', 'Check', 'Clipboard'];
const LABELS = ['None', 'Subtle', 'Dark', 'Chrome', 'Light', 'Bright', 'Copper Solid', 'Copper Pipe', 'Copper Rough',
    'Copper Hammered', 'Copper Sheet', 'Brass', 'Brass Dark', 'Gold Solid', 'Gold Shiny', 'Gold Glitter', 'Gold Foil',
    'Rust 1', 'Rust 2', 'Rust 3', 'Diamond Plate', 'Diamond Plate Rusted', 'Cement', 'Concrete', 'Stippled', 'Hammered',
    'Mottled', 'Galvanized', 'Glass 1', 'Glass 2', 'Rock 1', 'Rock 2', 'Rock 3', 'Rock 4', 'Rock 5', 'Rock 6',
    'Marble 1', 'Marble 2', 'Wood Light', 'Wood Dark', 'Leopard', 'Tiger', 'Zebra', 'Snake 1', 'Snake 2', 'Snake 3',
    'Snake 4', 'Turtle', 'Tortoise Shell', 'Splatter', 'Candy Cane', 'Peppermint', 'Check', 'Apply Clipboard Image'];
// Rules of the plugin's property collection.
const ROTATE_ZOOM_READ_ONLY = ['Normal', 'Subtle', 'Dark', 'Chrome', 'Light', 'Bright', 'Copper', 'Gold'];
const ADD_COLOR_ENABLED = ['Normal', 'Subtle', 'Dark', 'Chrome', 'Light', 'Bright', 'DiamondPlate1', 'Zebra', 'Cement'];
const HUE_ENABLED = ['CopperPipe', 'Copper1', 'Copper2', 'Copper3', 'Brass', 'Brass1', 'GoldShiny', 'GoldGlitter',
    'GoldFoil', 'Rust1', 'Rust2', 'Rust3', 'DiamondPlate1', 'DiamondPlate2', 'Cement', 'Concrete', 'Stipple',
    'Hammered', 'Mottled', 'Galvanized', 'Glass1', 'Glass2', 'Rock1', 'Rock2', 'Rock3', 'Rock4', 'Rock5', 'Rock6',
    'Marble1', 'Marble2', 'WoodLight', 'WoodDark', 'Leopard', 'Tiger', 'Snake1', 'Snake2', 'Snake3', 'Snake4',
    'Turtle', 'TortoiseShell', 'Splatter', 'CandyCane', 'Peppermint', 'Check', 'Clipboard'];
const SAT_ENABLED = ['Copper', 'Gold', ...HUE_ENABLED];

// Paint.NET blend formulas for an opaque bottom pixel.
const overlay = (l, r) => l < 128 ? 2 * l * r / 255 : 255 - 2 * (255 - l) * (255 - r) / 255;
const burn = (l, r) => r === 0 ? 0 : Math.max(0, 255 - (255 - l) * 255 / r);
const withAlpha = (gray, blended, alphaByte) => Math.round(gray + (blended - gray) * alphaByte / 255);

module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);
    let measurements = {};
    let near = (a, b, tolerance) => Math.abs(a - b) <= tolerance;

    // ---------------------------------------------------------------- B. renderer, direct calls
    let fontReady = await app(async () => {
        await document.fonts.load('133px "Noto Sans"');
        return document.fonts.check('133px "Noto Sans"');
    });
    assert(fontReady === true, 'the bundled Noto Sans font is loaded for the fixtures');

    let presetCount = await app(() => CreativeTextPreset.ENTRIES.length);
    assert(presetCount === 54, 'the preset table has the 54 entries of the plugin enum (' + presetCount + ')');
    let keys = await app(() => CreativeTextPreset.ENTRIES.map(entry => entry.key));
    let indexOk = await app(() => CreativeTextPreset.ENTRIES.every((entry, index) => entry.index === index));
    assert(indexOk, 'preset indices follow the plugin enum order');

    // Flat relief of one gray over a W x H raster; returns the first pixels of the result for chosen coordinates.
    let render = (options, points) => app(({options, points}) => {
        let width = options.width || 300;
        let height = options.height || 300;
        let relief = new Uint8ClampedArray(width * height).fill(options.gray);
        let alpha = new Uint8ClampedArray(width * height).fill(options.alpha === undefined ? 255 : options.alpha);
        let values = {variation: 'normal', variationPct: 100, rotate: false, zoom: 1, addColor: false, colorAdjust: 0,
            satAdjust: 100, ...options.values};
        let image = CreativeTextSurface.apply(relief, alpha, width, height, values, options.clipboard || null);
        return points.map(([x, y]) => Array.from(image.data.slice((y * width + x) * 4, (y * width + x) * 4 + 4)));
    }, {options, points});
    let texel = (key, x, y) => app(({key, x, y}) => {
        let image = CreativeTextMaterial.texture(CreativeTextPreset.byKey(key));
        let wrap = (value, size) => ((value % size) + size) % size;
        let offset = (wrap(y, image.height) * image.width + wrap(x, image.width)) * 4;
        return Array.from(image.data.slice(offset, offset + 4));
    }, {key, x, y});

    // B1. Relief blends (Subtle .. Bright) with the relief's own inverse; gray 100, inverse 155.
    let blends = {
        subtle: overlay(100, 155), dark: 100 * 155 / 255, chrome: 55, light: 155, bright: 100 + 155 - 100 * 155 / 255
    };
    for (let [key, expected] of Object.entries(blends)) {
        let [pixel] = await render({gray: 100, values: {variation: key, variationPct: 100}}, [[3, 3]]);
        assert(near(pixel[0], Math.round(expected), 1) && pixel[0] === pixel[1] && pixel[1] === pixel[2] && pixel[3] === 255,
            key + ': gray 100 blended with its inverse 155 at 100% = ' + Math.round(expected) + ' (got ' + pixel + ')');
        let [half] = await render({gray: 100, values: {variation: key, variationPct: 50}}, [[3, 3]]);
        let halfExpected = withAlpha(100, expected, Math.trunc(255 * 0.5));
        assert(near(half[0], halfExpected, 1), key + ' at 50% = ' + halfExpected + ' (got ' + half[0] + ')');
        let [zero] = await render({gray: 100, values: {variation: key, variationPct: 0}}, [[3, 3]]);
        assert(zero[0] === 100, key + ' at 0% leaves the relief unchanged (got ' + zero[0] + ')');
        measurements['blend_' + key] = {full: pixel[0], half: half[0], zero: zero[0], expected: Math.round(expected)};
    }
    // B2. Copper Solid (96,106,160 BGR = RGB 160,106,96) and Gold Solid (RGB 255,215,0) are Color Burn.
    for (let [key, color] of [['copper', [160, 106, 96]], ['gold', [255, 215, 0]]]) {
        let [pixel] = await render({gray: 100, values: {variation: key, variationPct: 100}}, [[3, 3]]);
        let expected = color.map(channel => Math.round(burn(100, channel)));
        assert(pixel.slice(0, 3).every((value, index) => near(value, expected[index], 1)),
            key + ' Color Burn of gray 100 = ' + expected + ' (got ' + pixel.slice(0, 3) + ')');
        let [partial] = await render({gray: 100, values: {variation: key, variationPct: 40}}, [[3, 3]]);
        let partialExpected = color.map(channel => withAlpha(100, burn(100, channel), Math.trunc(255 * 0.4)));
        assert(partial.slice(0, 3).every((value, index) => near(value, partialExpected[index], 1)),
            key + ' at 40% blends toward the burn: ' + partialExpected + ' (got ' + partial.slice(0, 3) + ')');
    }

    // B3. Texture sampling: Overlay of the sampled texture with the flat relief 128, alpha scaled by the amount.
    let points = [[5, 9], [100, 200], [277, 3], [290, 290]];
    let textureCases = [
        {key: 'copperPipe', values: {}, name: 'plain', transform: (x, y) => [x, y]},
        {key: 'copperSheet', values: {rotate: true}, name: 'rotate (transpose)', transform: (x, y) => [y, x]},
        {key: 'rust3', values: {rotate: true}, name: 'rotate (turn, plugin case 19)', transform: (x, y) => [-y, x]},
        {key: 'zebra', values: {rotate: true}, name: 'rotate (turn, plugin case 42)', transform: (x, y) => [-y, x]},
        {key: 'marble1', values: {zoom: 0.5}, name: 'zoom 0.5 (texture sampled at 2x)', transform: (x, y) => [x * 2, y * 2]},
        {key: 'tiger', values: {zoom: 0.5, rotate: true}, name: 'zoom 0.5 + turn rotate', transform: (x, y) => [-y * 2, x * 2]},
        {key: 'woodLight', values: {zoom: 1.25, variationPct: 100}, name: 'zoom 1.25', transform: null}
    ];
    for (let item of textureCases) {
        let pct = item.values.variationPct === undefined ? 60 : item.values.variationPct;
        let pixels = await render({gray: 128, values: {variation: item.key, variationPct: pct, ...item.values}}, points);
        if (item.transform === null) {
            // A non-integer sampling step: just require a textured (not flat 128) result.
            assert(pixels.some(pixel => pixel[0] !== 128 || pixel[1] !== 128), item.key + ' ' + item.name + ' is textured');
            continue;
        }
        for (let index = 0; index < points.length; ++index) {
            let [x, y] = points[index];
            let [sx, sy] = item.transform(x, y);
            let t = await texel(item.key, sx, sy);
            let alphaByte = Math.trunc(t[3] * pct / 100);
            let expected = [0, 1, 2].map(channel => withAlpha(128, overlay(128, t[channel]), alphaByte));
            assert(pixels[index].slice(0, 3).every((value, channel) => near(value, expected[channel], 1)) && pixels[index][3] === 255,
                item.key + ' ' + item.name + ' at (' + x + ',' + y + ') = ' + expected + ' (got ' + pixels[index].slice(0, 4) + ')');
        }
    }
    // Rotation changes a directional material, zoom changes the scale.
    let plainStripe = await render({gray: 128, values: {variation: 'zebra', variationPct: 100}}, points);
    let turnedStripe = await render({gray: 128, values: {variation: 'zebra', variationPct: 100, rotate: true}}, points);
    assert(plainStripe.some((pixel, index) => pixel[0] !== turnedStripe[index][0]), 'Zebra rotated differs from unrotated');
    // Strength: monotone distance from the relief.
    let strength = [];
    for (let pct of [0, 25, 50, 100]) {
        let [pixel] = await render({gray: 128, values: {variation: 'copperPipe', variationPct: pct}}, [[40, 40]]);
        strength.push(Math.abs(pixel[0] - 128) + Math.abs(pixel[2] - 128));
    }
    measurements.strengthDistance = strength;
    assert(strength[0] === 0 && strength[0] < strength[1] && strength[1] < strength[2] && strength[2] < strength[3],
        'Amount scales the texture effect monotonically 0 < 25 < 50 < 100: ' + strength);

    // B4. Texture alpha: a transparent part of Splatter leaves the relief alone, an opaque part tints it.
    let splatter = await app(() => {
        let image = CreativeTextMaterial.texture(CreativeTextPreset.byKey('splatter'));
        let clear = 0;
        let solid = 0;
        for (let offset = 3; offset < image.data.length; offset += 4) {
            clear += image.data[offset] === 0 ? 1 : 0;
            solid += image.data[offset] === 255 ? 1 : 0;
        }
        return {clear, solid, total: image.data.length / 4};
    });
    measurements.splatterAlpha = splatter;
    assert(splatter.clear > splatter.total * 0.5 && splatter.solid > splatter.total * 0.01,
        'Splatter is mostly transparent with opaque blobs: ' + JSON.stringify(splatter));
    let splatterPixels = await app(() => {
        let width = 278;
        let relief = new Uint8ClampedArray(width * width).fill(128);
        let alpha = new Uint8ClampedArray(width * width).fill(255);
        let image = CreativeTextSurface.apply(relief, alpha, width, width,
            {variation: 'splatter', variationPct: 100, rotate: false, zoom: 1, addColor: false, colorAdjust: 0, satAdjust: 100}, null);
        let tex = CreativeTextMaterial.texture(CreativeTextPreset.byKey('splatter'));
        let unchanged = 0;
        let tinted = 0;
        for (let pixel = 0; pixel < width * width; ++pixel) {
            if (tex.data[pixel * 4 + 3] === 0 && image.data[pixel * 4] === 128 && image.data[pixel * 4 + 1] === 128) {
                unchanged += 1;
            }
            if (tex.data[pixel * 4 + 3] === 255 && image.data[pixel * 4] > 150 && image.data[pixel * 4 + 1] < 100) {
                tinted += 1;
            }
        }
        return {unchanged, tinted};
    });
    measurements.splatterRender = splatterPixels;
    assert(splatterPixels.unchanged > 20000 && splatterPixels.tinted > 500,
        'transparent Splatter pixels keep the relief; opaque ones turn red: ' + JSON.stringify(splatterPixels));

    // B5. Output alpha comes from the mask (translucent text edge), whatever the texture.
    let [edge] = await render({gray: 128, alpha: 77, values: {variation: 'copperPipe', variationPct: 75}}, [[10, 10]]);
    assert(edge[3] === 77, 'a translucent text edge keeps its alpha 77 under a texture (got ' + edge[3] + ')');

    // B6. Clipboard texture: wrapped, with the same Overlay; no image means no texture.
    let clip = {width: 2, height: 2, data: [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]};
    let clipPixels = await render({gray: 128, clipboard: clip, values: {variation: 'clipboard', variationPct: 100}},
        [[0, 0], [1, 0], [0, 1], [1, 1], [4, 6], [5, 7]]);
    let clipExpected = [[255, 1, 1], [1, 255, 1], [1, 1, 255], [255, 255, 255], [255, 1, 1], [255, 255, 255]];
    clipPixels.forEach((pixel, index) => assert(pixel.slice(0, 3).every((value, channel) => near(value, clipExpected[index][channel], 1)),
        'clipboard texel ' + index + ' = ' + clipExpected[index] + ' (got ' + pixel.slice(0, 3) + ')'));
    let [noClip] = await render({gray: 128, values: {variation: 'clipboard', variationPct: 100}}, [[0, 0]]);
    assert(noClip[0] === 128 && noClip[1] === 128, 'Apply Clipboard Image with no clipboard image leaves the relief (plugin: surface null)');

    // B7. Add color (Paint.NET Sepia: intensity, then gamma 0.8 / 1.0 / 1.2 on R / G / B), only where the plugin allows.
    let sepia = [0.8, 1.0, 1.2].map(gamma => Math.trunc(255 * Math.pow(Math.fround(128 / 255), gamma)));
    let [colored] = await render({gray: 128, values: {variation: 'normal', addColor: true}}, [[3, 3]]);
    assert(colored.slice(0, 3).every((value, channel) => near(value, sepia[channel], 1)),
        'Add color on None gives the sepia of gray 128 = ' + sepia + ' (got ' + colored.slice(0, 3) + ')');
    let [uncolored] = await render({gray: 128, values: {variation: 'normal', addColor: false}}, [[3, 3]]);
    assert(uncolored[0] === 128 && uncolored[1] === 128 && uncolored[2] === 128, 'Add color off leaves gray 128');
    let [pipeA] = await render({gray: 128, values: {variation: 'copperPipe', addColor: true}}, [[3, 3]]);
    let [pipeB] = await render({gray: 128, values: {variation: 'copperPipe', addColor: false}}, [[3, 3]]);
    assert(pipeA[0] === pipeB[0] && pipeA[1] === pipeB[1], 'Add color is ignored for entries outside its list (Copper Pipe)');
    let [zebraColored] = await render({gray: 128, values: {variation: 'zebra', variationPct: 100, addColor: true}}, [[0, 0]]);
    let [zebraPlain] = await render({gray: 128, values: {variation: 'zebra', variationPct: 100, addColor: false}}, [[0, 0]]);
    assert(zebraPlain[0] === zebraPlain[2] && zebraColored[0] > zebraColored[2],
        'Zebra is neutral without Add color and warm with it (' + zebraPlain.slice(0, 3) + ' -> ' + zebraColored.slice(0, 3) + ')');
    // Hue and saturation sliders.
    let hueOf = ([r, g, b]) => {
        let max = Math.max(r, g, b);
        let delta = max - Math.min(r, g, b);
        let hue = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
        return (hue * 60 + 360) % 360;
    };
    let [hueBase] = await render({gray: 128, values: {variation: 'copperPipe', variationPct: 100, colorAdjust: 0}}, [[40, 40]]);
    let [hueTurned] = await render({gray: 128, values: {variation: 'copperPipe', variationPct: 100, colorAdjust: 120}}, [[40, 40]]);
    let hueDelta = (hueOf(hueTurned) - hueOf(hueBase) + 360) % 360;
    measurements.hue = {base: hueBase, turned: hueTurned, delta: hueDelta};
    assert(near(hueDelta, 120, 3), 'hue +120 turns the copper hue by 120 degrees (' + hueDelta.toFixed(1) + ')');
    let [grayed] = await render({gray: 128, values: {variation: 'copperPipe', variationPct: 100, satAdjust: 0}}, [[40, 40]]);
    assert(grayed[0] === grayed[1] && grayed[1] === grayed[2], 'saturation 0 gives gray (' + grayed.slice(0, 3) + ')');
    let [vivid] = await render({gray: 128, values: {variation: 'copperPipe', variationPct: 100, satAdjust: 200}}, [[40, 40]]);
    let spread = pixel => Math.max(...pixel.slice(0, 3)) - Math.min(...pixel.slice(0, 3));
    assert(spread(vivid) > spread(hueBase) && spread(hueBase) > spread(grayed), 'saturation 200 > 100 > 0 (' + [spread(vivid), spread(hueBase), spread(grayed)] + ')');
    // Copper Solid / Gold Solid: the plugin applies saturation but never the hue (NeedHueAdjust is false for 6 and 13).
    let [solidA] = await render({gray: 128, values: {variation: 'copper', variationPct: 100, colorAdjust: 0}}, [[3, 3]]);
    let [solidB] = await render({gray: 128, values: {variation: 'copper', variationPct: 100, colorAdjust: 90}}, [[3, 3]]);
    let [solidC] = await render({gray: 128, values: {variation: 'copper', variationPct: 100, satAdjust: 20}}, [[3, 3]]);
    assert(solidA.join() === solidB.join() && spread(solidC) < spread(solidA),
        'Copper Solid ignores the hue slider but follows saturation (' + solidA.slice(0, 3) + ' / ' + solidB.slice(0, 3) + ' / ' + solidC.slice(0, 3) + ')');

    // B8. The 45 procedural materials: tile seamlessly, differ from each other, and have a stated character.
    let materials = await app(() => {
        let wrapDiff = (image, dx, dy) => {
            let total = 0;
            let count = 0;
            let width = image.width;
            for (let y = 0; y < width; ++y) {
                for (let x = 0; x < width; ++x) {
                    let a = (y * width + x) * 4;
                    let b = (((y + dy) % width) * width + ((x + dx) % width)) * 4;
                    for (let channel = 0; channel < 4; ++channel) {
                        total += Math.abs(image.data[a + channel] - image.data[b + channel]);
                        count += 1;
                    }
                }
            }
            return total / count;
        };
        let result = [];
        for (let entry of CreativeTextPreset.ENTRIES) {
            if (entry.mode !== 'texture') {
                continue;
            }
            let image = CreativeTextMaterial.texture(entry);
            // Mean step between neighbouring columns / rows (index 277 is the wrap pair 277 -> 0).
            let stepsX = [];
            let stepsY = [];
            for (let k = 0; k < 278; ++k) {
                let totalX = 0;
                let totalY = 0;
                for (let j = 0; j < 278; ++j) {
                    for (let channel = 0; channel < 4; ++channel) {
                        totalX += Math.abs(image.data[(j * 278 + k) * 4 + channel] - image.data[(j * 278 + (k + 1) % 278) * 4 + channel]);
                        totalY += Math.abs(image.data[(k * 278 + j) * 4 + channel] - image.data[(((k + 1) % 278) * 278 + j) * 4 + channel]);
                    }
                }
                stepsX.push(totalX / (278 * 4));
                stepsY.push(totalY / (278 * 4));
            }
            let sum = [0, 0, 0];
            for (let pixel = 0; pixel < 278 * 278; ++pixel) {
                for (let channel = 0; channel < 3; ++channel) {
                    sum[channel] += image.data[pixel * 4 + channel];
                }
            }
            result.push({key: entry.key, family: entry.family, size: [image.width, image.height],
                seamX: stepsX[277], seamY: stepsY[277],
                maxInteriorX: Math.max(...stepsX.slice(0, 277)), maxInteriorY: Math.max(...stepsY.slice(0, 277)),
                mean: sum.map(value => value / (278 * 278))});
        }
        return result;
    });
    assert(materials.length === 45, '45 textured entries (all but None, the 5 relief blends, 2 solids and the clipboard): ' + materials.length);
    assert(materials.every(item => item.size[0] === 278 && item.size[1] === 278), 'every texture is 278 x 278 like the plugin bitmaps');
    // A wrap seam is acceptable when no step across it exceeds the largest step found inside the tile (hard-edged
    // patterns such as Check have a pattern edge at the seam, smooth ones must not have a jump).
    let badSeams = materials.filter(item => item.seamX > item.maxInteriorX + 2 || item.seamY > item.maxInteriorY + 2);
    measurements.materialSeams = materials.map(item => ({key: item.key, seamX: +item.seamX.toFixed(2), maxInteriorX: +item.maxInteriorX.toFixed(2),
        seamY: +item.seamY.toFixed(2), maxInteriorY: +item.maxInteriorY.toFixed(2)}));
    assert(badSeams.length === 0, 'textures tile (the wrap step is no larger than the largest step inside the tile): '
        + badSeams.map(item => item.key + ' ' + item.seamX.toFixed(1) + '/' + item.maxInteriorX.toFixed(1) + ' ' + item.seamY.toFixed(1) + '/' + item.maxInteriorY.toFixed(1)));
    let families = new Set(materials.map(item => item.family));
    measurements.families = Array.from(families);
    assert(families.size >= 20, 'at least 20 material families (' + families.size + ')');

    // B9. Full pipeline on a small glyph raster for every entry: distinct renders and a contact sheet.
    let sheet = await app(() => {
        let width = 150;
        let height = 90;
        let base = {object: false, text: 'Ag', font: 'Noto Sans', fontSize: 42, blur: 2, angle: -45, soft: false,
            variation: 'normal', variationPct: 100, rotate: false, zoom: 1, addColor: false, colorAdjust: 0, satAdjust: 100};
        let source = new ImageData(width, height);
        let renders = [];
        let clipboard = null;
        for (let entry of CreativeTextPreset.ENTRIES) {
            renders.push(BitmapEffectEngine.creativeTextPro(source, width, height, {...base, variation: entry.key}, null, clipboard));
        }
        // Contact sheet overlay (removed after the screenshot).
        let columns = 9;
        let canvas = document.createElement('canvas');
        canvas.id = 'creative-text-sheet';
        canvas.width = columns * width;
        canvas.height = Math.ceil(renders.length / columns) * height;
        canvas.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;background:#6a7080';
        let context = canvas.getContext('2d');
        context.fillStyle = '#6a7080';
        context.fillRect(0, 0, canvas.width, canvas.height);
        renders.forEach((image, index) => {
            let tile = document.createElement('canvas');
            tile.width = width;
            tile.height = height;
            tile.getContext('2d').putImageData(image, 0, 0);
            context.drawImage(tile, (index % columns) * width, Math.floor(index / columns) * height);
            context.fillStyle = '#fff';
            context.font = '11px sans-serif';
            context.fillText(CreativeTextPreset.ENTRIES[index].label, (index % columns) * width + 3, Math.floor(index / columns) * height + 11);
        });
        document.body.appendChild(canvas);
        // The distinctness metric uses a larger glyph raster that covers a whole texture tile, so sparse materials
        // (Splatter) are judged on their average coverage and not on the corner window the contact sheet shows.
        let bigSource = new ImageData(278, 278);
        renders = CreativeTextPreset.ENTRIES.map(entry => BitmapEffectEngine.creativeTextPro(bigSource, 278, 278,
            {...base, fontSize: 110, variation: entry.key}, null, clipboard));
        // Mean absolute difference between two renders over their opaque glyph pixels.
        let glyph = renders[0].data.reduce((list, value, offset) => {
            if (offset % 4 === 3 && value > 200) {
                list.push(offset - 3);
            }
            return list;
        }, []);
        let distance = (a, b) => {
            let total = 0;
            for (let offset of glyph) {
                total += Math.abs(a.data[offset] - b.data[offset]) + Math.abs(a.data[offset + 1] - b.data[offset + 1])
                    + Math.abs(a.data[offset + 2] - b.data[offset + 2]);
            }
            return total / (glyph.length * 3);
        };
        let pairs = [];
        for (let first = 0; first < renders.length; ++first) {
            for (let second = first + 1; second < renders.length; ++second) {
                // Apply Clipboard Image without a clipboard image is None by design.
                if (CreativeTextPreset.ENTRIES[second].mode === 'clipboard') {
                    continue;
                }
                pairs.push({a: CreativeTextPreset.ENTRIES[first].key, b: CreativeTextPreset.ENTRIES[second].key,
                    distance: distance(renders[first], renders[second]),
                    sameFamily: CreativeTextPreset.ENTRIES[first].family !== undefined
                        && CreativeTextPreset.ENTRIES[first].family === CreativeTextPreset.ENTRIES[second].family});
            }
        }
        pairs.sort((x, y) => x.distance - y.distance);
        return {glyphPixels: glyph.length, closest: pairs.slice(0, 6), closestOther: pairs.filter(pair => !pair.sameFamily).slice(0, 4),
            noneVsTextured: pairs.filter(pair => pair.a === 'normal' && CreativeTextPreset.ENTRIES.find(e => e.key === pair.b).mode === 'texture')
                .sort((x, y) => x.distance - y.distance).slice(0, 3)};
    });
    await shot('families');
    await app(() => document.getElementById('creative-text-sheet').remove());
    measurements.sheet = sheet;
    log('glyph pixels ' + sheet.glyphPixels + ' closest ' + JSON.stringify(sheet.closest.slice(0, 3)));
    assert(sheet.glyphPixels > 600, 'the fixed glyph "Ag" covers pixels (' + sheet.glyphPixels + ')');
    assert(sheet.closest[0].distance > 1, 'no two list entries render identically on the fixed glyph (closest '
        + sheet.closest[0].a + '/' + sheet.closest[0].b + ' differ by ' + sheet.closest[0].distance.toFixed(2) + ')');
    assert(sheet.closestOther[0].distance > 4, 'different material families are clearly distinct (closest '
        + sheet.closestOther[0].a + '/' + sheet.closestOther[0].b + ' differ by ' + sheet.closestOther[0].distance.toFixed(2) + ')');
    assert(sheet.noneVsTextured[0].distance > 3, 'every texture differs visibly from None (least '
        + JSON.stringify(sheet.noneVsTextured) + ')');

    // ---------------------------------------------------------------- A / C. dialog and real UI
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    assert(size.width === 800 && size.height === 600, 'blank document is 800x600 (the fixtures assume it)');
    await app(() => {
        let workspace = window.app.getActiveDocumentWorkspace();
        let layer = workspace.getActiveLayer();
        let surface = layer.getSurface();
        let image = new ImageData(surface.getWidth(), surface.getHeight());
        for (let offset = 0; offset < image.data.length; offset += 4) {
            image.data.set([200, 200, 200, 255], offset);
        }
        surface.context.putImageData(image, 0, 0);
        layer.invalidate();
        window.__orig = new Uint8ClampedArray(surface.context.getImageData(0, 0, image.width, image.height).data);
    });
    let historyLength = () => app(() => window.app.getActiveDocumentWorkspace().getHistory().getUndoStack().length);
    let undo = () => app(() => window.app.getActiveDocumentWorkspace().getHistory().stepBackward());
    let setSelection = rect => app(rect => {
        let selection = window.app.getActiveDocumentWorkspace().getSelection();
        selection.reset();
        selection.setContinuation(new Rectangle(rect.x, rect.y, rect.width, rect.height), CombineMode.REPLACE);
        selection.commitContinuation();
    }, rect);
    let pixel = (x, y) => app(({x, y}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return Array.from(surface.context.getImageData(x, y, 1, 1).data);
    }, {x, y});
    let changedCount = () => app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(0, 0, surface.getWidth(), surface.getHeight()).data;
        let count = 0;
        for (let offset = 0; offset < data.length; offset += 4) {
            if (data[offset] !== window.__orig[offset] || data[offset + 1] !== window.__orig[offset + 1]
                || data[offset + 2] !== window.__orig[offset + 2] || data[offset + 3] !== window.__orig[offset + 3]) {
                count += 1;
            }
        }
        return count;
    });
    let changedOutside = rect => app(rect => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let data = surface.context.getImageData(0, 0, width, height).data;
        let count = 0;
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                if (x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height) {
                    continue;
                }
                let offset = (y * width + x) * 4;
                if (data[offset] !== window.__orig[offset] || data[offset + 1] !== window.__orig[offset + 1]
                    || data[offset + 2] !== window.__orig[offset + 2] || data[offset + 3] !== window.__orig[offset + 3]) {
                    count += 1;
                }
            }
        }
        return count;
    }, rect);
    // Glyph geometry as in the stage-1 probe: the stem of the "H" lies 6..8 px right of its left edge.
    let geometry = (rect, fontPoints) => app(({rect, fontPoints}) => {
        let context = document.createElement('canvas').getContext('2d');
        let em = fontPoints * 96 / 72;
        context.font = em + 'px "Noto Sans"';
        let sample = context.measureText('Hg');
        let metrics = context.measureText('H');
        let originX = rect.x + em / 6;
        let baseline = rect.y + sample.fontBoundingBoxAscent;
        return {left: originX - metrics.actualBoundingBoxLeft, baseline};
    }, {rect, fontPoints});

    let center = async selector => page.evaluate(selector => {
        let rect = document.querySelector(selector).getBoundingClientRect();
        return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
    }, selector);
    let click = async selector => {
        let box = await center(selector);
        await page.mouse.click(box.x, box.y);
    };
    let openDialog = async () => {
        await click('[id="menu.effects"]');
        await page.waitForFunction(() => document.getElementById('menu.effects.flipHorizontalEffect') !== null, null, {timeout: 5000});
        let submenuId = await app(() => {
            let entry = Array.from(document.querySelectorAll('.drop-entry.submenu-entry')).find(element =>
                (element.querySelector('.text') || element).textContent.trim() === 'Text Formations');
            return entry === undefined ? null : entry.id;
        });
        assert(submenuId !== null, 'the Effects menu has a Text Formations submenu');
        await click('[id="' + submenuId + '"]');
        await page.waitForFunction(() => document.getElementById('menu.effects.creativeTextProEffect') !== null, null, {timeout: 5000});
        await click('[id="menu.effects.creativeTextProEffect"]');
        await page.waitForSelector('.effect-config-dialog', {timeout: 5000});
        await page.waitForTimeout(80);
    };
    let readDialog = () => app(() => {
        let content = document.querySelector('.effect-config-content');
        let numbers = Array.from(content.querySelectorAll('input[type=number]'));
        let boxes = Array.from(content.querySelectorAll('input[type=checkbox]'));
        let selects = Array.from(content.querySelectorAll('select'));
        let labelOf = input => (input.closest('.effect-config-row').querySelector('label') || {textContent: ''}).textContent.trim();
        return {
            numbers: numbers.map(input => ({value: input.value, min: input.min, max: input.max, disabled: input.disabled, label: labelOf(input)})),
            boxes: boxes.map(input => ({checked: input.checked, disabled: input.disabled, label: input.parentElement.textContent.trim()})),
            variation: {value: selects[1].value, options: Array.from(selects[1].options).map(option => [option.value, option.textContent]),
                label: labelOf(selects[1])}
        };
    });
    let setCheckbox = async (index, wanted) => {
        let state = (await readDialog()).boxes[index];
        assert(!state.disabled, 'checkbox ' + index + ' (' + state.label + ') is enabled before it is set');
        if (state.checked !== wanted) {
            let box = await page.evaluate(index => {
                let rect = document.querySelectorAll('.effect-config-content input[type=checkbox]')[index].getBoundingClientRect();
                return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
            }, index);
            await page.mouse.click(box.x, box.y);
        }
        assert((await readDialog()).boxes[index].checked === wanted, 'checkbox ' + index + ' is ' + wanted);
    };
    let setNumber = async (index, value) => {
        assert(!(await readDialog()).numbers[index].disabled, 'number input ' + index + ' is enabled before it is set');
        await page.fill('.effect-config-content input[type=number] >> nth=' + index, String(value));
    };
    // Number inputs: 0 size, 1 lighting, 2 angle, 3 amount, 4 zoom, 5 hue, 6 saturation. Checkboxes: 0 object, 1 soft,
    // 2 rotate, 3 add color.
    let configure = async cfg => {
        await setCheckbox(0, false);
        await page.fill('.effect-config-content textarea', 'H');
        await page.selectOption('.effect-config-content select >> nth=0', 'Noto Sans');
        await setNumber(0, 100);
        await setNumber(1, 0);
        await setNumber(2, -45);
        await setCheckbox(1, false);
        await page.selectOption('.effect-config-content select >> nth=1', cfg.variation);
        if (cfg.pct !== undefined) {
            await setNumber(3, cfg.pct);
        }
        if (cfg.rotate !== undefined) {
            await setCheckbox(2, cfg.rotate);
        }
        if (cfg.zoom !== undefined) {
            await setNumber(4, cfg.zoom);
        }
        if (cfg.addColor !== undefined) {
            await setCheckbox(3, cfg.addColor);
        }
        if (cfg.hue !== undefined) {
            await setNumber(5, cfg.hue);
        }
        if (cfg.sat !== undefined) {
            await setNumber(6, cfg.sat);
        }
        await page.waitForTimeout(250);
    };
    let confirmDialog = async () => {
        let before = await historyLength();
        await click('.effect-config-dialog button[type=submit]');
        await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 10000});
        await page.waitForFunction(count => window.app.getActiveDocumentWorkspace().getHistory().getUndoStack().length > count,
            before, {timeout: 15000});
        return (await historyLength()) - before;
    };
    let runEffect = async (cfg, name, rect) => {
        await setSelection(rect);
        await openDialog();
        await configure(cfg);
        await shot('dialog-' + name);
        let added = await confirmDialog();
        assert(added === 1, name + ' adds exactly one history entry (got ' + added + ')');
        await shot(name);
    };

    // A1. Dialog: list, defaults, ranges.
    let wide = {x: 100, y: 150, width: 300, height: 200};
    await setSelection(wide);
    await openDialog();
    let state = await readDialog();
    await shot('dialog-defaults');
    assert(state.variation.label === 'Texture' && state.variation.value === 'normal', 'the list is captioned Texture and defaults to None');
    assert(state.variation.options.length === 54, 'the Texture list has 54 entries (' + state.variation.options.length + ')');
    assert(state.variation.options.every(([, label], index) => label === LABELS[index]),
        'every list entry is labelled as in the plugin: ' + state.variation.options.map(option => option[1]).join(' | '));
    let numbers = state.numbers.map(number => number.value + '[' + number.min + '..' + number.max + ']' + number.label).join('|');
    assert(numbers === '108[10..500]|4[0..50]Lighting - Size / Direction|-45[-180..180]|75[0..100]Amount:|1[0.1..1.25]Zoom:|0[-180..180]Color - Hue / Saturation Adjustment|100[0..200]',
        'defaults and ranges: size, lighting, angle, Amount 75 [0..100], Zoom 1 [0.1..1.25], hue 0 [-180..180], saturation 100 [0..200] (' + numbers + ')');
    assert(state.boxes.map(box => box.label + ':' + box.checked).join('|')
        === 'Apply to object instead of this text::false|Soft:false|Rotate texture 90°:false|Add color:false', 'checkboxes and defaults: ' + JSON.stringify(state.boxes));
    // Controls in the plugin's order: Texture list after Soft.
    // A2. Enable state of every list entry against the source rules.
    let mismatches = [];
    let enableLog = {};
    for (let index = 0; index < 54; ++index) {
        await page.selectOption('.effect-config-content select >> nth=1', keys[index]);
        let dialog = await readDialog();
        let enabled = {
            amount: !dialog.numbers[3].disabled, rotate: !dialog.boxes[2].disabled, zoom: !dialog.numbers[4].disabled,
            addColor: !dialog.boxes[3].disabled, hue: !dialog.numbers[5].disabled, sat: !dialog.numbers[6].disabled
        };
        let name = NAMES[index];
        let expected = {
            amount: name !== 'Normal', rotate: !ROTATE_ZOOM_READ_ONLY.includes(name), zoom: !ROTATE_ZOOM_READ_ONLY.includes(name),
            addColor: ADD_COLOR_ENABLED.includes(name), hue: HUE_ENABLED.includes(name), sat: SAT_ENABLED.includes(name)
        };
        enableLog[name] = enabled;
        for (let control of Object.keys(expected)) {
            if (enabled[control] !== expected[control]) {
                mismatches.push(name + '.' + control + ' ' + enabled[control] + ' != ' + expected[control]);
            }
        }
    }
    measurements.enableStates = enableLog;
    assert(mismatches.length === 0, 'enable state of Amount / Rotate / Zoom / Add color / hue / saturation matches the plugin rules for all 54 entries'
        + (mismatches.length ? ': ' + mismatches.slice(0, 6).join('; ') : ''));
    // Add color enables hue and saturation for the entries that otherwise have none (Zebra, None).
    await page.selectOption('.effect-config-content select >> nth=1', 'normal');
    let before = await readDialog();
    assert(before.numbers[5].disabled && before.numbers[6].disabled && !before.boxes[3].disabled, 'None: hue and saturation are read-only until Add color is on');
    await setCheckbox(3, true);
    let after = await readDialog();
    assert(!after.numbers[5].disabled && !after.numbers[6].disabled, 'Add color on enables hue and saturation');
    await page.selectOption('.effect-config-content select >> nth=1', 'zebra');
    await shot('dialog-zebra');
    assert(!(await readDialog()).numbers[5].disabled, 'Zebra with Add color on keeps the hue slider enabled');
    await setCheckbox(3, false);
    let zebra = await readDialog();
    assert(zebra.numbers[5].disabled && zebra.numbers[6].disabled && !zebra.boxes[2].disabled, 'Zebra without Add color: hue and saturation read-only, Rotate enabled');
    // A3. Cancel after changing: nothing committed, image unchanged.
    await page.selectOption('.effect-config-content select >> nth=1', 'copperPipe');
    await page.waitForTimeout(400);
    let preview = await changedCount();
    assert(preview > 0, 'the live preview draws the textured text before Cancel (' + preview + ' changed pixels)');
    let historyBefore = await historyLength();
    await click('.effect-config-footer button[type=button]');
    await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    assert((await historyLength()) === historyBefore, 'Cancel adds no history entry');
    assert((await changedCount()) === 0, 'Cancel restores the original pixels');

    // C. Real runs. Expected stem pixel from the texture at absolute image coordinates.
    let geo = await geometry(wide, 100);
    let stemX = Math.floor(geo.left) + 6;
    let stemRow = Math.round(geo.baseline) - 20;
    let stemPoints = [[stemX, stemRow], [stemX + 2, stemRow - 12]];
    let expectedStem = async (key, point, {pct, rotate, zoom, turn}) => {
        let inverse = 1 / zoom;
        let [x, y] = point;
        let sx = x * inverse;
        let sy = y * inverse;
        if (rotate) {
            sx = turn ? -y * inverse : y * inverse;
            sy = x * inverse;
        }
        let t = await texel(key, sx, sy);
        let alphaByte = Math.trunc(t[3] * pct / 100);
        return [0, 1, 2].map(channel => withAlpha(128, overlay(128, t[channel]), alphaByte));
    };
    let checkStem = async (label, key, options) => {
        let out = [];
        for (let point of stemPoints) {
            let observed = await pixel(point[0], point[1]);
            let expected = await expectedStem(key, point, options);
            out.push({point, observed: observed.slice(0, 4), expected});
            assert(observed.slice(0, 3).every((value, channel) => near(value, expected[channel], 1)) && observed[3] === 255,
                label + ' stem pixel (' + point + ') = ' + expected + ' from the texture at absolute coordinates (got ' + observed + ')');
        }
        return out;
    };

    // C1. Copper Pipe at 75% on the offset selection.
    await runEffect({variation: 'copperPipe', pct: 75, rotate: false, zoom: 1, hue: 0, sat: 100}, 'copper-pipe', wide);
    measurements.copperPipe = await checkStem('Copper Pipe 75%', 'copperPipe', {pct: 75, rotate: false, zoom: 1});
    assert(await changedOutside(wide) === 0, 'nothing outside the selection changes with a texture');
    let edgeStats = await app(rect => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(rect.x, rect.y, rect.width, rect.height).data;
        let partial = 0;
        let colored = 0;
        let clear = 0;
        for (let offset = 0; offset < data.length; offset += 4) {
            if (data[offset + 3] === 0) {
                clear += 1;
            } else if (data[offset + 3] < 255) {
                partial += 1;
                colored += data[offset] - data[offset + 2] > 2 ? 1 : 0;
            }
        }
        return {partial, colored, clear};
    }, wide);
    measurements.copperPipeEdges = edgeStats;
    // Edge pixels sit at the relief extremes (near 0 or 255), where Overlay keeps them neutral, so only their alpha is
    // asserted here; the tint is asserted on the stem pixels above.
    assert(edgeStats.partial >= 30 && edgeStats.clear > 0.8 * wide.width * wide.height,
        'translucent glyph edges keep partial alpha and the rest stays transparent: ' + JSON.stringify(edgeStats));
    await undo();
    assert(await changedCount() === 0, 'one undo restores the image after the textured commit');

    // C2. Same text on a selection moved by (60, 40): the texture phase follows the image, not the selection.
    let moved = {x: 160, y: 190, width: 300, height: 200};
    let movedGeo = await geometry(moved, 100);
    await runEffect({variation: 'copperPipe', pct: 75, rotate: false, zoom: 1}, 'copper-pipe-moved', moved);
    stemPoints = [[Math.floor(movedGeo.left) + 6, Math.round(movedGeo.baseline) - 20]];
    measurements.copperPipeMoved = await checkStem('Copper Pipe 75% (moved selection)', 'copperPipe', {pct: 75, rotate: false, zoom: 1});
    assert(await changedOutside(moved) === 0, 'nothing outside the moved selection changes');
    await undo();
    stemPoints = [[stemX, stemRow], [stemX + 2, stemRow - 12]];

    // C3. Rust 3 (a directional material): rotate 90 and zoom 0.5 at full amount.
    await runEffect({variation: 'rust3', pct: 100, rotate: true, zoom: 0.5, hue: 0, sat: 100}, 'rust3-rotated', wide);
    measurements.rust3 = await checkStem('Rust 3 rotated, zoom 0.5', 'rust3', {pct: 100, rotate: true, zoom: 0.5, turn: true});
    await undo();

    // C4. Add color on None (sepia), then with a hue turn of +60.
    await runEffect({variation: 'normal', addColor: true, hue: 0, sat: 100}, 'add-color', wide);
    let sepiaStem = await pixel(stemX, stemRow);
    assert(sepiaStem.slice(0, 3).every((value, channel) => near(value, sepia[channel], 1)) && sepiaStem[3] === 255,
        'Add color: the flat stem (gray 128) becomes the sepia ' + sepia + ' (got ' + sepiaStem + ')');
    await undo();
    await runEffect({variation: 'normal', addColor: true, hue: 60, sat: 100}, 'add-color-hue', wide);
    let turnedStem = await pixel(stemX, stemRow);
    let turned = (hueOf(turnedStem) - hueOf(sepiaStem) + 360) % 360;
    measurements.addColorHue = {sepia: sepiaStem, turned: turnedStem, delta: turned};
    assert(near(turned, 60, 4), 'hue +60 turns the added color by 60 degrees (' + turned.toFixed(1) + ')');
    await undo();

    // C5. Clipboard entry with no clipboard image renders like None (the plugin skips the missing surface).
    await app(() => { DocumentIO.internalClipboard = null; });
    await runEffect({variation: 'clipboard', pct: 75, rotate: false, zoom: 1, hue: 0, sat: 100}, 'clipboard-empty', wide);
    let emptyClip = await pixel(stemX, stemRow);
    assert(emptyClip[0] === 128 && emptyClip[1] === 128 && emptyClip[2] === 128, 'no clipboard image: the stem stays gray 128 (' + emptyClip + ')');
    await undo();
    assert(await changedCount() === 0, 'every run undoes cleanly back to the original');

    fs.mkdirSync('build/bb-creative-text-pro-001', {recursive: true});
    fs.writeFileSync('build/bb-creative-text-pro-001/measurements.json', JSON.stringify(measurements, null, 2));
    log('done');
};
