// bb-combined-adjustments-001: Adjustments > Combined Adjustments (after BoltBait's Combined Adjustments effect).
// Level: real mouse clicks on the Adjustments menu, the entry, the checkboxes and OK/Cancel; slider values are typed
// into the number inputs with page.fill and the mode is chosen with page.selectOption (DOM events). Pixels, history
// and selections are prepared and read through the app API (page.evaluate).
// Expectations come from two places written independently of the production code:
//  1. hand-worked patch samples (the working is in the comments next to each case), from the plugin's stage order
//     (Brightness/Contrast -> Hue/Saturation/Lightness -> Sepia or gray method -> Invert) and Paint.NET's integer
//     rules (byte intensity (7471*B + 38470*G + 19595*R) >> 16, truncating integer division, integer HSV);
//  2. a per-pixel model of the same rules inside this probe (makeModel), compared with the whole canvas.
// The model can also run the stages in a swapped order; each hand-worked case asserts that the swapped order gives a
// different value for its sample, so a reordering of the production stages would fail the fixture.
function makeModel() {
    let clamp = value => Math.max(0, Math.min(255, value));
    let byteIntensity = (r, g, b) => (19595 * r + 38470 * g + 7471 * b) >> 16;
    let brightnessContrast = (px, v) => {
        let i = byteIntensity(px[0], px[1], px[2]);
        let mul = 1;
        let div = 1;
        if (v.contrast < 0) {
            mul = v.contrast + 100;
            div = 100;
        } else if (v.contrast > 0) {
            mul = 100;
            div = 100 - v.contrast;
        }
        if (div === 0) {
            let flat = i + v.brightness < 128 ? 0 : 255;
            return [flat, flat, flat];
        }
        let shift = div === 100
            ? Math.trunc((i - 127) * mul / div) + 127 - i + v.brightness
            : Math.trunc((i - 127 + v.brightness) * mul / div) + 127 - i;
        return px.map(channel => clamp(channel + shift));
    };
    let hsv = (r, g, b) => {
        let max = Math.max(r, g, b) / 255;
        let min = Math.min(r, g, b) / 255;
        let delta = max - min;
        let h = 0;
        let s = 0;
        if (max !== 0 && delta !== 0) {
            s = delta / max;
            if (r / 255 === max) {
                h = (g / 255 - b / 255) / delta;
            } else if (g / 255 === max) {
                h = 2 + (b / 255 - r / 255) / delta;
            } else {
                h = 4 + (r / 255 - g / 255) / delta;
            }
        }
        h *= 60;
        if (h < 0) {
            h += 360;
        }
        return {h: Math.floor(h), s: Math.floor(s * 100), v: Math.floor(max * 100)};
    };
    let fromHsv = (h, s, v) => {
        h = h % 360;
        let sat = s / 100;
        let val = v / 100;
        if (sat === 0) {
            let flat = Math.floor(val * 255);
            return [flat, flat, flat];
        }
        let pos = h / 60;
        let sector = Math.floor(pos);
        let f = pos - sector;
        let p = val * (1 - sat);
        let q = val * (1 - sat * f);
        let t = val * (1 - sat * (1 - f));
        let rgb = [[val, t, p], [q, val, p], [p, val, t], [p, q, val], [t, p, val], [val, p, q]][sector];
        return rgb.map(channel => Math.floor(channel * 255));
    };
    let hueSaturation = (px, v) => {
        // Neutral settings leave the pixel alone (the stage is an identity there, see the report).
        if (v.hue === 0 && v.saturation === 100 && v.lightness === 0) {
            return px;
        }
        let factor = Math.trunc(v.saturation * 1024 / 100);
        let gray = byteIntensity(px[0], px[1], px[2]);
        let [r, g, b] = px.map(c => clamp((gray * 1024 + (c - gray) * factor) >> 10));
        let color = hsv(r, g, b);
        let hue = color.h + v.hue;
        while (hue < 0) {
            hue += 360;
        }
        while (hue > 360) {
            hue -= 360;
        }
        let rgb = fromHsv(hue, color.s, color.v);
        if (v.lightness !== 0) {
            let weight = Math.trunc(Math.abs(v.lightness) * 255 / 100);
            let target = v.lightness > 0 ? 255 : 0;
            rgb = rgb.map(c => Math.trunc((c * (255 - weight) + target * weight) / 256));
        }
        return rgb;
    };
    let sepia = px => {
        let i = byteIntensity(px[0], px[1], px[2]);
        // Level gammas 1.2 / 1.0 / 0.8 for blue / green / red, float32 division, truncated.
        return [0.8, 1.0, 1.2].map(gamma => Math.trunc(255 * Math.pow(Math.fround(i / 255), gamma)));
    };
    let f32 = Math.fround;
    let mono = (px, mode) => {
        let [r, g, b] = px;
        if (r === g && g === b) {
            return px;
        }
        let value;
        if (mode === 'paintNet') {
            value = Math.trunc(f32(f32(f32(f32(0.299) * r) + f32(f32(0.587) * g)) + f32(f32(0.114) * b)));
        } else if (mode === 'luminosity') {
            value = Math.trunc(f32(f32(f32(f32(0.2126) * r) + f32(f32(0.7152) * g)) + f32(f32(0.0722) * b)));
        } else if (mode === 'average') {
            value = Math.trunc((r + g + b) / 3);
        } else if (mode === 'lightness') {
            value = Math.trunc((Math.max(r, g, b) + Math.min(r, g, b)) / 2);
        } else if (mode === 'maximum') {
            value = Math.max(r, g, b);
        } else {
            value = Math.min(r, g, b);
        }
        return [value, value, value];
    };
    let convert = (px, v) => v.mode === 'color' ? px : v.mode === 'sepia' ? sepia(px) : mono(px, v.mode);
    let invert = (px, v) => v.invert ? px.map(c => 255 - c) : px;
    // order: 'plugin' (Brightness/Contrast, Hue/Saturation, convert, invert), 'hueFirst', 'invertFirst'.
    return (r, g, b, a, v, order) => {
        if (v.previewOriginal) {
            return [r, g, b, a];
        }
        let px = [r, g, b];
        if (order === 'hueFirst') {
            px = brightnessContrast(hueSaturation(px, v), v);
            px = invert(convert(px, v), v);
        } else if (order === 'invertFirst') {
            px = convert(invert(hueSaturation(brightnessContrast(px, v), v), v), v);
        } else {
            px = invert(convert(hueSaturation(brightnessContrast(px, v), v), v), v);
        }
        return [px[0], px[1], px[2], a];
    };
}

module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);
    let modelSource = makeModel.toString();
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    log('document ' + size.width + 'x' + size.height);
    assert(size.width >= 420 && size.height >= 300, 'blank document is large enough for the probe');

    // Patches (40x40 at y=10, one every 50 px from x=10) on a ramp image:
    //   0 red 255,0,0   1 orange-ish 200,100,50   2 gray 128   3 blue-ish 40,120,200
    //   4 translucent 200,100,50 alpha 128   5 black   6 white
    let patches = [
        [255, 0, 0, 255], [200, 100, 50, 255], [128, 128, 128, 255], [40, 120, 200, 255],
        [200, 100, 50, 128], [0, 0, 0, 255], [255, 255, 255, 255]
    ];
    let PATCH_NAMES = ['red', 'p1', 'gray', 'blue', 'p1-a128', 'black', 'white'];
    let fill = () => app(patches => {
        let workspace = window.app.getActiveDocumentWorkspace();
        let layer = workspace.getActiveLayer();
        let surface = layer.getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let image = new ImageData(width, height);
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let color = [Math.round(x * 255 / (width - 1)), Math.round(y * 255 / (height - 1)),
                    (x * 3 + y * 5) & 255, 255];
                if (y >= 10 && y < 50 && x >= 10 && x < 360 && (x - 10) % 50 < 40) {
                    color = patches[Math.floor((x - 10) / 50)];
                }
                image.data.set(color, (y * width + x) * 4);
            }
        }
        surface.context.putImageData(image, 0, 0);
        layer.invalidate();
        window.__orig = new Uint8ClampedArray(surface.context.getImageData(0, 0, width, height).data);
    }, patches);

    let historyLength = () => app(() => window.app.getActiveDocumentWorkspace().getHistory().getUndoStack().length);
    let undo = () => app(() => window.app.getActiveDocumentWorkspace().getHistory().stepBackward());
    let redo = () => app(() => window.app.getActiveDocumentWorkspace().getHistory().stepForward());
    let setSelection = rect => app(rect => {
        let selection = window.app.getActiveDocumentWorkspace().getSelection();
        selection.reset();
        if (rect !== null) {
            selection.setContinuation(new Rectangle(rect.x, rect.y, rect.width, rect.height), CombineMode.REPLACE);
            selection.commitContinuation();
        }
    }, rect);

    let click = async selector => {
        let box = await page.evaluate(selector => {
            let rect = document.querySelector(selector).getBoundingClientRect();
            return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
        }, selector);
        await page.mouse.click(box.x, box.y);
    };
    let openMenu = async () => {
        await click('[id="menu.layers.adjustments"]');
        await page.waitForFunction(() => document.getElementById('adjustment.combinedAdjustmentsEffect') !== null,
            null, {timeout: 5000});
    };
    let closeMenus = async () => {
        await page.keyboard.press('Escape');
        await page.mouse.click(5, 400);
        await page.waitForTimeout(30);
    };
    let readDialog = () => app(() => {
        let dialog = document.querySelector('.effect-config-dialog');
        let content = dialog.querySelector('.effect-config-content');
        return {
            title: dialog.querySelector('.app-dialog-title strong').textContent,
            controlCount: content.children.length,
            rows: Array.from(content.children).map(row => {
                let range = row.querySelector('input[type=range]');
                let number = row.querySelector('input[type=number]');
                let check = row.querySelector('input[type=checkbox]');
                let select = row.querySelector('select');
                let control = number || check || select;
                return {
                    label: range === null && select === null ? row.textContent.trim()
                        : (row.querySelector('label') === null ? '' : row.querySelector('label').textContent.trim()),
                    min: range === null ? null : range.min,
                    max: range === null ? null : range.max,
                    value: range === null ? null : range.value,
                    number: number === null ? null : number.value,
                    track: range === null ? null : range.className,
                    checked: check === null ? null : check.checked,
                    options: select === null ? null : Array.from(select.options).map(o => [o.value, o.textContent]),
                    selected: select === null ? null : select.value,
                    disabled: control.disabled
                };
            })
        };
    });
    let openDialog = async () => {
        await openMenu();
        await click('[id="adjustment.combinedAdjustmentsEffect"]');
        await page.waitForSelector('.effect-config-dialog', {timeout: 5000});
        await page.waitForTimeout(50);
        return readDialog();
    };
    let checkbox = index => '.effect-config-content > :nth-child(' + index + ') input[type=checkbox]';
    let setChecked = async (index, wanted) => {
        let checked = await app(selector => document.querySelector(selector).checked, checkbox(index));
        if (checked !== wanted) {
            await click(checkbox(index));
            await page.waitForTimeout(30);
        }
    };
    let setNumber = async (index, amount) => {
        await page.fill('.effect-config-content > :nth-child(' + index + ') input[type=number]', String(amount));
        await page.waitForTimeout(20);
    };
    let DEFAULTS = {
        brightness: 0, contrast: 0, hue: 0, saturation: 100, lightness: 0, mode: 'color', invert: false,
        previewOriginal: false
    };
    // Sets every control. The preview checkbox goes first when it must be cleared (its dependents are disabled while
    // it is on) and last when it must be set.
    let setControls = async overrides => {
        let v = {...DEFAULTS, ...overrides};
        await setChecked(8, false);
        await setNumber(1, v.brightness);
        await setNumber(2, v.contrast);
        await setNumber(3, v.hue);
        await setNumber(4, v.saturation);
        await setNumber(5, v.lightness);
        await page.selectOption('.effect-config-content > :nth-child(6) select', v.mode);
        await page.waitForTimeout(20);
        await setChecked(7, v.invert);
        await setChecked(8, v.previewOriginal);
    };
    let cancelDialog = async () => {
        await click('.effect-config-footer button[type=button]');
        await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    };
    let confirmDialog = async () => {
        let before = await historyLength();
        await click('.effect-config-dialog button[type=submit]');
        await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
        await page.waitForFunction(count => window.app.getActiveDocumentWorkspace().getHistory()
            .getUndoStack().length > count, before, {timeout: 10000});
        return (await historyLength()) - before;
    };

    // Compares the canvas with the model applied to window.__orig (mode 'apply', inside rect or everywhere) or with the
    // original (mode 'none'). Alpha is always exact; color is exact for opaque pixels, within 2 for translucent ones.
    let compare = (mode, values, rect) => app(({mode, values, rect, modelSource}) => {
        let model = new Function('return ' + modelSource)()();
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let data = surface.context.getImageData(0, 0, width, height).data;
        let original = window.__orig;
        let bounds = rect || {x: 0, y: 0, width, height};
        let wrongInside = 0;
        let wrongOutside = 0;
        let changedInside = 0;
        let first = null;
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let inside = x >= bounds.x && x < bounds.x + bounds.width
                    && y >= bounds.y && y < bounds.y + bounds.height;
                let offset = (y * width + x) * 4;
                let expected = Array.from(original.slice(offset, offset + 4));
                if (inside && mode === 'apply') {
                    expected = model(expected[0], expected[1], expected[2], expected[3], values, 'plugin');
                }
                let tolerance = expected[3] === 255 || expected[3] === 0 ? 0 : 2;
                let same = data[offset + 3] === expected[3];
                for (let channel = 0; channel < 3; ++channel) {
                    if (Math.abs(data[offset + channel] - expected[channel]) > tolerance) {
                        same = false;
                    }
                }
                for (let channel = 0; channel < 4; ++channel) {
                    if (inside && data[offset + channel] !== original[offset + channel]) {
                        changedInside += 1;
                    }
                }
                if (!same) {
                    if (first === null) {
                        first = {x, y, inside, got: Array.from(data.slice(offset, offset + 4)), expected};
                    }
                    if (inside) {
                        wrongInside += 1;
                    } else {
                        wrongOutside += 1;
                    }
                }
            }
        }
        return {wrongInside, wrongOutside, changedInside, first};
    }, {mode, values: {...DEFAULTS, ...values}, rect, modelSource});
    let comparePreview = async (mode, values) => {
        let begun = Date.now();
        let result = await compare(mode, values, null);
        while (result.wrongInside !== 0 && Date.now() - begun < 10000) {
            await page.waitForTimeout(100);
            result = await compare(mode, values, null);
        }
        return {...result, ms: Date.now() - begun};
    };
    // The model's result for one color with the stages in the given order.
    let modelPixel = (color, values, order) => app(({color, values, order, modelSource}) => {
        let model = new Function('return ' + modelSource)()();
        return model(color[0], color[1], color[2], color[3], values, order);
    }, {color, values: {...DEFAULTS, ...values}, order, modelSource});

    let pixel = (x, y) => app(({x, y}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return Array.from(surface.context.getImageData(x, y, 1, 1).data);
    }, {x, y});
    let patchPixel = index => pixel(10 + index * 50 + 20, 30);
    let same = (a, b) => a.length === b.length && a.every((value, i) => value === b[i]);

    // 1. Menu: one entry with the prepared icon, existing adjustments intact.
    await fill();
    await openMenu();
    let entry = await app(() => {
        let element = document.getElementById('adjustment.combinedAdjustmentsEffect');
        let image = element.querySelector('img.icon');
        let texts = Array.from(element.parentElement.children).map(child =>
            (child.querySelector('.text') || child).textContent.trim()).filter(text => text !== '');
        return {
            text: (element.querySelector('.text') || element).textContent.trim(),
            src: image === null ? null : image.getAttribute('src'),
            loaded: image !== null && image.complete && image.naturalWidth > 0,
            siblings: texts,
            idCount: document.querySelectorAll('[id="adjustment.combinedAdjustmentsEffect"]').length
        };
    });
    log('Adjustments: ' + entry.siblings.join(' | '));
    assert(entry.text === 'Combined Adjustments', 'Adjustments lists Combined Adjustments (got ' + entry.text + ')');
    assert(entry.idCount === 1, 'there is exactly one Combined Adjustments entry');
    assert(entry.src !== null && entry.src.endsWith('bb_combined_adjustments_effect.png') && entry.loaded,
        'the prepared icon loads (src ' + entry.src + ')');
    for (let name of ['Hue / Saturation', 'Hue/Saturation+', 'Sepia', 'Temperature/Tint', 'Black and White+',
        'Brightness / Contrast', 'Color Balance', 'Invert Colors']) {
        assert(entry.siblings.includes(name), 'the existing ' + name + ' entry is still listed');
    }
    await shot('adjustments-menu');
    await closeMenus();

    // 2. Dialog: controls, ranges, defaults, choices as in the plugin.
    let dialog = await openDialog();
    log('dialog: ' + JSON.stringify(dialog));
    assert(dialog.title === 'Combined Adjustments', 'the dialog title is the effect name (got ' + dialog.title + ')');
    assert(dialog.controlCount === 8, 'eight controls (got ' + dialog.controlCount + ')');
    let expectedRows = [
        ['Brightness / Contrast', -100, 100, 0], ['Contrast', -100, 100, 0],
        ['Hue / Saturation / Lightness', -180, 180, 0], ['Saturation', 0, 200, 100], ['Lightness', -100, 100, 0]
    ];
    expectedRows.forEach(([label, min, max, value], index) => {
        let row = dialog.rows[index];
        assert(row.label === label && row.min === String(min) && row.max === String(max)
            && row.value === String(value) && row.number === String(value),
        label + ' runs ' + min + '..' + max + ' and defaults to ' + value + ' (got ' + JSON.stringify(row) + ')');
    });
    let expectedChoices = [
        ['color', 'Color (no conversion)'], ['sepia', 'Sepia'], ['paintNet', 'Black and White (Paint.NET Method)'],
        ['luminosity', 'Black and White (Luminosity Method)'], ['average', 'Black and White (Average Method)'],
        ['lightness', 'Black and White (Lightness Method)'], ['maximum', 'Black and White (Maximum Method)'],
        ['minimum', 'Black and White (Minimum Method)']
    ];
    assert(JSON.stringify(dialog.rows[5].options) === JSON.stringify(expectedChoices)
        && dialog.rows[5].selected === 'color',
    'the mode list has the eight plugin choices in order and defaults to Color (got '
        + JSON.stringify(dialog.rows[5]) + ')');
    assert(dialog.rows[6].label === 'Invert colors' && dialog.rows[6].checked === false, 'Invert colors defaults off');
    assert(dialog.rows[7].label === 'Preview original image' && dialog.rows[7].checked === false,
        'Preview original image defaults off');
    await shot('dialog');

    // 2a. Preview original image disables the other seven controls; clearing it enables them again.
    await setChecked(8, true);
    let disabled = await readDialog();
    assert(disabled.rows.slice(0, 7).every(row => row.disabled) && !disabled.rows[7].disabled,
        'Preview original image disables the other seven controls');
    await shot('dialog-preview-original');
    await setChecked(8, false);
    let enabled = await readDialog();
    assert(enabled.rows.every(row => !row.disabled), 'clearing Preview original image enables the controls again');

    // 2b. Cancel after a preview leaves pixels and history alone.
    let before = await historyLength();
    let previewValues = {brightness: 25, contrast: -30, hue: 90, saturation: 140, lightness: 15, mode: 'sepia',
        invert: true};
    await setControls(previewValues);
    let preview = await comparePreview('apply', previewValues);
    log('preview rendered after ' + preview.ms + ' ms');
    assert(preview.wrongInside === 0 && preview.changedInside > 1000,
        'the preview shows the sepia/invert result (wrong: ' + preview.wrongInside + ', first: '
        + JSON.stringify(preview.first) + ')');
    await shot('preview');
    await cancelDialog();
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    let result = await compare('none', {}, null);
    assert(result.wrongInside === 0, 'Cancel restores the original pixels (wrong: ' + result.wrongInside + ')');

    // Runs one case: commits it through the dialog, compares every pixel with the model, samples the patches
    // against hand-worked values, then undoes. `hand` maps patch name -> hand-worked pixel (or a predicate for a
    // float-sensitive channel); a patch missing from the map is only checked by the model unless `strict`, then it
    // must be unchanged. `swapped` lists [patch, order] pairs whose swapped-order model result must differ from the
    // hand value, proving the fixture detects a reordering.
    let measured = [];
    let runCase = async (name, overrides, hand, strict, swapped) => {
        await fill();
        let originals = [];
        for (let i = 0; i < patches.length; ++i) {
            originals.push(await patchPixel(i));
        }
        await openDialog();
        await setControls(overrides);
        let added = await confirmDialog();
        assert(added === 1, name + ' adds exactly one history entry (got ' + added + ')');
        let compared = await compare(overrides.previewOriginal ? 'none' : 'apply', overrides, null);
        assert(compared.wrongInside === 0, name + ' matches the model on every pixel (wrong: '
            + compared.wrongInside + ', first: ' + JSON.stringify(compared.first) + ')');
        let sampled = {};
        for (let i = 0; i < patches.length; ++i) {
            let got = await patchPixel(i);
            sampled[PATCH_NAMES[i]] = got;
            let wanted = hand[PATCH_NAMES[i]];
            if (wanted === undefined && !strict) {
                continue;
            }
            if (wanted === undefined || wanted === null) {
                assert(same(got, originals[i]), name + ': ' + PATCH_NAMES[i] + ' patch is unchanged ('
                    + originals[i] + ', got ' + got + ')');
            } else if (typeof wanted === 'function') {
                assert(wanted(got), name + ': ' + PATCH_NAMES[i] + ' patch is as worked by hand (got ' + got + ')');
            } else {
                assert(same(got, wanted), name + ': ' + PATCH_NAMES[i] + ' patch is ' + wanted + ' (got ' + got + ')');
            }
        }
        for (let [patchName, order] of swapped || []) {
            let source = patches[PATCH_NAMES.indexOf(patchName)];
            let other = await modelPixel(source, overrides, order);
            let got = sampled[patchName];
            assert(!same(other.slice(0, 3), got.slice(0, 3)), name + ': ' + patchName + ' with the stages in '
                + order + ' order would be ' + other + ', not the observed ' + got);
        }
        measured.push({name, overrides, sampled});
        log(name + ': ' + JSON.stringify(sampled));
        await shot(name.replace(/[^a-z0-9]+/gi, '-').toLowerCase());
        await undo();
        compared = await compare('none', {}, null);
        assert(compared.wrongInside === 0, name + ': undo restores the original (wrong: ' + compared.wrongInside + ')');
    };

    // Defaults: every stage neutral, the image is unchanged (Color mode, no invert).
    await runCase('defaults', {}, {}, true);

    // Hand work, case A (Color mode, brightness 30, contrast -50, hue +120), red 255,0,0:
    //   Brightness/Contrast: byte intensity = 19595*255 >> 16 = 76. contrast -50 -> multiply 50, divide 100:
    //   shift = trunc((76-127)*50/100) + 127 - 76 + 30 = trunc(-25.5) + 51 + 30 = -25 + 81 = 56 -> 255,56,56.
    //   Hue/Saturation (saturation 100 = factor 1024, identity): HSV of 255,56,56 = hue 0, saturation
    //   trunc(100*(255-56)/255) = trunc(78.04) = 78, value 100; hue +120; ToRgb: sector 2, p = 1*(1-.78) -> 56.1 -> 56,
    //   v -> 255, t = p -> 56: 56,255,56. If Hue/Saturation ran first, 255,0,0 -> 0,255,0 and brightness/contrast
    //   would give 19,255,19.
    await runCase('color mode', {brightness: 30, contrast: -50, hue: 120}, {red: [56, 255, 56, 255]}, false,
        [['red', 'hueFirst']]);

    // Case B: contrast -50 alone. p1 200,100,50: intensity (7471*50 + 38470*100 + 19595*200) >> 16 = 8139550 >> 16 =
    //   124; shift = trunc((124-127)*50/100) + 127 - 124 = trunc(-1.5) + 3 = -1 + 3 = 2 -> 202,102,52 (a float
    //   shift of 1.5 would give 201.5 / 101.5 / 51.5, so this tells integer division apart).
    //   gray 128: shift = trunc(0.5) + 127 - 128 = -1 -> 127.
    await runCase('integer contrast -50', {contrast: -50}, {p1: [202, 102, 52, 255], gray: [127, 127, 127, 255]},
        false);

    // Case C (Sepia, brightness 10, saturation 150, lightness +40, invert), gray 128:
    //   Brightness/Contrast: contrast 0 -> multiply = divide = 1: shift = brightness = 10 -> 138.
    //   Hue/Saturation: saturation factor trunc(150*1024/100) = 1536; gray has no chroma, stays 138; HSV value
    //   trunc(138/255*100) = 54, ToRgb trunc(.54*255) = 137; lightness +40 blends towards white with weight
    //   trunc(40*255/100) = 102: (137*153 + 255*102)/256 = 183.48 -> 183.
    //   Sepia: intensity 183, 255*(183/255)^0.8 = 195.5 -> 195 (red), ^1.0 -> 183 (green; may truncate to 182 because
    //   the original divides in float32), ^1.2 = 171.2 -> 171 (blue). Invert: 60, 72 (or 73), 84.
    //   Inverting before sepia would turn the 183 into 72 first and give a different color.
    await runCase('sepia and invert', {brightness: 10, saturation: 150, lightness: 40, mode: 'sepia', invert: true}, {
        gray: got => got[0] === 60 && (got[1] === 72 || got[1] === 73) && got[2] === 84 && got[3] === 255
    }, false, [['gray', 'invertFirst']]);

    // Case D: the six gray methods with brightness +10 (stage 2 neutral). p1 200,100,50 -> 210,110,60:
    //   Paint.NET 0.299*210 + 0.587*110 + 0.114*60 = 134.2 -> 134; Luminosity 0.2126*210 + 0.7152*110 + 0.0722*60 =
    //   127.65 -> 127; Average 380/3 = 126.67 -> 126; Lightness (210+60)/2 = 135; Maximum 210; Minimum 60.
    //   gray 128 -> 138 stays 138 in every method (already gray).
    let methods = [['paintNet', 134], ['luminosity', 127], ['average', 126], ['lightness', 135], ['maximum', 210],
        ['minimum', 60]];
    for (let [method, value] of methods) {
        await runCase('gray ' + method, {brightness: 10, mode: method}, {
            p1: [value, value, value, 255], gray: [138, 138, 138, 255]
        }, false);
    }

    // Case E (Lightness method, hue +120, invert), red 255,0,0: Brightness/Contrast neutral; Hue/Saturation: saturation
    //   100 (identity), hue 0 -> 120, ToRgb sector 2 with s = 1: 0,255,0; Lightness method trunc((255+0)/2) = 127;
    //   Invert: 255 - 127 = 128. Inverting before the conversion would give 255,0,255 -> 127.
    await runCase('lightness hue invert', {hue: 120, mode: 'lightness', invert: true}, {
        red: [128, 128, 128, 255]
    }, false, [['red', 'invertFirst']]);

    // Preview original image: nothing changes, whatever the other controls say.
    await runCase('preview original image', {brightness: 50, contrast: 30, hue: 90, saturation: 20, lightness: 10,
        mode: 'sepia', invert: true, previewOriginal: true}, {}, true);
    await app(measured => window.__measured = measured, measured);

    // 3a. Ticking the checkbox in an open dialog shows the original at once; unticking brings the effect back.
    await fill();
    await openDialog();
    let toggled = {brightness: 20, hue: 60, mode: 'paintNet'};
    await setControls(toggled);
    result = await comparePreview('apply', toggled);
    assert(result.wrongInside === 0, 'effect visible before ticking');
    await setChecked(8, true);
    result = await comparePreview('none', {});
    assert(result.wrongInside === 0, 'ticking Preview original image shows the original (wrong: ' + result.wrongInside + ')');
    await setChecked(8, false);
    result = await comparePreview('apply', toggled);
    assert(result.wrongInside === 0, 'unticking brings the effect back (wrong: ' + result.wrongInside + ')');
    before = await historyLength();
    await cancelDialog();
    assert((await historyLength()) === before, 'Cancel after toggling adds no history entry');
    result = await compare('none', {}, null);
    assert(result.wrongInside === 0, 'Cancel after toggling restores the original');

    // 4. Redo reapplies.
    let redoValues = {brightness: -15, contrast: 20, hue: -45, saturation: 130, lightness: -10, mode: 'average'};
    await fill();
    await openDialog();
    await setControls(redoValues);
    let added = await confirmDialog();
    assert(added === 1, 'an apply adds exactly one history entry (got ' + added + ')');
    await undo();
    result = await compare('none', {}, null);
    assert(result.wrongInside === 0, 'undo restores the original');
    await redo();
    result = await compare('apply', redoValues, null);
    assert(result.wrongInside === 0, 'redo reapplies the effect (wrong: ' + result.wrongInside + ', first: '
        + JSON.stringify(result.first) + ')');
    await undo();

    // 5. Selection: only the selected rectangle changes, down to the edge pixels.
    let rect = {x: 30, y: 20, width: 200, height: 60};
    let selectionValues = {brightness: 15, contrast: 25, hue: 90, saturation: 60, lightness: 20, mode: 'sepia',
        invert: true};
    await fill();
    await setSelection(rect);
    await openDialog();
    await setControls(selectionValues);
    added = await confirmDialog();
    assert(added === 1, 'a selection apply adds exactly one history entry (got ' + added + ')');
    result = await compare('apply', selectionValues, rect);
    log('selection: ' + JSON.stringify(result));
    assert(result.wrongInside === 0 && result.wrongOutside === 0,
        'Combined Adjustments only changes the selection (inside wrong: ' + result.wrongInside
        + ', outside wrong: ' + result.wrongOutside + ', first: ' + JSON.stringify(result.first) + ')');
    assert(result.changedInside > 1000, 'the selection changed (' + result.changedInside + ' channels)');
    await shot('selection');
    await undo();
    result = await compare('none', {}, null);
    assert(result.wrongInside === 0, 'undo restores the original after a selection apply');
    await setSelection(null);
};
