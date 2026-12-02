// bb-transparency-001: Adjustments > Transparency (after BoltBait's Transparency adjustment).
// Level: real mouse clicks on the Adjustments menu, the entry, the checkbox and OK/Cancel; the amount is
// typed into the number input with page.fill (real input events). Pixels, history, the secondary color and
// selections are prepared and read through the app API (page.evaluate).
module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    log('document ' + size.width + 'x' + size.height);
    assert(size.width >= 400 && size.height >= 300, 'blank document is large enough for the probe');

    // Alpha ramp along x (0..255, so the first column is fully transparent), colors vary with y.
    // Stores the canvas read-back as the baseline (window.__orig).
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
                image.data[offset] = (200 + y) & 255;
                image.data[offset + 1] = (100 + x) & 255;
                image.data[offset + 2] = (50 + y * 3) & 255;
                image.data[offset + 3] = Math.round(x * 255 / (width - 1));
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
    let setSecondary = color => app(color => {
        let colors = FormRegistry.get('colorsForm');
        let previous = colors.secondaryColor.copy();
        colors.setSecondaryColor(new Color(color[0], color[1], color[2], 255));
        return [previous.red, previous.green, previous.blue];
    }, color);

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

    // Real clicks: Adjustments menu. Returns the entries once they exist.
    let openMenu = async () => {
        await click('[id="menu.layers.adjustments"]');
        await page.waitForFunction(() => document.getElementById('adjustment.transparencyEffect') !== null,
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
        await click('[id="adjustment.transparencyEffect"]');
        await page.waitForSelector('.effect-config-dialog', {timeout: 5000});
        await page.waitForTimeout(50);
        return app(() => {
            let dialog = document.querySelector('.effect-config-dialog');
            let content = dialog.querySelector('.effect-config-content');
            let checks = Array.from(content.querySelectorAll('input[type=checkbox]'));
            let range = content.querySelector('input[type=range]');
            let number = content.querySelector('input[type=number]');
            let row = range.closest('.effect-config-row');
            return {
                title: dialog.querySelector('.app-dialog-title strong').textContent,
                controlCount: content.children.length,
                sliderLabel: row.querySelector('label').textContent.trim(),
                range: {min: range.min, max: range.max, value: range.value},
                number: number.value,
                checkboxes: checks.map(input => ({checked: input.checked, label: input.parentElement.textContent.trim()}))
            };
        });
    };
    let setAmount = async amount => {
        await page.fill('.effect-config-content input[type=number]', String(amount));
        await page.waitForTimeout(30);
    };
    let confirmDialog = async () => {
        let before = await historyLength();
        await click('.effect-config-dialog button[type=submit]');
        await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
        await page.waitForFunction(count => window.app.getActiveDocumentWorkspace().getHistory()
            .getUndoStack().length > count, before, {timeout: 10000});
        return (await historyLength()) - before;
    };

    // The ported formula, computed here independently of the production code (BoltBait's Render):
    // ignore transparent pixels on: alpha 0 stays as is; off: alpha 0 takes the secondary color.
    // The plugin truncates the new alpha to a byte.
    let expectedAlpha = (a, amount) => {
        let value = amount < 0 ? a + a * (amount / 100) : a + (255 - a) * amount / 100;
        return Math.floor(Math.max(0, Math.min(255, value)));
    };

    // Compares the canvas with window.__orig. mode 'none' = unchanged; mode 'apply' = formula inside rect.
    // Alpha must match exactly everywhere. Colors of unchanged translucent pixels may drift by up to 3 on
    // the premultiplied canvas (see bb-alpha-gray-001); pixels that were fully transparent and became
    // visible must carry the secondary color within the premultiplied rounding of their new alpha.
    let compare = (mode, opts, rect) => app(({mode, opts, rect}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let data = surface.context.getImageData(0, 0, width, height).data;
        let original = window.__orig;
        let bounds = rect || {x: 0, y: 0, width, height};
        let expectedAlpha = (a, amount) => {
            let value = amount < 0 ? a + a * (amount / 100) : a + (255 - a) * amount / 100;
            return Math.floor(Math.max(0, Math.min(255, value)));
        };
        let wrongInside = 0;
        let wrongOutside = 0;
        let first = null;
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let inside = x >= bounds.x && x < bounds.x + bounds.width
                    && y >= bounds.y && y < bounds.y + bounds.height;
                let offset = (y * width + x) * 4;
                let a = original[offset + 3];
                let expected = [original[offset], original[offset + 1], original[offset + 2], a];
                let tolerance = a < 255 ? 3 : 0;
                if (inside && mode === 'apply') {
                    let alpha = expectedAlpha(a, opts.amount);
                    if (a === 0 && opts.ignore) {
                        alpha = 0;
                    } else if (a === 0) {
                        expected = [opts.secondary[0], opts.secondary[1], opts.secondary[2], alpha];
                        tolerance = alpha === 0 ? 255 : Math.ceil(255 / alpha) + 1;
                    }
                    expected[3] = alpha;
                    if (a !== 0) {
                        // Premultiplied storage: the color step grows as the new alpha shrinks.
                        tolerance = alpha === 0 || alpha >= 255 ? 3 : Math.max(3, Math.ceil(255 / alpha) + 1);
                    }
                    if (alpha === 0) {
                        // A fully transparent pixel has no color on the canvas.
                        tolerance = 255;
                    }
                }
                let same = true;
                for (let channel = 0; channel < 4; ++channel) {
                    let limit = channel < 3 ? tolerance : 0;
                    if (Math.abs(data[offset + channel] - expected[channel]) > limit) {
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
    }, {mode, opts, rect});

    let pixel = (x, y) => app(({x, y}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return Array.from(surface.context.getImageData(x, y, 1, 1).data);
    }, {x, y});
    let original = (x, y) => app(({x, y}) => {
        let width = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface().getWidth();
        let offset = (y * width + x) * 4;
        return Array.from(window.__orig.slice(offset, offset + 4));
    }, {x, y});

    let secondary = [200, 40, 90];
    let previousSecondary = await setSecondary(secondary);
    log('secondary color set to ' + secondary + ' (was ' + previousSecondary + ')');

    // 1. Menu: Transparency is listed with its icon.
    await fill();
    await openMenu();
    let entry = await app(() => {
        let element = document.getElementById('adjustment.transparencyEffect');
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
    assert(entry.text === 'Transparency', 'Adjustments lists Transparency (got ' + entry.text + ')');
    assert(entry.src !== null && entry.src.endsWith('transparency_effect.png') && entry.loaded,
        'the Transparency icon loads (src ' + entry.src + ')');
    assert(entry.siblings.includes('Sepia') || entry.siblings.length > 5, 'the existing adjustments are still listed');
    await shot('adjustments-menu');
    await closeMenus();

    // 2. Dialog: slider -100..100 default 0 labelled Transparent to Opaque, checkbox on by default.
    let dialog = await openDialog();
    log('dialog: ' + JSON.stringify(dialog));
    assert(dialog.title === 'Transparency', 'the dialog title is the effect name');
    assert(dialog.controlCount === 2 && dialog.checkboxes.length === 1, 'two controls: a slider and a checkbox');
    assert(dialog.sliderLabel === 'Transparent to Opaque', 'the slider carries the plugin label (got ' + dialog.sliderLabel + ')');
    assert(dialog.range.min === '-100' && dialog.range.max === '100' && dialog.range.value === '0'
        && dialog.number === '0', 'the amount runs from -100 to 100 and defaults to 0');
    assert(dialog.checkboxes[0].label === 'Ignore transparent pixels' && dialog.checkboxes[0].checked === true,
        'the checkbox is "Ignore transparent pixels" and is on by default (as in the plugin)');
    await shot('dialog');

    // 2a. Cancel after a preview leaves pixels and history alone.
    let before = await historyLength();
    await setAmount(-50);
    let preview = await compare('apply', {amount: -50, ignore: true, secondary}, null);
    assert(preview.wrongInside === 0, 'the preview shows the -50 result (wrong: ' + preview.wrongInside + ')');
    await click('.effect-config-footer button[type=button]');
    await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    let result = await compare('none', {}, null);
    assert(result.wrongInside === 0, 'Cancel restores the original pixels (wrong: ' + result.wrongInside + ')');

    // 3. Amount 0 (default, OK straight away): every pixel unchanged, with Ignore on and off.
    await fill();
    dialog = await openDialog();
    let added = await confirmDialog();
    assert(added === 1, 'amount 0 adds exactly one history entry (got ' + added + ')');
    result = await compare('none', {}, null);
    assert(result.wrongInside === 0, 'amount 0 leaves pixels unchanged (wrong: ' + result.wrongInside
        + ', first: ' + JSON.stringify(result.first) + ')');
    await undo();

    // 4. Negative amount, Ignore on (default): alpha drops, transparent pixels stay.
    await fill();
    dialog = await openDialog();
    await setAmount(-50);
    added = await confirmDialog();
    assert(added === 1, 'amount -50 adds exactly one history entry (got ' + added + ')');
    result = await compare('apply', {amount: -50, ignore: true, secondary}, null);
    log('amount -50 full image: ' + JSON.stringify(result));
    assert(result.wrongInside === 0, 'amount -50 matches the ported formula on every pixel (wrong: '
        + result.wrongInside + ', first: ' + JSON.stringify(result.first) + ')');
    let mid = size.width >> 1;
    let probeBefore = await original(mid, 10);
    let probeAfter = await pixel(mid, 10);
    log('sample (' + mid + ',10): alpha ' + probeBefore[3] + ' -> ' + probeAfter[3]);
    assert(probeBefore[3] > 0 && probeBefore[3] < 255 && probeAfter[3] === expectedAlpha(probeBefore[3], -50)
        && probeAfter[3] < probeBefore[3], 'a semi-transparent sample gets lower alpha');
    await undo();
    result = await compare('none', {}, null);
    assert(result.wrongInside === 0, 'undo restores the original after -50 (wrong: ' + result.wrongInside + ')');
    await redo();
    result = await compare('apply', {amount: -50, ignore: true, secondary}, null);
    assert(result.wrongInside === 0, 'redo reapplies -50');
    await undo();

    // 5. Positive amount, Ignore on: alpha rises, fully transparent pixels stay transparent.
    await fill();
    dialog = await openDialog();
    await setAmount(40);
    added = await confirmDialog();
    assert(added === 1, 'amount 40 adds exactly one history entry (got ' + added + ')');
    result = await compare('apply', {amount: 40, ignore: true, secondary}, null);
    log('amount 40 ignore on: ' + JSON.stringify(result));
    assert(result.wrongInside === 0, 'amount 40 matches the ported formula on every pixel (wrong: '
        + result.wrongInside + ', first: ' + JSON.stringify(result.first) + ')');
    probeAfter = await pixel(mid, 10);
    assert(probeAfter[3] === expectedAlpha(probeBefore[3], 40) && probeAfter[3] > probeBefore[3],
        'a semi-transparent sample gets higher alpha (' + probeBefore[3] + ' -> ' + probeAfter[3] + ')');
    let transparent = await pixel(0, 10);
    assert(transparent[3] === 0, 'with Ignore on, a fully transparent pixel stays transparent');
    await shot('amount-40-ignore-on');
    await undo();
    result = await compare('none', {}, null);
    assert(result.wrongInside === 0, 'undo restores the original after +40');

    // 6. Positive amount, Ignore off (real click on the checkbox): transparent pixels take the secondary color.
    await fill();
    dialog = await openDialog();
    await click('.effect-config-dialog .effect-config-content input[type=checkbox]');
    let checked = await app(() => document.querySelector('.effect-config-content input[type=checkbox]').checked);
    assert(checked === false, 'clicking the checkbox turns Ignore transparent pixels off');
    await setAmount(40);
    added = await confirmDialog();
    assert(added === 1, 'amount 40 with Ignore off adds exactly one history entry (got ' + added + ')');
    result = await compare('apply', {amount: 40, ignore: false, secondary}, null);
    log('amount 40 ignore off: ' + JSON.stringify(result));
    assert(result.wrongInside === 0, 'amount 40 with Ignore off matches the ported formula (wrong: '
        + result.wrongInside + ', first: ' + JSON.stringify(result.first) + ')');
    transparent = await pixel(0, 10);
    let want = expectedAlpha(0, 40);
    assert(transparent[3] === want && want === 102, 'a fully transparent pixel gets alpha 102 (got ' + transparent[3] + ')');
    assert(Math.abs(transparent[0] - secondary[0]) <= 3 && Math.abs(transparent[1] - secondary[1]) <= 3
        && Math.abs(transparent[2] - secondary[2]) <= 3,
        'and the secondary color ' + secondary + ' (got ' + transparent + ')');
    await shot('amount-40-ignore-off');
    await undo();
    result = await compare('none', {}, null);
    assert(result.wrongInside === 0, 'undo restores the original after +40 with Ignore off');

    // 7. Selection: only the selected rectangle changes. Ignore is remembered off from the last run;
    // the checkbox is read back so the probe compares against what the dialog really used.
    let rect = {x: 101, y: 53, width: 211, height: 97};
    await fill();
    await setSelection(rect);
    dialog = await openDialog();
    let ignore = dialog.checkboxes[0].checked;
    log('remembered Ignore transparent pixels: ' + ignore);
    assert(ignore === false, 'the dialog remembers the last values (Ignore off)');
    await setAmount(-70);
    added = await confirmDialog();
    assert(added === 1, 'a selection apply adds exactly one history entry (got ' + added + ')');
    result = await compare('apply', {amount: -70, ignore, secondary}, rect);
    log('selection: ' + JSON.stringify(result));
    assert(result.wrongInside === 0 && result.wrongOutside === 0,
        'Transparency only changes the selection (inside wrong: ' + result.wrongInside
        + ', outside wrong: ' + result.wrongOutside + ', first: ' + JSON.stringify(result.first) + ')');
    await undo();
    result = await compare('none', {}, null);
    assert(result.wrongInside === 0, 'undo restores the original after a selection apply');
    await setSelection(null);

    await setSecondary(previousSecondary);
};
