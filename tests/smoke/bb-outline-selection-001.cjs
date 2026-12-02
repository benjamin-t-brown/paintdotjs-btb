// bb-outline-selection-001: Effects > Selection > Outline Selection (after BoltBait's Outline Selection plugin
// v5.0, SelectionTools/OutlineSelectionEffectPlugin.cs).
// Level: real mouse clicks on Effects, the Selection submenu, the entry and OK / Cancel; the number, color and
// checkbox controls are driven with page.fill / page.click (real input events). Selections and pixels are set or
// read through the app API. Expected values are derived here from the plugin source, not from production code:
//   - the plugin only writes pixels INSIDE the selection: a pixel whose (2w+1) square window holds a point outside
//     the selection (or outside the canvas) gets the outline color blended NORMAL over it with alpha = the largest
//     brush weight of those points; the brush weight is 255 within w of the center, 0 from w+1, and
//     trunc(255 * (1 - (d - w))) in between (255 when Anti-alias is off); the selection itself never changes;
//   - Preserve canvas edges skips pixels within w of the canvas border;
//   - a whole-canvas selection shows the plugin's warning note.
// The selection shape is an analytic rectangle union / hole, so the reference render below does not use any
// production code: a naive full-window scan over that predicate.
module.exports = async ({page, app, shot, assert, log}) => {
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    assert(size.width === 800 && size.height === 600, 'blank document is 800x600 (the fixtures assume it)');

    // Selection A: base rectangle x 200..499, y 150..399 with a hole x 300..359, y 230..289, plus an offset
    // rectangle x 500..599, y 300..499 (an L shape with a concave corner at (500, 300)).
    let SELECTION_A = {add: [[200, 150, 300, 250], [500, 300, 100, 200]], sub: [[300, 230, 60, 60]]};
    // Selection C: a rectangle in the top-left canvas corner, touching the canvas edges.
    let SELECTION_C = {add: [[0, 0, 300, 200]], sub: []};

    let fillBlue = () => app(() => {
        let layer = window.app.getActiveDocumentWorkspace().getActiveLayer();
        let surface = layer.getSurface();
        let image = new ImageData(surface.getWidth(), surface.getHeight());
        for (let offset = 0; offset < image.data.length; offset += 4) {
            image.data[offset + 2] = 255;
            image.data[offset + 3] = 255;
        }
        surface.context.putImageData(image, 0, 0);
        layer.invalidate();
        window.__orig = new Uint8ClampedArray(
            surface.context.getImageData(0, 0, image.width, image.height).data);
    });
    let historyLength = () => app(() => window.app.getActiveDocumentWorkspace().getHistory().getUndoStack().length);
    let undo = () => app(() => window.app.getActiveDocumentWorkspace().getHistory().stepBackward());
    let setSelection = shape => app(shape => {
        let selection = window.app.getActiveDocumentWorkspace().getSelection();
        selection.reset();
        if (shape !== null) {
            let rectangle = rect => new Rectangle(rect[0], rect[1], rect[2], rect[3]);
            selection.setContinuation(rectangle(shape.add[0]), CombineMode.REPLACE);
            selection.commitContinuation();
            for (let rect of shape.add.slice(1)) {
                selection.setContinuation(rectangle(rect), CombineMode.UNION);
                selection.commitContinuation();
            }
            for (let rect of shape.sub) {
                selection.setContinuation(rectangle(rect), CombineMode.EXCLUDE);
                selection.commitContinuation();
            }
        }
    }, shape);
    let selectionState = () => app(() => {
        let selection = window.app.getActiveDocumentWorkspace().getSelection();
        return JSON.stringify({empty: selection.isEmpty(), bounds: selection.getBounds()});
    });
    let pixel = (x, y) => app(({x, y}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return Array.from(surface.context.getImageData(x, y, 1, 1).data);
    }, {x, y});
    let changedCount = () => app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(0, 0, surface.getWidth(), surface.getHeight()).data;
        let count = 0;
        for (let offset = 0; offset < data.length; offset += 4) {
            if (data[offset] !== window.__orig[offset] || data[offset + 1] !== window.__orig[offset + 1]
                || data[offset + 2] !== window.__orig[offset + 2] || data[offset + 3] !== window.__orig[offset + 3]) {
                count += 1;
            }
        }
        return count;
    });
    // Naive reference render of the plugin over the analytic selection; compares the layer and reports the number
    // of differing pixels, the number of pixels the reference changed, and the number of changed pixels outside
    // the selection (must be 0).
    let compareReference = cfg => app(cfg => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let data = surface.context.getImageData(0, 0, width, height).data;
        let inRect = (x, y, rect) => x >= rect[0] && x < rect[0] + rect[2] && y >= rect[1] && y < rect[1] + rect[3];
        let selected = (x, y) => x >= 0 && x < width && y >= 0 && y < height
            && cfg.shape.add.some(rect => inRect(x, y, rect)) && !cfg.shape.sub.some(rect => inRect(x, y, rect));
        let radius = cfg.radius;
        let weight = (dx, dy) => {
            let distance = Math.sqrt(dx * dx + dy * dy);
            if (distance <= radius) {
                return 255;
            }
            if (distance >= radius + 1) {
                return 0;
            }
            return cfg.antiAlias ? Math.floor(255 * (1 - (distance - radius))) : 255;
        };
        let mismatches = 0;
        let changed = 0;
        let outsideChanged = 0;
        for (let y = 0; y < height; ++y) {
            // The plugin keeps a per-row flag: after a pixel without a hit (or skipped by Preserve canvas edges)
            // it only scans the two newest columns of the next window (the plugin's own shortcut; equal to a full
            // scan except right after a skipped pixel).
            let flag = true;
            for (let x = 0; x < width; ++x) {
                let offset = (y * width + x) * 4;
                let expected = [0, 0, 255, 255];
                if (!selected(x, y)) {
                    flag = true;
                } else {
                    let skipped = cfg.preserve && !(x < width - 1 - radius && y < height - 1 - radius
                        && x > radius && y > radius);
                    let best = 0;
                    let hit = false;
                    if (!skipped) {
                        for (let k = y - radius; k <= y + radius; ++k) {
                            for (let l = (flag ? x - radius : x + radius - 1); l <= x + radius; ++l) {
                                if (!selected(l, k)) {
                                    hit = true;
                                    best = Math.max(best, weight(l - x, k - y));
                                }
                            }
                        }
                    }
                    flag = hit;
                    if (best > 0) {
                        // Normal blend of the opaque outline color (alpha best) over an opaque pixel.
                        let lowerOnly = 255 * (255 - best) + 128;
                        lowerOnly = ((lowerOnly >> 8) + lowerOnly) >> 8;
                        let total = lowerOnly + best;
                        expected = [0, 1, 2].map(channel => Math.floor(
                            ([0, 0, 255][channel] * lowerOnly + cfg.color[channel] * best) / total));
                        expected.push(total);
                    }
                }
                let differs = [0, 1, 2, 3].some(channel => data[offset + channel] !== expected[channel]);
                if (differs) {
                    mismatches += 1;
                }
                if (data[offset] !== 0 || data[offset + 1] !== 0 || data[offset + 2] !== 255 || data[offset + 3] !== 255) {
                    changed += 1;
                    if (!selected(x, y)) {
                        outsideChanged += 1;
                    }
                }
            }
        }
        return {mismatches, changed, outsideChanged};
    }, cfg);

    let center = async selector => page.evaluate(selector => {
        let rect = document.querySelector(selector).getBoundingClientRect();
        return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
    }, selector);
    let click = async selector => {
        let box = await center(selector);
        await page.mouse.click(box.x, box.y);
    };
    let menuSubmenu = name => app(name => {
        let entry = Array.from(document.querySelectorAll('.drop-entry.submenu-entry')).find(element =>
            (element.querySelector('.text') || element).textContent.trim() === name);
        return entry === undefined ? null : entry.id;
    }, name);
    let openMenu = async () => {
        await click('[id="menu.effects"]');
        await page.waitForFunction(() => document.getElementById('menu.effects.flipHorizontalEffect') !== null,
            null, {timeout: 5000});
        let submenuId = await menuSubmenu('Selection');
        assert(submenuId !== null, 'the Effects menu has a Selection submenu');
        await click('[id="' + submenuId + '"]');
        await page.waitForFunction(() => document.getElementById('menu.effects.outlineSelectionEffect') !== null,
            null, {timeout: 5000});
    };
    let readDialog = () => app(() => {
        let dialog = document.querySelector('.effect-config-dialog');
        let content = dialog.querySelector('.effect-config-content');
        return {
            title: dialog.querySelector('.app-dialog-title strong').textContent,
            numbers: Array.from(content.querySelectorAll('input[type=number]')).map(input => ({
                value: input.value, min: input.min, max: input.max,
                label: (input.closest('.effect-config-row').querySelector('label') || {textContent: ''}).textContent.trim()
            })),
            colors: Array.from(content.querySelectorAll('input[type=color]')).map(input => input.value),
            selects: content.querySelectorAll('select').length,
            checkboxes: Array.from(content.querySelectorAll('input[type=checkbox]')).map(input => ({
                checked: input.checked, label: input.closest('label').textContent.trim()
            })),
            notices: Array.from(content.querySelectorAll('.effect-config-notice')).map(note => note.textContent)
        };
    });
    let openDialog = async () => {
        await openMenu();
        await click('[id="menu.effects.outlineSelectionEffect"]');
        await page.waitForSelector('.effect-config-dialog', {timeout: 5000});
        await page.waitForTimeout(80);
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
    let cancelDialog = async () => {
        await click('.effect-config-footer button[type=button]');
        await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    };
    // The dialog remembers the last used values, so every run sets every control.
    let setChecked = async (index, wanted) => {
        let box = page.locator('.effect-config-content input[type=checkbox]').nth(index);
        if ((await box.isChecked()) !== wanted) {
            await box.click();
        }
    };
    let configure = async cfg => {
        await page.fill('.effect-config-content input[type=number] >> nth=0', String(cfg.width));
        await page.fill('.effect-config-content input[type=color] >> nth=0', cfg.color);
        await setChecked(0, cfg.antiAlias);
        await setChecked(1, cfg.preserve);
        await page.waitForTimeout(250);
    };
    let runEffect = async (cfg, name, shape) => {
        await setSelection(shape);
        await openDialog();
        await configure(cfg);
        await shot('dialog-' + name);
        let before = await selectionState();
        let added = await confirmDialog();
        assert(added === 1, name + ' adds exactly one history entry (got ' + added + ')');
        assert((await selectionState()) === before, name + ' leaves the selection unchanged (pixels only)');
        await shot(name);
    };
    let hexToRgb = hex => [1, 3, 5].map(index => Number.parseInt(hex.slice(index, index + 2), 16));
    let BLUE = [0, 0, 255, 255];
    let RED = [255, 0, 0, 255];

    // 1. Menu: Effects > Selection > Outline Selection with the prepared icon; other submenus and root entries stay.
    await fillBlue();
    await setSelection(SELECTION_A);
    await openMenu();
    let entries = await app(() => {
        let entry = document.getElementById('menu.effects.outlineSelectionEffect');
        let image = entry.querySelector('img.icon');
        return {
            text: (entry.querySelector('.text') || entry).textContent.trim(),
            src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0
        };
    });
    await shot('menu');
    log('selection menu ' + JSON.stringify(entries));
    assert(entries.text === 'Outline Selection', 'the entry is named Outline Selection (' + entries.text + ')');
    assert(entries.src.endsWith('bb_outline_selection_effect.png') && entries.loaded,
        'the prepared icon loads (' + entries.src + ')');
    // Re-open the menu root to check the neighbours.
    await page.keyboard.press('Escape');
    await page.mouse.click(5, 400);
    await page.waitForTimeout(30);
    await click('[id="menu.effects"]');
    await page.waitForFunction(() => document.getElementById('menu.effects.flipHorizontalEffect') !== null,
        null, {timeout: 5000});
    let names = await app(() => Array.from(document.querySelectorAll('.drop-entry.submenu-entry')).map(element =>
        (element.querySelector('.text') || element).textContent.trim()));
    log('effects submenus ' + names.join('|'));
    for (let name of ['Artistic', 'Blurs', 'Color', 'Distort', 'Noise', 'Object', 'Photo', 'Render', 'Selection', 'Stylize']) {
        assert(names.includes(name), 'the Effects menu still has the ' + name + ' submenu');
    }
    assert(await app(() => document.getElementById('menu.effects.flipVerticalEffect') !== null),
        'the root Effects entries (Flip) are still there');
    await page.keyboard.press('Escape');
    await page.mouse.click(5, 400);
    await page.waitForTimeout(30);

    // 2. Dialog defaults and ranges (the plugin's property collection), with a selection: no whole-canvas note.
    let palette = await app(() => {
        let colors = FormRegistry.get('colorsForm');
        let hex = color => '#' + [color.red, color.green, color.blue].map(value => value.toString(16).padStart(2, '0')).join('');
        return hex(colors.mainColor);
    });
    // (the click that closed the menu above may have deselected: set the selection again)
    await setSelection(SELECTION_A);
    let state = await openDialog();
    log('dialog ' + JSON.stringify(state));
    await shot('dialog-defaults');
    assert(state.title === 'Outline Selection', 'dialog title is Outline Selection (' + state.title + ')');
    assert(state.numbers.length === 1 && state.numbers[0].label === 'Outline Width' && state.numbers[0].value === '2'
        && state.numbers[0].min === '1' && state.numbers[0].max === '10',
    'Outline Width is 1..10 = 2 (' + JSON.stringify(state.numbers) + ')');
    assert(state.colors.length === 1 && state.colors[0] === palette,
        'the outline color defaults to the primary color (' + state.colors[0] + ' vs ' + palette + ')');
    assert(state.checkboxes.length === 2 && state.checkboxes[0].label === 'Anti-alias' && state.checkboxes[0].checked
        && state.checkboxes[1].label === 'Preserve canvas edges' && !state.checkboxes[1].checked,
    'checkboxes: Anti-alias on, Preserve canvas edges off (' + JSON.stringify(state.checkboxes) + ')');
    assert(state.selects === 0 && state.notices.length === 0, 'no selects, and no whole-canvas note with a selection');

    // 3. Cancel after changing values: the live preview shows the outline, then pixels and history are restored.
    await configure({width: 6, color: '#ffff00', antiAlias: true, preserve: false});
    let previewInside = await pixel(200, 200);
    assert(previewInside[3] === 255 && previewInside[0] === 255 && previewInside[1] === 255 && previewInside[2] === 0,
        'the live preview already shows the outline inside the selection edge (' + previewInside + ')');
    assert((await pixel(199, 200)).join() === BLUE.join(), 'the preview leaves the pixel outside the selection alone');
    let beforeCancel = await historyLength();
    let selectionBefore = await selectionState();
    await cancelDialog();
    assert((await historyLength()) === beforeCancel, 'Cancel adds no history entry');
    assert((await changedCount()) === 0, 'Cancel restores the original image');
    assert((await selectionState()) === selectionBefore, 'Cancel leaves the selection unchanged');

    // 4. Selection A, width 2, red, anti-alias: hand-derived samples and the full reference comparison.
    await runEffect({width: 2, color: '#ff0000', antiAlias: true, preserve: false}, 'width2', SELECTION_A);
    let samples = [
        // [x, y, expected, why]
        [199, 200, BLUE, 'outside the left edge: untouched'],
        [200, 200, RED, 'inside, 1 px from the edge: weight 255'],
        [201, 260, RED, 'inside, 2 px from the edge: weight 255 (distance 2 <= width)'],
        [202, 260, BLUE, 'inside, 3 px from the edge: no outside point in the window'],
        [299, 260, RED, 'inside, against the hole: outline'],
        [300, 260, BLUE, 'in the hole (outside the selection): untouched'],
        [330, 260, BLUE, 'middle of the hole: untouched'],
        [360, 260, RED, 'inside, right of the hole: outline'],
        [361, 260, RED, 'inside, 2 px from the hole'],
        [362, 260, BLUE, 'inside, 3 px from the hole'],
        // Concave corner: only outside point (500, 299) at dx 2, dy -2: distance 2.83, weight trunc(255 * 0.172) = 43,
        // normal blend of red alpha 43 over opaque blue: lowerOnly 212, total 255 -> (43, 0, 212).
        [498, 301, [43, 0, 212, 255], 'concave corner, diagonal hit: weight 43'],
        [350, 200, BLUE, 'deep inside: untouched'],
        [150, 100, BLUE, 'far outside the selection: untouched']
    ];
    for (let [x, y, expected, why] of samples) {
        let actual = await pixel(x, y);
        assert(actual.join() === expected.join(), '(' + x + ',' + y + ') ' + why + ': ' + actual + ' vs ' + expected);
    }
    let width2 = await compareReference({shape: SELECTION_A, radius: 2, antiAlias: true, preserve: false,
        color: hexToRgb('#ff0000')});
    log('width 2 reference comparison ' + JSON.stringify(width2));
    assert(width2.mismatches === 0, 'the whole layer equals the reference render (' + width2.mismatches + ' mismatches)');
    assert(width2.changed > 1500, 'the effect changed pixels (' + width2.changed + ')');
    assert(width2.outsideChanged === 0, 'no pixel outside the selection changed (outline is inside the edge)');
    let undoLength = await historyLength();
    await undo();
    assert((await historyLength()) === undoLength - 1 && (await changedCount()) === 0,
        'one undo removes the whole effect (history ' + undoLength + ' -> ' + (await historyLength()) + ')');

    // 5. Selection A, width 4, green, Anti-alias off: partial weights become 255.
    await runEffect({width: 4, color: '#00ff00', antiAlias: false, preserve: false}, 'width4-noaa', SELECTION_A);
    let green = [0, 255, 0, 255];
    for (let [x, y, expected, why] of [
        [203, 200, green, '4 px from the edge: weight 255'],
        [204, 200, BLUE, '5 px from the edge: no outside point'],
        // Outside point (500, 299) is at dx 3, dy -3 from (497, 302): distance 4.24, between 4 and 5: 255 without AA.
        [497, 302, green, 'diagonal distance 4.24 without anti-alias: 255'],
        // From (496, 302) it is at dx 4, dy -3: distance 5: weight 0, so nothing changes.
        [496, 302, BLUE, 'distance 5: weight 0']
    ]) {
        let actual = await pixel(x, y);
        assert(actual.join() === expected.join(), '(' + x + ',' + y + ') ' + why + ': ' + actual + ' vs ' + expected);
    }
    let width4 = await compareReference({shape: SELECTION_A, radius: 4, antiAlias: false, preserve: false,
        color: hexToRgb('#00ff00')});
    log('width 4 reference comparison ' + JSON.stringify(width4));
    assert(width4.mismatches === 0 && width4.outsideChanged === 0,
        'width 4 without anti-alias equals the reference render (' + width4.mismatches + ' mismatches)');
    await undo();
    assert((await changedCount()) === 0, 'undo after the width 4 run restores the original image');

    // 6. Selection C touches the canvas edges: the canvas border counts as outside unless Preserve is on.
    await runEffect({width: 3, color: '#ff0000', antiAlias: true, preserve: false}, 'edges-outlined', SELECTION_C);
    assert((await pixel(0, 100)).join() === RED.join() && (await pixel(150, 0)).join() === RED.join(),
        'canvas edge pixels of the selection are outlined (' + (await pixel(0, 100)) + ' ' + (await pixel(150, 0)) + ')');
    let edgesOn = await compareReference({shape: SELECTION_C, radius: 3, antiAlias: true, preserve: false,
        color: hexToRgb('#ff0000')});
    assert(edgesOn.mismatches === 0 && edgesOn.outsideChanged === 0,
        'selection at the canvas corner equals the reference render (' + edgesOn.mismatches + ' mismatches)');
    await undo();
    await runEffect({width: 3, color: '#ff0000', antiAlias: true, preserve: true}, 'edges-preserved', SELECTION_C);
    assert((await pixel(0, 100)).join() === BLUE.join() && (await pixel(150, 0)).join() === BLUE.join(),
        'with Preserve canvas edges the canvas border pixels stay (' + (await pixel(0, 100)) + ' ' + (await pixel(150, 0)) + ')');
    assert((await pixel(150, 199)).join() === RED.join() && (await pixel(299, 100)).join() === RED.join(),
        'the selection edges inside the canvas are still outlined');
    let edgesPreserved = await compareReference({shape: SELECTION_C, radius: 3, antiAlias: true, preserve: true,
        color: hexToRgb('#ff0000')});
    log('preserve edges reference comparison ' + JSON.stringify(edgesPreserved));
    assert(edgesPreserved.mismatches === 0 && edgesPreserved.outsideChanged === 0,
        'Preserve canvas edges equals the reference render (' + edgesPreserved.mismatches + ' mismatches)');
    await undo();
    assert((await changedCount()) === 0, 'undo restores the original image');

    // 7. No selection (the whole canvas): the plugin's warning note shows; Cancel leaves everything alone.
    await setSelection(null);
    let wholeState = await openDialog();
    await shot('dialog-whole-canvas');
    assert(wholeState.notices.length === 1 && wholeState.notices[0].includes('designed to work with selections')
        && wholeState.notices[0].includes('Warning: Entire canvas selected.'),
    'the whole-canvas warning note shows (' + JSON.stringify(wholeState.notices) + ')');
    let beforeWhole = await historyLength();
    await cancelDialog();
    assert((await historyLength()) === beforeWhole && (await changedCount()) === 0,
        'Cancel with no selection adds no history entry and changes nothing');
};
