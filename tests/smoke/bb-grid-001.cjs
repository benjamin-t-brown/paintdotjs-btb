// bb-grid-001: Effects > Render > Grid / Checkerboard (after BoltBait's Grid / Checkerboard plugin).
// Level: real mouse clicks on Effects, the Render submenu, the entry, the Size / Line width number
// inputs (page.fill, fires input events) and OK. The two choice lists are set with page.selectOption
// (DOM select, fires the change event). The native color pickers cannot be driven by clicks, so the
// custom color is set by assigning the input value and dispatching an input event. The palette colors
// are set through ColorsForm. Pixels, history and selections go through the app API (page.evaluate).
module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    log('document ' + size.width + 'x' + size.height);
    assert(size.width >= 400 && size.height >= 300, 'blank document is large enough for the probe');

    // Opaque image whose pixels depend on x and y, so "source kept" is distinguishable from any fill.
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
                image.data[offset] = (x * 31 + y * 17) % 200 + 20;
                image.data[offset + 1] = ((x * 7) ^ (y * 5)) % 200 + 20;
                image.data[offset + 2] = (x * 3 + y * 29) % 200 + 20;
                image.data[offset + 3] = 255;
            }
        }
        surface.context.putImageData(image, 0, 0);
        layer.invalidate();
        window.__orig = new Uint8ClampedArray(surface.context.getImageData(0, 0, width, height).data);
        // Palette colors the dialog should offer as its defaults.
        let colors = FormRegistry.get('colorsForm');
        colors.setMainColor(new Color(255, 0, 0));
        colors.setSecondaryColor(new Color(0, 0, 255));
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

    let center = async selector => {
        let box = await page.evaluate(selector => {
            let rect = document.querySelector(selector).getBoundingClientRect();
            return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
        }, selector);
        return box;
    };
    let click = async selector => {
        let box = await center(selector);
        await page.mouse.click(box.x, box.y);
    };

    // Real clicks: Effects, then the Render submenu. Returns once the Render entries exist.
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
        await page.waitForFunction(() => document.getElementById('menu.effects.gridCheckerboardEffect') !== null,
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
            selects: Array.from(content.querySelectorAll('select')).map(select => ({
                value: select.value,
                disabled: select.disabled,
                options: Array.from(select.options).map(option => option.textContent)
            })),
            numbers: Array.from(content.querySelectorAll('input[type=number]')).map(input => ({
                value: input.value, min: input.min, max: input.max, disabled: input.disabled,
                label: input.closest('.effect-config-row').querySelector('label').textContent.trim()
            })),
            ranges: Array.from(content.querySelectorAll('input[type=range]')).map(input => ({disabled: input.disabled})),
            colors: Array.from(content.querySelectorAll('input[type=color]')).map(input => ({
                value: input.value, disabled: input.disabled
            }))
        };
    });

    // Opens the dialog with real clicks.
    let openDialog = async () => {
        await openRenderMenu();
        await click('[id="menu.effects.gridCheckerboardEffect"]');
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
    let setMode = value => page.selectOption('.effect-config-content select >> nth=0', value);
    let setSecondaryMode = value => page.selectOption('.effect-config-content select >> nth=1', value);
    let setNumber = (index, value) => page.fill('.effect-config-content input[type=number] >> nth=' + index, String(value));
    let setColor = (index, value) => app(({index, value}) => {
        let input = document.querySelectorAll('.effect-config-content input[type=color]')[index];
        input.value = value;
        input.dispatchEvent(new Event('input', {bubbles: true}));
    }, {index, value});

    // Compares the layer with the plugin's pixel rule, computed here by the plugin's own loops
    // (independent of the production code). cfg: {mode, size, lineWidth, primary, custom, rect}.
    let compare = cfg => app(cfg => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let data = surface.context.getImageData(0, 0, width, height).data;
        let orig = window.__orig;
        let bounds = cfg.rect || {x: 0, y: 0, width, height};
        let wrong = 0;
        let primaryCount = 0;
        let first = null;
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let offset = (y * width + x) * 4;
                let expected = Array.from(orig.slice(offset, offset + 4));
                let inside = x >= bounds.x && x < bounds.x + bounds.width
                    && y >= bounds.y && y < bounds.y + bounds.height;
                if (inside && cfg.mode !== 'none') {
                    let flag = false;
                    if (cfg.mode === 'checkerboard') {
                        flag = true;
                        if (Math.trunc(x / cfg.size) % 2 === 0) {
                            flag = false;
                        }
                        if (Math.trunc(y / cfg.size) % 2 === 0) {
                            flag = !flag;
                        }
                        if (flag) {
                            expected = [...cfg.primary, 255];
                        } else if (cfg.custom !== null) {
                            expected = [...cfg.custom, 255];
                        }
                    } else {
                        for (let k = 0; k < cfg.lineWidth; ++k) {
                            if ((x - k) % cfg.size === 0 || (y - k) % cfg.size === 0) {
                                flag = true;
                            }
                            if (flag) {
                                expected = [...cfg.primary, 255];
                            } else if (cfg.custom !== null) {
                                expected = [...cfg.custom, 255];
                            }
                        }
                    }
                    if (expected[0] === cfg.primary[0] && expected[1] === cfg.primary[1]
                        && expected[2] === cfg.primary[2] && flag) {
                        primaryCount += 1;
                    }
                }
                let same = true;
                for (let channel = 0; channel < 4; ++channel) {
                    if (data[offset + channel] !== expected[channel]) {
                        same = false;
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
        return {wrong, primaryCount, first};
    }, cfg);

    let RED = [255, 0, 0];
    let BLUE = [0, 0, 255];
    let GREEN = [0, 200, 0];

    // 1. Menu: the entry is in Effects > Render with the plugin's name and the copied icon.
    await openRenderMenu();
    let entries = await app(() => {
        let entry = document.getElementById('menu.effects.gridCheckerboardEffect');
        return Array.from(entry.parentElement.children).map(child => ({
            id: child.id,
            text: (child.querySelector('.text') || child).textContent.trim()
        }));
    });
    log('Render submenu: ' + entries.map(entry => entry.text).join(' | '));
    let texts = entries.map(entry => entry.text);
    assert(texts.includes('Grid / Checkerboard'), 'Effects > Render lists Grid / Checkerboard');
    assert(texts.includes('Clouds'), 'the existing Render entries are still listed');
    let icon = await app(() => {
        let image = document.getElementById('menu.effects.gridCheckerboardEffect').querySelector('img.icon');
        return {src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0};
    });
    assert(icon.src.endsWith('grid_checkerboard_effect.png') && icon.loaded, 'the menu icon loads (' + icon.src + ')');
    await shot('render-submenu');
    await closeMenus();

    // 2. Dialog layout and defaults (read from the real dialog opened by clicks).
    let dialog = await openDialog();
    log('dialog: ' + JSON.stringify(dialog));
    assert(dialog.title === 'Grid / Checkerboard', 'the dialog title is the effect name');
    assert(dialog.selects.length === 2 && dialog.numbers.length === 2 && dialog.colors.length === 2,
        'the dialog has two choice lists, two numbers and two colors');
    assert(dialog.selects[0].options.join('|') === 'Draw a Grid|Draw a Checker board',
        'the first choice list uses the plugin labels (' + dialog.selects[0].options.join('|') + ')');
    assert(dialog.selects[0].value === 'grid', 'the default mode is Draw a Grid');
    assert(dialog.selects[1].options.join('|')
        === 'Use source canvas for secondary color|Use a custom secondary color:',
        'the secondary choice list uses the plugin labels (' + dialog.selects[1].options.join('|') + ')');
    assert(dialog.selects[1].value === 'source', 'the default secondary choice is the source canvas');
    assert(dialog.numbers[0].label === 'Size' && dialog.numbers[0].value === '10'
        && dialog.numbers[0].min === '1' && dialog.numbers[0].max === '1000', 'Size is 1..1000, default 10');
    assert(dialog.numbers[1].label === 'Line width' && dialog.numbers[1].value === '1'
        && dialog.numbers[1].min === '1' && dialog.numbers[1].max === '100', 'Line width is 1..100, default 1');
    assert(dialog.numbers[1].disabled === false, 'Line width is editable in grid mode');
    assert(dialog.colors[0].value === '#ff0000', 'the primary color defaults to the palette primary (got '
        + dialog.colors[0].value + ')');
    assert(dialog.colors[1].value === '#0000ff', 'the secondary color defaults to the palette secondary (got '
        + dialog.colors[1].value + ')');
    assert(dialog.colors[1].disabled === true, 'the custom secondary color is read-only while the source canvas is used');
    assert(dialog.colors[0].disabled === false, 'the primary color is editable');
    await shot('dialog-grid-defaults');

    // Read-only rules follow the choices (real change events).
    await setMode('checkerboard');
    let state = await readDialog();
    assert(state.numbers[1].disabled === true && state.ranges[1].disabled === true,
        'Line width is read-only for the checkerboard');
    await setMode('grid');
    state = await readDialog();
    assert(state.numbers[1].disabled === false, 'Line width is editable again for the grid');
    await setSecondaryMode('custom');
    state = await readDialog();
    assert(state.colors[1].disabled === false, 'the custom secondary color is editable when chosen');
    await setSecondaryMode('source');

    // Cancel leaves pixels and history alone.
    let before = await historyLength();
    await click('.effect-config-footer button[type=button]');
    await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    let result = await compare({mode: 'none', primary: RED, custom: null});
    assert(result.wrong === 0, 'Cancel restores the original pixels (wrong: ' + result.wrong + ')');

    // 3. Grid, defaults: size 10, width 1, palette primary, source kept between lines.
    dialog = await openDialog();
    let added = await confirmDialog();
    assert(added === 1, 'Grid adds exactly one history entry (got ' + added + ')');
    result = await compare({mode: 'grid', size: 10, lineWidth: 1, primary: RED, custom: null});
    log('grid defaults: ' + JSON.stringify(result));
    assert(result.wrong === 0, 'grid matches the plugin on every pixel (wrong: ' + result.wrong
        + ', first: ' + JSON.stringify(result.first) + ')');
    for (let [x, y] of [[0, 5], [10, 5], [20, 33], [5, 0], [7, 10], [30, 30]]) {
        assert((await pixel(x, y)).join() === '255,0,0,255', 'grid line pixel (' + x + ',' + y + ') is the primary color');
    }
    for (let [x, y] of [[5, 5], [11, 11], [19, 19], [1, 1], [9, 15]]) {
        assert((await pixel(x, y)).join() === (await original(x, y)).join(),
            'pixel (' + x + ',' + y + ') between lines keeps the source');
    }
    await shot('grid-defaults');
    await undo();
    result = await compare({mode: 'none', primary: RED, custom: null});
    assert(result.wrong === 0, 'undo restores the original pixels after the grid (wrong: ' + result.wrong + ')');
    await redo();
    result = await compare({mode: 'grid', size: 10, lineWidth: 1, primary: RED, custom: null});
    assert(result.wrong === 0, 'redo reapplies the grid');
    await undo();

    // 4. Grid with other numbers, custom colors and a width larger than the first lattice cell
    // (the plugin's loop also reaches back before the origin).
    dialog = await openDialog();
    await setNumber(0, 37);
    await setNumber(1, 45);
    await setColor(0, '#00c800');
    await setSecondaryMode('custom');
    await setColor(1, '#0000ff');
    state = await readDialog();
    assert(state.numbers[0].value === '37' && state.numbers[1].value === '45', 'typed Size and Line width are shown');
    await shot('dialog-grid-custom');
    added = await confirmDialog();
    assert(added === 1, 'custom grid adds exactly one history entry (got ' + added + ')');
    result = await compare({mode: 'grid', size: 37, lineWidth: 45, primary: GREEN, custom: BLUE});
    log('grid 37/45 custom: ' + JSON.stringify(result));
    assert(result.wrong === 0, 'grid with size 37, width 45 and a custom secondary matches the plugin (wrong: '
        + result.wrong + ', first: ' + JSON.stringify(result.first) + ')');
    await undo();
    result = await compare({mode: 'none', primary: RED, custom: null});
    assert(result.wrong === 0, 'undo restores the original pixels after the custom grid');

    // 5. Checkerboard with the source canvas as secondary: 10 px cells, top left cell primary.
    dialog = await openDialog();
    await setNumber(0, 10);
    await setColor(0, '#ff0000');
    await setSecondaryMode('source');
    await setMode('checkerboard');
    state = await readDialog();
    assert(state.numbers[1].disabled === true, 'Line width is read-only in checkerboard mode');
    await shot('dialog-checkerboard-source');
    added = await confirmDialog();
    assert(added === 1, 'checkerboard adds exactly one history entry (got ' + added + ')');
    result = await compare({mode: 'checkerboard', size: 10, primary: RED, custom: null});
    log('checkerboard source: ' + JSON.stringify(result));
    assert(result.wrong === 0, 'checkerboard with the source canvas matches the plugin (wrong: ' + result.wrong
        + ', first: ' + JSON.stringify(result.first) + ')');
    for (let [x, y] of [[0, 0], [9, 9], [10, 10], [25, 5 + 20]]) {
        assert((await pixel(x, y)).join() === '255,0,0,255', 'checkerboard cell pixel (' + x + ',' + y + ') is primary');
    }
    for (let [x, y] of [[10, 0], [0, 10], [19, 5], [5, 19]]) {
        assert((await pixel(x, y)).join() === (await original(x, y)).join(),
            'checkerboard pixel (' + x + ',' + y + ') in a secondary cell keeps the source');
    }
    await shot('checkerboard-source');
    await undo();
    result = await compare({mode: 'none', primary: RED, custom: null});
    assert(result.wrong === 0, 'undo restores the original pixels after the checkerboard');

    // 6. Checkerboard with a custom secondary color, inside a selection (plugin coordinates are absolute).
    let rect = {x: 53, y: 41, width: 201, height: 119};
    await setSelection(rect);
    dialog = await openDialog();
    await setMode('checkerboard');
    await setNumber(0, 16);
    await setSecondaryMode('custom');
    await setColor(0, '#ff0000');
    await setColor(1, '#0000ff');
    added = await confirmDialog();
    assert(added === 1, 'checkerboard in a selection adds exactly one history entry (got ' + added + ')');
    result = await compare({mode: 'checkerboard', size: 16, primary: RED, custom: BLUE, rect});
    log('checkerboard selection: ' + JSON.stringify(result));
    assert(result.wrong === 0, 'checkerboard fills only the selection and pixels outside it keep the source (wrong: '
        + result.wrong + ', first: ' + JSON.stringify(result.first) + ')');
    await shot('checkerboard-selection');
    await undo();
    result = await compare({mode: 'none', primary: RED, custom: null});
    assert(result.wrong === 0, 'undo restores the original pixels after the selection checkerboard');
    await setSelection(null);
};
