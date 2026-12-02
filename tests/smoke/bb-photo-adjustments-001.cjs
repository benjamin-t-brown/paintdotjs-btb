// bb-photo-adjustments-001: Effects > Photo > Combined Adjustments (after BoltBait's Photo Adjustments plugin).
// Level: real mouse clicks on the Adjustments menu, the Effects menu, the Photo submenu, the entries,
// the Preview original checkbox and OK / Cancel; slider values are typed into the dialog's number
// inputs with page.fill. Pixels, history and selections go through the app API (page.evaluate).
//
// Expected pixels do not come from the production code:
//  * hand worked samples on large flat patches (the radius 12 blur is the identity at their centre),
//    arithmetic in the comments next to each assert;
//  * a per pixel model in this file, transcribed from the decompiled PhotoAdjEffectPlugin.Render
//    (its num..num72 locals, float32 arithmetic with Math.fround). It takes only the radius 12
//    Gaussian blur from the app's shared helper (BitmapEffectEngine.gaussianBlur);
//  * order checks: the same model with two stages swapped must NOT match the production pixels.
module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    assert(size.width === 800 && size.height === 600, 'the blank document is 800x600 (fixture coordinates assume it)');

    // Fixture: textured background plus
    //  flat gray 128      x100..199 y100..199  (sample 150,150)
    //  flat 200,100,50    x300..399 y100..199  (sample 350,150)
    //  edge fixture       x440..759 y300..449: left half (x<600) saturated 180,60,40, right half midtone 120,125,130
    //  half transparent   200,100,50,128 x20..59 y20..59
    //  transparent        0,0,0,0 x20..59 y200..239
    await app(() => {
        let workspace = window.app.getActiveDocumentWorkspace();
        let layer = workspace.getActiveLayer();
        let surface = layer.getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let image = new ImageData(width, height);
        let set = (x, y, r, g, b, a) => {
            let offset = (y * width + x) * 4;
            image.data[offset] = r;
            image.data[offset + 1] = g;
            image.data[offset + 2] = b;
            image.data[offset + 3] = a;
        };
        let fill = (x0, y0, x1, y1, r, g, b, a) => {
            for (let y = y0; y <= y1; ++y) {
                for (let x = x0; x <= x1; ++x) {
                    set(x, y, r, g, b, a);
                }
            }
        };
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                set(x, y, 30 + ((x >> 1) % 150), 20 + ((y >> 1) % 160), 60 + ((x + 2 * y) % 120), 255);
            }
        }
        fill(100, 100, 199, 199, 128, 128, 128, 255);
        fill(300, 100, 399, 199, 200, 100, 50, 255);
        fill(440, 300, 599, 449, 180, 60, 40, 255);
        fill(600, 300, 759, 449, 120, 125, 130, 255);
        fill(20, 20, 59, 59, 200, 100, 50, 128);
        fill(20, 200, 59, 239, 0, 0, 0, 0);
        surface.context.putImageData(image, 0, 0);
        layer.invalidate();
        window.__orig = new Uint8ClampedArray(surface.context.getImageData(0, 0, width, height).data);
    });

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
    let pixel = (x, y) => app(({x, y}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return Array.from(surface.context.getImageData(x, y, 1, 1).data);
    }, {x, y});
    let original = (x, y) => app(({x, y}) => {
        return Array.from(window.__orig.slice((y * 800 + x) * 4, (y * 800 + x) * 4 + 4));
    }, {x, y});
    let differFromOriginal = () => app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(0, 0, surface.getWidth(), surface.getHeight()).data;
        let different = 0;
        for (let i = 0; i < data.length; ++i) {
            if (data[i] !== window.__orig[i]) {
                different += 1;
            }
        }
        return different;
    });
    let click = async selector => {
        let box = await page.evaluate(selector => {
            let rect = document.querySelector(selector).getBoundingClientRect();
            return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
        }, selector);
        await page.mouse.click(box.x, box.y);
    };
    let closeMenus = async () => {
        await page.keyboard.press('Escape');
        await page.mouse.click(5, 400);
        await page.waitForTimeout(30);
    };
    let openAdjustmentsMenu = async () => {
        await click('[id="menu.layers.adjustments"]');
        await page.waitForFunction(() => document.getElementById('adjustment.combinedAdjustmentsEffect') !== null,
            null, {timeout: 5000});
    };
    let openPhotoMenu = async () => {
        await click('[id="menu.effects"]');
        await page.waitForFunction(() => document.getElementById('menu.effects.flipHorizontalEffect') !== null,
            null, {timeout: 5000});
        let submenuId = await app(() => {
            let entry = Array.from(document.querySelectorAll('.drop-entry.submenu-entry')).find(element =>
                (element.querySelector('.text') || element).textContent.trim() === 'Photo');
            return entry === undefined ? null : entry.id;
        });
        assert(submenuId !== null, 'the Effects menu has a Photo submenu');
        await click('[id="' + submenuId + '"]');
        await page.waitForFunction(() => document.getElementById('menu.effects.photoAdjustmentsEffect') !== null,
            null, {timeout: 5000});
    };
    let readDialog = () => app(() => {
        let dialog = document.querySelector('.effect-config-dialog');
        let content = dialog.querySelector('.effect-config-content');
        return {
            title: dialog.querySelector('.app-dialog-title strong').textContent,
            controlCount: content.children.length,
            selects: content.querySelectorAll('select').length,
            rows: Array.from(content.children).map(row => {
                let range = row.querySelector('input[type=range]');
                let number = row.querySelector('input[type=number]');
                let check = row.querySelector('input[type=checkbox]');
                let control = number || check || row.querySelector('select');
                return {
                    label: range === null
                        ? row.textContent.trim()
                        : row.querySelector('label').textContent.trim(),
                    min: range === null ? null : Number(range.min),
                    max: range === null ? null : Number(range.max),
                    step: range === null ? null : Number(range.step),
                    value: range === null ? null : Number(range.value),
                    number: number === null ? null : Number(number.value),
                    track: range === null ? null : range.className,
                    checked: check === null ? null : check.checked,
                    disabled: control.disabled
                };
            })
        };
    });
    let openDialog = async () => {
        await openPhotoMenu();
        await click('[id="menu.effects.photoAdjustmentsEffect"]');
        await page.waitForSelector('.effect-config-dialog', {timeout: 5000});
        await page.waitForTimeout(50);
        return readDialog();
    };
    // values: [shadow, brightness, contrast, temperature, tint, saturation, finalMultiply] typed into the number inputs.
    let setValues = async values => {
        for (let index = 0; index < values.length; ++index) {
            let input = page.locator('.effect-config-content input[type=number] >> nth=' + index);
            await input.fill(String(values[index]));
            await input.press('Tab');
        }
        await page.waitForTimeout(250);
    };
    let confirmDialog = async () => {
        let before = await historyLength();
        await click('.effect-config-dialog button[type=submit]');
        await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
        await page.waitForFunction(count => window.app.getActiveDocumentWorkspace().getHistory()
            .getUndoStack().length > count, before, {timeout: 30000});
        return (await historyLength()) - before;
    };
    let cancelDialog = async () => {
        await click('.effect-config-footer button[type=button]');
        await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    };
    let toArray = cfg => [cfg.shadow, cfg.brightness, cfg.contrast, cfg.temperature, cfg.tint, cfg.saturation, cfg.finalMultiply];

    // Independent model. cfg: shadow, brightness, contrast, temperature, tint, saturation, finalMultiply,
    // rect (selection, optional), region (count only this box, optional), swap ('bcFirst' | 'tempAfterSat' | undefined).
    let compare = cfg => app(cfg => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let data = surface.context.getImageData(0, 0, width, height).data;
        let orig = window.__orig;
        let sel = cfg.rect || {x: 0, y: 0, width, height};
        let box = cfg.region || {x: 0, y: 0, width, height};
        let f = Math.fround;
        let clamp2 = value => value < 0 ? 0 : value > 255 ? 255 : Number.isNaN(value) ? 0 : Math.trunc(value);
        let clampByte = value => Math.max(0, Math.min(255, value));
        let fast = (a, c) => {
            let product = a * c + 128;
            return ((product >> 8) + product) >> 8;
        };
        let blendMultiply = (lower, upper) => {
            let lowerOnly = fast(lower[3], 255 - upper[3]);
            let total = lowerOnly + upper[3];
            if (total === 0) {
                return [0, 0, 0, 0];
            }
            let overlap = fast(lower[3], upper[3]);
            let upperOnly = upper[3] - overlap;
            let result = [0, 0, 0, total];
            for (let c = 0; c < 3; ++c) {
                result[c] = Math.trunc((lower[c] * lowerOnly + upper[c] * upperOnly
                    + fast(lower[c], upper[c]) * overlap) / total);
            }
            return result;
        };
        let toHsv = (r, g, b2) => {
            let red = r / 255, green = g / 255, blue = b2 / 255;
            let max = Math.max(red, green, blue);
            let delta = max - Math.min(red, green, blue);
            let hue = 0, sat = 0;
            if (max !== 0 && delta !== 0) {
                sat = delta / max;
                hue = red === max ? (green - blue) / delta : green === max ? 2 + (blue - red) / delta : 4 + (red - green) / delta;
            }
            hue *= 60;
            if (hue < 0) {
                hue += 360;
            }
            return [Math.trunc(hue), Math.trunc(sat * 100), Math.trunc(max * 100)];
        };
        let fromHsv = (h, s, v) => {
            let sat = s / 100, val = v / 100;
            let r = val, g = val, b2 = val;
            if (sat !== 0) {
                let position = (h % 360) / 60;
                let sector = Math.floor(position);
                let fraction = position - sector;
                let p = val * (1 - sat), q = val * (1 - sat * fraction), t = val * (1 - sat * (1 - fraction));
                [r, g, b2] = [[val, t, p], [q, val, p], [p, val, t], [p, q, val], [t, p, val], [val, p, q]][Math.min(sector, 5)];
            }
            return [Math.trunc(r * 255), Math.trunc(g * 255), Math.trunc(b2 * 255)];
        };
        let saturate = (r, g, b2, satDelta) => {
            let factor = Math.trunc(satDelta * 1024 / 100);
            let intensity = (7471 * b2 + 38470 * g + 19595 * r) >> 16;
            let adjust = value => Math.max(0, Math.min(255, (intensity * 1024 + (value - intensity) * factor) >> 10));
            let [h, s, v] = toHsv(adjust(r), adjust(g), adjust(b2));
            return fromHsv(h, s, v);
        };
        let brightnessContrast = (r, g, b2, brightness, contrast) => {
            let intensity = (7471 * b2 + 38470 * g + 19595 * r) >> 16;
            let multiply = 1, divide = 1;
            if (contrast < 0) {
                multiply = contrast + 100;
                divide = 100;
            } else if (contrast > 0) {
                multiply = 100;
                divide = 100 - contrast;
            }
            if (divide === 0) {
                let value = intensity + brightness < 128 ? 0 : 255;
                return [value, value, value];
            }
            let shift = divide === 100
                ? Math.trunc((intensity - 127) * multiply / divide) + 127 - intensity + brightness
                : Math.trunc((intensity - 127 + brightness) * multiply / divide) + 127 - intensity;
            return [clampByte(r + shift), clampByte(g + shift), clampByte(b2 + shift)];
        };
        // The plugin's float locals, in its order (num11..num72 with the constants num..num10 inlined).
        let recover = (src, blur, amount) => {
            let num14 = f(f(f(blur[0] + blur[1]) + blur[2]) / 3);
            let num25 = f(f(f(src[0] + src[1]) + src[2]) / 3);
            let num18 = f(75 / 10);
            let num20 = f(100 * f(1.1));
            let num22 = f(amount / 100);
            let num23 = f(20 / 100);
            let num26 = f(f(f(num14 - num25) * 50) / 100);
            let num27 = f(num25 + num26);
            let num32 = f(f(blur[0] * 1) / num14);
            let num33 = f(f(blur[1] * 1) / num14);
            let num34 = f(f(blur[2] * 1) / num14);
            let num35 = f(f(f(num32 + num33) + num34) / 3);
            let num37 = amount > 0 ? 1 : 0;
            let num38 = f(1 + f(f(f(100 - num20) * 2) / 100));
            let num39 = f(f(50 / f(num27 + 10)) - f(f(0.3) * num38));
            if (num39 < 0) {
                num39 = 0;
            }
            let num40 = Math.min(f(f(num18 + 1) / 3), num39);
            let num41 = f(1 + f(f(num40 * num35) * num22));
            let num42 = f(f(num37 * num41) + f(f(1 + 1) * f(1 - num37)));
            let ratio = c => {
                let num43 = f(c + f(num25 * f(num42 - 1)));
                let num44 = f(f(c * num42) - num43);
                let num45 = f(num43 + f(num44 * 0));
                let num46 = f(c + f(f(f(f(f(c - num25) * 0) * num40) * num35) * f(num42 - 1)));
                return f(f(f(num45 * num37) + f(num46 * f(1 - num37))) / c);
            };
            let num58 = f(255 - num25);
            let num59 = f(1 + f(f(f(100 - 0) * 2) / 100));
            let num60 = f(f(50 / f(f(255 - num27) + 10)) - f(f(0.3) * num59));
            if (num60 < 0) {
                num60 = 0;
            }
            let num61 = Math.min(f(f(num18 + 1) / 3), num60);
            let num62 = f(1 + f(f(f(num61 * 1) * num35) * 0));
            let num63 = f(f(num58 * num62) - num58);
            return src.slice(0, 3).map(c => {
                let num47 = ratio(c);
                let num64 = f(num25 - f(f(f(f(num25 - f(c * num47)) * num23) * num61) * num35));
                let num65 = f(f(num63 + num25) - num64);
                let num66 = f(1 - f(num65 / num64));
                return clamp2(f(f(c * num47) * num66));
            });
        };
        let blur = BitmapEffectEngine.gaussianBlur(new ImageData(new Uint8ClampedArray(orig), width, height), width, height, 12, 0).data;
        let wrong = 0;
        let changed = 0;
        let first = null;
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let offset = (y * width + x) * 4;
                let expected = Array.from(orig.slice(offset, offset + 4));
                let inside = x >= sel.x && x < sel.x + sel.width && y >= sel.y && y < sel.y + sel.height;
                if (inside) {
                    let alpha = orig[offset + 3];
                    let rgb = recover([orig[offset], orig[offset + 1], orig[offset + 2]],
                        [blur[offset], blur[offset + 1], blur[offset + 2]], cfg.shadow);
                    let doTemperature = () => {
                        rgb = [clampByte(rgb[0] + cfg.temperature), clampByte(rgb[1] + cfg.tint), clampByte(rgb[2] - cfg.temperature)];
                    };
                    if (cfg.swap !== 'tempAfterSat') {
                        doTemperature();
                    }
                    rgb = saturate(rgb[0], rgb[1], rgb[2], 100 + cfg.saturation);
                    if (cfg.swap === 'tempAfterSat') {
                        doTemperature();
                    }
                    if (cfg.swap === 'bcFirst') {
                        rgb = brightnessContrast(rgb[0], rgb[1], rgb[2], cfg.brightness, cfg.contrast);
                    }
                    let lower = [rgb[0], rgb[1], rgb[2], alpha];
                    let out = blendMultiply(lower, [rgb[0], rgb[1], rgb[2], Math.trunc(cfg.finalMultiply * 255.0 / 100.0)]);
                    if (cfg.swap !== 'bcFirst') {
                        let adjusted = brightnessContrast(out[0], out[1], out[2], cfg.brightness, cfg.contrast);
                        out = [adjusted[0], adjusted[1], adjusted[2], out[3]];
                    }
                    expected = out;
                }
                if (x < box.x || x >= box.x + box.width || y < box.y || y >= box.y + box.height) {
                    continue;
                }
                // Pixels with partial alpha are stored premultiplied by the canvas, which rounds by 1.
                let tolerance = expected[3] < 255 ? 2 : 0;
                let same = true;
                for (let c = 0; c < 4; ++c) {
                    if (Math.abs(data[offset + c] - expected[c]) > tolerance) {
                        same = false;
                    }
                }
                if (data[offset] !== orig[offset] || data[offset + 1] !== orig[offset + 1]
                    || data[offset + 2] !== orig[offset + 2] || data[offset + 3] !== orig[offset + 3]) {
                    changed += 1;
                }
                if (!same) {
                    wrong += 1;
                    if (first === null) {
                        first = {x, y, got: Array.from(data.slice(offset, offset + 4)), expected};
                    }
                }
            }
        }
        return {wrong, changed, first};
    }, cfg);

    // Model of a selection whose blur only sees the selection (cropped): pixels near its edge differ from
    // the real result, which proves the blur reads the pixels outside the selection.
    let croppedBlurDifferences = rect => app(rect => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let data = surface.context.getImageData(0, 0, width, surface.getHeight()).data;
        let crop = new ImageData(rect.width, rect.height);
        for (let y = 0; y < rect.height; ++y) {
            for (let x = 0; x < rect.width; ++x) {
                let from = ((rect.y + y) * width + rect.x + x) * 4;
                crop.data.set(window.__orig.slice(from, from + 4), (y * rect.width + x) * 4);
            }
        }
        let croppedBlur = BitmapEffectEngine.gaussianBlur(crop, rect.width, rect.height, 12, 0).data;
        let fullBlur = BitmapEffectEngine.gaussianBlur(
            new ImageData(new Uint8ClampedArray(window.__orig), width, surface.getHeight()), width, surface.getHeight(), 12, 0).data;
        let different = 0;
        for (let y = 0; y < 12; ++y) {
            for (let x = 0; x < rect.width; ++x) {
                let a = ((rect.y + y) * width + rect.x + x) * 4;
                let b = (y * rect.width + x) * 4;
                if (croppedBlur[b] !== fullBlur[a] || croppedBlur[b + 1] !== fullBlur[a + 1] || croppedBlur[b + 2] !== fullBlur[a + 2]) {
                    different += 1;
                }
            }
        }
        return {different, dataLength: data.length};
    }, rect);

    let DEFAULTS = {shadow: 100, brightness: 0, contrast: 0, temperature: 0, tint: 0, saturation: 0, finalMultiply: 0};
    let HAND = {shadow: 0, brightness: 20, contrast: 0, temperature: 10, tint: -5, saturation: 0, finalMultiply: 100};
    let MIXED = {shadow: 150, brightness: -10, contrast: 30, temperature: -8, tint: 6, saturation: 40, finalMultiply: 60};
    let EDGE = {x: 560, y: 320, width: 160, height: 110};

    assert((await pixel(150, 150)).join() === '128,128,128,255' && (await pixel(350, 150)).join() === '200,100,50,255',
        'fixture: flat patches');

    // 1. Both Combined Adjustments entries resolve to their own action and dialog.
    await openAdjustmentsMenu();
    let adjustmentsEntry = await app(() => {
        let entry = document.getElementById('adjustment.combinedAdjustmentsEffect');
        let image = entry.querySelector('img.icon');
        return {
            text: (entry.querySelector('.text') || entry).textContent.trim(),
            src: image.getAttribute('src'),
            count: document.querySelectorAll('[id="adjustment.combinedAdjustmentsEffect"]').length,
            photoPresent: document.getElementById('menu.effects.photoAdjustmentsEffect') !== null
        };
    });
    log('Adjustments entry: ' + JSON.stringify(adjustmentsEntry));
    assert(adjustmentsEntry.text === 'Combined Adjustments' && adjustmentsEntry.count === 1
        && adjustmentsEntry.src.endsWith('bb_combined_adjustments_effect.png') && !adjustmentsEntry.photoPresent,
        'Adjustments has its own Combined Adjustments entry with its own icon');
    await click('[id="adjustment.combinedAdjustmentsEffect"]');
    await page.waitForSelector('.effect-config-dialog', {timeout: 5000});
    await page.waitForTimeout(50);
    let adjustmentsDialog = await readDialog();
    assert(adjustmentsDialog.rows[0].label === 'Brightness / Contrast' && adjustmentsDialog.controlCount === 8
        && adjustmentsDialog.selects === 1, 'the Adjustments entry opens the Adjustments dialog (first row '
        + adjustmentsDialog.rows[0].label + ', one list)');
    await cancelDialog();

    await openPhotoMenu();
    let texts = await app(() => {
        let entry = document.getElementById('menu.effects.photoAdjustmentsEffect');
        let image = entry.querySelector('img.icon');
        return {
            list: Array.from(entry.parentElement.children).map(child => (child.querySelector('.text') || child).textContent.trim()),
            src: image.getAttribute('src'),
            loaded: image.complete && image.naturalWidth > 0,
            adjustmentPresent: document.getElementById('adjustment.combinedAdjustmentsEffect') !== null
        };
    });
    log('Photo submenu: ' + texts.list.join(' | '));
    assert(texts.list.filter(text => text === 'Combined Adjustments').length === 1, 'Effects > Photo lists Combined Adjustments once');
    for (let name of ['Landscape', 'Remove Dust', 'Vignette+', 'Vignette', 'Glow', 'Sharpen', 'Red Eye Removal']) {
        assert(texts.list.includes(name), 'the other Photo entry ' + name + ' is still listed');
    }
    assert(texts.src.endsWith('bb_photo_adjustments_effect.png') && texts.loaded, 'the Photo entry icon loads (' + texts.src + ')');
    assert(!texts.adjustmentPresent, 'the Photo entry is a different element from the Adjustments entry');
    await shot('photo-submenu');
    await closeMenus();

    // 2. Dialog layout, defaults and ranges.
    let dialog = await openDialog();
    log('dialog: ' + JSON.stringify(dialog));
    assert(dialog.controlCount === 8 && dialog.selects === 0, 'the Photo dialog has seven sliders and one checkbox');
    let expectedRows = [
        ['Shadow Recovery', 0, 200, 100], ['Brightness', -100, 100, 0], ['Contrast', -100, 100, 0],
        ['Temperature', -20, 20, 0], ['Tint', -20, 20, 0], ['Saturation', -100, 100, 0],
        ['Final Multiply Adjustment', 0, 100, 0]
    ];
    expectedRows.forEach(([label, min, max, value], index) => {
        let row = dialog.rows[index];
        assert(row.label === label && row.min === min && row.max === max && row.value === value && row.number === value
            && row.disabled === false,
            'control ' + index + ' is ' + label + ' ' + min + '..' + max + ' default ' + value + ' (got ' + JSON.stringify(row) + ')');
    });
    assert(dialog.rows[7].label === 'Preview original image' && dialog.rows[7].checked === false,
        'the last control is Preview original image, unchecked (' + dialog.rows[7].label + ')');
    await shot('dialog-defaults');
    // Preview original image disables the seven sliders (real click), unchecking enables them.
    await click('.effect-config-content input[type=checkbox]');
    await page.waitForTimeout(80);
    let ticked = await readDialog();
    assert(ticked.rows.slice(0, 7).every(row => row.disabled) && ticked.rows[7].checked === true,
        'ticking Preview original image disables the seven sliders');
    await shot('dialog-preview-original');
    await click('.effect-config-content input[type=checkbox]');
    await page.waitForTimeout(80);
    assert((await readDialog()).rows.slice(0, 7).every(row => !row.disabled), 'unticking enables the sliders again');

    // Cancel after changing values: pixels and history unchanged.
    await setValues(toArray(MIXED));
    let before = await historyLength();
    await cancelDialog();
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    let differing = await differFromOriginal();
    assert(differing === 0, 'Cancel restores the original pixels (' + differing + ' bytes differ)');

    // 3. Defaults, whole image.
    dialog = await openDialog();
    assert(dialog.rows.slice(0, 7).every((row, index) => row.value === expectedRows[index][3]),
        'the dialog reopens with the defaults after Cancel');
    let added = await confirmDialog();
    assert(added === 1, 'Combined Adjustments adds exactly one history entry (got ' + added + ')');
    let result = await compare(DEFAULTS);
    log('defaults: ' + JSON.stringify(result));
    assert(result.wrong === 0, 'defaults match the per pixel model on every pixel (wrong: ' + result.wrong
        + ', first: ' + JSON.stringify(result.first) + ')');
    assert(result.changed > 100000, 'the effect changed most pixels (' + result.changed + ')');
    // Gray 128, Shadow Recovery 100 (flat patch: blur = source, average 128): the shadow limit is
    // 50/138 - 0.3*0.8 = 0.1223, gain 1.1223, so 128 -> trunc(143.66) = 143; the highlight limit is
    // negative (0); Saturation 0 still goes through the HSV round trip: value trunc(143/255*100)=56,
    // 0.56*255 = 142.8 -> 142; Final Multiply 0 and Brightness/Contrast 0 leave it: 142.
    let gray = (await pixel(150, 150)).join();
    log('default sample gray 128 -> ' + gray);
    assert(gray === '142,142,142,255', 'gray 128 at the defaults -> 142,142,142 (' + gray + ')');
    await shot('defaults');
    await undo();
    differing = await differFromOriginal();
    assert(differing === 0, 'undo restores the original pixels (' + differing + ' bytes differ)');
    await redo();
    result = await compare(DEFAULTS);
    assert(result.wrong === 0, 'redo reapplies the result');
    await undo();

    // 4. Non-default hand worked case (Shadow Recovery 0 leaves the colors alone: gain 2 is cancelled by the
    // direct path, ratio 1).
    dialog = await openDialog();
    await setValues(toArray(HAND));
    let values = await readDialog();
    assert(values.rows.slice(0, 7).every((row, index) => row.number === toArray(HAND)[index]), 'the typed values reach the dialog');
    await shot('dialog-hand');
    added = await confirmDialog();
    assert(added === 1, 'the hand case adds exactly one history entry (got ' + added + ')');
    result = await compare(HAND);
    log('hand case: ' + JSON.stringify(result));
    assert(result.wrong === 0, 'the hand case matches the model on every pixel (wrong: ' + result.wrong
        + ', first: ' + JSON.stringify(result.first) + ')');
    // (200,100,50), Shadow 0: unchanged. Temperature +10: R 210, B 40; Tint -5: G 95. Saturation 0: intensity 123,
    // HSV (19, 80, 82) -> (209, 94, 41). Final Multiply 100 (alpha 255): c*c/255 with the byte scale: 171, 35, 7.
    // Brightness +20 (contrast 0): intensity 72, shift 20 -> 191, 55, 27.
    let hand = (await pixel(350, 150)).join();
    log('hand sample (200,100,50) -> ' + hand);
    assert(hand === '191,55,27,255', '(200,100,50) -> 191,55,27 (' + hand + ')');
    // The gray 128 patch is only logged here; the model above covers it.
    log('hand sample gray 128 -> ' + (await pixel(150, 150)).join());
    await shot('hand-case');
    await undo();

    // Stage order on the midtone / saturated edge fixture, mixed non-default settings.
    dialog = await openDialog();
    await setValues(toArray(MIXED));
    added = await confirmDialog();
    assert(added === 1, 'the mixed case adds exactly one history entry (got ' + added + ')');
    result = await compare(MIXED);
    log('mixed, whole image: ' + JSON.stringify(result));
    assert(result.wrong === 0, 'mixed values match the model on every pixel (wrong: ' + result.wrong
        + ', first: ' + JSON.stringify(result.first) + ')');
    let edge = await compare({...MIXED, region: EDGE});
    assert(edge.wrong === 0 && edge.changed > 10000, 'the edge fixture matches the model (' + JSON.stringify(edge) + ')');
    for (let swap of ['bcFirst', 'tempAfterSat']) {
        let swapped = await compare({...MIXED, region: EDGE, swap});
        log('edge with ' + swap + ' swapped: wrong ' + swapped.wrong);
        assert(swapped.wrong > 1000, 'swapping the stage order (' + swap + ') does not match the production pixels ('
            + swapped.wrong + ' differ)');
    }
    log('edge samples left ' + (await pixel(520, 375)).join() + ' right ' + (await pixel(680, 375)).join()
        + ' at the edge ' + (await pixel(599, 375)).join() + ' / ' + (await pixel(600, 375)).join());
    await shot('mixed');
    await undo();

    // 5. Selection boundary: the render rectangle is the selection bounds, the blur reads outside pixels,
    // nothing outside changes, one undoable commit.
    let rect = {x: 100, y: 80, width: 300, height: 180};
    let crop = await croppedBlurDifferences(rect);
    assert(crop.different > 100, 'a blur that only saw the selection would differ at its top rows (' + crop.different + ' columns)');
    await setSelection(rect);
    dialog = await openDialog();
    await setValues(toArray(MIXED));
    await shot('dialog-selection');
    added = await confirmDialog();
    assert(added === 1, 'the selection run adds exactly one history entry (got ' + added + ')');
    result = await compare({...MIXED, rect});
    log('selection: ' + JSON.stringify(result));
    assert(result.wrong === 0, 'the selection result matches the model inside the bounds and the source outside (wrong: '
        + result.wrong + ', first: ' + JSON.stringify(result.first) + ')');
    for (let [x, y] of [[99, 80], [100, 79], [400, 100], [399, 260], [200, 260], [50, 50], [680, 375], [20, 220]]) {
        assert((await pixel(x, y)).join() === (await original(x, y)).join(),
            'pixel (' + x + ',' + y + ') outside the selection is unchanged');
    }
    let insideChanged = 0;
    for (let [x, y] of [[100, 80], [399, 80], [100, 259], [399, 259]]) {
        if ((await pixel(x, y)).join() !== (await original(x, y)).join()) {
            insideChanged += 1;
        }
    }
    assert(insideChanged === 4, 'the four corner pixels of the selection changed (' + insideChanged + ' of 4)');
    await shot('selection');
    await undo();
    differing = await differFromOriginal();
    assert(differing === 0, 'undo restores the original pixels after the selection run (' + differing + ' bytes differ)');
    await setSelection(null);

    // 6. Preview original image commits the original pixels.
    await openDialog();
    await click('.effect-config-content input[type=checkbox]');
    await page.waitForTimeout(150);
    added = await confirmDialog();
    assert(added === 1, 'Preview original image commits one history entry (got ' + added + ')');
    differing = await differFromOriginal();
    assert(differing === 0, 'Preview original image leaves the pixels as they were (' + differing + ' bytes differ)');
    await undo();

    log('history length ' + (await historyLength()));
};
