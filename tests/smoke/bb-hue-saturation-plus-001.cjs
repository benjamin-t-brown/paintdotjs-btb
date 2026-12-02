// bb-hue-saturation-plus-001: Adjustments > Hue/Saturation+ (after BoltBait's Hue/Saturation+ adjustment).
// Level: real mouse clicks on the Adjustments menu, the entry, the checkboxes and OK/Cancel; slider values are typed
// into the number inputs with page.fill (real input events). Pixels, history and selections are prepared and read
// through the app API (page.evaluate).
// Expectations come from two places written independently of the production code:
//  1. hand-worked patch samples (comments below show the working) from the plugin's Render loop and Paint.NET's
//     integer HSV rules (hue/saturation/value truncated; HueSaturationLightness: intensity-based saturation in
//     1024ths, hue +delta wrapped into 0..360 with 360 kept, lightness as a blend with white/black over 256);
//  2. a per-pixel model of the same rules inside this probe, compared against the whole canvas.
module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    log('document ' + size.width + 'x' + size.height);
    assert(size.width >= 520 && size.height >= 300, 'blank document is large enough for the probe');

    // Patches (40x40 at y=10, one every 50 px from x=10), on a ramp image (red along x, green along y, blue mixed):
    //   0 red 255,0,0   1 orange 255,128,0   2 green 0,255,0   3 blue 0,0,255   4 wrap 255,0,40
    //   5 gray 128      6 pale 200,155,155   7 blue alpha 128   8 gray alpha 128   9 red alpha 0
    let patches = [
        [255, 0, 0, 255], [255, 128, 0, 255], [0, 255, 0, 255], [0, 0, 255, 255], [255, 0, 40, 255],
        [128, 128, 128, 255], [200, 155, 155, 255], [0, 0, 255, 128], [128, 128, 128, 128], [255, 0, 0, 0]
    ];
    let fill = () => app(patches => {
        let workspace = window.app.getActiveDocumentWorkspace();
        let layer = workspace.getActiveLayer();
        let surface = layer.getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let image = new ImageData(width, height);
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let offset = (y * width + x) * 4;
                let color = [Math.round(x * 255 / (width - 1)), Math.round(y * 255 / (height - 1)),
                    (x * 3 + y * 5) & 255, 255];
                if (y >= 10 && y < 50 && x >= 10 && x < 510 && (x - 10) % 50 < 40) {
                    color = patches[Math.floor((x - 10) / 50)];
                }
                image.data.set(color, offset);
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

    let center = async selector => {
        return await page.evaluate(selector => {
            let element = document.querySelector(selector);
            let rect = element.getBoundingClientRect();
            return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
        }, selector);
    };
    let click = async selector => {
        let box = await center(selector);
        await page.mouse.click(box.x, box.y);
    };

    let openMenu = async () => {
        await click('[id="menu.layers.adjustments"]');
        await page.waitForFunction(() => document.getElementById('adjustment.hueSaturationPlusEffect') !== null,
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
                return {
                    label: range === null ? row.textContent.trim() : row.querySelector('label').textContent.trim(),
                    min: range === null ? null : range.min,
                    max: range === null ? null : range.max,
                    value: range === null ? null : range.value,
                    number: number === null ? null : number.value,
                    track: range === null ? null : range.className,
                    checked: check === null ? null : check.checked,
                    disabled: (number || check).disabled
                };
            })
        };
    });
    let openDialog = async () => {
        await openMenu();
        await click('[id="adjustment.hueSaturationPlusEffect"]');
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
    let setControl = async (index, amount) => {
        await page.fill('.effect-config-content > :nth-child(' + index + ') input[type=number]', String(amount));
        await page.waitForTimeout(20);
    };
    let DEFAULTS = {
        fromHue: 0, toHue: 360, selectGray: true, fromSaturation: 0, toSaturation: 100,
        hue: 0, saturation: 0, lightness: 0, alpha: 0, previewOriginal: false
    };
    // Sets every control (the dialog may remember the previous run). The preview checkbox goes first when it must
    // be cleared (its dependents are disabled while it is on) and last when it must be set.
    let setControls = async overrides => {
        let v = {...DEFAULTS, ...overrides};
        await setChecked(10, false);
        await setControl(1, v.fromHue);
        await setControl(2, v.toHue);
        await setChecked(3, v.selectGray);
        await setControl(4, v.fromSaturation);
        await setControl(5, v.toSaturation);
        await setControl(6, v.hue);
        await setControl(7, v.saturation);
        await setControl(8, v.lightness);
        await setControl(9, v.alpha);
        await setChecked(10, v.previewOriginal);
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

    // Compares the canvas with a per-pixel model of the plugin applied to window.__orig (mode 'apply', inside
    // rect or everywhere) or with the original (mode 'none'). Alpha is always exact; color channels are exact for
    // opaque pixels and within 2 for translucent ones (canvas premultiplied storage).
    let compare = (mode, values, rect) => app(({mode, values, rect}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let data = surface.context.getImageData(0, 0, width, height).data;
        let original = window.__orig;
        let bounds = rect || {x: 0, y: 0, width, height};
        let clampByte = value => Math.max(0, Math.min(255, value));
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
                let gray = Math.floor(val * 255);
                return [gray, gray, gray];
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
        let hsl = (r, g, b, hueDelta, satDelta, lightness) => {
            let factor = Math.trunc(satDelta * 1024 / 100);
            let gray = (19595 * r + 38470 * g + 7471 * b) >> 16;
            let [nr, ng, nb] = [r, g, b].map(c => clampByte((gray * 1024 + (c - gray) * factor) >> 10));
            let color = hsv(nr, ng, nb);
            let hue = color.h + hueDelta;
            while (hue < 0) {
                hue += 360;
            }
            while (hue > 360) {
                hue -= 360;
            }
            let rgb = fromHsv(hue, color.s, color.v);
            if (lightness !== 0) {
                let weight = Math.trunc(Math.abs(lightness) * 255 / 100);
                let target = lightness > 0 ? 255 : 0;
                rgb = rgb.map(c => Math.trunc((c * (255 - weight) + target * weight) / 256));
            }
            return rgb;
        };
        let alphaOf = a => {
            let result = a;
            if (values.alpha < 0) {
                result = a + a * (values.alpha / 100);
            } else if (values.alpha > 0) {
                result = a + (255 - a) * values.alpha / 100;
            }
            return Math.trunc(clampByte(result));
        };
        let lo = values.fromHue;
        let hi = values.toHue;
        let invertHue = lo > hi;
        if (invertHue) {
            [lo, hi] = [hi, lo];
        }
        let slo = values.fromSaturation;
        let shi = values.toSaturation;
        let invertSat = slo > shi;
        if (invertSat) {
            [slo, shi] = [shi, slo];
        }
        let expectedAt = offset => {
            let [r, g, b, a] = [original[offset], original[offset + 1], original[offset + 2], original[offset + 3]];
            if (mode !== 'apply' || values.previewOriginal) {
                return [r, g, b, a];
            }
            if (r !== g || r !== b) {
                let color = hsv(r, g, b);
                let inHue = color.h >= lo && color.h <= hi;
                let inSat = color.s >= slo && color.s <= shi;
                if (a > 0 && inHue !== invertHue && inSat !== invertSat) {
                    return [...hsl(r, g, b, values.hue, values.saturation + 100, values.lightness), alphaOf(a)];
                }
            } else if (a > 0 && values.selectGray) {
                return [...hsl(r, g, b, 0, 100, values.lightness), alphaOf(a)];
            }
            return [r, g, b, a];
        };
        let wrongInside = 0;
        let wrongOutside = 0;
        let changedInside = 0;
        let first = null;
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let inside = x >= bounds.x && x < bounds.x + bounds.width
                    && y >= bounds.y && y < bounds.y + bounds.height;
                let offset = (y * width + x) * 4;
                let expected = inside ? expectedAt(offset) : Array.from(original.slice(offset, offset + 4));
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
    }, {mode, values: {...DEFAULTS, ...values}, rect});

    // The live preview renders after a frame and a timer, so poll until the canvas matches (up to 10 s) and
    // return the last comparison plus how long it took.
    let comparePreview = async (mode, values) => {
        let begun = Date.now();
        let result = await compare(mode, values, null);
        while (result.wrongInside !== 0 && Date.now() - begun < 10000) {
            await page.waitForTimeout(100);
            result = await compare(mode, values, null);
        }
        return {...result, ms: Date.now() - begun};
    };

    let pixel = (x, y) => app(({x, y}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return Array.from(surface.context.getImageData(x, y, 1, 1).data);
    }, {x, y});
    let patchPixel = index => pixel(10 + index * 50 + 20, 30);
    let same = (a, b) => a.length === b.length && a.every((value, i) => value === b[i]);
    let PATCH_NAMES = ['red', 'orange', 'green', 'blue', 'wrap', 'gray', 'pale', 'blue-a128', 'gray-a128', 'red-a0'];

    // 1. Menu: one Hue/Saturation+ entry with the prepared icon, next to the existing Hue / Saturation.
    await fill();
    await openMenu();
    let entry = await app(() => {
        let element = document.getElementById('adjustment.hueSaturationPlusEffect');
        let image = element.querySelector('img.icon');
        let texts = Array.from(element.parentElement.children).map(child =>
            (child.querySelector('.text') || child).textContent.trim()).filter(text => text !== '');
        return {
            text: (element.querySelector('.text') || element).textContent.trim(),
            src: image === null ? null : image.getAttribute('src'),
            loaded: image !== null && image.complete && image.naturalWidth > 0,
            siblings: texts,
            idCount: document.querySelectorAll('[id="adjustment.hueSaturationPlusEffect"]').length
        };
    });
    log('Adjustments: ' + entry.siblings.join(' | '));
    assert(entry.text === 'Hue/Saturation+', 'Adjustments lists Hue/Saturation+ (got ' + entry.text + ')');
    assert(entry.idCount === 1, 'there is exactly one Hue/Saturation+ entry');
    assert(entry.src !== null && entry.src.endsWith('bb_hue_saturation_plus_effect.png') && entry.loaded,
        'the prepared icon loads (src ' + entry.src + ')');
    assert(entry.siblings.includes('Hue / Saturation') && entry.siblings.includes('Sepia')
        && entry.siblings.includes('Temperature/Tint') && entry.siblings.includes('Black and White+'),
        'the existing adjustments are still listed');
    await shot('adjustments-menu');
    await closeMenus();

    // 2. Dialog: controls, ranges and defaults as in the plugin.
    let dialog = await openDialog();
    log('dialog: ' + JSON.stringify(dialog));
    assert(dialog.title === 'Hue/Saturation+', 'the dialog title is the effect name (got ' + dialog.title + ')');
    assert(dialog.controlCount === 10, 'ten controls (got ' + dialog.controlCount + ')');
    let expectedRows = [
        ['From Hue', 0, 360, 0, 'effect-range-hue'], ['To Hue', 0, 360, 360, 'effect-range-hue'],
        ['Also select gray pixels (only adjust Lightness/Alpha)', null, null, true, null],
        ['From Saturation', 0, 100, 0, 'effect-range-saturation'], ['To Saturation', 0, 100, 100, 'effect-range-saturation'],
        ['Hue Adjustment', -180, 180, 0, 'effect-range-hue-shift'],
        ['Saturation Adjustment', -100, 100, 0, 'effect-range-saturation-adjustment'],
        ['Lightness Adjustment', -100, 100, 0, 'effect-range-lightness'],
        ['Alpha Adjustment', -100, 100, 0, 'effect-range-alpha'],
        ['Preview original image', null, null, false, null]
    ];
    expectedRows.forEach(([label, min, max, value, track], index) => {
        let row = dialog.rows[index];
        assert(row.label === label, 'control ' + (index + 1) + ' is labelled ' + label + ' (got ' + row.label + ')');
        if (min === null) {
            assert(row.checked === value, label + ' defaults to ' + value);
        } else {
            assert(row.min === String(min) && row.max === String(max) && row.value === String(value)
                && row.number === String(value), label + ' runs ' + min + '..' + max + ' and defaults to ' + value
                + ' (got ' + JSON.stringify(row) + ')');
            assert(row.track.includes(track), label + ' uses the ' + track + ' track');
        }
    });
    await shot('dialog');

    // 2a. Preview original image disables every other control; clearing it enables them again.
    await setChecked(10, true);
    let disabled = await readDialog();
    assert(disabled.rows.slice(0, 9).every(row => row.disabled) && !disabled.rows[9].disabled,
        'Preview original image disables the other nine controls');
    await shot('dialog-preview-original');
    await setChecked(10, false);
    let enabled = await readDialog();
    assert(enabled.rows.every(row => !row.disabled), 'clearing Preview original image enables the controls again');

    // 2b. Cancel after a preview leaves pixels and history alone.
    let before = await historyLength();
    await setControls({hue: 120, lightness: 30, alpha: -50});
    let preview = await comparePreview('apply', {hue: 120, lightness: 30, alpha: -50});
    log('preview rendered after ' + preview.ms + ' ms');
    assert(preview.wrongInside === 0 && preview.changedInside > 1000,
        'the preview shows the +120/+30/-50 result (wrong: ' + preview.wrongInside + ', first: '
        + JSON.stringify(preview.first) + ')');
    await shot('preview');
    await cancelDialog();
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    let result = await compare('none', {}, null);
    assert(result.wrongInside === 0, 'Cancel restores the original pixels (wrong: ' + result.wrongInside + ')');

    // Runs one case: commits it through the dialog, compares every pixel with the model, samples the patches
    // against hand-worked values, then undoes. In an expectation map null = unchanged from the original and 'skip' =
    // only checked by the model; a patch missing from the map must be unchanged when strict, else it is only
    // checked by the model.
    let measured = [];
    let runCase = async (name, overrides, expectedPatches, strict) => {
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
            let wanted = expectedPatches[PATCH_NAMES[i]];
            if (wanted === undefined && !strict || wanted === 'skip') {
                continue;
            }
            if (wanted === undefined || wanted === null) {
                assert(same(got, originals[i]), name + ': ' + PATCH_NAMES[i] + ' patch is unchanged ('
                    + originals[i] + ', got ' + got + ')');
            } else {
                assert(same(got, wanted), name + ': ' + PATCH_NAMES[i] + ' patch is ' + wanted + ' (got ' + got + ')');
            }
        }
        measured.push({name, overrides, sampled});
        log(name + ': ' + JSON.stringify(sampled));
        await shot(name.replace(/[^a-z0-9]+/gi, '-').toLowerCase());
        await undo();
        compared = await compare('none', {}, null);
        assert(compared.wrongInside === 0, name + ': undo restores the original (wrong: ' + compared.wrongInside + ')');
    };

    // Hand-worked values (Paint.NET HSV: hue/sat/value truncated to ints, ToRgb truncates to bytes):
    //  red 255,0,0 = hue 0, sat 100, value 100; +120 -> hue 120 -> 0,255,0.
    //  orange 255,128,0: hue = 60*128/255 = 30.1 -> 30; +120 = 150, fraction .5 -> 0,255,127.5 -> 0,255,127.
    //  green 0,255,0 = hue 120; +120 = 240 -> 0,0,255.
    //  blue 0,0,255 = hue 240; +120 = 360 (kept, 360 % 360 = 0) -> 255,0,0.
    //  wrap 255,0,40: hue = 360 + 60*(0 - 40/255) = 350.6 -> 350; +120 = 470 -> 110 -> 42.5,255,0 -> 42,255,0.
    //  gray 128: value = trunc(50.2) = 50 -> 0.5*255 = 127.5 -> 127,127,127 (the HSV round trip quantizes).
    //  pale 200,155,155: hue 0, sat trunc(22.5) = 22, value trunc(78.4) = 78; +120 -> 155,198,155.
    let rotated = {
        red: [0, 255, 0, 255], orange: [0, 255, 127, 255], green: [0, 0, 255, 255], blue: [255, 0, 0, 255],
        wrap: [42, 255, 0, 255], gray: [127, 127, 127, 255], pale: [155, 198, 155, 255],
        'blue-a128': [255, 0, 0, 128]
    };
    // Non-strict cases: every patch is compared with the model; only the listed ones with hand values.
    await runCase('hue +120 all', {hue: 120}, {...rotated, 'red-a0': [0, 0, 0, 0]}, false);
    // Strict cases: a patch not listed must be left exactly as it was.
    // Band 100..140 selects hue 120 only (green); gray unchecked stays 128.
    await runCase('band 100-140 no gray', {fromHue: 100, toHue: 140, selectGray: false, hue: 120},
        {green: rotated.green}, true);
    // From > To: the band 100..140 is inverted, everything except green is adjusted.
    await runCase('inverted band 140-100', {fromHue: 140, toHue: 100, selectGray: false, hue: 120},
        {...rotated, gray: null, green: null}, true);
    // Hue wrap: From 340 To 10 selects hue < 10 or > 340, i.e. red (0), pale (0) and wrap (350) across 0/360.
    await runCase('wrap 340-10', {fromHue: 340, toHue: 10, selectGray: false, hue: 120},
        {red: rotated.red, wrap: rotated.wrap, pale: rotated.pale}, true);
    // Inclusive boundaries at the orange hue 30.
    await runCase('band 30-30', {fromHue: 30, toHue: 30, selectGray: false, hue: 120},
        {orange: rotated.orange}, true);
    await runCase('band 31-360', {fromHue: 31, toHue: 360, selectGray: false, hue: 120}, {
        green: rotated.green, blue: rotated.blue, wrap: rotated.wrap, 'blue-a128': rotated['blue-a128']
    }, true);
    await runCase('band 0-29', {fromHue: 0, toHue: 29, selectGray: false, hue: 120},
        {red: rotated.red, pale: rotated.pale}, true);
    // Saturation band: pale has saturation 22, the pure colors 100.
    await runCase('saturation 22-22', {fromSaturation: 22, toSaturation: 22, selectGray: false, hue: 120},
        {pale: rotated.pale}, true);
    await runCase('saturation 23-100', {fromSaturation: 23, toSaturation: 100, selectGray: false, hue: 120},
        {...rotated, gray: null, pale: null}, true);
    await runCase('saturation 0-21', {fromSaturation: 0, toSaturation: 21, selectGray: false, hue: 120}, {}, true);
    await runCase('saturation inverted 100-23', {fromSaturation: 100, toSaturation: 23, selectGray: false, hue: 120},
        {pale: rotated.pale}, true);
    // Gray: selected by the checkbox, only lightness and alpha apply. The band 100..100 selects no color, so only the
    // gray patches change (the translucent one is only checked by the model).
    await runCase('gray on, band selects no color',
        {fromHue: 100, toHue: 100, hue: 120, saturation: -100},
        {gray: [127, 127, 127, 255], 'gray-a128': 'skip'}, true);
    // Lightness: 127,127,127 blended with white by trunc(50*255/100)=127 over 256: (127*128+255*127)/256 = 190.
    // red 255,0,0: R (255*128+255*127)/256 = 254, G/B (255*127)/256 = 126.
    await runCase('lightness +50', {lightness: 50}, {
        red: [254, 126, 126, 255], gray: [190, 190, 190, 255], 'red-a0': [0, 0, 0, 0]
    }, false);
    // Black blend: 127*128/256 = 63 for gray; red R = 255*128/256 = 127.
    await runCase('lightness -50', {lightness: -50}, {red: [127, 0, 0, 255], gray: [63, 63, 63, 255]}, false);
    // Saturation -100: red becomes its intensity 76 (19595*255>>16), then the HSV trip gives trunc(.29*255) = 73.
    await runCase('saturation -100', {saturation: -100}, {red: [73, 73, 73, 255], gray: [127, 127, 127, 255]}, false);
    // Alpha: translucent blue 128 -> 128 + 127*0.5 = 191.5 -> 191 (up), 128 - 64 = 64 (down); opaque 255 -50% = 127.
    // The alpha 0 patch is never selected, so it stays transparent.
    await runCase('alpha +50', {alpha: 50}, {'blue-a128': [0, 0, 255, 191], 'red-a0': [0, 0, 0, 0]}, false);
    await runCase('alpha -50', {alpha: -50}, {
        'blue-a128': [0, 0, 255, 64], red: [255, 0, 0, 127], 'red-a0': [0, 0, 0, 0]
    }, false);
    // An excluded pixel keeps its alpha: band 100..140 only selects green (already opaque), the translucent blue
    // patch stays at alpha 128.
    await runCase('alpha +100 band green only', {fromHue: 100, toHue: 140, selectGray: false, alpha: 100},
        {}, true);
    await runCase('preview original image', {hue: 120, lightness: 50, alpha: -50, previewOriginal: true}, {}, true);
    await app(measured => window.__measured = measured, measured);

    // 3a. Ticking the checkbox in an open dialog shows the original at once; unticking brings the effect back.
    await fill();
    await openDialog();
    await setControls({hue: 120});
    result = await comparePreview('apply', {hue: 120});
    assert(result.wrongInside === 0, 'effect visible before ticking');
    await setChecked(10, true);
    result = await comparePreview('none', {});
    assert(result.wrongInside === 0, 'ticking Preview original image shows the original (wrong: ' + result.wrongInside + ')');
    await setChecked(10, false);
    result = await comparePreview('apply', {hue: 120});
    assert(result.wrongInside === 0, 'unticking brings the effect back (wrong: ' + result.wrongInside + ')');
    before = await historyLength();
    await cancelDialog();
    assert((await historyLength()) === before, 'Cancel after toggling adds no history entry');
    result = await compare('none', {}, null);
    assert(result.wrongInside === 0, 'Cancel after toggling restores the original');

    // 4. Redo reapplies.
    await fill();
    await openDialog();
    await setControls({fromHue: 100, toHue: 360, hue: -45, saturation: 30, lightness: 10});
    let added = await confirmDialog();
    assert(added === 1, 'an apply adds exactly one history entry (got ' + added + ')');
    await undo();
    result = await compare('none', {}, null);
    assert(result.wrongInside === 0, 'undo restores the original');
    await redo();
    result = await compare('apply', {fromHue: 100, toHue: 360, hue: -45, saturation: 30, lightness: 10}, null);
    assert(result.wrongInside === 0, 'redo reapplies the effect (wrong: ' + result.wrongInside + ', first: '
        + JSON.stringify(result.first) + ')');
    await undo();

    // 5. Selection: only the selected rectangle changes, down to the edge pixels.
    let rect = {x: 30, y: 20, width: 200, height: 60};
    await fill();
    await setSelection(rect);
    await openDialog();
    let selectionValues = {hue: 90, saturation: 20, lightness: -10, alpha: 25};
    await setControls(selectionValues);
    added = await confirmDialog();
    assert(added === 1, 'a selection apply adds exactly one history entry (got ' + added + ')');
    result = await compare('apply', selectionValues, rect);
    log('selection: ' + JSON.stringify(result));
    assert(result.wrongInside === 0 && result.wrongOutside === 0,
        'Hue/Saturation+ only changes the selection (inside wrong: ' + result.wrongInside
        + ', outside wrong: ' + result.wrongOutside + ', first: ' + JSON.stringify(result.first) + ')');
    assert(result.changedInside > 1000, 'the selection changed (' + result.changedInside + ' channels)');
    await shot('selection');
    await undo();
    result = await compare('none', {}, null);
    assert(result.wrongInside === 0, 'undo restores the original after a selection apply');
    await setSelection(null);
};
