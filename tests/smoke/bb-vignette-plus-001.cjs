// bb-vignette-plus-001: Effects > Photo > Vignette+ (after BoltBait's Vignette+ plugin).
// Level: real mouse clicks on Effects, the Photo submenu, the entry and OK / Cancel; the number
// inputs are filled with page.fill (fires input events). The native color picker cannot be driven
// by clicks, so the color is set by assigning the input value and dispatching an input event.
// Pixels, history and selections go through the app API (page.evaluate). The expected pixels are
// computed here from the plugin's rule (center offset, radii, cosine ramp, source-over blend with
// an opaque source) in floating point, independent of the production code; blends may differ by 1.
module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    log('document ' + size.width + 'x' + size.height);
    assert(size.width >= 400 && size.height >= 300, 'blank document is large enough for the probe');

    // Opaque, mid-bright image whose pixels depend on x and y.
    await app(() => {
        let workspace = window.app.getActiveDocumentWorkspace();
        let layer = workspace.getActiveLayer();
        let surface = layer.getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let image = new ImageData(width, height);
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let offset = (y * width + x) * 4;
                image.data[offset] = (x * 31 + y * 17) % 100 + 120;
                image.data[offset + 1] = ((x * 7) ^ (y * 5)) % 100 + 120;
                image.data[offset + 2] = (x * 3 + y * 29) % 100 + 120;
                image.data[offset + 3] = 255;
            }
        }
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
        await page.waitForFunction(() => document.getElementById('menu.effects.vignettePlusEffect') !== null,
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
            numbers: Array.from(content.querySelectorAll('input[type=number]')).map(input => ({
                value: input.value, min: input.min, max: input.max, step: input.step,
                label: input.closest('.effect-config-row').querySelector('label').textContent.trim()
            })),
            colors: Array.from(content.querySelectorAll('input[type=color]')).map(input => input.value)
        };
    });
    let openDialog = async () => {
        await openPhotoMenu();
        await click('[id="menu.effects.vignettePlusEffect"]');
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
    let setNumber = (index, value) => page.fill('.effect-config-content input[type=number] >> nth=' + index, String(value));
    let setColor = value => app(value => {
        let input = document.querySelector('.effect-config-content input[type=color]');
        input.value = value;
        input.dispatchEvent(new Event('input', {bubbles: true}));
    }, value);

    // Expected result for one configuration, from the plugin's rule. cfg: {rect, cx, cy, color,
    // alpha, radius}. Returns the number of pixels off by more than 1 and the number that changed.
    let compare = cfg => app(cfg => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let data = surface.context.getImageData(0, 0, width, height).data;
        let orig = window.__orig;
        let b = cfg.rect || {x: 0, y: 0, width, height};
        let midX = b.x + b.width / 2;
        let midY = b.y + b.height / 2;
        let px = b.x + b.width * (1 + cfg.cx) / 2;
        let py = b.y + b.height * (1 + cfg.cy) / 2;
        let inner = Math.max(b.width, b.height) / 2 * cfg.radius;
        let outer = Math.sqrt((b.x + b.width - midX) ** 2 + (b.y + b.height - midY) ** 2) * (1 + cfg.radius);
        let wrong = 0;
        let changed = 0;
        let solid = 0;
        let first = null;
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let offset = (y * width + x) * 4;
                let expected = Array.from(orig.slice(offset, offset + 4));
                let inside = x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height;
                if (inside && cfg.mode !== 'none') {
                    let dx = Math.floor(Math.abs(px - x));
                    let dy = Math.floor(Math.abs(py - y));
                    let distance = Math.sqrt(dx * dx + dy * dy);
                    let alpha = 0;
                    if (distance > outer) {
                        alpha = 255 * cfg.alpha / 255;
                    } else if (distance >= inner) {
                        alpha = 255 * ((1 - Math.cos((distance - inner) / (outer - inner) * Math.PI)) / 2) * cfg.alpha / 255;
                    }
                    alpha = Math.floor(alpha);
                    if (alpha > 0) {
                        for (let channel = 0; channel < 3; ++channel) {
                            expected[channel] = (orig[offset + channel] * (255 - alpha) + cfg.color[channel] * alpha) / 255;
                        }
                        if (alpha === 255) {
                            solid += 1;
                        }
                    }
                }
                let same = true;
                for (let channel = 0; channel < 4; ++channel) {
                    if (Math.abs(data[offset + channel] - expected[channel]) > 1) {
                        same = false;
                    }
                }
                if (data[offset] !== orig[offset] || data[offset + 1] !== orig[offset + 1]
                    || data[offset + 2] !== orig[offset + 2]) {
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
        return {wrong, changed, solid, first};
    }, cfg);

    // 1. Menu: Vignette+ sits in Effects > Photo next to the existing Vignette, with the prepared icon.
    await openPhotoMenu();
    let entries = await app(() => {
        let entry = document.getElementById('menu.effects.vignettePlusEffect');
        return Array.from(entry.parentElement.children).map(child => ({
            id: child.id,
            text: (child.querySelector('.text') || child).textContent.trim()
        }));
    });
    let texts = entries.map(entry => entry.text);
    log('Photo submenu: ' + texts.join(' | '));
    assert(texts.includes('Vignette+'), 'Effects > Photo lists Vignette+');
    assert(texts.includes('Vignette'), 'the existing Vignette entry is still listed');
    assert(texts.includes('Glow') && texts.includes('Sharpen'), 'the other Photo entries are still listed');
    let icon = await app(() => {
        let image = document.getElementById('menu.effects.vignettePlusEffect').querySelector('img.icon');
        return {src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0};
    });
    assert(icon.src.endsWith('bb_vignette_plus_effect.png') && icon.loaded, 'the menu icon loads (' + icon.src + ')');
    await shot('photo-submenu');
    await closeMenus();

    // 2. Dialog layout and defaults, from the real dialog.
    let dialog = await openDialog();
    log('dialog: ' + JSON.stringify(dialog));
    assert(dialog.title === 'Vignette+', 'the dialog title is the effect name');
    let labels = dialog.numbers.map(number => number.label).join('|');
    assert(labels === 'Center X|Center Y|Alpha|Radius', 'controls are Center X, Center Y, Alpha, Radius (got ' + labels + ')');
    let [cxInput, cyInput, alphaInput, radiusInput] = dialog.numbers;
    assert(cxInput.value === '0' && cxInput.min === '-1' && cxInput.max === '1', 'Center X is -1..1, default 0');
    assert(cyInput.value === '0' && cyInput.min === '-1' && cyInput.max === '1', 'Center Y is -1..1, default 0');
    assert(alphaInput.value === '255' && alphaInput.min === '0' && alphaInput.max === '255', 'Alpha is 0..255, default 255');
    assert(radiusInput.value === '0.5' && radiusInput.min === '0.01' && radiusInput.max === '1.5',
        'Radius is 0.01..1.5, default 0.5');
    assert(dialog.colors.length === 1 && dialog.colors[0] === '#000000', 'the color defaults to black');
    await shot('dialog-defaults');

    // Cancel after changing values: pixels and history unchanged.
    await setNumber(0, 0.4);
    await setColor('#ff0000');
    await page.waitForTimeout(150);
    let before = await historyLength();
    await click('.effect-config-footer button[type=button]');
    await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    let result = await compare({mode: 'none', cx: 0, cy: 0, color: [0, 0, 0], alpha: 255, radius: 0.5});
    assert(result.wrong === 0 && result.changed === 0, 'Cancel restores the original pixels (changed: ' + result.changed + ')');

    // 3. Whole image, offset center, defaults for color: black, alpha 255, radius 0.25.
    // Center (300, 90); the far bottom left corner is beyond the outer radius (solid black).
    dialog = await openDialog();
    await setNumber(0, 0.5);
    await setNumber(1, -0.4);
    await setNumber(3, 0.25);
    await page.waitForTimeout(150);
    let state = await readDialog();
    assert(state.numbers[0].value === '0.5' && state.numbers[1].value === '-0.4' && state.numbers[3].value === '0.25',
        'typed values are shown');
    await shot('dialog-offset');
    let added = await confirmDialog();
    assert(added === 1, 'Vignette+ adds exactly one history entry (got ' + added + ')');
    let cfgA = {cx: 0.5, cy: -0.4, color: [0, 0, 0], alpha: 255, radius: 0.25};
    result = await compare(cfgA);
    log('offset center: ' + JSON.stringify(result));
    assert(result.wrong === 0, 'offset-center vignette matches the plugin rule on every pixel (wrong: ' + result.wrong
        + ', first: ' + JSON.stringify(result.first) + ')');
    assert(result.solid > 0, 'some pixels lie beyond the outer radius and are solid color (' + result.solid + ')');
    // Center sample: inside the clear radius, untouched. Edge sample: bottom left, solid black.
    // Center = (w / 2 * 1.5, h / 2 * 0.6); clear radius = w / 2 * 0.25.
    let vx = Math.floor(size.width / 2 * 1.5);
    let vy = Math.floor(size.height / 2 * 0.6);
    let clear = Math.floor(size.width / 2 * 0.25);
    assert((await pixel(vx, vy)).join() === (await original(vx, vy)).join(), 'the pixel at the offset center keeps the source');
    assert((await pixel(vx - Math.floor(clear * 0.6), vy + Math.floor(clear * 0.6))).join()
        === (await original(vx - Math.floor(clear * 0.6), vy + Math.floor(clear * 0.6))).join(),
    'a pixel inside the clear radius keeps the source');
    let corner = await pixel(0, size.height - 1);
    assert(corner.join() === '0,0,0,255', 'the far corner is solid black (got ' + corner.join() + ')');
    let mx = Math.floor(size.width / 2);
    let my = Math.floor(size.height / 2);
    let atCenter = await pixel(mx, my);
    let originalCenter = await original(mx, my);
    assert(atCenter.some((value, i) => value !== originalCenter[i]),
        'the image center (not the vignette center) is darkened by the ramp');
    await shot('offset-center');
    await undo();
    result = await compare({mode: 'none', cx: 0, cy: 0, color: [0, 0, 0], alpha: 255, radius: 0.5});
    assert(result.changed === 0, 'undo restores the original pixels');
    await redo();
    result = await compare(cfgA);
    assert(result.wrong === 0, 'redo reapplies the vignette');
    await undo();

    // 4. Non-square selection, offset center, color with alpha. The plugin frames everything by the
    // selection bounds: center and radii come from the 201x119 rectangle, and outside it nothing changes.
    let rect = {x: 53, y: 41, width: 201, height: 119};
    await setSelection(rect);
    dialog = await openDialog();
    await setNumber(0, -0.25);
    await setNumber(1, 0.5);
    await setNumber(2, 160);
    await setNumber(3, 0.3);
    await setColor('#3366cc');
    await page.waitForTimeout(150);
    await shot('dialog-selection');
    added = await confirmDialog();
    assert(added === 1, 'Vignette+ in a selection adds exactly one history entry (got ' + added + ')');
    let cfgB = {rect, cx: -0.25, cy: 0.5, color: [0x33, 0x66, 0xcc], alpha: 160, radius: 0.3};
    result = await compare(cfgB);
    log('selection: ' + JSON.stringify(result));
    assert(result.wrong === 0, 'selection vignette matches the plugin rule on every pixel (wrong: ' + result.wrong
        + ', first: ' + JSON.stringify(result.first) + ')');
    assert(result.changed > 1000, 'the selection vignette changed pixels (' + result.changed + ')');
    // Selection boundary: the rectangle is [53, 254) x [41, 160). Just outside is unchanged; the
    // corner just inside lies in the ramp and changed.
    for (let [x, y] of [[52, 41], [254, 100], [100, 40], [100, 160], [0, 0], [399, 299]]) {
        assert((await pixel(x, y)).join() === (await original(x, y)).join(), 'pixel (' + x + ',' + y + ') outside the selection is unchanged');
    }
    for (let [x, y] of [[53, 41], [253, 159], [53, 159], [253, 41]]) {
        let now = await pixel(x, y);
        let was = await original(x, y);
        assert(now.some((value, i) => value !== was[i]), 'selection corner pixel (' + x + ',' + y + ') is vignetted (' + now.join() + ')');
    }
    // The center of the vignette is bounds-relative: 53 + 201 * 0.375 = 128.4, 41 + 119 * 0.75 = 130.25.
    assert((await pixel(128, 130)).join() === (await original(128, 130)).join(), 'the pixel at the selection-relative center keeps the source');
    await shot('selection');
    await undo();
    result = await compare({mode: 'none', cx: 0, cy: 0, color: [0, 0, 0], alpha: 255, radius: 0.5});
    assert(result.changed === 0, 'undo restores the original pixels after the selection vignette');
    await setSelection(null);

    log('history length ' + (await historyLength()));
};
