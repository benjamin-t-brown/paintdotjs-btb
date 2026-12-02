// bb-temperature-001: Adjustments > Temperature/Tint (after BoltBait's Temperature/Tint adjustment).
// Level: real mouse clicks on the Adjustments menu, the entry, the checkbox and OK/Cancel; slider values are typed
// into the number inputs with page.fill (real input events). Pixels, history and selections are prepared and read
// through the app API (page.evaluate). Expected pixels come from the plugin source's Render loop
// (R += temperature, B -= temperature, G += tint, clamped to 0..255; "Preview original image" leaves pixels as
// they are), written here independently of the production code, plus hand-computed patch samples.
module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    log('document ' + size.width + 'x' + size.height);
    assert(size.width >= 400 && size.height >= 300, 'blank document is large enough for the probe');

    // Patches: gray (128,128,128) at 10,10 40x40 and saturated (240,20,250) at 60,10 40x40, on a ramp image
    // (red along x, green along y, blue mixed). Stores the canvas read-back as the baseline (window.__orig).
    let fill = () => app(() => {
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
                    (x * 3 + y * 5) & 255];
                if (y >= 10 && y < 50 && x >= 10 && x < 50) {
                    color = [128, 128, 128];
                } else if (y >= 10 && y < 50 && x >= 60 && x < 100) {
                    color = [240, 20, 250];
                }
                image.data[offset] = color[0];
                image.data[offset + 1] = color[1];
                image.data[offset + 2] = color[2];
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
        await page.waitForFunction(() => document.getElementById('adjustment.temperatureAndTintEffect') !== null,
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
                    checked: check === null ? null : check.checked
                };
            })
        };
    });
    // Opens the dialog with real clicks and returns what it shows.
    let openDialog = async () => {
        await openMenu();
        await click('[id="adjustment.temperatureAndTintEffect"]');
        await page.waitForSelector('.effect-config-dialog', {timeout: 5000});
        await page.waitForTimeout(50);
        return readDialog();
    };
    // Types a value into the number input of the 1-based slider row.
    let setControl = async (index, amount) => {
        await page.fill('.effect-config-content .effect-config-row:nth-child(' + index + ') input[type=number]',
            String(amount));
        await page.waitForTimeout(30);
    };
    // Sets both sliders and the checkbox (always all three: the dialog may remember the previous run).
    let setControls = async (temperature, tint, original) => {
        await setControl(1, temperature);
        await setControl(2, tint);
        let checked = await app(() => document.querySelector('.effect-config-content .effect-config-checkbox input').checked);
        if (checked !== original) {
            await click('.effect-config-content .effect-config-checkbox input');
            await page.waitForTimeout(30);
        }
    };
    let confirmDialog = async () => {
        let before = await historyLength();
        await click('.effect-config-dialog button[type=submit]');
        await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
        await page.waitForFunction(count => window.app.getActiveDocumentWorkspace().getHistory()
            .getUndoStack().length > count, before, {timeout: 10000});
        return (await historyLength()) - before;
    };

    // Compares the canvas with window.__orig. mode 'none' = unchanged; mode 'apply' = the plugin's Render loop
    // inside rect (values = [temperature, tint]). Alpha is 255 everywhere, so the read-back is exact.
    let compare = (mode, values, rect) => app(({mode, values, rect}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let data = surface.context.getImageData(0, 0, width, height).data;
        let original = window.__orig;
        let bounds = rect || {x: 0, y: 0, width, height};
        let clamp = value => Math.max(0, Math.min(255, value));
        let [temperature, tint] = values || [0, 0];
        let wrongInside = 0;
        let wrongOutside = 0;
        let changedInside = 0;
        let first = null;
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let inside = x >= bounds.x && x < bounds.x + bounds.width
                    && y >= bounds.y && y < bounds.y + bounds.height;
                let offset = (y * width + x) * 4;
                let expected = [original[offset], original[offset + 1], original[offset + 2], 255];
                if (inside && mode === 'apply') {
                    expected = [clamp(original[offset] + temperature), clamp(original[offset + 1] + tint),
                        clamp(original[offset + 2] - temperature), 255];
                }
                let same = true;
                for (let channel = 0; channel < 4; ++channel) {
                    if (data[offset + channel] !== expected[channel]) {
                        same = false;
                    }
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
    }, {mode, values, rect});

    let pixel = (x, y) => app(({x, y}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return Array.from(surface.context.getImageData(x, y, 1, 1).data);
    }, {x, y});
    let same = (a, b) => a.length === b.length && a.every((value, index) => value === b[index]);

    // 1. Menu: a single Temperature/Tint entry with the prepared icon, next to the other adjustments.
    await fill();
    await openMenu();
    let entry = await app(() => {
        let element = document.getElementById('adjustment.temperatureAndTintEffect');
        let image = element.querySelector('img.icon');
        let texts = Array.from(element.parentElement.children).map(child =>
            (child.querySelector('.text') || child).textContent.trim()).filter(text => text !== '');
        return {
            text: (element.querySelector('.text') || element).textContent.trim(),
            src: image === null ? null : image.getAttribute('src'),
            loaded: image !== null && image.complete && image.naturalWidth > 0,
            siblings: texts,
            idCount: document.querySelectorAll('[id="adjustment.temperatureAndTintEffect"]').length
        };
    });
    log('Adjustments: ' + entry.siblings.join(' | '));
    assert(entry.text === 'Temperature/Tint', 'Adjustments lists Temperature/Tint (got ' + entry.text + ')');
    assert(entry.idCount === 1 && entry.siblings.filter(text => /temperature/i.test(text)).length === 1,
        'there is exactly one Temperature/Tint entry');
    assert(entry.src !== null && entry.src.endsWith('bb_temperature_effect.png') && entry.loaded,
        'the prepared icon loads (src ' + entry.src + ')');
    assert(entry.siblings.includes('Sepia') && entry.siblings.includes('Transparency')
        && entry.siblings.includes('Color Balance'), 'the existing adjustments are still listed');
    await shot('adjustments-menu');
    await closeMenus();

    // 2. Dialog: Temperature and Tint sliders -100..100 default 0, then the "Preview original image" checkbox (off).
    let dialog = await openDialog();
    log('dialog: ' + JSON.stringify(dialog));
    assert(dialog.title === 'Temperature/Tint', 'the dialog title is the effect name (got ' + dialog.title + ')');
    assert(dialog.controlCount === 3, 'three controls (got ' + dialog.controlCount + ')');
    ['Temperature', 'Tint'].forEach((label, index) => {
        let row = dialog.rows[index];
        assert(row.label === label, 'control ' + (index + 1) + ' is labelled ' + label + ' (got ' + row.label + ')');
        assert(row.min === '-100' && row.max === '100' && row.value === '0' && row.number === '0',
            label + ' runs from -100 to 100 and defaults to 0');
    });
    assert(dialog.rows[0].track.includes('effect-range-temperature') && dialog.rows[1].track.includes('effect-range-tint'),
        'the sliders use the temperature and tint tracks');
    assert(dialog.rows[2].label === 'Preview original image' && dialog.rows[2].checked === false,
        'the checkbox reads "Preview original image" and starts unchecked (got ' + JSON.stringify(dialog.rows[2]) + ')');
    await shot('dialog');

    // 2a. Cancel after a preview leaves pixels and history alone.
    let before = await historyLength();
    await setControls(40, 30, false);
    let preview = await compare('apply', [40, 30], null);
    assert(preview.wrongInside === 0 && preview.changedInside > 1000,
        'the preview shows the +40/+30 result (wrong: ' + preview.wrongInside + ')');
    await shot('preview-warm');
    await click('.effect-config-footer button[type=button]');
    await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    let result = await compare('none', null, null);
    assert(result.wrongInside === 0, 'Cancel restores the original pixels (wrong: ' + result.wrongInside + ')');

    // Runs one case: sets the controls, commits, compares every pixel with the Render loop, samples both patches.
    let measured = [];
    let runCase = async (name, temperature, tint, original, grayExpected, saturatedExpected) => {
        await fill();
        await openDialog();
        await setControls(temperature, tint, original);
        let added = await confirmDialog();
        assert(added === 1, name + ' adds exactly one history entry (got ' + added + ')');
        let compared = await compare(original ? 'none' : 'apply', [temperature, tint], null);
        assert(compared.wrongInside === 0, name + ' matches the plugin formula on every pixel (wrong: '
            + compared.wrongInside + ', first: ' + JSON.stringify(compared.first) + ')');
        let gray = await pixel(30, 30);
        let saturated = await pixel(80, 30);
        measured.push({name, temperature, tint, original, gray, saturated});
        log(name + ': gray ' + gray + ', saturated ' + saturated);
        assert(same(gray, grayExpected), name + ' gray patch is ' + grayExpected + ' (got ' + gray + ')');
        assert(same(saturated, saturatedExpected), name + ' saturated patch is ' + saturatedExpected
            + ' (got ' + saturated + ')');
        await shot(name.replace(/[^a-z0-9]+/gi, '-').toLowerCase());
        await undo();
        compared = await compare('none', null, null);
        assert(compared.wrongInside === 0, name + ': undo restores the original (wrong: ' + compared.wrongInside + ')');
    };

    // 3. Neutral, warm, cool, both tint directions, and the checkbox. Expected patch values are worked out by hand
    // from R+t, G+tint, B-t: gray (128,128,128) and saturated (240,20,250), clamped.
    await runCase('neutral', 0, 0, false, [128, 128, 128, 255], [240, 20, 250, 255]);
    await runCase('warm +40', 40, 0, false, [168, 128, 88, 255], [255, 20, 210, 255]);
    await runCase('cool -40', -40, 0, false, [88, 128, 168, 255], [200, 20, 255, 255]);
    await runCase('tint +30 (green)', 0, 30, false, [128, 158, 128, 255], [240, 50, 250, 255]);
    await runCase('tint -30 (magenta)', 0, -30, false, [128, 98, 128, 255], [240, 0, 250, 255]);
    await runCase('warm 100 tint -100 clamps', 100, -100, false, [228, 28, 28, 255], [255, 0, 150, 255]);
    await runCase('cool -100 tint 100 clamps', -100, 100, false, [28, 228, 228, 255], [140, 120, 255, 255]);
    await runCase('preview original image', 40, 30, true, [128, 128, 128, 255], [240, 20, 250, 255]);
    await app(measured => window.__measured = measured, measured);

    // 3a. Ticking the checkbox in an open dialog shows the original at once; unticking brings the effect back.
    await fill();
    await openDialog();
    await setControls(40, 30, false);
    result = await compare('apply', [40, 30], null);
    assert(result.wrongInside === 0, 'effect visible before ticking');
    await click('.effect-config-content .effect-config-checkbox input');
    await page.waitForTimeout(60);
    result = await compare('none', null, null);
    assert(result.wrongInside === 0, 'ticking Preview original image shows the original (wrong: ' + result.wrongInside + ')');
    await click('.effect-config-content .effect-config-checkbox input');
    await page.waitForTimeout(60);
    result = await compare('apply', [40, 30], null);
    assert(result.wrongInside === 0, 'unticking brings the effect back (wrong: ' + result.wrongInside + ')');
    await click('.effect-config-footer button[type=button]');
    await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    result = await compare('none', null, null);
    assert(result.wrongInside === 0, 'Cancel after toggling restores the original');

    // 4. Redo reapplies.
    await fill();
    await openDialog();
    await setControls(25, -15, false);
    let added = await confirmDialog();
    assert(added === 1, 'an apply adds exactly one history entry (got ' + added + ')');
    await undo();
    result = await compare('none', null, null);
    assert(result.wrongInside === 0, 'undo restores the original');
    await redo();
    result = await compare('apply', [25, -15], null);
    assert(result.wrongInside === 0, 'redo reapplies the effect (wrong: ' + result.wrongInside + ')');
    await undo();

    // 5. Selection: only the selected rectangle changes, down to the edge pixels.
    let rect = {x: 30, y: 20, width: 100, height: 60};
    await fill();
    await setSelection(rect);
    await openDialog();
    await setControls(-35, 45, false);
    added = await confirmDialog();
    assert(added === 1, 'a selection apply adds exactly one history entry (got ' + added + ')');
    result = await compare('apply', [-35, 45], rect);
    log('selection: ' + JSON.stringify(result));
    assert(result.wrongInside === 0 && result.wrongOutside === 0,
        'Temperature/Tint only changes the selection (inside wrong: ' + result.wrongInside
        + ', outside wrong: ' + result.wrongOutside + ', first: ' + JSON.stringify(result.first) + ')');
    let edges = {
        insideFirst: await pixel(rect.x, rect.y),
        insideLast: await pixel(rect.x + rect.width - 1, rect.y + rect.height - 1),
        outsideLeft: await pixel(rect.x - 1, rect.y),
        outsideRight: await pixel(rect.x + rect.width, rect.y),
        outsideBelow: await pixel(rect.x, rect.y + rect.height)
    };
    let originalAt = (x, y) => app(({x, y}) => {
        let width = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface().getWidth();
        let offset = (y * width + x) * 4;
        return Array.from(window.__orig.slice(offset, offset + 4));
    }, {x, y});
    log('edges: ' + JSON.stringify(edges));
    let firstOriginal = await originalAt(rect.x, rect.y);
    assert(!same(edges.insideFirst, firstOriginal), 'the first selected pixel changed');
    assert(same(edges.outsideLeft, await originalAt(rect.x - 1, rect.y))
        && same(edges.outsideRight, await originalAt(rect.x + rect.width, rect.y))
        && same(edges.outsideBelow, await originalAt(rect.x, rect.y + rect.height)),
        'pixels just outside the selection are untouched');
    await shot('selection');
    await undo();
    result = await compare('none', null, null);
    assert(result.wrongInside === 0, 'undo restores the original after a selection apply');
    await setSelection(null);
};
