// bb-bevel-selection-001: Effects > Selection > Bevel Selection (after BoltBait's Bevel Selection plugin v5.0,
// BevelSelectionPlugin.cs).
// Level: real mouse clicks on Effects, the Selection submenu, the entry, the checkboxes and OK / Cancel; number and
// color controls are driven with page.fill (real input events). Pixels, history and selections are set up or read
// through the app API (not real canvas drags). Expected values are derived here by hand from the plugin source, not
// from production code.
//
// Plugin facts used (the window is Depth 5: triangle weights 1,2,3,4,5,6,5,4,3,2,1, sum 36, total 36 * 36 = 1296):
//   - PreRenderSelection marks every selected pixel as an object pixel (the layer alpha is never read), only
//     selected pixels are scanned and lit, and unselected pixels carry no light.
//   - Default scan (RenderHighlightsLeft): per selected rectangle edge the five pixels along the left and top edge are
//     highlight, the five along the right and bottom edge are shadow, nothing inside.
//   - Blur at the left edge pixel (320,240) of the selection x 320..379: window x 315..325, lit columns 320..324 get
//     weights 6+5+4+3+2 = 20 (all highlight), the vertical window rows 235..245 is full (36), so n = h = 36 * 20 = 720,
//     coverage = trunc(720 * 255 / 1296) = 141, index = trunc(720 * 255 / 720) = 255 (highlight).
//     Keep original, strength 1, source (255,0,0,255): lowerOnly = 255 * 114 + 128 -> 114, total alpha 255,
//     red = 255, green = blue = 255 * 141 / 255 = 141 -> (255,141,141,255).
//   - Right edge (379,240): lit columns 375..379 -> weights 2+3+4+5+6 = 20, no highlight: index 0, light black:
//     red = 255 * 114 / 255 = 114 -> (114,0,0,255). Top (350,210) equals the left edge, bottom (350,269) the right edge
//     (the unselected rows below carry no light, unlike Bevel Object, where the surrounding background is lit).
//   - Alternate direction (RenderHighlightsRight) mirrors the horizontal scan and skips the first pixel of the run:
//     the right edge becomes highlight (255,141,141,255); the left edge column 320 is not lit itself and columns
//     321..324 are shadow: weights 5+4+3+2 = 14, n = 504, coverage 99, black: lowerOnly = 255 * 156 + 128 -> 156,
//     red = 255 * 156 / 255 = 156 -> (156,0,0,255). Top / bottom do not change (only the horizontal scan flips).
//   - L shape x 320..379 y 210..269 plus x 380..439 y 210..239: (320,225) and (439,225) behave as the left / right edges
//     of a rectangle (255,141,141,255) / (114,0,0,255); the notch's bottom edge row y = 239 at x = 410 is shadow like a
//     bottom edge (114,0,0,255); (379,255) borders the notch (unselected to its right): (114,0,0,255). Nothing outside
//     the selection (the notch included) changes.
//   - Source alpha 128 (255,0,0,128) at (320,240), strength 1: lowerOnly = 128 * 114 + 128 = 14720 -> 57; total alpha
//     57 + 141 = 198; green = blue = 255 * 141 / 198 = 181. Keep original alpha on: (255,181,181,128). Keep original
//     alpha off: (255,181,181,198). Keep original image off: the light color with its own alpha, not limited to the
//     source alpha: (255,255,255,141).
//   - Layer alpha plays no part in the geometry: a transparent block inside the selection (x 340..359 y 225..254, far
//     from every edge) gives exactly the pixels of the uniform run outside the block, and the block stays as it was.
//   - Colors #ff8000 / #000080, Keep original image off, strength 0.5: left (255,128,0,70), right (0,0,128,70), where
//     70 = trunc(141 * 0.5); the untouched interior becomes transparent.
module.exports = async ({page, app, shot, assert, log}) => {
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    assert(size.width === 800 && size.height === 600, 'blank document is 800x600 (the fixtures assume it)');

    // Uniform red layer with the given alpha; hole = a fully transparent block inside the layer.
    let drawFixture = (alpha, hole = false) => app(({alpha, hole}) => {
        let layer = window.app.getActiveDocumentWorkspace().getActiveLayer();
        let surface = layer.getSurface();
        let image = new ImageData(surface.getWidth(), surface.getHeight());
        for (let y = 0; y < image.height; ++y) {
            for (let x = 0; x < image.width; ++x) {
                if (!(hole && x >= 340 && x < 360 && y >= 225 && y < 255)) {
                    image.data.set([255, 0, 0, alpha], (y * image.width + x) * 4);
                }
            }
        }
        surface.context.putImageData(image, 0, 0);
        layer.invalidate();
        window.__orig = new Uint8ClampedArray(
            surface.context.getImageData(0, 0, image.width, image.height).data);
    }, {alpha, hole});
    let historyLength = () => app(() => window.app.getActiveDocumentWorkspace().getHistory().getUndoStack().length);
    let undo = () => app(() => window.app.getActiveDocumentWorkspace().getHistory().stepBackward());
    // shape: null (no selection) or a list of [x, y, width, height] rectangles, united.
    let setSelection = shape => app(shape => {
        let selection = window.app.getActiveDocumentWorkspace().getSelection();
        selection.reset();
        if (shape !== null) {
            shape.forEach((rect, index) => {
                selection.setContinuation(new Rectangle(rect[0], rect[1], rect[2], rect[3]),
                    index === 0 ? CombineMode.REPLACE : CombineMode.UNION);
                selection.commitContinuation();
            });
        }
    }, shape);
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
    // Counts the pixels outside every rectangle of the shape that differ from the original.
    let outsideChanged = shape => app(shape => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let data = surface.context.getImageData(0, 0, width, surface.getHeight()).data;
        let bad = 0;
        for (let offset = 0; offset < data.length; offset += 4) {
            let index = offset / 4;
            let x = index % width;
            let y = Math.floor(index / width);
            let inside = shape.some(rect => x >= rect[0] && x < rect[0] + rect[2] && y >= rect[1] && y < rect[1] + rect[3]);
            if (!inside && (data[offset] !== window.__orig[offset] || data[offset + 1] !== window.__orig[offset + 1]
                || data[offset + 2] !== window.__orig[offset + 2] || data[offset + 3] !== window.__orig[offset + 3])) {
                bad += 1;
            }
        }
        return bad;
    }, shape);
    let rememberResult = () => app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        window.__uniform = new Uint8ClampedArray(
            surface.context.getImageData(0, 0, surface.getWidth(), surface.getHeight()).data);
    });
    // Compares the layer to the remembered uniform result outside the hole block and to the original inside it.
    let compareHole = () => app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let data = surface.context.getImageData(0, 0, width, surface.getHeight()).data;
        let outsideDiff = 0;
        let insideDiff = 0;
        for (let offset = 0; offset < data.length; offset += 4) {
            let index = offset / 4;
            let x = index % width;
            let y = Math.floor(index / width);
            let inHole = x >= 340 && x < 360 && y >= 225 && y < 255;
            let reference = inHole ? window.__orig : window.__uniform;
            let differs = [0, 1, 2, 3].some(channel => data[offset + channel] !== reference[offset + channel]);
            if (differs) {
                if (inHole) {
                    insideDiff += 1;
                } else {
                    outsideDiff += 1;
                }
            }
        }
        return {outsideDiff, insideDiff};
    });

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
        await page.waitForFunction(() => document.getElementById('menu.effects.bevelSelectionEffect') !== null,
            null, {timeout: 5000});
    };
    let closeMenu = async () => {
        await page.keyboard.press('Escape');
        await page.mouse.click(5, 400);
        await page.waitForTimeout(30);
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
                checked: input.checked, disabled: input.disabled,
                text: input.closest('label').textContent.trim()
            })),
            notices: Array.from(content.querySelectorAll('.effect-config-notice')).map(note => note.textContent)
        };
    });
    let openDialog = async () => {
        await openMenu();
        await click('[id="menu.effects.bevelSelectionEffect"]');
        await page.waitForSelector('.effect-config-dialog', {timeout: 5000});
        await page.waitForTimeout(150);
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
        // Keep original image first: Keep original alpha is read-only while it is off.
        for (let [index, wanted] of [[0, cfg.alternate], [1, cfg.keep], [2, cfg.keepAlpha]]) {
            let selector = '.effect-config-content input[type=checkbox] >> nth=' + index;
            let state = await page.evaluate(({index}) => {
                let input = document.querySelectorAll('.effect-config-content input[type=checkbox]')[index];
                return {checked: input.checked, disabled: input.disabled};
            }, {index});
            if (state.checked !== wanted && !state.disabled) {
                await page.click(selector);
            }
        }
        await page.waitForTimeout(400);
        let now = await readDialog();
        assert(now.checkboxes[0].checked === cfg.alternate && now.checkboxes[1].checked === cfg.keep
            && (cfg.keep ? now.checkboxes[2].checked === cfg.keepAlpha : now.checkboxes[2].disabled),
        'checkboxes are alternate=' + cfg.alternate + ' keep=' + cfg.keep + ' keepAlpha=' + cfg.keepAlpha
            + ' (' + JSON.stringify(now.checkboxes) + ')');
    };
    let base = {depth: 5, strength: 1, highlight: '#ffffff', shadow: '#000000', alternate: false, keep: true,
        keepAlpha: true};
    let runEffect = async (cfg, name, shape) => {
        await setSelection(shape);
        await openDialog();
        await configure(cfg);
        await shot('dialog-' + name);
        let added = await confirmDialog();
        assert(added === 1, name + ' adds exactly one history entry (got ' + added + ')');
        await shot(name);
    };
    let near = (actual, expected, tolerance) => expected.every((channel, index) => Math.abs(actual[index] - channel) <= tolerance);
    let measured = {};
    let rect = [[320, 210, 60, 60]];
    let lShape = [[320, 210, 60, 60], [380, 210, 60, 30]];

    // 1. Menu: Effects > Selection > Bevel Selection with the prepared icon; neighbours stay.
    await drawFixture(255);
    await setSelection(null);
    await openMenu();
    let entries = await app(async () => {
        let entry = document.getElementById('menu.effects.bevelSelectionEffect');
        let image = entry.querySelector('img.icon');
        // The icon may still be loading right after the menu opens; wait for it (bounded).
        for (let attempt = 0; attempt < 50 && !(image.complete && image.naturalWidth > 0); attempt++) {
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        let names = ['outlineSelectionEffect', 'blurSelectionEdgeEffect', 'featherSelectionEffect',
            'flipHorizontalEffect'].map(id => {
            let element = document.getElementById('menu.effects.' + id);
            return element === null ? null : (element.querySelector('.text') || element).textContent.trim();
        });
        return {
            text: (entry.querySelector('.text') || entry).textContent.trim(),
            src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0, names
        };
    });
    await shot('menu');
    log('selection menu ' + JSON.stringify(entries));
    assert(entries.text === 'Bevel Selection', 'the entry is named Bevel Selection (' + entries.text + ')');
    assert(entries.src.endsWith('bb_bevel_selection_effect.png') && entries.loaded,
        'the prepared icon loads (' + entries.src + ')');
    assert(entries.names.every(name => name !== null), 'the other Selection entries are still there (' + entries.names.join('|') + ')');
    await closeMenu();

    // 2. Whole canvas selected: the plugin's warning note.
    await setSelection(null);
    let whole = await openDialog();
    log('whole-canvas notices ' + JSON.stringify(whole.notices));
    await shot('dialog-whole-canvas');
    assert(whole.notices.length === 1 && whole.notices[0].includes('Warning: Entire canvas selected.'),
        'the whole-canvas warning is shown (' + JSON.stringify(whole.notices) + ')');
    await cancelDialog();

    // 3. Dialog defaults and ranges (the plugin's property collection), and the Keep alpha read-only rule.
    await setSelection(rect);
    let state = await openDialog();
    log('dialog ' + JSON.stringify(state));
    await shot('dialog-defaults');
    measured.dialog = state;
    assert(state.title === 'Bevel Selection', 'dialog title is Bevel Selection (' + state.title + ')');
    assert(state.numbers.length === 2, 'two number controls (' + JSON.stringify(state.numbers) + ')');
    assert(state.numbers[0].label === 'Depth' && state.numbers[0].value === '5' && state.numbers[0].min === '1'
        && state.numbers[0].max === '50', 'Depth is 1..50 = 5 (' + JSON.stringify(state.numbers[0]) + ')');
    assert(state.numbers[1].label === 'Strength' && Number(state.numbers[1].value) === 0.5 && state.numbers[1].min === '0'
        && state.numbers[1].max === '1', 'Strength is 0..1 = 0.5 (' + JSON.stringify(state.numbers[1]) + ')');
    assert(state.colors.length === 2 && state.colors[0].label === 'Highlight color' && state.colors[0].value === '#ffffff'
        && state.colors[1].label === 'Shadow color' && state.colors[1].value === '#000000',
    'Highlight color white, Shadow color black (' + JSON.stringify(state.colors) + ')');
    assert(state.checkboxes.length === 3 && state.checkboxes[0].text.includes('Use alternate lighting direction')
        && state.checkboxes[0].checked === false && state.checkboxes[1].text.includes('Keep original image')
        && state.checkboxes[1].checked === true && state.checkboxes[2].text.includes('Keep original alpha')
        && state.checkboxes[2].checked === true && state.checkboxes[2].disabled === false,
    'checkboxes: alternate off, Keep original image on, Keep original alpha on and enabled ('
        + JSON.stringify(state.checkboxes) + ')');
    assert(state.selects === 0 && state.notices.length === 0, 'no other controls, and no note with a selection');
    await page.click('.effect-config-content input[type=checkbox] >> nth=1');
    await page.waitForTimeout(100);
    let readOnly = await readDialog();
    assert(readOnly.checkboxes[2].disabled === true,
        'Keep original alpha is read-only while Keep original image is off (' + JSON.stringify(readOnly.checkboxes) + ')');
    await shot('dialog-keep-off');
    await page.click('.effect-config-content input[type=checkbox] >> nth=1');
    await page.waitForTimeout(100);
    assert((await readDialog()).checkboxes[2].disabled === false, 'Keep original alpha is editable again');

    // 4. Cancel after a live preview: the preview shows the bevel, Cancel restores pixels and adds no history.
    await configure(base);
    let previewPixel = await pixel(320, 240);
    assert(near(previewPixel, [255, 141, 141, 255], 3), 'the live preview already shows the bevel (' + previewPixel + ')');
    let before = await historyLength();
    await cancelDialog();
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    assert((await changedCount()) === 0, 'Cancel restores the original image');

    // 5. Default direction on a uniform opaque layer: only the selected rectangle contributes.
    await runEffect(base, 'default-keep', rect);
    let samples = {};
    for (let [name, x, y] of [['left', 320, 240], ['right', 379, 240], ['top', 350, 210], ['bottom', 350, 269],
        ['interior', 350, 240], ['justOutsideLeft', 318, 240], ['justOutsideTop', 350, 208]]) {
        samples[name] = await pixel(x, y);
    }
    measured.defaultKeep = samples;
    log('default keep ' + JSON.stringify(samples) + ' outside differences ' + await outsideChanged(rect));
    assert(near(samples.left, [255, 141, 141, 255], 3), 'left edge (320,240) is highlighted: ' + samples.left);
    assert(near(samples.right, [114, 0, 0, 255], 3), 'right edge (379,240) is shaded: ' + samples.right);
    assert(near(samples.top, [255, 141, 141, 255], 3), 'top edge (350,210) is highlighted: ' + samples.top);
    assert(near(samples.bottom, [114, 0, 0, 255], 3), 'bottom edge (350,269) is shaded: ' + samples.bottom);
    assert(near(samples.interior, [255, 0, 0, 255], 0), 'interior (350,240) keeps the source pixel: ' + samples.interior);
    assert(near(samples.justOutsideLeft, [255, 0, 0, 255], 0) && near(samples.justOutsideTop, [255, 0, 0, 255], 0),
        'pixels just outside the selection are unchanged (no light leaks out of the selection)');
    assert((await outsideChanged(rect)) === 0, 'every pixel outside the selection equals the original');
    await rememberResult();
    let runUndo = await historyLength();
    await undo();
    assert((await historyLength()) === runUndo - 1 && (await changedCount()) === 0, 'one undo removes the whole effect');

    // 6. Alternate lighting direction: the horizontal scan flips.
    await runEffect({...base, alternate: true}, 'alternate-keep', rect);
    let alt = {left: await pixel(320, 240), right: await pixel(379, 240), top: await pixel(350, 210),
        bottom: await pixel(350, 269)};
    measured.alternateKeep = alt;
    log('alternate keep ' + JSON.stringify(alt));
    assert(near(alt.right, [255, 141, 141, 255], 3), 'alternate: right edge (379,240) is highlighted: ' + alt.right);
    assert(near(alt.left, [156, 0, 0, 255], 3),
        'alternate: left edge (320,240) is shaded; the run\'s first pixel is not lit: ' + alt.left);
    assert(near(alt.top, [255, 141, 141, 255], 3) && near(alt.bottom, [114, 0, 0, 255], 3),
        'alternate: top stays highlighted and bottom shaded (' + alt.top + ' / ' + alt.bottom + ')');
    assert((await outsideChanged(rect)) === 0, 'alternate: nothing outside the selection changes');
    await undo();
    assert((await changedCount()) === 0, 'undo restores the original after the alternate run');

    // 7. Nonrectangular boundary: an L shape; the notch is outside the selection.
    await runEffect(base, 'l-shape', lShape);
    let ell = {left: await pixel(320, 225), right: await pixel(439, 225), notchBottom: await pixel(410, 239),
        notchSide: await pixel(379, 255), inNotch: await pixel(410, 245), interior: await pixel(350, 225)};
    measured.lShape = ell;
    log('L shape ' + JSON.stringify(ell) + ' outside differences ' + await outsideChanged(lShape));
    assert(near(ell.left, [255, 141, 141, 255], 3), 'L shape left edge (320,225) is highlighted: ' + ell.left);
    assert(near(ell.right, [114, 0, 0, 255], 3), 'L shape right edge (439,225) is shaded: ' + ell.right);
    assert(near(ell.notchBottom, [114, 0, 0, 255], 3), 'L shape notch-bottom edge (410,239) is shaded: ' + ell.notchBottom);
    assert(near(ell.notchSide, [114, 0, 0, 255], 3), 'L shape edge beside the notch (379,255) is shaded: ' + ell.notchSide);
    assert(near(ell.inNotch, [255, 0, 0, 255], 0), 'the notch (410,245) is outside the selection and unchanged');
    assert(near(ell.interior, [255, 0, 0, 255], 0), 'L shape interior (350,225) is unchanged');
    assert((await outsideChanged(lShape)) === 0, 'L shape: every pixel outside the selection equals the original');
    await undo();
    assert((await changedCount()) === 0, 'undo restores the original after the L run');

    // 8. Source alpha 128: Keep original alpha on / off, Keep original image off (alpha not limited to the source).
    await drawFixture(128);
    await runEffect(base, 'alpha-keepalpha', rect);
    let keepAlphaOn = await pixel(320, 240);
    await undo();
    await runEffect({...base, keepAlpha: false}, 'alpha-nokeepalpha', rect);
    let keepAlphaOff = await pixel(320, 240);
    await undo();
    await runEffect({...base, keep: false}, 'alpha-nokeep', rect);
    let noKeep = await pixel(320, 240);
    let noKeepInterior = await pixel(350, 240);
    await undo();
    measured.alpha128 = {keepAlphaOn, keepAlphaOff, noKeep, noKeepInterior};
    log('alpha 128 ' + JSON.stringify(measured.alpha128));
    assert(near(keepAlphaOn, [255, 181, 181, 128], 3), 'Keep original alpha on keeps the source alpha 128: ' + keepAlphaOn);
    assert(near(keepAlphaOff, [255, 181, 181, 198], 3), 'Keep original alpha off uses the blended alpha 198: ' + keepAlphaOff);
    assert(near(noKeep, [255, 255, 255, 141], 3), 'Keep original image off writes the light with alpha 141 (above the source alpha 128): ' + noKeep);
    assert(noKeepInterior.every(channel => channel === 0), 'Keep original image off makes the interior transparent: ' + noKeepInterior);
    assert((await changedCount()) === 0, 'undo restores the original after the alpha runs');

    // 9. Layer alpha does not drive the geometry: a transparent block inside the selection gives no edge light.
    await drawFixture(255, true);
    await runEffect(base, 'hole', rect);
    let holeSamples = {holeEdge: await pixel(340, 240), holeInside: await pixel(350, 240),
        beside: await pixel(338, 240), left: await pixel(320, 240)};
    let holeCompare = await compareHole();
    measured.hole = {holeSamples, holeCompare};
    log('hole ' + JSON.stringify(measured.hole));
    assert(holeSamples.holeEdge.every(channel => channel === 0) && near(holeSamples.beside, [255, 0, 0, 255], 0),
        'the transparent block stays transparent and the pixels beside it are unchanged: ' + JSON.stringify(holeSamples));
    assert(near(holeSamples.left, [255, 141, 141, 255], 3), 'the selection edge is still beveled: ' + holeSamples.left);
    assert(holeCompare.outsideDiff === 0 && holeCompare.insideDiff === 0,
        'the result equals the uniform-layer result everywhere outside the block, and the block is untouched ('
        + JSON.stringify(holeCompare) + ')');
    await undo();
    assert((await changedCount()) === 0, 'undo restores the original after the hole run');

    // 10. Custom colors, strength 0.5, Keep original image off.
    await drawFixture(255);
    await runEffect({...base, strength: 0.5, highlight: '#ff8000', shadow: '#000080', keep: false}, 'colors', rect);
    let colors = {left: await pixel(320, 240), right: await pixel(379, 240), interior: await pixel(350, 240)};
    measured.colors = colors;
    log('colors ' + JSON.stringify(colors));
    assert(near(colors.left, [255, 128, 0, 70], 3), 'highlight #ff8000 at strength 0.5 (left): ' + colors.left);
    assert(near(colors.right, [0, 0, 128, 70], 3), 'shadow #000080 at strength 0.5 (right): ' + colors.right);
    assert(colors.interior.every(channel => channel === 0), 'the interior becomes transparent without Keep original image');
    await undo();
    assert((await changedCount()) === 0, 'undo restores the original after the color run');
    await setSelection(null);

    await app(m => {
        window.__measured = m;
    }, measured);
    log('measured ' + JSON.stringify(measured));
};
