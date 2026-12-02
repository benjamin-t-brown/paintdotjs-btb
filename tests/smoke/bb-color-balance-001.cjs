// bb-color-balance-001: Adjustments > Color Balance (after BoltBait's Color Balance adjustment).
// Level: real mouse clicks on the Adjustments menu, the entry and OK/Cancel; slider values are typed into the
// number inputs with page.fill (real input events). Pixels, history and selections are prepared and read
// through the app API (page.evaluate). The expected pixels are computed in this probe from the plugin formula
// (independently of the production code).
module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    log('document ' + size.width + 'x' + size.height);
    assert(size.width >= 400 && size.height >= 300, 'blank document is large enough for the probe');

    // Opaque image: red ramps along x (0..255), green along y, blue mixes both. Stores the canvas read-back
    // as the baseline (window.__orig).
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
                image.data[offset] = Math.round(x * 255 / (width - 1));
                image.data[offset + 1] = Math.round(y * 255 / (height - 1));
                image.data[offset + 2] = (x * 3 + y * 5) & 255;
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
        let box = await page.evaluate(selector => {
            let element = document.querySelector(selector);
            let rect = element.getBoundingClientRect();
            return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
        }, selector);
        return box;
    };
    let click = async selector => {
        let box = await center(selector);
        await page.mouse.click(box.x, box.y);
    };

    let openMenu = async () => {
        await click('[id="menu.layers.adjustments"]');
        await page.waitForFunction(() => document.getElementById('adjustment.colorBalanceEffect') !== null,
            null, {timeout: 5000});
    };
    let closeMenus = async () => {
        await page.keyboard.press('Escape');
        await page.mouse.click(5, 400);
        await page.waitForTimeout(30);
    };

    // Opens the dialog with real clicks and returns what it shows.
    let openDialog = async () => {
        await openMenu();
        await click('[id="adjustment.colorBalanceEffect"]');
        await page.waitForSelector('.effect-config-dialog', {timeout: 5000});
        await page.waitForTimeout(50);
        return app(() => {
            let dialog = document.querySelector('.effect-config-dialog');
            let content = dialog.querySelector('.effect-config-content');
            return {
                title: dialog.querySelector('.app-dialog-title strong').textContent,
                controlCount: content.children.length,
                rows: Array.from(content.children).map(row => {
                    let range = row.querySelector('input[type=range]');
                    let number = row.querySelector('input[type=number]');
                    return {
                        label: row.querySelector('label').textContent.trim(),
                        min: range.min, max: range.max, value: range.value, number: number.value
                    };
                })
            };
        });
    };
    // Types a value into the number input of the 1-based control row.
    let setControl = async (index, amount) => {
        await page.fill('.effect-config-content .effect-config-row:nth-child(' + index + ') input[type=number]',
            String(amount));
        await page.waitForTimeout(30);
    };
    let setControls = async values => {
        // Always set every control: the dialog may remember the previous run's values.
        for (let i = 0; i < values.length; ++i) {
            await setControl(i + 1, values[i]);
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

    // Compares the canvas with window.__orig. mode 'none' = unchanged; mode 'apply' = the ported formula
    // inside rect (values = [cyanRed, magentaGreen, yellowBlue, brightness, contrast]). Alpha is 255
    // everywhere, so the canvas read-back is exact; tolerance covers only the rounding of the
    // brightness/contrast step.
    let compare = (mode, values, rect, tolerance) => app(({mode, values, rect, tolerance}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let data = surface.context.getImageData(0, 0, width, height).data;
        let original = window.__orig;
        let bounds = rect || {x: 0, y: 0, width, height};
        let clamp = value => Math.max(0, Math.min(255, value));
        let [cyanRed, magentaGreen, yellowBlue, brightness, contrast] = values || [0, 0, 0, 0, 0];
        // Paint.NET Brightness / Contrast, then the plugin's channel shifts (C# integer division truncates).
        let balance = (r, g, b) => {
            let intensity = Math.round(r * 0.299 + g * 0.587 + b * 0.114);
            let multiply = 1;
            let divide = 1;
            if (contrast < 0) {
                multiply = contrast + 100;
                divide = 100;
            } else if (contrast > 0) {
                multiply = 100;
                divide = 100 - contrast;
            }
            let adjusted;
            if (divide === 0) {
                let value = intensity + brightness < 128 ? 0 : 255;
                adjusted = [value, value, value];
            } else {
                let shift = divide === 100
                    ? (intensity - 127) * multiply / divide + 127 - intensity + brightness
                    : (intensity - 127 + brightness) * multiply / divide + 127 - intensity;
                adjusted = [clamp(Math.round(r + shift)), clamp(Math.round(g + shift)), clamp(Math.round(b + shift))];
            }
            let red = adjusted[0] + cyanRed - Math.trunc(magentaGreen / 2) - Math.trunc(yellowBlue / 2);
            let green = adjusted[1] - Math.trunc(cyanRed / 2) + magentaGreen - Math.trunc(yellowBlue / 2);
            let blue = adjusted[2] - Math.trunc(cyanRed / 2) - Math.trunc(magentaGreen / 2) + yellowBlue;
            return [clamp(red), clamp(green), clamp(blue)];
        };
        let wrongInside = 0;
        let wrongOutside = 0;
        let first = null;
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let inside = x >= bounds.x && x < bounds.x + bounds.width
                    && y >= bounds.y && y < bounds.y + bounds.height;
                let offset = (y * width + x) * 4;
                let expected = [original[offset], original[offset + 1], original[offset + 2], 255];
                if (inside && mode === 'apply') {
                    expected = balance(original[offset], original[offset + 1], original[offset + 2]).concat([255]);
                }
                let same = true;
                for (let channel = 0; channel < 4; ++channel) {
                    if (Math.abs(data[offset + channel] - expected[channel]) > (channel < 3 ? tolerance : 0)) {
                        same = false;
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
        return {wrongInside, wrongOutside, first};
    }, {mode, values, rect, tolerance});

    let pixel = (x, y) => app(({x, y}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return Array.from(surface.context.getImageData(x, y, 1, 1).data);
    }, {x, y});
    let original = (x, y) => app(({x, y}) => {
        let width = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface().getWidth();
        let offset = (y * width + x) * 4;
        return Array.from(window.__orig.slice(offset, offset + 4));
    }, {x, y});

    // 1. Menu: Color Balance is listed with its icon, next to the other adjustments.
    await fill();
    await openMenu();
    let entry = await app(() => {
        let element = document.getElementById('adjustment.colorBalanceEffect');
        let image = element.querySelector('img.icon');
        return {
            text: (element.querySelector('.text') || element).textContent.trim(),
            src: image === null ? null : image.getAttribute('src'),
            loaded: image !== null && image.complete && image.naturalWidth > 0,
            siblings: Array.from(element.parentElement.children).map(child =>
                (child.querySelector('.text') || child).textContent.trim()).filter(text => text !== '')
        };
    });
    log('Adjustments: ' + entry.siblings.join(' | '));
    assert(entry.text === 'Color Balance', 'Adjustments lists Color Balance (got ' + entry.text + ')');
    assert(entry.src !== null && entry.src.endsWith('color_balance_effect.png') && entry.loaded,
        'the Color Balance icon loads (src ' + entry.src + ')');
    assert(entry.siblings.includes('Sepia') && entry.siblings.includes('Transparency'),
        'the existing adjustments are still listed');
    await shot('adjustments-menu');
    await closeMenus();

    // 2. Dialog: five sliders, -100..100, default 0, with the plugin labels.
    let dialog = await openDialog();
    log('dialog: ' + JSON.stringify(dialog));
    assert(dialog.title === 'Color Balance', 'the dialog title is the effect name (got ' + dialog.title + ')');
    assert(dialog.controlCount === 5 && dialog.rows.length === 5, 'five controls');
    let labels = ['Cyan - Red', 'Magenta - Green', 'Yellow - Blue', 'Brightness / Contrast', 'Contrast'];
    dialog.rows.forEach((row, index) => {
        assert(row.label === labels[index], 'control ' + (index + 1) + ' is labelled ' + labels[index]
            + ' (got ' + row.label + ')');
        assert(row.min === '-100' && row.max === '100' && row.value === '0' && row.number === '0',
            'control ' + (index + 1) + ' runs from -100 to 100 and defaults to 0');
    });
    await shot('dialog');

    // 2a. Cancel after a preview leaves pixels and history alone.
    let before = await historyLength();
    await setControl(1, 40);
    let preview = await compare('apply', [40, 0, 0, 0, 0], null, 0);
    assert(preview.wrongInside === 0, 'the preview shows the Cyan-Red +40 result (wrong: ' + preview.wrongInside + ')');
    await click('.effect-config-footer button[type=button]');
    await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    let result = await compare('none', null, null, 0);
    assert(result.wrongInside === 0, 'Cancel restores the original pixels (wrong: ' + result.wrongInside + ')');

    // 3. Defaults (OK straight away): every pixel unchanged, one history entry.
    await fill();
    dialog = await openDialog();
    log('second open shows: ' + dialog.rows.map(row => row.number).join(','));
    await setControls([0, 0, 0, 0, 0]);
    let added = await confirmDialog();
    assert(added === 1, 'the defaults add exactly one history entry (got ' + added + ')');
    result = await compare('none', null, null, 0);
    assert(result.wrongInside === 0, 'the defaults leave the image unchanged (wrong: ' + result.wrongInside
        + ', first: ' + JSON.stringify(result.first) + ')');
    await undo();

    // 4. Cyan-Red +40 only: red +40, green -20, blue -20 (the plugin's halves).
    await fill();
    await openDialog();
    await setControls([40, 0, 0, 0, 0]);
    added = await confirmDialog();
    assert(added === 1, 'Cyan-Red +40 adds exactly one history entry (got ' + added + ')');
    result = await compare('apply', [40, 0, 0, 0, 0], null, 0);
    log('Cyan-Red +40 full image: ' + JSON.stringify(result));
    assert(result.wrongInside === 0, 'Cyan-Red +40 matches the ported formula on every pixel (wrong: '
        + result.wrongInside + ', first: ' + JSON.stringify(result.first) + ')');
    let sx = Math.round(100 / 255 * (size.width - 1));
    let sy = Math.round(150 / 255 * (size.height - 1));
    let sampleBefore = await original(sx, sy);
    let sampleAfter = await pixel(sx, sy);
    log('sample (' + sx + ',' + sy + '): ' + sampleBefore + ' -> ' + sampleAfter);
    assert(sampleAfter[0] === sampleBefore[0] + 40 && sampleAfter[1] === sampleBefore[1] - 20
        && sampleAfter[2] === sampleBefore[2] - 20, 'toward Red the red channel rises by exactly 40 at the sample '
        + '(green and blue drop by 20)');
    await shot('cyan-red-40');
    await undo();
    result = await compare('none', null, null, 0);
    assert(result.wrongInside === 0, 'undo restores the original pixels (wrong: ' + result.wrongInside + ')');
    await redo();
    result = await compare('apply', [40, 0, 0, 0, 0], null, 0);
    assert(result.wrongInside === 0, 'redo reapplies Cyan-Red +40');
    await undo();

    // 5. All three color sliders with odd values (the halves truncate toward zero: -31 / 2 = -15).
    await fill();
    await openDialog();
    await setControls([-31, 25, -15, 0, 0]);
    added = await confirmDialog();
    assert(added === 1, 'a three-slider apply adds exactly one history entry (got ' + added + ')');
    result = await compare('apply', [-31, 25, -15, 0, 0], null, 0);
    log('colors -31/25/-15 full image: ' + JSON.stringify(result));
    assert(result.wrongInside === 0, 'odd color values match the ported formula on every pixel (wrong: '
        + result.wrongInside + ', first: ' + JSON.stringify(result.first) + ')');
    await undo();
    result = await compare('none', null, null, 0);
    assert(result.wrongInside === 0, 'undo restores the original after the three-slider apply');

    // 6. Brightness and the fifth control (contrast) feed Paint.NET's Brightness / Contrast first.
    await fill();
    await openDialog();
    await setControls([10, 0, 0, 20, 30]);
    added = await confirmDialog();
    assert(added === 1, 'a brightness/contrast apply adds exactly one history entry (got ' + added + ')');
    result = await compare('apply', [10, 0, 0, 20, 30], null, 1);
    log('brightness 20 contrast 30 + Cyan-Red 10: ' + JSON.stringify(result));
    assert(result.wrongInside === 0, 'brightness and contrast match the ported formula within 1 (wrong: '
        + result.wrongInside + ', first: ' + JSON.stringify(result.first) + ')');
    let changed = await compare('none', null, null, 0);
    assert(changed.wrongInside > 1000, 'the image really changed (' + changed.wrongInside + ' pixels differ)');
    await shot('brightness-contrast');
    await undo();
    result = await compare('none', null, null, 0);
    assert(result.wrongInside === 0, 'undo restores the original after brightness/contrast');

    // 7. Selection: only the selected rectangle changes.
    let rect = {x: 101, y: 53, width: 211, height: 97};
    await fill();
    await setSelection(rect);
    await openDialog();
    await setControls([0, -60, 35, 0, 0]);
    added = await confirmDialog();
    assert(added === 1, 'a selection apply adds exactly one history entry (got ' + added + ')');
    result = await compare('apply', [0, -60, 35, 0, 0], rect, 0);
    log('selection: ' + JSON.stringify(result));
    assert(result.wrongInside === 0 && result.wrongOutside === 0,
        'Color Balance only changes the selection (inside wrong: ' + result.wrongInside
        + ', outside wrong: ' + result.wrongOutside + ', first: ' + JSON.stringify(result.first) + ')');
    await undo();
    result = await compare('none', null, null, 0);
    assert(result.wrongInside === 0, 'undo restores the original after a selection apply');
    await setSelection(null);
};
