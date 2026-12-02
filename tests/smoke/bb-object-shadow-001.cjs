// bb-object-shadow-001: Effects > Object > Object Shadow Pro (after BoltBait's Object Shadow Pro plugin v1.0,
// ObjectShadowEffectPlugin.cs).
// Level: real mouse clicks on Effects, the Object submenu, the entry, the checkboxes and OK / Cancel; number controls are
// driven with page.fill (real input events). Pixels, history, selections and the palette are read or set through the app
// API. Expected values are derived here by hand from the plugin source (not from production code).
//
// Fixture: transparent 800x600 layer, opaque red (255,0,0,255) rectangle x 300..399, y 200..279.
//
// 2D classic mode (3D off, Modern off), plugin PreRender: wrk = Rotate/Zoom of the layer with angles (0,0,0), pan
//   (Offset * cos(-angle) / 100, Offset * sin(-angle) / 100) and zoom 1 / Background Distance, alpha kept and color
//   black; then Gaussian Blur (Focus); Render: shadow = color with alpha trunc(blurred alpha * Intensity); Keep shadow
//   only: the shadow pixel; otherwise the source pixel is blended over it.
//   Pan units are half the layer size (inferred: Paint.NET's Rotate/Zoom is not in reference/), so on 800x600:
//     angle 0, offset 5   : pan (0.05, 0) -> dx = 0.05 * 400 = +20, dy = 0       -> shadow rectangle x 320..419, y 200..279
//     angle 90, offset 4  : pan (0, -0.04) -> dx = 0, dy = -0.04 * 300 = -12     -> x 300..399, y 188..267
//     angle 180, offset 5 : pan (-0.05, 0) -> dx = -20, dy = 0                   -> x 280..379, y 200..279
//   Focus 1 and probe points at least 4 pixels from every shadow edge keep the Gaussian kernel out of the arithmetic:
//   interior alpha = trunc(255 * Intensity) (255 at Intensity 1, 127 at 0.5), 4 or more pixels outside = 0.
// 3D mode (default surface angle 0, direction -90, amount 65, zoom 1): the layer is squeezed by cos(65 deg) = 0.42262
//   along the roll direction (vertical here) about the layer center (400,300): rows 200..279 map to
//   300 + 0.42262 * (y - 300) = 257.74 .. 291.12, columns unchanged (300..399). Pan (-0.1, 0.2) adds
//   dx = -0.1 * 400 = -40, dy = 0.2 * 300 = +60 -> columns 260..359, rows 317.74 .. 351.12.
// Modern mode (3D off): Motion Blur on the alpha (angle, distance trunc(Offset * 10)); every nonzero alpha becomes
//   opaque. Angle 0, Offset 2 -> distance 20: the swept shape is x 300..419, y 200..279. Render's anti-aliasing of
//   staircase edges, by hand for the right edge column x = 419 (side = -1, edge scan l = 280, n8 = 199, mid = 239):
//   i = 240 > mid: ramp terms first = 240.5 / -80 + 0.5 * 479 / 80 = -0.0125, second = 239.5 / -80 + 2.99375 = 0,
//   byte(-1.5875) keeps the low 8 bits of -1 = 255, alpha = (255 + 255) & 255 = 254; shadow alpha trunc(254 * 1/3) = 84.
//   i = 241: first = -0.025, second = -0.0125, byte(-4.76) = 252, alpha 251, shadow alpha trunc(251 / 3) = 83.
//   Interior (410,240): alpha 255, shadow alpha trunc(255 / 3) = 85 at Intensity 1. Pixels past the shape: 0.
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
        await page.waitForFunction(() => document.getElementById('menu.effects.objectShadowEffect') !== null,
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
                value: input.value, min: input.min, max: input.max, label: rowLabel(input), disabled: input.disabled
            })),
            colors: content.querySelectorAll('input[type=color]').length,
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
        await click('[id="menu.effects.objectShadowEffect"]');
        await page.waitForSelector('.effect-config-dialog', {timeout: 5000});
        await page.waitForTimeout(80);
        return readDialog();
    };
    let confirmDialog = async () => {
        let before = await historyLength();
        await click('.effect-config-dialog button[type=submit]');
        await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
        await page.waitForFunction(count => window.app.getActiveDocumentWorkspace().getHistory()
            .getUndoStack().length > count, before, {timeout: 30000});
        return (await historyLength()) - before;
    };
    let cancelDialog = async () => {
        await click('.effect-config-footer button[type=button]');
        await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    };
    // Control indexes: number inputs angle 0, offset 1, surface angle 2, roll direction 3, roll amount 4, pan X 5,
    // pan Y 6, zoom 7, focus 8, intensity 9; checkboxes modern 0, 3D 1, primary color 2, shadow only 3.
    let setNumber = async (index, value) => {
        await page.fill('.effect-config-content input[type=number] >> nth=' + index, String(value));
    };
    let setCheckbox = async (index, wanted) => {
        let checked = await page.evaluate(index => document.querySelectorAll(
            '.effect-config-content input[type=checkbox]')[index].checked, index);
        if (checked !== wanted) {
            await page.click('.effect-config-content input[type=checkbox] >> nth=' + index);
            await page.waitForTimeout(60);
        }
    };
    // The dialog remembers the last used values, so every run sets every control that is enabled in its mode.
    let configure = async cfg => {
        // 3D first: Modern is read-only while 3D is on (and not used then).
        await setCheckbox(1, cfg.make3D === true);
        if (cfg.make3D !== true) {
            await setCheckbox(0, cfg.modern === true);
        }
        await setCheckbox(2, cfg.primary === true);
        await setCheckbox(3, cfg.shadowOnly === true);
        if (cfg.make3D === true) {
            for (let [index, key] of [[2, 'rollAngle'], [3, 'rollDirection'], [4, 'rollAmount'], [5, 'panX'], [6, 'panY']]) {
                await setNumber(index, cfg[key]);
            }
        } else {
            await setNumber(0, cfg.angle);
            await setNumber(1, cfg.offset);
        }
        if (cfg.modern !== true || cfg.make3D === true) {
            await setNumber(7, 1);
            await setNumber(8, cfg.focus);
        }
        await setNumber(9, cfg.intensity);
        await page.waitForTimeout(500);
    };
    let classic = {angle: 0, offset: 5, focus: 1, intensity: 1};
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

    // 2. Menu: Effects > Object > Object Shadow Pro with the prepared icon; Drop Shadow and the neighbours stay.
    await drawFixture();
    await setSelection(null);
    await openMenu();
    let entries = await app(async () => {
        let entry = document.getElementById('menu.effects.objectShadowEffect');
        let image = entry.querySelector('img.icon');
        for (let attempt = 0; attempt < 50 && !(image.complete && image.naturalWidth > 0); attempt++) {
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        let names = ['alphaToGrayEffect', 'bevelObjectEffect', 'dropShadowEffect', 'featherObjectEffect',
            'grayToAlphaEffect', 'innerShadowObjectEffect', 'morphologyEffect', 'outlineEffect',
            'outlineObjectEffect'].map(id => {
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
    assert(entries.text === 'Object Shadow Pro', 'the entry is named Object Shadow Pro (' + entries.text + ')');
    assert(entries.src.endsWith('bb_object_shadow_effect.png') && entries.loaded, 'the prepared icon loads (' + entries.src + ')');
    assert(entries.names.every(name => name !== null), 'Drop Shadow and the other Object entries are still there (' + entries.names.join('|') + ')');
    await page.keyboard.press('Escape');
    await page.mouse.click(5, 400);
    await page.waitForTimeout(30);

    // 3. Dialog defaults, ranges and enabled state (the plugin's property collection and rules).
    await setSelection(null);
    let state = await openDialog();
    log('dialog ' + JSON.stringify(state));
    await shot('dialog-defaults');
    measured.dialog = state;
    assert(state.title === 'Object Shadow Pro', 'dialog title is Object Shadow Pro (' + state.title + ')');
    assert(state.numbers.length === 10, 'ten number controls (' + state.numbers.length + ')');
    let expectedNumbers = [
        ['2D Shadow - Light Direction / Offset', '-45', '-180', '180'], ['Offset', '2', '0.1', '20'],
        ['Surface angle', '0', '-180', '180'], ['Roll direction', '-90', '-180', '180'], ['Roll amount', '65', '0', '90'],
        ['Pan X', '0', '-1', '1'], ['Pan Y', '0', '-1', '1'], ['Background Distance / Light Focus', '1', '0.6', '16'],
        ['Focus', '4', '1', '100'], ['Shadow Intensity', '0.5', '0', '1']];
    expectedNumbers.forEach(([label, value, min, max], index) => {
        let number = state.numbers[index];
        assert(number.label === label && Number(number.value) === Number(value) && number.min === min && number.max === max,
            label + ' is ' + min + '..' + max + ' = ' + value + ' (' + JSON.stringify(number) + ')');
    });
    let expectedChecks = [['Modern', false], ['3D Shadow - Surface Angle / Offset', false],
        ['Use primary color instead of black', false], ['Keep shadow only', false]];
    assert(state.checkboxes.length === 4 && expectedChecks.every(([text, checked], index) =>
        state.checkboxes[index].text.includes(text) && state.checkboxes[index].checked === checked),
    'checkboxes Modern, 3D Shadow, Use primary color, Keep shadow only, all off (' + JSON.stringify(state.checkboxes) + ')');
    assert(state.colors === 0 && state.selects === 0 && state.notices.length === 0,
        'no other controls and no note on a layer that has objects');
    let disabledOf = s => s.numbers.map(number => number.disabled);
    // 2D, Modern off: the surface angle and pan are read-only; Light Direction, Offset, Zoom and Focus are editable.
    assert(JSON.stringify(disabledOf(state)) === JSON.stringify([false, false, true, true, true, true, true, false, false, false]),
        '2D defaults: surface angle and pan disabled (' + disabledOf(state) + ')');
    await page.click('.effect-config-content input[type=checkbox] >> nth=0');
    await page.waitForTimeout(150);
    let modernState = await readDialog();
    assert(JSON.stringify(disabledOf(modernState)) === JSON.stringify([false, false, true, true, true, true, true, true, true, false]),
        'Modern on (3D off): Background Distance and Focus disabled (' + disabledOf(modernState) + ')');
    await page.click('.effect-config-content input[type=checkbox] >> nth=1');
    await page.waitForTimeout(150);
    let threeDState = await readDialog();
    await shot('dialog-3d');
    assert(JSON.stringify(disabledOf(threeDState)) === JSON.stringify([true, true, false, false, false, false, false, false, false, false])
        && threeDState.checkboxes[0].checked, '3D on: Light Direction and Offset disabled, the rest editable (' + disabledOf(threeDState) + ')');
    measured.enabledStates = {defaults: disabledOf(state), modern: disabledOf(modernState), threeD: disabledOf(threeDState)};

    // 4. Cancel after changing values: the preview shows the shadow, Cancel restores pixels and adds no history.
    await configure(classic);
    let previewPixel = await pixel(410, 240);
    assert(near(previewPixel, [0, 0, 0, 255], 2), 'the live preview already shows the shadow (' + previewPixel + ')');
    let before = await historyLength();
    await cancelDialog();
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    assert((await changedCount()) === 0, 'Cancel restores the original image');

    // 5. 2D: angle 0, offset 5 -> shadow moves right by 20 (x 320..419); the object stays on top.
    await runEffect(classic, 'right-20');
    let right = {shadow: await pixel(410, 240), object: await pixel(350, 240), beyond: await pixel(428, 240),
        left: await pixel(298, 240), above: await pixel(410, 190), below: await pixel(410, 290)};
    measured.right20 = right;
    log('angle 0 offset 5 ' + JSON.stringify(right));
    assert(near(right.shadow, [0, 0, 0, 255], 2), 'shadow right of the object (410,240): ' + right.shadow);
    assert(near(right.object, [255, 0, 0, 255], 0), 'the object stays on top of its shadow (350,240): ' + right.object);
    assert(right.beyond[3] === 0 && right.left[3] === 0 && right.above[3] === 0 && right.below[3] === 0,
        'no shadow beyond x 419, left of the object, above or below: ' + JSON.stringify([right.beyond, right.left, right.above, right.below]));
    let undoLength = await historyLength();
    await undo();
    assert((await historyLength()) === undoLength - 1 && (await changedCount()) === 0, 'one undo removes the whole effect');

    // 6. 2D: angle 90, offset 4 (up 12), intensity 0.5 -> alpha 127.
    await runEffect({angle: 90, offset: 4, focus: 1, intensity: 0.5}, 'up-12');
    let up = {shadow: await pixel(350, 194), above: await pixel(350, 180), side: await pixel(290, 194), object: await pixel(350, 240)};
    measured.up12 = up;
    log('angle 90 offset 4 intensity 0.5 ' + JSON.stringify(up));
    assert(near(up.shadow, [0, 0, 0, 127], 2), 'shadow above the object (350,194), alpha 127: ' + up.shadow);
    assert(up.above[3] === 0 && up.side[3] === 0, 'no shadow more than 4 px past its edge (350,180) / (290,194)');
    assert(near(up.object, [255, 0, 0, 255], 0), 'the object is unchanged: ' + up.object);
    await undo();

    // 7. 2D: angle 180, offset 5 (left 20), Keep shadow only: the object is removed.
    await runEffect({...classic, angle: 180, shadowOnly: true}, 'left-20-only');
    let only = {shadow: await pixel(290, 240), covered: await pixel(350, 240), exposed: await pixel(385, 240),
        far: await pixel(410, 240), outside: await pixel(270, 240)};
    measured.left20Only = only;
    log('angle 180 shadow only ' + JSON.stringify(only));
    assert(near(only.shadow, [0, 0, 0, 255], 2), 'shadow left of the object (290,240): ' + only.shadow);
    assert(near(only.covered, [0, 0, 0, 255], 2), 'shadow only: the object pixel (350,240) shows the shadow, not red: ' + only.covered);
    assert(only.exposed[3] === 0 && only.far[3] === 0 && only.outside[3] === 0,
        'shadow only: the part of the object past the shadow is gone and nothing else appears');
    await undo();

    // 8. Primary color instead of black.
    await app(() => {
        let colors = FormRegistry.get('colorsForm');
        window.__oldPrimary = colors.mainColor.copy();
        colors.setMainColor(new Color(48, 112, 192, 255), 'probe');
    });
    await runEffect({...classic, primary: true, shadowOnly: true}, 'primary');
    let colored = await pixel(410, 240);
    measured.primary = colored;
    log('primary color ' + colored);
    assert(near(colored, [48, 112, 192, 255], 2), 'shadow uses the primary color (48,112,192): ' + colored);
    await undo();
    await app(() => {
        FormRegistry.get('colorsForm').setMainColor(window.__oldPrimary, 'probe');
    });
    assert((await changedCount()) === 0, 'undo restores the original after the color run');

    // 9. 3D: default surface angle (0, -90, 65), zoom 1, pan (-0.1, 0.2); shadow only.
    await runEffect({make3D: true, rollAngle: 0, rollDirection: -90, rollAmount: 65, panX: -0.1, panY: 0.2,
        focus: 1, intensity: 1, shadowOnly: true}, '3d-pan');
    let flat = {inside: await pixel(270, 340), insideRight: await pixel(350, 340), pastRight: await pixel(380, 340),
        oldPlace: await pixel(350, 275), above: await pixel(350, 300), below: await pixel(350, 365)};
    measured.threeD = flat;
    log('3D pan (-0.1, 0.2) ' + JSON.stringify(flat));
    assert(near(flat.inside, [0, 0, 0, 255], 2) && near(flat.insideRight, [0, 0, 0, 255], 2),
        '3D shadow covers x 260..359, rows ~318..351: ' + flat.inside + ' / ' + flat.insideRight);
    assert(flat.pastRight[3] === 0 && flat.oldPlace[3] === 0 && flat.above[3] === 0 && flat.below[3] === 0,
        '3D: no shadow past x 359, at the unmoved object, or beyond the squeezed rows: '
        + JSON.stringify([flat.pastRight, flat.oldPlace, flat.above, flat.below]));
    await undo();
    // 3D without pan: the squeeze alone (rows 258..291) and the object kept on top.
    await runEffect({make3D: true, rollAngle: 0, rollDirection: -90, rollAmount: 65, panX: 0, panY: 0,
        focus: 1, intensity: 1}, '3d-squeeze');
    let squeezed = {shadow: await pixel(350, 285), object: await pixel(350, 270), below: await pixel(350, 300),
        side: await pixel(296, 275)};
    measured.threeDSqueeze = squeezed;
    log('3D squeeze ' + JSON.stringify(squeezed));
    assert(near(squeezed.object, [255, 0, 0, 255], 0), '3D keeps the object on top of its shadow (350,270): ' + squeezed.object);
    assert(near(squeezed.shadow, [0, 0, 0, 255], 2), 'the squeezed shadow shows below the object (350,285): ' + squeezed.shadow);
    assert(squeezed.below[3] === 0 && squeezed.side[3] === 0, '3D squeeze: nothing below row 291 (350,300) or left of x 300 (296,275)');
    await undo();

    // 10. Modern: angle 0, offset 2 -> sweep x 300..419; the anti-aliased right edge column.
    await runEffect({modern: true, angle: 0, offset: 2, intensity: 1}, 'modern');
    let modern = {interior: await pixel(410, 240), edge240: await pixel(419, 240), edge241: await pixel(419, 241),
        past: await pixel(425, 240), above: await pixel(410, 190), object: await pixel(350, 240)};
    measured.modern = modern;
    log('modern ' + JSON.stringify(modern));
    assert(near(modern.interior, [0, 0, 0, 85], 1), 'modern interior (410,240), alpha 85: ' + modern.interior);
    assert(near(modern.edge240, [0, 0, 0, 84], 1), 'modern edge (419,240), alpha 84: ' + modern.edge240);
    assert(near(modern.edge241, [0, 0, 0, 83], 1), 'modern edge (419,241), alpha 83: ' + modern.edge241);
    assert(modern.past[3] === 0 && modern.above[3] === 0, 'modern: no shadow past the sweep (425,240) or above (410,190)');
    assert(near(modern.object, [255, 0, 0, 255], 0), 'modern keeps the object: ' + modern.object);
    await undo();

    // 11. Selection boundary: the shadow is made from the whole layer (the object is outside the selection) and only
    //     selected pixels change.
    let selected = {x: 405, y: 230, width: 36, height: 20};
    await runEffect(classic, 'selected', selected);
    let sel = {inside: await pixel(410, 240), edgeLeft: await pixel(404, 240), edgeAbove: await pixel(410, 229),
        outsideShadow: await pixel(415, 255)};
    measured.selection = sel;
    log('selection ' + JSON.stringify(sel) + ' outside differences ' + await outsideChanged(selected));
    assert(near(sel.inside, [0, 0, 0, 255], 2), 'the shadow of the object outside the selection reaches inside it (410,240): ' + sel.inside);
    assert(sel.edgeLeft[3] === 0 && sel.edgeAbove[3] === 0 && sel.outsideShadow[3] === 0,
        'shadowed pixels just outside the selection stay unchanged');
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
