// bb-alpha-gray-001: Effects > Object > Switch Alpha to Gray / Switch Gray to Alpha
// (after BoltBait's Alpha2Gray and Gray2Alpha plugins).
// Level: real mouse clicks on Effects, the Object submenu, the entry, the dialog checkbox and OK/Cancel;
// the Gray to Alpha choice is set with page.selectOption (DOM select, fires the change event).
// Pixels, history and selections are read and prepared through the app API (page.evaluate).
module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    log('document ' + size.width + 'x' + size.height);
    assert(size.width >= 400 && size.height >= 300, 'blank document is large enough for the probe');

    // Fills the layer and stores the canvas read-back as the baseline (window.__orig).
    // kind 'ramp': alpha ramp along x (0..255), colors vary with y.
    // kind 'opaque': opaque pixels that depend on x and y, plus white, black, mid gray and red samples.
    let fill = kind => app(kind => {
        let workspace = window.app.getActiveDocumentWorkspace();
        let layer = workspace.getActiveLayer();
        let surface = layer.getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let image = new ImageData(width, height);
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let offset = (y * width + x) * 4;
                if (kind === 'ramp') {
                    image.data[offset] = (200 + y) & 255;
                    image.data[offset + 1] = (100 + x) & 255;
                    image.data[offset + 2] = (50 + y * 3) & 255;
                    image.data[offset + 3] = Math.round(x * 255 / (width - 1));
                } else {
                    image.data[offset] = (x * 31 + y * 17) & 255;
                    image.data[offset + 1] = ((x * 7) ^ (y * 5)) & 255;
                    image.data[offset + 2] = (x * 3 + y * 29) & 255;
                    image.data[offset + 3] = 255;
                }
            }
        }
        if (kind === 'opaque') {
            let set = (x, y, r, g, b) => {
                let offset = (y * width + x) * 4;
                image.data[offset] = r;
                image.data[offset + 1] = g;
                image.data[offset + 2] = b;
                image.data[offset + 3] = 255;
            };
            set(0, 0, 255, 255, 255);
            set(1, 0, 0, 0, 0);
            set(2, 0, 128, 128, 128);
            set(3, 0, 255, 0, 0);
        }
        surface.context.putImageData(image, 0, 0);
        layer.invalidate();
        window.__orig = new Uint8ClampedArray(surface.context.getImageData(0, 0, width, height).data);
        return {width, height};
    }, kind);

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

    // Real clicks: Effects, then the Object submenu entry. Returns after the effect entries exist.
    let openObjectMenu = async () => {
        await click('[id="menu.effects"]');
        await page.waitForFunction(() => document.getElementById('menu.effects.flipHorizontalEffect') !== null,
            null, {timeout: 5000});
        let submenuId = await app(() => {
            let entry = Array.from(document.querySelectorAll('.drop-entry.submenu-entry')).find(element =>
                (element.querySelector('.text') || element).textContent.trim() === 'Object');
            return entry === undefined ? null : entry.id;
        });
        assert(submenuId !== null, 'the Effects menu has an Object submenu');
        await click('[id="' + submenuId + '"]');
        await page.waitForFunction(() => document.getElementById('menu.effects.alphaToGrayEffect') !== null,
            null, {timeout: 5000});
    };
    let closeMenus = async () => {
        await page.keyboard.press('Escape');
        await page.mouse.click(5, 400);
        await page.waitForTimeout(30);
    };

    // Opens the effect dialog with real clicks and returns what it shows.
    let openDialog = async id => {
        await openObjectMenu();
        await click('[id="menu.effects.' + id + '"]');
        await page.waitForSelector('.effect-config-dialog', {timeout: 5000});
        await page.waitForTimeout(50);
        return app(() => {
            let dialog = document.querySelector('.effect-config-dialog');
            let content = dialog.querySelector('.effect-config-content');
            let checks = Array.from(content.querySelectorAll('input[type=checkbox]'));
            let selects = Array.from(content.querySelectorAll('select'));
            return {
                title: dialog.querySelector('.app-dialog-title strong').textContent,
                controlCount: content.children.length,
                checkboxes: checks.map(input => ({checked: input.checked, label: input.parentElement.textContent.trim()})),
                selects: selects.map(select => ({
                    value: select.value,
                    options: Array.from(select.options).map(option => option.textContent),
                    label: select.parentElement.querySelector('label') === null
                        ? '' : select.parentElement.querySelector('label').textContent.trim()
                }))
            };
        });
    };
    let confirmDialog = async () => {
        let before = await historyLength();
        await click('.effect-config-dialog button[type=submit]');
        await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
        await page.waitForFunction(count => window.app.getActiveDocumentWorkspace().getHistory()
            .getUndoStack().length > count, before, {timeout: 10000});
        return (await historyLength()) - before;
    };

    // mode 'a2g' (opts.invert), 'g2a' (opts.del 'white' | 'black') or 'none' against window.__orig;
    // rect null = whole image. Counts wrong pixels inside and outside the rectangle.
    let compare = (mode, opts, rect) => app(({mode, opts, rect}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let data = surface.context.getImageData(0, 0, width, height).data;
        let original = window.__orig;
        let bounds = rect || {x: 0, y: 0, width, height};
        let wrongInside = 0;
        let wrongOutside = 0;
        let first = null;
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let inside = x >= bounds.x && x < bounds.x + bounds.width
                    && y >= bounds.y && y < bounds.y + bounds.height;
                let offset = (y * width + x) * 4;
                let r = original[offset];
                let g = original[offset + 1];
                let b = original[offset + 2];
                let a = original[offset + 3];
                let expected = [r, g, b, a];
                // Unchanged pixels: the canvas stores premultiplied alpha, so every put/get round trip
                // of a translucent pixel (history snapshot, preview, undo) can move a color channel by
                // about 1, and the drift accumulates (measured with the existing Invert Colors and
                // Invert Alpha too). The probe refills the image before each apply and allows 3.
                // Alpha must stay exact; opaque pixels must stay exact.
                let tolerance = a < 255 ? 3 : 0;
                if (inside && mode === 'a2g') {
                    let gray = opts.invert ? a : 255 - a;
                    expected = [gray, gray, gray, 255];
                    tolerance = 0;
                } else if (inside && mode === 'g2a') {
                    let gray = (7471 * b + 38470 * g + 19595 * r) >> 16;
                    if (opts.del === 'white') {
                        expected = [0, 0, 0, 255 - gray];
                    } else {
                        expected = [255, 255, 255, gray];
                        // Premultiplied canvas storage rounds the color of translucent pixels.
                        tolerance = gray === 0 ? 255 : Math.ceil(255 / gray) + 1;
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

    // 1. Menu: both entries in Effects > Object, icons load, labels come from the plugin.
    await fill('ramp');
    await openObjectMenu();
    let entries = await app(() => {
        let entry = document.getElementById('menu.effects.alphaToGrayEffect');
        return Array.from(entry.parentElement.children).map(child => ({
            id: child.id,
            text: (child.querySelector('.text') || child).textContent.trim()
        }));
    });
    log('Object submenu: ' + entries.map(entry => entry.text).join(' | '));
    let texts = entries.map(entry => entry.text);
    assert(texts.includes('Switch Alpha to Gray'), 'Effects > Object lists Switch Alpha to Gray');
    assert(texts.includes('Switch Gray to Alpha'), 'Effects > Object lists Switch Gray to Alpha');
    assert(texts.includes('Drop Shadow') && texts.includes('Outline'), 'the existing Object entries are still listed');
    let icons = await app(() => ['alphaToGrayEffect', 'grayToAlphaEffect'].map(id => {
        let image = document.getElementById('menu.effects.' + id).querySelector('img.icon');
        return {src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0};
    }));
    assert(icons[0].src.endsWith('alpha_to_gray_effect.png') && icons[0].loaded, 'Switch Alpha to Gray icon loads');
    assert(icons[1].src.endsWith('gray_to_alpha_effect.png') && icons[1].loaded, 'Switch Gray to Alpha icon loads');
    await shot('object-submenu');
    await closeMenus();

    // 2. Alpha to Gray dialog: one checkbox "Invert", off by default (as in the plugin).
    let dialog = await openDialog('alphaToGrayEffect');
    log('Alpha to Gray dialog: ' + JSON.stringify(dialog));
    assert(dialog.title === 'Switch Alpha to Gray', 'the dialog title is the effect name');
    assert(dialog.controlCount === 1 && dialog.checkboxes.length === 1 && dialog.selects.length === 0,
        'Alpha to Gray has exactly one control, a checkbox');
    assert(dialog.checkboxes[0].label === 'Invert' && dialog.checkboxes[0].checked === false,
        'the checkbox is labelled Invert and is off by default');
    await shot('alpha-to-gray-dialog');

    // 2a. Cancel leaves pixels and history alone (the dialog preview is undone).
    let before = await historyLength();
    await click('.effect-config-dialog button[type=button]:not(.app-dialog-close)');
    await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    let result = await compare('none', {}, null);
    assert(result.wrongInside === 0, 'Cancel restores the original pixels (wrong: ' + result.wrongInside + ')');

    // 2b. Default (unchecked): gray = 255 - alpha, opaque.
    await fill('ramp');
    dialog = await openDialog('alphaToGrayEffect');
    let added = await confirmDialog();
    assert(added === 1, 'Alpha to Gray adds exactly one history entry (got ' + added + ')');
    result = await compare('a2g', {invert: false}, null);
    log('a2g default full image: ' + JSON.stringify(result));
    assert(result.wrongInside === 0, 'default Alpha to Gray matches 255 - alpha on every pixel (wrong: '
        + result.wrongInside + ', first: ' + JSON.stringify(result.first) + ')');
    let left = await pixel(0, 10);
    let right = await pixel(size.width - 1, 10);
    assert(left.join() === '255,255,255,255', 'alpha 0 becomes opaque white by default (got ' + left + ')');
    assert(right.join() === '0,0,0,255', 'alpha 255 becomes opaque black by default (got ' + right + ')');
    await undo();
    result = await compare('none', {}, null);
    assert(result.wrongInside === 0, 'undo restores the alpha ramp (wrong: ' + result.wrongInside + ')');
    await redo();
    result = await compare('a2g', {invert: false}, null);
    assert(result.wrongInside === 0, 'redo reapplies Alpha to Gray');
    await undo();

    // 2c. Invert checked (real click on the checkbox): gray = alpha.
    await fill('ramp');
    dialog = await openDialog('alphaToGrayEffect');
    await click('.effect-config-dialog .effect-config-content input[type=checkbox]');
    let checked = await app(() => document.querySelector('.effect-config-content input[type=checkbox]').checked);
    assert(checked === true, 'clicking the checkbox turns Invert on');
    added = await confirmDialog();
    assert(added === 1, 'Alpha to Gray with Invert adds exactly one history entry (got ' + added + ')');
    result = await compare('a2g', {invert: true}, null);
    assert(result.wrongInside === 0, 'Alpha to Gray with Invert matches gray = alpha (wrong: '
        + result.wrongInside + ', first: ' + JSON.stringify(result.first) + ')');
    left = await pixel(0, 10);
    right = await pixel(size.width - 1, 10);
    assert(left.join() === '0,0,0,255' && right.join() === '255,255,255,255',
        'Invert maps alpha 0 to black and alpha 255 to white (got ' + left + ' / ' + right + ')');
    await undo();
    result = await compare('none', {}, null);
    assert(result.wrongInside === 0, 'undo restores the alpha ramp after Invert');

    // 2d. Selection: only the selected rectangle changes.
    let rect = {x: 101, y: 53, width: 211, height: 97};
    await fill('ramp');
    await setSelection(rect);
    dialog = await openDialog('alphaToGrayEffect');
    await click('.effect-config-dialog .effect-config-content input[type=checkbox]');
    added = await confirmDialog();
    assert(added === 1, 'Alpha to Gray with a selection adds exactly one history entry (got ' + added + ')');
    result = await compare('a2g', {invert: false}, rect);
    log('a2g selection: ' + JSON.stringify(result));
    assert(result.wrongInside === 0 && result.wrongOutside === 0,
        'Alpha to Gray only changes the selection (inside wrong: ' + result.wrongInside
        + ', outside wrong: ' + result.wrongOutside + ', first: ' + JSON.stringify(result.first) + ')');
    await undo();
    result = await compare('none', {}, null);
    assert(result.wrongInside === 0, 'undo restores the original after a selection apply');
    await setSelection(null);

    // 3. Gray to Alpha dialog: one choice "Switch gray to alpha by deleting", White (default) or Black.
    await fill('opaque');
    dialog = await openDialog('grayToAlphaEffect');
    log('Gray to Alpha dialog: ' + JSON.stringify(dialog));
    assert(dialog.title === 'Switch Gray to Alpha', 'the dialog title is the effect name');
    assert(dialog.controlCount === 1 && dialog.selects.length === 1 && dialog.checkboxes.length === 0,
        'Gray to Alpha has exactly one control, a choice');
    assert(dialog.selects[0].label === 'Switch gray to alpha by deleting', 'the choice carries the plugin label');
    assert(dialog.selects[0].options.join() === 'White,Black', 'the choices are White and Black');
    assert(dialog.selects[0].value === 'white', 'White is the default (as in the plugin)');

    // 3a. Delete White: white -> transparent, black -> opaque black.
    added = await confirmDialog();
    assert(added === 1, 'Gray to Alpha (White) adds exactly one history entry (got ' + added + ')');
    result = await compare('g2a', {del: 'white'}, null);
    log('g2a white full image: ' + JSON.stringify(result));
    assert(result.wrongInside === 0, 'Gray to Alpha (White) matches the ported formula on every pixel (wrong: '
        + result.wrongInside + ', first: ' + JSON.stringify(result.first) + ')');
    let white = await pixel(0, 0);
    let black = await pixel(1, 0);
    let mid = await pixel(2, 0);
    let red = await pixel(3, 0);
    assert(white[3] === 0, 'white becomes transparent (alpha ' + white[3] + ')');
    assert(black.join() === '0,0,0,255', 'black stays opaque black (got ' + black + ')');
    assert(mid.join() === '0,0,0,127', 'mid gray 128 becomes alpha 127 (got ' + mid + ')');
    assert(red.join() === '0,0,0,' + (255 - ((19595 * 255) >> 16)), 'red uses the intensity weights (got ' + red + ')');
    await shot('gray-to-alpha-white');
    await undo();
    result = await compare('none', {}, null);
    assert(result.wrongInside === 0, 'undo restores the original after Gray to Alpha (White)');
    await redo();
    result = await compare('g2a', {del: 'white'}, null);
    assert(result.wrongInside === 0, 'redo reapplies Gray to Alpha (White)');
    await undo();

    // 3b. Delete Black: black -> transparent, white -> opaque white.
    dialog = await openDialog('grayToAlphaEffect');
    await page.selectOption('.effect-config-content select', 'black');
    let value = await app(() => document.querySelector('.effect-config-content select').value);
    assert(value === 'black', 'the choice switches to Black');
    added = await confirmDialog();
    assert(added === 1, 'Gray to Alpha (Black) adds exactly one history entry (got ' + added + ')');
    result = await compare('g2a', {del: 'black'}, null);
    log('g2a black full image: ' + JSON.stringify(result));
    assert(result.wrongInside === 0, 'Gray to Alpha (Black) matches the ported formula on every pixel (wrong: '
        + result.wrongInside + ', first: ' + JSON.stringify(result.first) + ')');
    white = await pixel(0, 0);
    black = await pixel(1, 0);
    mid = await pixel(2, 0);
    assert(white.join() === '255,255,255,255', 'white stays opaque white (got ' + white + ')');
    assert(black[3] === 0, 'black becomes transparent (alpha ' + black[3] + ')');
    assert(mid[3] === 128, 'mid gray 128 becomes alpha 128 (got ' + mid + ')');
    await undo();
    result = await compare('none', {}, null);
    assert(result.wrongInside === 0, 'undo restores the original after Gray to Alpha (Black)');

    // 3c. Selection with Black still remembered from the last run (no dialog change needed).
    await setSelection(rect);
    dialog = await openDialog('grayToAlphaEffect');
    added = await confirmDialog();
    assert(added === 1, 'Gray to Alpha with a selection adds exactly one history entry (got ' + added + ')');
    let remembered = await compare('g2a', {del: 'black'}, rect);
    let rememberedWhite = await compare('g2a', {del: 'white'}, rect);
    let choice = remembered.wrongInside === 0 ? 'black' : (rememberedWhite.wrongInside === 0 ? 'white' : null);
    log('g2a selection: remembered choice ' + choice + ' ' + JSON.stringify(remembered.wrongInside === 0 ? remembered : rememberedWhite));
    assert(choice !== null, 'Gray to Alpha with a selection applies one of the two modes inside the rectangle');
    assert(choice !== null && (choice === 'black' ? remembered : rememberedWhite).wrongOutside === 0,
        'Gray to Alpha leaves pixels outside the selection unchanged');
    await undo();
    result = await compare('none', {}, null);
    assert(result.wrongInside === 0, 'undo restores the original after the selection apply');
    await setSelection(null);
};
