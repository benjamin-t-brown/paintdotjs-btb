// bb-floyd-steinberg-001: Effects > Stylize > Floyd-Steinberg Dithering (after BoltBait's plugin, v4.6).
// Level: real mouse clicks on Effects, the Stylize submenu, the entry and OK / Cancel; selects use
// page.selectOption and number inputs page.fill (both fire the dialog's change / input events). Pixels, history and
// the selection go through the app API (page.evaluate). Direct engine calls (BitmapEffectEngine.apply) are marked.
//
// Expected values do not come from the production code:
//   * Hand-derived samples (derived on paper from the plugin's C# render path; the derivations are next to each
//     check below): the row-0 pixels of a uniform gray layer for both methods, the first-column quirk of the
//     lower-left share ("j - 1 > left"), a two-row color fixture, Brightness / Contrast edge cases.
//   * An independent reference renderer (window.__ref below), written here from the C# source with explicit
//     per-neighbor code and palettes typed as hex / decimal strings, compared over the whole 800x600 layer.
//   * Palette tables: an image made of exactly the typed palette colors must come out unchanged (distance 0, no error).
//   * Error propagation sanity: on a horizontal gray ramp the mean of each 100 px column band stays near the ramp mean.
const fs = require('fs');
const path = require('path');

module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);
    let measured = {runs: [], hand: [], palettes: {}};
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    assert(size.width === 800 && size.height === 600, 'the probe assumes an 800x600 document');

    // ---- Page-side helpers: palettes, reference renderer, fixtures -------------------------------------------------
    await app(() => {
        let hex = text => text.split(' ').map(h => [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]);
        let dec = text => text.split(' ').map(t => t.split(',').map(Number));
        window.__pal = {
            blackWhite: hex('000000 ffffff'),
            gray4: hex('ffffff c0c0c0 808080 000000'),
            gray8: hex('000000 242424 484848 6c6c6c 909090 b4b4b4 d8d8d8 ffffff'),
            cmyk: hex('ffffff 00ffff ffff00 ff00ff 000000'),
            windows16: hex('ffffff c0c0c0 808080 000000 ff0000 800000 ffff00 808000 00ff00 008000 00ffff 008080 0000ff 000080 ff00ff 800080'),
            custom16: hex('ffffff d3d3d3 4d4d4d 000000 ff0000 800000 ffff00 d2691e a52a2a 32cd32 006400 87cefa 0000ff 2020d8 ffc0ff 800080'),
            pebble64: dec('0,0,0 0,0,85 0,0,170 0,0,255 0,85,0 0,85,85 0,85,169 0,85,255 0,170,0 0,170,84 0,170,170 0,170,255 '
                + '0,255,0 1,255,85 1,255,170 1,255,255 85,0,0 85,0,85 85,0,170 85,0,255 85,85,1 85,85,85 85,85,170 85,85,255 '
                + '85,170,0 85,170,85 85,85,170 85,170,255 85,255,0 85,255,85 85,255,169 85,255,255 170,0,0 170,0,85 170,0,170 170,1,255 '
                + '170,85,0 169,85,85 170,85,170 170,85,255 170,170,1 170,170,85 170,170,170 170,170,255 170,255,0 170,255,85 170,255,170 170,170,255 '
                + '255,0,0 255,0,85 255,0,170 255,0,255 255,85,0 255,85,84 255,85,170 255,84,255 255,170,0 255,170,85 255,170,170 255,170,255 '
                + '255,255,1 255,255,85 255,255,170 255,255,255')
        };

        // Independent reference: Brightness / Contrast is not applied (callers pass the already adjusted source).
        window.__ref = (src, w, h, name, method) => {
            let pal = window.__pal[name];
            let gray = name === 'blackWhite' || name === 'gray4' || name === 'gray8';
            let ch = [new Int32Array(w * h), new Int32Array(w * h), new Int32Array(w * h)];
            let alpha = new Uint8Array(w * h);
            for (let p = 0; p < w * h; ++p) {
                ch[0][p] = src[p * 4];
                ch[1][p] = src[p * 4 + 1];
                ch[2][p] = src[p * 4 + 2];
                alpha[p] = src[p * 4 + 3];
            }
            let give = (x, y, e, mul, sh) => {
                for (let c = 0; c < 3; ++c) {
                    let sum = ch[c][y * w + x] + ((e[c] * mul) >> sh);
                    ch[c][y * w + x] = sum < 0 ? 0 : sum > 255 ? 255 : sum;
                }
            };
            for (let y = 0; y < h; ++y) {
                for (let x = 0; x < w; ++x) {
                    let p = y * w + x;
                    let v = [ch[0][p], ch[1][p], ch[2][p]];
                    if (gray) {
                        let i = (7471 * v[2] + 38470 * v[1] + 19595 * v[0]) >> 16;
                        v = [i, i, i];
                    }
                    let best = Infinity, pick = pal[0];
                    for (let k = 0; k < pal.length; ++k) {
                        let d = (v[0] - pal[k][0]) ** 2 + (v[1] - pal[k][1]) ** 2 + (v[2] - pal[k][2]) ** 2;
                        if (d < best) {
                            best = d;
                            pick = pal[k];
                        }
                    }
                    let e = [v[0] - pick[0], v[1] - pick[1], v[2] - pick[2]];
                    if (method === 'floydSteinberg') {
                        if (x + 1 < w) { give(x + 1, y, e, 7, 4); }
                        if (y + 1 < h) {
                            if (x - 1 > 0) { give(x - 1, y + 1, e, 3, 4); }
                            give(x, y + 1, e, 5, 4);
                            if (x + 1 < w) { give(x + 1, y + 1, e, 1, 4); }
                        }
                    } else {
                        if (x + 1 < w) { give(x + 1, y, e, 1, 2); }
                        if (x + 2 < w) { give(x + 2, y, e, 1, 3); }
                        if (y + 1 < h) {
                            if (x - 1 > 0) { give(x - 1, y + 1, e, 1, 3); }
                            give(x, y + 1, e, 1, 2);
                            if (x + 1 < w) { give(x + 1, y + 1, e, 1, 3); }
                            if (x + 2 < w) { give(x + 2, y + 1, e, 1, 5); }
                        }
                        if (y + 2 < h) {
                            give(x, y + 2, e, 1, 4);
                            if (x + 1 < w) { give(x + 1, y + 2, e, 1, 5); }
                        }
                    }
                    ch[0][p] = pick[0];
                    ch[1][p] = pick[1];
                    ch[2][p] = pick[2];
                }
            }
            let out = new Uint8ClampedArray(w * h * 4);
            for (let p = 0; p < w * h; ++p) {
                out[p * 4] = ch[0][p];
                out[p * 4 + 1] = ch[1][p];
                out[p * 4 + 2] = ch[2][p];
                out[p * 4 + 3] = alpha[p];
            }
            return out;
        };

        window.__fixture = kind => {
            let layer = window.app.getActiveDocumentWorkspace().getActiveLayer();
            let surface = layer.getSurface();
            let w = surface.getWidth(), h = surface.getHeight();
            let image = new ImageData(w, h);
            let set = (x, y, r, g, b) => {
                let o = (y * w + x) * 4;
                image.data[o] = r; image.data[o + 1] = g; image.data[o + 2] = b; image.data[o + 3] = 255;
            };
            for (let y = 0; y < h; ++y) {
                for (let x = 0; x < w; ++x) {
                    if (kind === 'uniform100') {
                        set(x, y, 100, 100, 100);
                    } else if (kind === 'uniform120') {
                        set(x, y, 120, 120, 120);
                    } else if (kind === 'ramp') {
                        let g = Math.round(x * 255 / 799);
                        set(x, y, g, g, g);
                    } else if (kind === 'texture') {
                        set(x, y, (x * 31 + y * 17) % 256, ((x * 7) ^ (y * 5)) % 256, (x * 3 + y * 29) % 256);
                    } else {
                        set(x, y, 0, 0, 0);
                    }
                }
            }
            if (kind === 'twoRow') {
                set(0, 0, 250, 10, 10);
                set(1, 0, 0, 120, 0);
                set(0, 1, 10, 250, 10);
                set(1, 1, 30, 30, 200);
            }
            surface.context.putImageData(image, 0, 0);
            layer.invalidate();
            window.__orig = new Uint8ClampedArray(surface.context.getImageData(0, 0, w, h).data);
        };
        window.__layer = () => {
            let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
            return surface.context.getImageData(0, 0, surface.getWidth(), surface.getHeight()).data;
        };
    });

    let fixture = kind => app(kind => window.__fixture(kind), kind);
    let historyLength = () => app(() => window.app.getActiveDocumentWorkspace().getHistory().getUndoStack().length);
    let undo = () => app(() => window.app.getActiveDocumentWorkspace().getHistory().stepBackward());
    let pixel = (x, y) => app(({x, y}) => Array.from(window.__layer().slice((y * 800 + x) * 4, (y * 800 + x) * 4 + 3)), {x, y});
    let changedCount = () => app(() => {
        let data = window.__layer();
        let count = 0;
        for (let o = 0; o < data.length; o += 4) {
            if (data[o] !== window.__orig[o] || data[o + 1] !== window.__orig[o + 1] || data[o + 2] !== window.__orig[o + 2]) {
                count += 1;
            }
        }
        return count;
    });
    let setSelection = rect => app(rect => {
        let selection = window.app.getActiveDocumentWorkspace().getSelection();
        selection.reset();
        if (rect !== null) {
            selection.setContinuation(new Rectangle(rect.x, rect.y, rect.width, rect.height), CombineMode.REPLACE);
            selection.commitContinuation();
        }
    }, rect);
    // Whole-layer comparison with the reference (rendered from the source that was dithered).
    let refDiff = (source, name, method) => app(({source, name, method}) => {
        let w = 800, h = 600;
        let src = window.__orig;
        if (source !== 'orig') {
            src = new Uint8ClampedArray(w * h * 4);
            for (let p = 0; p < w * h; ++p) {
                src[p * 4] = src[p * 4 + 1] = src[p * 4 + 2] = Number(source);
                src[p * 4 + 3] = 255;
            }
        }
        let want = window.__ref(src, w, h, name, method);
        let got = window.__layer();
        let bad = 0, first = null;
        for (let p = 0; p < w * h; ++p) {
            if (got[p * 4] !== want[p * 4] || got[p * 4 + 1] !== want[p * 4 + 1] || got[p * 4 + 2] !== want[p * 4 + 2]) {
                bad += 1;
                if (first === null) {
                    first = {x: p % w, y: Math.floor(p / w), got: Array.from(got.slice(p * 4, p * 4 + 3)), want: Array.from(want.slice(p * 4, p * 4 + 3))};
                }
            }
        }
        return {bad, first};
    }, {source, name, method});

    // ---- Menu / dialog driving --------------------------------------------------------------------------------------
    let center = selector => page.evaluate(selector => {
        let rect = document.querySelector(selector).getBoundingClientRect();
        return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
    }, selector);
    let click = async selector => {
        let box = await center(selector);
        await page.mouse.click(box.x, box.y);
    };
    let ENTRY = '[id="menu.effects.floydSteinbergDitheringEffect"]';
    let openStylizeMenu = async () => {
        await click('[id="menu.effects"]');
        await page.waitForFunction(() => document.getElementById('menu.effects.flipHorizontalEffect') !== null, null, {timeout: 5000});
        let submenuId = await app(() => {
            let entry = Array.from(document.querySelectorAll('.drop-entry.submenu-entry')).find(element =>
                (element.querySelector('.text') || element).textContent.trim() === 'Stylize');
            return entry === undefined ? null : entry.id;
        });
        assert(submenuId !== null, 'the Effects menu has a Stylize submenu');
        await click('[id="' + submenuId + '"]');
        await page.waitForFunction(() => document.getElementById('menu.effects.floydSteinbergDitheringEffect') !== null, null, {timeout: 5000});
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
            selects: Array.from(content.querySelectorAll('select')).map(select => ({
                value: select.value,
                label: select.closest('.effect-config-row').querySelector('label') === null ? ''
                    : select.closest('.effect-config-row').querySelector('label').textContent.trim(),
                options: Array.from(select.options).map(option => option.value + '=' + option.textContent)
            })),
            numbers: Array.from(content.querySelectorAll('input[type=number]')).map(input => {
                let label = input.closest('.effect-config-row').querySelector('label');
                return {value: input.value, min: input.min, max: input.max, label: label === null ? '' : label.textContent.trim()};
            }),
            rowOrder: Array.from(content.children).map(row => row.querySelector('select') !== null ? 'select'
                : row.querySelector('input[type=range]') !== null ? 'range' : 'other')
        };
    });
    let openDialog = async () => {
        await openStylizeMenu();
        await click(ENTRY);
        await page.waitForSelector('.effect-config-dialog', {timeout: 5000});
        await page.waitForTimeout(50);
        return readDialog();
    };
    let confirmDialog = async () => {
        let before = await historyLength();
        await click('.effect-config-dialog button[type=submit]');
        await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
        await page.waitForFunction(count => window.app.getActiveDocumentWorkspace().getHistory().getUndoStack().length > count,
            before, {timeout: 10000});
        return (await historyLength()) - before;
    };
    let configure = async cfg => {
        await page.selectOption('.effect-config-content select >> nth=0', cfg.palette);
        await page.selectOption('.effect-config-content select >> nth=1', cfg.method);
        await page.fill('.effect-config-content input[type=number] >> nth=0', String(cfg.brightness));
        await page.fill('.effect-config-content input[type=number] >> nth=1', String(cfg.contrast));
        await page.waitForTimeout(250);
    };
    // Full run through the dialog; returns after exactly one new history entry.
    let run = async (cfg, name) => {
        cfg = {brightness: 0, contrast: 0, ...cfg};
        await openDialog();
        await configure(cfg);
        let state = await readDialog();
        assert(state.selects[0].value === cfg.palette && state.selects[1].value === cfg.method
            && state.numbers[0].value === String(cfg.brightness) && state.numbers[1].value === String(cfg.contrast),
        name + ': the dialog shows the requested values ' + JSON.stringify(state.selects.map(s => s.value)) + JSON.stringify(state.numbers.map(n => n.value)));
        await shot('dialog-' + name);
        let added = await confirmDialog();
        assert(added === 1, name + ' adds exactly one history entry (got ' + added + ')');
        await shot(name);
    };
    let rowZero = async (count, channel = 0) => {
        let values = [];
        for (let x = 0; x < count; ++x) {
            values.push((await pixel(x, 0))[channel]);
        }
        return values;
    };

    // ---- 1. Menu ----------------------------------------------------------------------------------------------------
    await fixture('uniform100');
    await openStylizeMenu();
    let entries = await app(() => {
        let entry = document.getElementById('menu.effects.floydSteinbergDitheringEffect');
        return Array.from(entry.parentElement.children).map(child => (child.querySelector('.text') || child).textContent.trim());
    });
    log('Stylize submenu: ' + entries.join(' | '));
    assert(entries.includes('Floyd-Steinberg Dithering'), 'Effects > Stylize lists Floyd-Steinberg Dithering');
    for (let name of ['Edge Detect', 'Emboss', 'Halftone', 'Relief']) {
        assert(entries.includes(name), 'the other Stylize entry ' + name + ' is still listed');
    }
    let icon = await app(() => {
        let image = document.getElementById('menu.effects.floydSteinbergDitheringEffect').querySelector('img.icon');
        return {src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0};
    });
    assert(icon.src.endsWith('bb_floyd_steinberg_effect.png') && icon.loaded, 'the menu icon loads (' + icon.src + ')');
    await shot('stylize-submenu');
    await closeMenus();
    let ordered = await app(() => ({
        action: ActionRegistry.get('menu.effects.orderedDitherEffect') !== null,
        listed: EffectsMenu.CATEGORIES.color.includes('orderedDitherEffect'),
        notStylize: !EffectsMenu.CATEGORIES.stylize.includes('orderedDitherEffect')
    }));
    assert(ordered.action && ordered.listed && ordered.notStylize, 'Ordered Dither stays its own effect in Effects > Color (direct check)');

    // ---- 2. Dialog layout and defaults, then Cancel -------------------------------------------------------------
    let dialog = await openDialog();
    log('dialog: ' + JSON.stringify(dialog));
    assert(dialog.title === 'Floyd-Steinberg Dithering', 'the dialog title is the effect name');
    assert(dialog.rowOrder.join() === 'select,select,range,range', 'control order is palette, method, brightness, contrast (got ' + dialog.rowOrder.join() + ')');
    assert(dialog.selects[0].options.join('|') === ['blackWhite=Black & White Palette', 'gray4=4 shades of gray Palette',
        'gray8=8 shades of gray Palette', 'cmyk=4 Colors CMYK Palette', 'windows16=16 Color Original Windows Palette',
        'custom16=16 Color Custom Palette', 'pebble64=Pebble Time 64 Color Palette'].join('|'), 'the seven palette choices, in the plugin order');
    assert(dialog.selects[0].value === 'blackWhite', 'the default palette is Black & White');
    assert(dialog.selects[1].options.join('|') === 'floydSteinberg=Floyd-Steinberg Dithering Method (1/16)|custom=Custom Dithering Method (1/32)',
        'the two method choices');
    assert(dialog.selects[1].value === 'floydSteinberg', 'the default method is Floyd-Steinberg (1/16)');
    assert(dialog.selects[0].label === '' && dialog.selects[1].label === '', 'the two lists have no label, like the plugin');
    assert(dialog.numbers.length === 2, 'two number inputs');
    let [brightness, contrast] = dialog.numbers;
    assert(brightness.label === 'Brightness / Contrast' && brightness.value === '0' && brightness.min === '-100' && brightness.max === '100',
        'Brightness / Contrast is -100..100, default 0 (got ' + JSON.stringify(brightness) + ')');
    assert(contrast.label === 'Contrast' && contrast.value === '0' && contrast.min === '-100' && contrast.max === '100',
        'Contrast is -100..100, default 0, labelled Contrast (got ' + JSON.stringify(contrast) + ')');
    await shot('dialog-defaults');
    // Live preview, then Cancel.
    await page.waitForTimeout(250);
    let previewChanged = await changedCount();
    assert(previewChanged > 100000, 'the live preview dithers the layer while the dialog is open (' + previewChanged + ' pixels)');
    let historyBefore = await historyLength();
    await click('.effect-config-footer button[type=button]');
    await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    assert((await historyLength()) === historyBefore, 'Cancel adds no history entry');
    assert((await changedCount()) === 0, 'Cancel restores the original pixels');
    assert((await app(() => BitmapEffectAction.getRememberedValues(BitmapEffectEngine.EFFECTS.floydSteinbergDitheringEffect))) === null,
        'Cancel does not remember the values');

    // ---- 3. Hand-derived samples on a uniform gray 100 layer ------------------------------------------------------
    // Black & White, Floyd-Steinberg. Row 0 only sees error from the left:
    //   (0,0)=100 -> black, e=100;  (1,0)=100+(700>>4=43)=143 -> white, e=-112;  (2,0)=100+(-784>>4=-49)=51 -> black, e=51;
    //   (3,0)=100+(357>>4=22)=122 -> black, e=122;  (4,0)=100+(854>>4=53)=153 -> white, e=-102;
    //   (5,0)=100+(-714>>4=-45)=55 -> black.  (0,1)=100+(500>>4=31)=131 -> white (the lower-left share of (1,0) is skipped
    //   because the plugin tests "j - 1 > left", so column 0 never receives it).
    await run({palette: 'blackWhite', method: 'floydSteinberg'}, 'uniform-std');
    let std = await rowZero(6);
    let std01 = await pixel(0, 1);
    log('uniform 100 standard row 0: ' + std + ' (0,1) ' + std01);
    measured.hand.push({case: 'uniform100 std row0', got: std, want: [0, 255, 0, 0, 255, 0], p01: std01});
    assert(std.join() === '0,255,0,0,255,0', 'row 0 of the standard method is 0,255,0,0,255,0 (got ' + std + ')');
    assert(std01.join() === '255,255,255', '(0,1) is white: 131 after the 5/16 share, with no lower-left share from (1,0) (got ' + std01 + ')');
    let uniformStd = await refDiff('100', 'blackWhite', 'floydSteinberg');
    assert(uniformStd.bad === 0, 'the whole layer matches the independent reference (' + uniformStd.bad + ' differ, first ' + JSON.stringify(uniformStd.first) + ')');
    await undo();
    assert((await changedCount()) === 0, 'undo restores the original pixels');

    // Custom (1/32): (0,0)=0 e=100; (1,0)=100+(100>>2=25)=125 -> black e=125;
    //   (2,0)=100+(125>>2=31)+(100>>3=12)=143 -> white e=-112; (3,0)=100+(-112>>2=-28)+(125>>3=15)=87 -> black e=87;
    //   (4,0)=100+(87>>2=21)+(-112>>3=-14)=107 -> black e=107; (5,0)=100+(107>>2=26)+(87>>3=10)=136 -> white.
    await run({palette: 'blackWhite', method: 'custom'}, 'uniform-custom');
    let cus = await rowZero(6);
    log('uniform 100 custom row 0: ' + cus);
    measured.hand.push({case: 'uniform100 custom row0', got: cus, want: [0, 0, 255, 0, 0, 255]});
    assert(cus.join() === '0,0,255,0,0,255', 'row 0 of the custom method is 0,0,255,0,0,255 (got ' + cus + ')');
    assert(cus.join() !== std.join(), 'the two methods give different output');
    let uniformCus = await refDiff('100', 'blackWhite', 'custom');
    assert(uniformCus.bad === 0, 'custom: the whole layer matches the independent reference (' + uniformCus.bad + ' differ, first ' + JSON.stringify(uniformCus.first) + ')');
    await undo();

    // Brightness +20 on 100: shift = (100-127+20)*1/1 + 127 - 100 = 20, so the source becomes 120.
    //   (0,0)=120 -> black e=120; (1,0)=120+(840>>4=52)=172 -> white e=-83; (2,0)=120+(-581>>4=-37)=83 -> black e=83;
    //   (3,0)=120+(581>>4=36)=156 -> white.
    await run({palette: 'blackWhite', method: 'floydSteinberg', brightness: 20}, 'brightness-20');
    let bright = await rowZero(4);
    log('brightness 20 row 0: ' + bright);
    measured.hand.push({case: 'uniform100 brightness 20 row0', got: bright, want: [0, 255, 0, 255]});
    assert(bright.join() === '0,255,0,255', 'brightness +20 gives row 0 = 0,255,0,255 (got ' + bright + ')');
    let brightRef = await refDiff('120', 'blackWhite', 'floydSteinberg');
    assert(brightRef.bad === 0, 'brightness +20 equals dithering the uniform 120 layer (' + brightRef.bad + ' differ)');
    await undo();

    // Contrast 100 makes divide = 0: every pixel becomes 0 if intensity + brightness < 128, else 255.
    await run({palette: 'blackWhite', method: 'floydSteinberg', brightness: 28, contrast: 100}, 'contrast-100-white');
    let allWhite = await app(() => { let d = window.__layer(); for (let o = 0; o < d.length; o += 4) { if (d[o] !== 255) { return false; } } return true; });
    assert(allWhite, 'contrast 100 with brightness 28 (100 + 28 = 128) turns every pixel white');
    await undo();
    await run({palette: 'blackWhite', method: 'floydSteinberg', brightness: 27, contrast: 100}, 'contrast-100-black');
    let allBlack = await app(() => { let d = window.__layer(); for (let o = 0; o < d.length; o += 4) { if (d[o] !== 0) { return false; } } return true; });
    assert(allBlack, 'contrast 100 with brightness 27 (100 + 27 = 127) turns every pixel black');
    await undo();

    // ---- 4. Two-row color fixture, Original Windows palette ----------------------------------------------------------
    // Pixels: (0,0)=(250,10,10) (1,0)=(0,120,0) (0,1)=(10,250,10) (1,1)=(30,30,200), the rest black.
    // Standard: (0,0)->red e=(-5,10,10). (1,0)=(0,120,0)+(-35>>4=-3, 70>>4=4, 4)=(0,124,4) -> green (0,128,0), e=(0,-4,4)
    //   (the red channel clamps at 0 on that add). (0,1)=(10,250,10)+(-25>>4=-2, 50>>4=3, 3)=(8,253,13) -> lime, e=(8,-2,13)
    //   (nothing from (1,0): lower-left skipped in column 0). (1,1)=(30,30,200) + diag (-1,0,0) + below of (1,0) (0,-2,1)
    //   + right of (0,1) (56>>4=3, -14>>4=-1, 91>>4=5) = (32,27,206) -> blue.
    // Custom gives the same four colors: (1,0)=(0,122,2) -> green; (0,1)=(8,252,12) -> lime; (1,1)=(31,28,204) -> blue.
    await fixture('twoRow');
    for (let method of ['floydSteinberg', 'custom']) {
        await run({palette: 'windows16', method}, 'two-row-' + method);
        let got = [await pixel(0, 0), await pixel(1, 0), await pixel(0, 1), await pixel(1, 1)];
        log('two-row ' + method + ': ' + JSON.stringify(got));
        measured.hand.push({case: 'two-row windows16 ' + method, got});
        assert(JSON.stringify(got) === JSON.stringify([[255, 0, 0], [0, 128, 0], [0, 255, 0], [0, 0, 255]]),
            'two-row fixture, ' + method + ': red, green, lime, blue (got ' + JSON.stringify(got) + ')');
        let rest = await refDiff('orig', 'windows16', method);
        assert(rest.bad === 0, 'two-row fixture, ' + method + ': the whole layer matches the reference (' + rest.bad + ' differ, first ' + JSON.stringify(rest.first) + ')');
        await undo();
    }

    // ---- 5. Palette tables: an image of exactly the palette colors comes out unchanged (direct engine call) -----------------
    let counts = await app(() => {
        let result = {};
        for (let name of Object.keys(window.__pal)) {
            let pal = window.__pal[name];
            let image = new ImageData(800, 600);
            for (let p = 0; p < 800 * 600; ++p) {
                let color = pal[(p * 7) % pal.length];
                image.data[p * 4] = color[0]; image.data[p * 4 + 1] = color[1]; image.data[p * 4 + 2] = color[2]; image.data[p * 4 + 3] = 255;
            }
            let bad = {};
            for (let method of ['floydSteinberg', 'custom']) {
                let out = BitmapEffectEngine.apply(image, 800, 600, BitmapEffectEngine.EFFECTS.floydSteinbergDitheringEffect,
                    {palette: name, method, brightness: 0, contrast: 0}, null);
                let count = 0;
                for (let o = 0; o < out.data.length; ++o) {
                    if (out.data[o] !== image.data[o]) {
                        count += 1;
                    }
                }
                bad[method] = count;
            }
            result[name] = {size: pal.length, bad};
        }
        return result;
    });
    measured.palettes = counts;
    log('palette exactness: ' + JSON.stringify(counts));
    for (let [name, info] of Object.entries(counts)) {
        assert(info.bad.floydSteinberg === 0 && info.bad.custom === 0, 'palette ' + name + ' (' + info.size + ' colors) maps its own colors unchanged (direct call)');
    }
    assert(counts.cmyk.size === 5 && counts.pebble64.size === 64, 'the CMYK list has five colors and the Pebble list 64, as in the plugin');

    // ---- 6. Palette matrix through the dialog (standard method) and engine-vs-reference (direct) ---------------------
    await fixture('ramp');
    let bandMeans = {};
    for (let palette of ['blackWhite', 'gray4', 'gray8']) {
        await run({palette, method: 'floydSteinberg'}, 'ramp-' + palette);
        let verdict = await refDiff('orig', palette, 'floydSteinberg');
        log('ramp ' + palette + ' vs reference: ' + verdict.bad + ' differ');
        assert(verdict.bad === 0, 'ramp, ' + palette + ', standard: matches the independent reference (' + verdict.bad + ' differ, first ' + JSON.stringify(verdict.first) + ')');
        // Error propagation sanity: the mean of each 100 px column band stays near the ramp mean.
        let means = await app(() => {
            let d = window.__layer(), o = window.__orig, result = [];
            for (let band = 0; band < 8; ++band) {
                let sumOut = 0, sumIn = 0, n = 0;
                for (let y = 0; y < 600; ++y) {
                    for (let x = band * 100; x < band * 100 + 100; ++x) {
                        sumOut += d[(y * 800 + x) * 4]; sumIn += o[(y * 800 + x) * 4]; n += 1;
                    }
                }
                result.push([Math.round(sumIn / n * 10) / 10, Math.round(sumOut / n * 10) / 10]);
            }
            return result;
        });
        bandMeans[palette] = means;
        let worst = Math.max(...means.map(([i, o]) => Math.abs(i - o)));
        assert(worst < 4, 'ramp, ' + palette + ': band means stay within 4 of the ramp (worst ' + worst + ')');
        let levels = await app(() => {
            let d = window.__layer(), seen = new Set();
            for (let o = 0; o < d.length; o += 4) { seen.add(d[o] + ',' + d[o + 1] + ',' + d[o + 2]); }
            return Array.from(seen).sort();
        });
        assert(levels.length <= counts[palette].size, 'ramp, ' + palette + ': only palette colors appear (' + levels.length + ' distinct)');
        await undo();
    }
    measured.bandMeans = bandMeans;

    await fixture('texture');
    for (let palette of ['cmyk', 'windows16', 'custom16', 'pebble64']) {
        await run({palette, method: 'floydSteinberg'}, 'texture-' + palette);
        let verdict = await refDiff('orig', palette, 'floydSteinberg');
        log('texture ' + palette + ' vs reference: ' + verdict.bad + ' differ');
        measured.runs.push({fixture: 'texture', palette, method: 'floydSteinberg', differ: verdict.bad});
        assert(verdict.bad === 0, 'texture, ' + palette + ', standard: matches the independent reference (' + verdict.bad + ' differ, first ' + JSON.stringify(verdict.first) + ')');
        await undo();
    }
    await run({palette: 'windows16', method: 'custom'}, 'texture-windows16-custom');
    let customTexture = await refDiff('orig', 'windows16', 'custom');
    measured.runs.push({fixture: 'texture', palette: 'windows16', method: 'custom', differ: customTexture.bad});
    assert(customTexture.bad === 0, 'texture, windows16, custom: matches the independent reference (' + customTexture.bad + ' differ)');
    await undo();
    // Remaining palette x method combinations by direct engine call against the reference.
    let direct = await app(() => {
        let result = {};
        let source = window.__orig;
        for (let [palette, method] of [['cmyk', 'custom'], ['custom16', 'custom'], ['pebble64', 'custom']]) {
            let out = BitmapEffectEngine.apply(new ImageData(new Uint8ClampedArray(source), 800, 600), 800, 600,
                BitmapEffectEngine.EFFECTS.floydSteinbergDitheringEffect, {palette, method, brightness: 0, contrast: 0}, null);
            let want = window.__ref(source, 800, 600, palette, method);
            let bad = 0;
            for (let o = 0; o < want.length; ++o) {
                if (out.data[o] !== want[o]) {
                    bad += 1;
                }
            }
            result[palette + '/' + method] = bad;
        }
        return result;
    });
    log('direct engine vs reference: ' + JSON.stringify(direct));
    measured.direct = direct;
    for (let [key, bad] of Object.entries(direct)) {
        assert(bad === 0, 'direct call ' + key + ' matches the independent reference (' + bad + ' differ)');
    }

    // ---- 7. Selection boundary and a single undoable commit -----------------------------------------------------------
    // The plugin dithers the whole layer and copies only the selected rectangle, so error flows in from outside the
    // selection. Inside pixels must equal the whole-layer result, which differs from dithering only the cropped rectangle.
    let rect = {x: 53, y: 41, width: 202, height: 117};
    await setSelection(rect);
    await run({palette: 'windows16', method: 'floydSteinberg'}, 'selection');
    let selectionVerdict = await app(rect => {
        let w = 800, h = 600;
        let got = window.__layer();
        let want = window.__ref(window.__orig, w, h, 'windows16', 'floydSteinberg');
        let outsideChanged = 0, insideBad = 0, insideChanged = 0;
        for (let y = 0; y < h; ++y) {
            for (let x = 0; x < w; ++x) {
                let o = (y * w + x) * 4;
                let inside = x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height;
                for (let c = 0; c < 3; ++c) {
                    if (inside) {
                        if (got[o + c] !== want[o + c]) {
                            insideBad += 1;
                            break;
                        }
                    } else if (got[o + c] !== window.__orig[o + c]) {
                        outsideChanged += 1;
                        break;
                    }
                }
                if (inside && (got[o] !== window.__orig[o] || got[o + 1] !== window.__orig[o + 1] || got[o + 2] !== window.__orig[o + 2])) {
                    insideChanged += 1;
                }
            }
        }
        // Dither only the cropped rectangle on its own.
        let cropped = new Uint8ClampedArray(rect.width * rect.height * 4);
        for (let y = 0; y < rect.height; ++y) {
            for (let x = 0; x < rect.width; ++x) {
                let from = ((y + rect.y) * w + x + rect.x) * 4;
                cropped.set(window.__orig.subarray(from, from + 4), (y * rect.width + x) * 4);
            }
        }
        let cropWant = window.__ref(cropped, rect.width, rect.height, 'windows16', 'floydSteinberg');
        let cropDiffers = 0;
        for (let y = 0; y < rect.height; ++y) {
            for (let x = 0; x < rect.width; ++x) {
                let a = ((y + rect.y) * w + x + rect.x) * 4, b = (y * rect.width + x) * 4;
                if (want[a] !== cropWant[b] || want[a + 1] !== cropWant[b + 1] || want[a + 2] !== cropWant[b + 2]) {
                    cropDiffers += 1;
                }
            }
        }
        return {outsideChanged, insideBad, insideChanged, cropDiffers};
    }, rect);
    log('selection: ' + JSON.stringify(selectionVerdict));
    measured.selection = selectionVerdict;
    assert(selectionVerdict.outsideChanged === 0, 'nothing outside the selection changed (' + selectionVerdict.outsideChanged + ')');
    assert(selectionVerdict.insideBad === 0, 'inside the selection the pixels equal the whole-layer dither (' + selectionVerdict.insideBad + ' differ)');
    assert(selectionVerdict.insideChanged > 202 * 117 * 0.8, 'most selected pixels changed (' + selectionVerdict.insideChanged + ')');
    assert(selectionVerdict.cropDiffers > 100, 'dithering only the cropped rectangle would differ, so the error really flows in from outside (' + selectionVerdict.cropDiffers + ')');
    for (let [x, y, label] of [[52, 41, 'left of'], [53, 40, 'above'], [255, 157, 'right of'], [254, 158, 'below']]) {
        let orig = await app(({x, y}) => Array.from(window.__orig.slice((y * 800 + x) * 4, (y * 800 + x) * 4 + 3)), {x, y});
        assert((await pixel(x, y)).join() === orig.join(), 'the pixel ' + label + ' the selection is unchanged at (' + x + ',' + y + ')');
    }
    await shot('selection-result');
    let before = await historyLength();
    await undo();
    assert((await historyLength()) === before - 1, 'one Undo removes the commit from the undo stack');
    assert((await changedCount()) === 0, 'one Undo restores the original pixels, so the commit was a single history entry');
    await setSelection(null);

    let outDir = path.join(process.cwd(), 'build', 'bb-floyd-steinberg-001');
    fs.mkdirSync(outDir, {recursive: true});
    fs.writeFileSync(path.join(outDir, 'measured.json'), JSON.stringify(measured, null, 2));
    log('measured values written to build/bb-floyd-steinberg-001/measured.json');
};
