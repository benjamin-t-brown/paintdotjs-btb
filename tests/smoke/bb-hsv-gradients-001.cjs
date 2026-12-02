// bb-hsv-gradients-001: Effects > Render > HSV Gradients (after BoltBait's HSV Gradients / Gradient Effect plugin).
// Level: real mouse clicks on Effects, the Render submenu, the entry and OK / Cancel; number inputs are filled with
// page.fill and lists chosen with page.selectOption (DOM events); the two color inputs have no real-input route, so
// they are set by assigning the value and dispatching an input event. Pixels, history and selections go through the
// app API (page.evaluate). A second block calls BitmapEffectEngine.apply directly (direct method call, not UI) and
// compares every style and interpolation type with a reference written in this probe from the plugin source.
//
// Hand-derived midpoints (From red #ff0000 -> To blue #0000ff, vertical, selection y 100..299 so t = (y - 100) / 200):
//   RGB       t=.5 (127,0,127)   t=.25 (191,0,63)   t=.75 (63,0,191)   (channels truncated: 127.5, 191.25, 63.75)
//   HSV short t=.5 hue 300 -> (255,0,255)   t=.25 hue 330 -> (255,0,127)   t=.75 hue 270 -> (127,0,255)
//   HSV long  t=.5 hue 120 -> (0,255,0)     t=.25 hue 60  -> (255,255,0)   t=.75 hue 180 -> (0,255,255)
// (red is hue 0, blue is hue 240; short goes 0 -> -120 = 240, long goes 0 -> +240.)
module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    assert(size.width === 800 && size.height === 600, 'the probe assumes an 800x600 document');

    // Test image: opaque, textured, no gray pixels needed. Remembered as window.__orig.
    await app(() => {
        let layer = window.app.getActiveDocumentWorkspace().getActiveLayer();
        let surface = layer.getSurface();
        let image = new ImageData(800, 600);
        for (let y = 0; y < 600; ++y) {
            for (let x = 0; x < 800; ++x) {
                let o = (y * 800 + x) * 4;
                image.data[o] = (x * 31 + y * 17) % 256;
                image.data[o + 1] = ((x * 7) ^ (y * 5)) % 256;
                image.data[o + 2] = (x * 3 + y * 29) % 256;
                image.data[o + 3] = 255;
            }
        }
        surface.context.putImageData(image, 0, 0);
        layer.invalidate();
        window.__orig = new Uint8ClampedArray(surface.context.getImageData(0, 0, 800, 600).data);
    });

    let historyLength = () => app(() => window.app.getActiveDocumentWorkspace().getHistory().getUndoStack().length);
    let undo = () => app(() => window.app.getActiveDocumentWorkspace().getHistory().stepBackward());
    let setSelection = rect => app(rect => {
        let selection = window.app.getActiveDocumentWorkspace().getSelection();
        selection.reset();
        if (rect !== null) {
            selection.setContinuation(new Rectangle(rect.x, rect.y, rect.width, rect.height), CombineMode.REPLACE);
            selection.commitContinuation();
        }
    }, rect);
    let pixel = (x, y) => app(({x, y}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return Array.from(surface.context.getImageData(x, y, 1, 1).data);
    }, {x, y});
    let original = (x, y) => app(({x, y}) => Array.from(window.__orig.slice((y * 800 + x) * 4, (y * 800 + x) * 4 + 4)), {x, y});
    let changedCount = () => app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(0, 0, 800, 600).data;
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
        let data = surface.context.getImageData(0, 0, 800, 600).data;
        let count = 0;
        for (let y = 0; y < 600; ++y) {
            for (let x = 0; x < 800; ++x) {
                if (x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height) {
                    continue;
                }
                let offset = (y * 800 + x) * 4;
                for (let channel = 0; channel < 4; ++channel) {
                    if (data[offset + channel] !== window.__orig[offset + channel]) {
                        count += 1;
                        break;
                    }
                }
            }
        }
        return count;
    }, rect);

    let center = async selector => page.evaluate(selector => {
        let rect = document.querySelector(selector).getBoundingClientRect();
        return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
    }, selector);
    let click = async selector => {
        let box = await center(selector);
        await page.mouse.click(box.x, box.y);
    };
    let openRenderMenu = async () => {
        await click('[id="menu.effects"]');
        await page.waitForFunction(() => document.getElementById('menu.effects.flipHorizontalEffect') !== null,
            null, {timeout: 5000});
        let submenuId = await app(() => {
            let entry = Array.from(document.querySelectorAll('.drop-entry.submenu-entry')).find(element =>
                (element.querySelector('.text') || element).textContent.trim() === 'Render');
            return entry === undefined ? null : entry.id;
        });
        assert(submenuId !== null, 'the Effects menu has a Render submenu');
        await click('[id="' + submenuId + '"]');
        await page.waitForFunction(() => document.getElementById('menu.effects.hsvGradientsEffect') !== null,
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
            numbers: Array.from(content.querySelectorAll('input[type=number]')).map(input => {
                let label = input.closest('.effect-config-row').querySelector('label');
                return {
                    value: input.value, min: input.min, max: input.max,
                    label: label === null ? '' : label.textContent.trim()
                };
            }),
            colors: Array.from(content.querySelectorAll('input[type=color]')).map(input => ({
                value: input.value, label: input.closest('label').textContent.trim()
            })),
            checkboxes: Array.from(content.querySelectorAll('input[type=checkbox]')).map(input => ({
                checked: input.checked, label: input.parentElement.textContent.trim()
            })),
            selects: Array.from(content.querySelectorAll('select')).map(select => ({
                value: select.value, disabled: select.disabled,
                options: Array.from(select.options).map(option => option.textContent.trim())
            })),
            rowOrder: Array.from(content.children).map(row => row.querySelector('input[type=color]') !== null ? 'color'
                : row.querySelector('select') !== null ? 'select'
                    : row.querySelector('input[type=checkbox]') !== null ? 'checkbox' : 'range')
        };
    });
    let openDialog = async () => {
        await openRenderMenu();
        await click('[id="menu.effects.hsvGradientsEffect"]');
        await page.waitForSelector('.effect-config-dialog', {timeout: 5000});
        await page.waitForTimeout(50);
        return readDialog();
    };
    let confirmDialog = async () => {
        let before = await historyLength();
        await click('.effect-config-dialog button[type=submit]');
        await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
        await page.waitForFunction(count => window.app.getActiveDocumentWorkspace().getHistory()
            .getUndoStack().length > count, before, {timeout: 10000});
        return (await historyLength()) - before;
    };
    let setColor = (index, value) => app(({index, value}) => {
        let input = document.querySelectorAll('.effect-config-content input[type=color]')[index];
        input.value = value;
        input.dispatchEvent(new Event('input', {bubbles: true}));
    }, {index, value});
    // Fills the dialog (number 0 = From Alpha, 1 = To Alpha; select 0 = style, 1 = type) and applies it.
    let runEffect = async (cfg, name) => {
        await openDialog();
        await setColor(0, cfg.from);
        await setColor(1, cfg.to);
        await page.fill('.effect-config-content input[type=number] >> nth=0', String(cfg.fromAlpha));
        await page.fill('.effect-config-content input[type=number] >> nth=1', String(cfg.toAlpha));
        let alphaOnly = await page.evaluate(() => document.querySelector('.effect-config-content input[type=checkbox]').checked);
        if (alphaOnly !== Boolean(cfg.alphaOnly)) {
            await click('.effect-config-content input[type=checkbox]');
        }
        await page.selectOption('.effect-config-content select >> nth=0', cfg.style);
        if (!cfg.alphaOnly) {
            await page.selectOption('.effect-config-content select >> nth=1', cfg.type);
        }
        await page.waitForTimeout(250);
        await shot('dialog-' + name);
        let added = await confirmDialog();
        assert(added === 1, name + ' adds exactly one history entry (got ' + added + ')');
        await shot(name);
    };
    let near = (got, want, tolerance) => got.length === want.length
        && got.every((value, index) => Math.abs(value - want[index]) <= tolerance);

    // 1. Menu: HSV Gradients sits in Effects > Render with the prepared icon.
    await openRenderMenu();
    let entries = await app(() => {
        let entry = document.getElementById('menu.effects.hsvGradientsEffect');
        return Array.from(entry.parentElement.children).map(child => (child.querySelector('.text') || child).textContent.trim());
    });
    log('Render submenu: ' + entries.join(' | '));
    assert(entries.includes('HSV Gradients'), 'Effects > Render lists HSV Gradients');
    for (let name of ['Clouds', 'Grid / Checkerboard', 'Polygon / Stars', 'Dimensions', 'Flames']) {
        assert(entries.includes(name), 'the other Render entry ' + name + ' is still listed');
    }
    let icon = await app(() => {
        let image = document.getElementById('menu.effects.hsvGradientsEffect').querySelector('img.icon');
        return {src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0};
    });
    assert(icon.src.endsWith('bb_hsv_gradients_effect.png') && icon.loaded, 'the menu icon loads (' + icon.src + ')');
    await shot('render-submenu');
    await closeMenus();

    // 2. Dialog layout and defaults, the Alpha Only gate, then Cancel.
    let palette = await app(() => ({
        primary: BitmapEffectEngine.paletteColor(true), secondary: BitmapEffectEngine.paletteColor(false)
    }));
    let dialog = await openDialog();
    log('dialog: ' + JSON.stringify(dialog) + ' palette ' + JSON.stringify(palette));
    assert(dialog.title === 'HSV Gradients', 'the dialog title is the effect name');
    assert(dialog.rowOrder.join() === 'color,range,color,range,checkbox,select,select',
        'order: From color, From alpha, To color, To alpha, Alpha Only, style, type (got ' + dialog.rowOrder.join() + ')');
    assert(dialog.colors[0].label === 'From Color / Alpha' && dialog.colors[1].label === 'To Color / Alpha',
        'the colors are labelled From Color / Alpha and To Color / Alpha');
    assert(dialog.colors[0].value === palette.primary && dialog.colors[1].value === palette.secondary,
        'the colors default to the palette primary and secondary colors (' + palette.primary + ', ' + palette.secondary + ')');
    assert(dialog.numbers.every(n => n.value === '255' && n.min === '0' && n.max === '255'),
        'both alpha sliders are 0..255 and default to 255 (opaque)');
    assert(dialog.checkboxes.length === 1 && dialog.checkboxes[0].label === 'Alpha Only' && !dialog.checkboxes[0].checked,
        'Alpha Only is present and unchecked');
    assert(dialog.selects[0].options.join('|') === 'Vertical Style|Horizontal Style|Diagonal Style|Diagnal (other) Style'
        + '|Radial Corner Style|Radial Side Style|Square Style|Conical Style' && dialog.selects[0].value === 'vertical',
        'the style list has the plugin\'s eight names in order, Vertical Style by default');
    assert(dialog.selects[1].options.join('|') === 'RGB type|HSV (short) type|HSV (long) type'
        && dialog.selects[1].value === 'rgb', 'the type list is RGB / HSV (short) / HSV (long), RGB by default');
    assert(!dialog.selects[1].disabled, 'the type list is enabled while Alpha Only is off');
    await click('.effect-config-content input[type=checkbox]');
    assert((await readDialog()).selects[1].disabled, 'the type list is read-only while Alpha Only is on');
    await click('.effect-config-content input[type=checkbox]');
    assert(!(await readDialog()).selects[1].disabled, 'the type list is enabled again after unticking Alpha Only');
    await shot('dialog-defaults');
    // Cancel: preview shows the effect, Cancel restores everything and adds nothing.
    await setColor(0, '#ff0000');
    await setColor(1, '#0000ff');
    await page.waitForTimeout(300);
    assert((await changedCount()) > 100000, 'the live preview shows the gradient while the dialog is open');
    let before = await historyLength();
    await click('.effect-config-footer button[type=button]');
    await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    assert((await changedCount()) === 0, 'Cancel restores the original pixels');

    // 3. Offset selection, fixed hue pair, the three types (vertical). Selection x 100..299, y 100..299.
    let rect = {x: 100, y: 100, width: 200, height: 200};
    await setSelection(rect);
    let base = {from: '#ff0000', to: '#0000ff', fromAlpha: 255, toAlpha: 255, style: 'vertical'};
    let expected = {
        rgb: {100: [255, 0, 0, 255], 150: [191, 0, 63, 255], 200: [127, 0, 127, 255], 250: [63, 0, 191, 255],
            299: [1, 0, 253, 255]},
        hsvShort: {100: [255, 0, 0, 255], 150: [255, 0, 127, 255], 200: [255, 0, 255, 255], 250: [127, 0, 255, 255]},
        hsvLong: {100: [255, 0, 0, 255], 150: [255, 255, 0, 255], 200: [0, 255, 0, 255], 250: [0, 255, 255, 255]}
    };
    for (let type of ['rgb', 'hsvShort', 'hsvLong']) {
        await runEffect({...base, type}, 'vertical-' + type);
        for (let [y, want] of Object.entries(expected[type])) {
            let got = await pixel(150, Number(y));
            log(type + ' (150,' + y + ') got ' + got + ' want ' + want);
            assert(near(got, want, 1), type + ' at y=' + y + ' (t=' + (Number(y) - 100) / 200 + ') is ' + want + ' (got ' + got + ')');
        }
        let outside = await changedOutside(rect);
        assert(outside === 0, type + ': nothing outside the selection changed (' + outside + ')');
        assert((await changedCount()) === 200 * 200, type + ': exactly the 200x200 selection changed');
        for (let [x, y] of [[99, 150], [300, 150], [150, 99], [150, 300], [99, 99], [300, 300]]) {
            assert((await pixel(x, y)).join() === (await original(x, y)).join(),
                type + ': (' + x + ',' + y + ') just outside the selection is unchanged');
        }
        // Every column of a vertical gradient is the same
        assert((await pixel(100, 200)).join() === (await pixel(299, 200)).join(), type + ': left and right edge of a row match');
        await undo();
        assert((await changedCount()) === 0, type + ': undo restores the original pixels with a single step');
    }

    // 4. Second spatial style (radial side) with transparent edges: red alpha 255 -> blue alpha 0, RGB.
    // Center (200,200), radius min(100, 100) = 100; distance < 100 is the ramp, the rest is the To color alpha 0.
    await runEffect({...base, fromAlpha: 255, toAlpha: 0, style: 'radialSide', type: 'rgb'}, 'radial-side-transparent');
    let center200 = await pixel(200, 200);
    assert(near(center200, [255, 0, 0, 255], 0), 'radial center is the From color, opaque (got ' + center200 + ')');
    let half = await pixel(250, 200);
    assert(near(half.slice(0, 3), [127, 0, 127], 2) && Math.abs(half[3] - 127) <= 1,
        'radial t=.5 at (250,200): color about (127,0,127), alpha 127 (got ' + half + ')');
    let inside = await pixel(200, 101);
    assert(inside[3] >= 2 && inside[3] <= 3, 'distance 99 is still inside the radius: alpha about 2 (got ' + inside + ')');
    for (let [x, y] of [[200, 100], [100, 100], [299, 299], [100, 299]]) {
        let got = await pixel(x, y);
        assert(got[3] === 0, 'radial (' + x + ',' + y + ') at or beyond the radius is fully transparent (got ' + got + ')');
    }
    assert((await changedOutside(rect)) === 0, 'radial: nothing outside the selection changed');
    await shot('radial-side-result');
    await undo();
    assert((await changedCount()) === 0, 'undo restores the original pixels after the radial run');

    // 5. Alpha Only changes only alpha (vertical, 255 -> 0): at t=.5 alpha 127. Colors come from the source (premultiplied
    // canvas storage allows a small rounding difference at partial alpha, so the exact color check is the direct one below).
    await runEffect({...base, toAlpha: 0, alphaOnly: true, type: 'rgb'}, 'alpha-only');
    let alphaMid = await pixel(150, 200);
    let alphaSource = await original(150, 200);
    log('alpha only (150,200) got ' + alphaMid + ' source ' + alphaSource);
    assert(Math.abs(alphaMid[3] - 127) <= 1, 'Alpha Only: alpha at t=.5 is 127 (got ' + alphaMid[3] + ')');
    assert(near(alphaMid.slice(0, 3), alphaSource.slice(0, 3), 3), 'Alpha Only keeps the source colors within canvas rounding');
    assert((await pixel(150, 100)).join() === alphaSource.join() || (await pixel(150, 100))[3] === 255,
        'Alpha Only: the first row keeps alpha 255');
    await undo();
    assert((await changedCount()) === 0, 'undo restores the original pixels after Alpha Only');
    await setSelection(null);

    // 6. No selection: the gradient is framed by the whole image.
    await runEffect({...base, type: 'hsvLong'}, 'whole-image');
    let top = await pixel(400, 0);
    let middle = await pixel(400, 300);
    log('whole image top ' + top + ' middle ' + middle);
    assert(near(top, [255, 0, 0, 255], 0), 'no selection: row 0 is the From color');
    assert(near(middle, [0, 255, 0, 255], 1), 'no selection: row 300 of 600 is the long-way midpoint (0,255,0)');
    await undo();
    assert((await changedCount()) === 0, 'undo restores the original pixels after the whole-image run');

    // 7. Direct engine calls (direct method call, not UI): every style x type against a reference from the plugin source.
    let direct = await app(() => {
        let width = 90, height = 70;
        let source = new ImageData(width, height);
        for (let i = 0; i < width * height; ++i) {
            source.data[i * 4] = i % 251; source.data[i * 4 + 1] = (i * 7) % 253; source.data[i * 4 + 2] = (i * 13) % 255;
            source.data[i * 4 + 3] = 255;
        }
        let rectangle = {x: 11, y: 7, width: 64, height: 50};
        let mask = new Uint8Array(width * height);
        for (let y = rectangle.y; y < rectangle.y + rectangle.height; ++y) {
            for (let x = rectangle.x; x < rectangle.x + rectangle.width; ++x) {
                mask[y * width + x] = 255;
            }
        }
        let rgbToHsv = (r, g, b) => {
            let max = Math.max(r, g, b) / 255, min = Math.min(r, g, b) / 255, d = max - min, h = 0;
            let rn = r / 255, gn = g / 255, bn = b / 255;
            if (d !== 0) {
                h = max === rn ? ((gn - bn) / d + 6) % 6 : max === gn ? (bn - rn) / d + 2 : (rn - gn) / d + 4;
            }
            return [h * 60, max === 0 ? 0 : d / max, max];
        };
        let hsvToRgb = (h, s, v) => {
            h = ((h % 360) + 360) % 360;
            let c = v * s, hp = h / 60, x = c * (1 - Math.abs(hp % 2 - 1)), m = v - c;
            let [r, g, b] = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][Math.floor(hp) % 6];
            return [r + m, g + m, b + m].map(value => Math.trunc(value * 255 + 1e-9));
        };
        // Colors with even channel and alpha differences, none gray
        let from = [210, 70, 30, 240], to = [30, 140, 230, 40];
        let hex = color => '#' + color.slice(0, 3).map(v => v.toString(16).padStart(2, '0')).join('');
        let reference = (style, type, x, y) => {
            let left = rectangle.x, top = rectangle.y, w = rectangle.width, h = rectangle.height;
            let cx = Math.trunc(w / 2) + left, cy = Math.trunc(h / 2) + top;
            let tx = (x - left) / w, ty = (y - top) / h;
            let t;
            if (style === 'vertical') { t = ty; }
            else if (style === 'horizontal') { t = tx; }
            else if (style === 'diagonal') { t = (tx + ty) / 2; }
            else if (style === 'diagonalOther') { t = .5 + (ty - tx) / 2; }
            else if (style === 'radialCorner' || style === 'radialSide') {
                let radius = style === 'radialCorner' ? Math.hypot(cx - left, cy - top) : Math.min(cx - left, cy - top);
                let distance = Math.hypot(cx - x, cy - y);
                t = distance < radius ? distance / radius : null;
            } else if (style === 'square') {
                t = Math.min(Math.min(x - left, left + w - x) / (cx - left), Math.min(y - top, top + h - y) / (cy - top));
            } else { t = Math.abs(Math.atan2(y - cy, x - cx)) / Math.PI; }
            if (t === null) {
                return [...to];
            }
            let alpha = from[3] + t * (to[3] - from[3]);
            let gray = false;
            let rgb;
            if (type === 'rgb' || gray) {
                rgb = [0, 1, 2].map(i => from[i] + t * (to[i] - from[i]));
            } else {
                let [h1, s1, v1] = rgbToHsv(...from), [h2, s2, v2] = rgbToHsv(...to);
                let delta = h2 - h1;
                if (delta > 180) { delta -= 360; } else if (delta < -180) { delta += 360; }
                if (type === 'hsvLong') { delta = delta > 0 ? delta - 360 : delta + 360; }
                rgb = hsvToRgb(h1 + t * delta, s1 + t * (s2 - s1), v1 + t * (v2 - v1));
            }
            return [...rgb.map(Math.trunc), Math.trunc(alpha)];
        };
        let report = [];
        for (let style of ['vertical', 'horizontal', 'diagonal', 'diagonalOther', 'radialCorner', 'radialSide', 'square', 'conical']) {
            for (let type of ['rgb', 'hsvShort', 'hsvLong']) {
                let result = BitmapEffectEngine.apply(source, width, height, BitmapEffectEngine.EFFECTS.hsvGradientsEffect, {
                    fromColor: hex(from), fromAlpha: from[3], toColor: hex(to), toAlpha: to[3],
                    alphaOnly: false, style, type
                }, mask);
                let worst = 0, bad = 0, outsideBad = 0, compared = 0, first = null;
                for (let y = 0; y < height; ++y) {
                    for (let x = 0; x < width; ++x) {
                        let o = (y * width + x) * 4;
                        let got = [result.data[o], result.data[o + 1], result.data[o + 2], result.data[o + 3]];
                        let inside = mask[y * width + x] === 255;
                        if (!inside) {
                            if (got.some((value, i) => value !== source.data[o + i])) { outsideBad += 1; }
                            continue;
                        }
                        let want = reference(style, type, x, y);
                        compared += 1;
                        let diff = Math.max(...got.map((value, i) => Math.abs(value - want[i])));
                        worst = Math.max(worst, diff);
                        if (diff > 1) {
                            bad += 1;
                            if (first === null) { first = {x, y, got, want}; }
                        }
                    }
                }
                report.push({style, type, compared, worst, bad, outsideBad, first});
            }
        }
        // Gray end colors fall back to RGB even for the HSV types
        let grayCfg = {fromColor: '#808080', fromAlpha: 255, toColor: '#ff0000', toAlpha: 255, alphaOnly: false, style: 'horizontal'};
        let rgbRun = BitmapEffectEngine.apply(source, width, height, BitmapEffectEngine.EFFECTS.hsvGradientsEffect,
            {...grayCfg, type: 'rgb'}, null);
        let hsvRun = BitmapEffectEngine.apply(source, width, height, BitmapEffectEngine.EFFECTS.hsvGradientsEffect,
            {...grayCfg, type: 'hsvLong'}, null);
        let grayFallback = rgbRun.data.every((value, i) => value === hsvRun.data[i]);
        // Alpha Only keeps the colors exactly (straight ImageData, no premultiplication)
        let alphaRun = BitmapEffectEngine.apply(source, width, height, BitmapEffectEngine.EFFECTS.hsvGradientsEffect, {
            fromColor: '#ff0000', fromAlpha: 255, toColor: '#0000ff', toAlpha: 0, alphaOnly: true, style: 'vertical', type: 'rgb'
        }, null);
        let alphaOnlyColors = true;
        for (let i = 0; i < width * height; ++i) {
            for (let c = 0; c < 3; ++c) {
                if (alphaRun.data[i * 4 + c] !== source.data[i * 4 + c]) { alphaOnlyColors = false; }
            }
        }
        // Gradient alpha replaces the source alpha: a transparent source pixel becomes opaque at t=0
        let clear = new ImageData(width, height);
        let clearRun = BitmapEffectEngine.apply(clear, width, height, BitmapEffectEngine.EFFECTS.hsvGradientsEffect, {
            fromColor: '#ff0000', fromAlpha: 200, toColor: '#0000ff', toAlpha: 200, alphaOnly: false, style: 'vertical', type: 'rgb'
        }, null);
        return {report, grayFallback, alphaOnlyColors, alphaOnlyMid: alphaRun.data[(35 * width + 5) * 4 + 3],
            clearTop: Array.from(clearRun.data.slice(0, 4))};
    });
    for (let entry of direct.report) {
        log('direct ' + entry.style + ' / ' + entry.type + ': ' + JSON.stringify({compared: entry.compared, worst: entry.worst,
            bad: entry.bad, outsideBad: entry.outsideBad}));
        assert(entry.compared === 64 * 50 && entry.bad === 0 && entry.outsideBad === 0,
            'direct ' + entry.style + ' / ' + entry.type + ' matches the reference within 1 inside the selection and is untouched outside ('
            + JSON.stringify(entry.first) + ')');
    }
    assert(direct.grayFallback, 'a gray end color makes the HSV types render exactly like RGB');
    assert(direct.alphaOnlyColors, 'Alpha Only leaves every color channel exactly as the source (direct call)');
    assert(direct.alphaOnlyMid === 127, 'Alpha Only mid alpha is 127 (got ' + direct.alphaOnlyMid + ')');
    assert(direct.clearTop.join() === '255,0,0,200', 'the gradient alpha replaces a transparent source pixel (got ' + direct.clearTop + ')');
    await setSelection(null);
    log('history length ' + (await historyLength()));
};
