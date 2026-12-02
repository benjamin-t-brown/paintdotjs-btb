// bb-inner-shadow-selection-001: Effects > Selection > Inner Shadow (after BoltBait's SelectionInnerShadowEffectPlugin,
// SelectionTools v5.0).
// Level: real mouse clicks on Effects, the Selection / Object submenus, the entries and OK / Cancel; number, color and
// checkbox controls are driven with page.fill / page.click. Pixels, history and selections are set up or read through
// the app API (not real canvas drags). Expected values are derived here by hand, not from production code.
//
// Plugin facts used (inputs: uniform opaque red (255,0,0,255), selection x 350..449 y 250..349, black shadow, Shadow
// Length 10, Blur Radius 0 unless stated):
//   - The scratch layer is opaque (alpha 255) outside the selection and transparent inside; the layer alpha is not read.
//     It is motion blurred (not centered; the sample line runs from the pixel to (cos t, -sin t) * 10, t = angle + 180
//     degrees, 16 evenly spaced bilinear samples), then Gaussian blurred (radius 0 = untouched); only alpha is read.
//   - Angle 0: samples run to the left (x - 10 * i / 15). Left edge pixel x = 350: samples 350 (0), 349.33 (170),
//     then 14 samples of 255: (170 + 14 * 255) / 16 = 233.75 -> 233. Normal blend of black at alpha 233 over opaque red:
//     lowerOnly = (255 * 22 + 128 -> 22), total alpha 255, red = 255 * 22 / 255 = 22 -> (22,0,0,255).
//     x = 351: samples 351, 350.33 (0), 349.67 (85), then 13 x 255: 3400 / 16 = 212 -> lowerOnly 43 -> (43,0,0,255).
//     x = 359: the last sample (349) is 255 and the one before it (349.67) is 85: 340 / 16 = 21 -> lowerOnly
//     255 * 234 + 128 -> 234 -> (234,0,0,255). x = 360 (last sample 350) and everything deeper: 0.
//     The right edge x = 449 sees no scratch alpha: unchanged.
//   - Angle 180: mirror image (samples to the right): right edge x = 449 -> (22,0,0,255), left edge unchanged.
//   - Angle 90 (samples downward): bottom edge y = 349 -> (22,0,0,255), top edge unchanged.
//   - Default angle -45: samples run up and to the left in steps of 10 * cos(45 deg) / 15 = 0.4714 on both axes. Top edge
//     pixel (400,250): vertical sample offsets d = 0, 0.471, 0.943, then >= 1.414 (13 samples): row 249 is opaque scratch,
//     row 250 is clear, so the value at offset d < 1 is 255 * d: (0 + 120.2 + 240.4 + 13 * 255) / 16 = 229.7 -> 229;
//     Shadow Strength 0.8 -> trunc(229 * 0.8) = 183 -> lowerOnly 72 -> (72,0,0,255). The left edge pixel (350,300)
//     is the transposed case: the same (72,0,0,255). Bottom and right edges (400,349), (449,300) are unchanged.
//   - Strength 0.5, angle 0: trunc(233 * 0.5) = 116 -> lowerOnly 139 (255 * 139 + 128 = 35573, 35573 + (35573 >> 8) >> 8);
//     color #ff8000: red 255, green trunc(128 * 116 / 255) = 58, blue 0 -> (255,58,0,255).
//   - Source alpha 128, angle 0, strength 1: lowerOnly = 128 * 22 + 128 -> 11, total alpha 11 + 233 = 244, red =
//     255 * 11 / 244 = 11 -> (11,0,0,244). The result alpha is the blended alpha, NOT limited to the source alpha 128
//     (the Object variant limits it). Keep original image off, color #ff8000: the shadow pixel alone, alpha 233, again
//     not limited to the source alpha -> (255,128,0,233); a pixel without shadow becomes transparent.
//   - The geometry comes from the selection only: a transparent block inside the selection casts no shadow.
//   - Nonrectangular selection (L: x 350..449 y 250..349 plus x 450..549 y 250..299), angle 180: (449,320) borders the
//     notch (unselected to its right) -> (22,0,0,255); (449,275) has more selection to its right -> unchanged; the notch
//     itself is outside the selection and unchanged.
//   - Whole canvas selected: the scratch is clear everywhere, so no shadow at all (unchanged); the dialog shows the
//     plugin's "Warning: Entire canvas selected." note.
//   - Inner Shadow (Object) is a separate action (innerShadowObjectEffect): on a transparent layer holding the red
//     square x 350..449 y 250..349, angle 0, the same left edge pixel is (22,0,0,255) (object pixels = alpha != 0).
const fs = require('node:fs');
const path = require('node:path');

module.exports = async ({page, app, shot, assert, log}) => {
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    assert(size.width === 800 && size.height === 600, 'blank document is 800x600 (the fixtures assume it)');

    // Draws red (255,0,0,alpha) over the whole layer, or only inside `only` = [x, y, w, h]; `hole` = a fully
    // transparent block [x, y, w, h].
    let drawFixture = (alpha, hole = null, only = null) => app(({alpha, hole, only}) => {
        let layer = window.app.getActiveDocumentWorkspace().getActiveLayer();
        let surface = layer.getSurface();
        let image = new ImageData(surface.getWidth(), surface.getHeight());
        let inside = (rect, x, y) => x >= rect[0] && x < rect[0] + rect[2] && y >= rect[1] && y < rect[1] + rect[3];
        for (let y = 0; y < image.height; ++y) {
            for (let x = 0; x < image.width; ++x) {
                if ((only === null || inside(only, x, y)) && !(hole !== null && inside(hole, x, y))) {
                    image.data.set([255, 0, 0, alpha], (y * image.width + x) * 4);
                }
            }
        }
        surface.context.putImageData(image, 0, 0);
        layer.invalidate();
        window.__orig = new Uint8ClampedArray(
            surface.context.getImageData(0, 0, image.width, image.height).data);
    }, {alpha, hole, only});
    let historyLength = () => app(() => window.app.getActiveDocumentWorkspace().getHistory().getUndoStack().length);
    let undo = () => app(() => window.app.getActiveDocumentWorkspace().getHistory().stepBackward());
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
            if (!inside && [0, 1, 2, 3].some(channel => data[offset + channel] !== window.__orig[offset + channel])) {
                bad += 1;
            }
        }
        return bad;
    }, shape);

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
    let openMenu = async (submenu, entryId) => {
        await click('[id="menu.effects"]');
        await page.waitForFunction(() => document.getElementById('menu.effects.flipHorizontalEffect') !== null,
            null, {timeout: 5000});
        let submenuId = await menuSubmenu(submenu);
        assert(submenuId !== null, 'the Effects menu has a ' + submenu + ' submenu');
        await click('[id="' + submenuId + '"]');
        await page.waitForFunction(id => document.getElementById(id) !== null, 'menu.effects.' + entryId,
            {timeout: 5000});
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
    let openDialog = async (submenu, entryId) => {
        await openMenu(submenu, entryId);
        await click('[id="menu.effects.' + entryId + '"]');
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
        await page.fill('.effect-config-content input[type=number] >> nth=0', String(cfg.angle));
        await page.fill('.effect-config-content input[type=number] >> nth=1', String(cfg.length));
        await page.fill('.effect-config-content input[type=number] >> nth=2', String(cfg.blur));
        await page.fill('.effect-config-content input[type=number] >> nth=3', String(cfg.strength));
        await page.fill('.effect-config-content input[type=color] >> nth=0', cfg.color);
        let checked = await page.evaluate(() => document.querySelector('.effect-config-content input[type=checkbox]').checked);
        if (checked !== cfg.keep) {
            await page.click('.effect-config-content input[type=checkbox] >> nth=0');
        }
        await page.waitForTimeout(400);
    };
    let base = {angle: 0, length: 10, blur: 0, strength: 1, color: '#000000', keep: true};
    let runEffect = async (cfg, name, shape) => {
        await setSelection(shape);
        await openDialog('Selection', 'innerShadowSelectionEffect');
        await configure(cfg);
        await shot('dialog-' + name);
        let added = await confirmDialog();
        assert(added === 1, name + ' adds exactly one history entry (got ' + added + ')');
        await shot(name);
    };
    let near = (actual, expected, tolerance) => expected.every((channel, index) => Math.abs(actual[index] - channel) <= tolerance);
    let measured = {};
    let rect = [[350, 250, 100, 100]];

    // 1. Menu: Effects > Selection > Inner Shadow with the prepared icon; neighbours stay; Object variant resolves.
    await drawFixture(255);
    await setSelection(null);
    await openMenu('Selection', 'innerShadowSelectionEffect');
    let entries = await app(async () => {
        let entry = document.getElementById('menu.effects.innerShadowSelectionEffect');
        let image = entry.querySelector('img.icon');
        for (let attempt = 0; attempt < 50 && !(image.complete && image.naturalWidth > 0); attempt++) {
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        let names = ['outlineSelectionEffect', 'blurSelectionEdgeEffect', 'featherSelectionEffect',
            'bevelSelectionEffect', 'flipHorizontalEffect'].map(id => {
            let element = document.getElementById('menu.effects.' + id);
            return element === null ? null : (element.querySelector('.text') || element).textContent.trim();
        });
        return {
            text: (entry.querySelector('.text') || entry).textContent.trim(),
            src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0, names
        };
    });
    await shot('menu-selection');
    log('selection menu ' + JSON.stringify(entries));
    assert(entries.text === 'Inner Shadow', 'the Selection entry is named Inner Shadow (' + entries.text + ')');
    assert(entries.src.endsWith('bb_inner_shadow_selection_effect.png') && entries.loaded,
        'the prepared icon loads (' + entries.src + ')');
    assert(entries.names.every(name => name !== null), 'the other Selection entries are still there (' + entries.names.join('|') + ')');
    await closeMenu();
    await openMenu('Object', 'innerShadowObjectEffect');
    let objectEntry = await app(() => {
        let entry = document.getElementById('menu.effects.innerShadowObjectEffect');
        return {text: (entry.querySelector('.text') || entry).textContent.trim(),
            src: entry.querySelector('img.icon').getAttribute('src')};
    });
    await shot('menu-object');
    assert(objectEntry.text === 'Inner Shadow' && objectEntry.src.endsWith('bb_inner_shadow_object_effect.png'),
        'Effects > Object > Inner Shadow still resolves with its own icon (' + JSON.stringify(objectEntry) + ')');
    await closeMenu();

    // 2. Whole canvas selected: the plugin's warning note; the live preview changes nothing.
    await setSelection(null);
    let whole = await openDialog('Selection', 'innerShadowSelectionEffect');
    await configure(base);
    log('whole-canvas notices ' + JSON.stringify(whole.notices));
    await shot('dialog-whole-canvas');
    assert(whole.notices.length === 1 && whole.notices[0].includes('Warning: Entire canvas selected.'),
        'the whole-canvas warning is shown (' + JSON.stringify(whole.notices) + ')');
    let wholePixel = await pixel(5, 300);
    assert(near(wholePixel, [255, 0, 0, 255], 0), 'whole canvas: no shadow at the canvas edge (' + wholePixel + ')');
    await cancelDialog();

    // 3. Dialog defaults and ranges (the plugin's property collection).
    await setSelection(rect);
    let state = await openDialog('Selection', 'innerShadowSelectionEffect');
    log('dialog ' + JSON.stringify(state));
    await shot('dialog-defaults');
    measured.dialog = state;
    assert(state.title === 'Inner Shadow', 'dialog title is Inner Shadow (' + state.title + ')');
    assert(state.numbers.length === 4, 'four number controls (' + JSON.stringify(state.numbers) + ')');
    let expectedNumbers = [['Light Angle', -45, '-180', '180'], ['Shadow Length', 10, '1', '100'],
        ['Blur Radius', 2, '0', '50'], ['Shadow Strength', 0.8, '0', '1']];
    expectedNumbers.forEach(([label, value, min, max], index) => {
        let control = state.numbers[index] || {};
        assert(control.label === label && Number(control.value) === value && control.min === min && control.max === max,
            label + ' is ' + min + '..' + max + ' = ' + value + ' (' + JSON.stringify(control) + ')');
    });
    assert(state.colors.length === 1 && state.colors[0].value === '#000000',
        'shadow color is black (' + JSON.stringify(state.colors) + ')');
    assert(state.checkboxes.length === 1 && state.checkboxes[0].text.includes('Keep original image')
        && state.checkboxes[0].checked === true, 'Keep original image is on (' + JSON.stringify(state.checkboxes) + ')');
    assert(state.selects === 0 && state.notices.length === 0, 'no other controls, and no note with a selection');

    // 4. Cancel after a live preview: the preview shows the shadow, Cancel restores pixels and adds no history.
    await configure(base);
    let previewPixel = await pixel(350, 300);
    assert(near(previewPixel, [22, 0, 0, 255], 2), 'the live preview already shows the shadow (' + previewPixel + ')');
    let before = await historyLength();
    await cancelDialog();
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    assert((await changedCount()) === 0, 'Cancel restores the original image');

    // 5. Angle 0: the shadow falls in from the left edge of the selection (profile, edges, outside, undo).
    await runEffect(base, 'angle-0', rect);
    let profile = {};
    for (let [name, x, y] of [['x350', 350, 300], ['x351', 351, 300], ['x359', 359, 300], ['x360', 360, 300],
        ['deep', 400, 300], ['right', 449, 300], ['outsideLeft', 348, 300]]) {
        profile[name] = await pixel(x, y);
    }
    measured.angle0 = profile;
    log('angle 0 ' + JSON.stringify(profile) + ' outside differences ' + await outsideChanged(rect));
    assert(near(profile.x350, [22, 0, 0, 255], 2), 'angle 0: left edge (350,300) is (22,0,0,255): ' + profile.x350);
    assert(near(profile.x351, [43, 0, 0, 255], 2), 'angle 0: (351,300) is (43,0,0,255): ' + profile.x351);
    assert(near(profile.x359, [234, 0, 0, 255], 2), 'angle 0: (359,300) is (234,0,0,255): ' + profile.x359);
    assert(near(profile.x360, [255, 0, 0, 255], 0) && near(profile.deep, [255, 0, 0, 255], 0),
        'angle 0: the shadow ends at Shadow Length 10 (' + profile.x360 + ' / ' + profile.deep + ')');
    assert(near(profile.right, [255, 0, 0, 255], 0), 'angle 0: the right edge (449,300) has no shadow: ' + profile.right);
    assert(near(profile.outsideLeft, [255, 0, 0, 255], 0), 'pixels just outside the selection are unchanged');
    assert((await outsideChanged(rect)) === 0, 'every pixel outside the selection equals the original');
    let runCount = await historyLength();
    await undo();
    assert((await historyLength()) === runCount - 1 && (await changedCount()) === 0, 'one undo removes the whole effect');

    // 6. Angle 180 and 90: the offset direction follows the Light Angle.
    await runEffect({...base, angle: 180}, 'angle-180', rect);
    let a180 = {right: await pixel(449, 300), left: await pixel(350, 300)};
    await undo();
    await runEffect({...base, angle: 90}, 'angle-90', rect);
    let a90 = {bottom: await pixel(400, 349), top: await pixel(400, 250)};
    await undo();
    measured.angles = {a180, a90};
    log('angles ' + JSON.stringify(measured.angles));
    assert(near(a180.right, [22, 0, 0, 255], 2) && near(a180.left, [255, 0, 0, 255], 0),
        'angle 180: shadow on the right edge, none on the left (' + a180.right + ' / ' + a180.left + ')');
    assert(near(a90.bottom, [22, 0, 0, 255], 2) && near(a90.top, [255, 0, 0, 255], 0),
        'angle 90: shadow on the bottom edge, none on the top (' + a90.bottom + ' / ' + a90.top + ')');

    // 7. Default angle -45 and Strength 0.8: the shadow falls in from the top and left edges.
    await runEffect({...base, angle: -45, strength: 0.8}, 'angle-45', rect);
    let diagonal = {top: await pixel(400, 250), left: await pixel(350, 300), bottom: await pixel(400, 349),
        right: await pixel(449, 300)};
    await undo();
    measured.diagonal = diagonal;
    log('angle -45 ' + JSON.stringify(diagonal));
    assert(near(diagonal.top, [72, 0, 0, 255], 3), 'angle -45: top edge (400,250) is (72,0,0,255): ' + diagonal.top);
    assert(near(diagonal.left, [72, 0, 0, 255], 3), 'angle -45: left edge (350,300) is (72,0,0,255): ' + diagonal.left);
    assert(near(diagonal.bottom, [255, 0, 0, 255], 0) && near(diagonal.right, [255, 0, 0, 255], 0),
        'angle -45: bottom and right edges have no shadow (' + diagonal.bottom + ' / ' + diagonal.right + ')');

    // 8. Changing the selection changes the shadow (a different rectangle shadows its own edge, the old one is untouched).
    let moved = [[100, 100, 100, 100]];
    await runEffect(base, 'moved-selection', moved);
    let movedPixels = {newEdge: await pixel(100, 150), oldEdge: await pixel(350, 300)};
    measured.movedSelection = movedPixels;
    log('moved selection ' + JSON.stringify(movedPixels) + ' outside differences ' + await outsideChanged(moved));
    assert(near(movedPixels.newEdge, [22, 0, 0, 255], 2), 'new selection edge (100,150) is shadowed: ' + movedPixels.newEdge);
    assert(near(movedPixels.oldEdge, [255, 0, 0, 255], 0), 'the old selection position (350,300) is untouched');
    assert((await outsideChanged(moved)) === 0, 'nothing outside the new selection changes');
    await undo();

    // 9. Nonrectangular boundary: an L shape, angle 180; the notch is outside the selection.
    let lShape = [[350, 250, 100, 100], [450, 250, 100, 50]];
    await runEffect({...base, angle: 180}, 'l-shape', lShape);
    let ell = {beside: await pixel(449, 320), joined: await pixel(449, 275), notch: await pixel(480, 325),
        farEdge: await pixel(549, 275)};
    measured.lShape = ell;
    log('L shape ' + JSON.stringify(ell) + ' outside differences ' + await outsideChanged(lShape));
    assert(near(ell.beside, [22, 0, 0, 255], 2), 'L shape: the edge beside the notch (449,320) is shadowed: ' + ell.beside);
    assert(near(ell.joined, [255, 0, 0, 255], 0), 'L shape: (449,275) with selection to its right is unchanged: ' + ell.joined);
    assert(near(ell.farEdge, [22, 0, 0, 255], 2), 'L shape: the far right edge (549,275) is shadowed: ' + ell.farEdge);
    assert(near(ell.notch, [255, 0, 0, 255], 0), 'the notch (480,325) is outside the selection and unchanged');
    assert((await outsideChanged(lShape)) === 0, 'L shape: every pixel outside the selection equals the original');
    await undo();
    assert((await changedCount()) === 0, 'undo restores the original after the L run');

    // 10. Strength 0.5 and a custom color; Blur Radius is used (a large blur spreads the shadow past Shadow Length).
    await runEffect({...base, strength: 0.5, color: '#ff8000'}, 'color-strength', rect);
    let tinted = await pixel(350, 300);
    await undo();
    measured.colorStrength = tinted;
    assert(near(tinted, [255, 58, 0, 255], 3), 'color #ff8000 at strength 0.5: (255,58,0,255): ' + tinted);
    await runEffect({...base, blur: 20}, 'blur-20', rect);
    let blurred = {edge: await pixel(350, 300), past: await pixel(365, 300)};
    await undo();
    measured.blur20 = blurred;
    log('blur 20 ' + JSON.stringify(blurred));
    assert(blurred.past[0] < 250 && blurred.edge[0] > 22 && blurred.edge[0] < 200,
        'Blur Radius 20 spreads the shadow beyond the unblurred 10 pixels and softens the edge (' + JSON.stringify(blurred) + ')');
    assert((await changedCount()) === 0, 'undo restores the original after the blur run');

    // 11. Source alpha 128: the blended alpha is kept (not limited to the source); Keep original image off.
    await drawFixture(128);
    await runEffect(base, 'alpha-keep', rect);
    let keepPixel = await pixel(350, 300);
    await undo();
    await runEffect({...base, keep: false, color: '#ff8000'}, 'alpha-nokeep', rect);
    let noKeep = {edge: await pixel(350, 300), interior: await pixel(400, 300)};
    await undo();
    measured.alpha128 = {keepPixel, noKeep};
    log('alpha 128 ' + JSON.stringify(measured.alpha128));
    assert(near(keepPixel, [11, 0, 0, 244], 3), 'Keep original image: (11,0,0,244), alpha above the source 128: ' + keepPixel);
    assert(near(noKeep.edge, [255, 128, 0, 233], 3), 'Keep original image off: shadow only (255,128,0,233): ' + noKeep.edge);
    assert(noKeep.interior.every(channel => channel === 0), 'Keep original image off makes the shadowless interior transparent: ' + noKeep.interior);
    assert((await changedCount()) === 0, 'undo restores the original after the alpha runs');

    // 12. Layer alpha does not drive the geometry: a transparent block inside the selection casts no shadow.
    await drawFixture(255, [380, 280, 20, 20]);
    await runEffect(base, 'hole', rect);
    let hole = {rightOfHole: await pixel(400, 290), inside: await pixel(390, 290), edge: await pixel(350, 300)};
    measured.hole = hole;
    log('hole ' + JSON.stringify(hole));
    assert(near(hole.rightOfHole, [255, 0, 0, 255], 0), 'no shadow beside the transparent block: ' + hole.rightOfHole);
    assert(hole.inside.every(channel => channel === 0), 'the transparent block stays transparent: ' + hole.inside);
    assert(near(hole.edge, [22, 0, 0, 255], 2), 'the selection edge is still shadowed: ' + hole.edge);
    await undo();
    assert((await changedCount()) === 0, 'undo restores the original after the hole run');
    await setSelection(null);

    // 13. Object variant still resolves and works on its own: a red square on a transparent layer.
    await drawFixture(255, null, [350, 250, 100, 100]);
    let objectState = await openDialog('Object', 'innerShadowObjectEffect');
    measured.objectDialog = objectState;
    assert(objectState.title === 'Inner Shadow' && objectState.numbers.length === 4 && objectState.notices.length === 0,
        'Object Inner Shadow dialog opens with its four numbers (' + JSON.stringify(objectState) + ')');
    await configure(base);
    await shot('dialog-object');
    let objectAdded = await confirmDialog();
    let objectPixels = {edge: await pixel(350, 300), outside: await pixel(348, 300)};
    await undo();
    measured.objectResult = objectPixels;
    log('object variant ' + JSON.stringify(objectPixels));
    assert(objectAdded === 1, 'Object Inner Shadow adds exactly one history entry');
    assert(near(objectPixels.edge, [22, 0, 0, 255], 2) && objectPixels.outside.every(channel => channel === 0),
        'Object Inner Shadow still shades the object edge and leaves the transparent area (' + JSON.stringify(objectPixels) + ')');
    assert((await changedCount()) === 0, 'undo restores the original after the Object run');

    log('measured ' + JSON.stringify(measured));
    let outDirectory = path.resolve(__dirname, '../../build/bb-inner-shadow-selection-001');
    fs.mkdirSync(outDirectory, {recursive: true});
    fs.writeFileSync(path.join(outDirectory, 'measured.json'), JSON.stringify(measured, null, 2) + '\n');
};
