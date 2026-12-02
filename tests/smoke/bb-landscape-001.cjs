// bb-landscape-001: Effects > Photo > Landscape (after BoltBait's Landscape plugin, "Sharpen Landscape").
// Level: real mouse clicks on Effects, the Photo submenu, the entry and OK / Cancel; the six
// controls are set through the dialog's number inputs with page.fill (real input events). Pixels,
// history and selections go through the app API (page.evaluate).
//
// Expected pixels do not come from the production Landscape code:
//  * hand derived samples (flat gray patches, so the radius-1 blur does not matter): the horizon
//    row, the top sky row, the bottom grass row, the selection top and bottom rows, and a fully
//    transparent patch. The arithmetic is in the comments next to each assert.
//  * a per pixel model in this file (plugin math from the decompiled LandscapeEffectPlugin.Render,
//    integer blend ops written here). It takes only the radius-1 Gaussian blur from the app's
//    shared helper (BitmapEffectEngine.gaussianBlur), because that blur is not re-implemented here.
//    Sharpen 0 reads the blur only for alpha, so that run is independent of the blur on opaque pixels.
module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    log('document ' + size.width + 'x' + size.height);
    assert(size.width === 800 && size.height === 600, 'the blank document is 800x600 (fixture coordinates assume it)');

    // Fixture. Foliage-like gradients with per-pixel texture over the whole image, plus
    //  flat gray 128 block x100..199 y100..199
    //  flat gray 200 blocks: A x600..619 y0..9, B x600..619 y590..599, C x150..189 y190..209, D x150..189 y390..409
    //  (C and D extend past the selection rows 200..399 used below, so the blur reads flat pixels there)
    //  hard edges: white band x300..319 and black band x500..519, rows 250..349
    //  half transparent patch (200,100,50,128) x660..679 y300..319
    //  fully transparent patch (0,0,0,0) x700..739 y300..339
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
                set(x, y, 40 + ((x >> 1) % 100), 90 + ((y >> 1) % 100), 30 + ((x + y) % 40), 255);
            }
        }
        fill(100, 100, 199, 199, 128, 128, 128, 255);
        fill(600, 0, 619, 9, 200, 200, 200, 255);
        fill(600, 590, 619, 599, 200, 200, 200, 255);
        fill(150, 190, 189, 209, 200, 200, 200, 255);
        fill(150, 390, 189, 409, 200, 200, 200, 255);
        fill(300, 250, 319, 349, 255, 255, 255, 255);
        fill(500, 250, 519, 349, 0, 0, 0, 255);
        fill(660, 300, 679, 319, 200, 100, 50, 128);
        fill(700, 300, 739, 339, 0, 0, 0, 0);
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
        let width = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface().getWidth();
        return Array.from(window.__orig.slice((y * width + x) * 4, (y * width + x) * 4 + 4));
    }, {x, y});
    let center = async selector => page.evaluate(selector => {
        let rect = document.querySelector(selector).getBoundingClientRect();
        return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
    }, selector);
    let click = async selector => {
        let box = await center(selector);
        await page.mouse.click(box.x, box.y);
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
        await page.waitForFunction(() => document.getElementById('menu.effects.landscapeEffect') !== null,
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
            selects: content.querySelectorAll('select').length,
            checkboxes: content.querySelectorAll('input[type=checkbox]').length,
            rows: Array.from(content.querySelectorAll('.effect-config-row')).map(row => {
                let range = row.querySelector('input[type=range]');
                let number = row.querySelector('input[type=number]');
                return {
                    label: row.querySelector('label').textContent.trim(),
                    min: Number(range.min), max: Number(range.max), step: Number(range.step),
                    value: Number(range.value), number: Number(number.value)
                };
            })
        };
    });
    let openDialog = async () => {
        await openPhotoMenu();
        await click('[id="menu.effects.landscapeEffect"]');
        await page.waitForSelector('.effect-config-dialog', {timeout: 5000});
        await page.waitForTimeout(50);
        return readDialog();
    };
    // values: [horizon, sky, grass, sharpen, saturation, finalMultiply], typed into the number inputs.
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
            .getUndoStack().length > count, before, {timeout: 20000});
        return (await historyLength()) - before;
    };
    let cancelDialog = async () => {
        await click('.effect-config-footer button[type=button]');
        await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    };

    // Independent per pixel model; returns the number of pixels that differ from the surface, the
    // number of pixels that differ from the original, and the first mismatch.
    let compare = cfg => app(cfg => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let data = surface.context.getImageData(0, 0, width, height).data;
        let orig = window.__orig;
        let b = cfg.rect || {x: 0, y: 0, width, height};
        let wrong = 0;
        let changed = 0;
        let first = null;
        let roundEven = value => {
            let floor = Math.floor(value);
            let fraction = value - floor;
            if (fraction < .5) {
                return floor;
            }
            if (fraction > .5) {
                return floor + 1;
            }
            return floor % 2 === 0 ? floor : floor + 1;
        };
        let fast = (a, c) => {
            let product = a * c + 128;
            return ((product >> 8) + product) >> 8;
        };
        let clamp255 = value => Math.max(0, Math.min(255, Math.trunc(value)));
        let ops = {
            multiply: (lower, upper) => fast(lower, upper),
            dodge: (lower, upper) => upper === 255 ? 255 : clamp255(lower * 255 / (255 - upper))
        };
        let blend = (lower, upper, op) => {
            let lowerOnly = fast(lower[3], 255 - upper[3]);
            let total = lowerOnly + upper[3];
            if (total === 0) {
                return [0, 0, 0, 0];
            }
            let overlap = fast(lower[3], upper[3]);
            let upperOnly = upper[3] - overlap;
            let result = [0, 0, 0, total];
            for (let c = 0; c < 3; ++c) {
                result[c] = Math.trunc((lower[c] * lowerOnly + upper[c] * upperOnly + op(lower[c], upper[c]) * overlap) / total);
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
        let blur = BitmapEffectEngine.gaussianBlur(new ImageData(new Uint8ClampedArray(orig), width, height), width, height, 1, 0).data;
        let top = b.y;
        let bottom = b.y + b.height;
        let horizon = roundEven((cfg.horizon + 1) / 2 * (bottom - top) + top);
        for (let y = 0; y < height; ++y) {
            let skyA = y < horizon ? Math.trunc((255 - 255 * (y - top) / (horizon - top)) * (cfg.sky / 100)) : 0;
            let grassA = y > horizon ? Math.trunc(255 * (y - horizon) / (bottom - horizon) * (cfg.grass / 100)) : 0;
            for (let x = 0; x < width; ++x) {
                let offset = (y * width + x) * 4;
                let expected = Array.from(orig.slice(offset, offset + 4));
                let inside = x >= b.x && x < b.x + b.width && y >= top && y < bottom;
                if (inside) {
                    let sharp = [0, 1, 2].map(c => clamp255(orig[offset + c] + (orig[offset + c] - blur[offset + c]) * cfg.sharpen / 100));
                    let rgb = saturate(sharp[0], sharp[1], sharp[2], 100 + cfg.saturation);
                    let pixel = [rgb[0], rgb[1], rgb[2], blur[offset + 3]];
                    pixel = blend(pixel, [0, 128, 255, skyA], ops.multiply);
                    pixel = blend(pixel, [0, 128, 0, grassA], ops.dodge);
                    pixel = blend(pixel, [pixel[0], pixel[1], pixel[2], Math.trunc(cfg.finalMultiply * 255 / 100)], ops.multiply);
                    expected = pixel;
                }
                // Pixels with partial alpha are stored premultiplied by the canvas, which rounds by 1.
                let tolerance = expected[3] < 255 ? 2 : 0;
                let same = true;
                for (let c = 0; c < 4; ++c) {
                    if (Math.abs(data[offset + c] - expected[c]) > tolerance) {
                        same = false;
                    }
                    if (data[offset + c] !== orig[offset + c]) {
                        changed += 1;
                        break;
                    }
                }
                if (!same) {
                    wrong += 1;
                    if (first === null) {
                        first = {x, y, got: Array.from(data.slice(offset, offset + 4)), expected};
                    }
                }
            }
        }
        return {wrong, changed, first, horizon};
    }, cfg);
    let defaults = {horizon: -.5, sky: 50, grass: 50, sharpen: 100, saturation: 50, finalMultiply: 50};
    let snapshot = key => app(key => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        window[key] = new Uint8ClampedArray(surface.context.getImageData(0, 0, surface.getWidth(), surface.getHeight()).data);
    }, key);

    // Sanity: the fixture is what the hand derived samples assume.
    assert((await pixel(610, 0)).join() === '200,200,200,255' && (await pixel(150, 150)).join() === '128,128,128,255',
        'fixture: flat gray patches');
    assert((await pixel(720, 320)).join() === '0,0,0,0', 'fixture: fully transparent patch');

    // 1. Menu: Landscape sits in Effects > Photo with the prepared icon.
    await openPhotoMenu();
    let texts = await app(() => {
        let entry = document.getElementById('menu.effects.landscapeEffect');
        return Array.from(entry.parentElement.children).map(child => (child.querySelector('.text') || child).textContent.trim());
    });
    log('Photo submenu: ' + texts.join(' | '));
    assert(texts.includes('Landscape'), 'Effects > Photo lists Landscape');
    for (let name of ['Remove Dust', 'Vignette+', 'Vignette', 'Glow', 'Sharpen', 'Red Eye Removal']) {
        assert(texts.includes(name), 'the other Photo entry ' + name + ' is still listed');
    }
    let icon = await app(() => {
        let image = document.getElementById('menu.effects.landscapeEffect').querySelector('img.icon');
        return {src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0};
    });
    assert(icon.src.endsWith('bb_landscape_effect.png') && icon.loaded, 'the menu icon loads (' + icon.src + ')');
    await shot('photo-submenu');
    await closeMenus();

    // 2. Dialog layout, defaults and ranges.
    let dialog = await openDialog();
    log('dialog: ' + JSON.stringify(dialog));
    assert(dialog.title === 'Landscape', 'the dialog title is the effect name (' + dialog.title + ')');
    assert(dialog.controlCount === 6 && dialog.rows.length === 6 && dialog.selects === 0 && dialog.checkboxes === 0,
        'the dialog has exactly six slider rows');
    let expectedRows = [
        ['Position of Horizon', -1, 1, -.5], ['Sky', 0, 100, 50], ['Grass', 0, 100, 50],
        ['Sharpen', 0, 200, 100], ['Saturation', 0, 100, 50], ['Final Multiply Adjustment', 0, 100, 50]
    ];
    expectedRows.forEach(([label, min, max, value], index) => {
        let row = dialog.rows[index];
        assert(row.label === label && row.min === min && row.max === max && row.value === value && row.number === value,
            'control ' + index + ' is ' + label + ' ' + min + '..' + max + ' default ' + value + ' (got ' + JSON.stringify(row) + ')');
    });
    await shot('dialog-defaults');

    // Cancel after changing a value: pixels and history unchanged.
    await setValues([0.2, 10, 10, 0, 10, 10]);
    let before = await historyLength();
    await cancelDialog();
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    let same = await app(() => {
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
    assert(same === 0, 'Cancel restores the original pixels (' + same + ' bytes differ)');

    // 3. Default settings, whole image: Sharpen enabled (100).
    dialog = await openDialog();
    assert(dialog.rows.every((row, index) => row.value === expectedRows[index][3]), 'the dialog reopens with the defaults after Cancel');
    await page.waitForTimeout(100);
    let added = await confirmDialog();
    assert(added === 1, 'Landscape adds exactly one history entry (got ' + added + ')');
    let result = await compare(defaults);
    log('default, whole image: ' + JSON.stringify(result));
    assert(result.horizon === 150, 'the default horizon is row 150 of 600 (got ' + result.horizon + ')');
    assert(result.wrong === 0, 'default result matches the per pixel model on every pixel (wrong: ' + result.wrong
        + ', first: ' + JSON.stringify(result.first) + ')');
    assert(result.changed > 100000, 'the effect changed most pixels (' + result.changed + ')');
    // Hand derived samples (gray patches: the blur is the identity there).
    // Horizon row 150, gray 128: saturation step gives HSV value trunc(50.2)=50 -> 127; sky and grass alpha 0;
    // final multiply with alpha 127: lowerOnly 128, overlap 127, (127*128 + 63*127) / 255 = 95.
    let samples = {
        horizon: (await pixel(150, 150)).join(),
        topSky: (await pixel(610, 0)).join(),
        bottomGrass: (await pixel(610, 599)).join(),
        transparent: (await pixel(720, 320)).join()
    };
    log('default samples: ' + JSON.stringify(samples));
    assert(samples.horizon === '95,95,95,255', 'horizon row, gray 128 -> 95,95,95 (' + samples.horizon + ')');
    // Top row, gray 200: 78 -> 198; sky alpha trunc(255*.5)=127; Multiply with (0,128,255) -> (99,148,198);
    // final multiply (alpha 127) -> (68,117,176).
    assert(samples.topSky === '68,117,176,255', 'top row, gray 200 -> 68,117,176 (' + samples.topSky + ')');
    // Bottom row 599, gray 200: grass alpha trunc(255*449/450*.5)=127; Color Dodge with (0,128,0) -> (198,226,198);
    // final multiply -> (176,213,176).
    assert(samples.bottomGrass === '176,213,176,255', 'bottom row, gray 200 -> 176,213,176 (' + samples.bottomGrass + ')');
    // Fully transparent pixel at y=320: grass alpha trunc(255*170/450*.5)=48 gives (0,128,0,48);
    // final multiply with alpha 127 -> lowerOnly 24, overlap 24, total 151: G (3072+13184+1536)/151=117.
    assert(samples.transparent === '0,117,0,151', 'transparent pixel takes the grass alpha -> 0,117,0,151 (' + samples.transparent + ')');
    await shot('default-whole-image');
    await snapshot('__enabled');
    await undo();
    result = await compare({...defaults, horizon: -.5, sharpen: 100, sky: 0, grass: 0, finalMultiply: 0});
    assert(result.changed === 0, 'undo restores the original pixels');
    await redo();
    result = await compare(defaults);
    assert(result.wrong === 0, 'redo reapplies the result');
    await undo();

    // 4. Sharpen disabled (0): the colors come from the source, so the opaque pixels do not depend on the blur.
    dialog = await openDialog();
    await setValues([-0.5, 50, 50, 0, 50, 50]);
    assert((await readDialog()).rows[3].value === 0, 'Sharpen is set to 0');
    await shot('dialog-sharpen-off');
    added = await confirmDialog();
    assert(added === 1, 'Landscape with Sharpen 0 adds exactly one history entry (got ' + added + ')');
    result = await compare({...defaults, sharpen: 0});
    log('sharpen 0: ' + JSON.stringify(result));
    assert(result.wrong === 0, 'Sharpen 0 matches the model on every pixel (wrong: ' + result.wrong
        + ', first: ' + JSON.stringify(result.first) + ')');
    await snapshot('__disabled');
    let comparison = await app(() => {
        let enabled = window.__enabled;
        let disabled = window.__disabled;
        let width = 800;
        let at = (data, x, y) => Array.from(data.slice((y * width + x) * 4, (y * width + x) * 4 + 4));
        let differing = 0;
        for (let i = 0; i < enabled.length; i += 4) {
            if (enabled[i] !== disabled[i] || enabled[i + 1] !== disabled[i + 1] || enabled[i + 2] !== disabled[i + 2]) {
                differing += 1;
            }
        }
        return {
            differing,
            flatEnabled: at(enabled, 610, 0).join(), flatDisabled: at(disabled, 610, 0).join(),
            edgeEnabled: at(enabled, 299, 300), edgeDisabled: at(disabled, 299, 300),
            whiteEnabled: at(enabled, 300, 300), whiteDisabled: at(disabled, 300, 300)
        };
    });
    log('sharpen enabled vs disabled: ' + JSON.stringify(comparison));
    assert(comparison.flatEnabled === comparison.flatDisabled && comparison.flatDisabled === '68,117,176,255',
        'a flat patch is the same with Sharpen on and off');
    assert(comparison.differing > 1000, 'textured and edge pixels differ between Sharpen on and off (' + comparison.differing + ')');
    // Left of the white band (299,300) is the dark side of a hard edge: Sharpen pushes it further from the
    // blurred value, i.e. darker. The band pixel itself is already 255, so it clamps and stays equal.
    let sum = pixel => pixel[0] + pixel[1] + pixel[2];
    assert(sum(comparison.edgeEnabled) < sum(comparison.edgeDisabled),
        'Sharpen darkens the dark side of the hard edge (' + comparison.edgeEnabled.join() + ' vs ' + comparison.edgeDisabled.join() + ')');
    assert(comparison.whiteEnabled.join() === comparison.whiteDisabled.join(), 'the clamped white pixel is the same with Sharpen on and off');
    await shot('sharpen-off');
    await undo();

    // 5. Non-default values: every control is wired to the render.
    let custom = {horizon: .3, sky: 80, grass: 30, sharpen: 150, saturation: 20, finalMultiply: 70};
    dialog = await openDialog();
    await setValues([custom.horizon, custom.sky, custom.grass, custom.sharpen, custom.saturation, custom.finalMultiply]);
    added = await confirmDialog();
    assert(added === 1, 'Landscape with custom values adds exactly one history entry (got ' + added + ')');
    result = await compare(custom);
    log('custom: ' + JSON.stringify(result));
    assert(result.horizon === 390, 'horizon 0.3 puts the horizon on row 390 (got ' + result.horizon + ')');
    assert(result.wrong === 0, 'custom values match the model on every pixel (wrong: ' + result.wrong
        + ', first: ' + JSON.stringify(result.first) + ')');
    await shot('custom');
    await undo();

    // 6. Selection boundary. The plugin takes the horizon and the sky/grass gradients from the selection
    // bounds [100,400) x [200,400): horizon = round((-0.5+1)/2*200+200) = 250. Outside the selection nothing changes.
    let rect = {x: 100, y: 200, width: 300, height: 200};
    await setSelection(rect);
    dialog = await openDialog();
    await setValues([-0.5, 50, 50, 100, 50, 50]);
    await shot('dialog-selection');
    added = await confirmDialog();
    assert(added === 1, 'Landscape in a selection adds exactly one history entry (got ' + added + ')');
    result = await compare({...defaults, rect});
    log('selection: ' + JSON.stringify(result));
    assert(result.horizon === 250, 'the horizon is taken from the selection bounds (row ' + result.horizon + ')');
    assert(result.wrong === 0, 'selection result matches the model inside the bounds and the source outside (wrong: '
        + result.wrong + ', first: ' + JSON.stringify(result.first) + ')');
    // The top row of the selection is the sky's strongest row: the same value as the image's top row sample.
    // Row 399 is the selection's last row: grass alpha trunc(255*149/150*.5)=126 gives the same bytes as 127.
    assert((await pixel(170, 200)).join() === '68,117,176,255', 'selection top row, gray 200 -> 68,117,176 (' + (await pixel(170, 200)).join() + ')');
    assert((await pixel(170, 399)).join() === '176,213,176,255', 'selection bottom row, gray 200 -> 176,213,176 (' + (await pixel(170, 399)).join() + ')');
    for (let [x, y] of [[50, 50], [99, 300], [400, 300], [200, 199], [200, 400], [610, 0], [610, 599], [150, 150]]) {
        let now = await pixel(x, y);
        let was = await original(x, y);
        assert(now.join() === was.join(), 'pixel (' + x + ',' + y + ') outside the selection is unchanged');
    }
    await shot('selection');
    await undo();
    result = await compare({...defaults, sky: 0, grass: 0, finalMultiply: 0, rect: {x: 0, y: 0, width: 0, height: 0}});
    assert(result.changed === 0, 'undo restores the original pixels after the selection run');
    await setSelection(null);

    log('history length ' + (await historyLength()));
};
