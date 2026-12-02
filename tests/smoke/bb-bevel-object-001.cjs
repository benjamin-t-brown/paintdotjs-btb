// bb-bevel-object-001: Effects > Object > Bevel Object (after BoltBait's Bevel Object plugin v5.0,
// BevelObjectPlugin.cs).
// Level: real mouse clicks on Effects, the Object submenu, the entry, the checkboxes and OK / Cancel; number and
// color controls are driven with page.fill (real input events). Pixels, history and selections are read or set
// through the app API. Expected values are derived here by hand from the plugin source, not from production code.
//
// Fixture: transparent 800x600 layer, one opaque red (255,0,0,255) rectangle x 300..399, y 200..279. Depth 5.
//
// Default direction (RenderHighlightsLeft), row y = 240 (rows 235..245 are in the plugin's steady state), tracing the
// scan of the plugin: a pixel gets the highlight when a non-object pixel is found at the window's start side or to
// its left / above and nothing to its right / below; it gets the shadow when a non-object pixel is found to its right
// (or below). Result per column: x <= 298 shadow, 299..304 highlight, 305..394 no light, x >= 395 shadow.
// Per row (x = 350): y <= 198 shadow, 199..204 highlight, 205..274 none, y >= 275 shadow.
// Blur: triangle weights 1..6..1 (sum 36), weight total 36 * 36 = 1296.
//   (300,240): window x 295..305, solid columns 295..304 -> weights 1+2+3+4+5+6+5+4+3+2 = 35, highlight 299..304 ->
//   5+6+5+4+3+2 = 25. n = 36 * 35 = 1260, h = 36 * 25 = 900. coverage = trunc(1260 * 255 / 1296) = 247,
//   index = trunc(900 * 255 / 1260) = 182. Light color lerp(black, white, 182 / 255) = 182.
//   Strength 1, Keep original: lowerOnly = 8 (255 * 8 + 128 -> 8), total alpha 255, red = (255 * 8 + 182 * 247) / 255
//   = 184, green = blue = 182 * 247 / 255 = 176. Non-keep: (182,182,182) with alpha min(247, 255) = 247; with
//   strength 0.5: alpha trunc(247 * 0.5) = 123.
//   (399,240): window x 394..404, solid columns 395..404 (all shadow) -> 35, h = 0, index 0, light black:
//   Keep: red = 255 * 8 / 255 = 8, green = blue = 0, alpha 255.
//   (350,200) equals (300,240) and (350,279) equals (399,240): the vertical weights are the same (solid rows
//   195..204 = 35 with highlight 25, and rows 275..284 = 35 with no highlight).
//   (302,240): solid columns 297..304 -> 30 (highlight 299..304 -> 27), n = 1080, coverage 212, index 229.
//   Keep: lowerOnly = (255 * 43 + 128) -> 43, alpha 43 + 212 = 255, red = (255 * 43 + 229 * 212) / 255 = 233,
//   green = blue = 229 * 212 / 255 = 190.
//   (350,240): no solid pixel in the window, so Keep original returns the source pixel; non-keep returns transparent.
// Alternate direction (RenderHighlightsRight) mirrors only the horizontal scan (columns run right to left, the row
//   loop j still runs top to bottom): the highlight moves to the right side, so (399,240) becomes (184,176,176,255)
//   and (300,240) becomes (8,0,0,255): the left and right samples swap. The top / bottom samples do not change.
// Selection x 320..379, y 210..269: the plugin scans only the selection's rows and treats unselected pixels as
//   non-object. (320,240): solid 320..324 -> 6+5+4+3+2 = 20, all highlight, n = h = 36 * 20 = 720, coverage 141,
//   index 255 -> highlight white; Keep: lowerOnly = 114, (255, 141, 141, 255). (379,240): solid 375..379 shadow,
//   (114, 0, 0, 255). (350,210) equals (320,240). Everything outside the selection stays as the original.
module.exports = async ({page, app, shot, assert, log}) => {
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    assert(size.width === 800 && size.height === 600, 'blank document is 800x600 (the fixtures assume it)');

    let drawFixture = () => app(() => {
        let layer = window.app.getActiveDocumentWorkspace().getActiveLayer();
        let surface = layer.getSurface();
        let image = new ImageData(surface.getWidth(), surface.getHeight());
        for (let y = 200; y < 280; ++y) {
            for (let x = 300; x < 400; ++x) {
                image.data.set([255, 0, 0, 255], (y * image.width + x) * 4);
            }
        }
        surface.context.putImageData(image, 0, 0);
        layer.invalidate();
        window.__orig = new Uint8ClampedArray(
            surface.context.getImageData(0, 0, image.width, image.height).data);
    });
    let clearLayer = () => app(() => {
        let layer = window.app.getActiveDocumentWorkspace().getActiveLayer();
        let surface = layer.getSurface();
        surface.context.putImageData(new ImageData(surface.getWidth(), surface.getHeight()), 0, 0);
        layer.invalidate();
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
    // Counts the pixels outside the rectangle that differ from the original.
    let outsideChanged = rect => app(rect => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let data = surface.context.getImageData(0, 0, width, surface.getHeight()).data;
        let bad = 0;
        for (let offset = 0; offset < data.length; offset += 4) {
            let index = offset / 4;
            let x = index % width;
            let y = Math.floor(index / width);
            let inside = x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height;
            if (!inside && (data[offset] !== window.__orig[offset] || data[offset + 1] !== window.__orig[offset + 1]
                || data[offset + 2] !== window.__orig[offset + 2] || data[offset + 3] !== window.__orig[offset + 3])) {
                bad += 1;
            }
        }
        return bad;
    }, rect);

    let center = async selector => page.evaluate(selector => {
        let rect = document.querySelector(selector).getBoundingClientRect();
        return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
    }, selector);
    let click = async selector => {
        let box = await center(selector);
        await page.mouse.click(box.x, box.y);
    };
    let openMenu = async () => {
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
        await page.waitForFunction(() => document.getElementById('menu.effects.bevelObjectEffect') !== null,
            null, {timeout: 5000});
    };
    let readDialog = () => app(() => {
        let dialog = document.querySelector('.effect-config-dialog');
        let content = dialog.querySelector('.effect-config-content');
        let rowLabel = input => {
            let row = input.closest('.effect-config-row');
            let label = row === null ? null : row.querySelector('label, span');
            return label === null ? '' : label.textContent.trim();
        };
        return {
            title: dialog.querySelector('.app-dialog-title strong').textContent,
            numbers: Array.from(content.querySelectorAll('input[type=number]')).map(input => ({
                value: input.value, min: input.min, max: input.max, label: rowLabel(input)
            })),
            colors: Array.from(content.querySelectorAll('input[type=color]')).map(input => ({
                value: input.value, label: rowLabel(input)
            })),
            selects: content.querySelectorAll('select').length,
            checkboxes: Array.from(content.querySelectorAll('input[type=checkbox]')).map(input => ({
                checked: input.checked,
                text: input.closest('label').textContent.trim()
            })),
            notices: Array.from(content.querySelectorAll('.effect-config-source-notice')).map(note => note.textContent)
        };
    });
    let openDialog = async () => {
        await openMenu();
        await click('[id="menu.effects.bevelObjectEffect"]');
        await page.waitForSelector('.effect-config-dialog', {timeout: 5000});
        await page.waitForTimeout(80);
        return readDialog();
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
    // The dialog remembers the last used values, so every run sets every control.
    let configure = async cfg => {
        await page.fill('.effect-config-content input[type=number] >> nth=0', String(cfg.depth));
        await page.fill('.effect-config-content input[type=number] >> nth=1', String(cfg.strength));
        await page.fill('.effect-config-content input[type=color] >> nth=0', cfg.highlight);
        await page.fill('.effect-config-content input[type=color] >> nth=1', cfg.shadow);
        for (let [index, wanted] of [[0, cfg.alternate], [1, cfg.keep]]) {
            let selector = '.effect-config-content input[type=checkbox] >> nth=' + index;
            let checked = await page.evaluate(({index}) => document.querySelectorAll(
                '.effect-config-content input[type=checkbox]')[index].checked, {index});
            if (checked !== wanted) {
                await page.click(selector);
            }
        }
        await page.waitForTimeout(400);
        let now = await readDialog();
        assert(now.checkboxes[0].checked === cfg.alternate && now.checkboxes[1].checked === cfg.keep,
            'checkboxes are alternate=' + cfg.alternate + ' keep=' + cfg.keep + ' (' + JSON.stringify(now.checkboxes) + ')');
    };
    let base = {depth: 5, strength: 1, highlight: '#ffffff', shadow: '#000000', alternate: false, keep: true};
    let runEffect = async (cfg, name, rect = null) => {
        await setSelection(rect);
        await openDialog();
        await configure(cfg);
        await shot('dialog-' + name);
        let added = await confirmDialog();
        assert(added === 1, name + ' adds exactly one history entry (got ' + added + ')');
        await shot(name);
    };
    let near = (actual, expected, tolerance) => expected.every((channel, index) => Math.abs(actual[index] - channel) <= tolerance);
    let measured = {};

    // 1. No objects: an all-transparent layer shows the plugin's note and Cancel changes nothing.
    await clearLayer();
    let emptyState = await openDialog();
    await shot('dialog-no-objects');
    assert(emptyState.notices.length === 1 && emptyState.notices[0].includes('Error: No objects detected on this layer.'),
        'an empty layer shows the "No objects detected" note (' + JSON.stringify(emptyState.notices) + ')');
    await cancelDialog();

    // 2. Menu: Effects > Object > Bevel Object with the prepared icon; neighbours stay.
    await drawFixture();
    await setSelection(null);
    await openMenu();
    let entries = await app(async () => {
        let entry = document.getElementById('menu.effects.bevelObjectEffect');
        let image = entry.querySelector('img.icon');
        // The icon may still be loading right after the menu opens; wait for it (bounded).
        for (let attempt = 0; attempt < 50 && !(image.complete && image.naturalWidth > 0); attempt++) {
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        let names = ['alphaToGrayEffect', 'dropShadowEffect', 'featherObjectEffect', 'grayToAlphaEffect',
            'morphologyEffect', 'outlineEffect', 'outlineObjectEffect'].map(id => {
            let element = document.getElementById('menu.effects.' + id);
            return element === null ? null : (element.querySelector('.text') || element).textContent.trim();
        });
        return {
            text: (entry.querySelector('.text') || entry).textContent.trim(),
            src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0, names
        };
    });
    await shot('menu');
    log('object menu ' + JSON.stringify(entries));
    assert(entries.text === 'Bevel Object', 'the entry is named Bevel Object (' + entries.text + ')');
    assert(entries.src.endsWith('bb_bevel_object_effect.png') && entries.loaded,
        'the prepared icon loads (' + entries.src + ')');
    assert(entries.names.every(name => name !== null), 'the other Object entries are still there (' + entries.names.join('|') + ')');
    await page.keyboard.press('Escape');
    await page.mouse.click(5, 400);
    await page.waitForTimeout(30);

    // 3. Dialog defaults and ranges (the plugin's property collection).
    await setSelection(null);
    let state = await openDialog();
    log('dialog ' + JSON.stringify(state));
    await shot('dialog-defaults');
    measured.dialog = state;
    assert(state.title === 'Bevel Object', 'dialog title is Bevel Object (' + state.title + ')');
    assert(state.numbers.length === 2, 'two number controls (' + JSON.stringify(state.numbers) + ')');
    assert(state.numbers[0].label === 'Depth' && state.numbers[0].value === '5' && state.numbers[0].min === '1'
        && state.numbers[0].max === '50', 'Depth is 1..50 = 5 (' + JSON.stringify(state.numbers[0]) + ')');
    assert(state.numbers[1].label === 'Strength' && Number(state.numbers[1].value) === 0.5 && state.numbers[1].min === '0'
        && state.numbers[1].max === '1', 'Strength is 0..1 = 0.5 (' + JSON.stringify(state.numbers[1]) + ')');
    assert(state.colors.length === 2 && state.colors[0].label === 'Highlight color' && state.colors[0].value === '#ffffff'
        && state.colors[1].label === 'Shadow color' && state.colors[1].value === '#000000',
    'Highlight color white, Shadow color black (' + JSON.stringify(state.colors) + ')');
    assert(state.checkboxes.length === 2 && state.checkboxes[0].text.includes('Use alternate lighting direction')
        && state.checkboxes[0].checked === false && state.checkboxes[1].text.includes('Keep original image')
        && state.checkboxes[1].checked === true,
    'checkboxes "Use alternate lighting direction" off and "Keep original image" on (' + JSON.stringify(state.checkboxes) + ')');
    assert(state.selects === 0 && state.notices.length === 0, 'no other controls, and no note on a layer that has objects');

    // 4. Cancel after changing values: the preview shows the bevel, Cancel restores pixels and adds no history.
    await configure(base);
    let previewPixel = await pixel(300, 240);
    assert(near(previewPixel, [184, 176, 176, 255], 3), 'the live preview already shows the bevel (' + previewPixel + ')');
    let before = await historyLength();
    await cancelDialog();
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    assert((await changedCount()) === 0, 'Cancel restores the original image');

    // 5. Default direction, strength 1, Keep original: highlight on the left / top, shadow on the right / bottom.
    await runEffect(base, 'default-keep');
    let samples = {};
    for (let [name, x, y] of [['left', 300, 240], ['right', 399, 240], ['top', 350, 200], ['bottom', 350, 279],
        ['inner', 302, 240], ['interior', 350, 240], ['bgLeft', 298, 240], ['bgFar', 100, 100]]) {
        samples[name] = await pixel(x, y);
    }
    measured.defaultKeep = samples;
    log('default keep ' + JSON.stringify(samples));
    assert(near(samples.left, [184, 176, 176, 255], 3), 'left edge (300,240) is highlighted: ' + samples.left);
    assert(near(samples.right, [8, 0, 0, 255], 3), 'right edge (399,240) is shaded: ' + samples.right);
    assert(near(samples.top, [184, 176, 176, 255], 3), 'top edge (350,200) is highlighted: ' + samples.top);
    assert(near(samples.bottom, [8, 0, 0, 255], 3), 'bottom edge (350,279) is shaded: ' + samples.bottom);
    assert(near(samples.inner, [233, 190, 190, 255], 2), 'inner pixel (302,240): ' + samples.inner);
    assert(near(samples.interior, [255, 0, 0, 255], 0), 'interior (350,240) keeps the source pixel exactly: ' + samples.interior);
    assert(samples.bgLeft[3] === 0 && samples.bgFar[3] === 0,
        'transparent pixels stay transparent (alpha limited to the source alpha)');
    assert(samples.left[0] > samples.right[0] + 100, 'the lit side is brighter than the shaded side');
    let runUndo = await historyLength();
    await undo();
    assert((await historyLength()) === runUndo - 1 && (await changedCount()) === 0, 'one undo removes the whole effect');

    // 6. Alternate direction swaps the highlighted and shaded samples.
    await runEffect({...base, alternate: true}, 'alternate-keep');
    let alt = {left: await pixel(300, 240), right: await pixel(399, 240), top: await pixel(350, 200),
        bottom: await pixel(350, 279)};
    measured.alternateKeep = alt;
    log('alternate keep ' + JSON.stringify(alt));
    assert(near(alt.right, samples.left, 3) && near(alt.left, samples.right, 3),
        'alternate direction swaps the left and right samples (' + alt.left + ' / ' + alt.right + ')');
    assert(near(alt.right, [184, 176, 176, 255], 3) && near(alt.left, [8, 0, 0, 255], 3),
        'alternate: right side highlighted, left side shaded');
    assert(near(alt.top, samples.top, 3) && near(alt.bottom, samples.bottom, 3),
        'alternate: the vertical scan is unchanged, top stays highlighted and bottom shaded (' + alt.top + ' / ' + alt.bottom + ')');
    await undo();

    // 7. Keep original off, strength 0.5: the light color only, alpha limited to the source alpha.
    await runEffect({...base, strength: 0.5, keep: false}, 'half-nokeep');
    let half = {left: await pixel(300, 240), right: await pixel(399, 240), interior: await pixel(350, 240),
        background: await pixel(298, 240)};
    measured.halfNoKeep = half;
    log('strength 0.5, keep off ' + JSON.stringify(half));
    assert(near(half.left, [182, 182, 182, 123], 3), 'strength 0.5 without Keep: left (300,240) = light 182, alpha 123: ' + half.left);
    assert(near(half.right, [0, 0, 0, 123], 3), 'right (399,240) = shadow, alpha 123: ' + half.right);
    assert(half.interior.every(channel => channel === 0), 'without Keep the untouched interior (350,240) becomes transparent: ' + half.interior);
    assert(half.background[3] === 0, 'transparent source pixels stay transparent');
    await undo();

    // 8. Custom colors without Keep: lerp(shadow, highlight, 182 / 255) per channel.
    await runEffect({...base, highlight: '#ff8000', shadow: '#000080', keep: false}, 'colors');
    let colored = await pixel(300, 240);
    measured.colors = colored;
    log('colors (300,240) ' + colored);
    assert(near(colored, [182, 91, 36, 247], 3), 'highlight #ff8000, shadow #000080 gives (182,91,36), alpha 247: ' + colored);
    await undo();
    assert((await changedCount()) === 0, 'undo restores the original after the color run');

    // 9. Selection boundary: only the selection is scanned and rendered; unselected pixels count as non-object.
    let selected = {x: 320, y: 210, width: 60, height: 60};
    await runEffect(base, 'selected', selected);
    let sel = {left: await pixel(320, 240), right: await pixel(379, 240), top: await pixel(350, 210),
        interior: await pixel(350, 240), outside: await pixel(318, 240)};
    measured.selection = sel;
    log('selection ' + JSON.stringify(sel) + ' outside differences ' + await outsideChanged(selected));
    assert(near(sel.left, [255, 141, 141, 255], 3), 'selection left column (320,240) behaves as an object edge: ' + sel.left);
    assert(near(sel.right, [114, 0, 0, 255], 3), 'selection right column (379,240) is shaded: ' + sel.right);
    assert(near(sel.top, [255, 141, 141, 255], 3), 'selection top row (350,210) is highlighted: ' + sel.top);
    assert(near(sel.interior, [255, 0, 0, 255], 0), 'selected interior keeps the source pixel');
    assert(near(sel.outside, [255, 0, 0, 255], 0), 'pixel just outside the selection (318,240) is unchanged');
    assert((await outsideChanged(selected)) === 0, 'every pixel outside the selection equals the original');
    let selectedUndo = await historyLength();
    await undo();
    assert((await historyLength()) === selectedUndo - 1 && (await changedCount()) === 0, 'one undo restores the selected run');
    await setSelection(null);

    await app(m => {
        window.__measured = m;
    }, measured);
    log('measured ' + JSON.stringify(measured));
};
