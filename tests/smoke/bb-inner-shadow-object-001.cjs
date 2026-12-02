// bb-inner-shadow-object-001: Effects > Object > Inner Shadow (after BoltBait's Inner Shadow plugin v5.0,
// InnerShadowEffectPlugin.cs).
// Level: real mouse clicks on Effects, the Object submenu, the entry, the checkbox and OK / Cancel; number and color
// controls are driven with page.fill (real input events). Pixels, history and selections are read or set through the
// app API. Expected values are derived here by hand from the plugin source, not from production code.
//
// Plugin render path: scratch = opaque black where the source alpha is 0, transparent on object pixels; Motion Blur
// (angle, distance, not centered), then Gaussian Blur (Blur Radius); shadow alpha = trunc(blurred alpha * strength);
// Keep original: normal blend of the shadow over the source, alpha = source alpha; otherwise the shadow color with
// alpha min(source alpha, shadow alpha).
// Paint.NET's Motion Blur (from memory, not in reference/): end = distance * (cos(angle + 180), -sin(angle + 180)),
// trunc((1 + distance) * 3 / 2) sample points from the pixel to the end, bilinear samples, mean. Angle -45, distance 10:
// end = (-7.0711, -7.0711), 16 points, step t = 0.471405 per point (up and to the left of the pixel).
//
// Fixture A: transparent 800x600 layer, opaque red (255,0,0,255) rectangle x 300..399, y 200..279.
// With Blur Radius 0 the shadow alpha is the motion blurred alpha itself:
//   (350,200), top edge: sample i is at y = 200 - 0.471405 i; between rows 199 (alpha 255) and 200 (alpha 0) the
//   bilinear value is 255 * t for t <= 1, and 255 for t > 1 (x stays inside the object columns). i = 0 -> 0,
//   i = 1 -> 120.21, i = 2 -> 240.42, i = 3..15 -> 255 (13 samples). Sum 3675.63 / 16 = 229.7 -> 229.
//   (300,240), left edge: the same by symmetry -> 229.
//   Strength 1, black, Keep: lowerOnly = 255 * 26 + 128 -> 26, alpha 255, red = 255 * 26 / 255 = 26 -> (26,0,0,255).
//   Strength 0.8: alpha trunc(229 * 0.8) = 183, lowerOnly 72 -> (72,0,0,255).
//   (350,202): t between 2 and 3 gives 255 * (t - 2): i = 5 (2.357) -> 91.04, i = 6 (2.828) -> 211.25, i = 0..4 -> 0,
//   i = 7..15 -> 255 (9 samples). Sum 2597.29 / 16 = 162.3 -> 162; lowerOnly 93 -> (93,0,0,255).
//   (300,200), corner: object weight in x and in y is 1 - t for t <= 1: i = 1 -> 255 * (1 - 0.5286^2) = 183.75,
//   i = 2 -> 254.17, i = 3..15 -> 255. Sum 3752.92 / 16 = 234.6 -> 234; lowerOnly 21 -> (21,0,0,255).
//   Bottom edge (350,279), right edge (399,240), interior (350,240): every sample lies on object pixels -> shadow 0 ->
//   source unchanged (255,0,0,255). Transparent pixels (outside) never change.
//   Not keeping, strength 1, black: (350,200) = (0,0,0,229); strength 0.5: alpha trunc(229 * 0.5) = 114; interior
//   (350,240) alpha min(255, 0) = 0; color #ff8000 -> (255,128,0,229).
// Fixture B: fixture A with a transparent hole x 340..359, y 230..249. The hole lies up-left of the object pixels
//   below and to the right of it, so the shadow appears on its bottom and right sides:
//   (350,250) just below the hole and (360,240) just right of it: the same profile as the top edge -> (26,0,0,255).
//   (350,229) above and (339,240) left of the hole: samples are all object pixels -> unchanged. The hole stays empty.
// Selection x 320..379, y 190..229: the scratch is built from the whole layer, the plugin renders only the selected
//   rows, so (350,200) is shadowed (26,0,0,255), (320,210) (selection left column, object pixels to its left) is
//   unchanged, (319,200) (just outside the selection, would be shadowed) is unchanged, and no pixel outside the
//   selection differs from the original.
// Angle 135 (samples down and to the right): by the mirror of the top / left case, (350,279) and (399,240) get 229 ->
//   (26,0,0,255) and the top / left edges are unchanged.
// Blur Radius 50 is only checked qualitatively (the kernel is not derived by hand): the Gaussian mixes the exterior
//   rows (motion blurred alpha 255) with the small values inside, so the red channel at (350,200) must move away
//   from the blur 0 value of 26 by more than 20.
module.exports = async ({page, app, shot, assert, log}) => {
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    assert(size.width === 800 && size.height === 600, 'blank document is 800x600 (the fixtures assume it)');

    let drawFixture = hole => app(hole => {
        let layer = window.app.getActiveDocumentWorkspace().getActiveLayer();
        let surface = layer.getSurface();
        let image = new ImageData(surface.getWidth(), surface.getHeight());
        for (let y = 200; y < 280; ++y) {
            for (let x = 300; x < 400; ++x) {
                let inHole = hole && x >= 340 && x < 360 && y >= 230 && y < 250;
                if (!inHole) {
                    image.data.set([255, 0, 0, 255], (y * image.width + x) * 4);
                }
            }
        }
        surface.context.putImageData(image, 0, 0);
        layer.invalidate();
        window.__orig = new Uint8ClampedArray(
            surface.context.getImageData(0, 0, image.width, image.height).data);
    }, hole);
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
    // Pixels that were fully transparent in the original and are not any more.
    let exteriorChanged = () => app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(0, 0, surface.getWidth(), surface.getHeight()).data;
        let count = 0;
        for (let offset = 0; offset < data.length; offset += 4) {
            if (window.__orig[offset + 3] === 0 && (data[offset] | data[offset + 1] | data[offset + 2] | data[offset + 3]) !== 0) {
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
        await page.waitForFunction(() => document.getElementById('menu.effects.innerShadowObjectEffect') !== null,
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
        await click('[id="menu.effects.innerShadowObjectEffect"]');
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
        await page.fill('.effect-config-content input[type=number] >> nth=0', String(cfg.angle));
        await page.fill('.effect-config-content input[type=number] >> nth=1', String(cfg.length));
        await page.fill('.effect-config-content input[type=number] >> nth=2', String(cfg.blur));
        await page.fill('.effect-config-content input[type=number] >> nth=3', String(cfg.strength));
        await page.fill('.effect-config-content input[type=color] >> nth=0', cfg.color);
        let checked = await page.evaluate(() => document.querySelectorAll(
            '.effect-config-content input[type=checkbox]')[0].checked);
        if (checked !== cfg.keep) {
            await page.click('.effect-config-content input[type=checkbox] >> nth=0');
        }
        await page.waitForTimeout(500);
        let now = await readDialog();
        assert(now.checkboxes[0].checked === cfg.keep, 'checkbox Keep original image is ' + cfg.keep);
    };
    let base = {angle: -45, length: 10, blur: 0, strength: 1, color: '#000000', keep: true};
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

    // 2. Menu: Effects > Object > Inner Shadow with the prepared icon; neighbours stay.
    await drawFixture(false);
    await setSelection(null);
    await openMenu();
    let entries = await app(async () => {
        let entry = document.getElementById('menu.effects.innerShadowObjectEffect');
        let image = entry.querySelector('img.icon');
        // The icon may still be loading right after the menu opens; wait for it (bounded).
        for (let attempt = 0; attempt < 50 && !(image.complete && image.naturalWidth > 0); attempt++) {
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        let names = ['alphaToGrayEffect', 'bevelObjectEffect', 'dropShadowEffect', 'featherObjectEffect',
            'grayToAlphaEffect', 'morphologyEffect', 'outlineEffect', 'outlineObjectEffect'].map(id => {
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
    assert(entries.text === 'Inner Shadow', 'the entry is named Inner Shadow (' + entries.text + ')');
    assert(entries.src.endsWith('bb_inner_shadow_object_effect.png') && entries.loaded,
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
    assert(state.title === 'Inner Shadow', 'dialog title is Inner Shadow (' + state.title + ')');
    assert(state.numbers.length === 4, 'four number controls (' + JSON.stringify(state.numbers) + ')');
    assert(state.numbers[0].label === 'Light Angle' && state.numbers[0].value === '-45' && state.numbers[0].min === '-180'
        && state.numbers[0].max === '180', 'Light Angle is -180..180 = -45 (' + JSON.stringify(state.numbers[0]) + ')');
    assert(state.numbers[1].label === 'Shadow Length' && state.numbers[1].value === '10' && state.numbers[1].min === '1'
        && state.numbers[1].max === '100', 'Shadow Length is 1..100 = 10 (' + JSON.stringify(state.numbers[1]) + ')');
    assert(state.numbers[2].label === 'Blur Radius' && state.numbers[2].value === '2' && state.numbers[2].min === '0'
        && state.numbers[2].max === '50', 'Blur Radius is 0..50 = 2 (' + JSON.stringify(state.numbers[2]) + ')');
    assert(state.numbers[3].label === 'Shadow Strength' && Number(state.numbers[3].value) === 0.8 && state.numbers[3].min === '0'
        && state.numbers[3].max === '1', 'Shadow Strength is 0..1 = 0.8 (' + JSON.stringify(state.numbers[3]) + ')');
    assert(state.colors.length === 1 && state.colors[0].value === '#000000', 'one shadow color, black (' + JSON.stringify(state.colors) + ')');
    assert(state.checkboxes.length === 1 && state.checkboxes[0].text.includes('Keep original image')
        && state.checkboxes[0].checked === true, 'checkbox "Keep original image" on (' + JSON.stringify(state.checkboxes) + ')');
    assert(state.selects === 0 && state.notices.length === 0, 'no other controls, and no note on a layer that has objects');

    // 4. Cancel after changing values: the preview shows the shadow, Cancel restores pixels and adds no history.
    await configure(base);
    let previewPixel = await pixel(350, 200);
    assert(near(previewPixel, [26, 0, 0, 255], 3), 'the live preview already shows the shadow (' + previewPixel + ')');
    let before = await historyLength();
    await cancelDialog();
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    assert((await changedCount()) === 0, 'Cancel restores the original image');

    // 5. Fixture A, strength 1, black, Keep original, blur 0.
    await runEffect(base, 'default-keep');
    let samples = {};
    for (let [name, x, y] of [['top', 350, 200], ['left', 300, 240], ['row202', 350, 202], ['corner', 300, 200],
        ['bottom', 350, 279], ['right', 399, 240], ['interior', 350, 240], ['bgAbove', 350, 198], ['bgLeft', 298, 240],
        ['bgFar', 100, 100]]) {
        samples[name] = await pixel(x, y);
    }
    measured.defaultKeep = samples;
    log('default keep ' + JSON.stringify(samples));
    assert(near(samples.top, [26, 0, 0, 255], 3), 'top edge (350,200) carries the shadow: ' + samples.top);
    assert(near(samples.left, [26, 0, 0, 255], 3), 'left edge (300,240) carries the shadow: ' + samples.left);
    assert(near(samples.row202, [93, 0, 0, 255], 3), 'two rows in (350,202): ' + samples.row202);
    assert(near(samples.corner, [21, 0, 0, 255], 3), 'corner (300,200): ' + samples.corner);
    assert(near(samples.bottom, [255, 0, 0, 255], 0), 'bottom edge (350,279) is unchanged: ' + samples.bottom);
    assert(near(samples.right, [255, 0, 0, 255], 0), 'right edge (399,240) is unchanged: ' + samples.right);
    assert(near(samples.interior, [255, 0, 0, 255], 0), 'interior (350,240) is unchanged: ' + samples.interior);
    assert(samples.bgAbove.every(channel => channel === 0) && samples.bgLeft.every(channel => channel === 0)
        && samples.bgFar.every(channel => channel === 0), 'the exterior stays transparent');
    assert((await exteriorChanged()) === 0, 'no transparent source pixel changed anywhere');
    assert(samples.top[0] < samples.row202[0] && samples.row202[0] < 255, 'the shadow fades with depth');
    let runUndo = await historyLength();
    await undo();
    assert((await historyLength()) === runUndo - 1 && (await changedCount()) === 0, 'one undo removes the whole effect');

    // 6. Default strength 0.8 (alpha 183, lowerOnly 72).
    await runEffect({...base, strength: 0.8}, 'strength-08');
    let weaker = await pixel(350, 200);
    measured.strength08 = weaker;
    log('strength 0.8 (350,200) ' + weaker);
    assert(near(weaker, [72, 0, 0, 255], 3), 'strength 0.8 gives (72,0,0,255): ' + weaker);
    await undo();

    // 7. Keep original off: the shadow color with alpha limited to the source alpha.
    await runEffect({...base, keep: false}, 'nokeep');
    let plain = {top: await pixel(350, 200), interior: await pixel(350, 240), outside: await pixel(298, 240)};
    measured.noKeep = plain;
    log('keep off ' + JSON.stringify(plain));
    assert(near(plain.top, [0, 0, 0, 229], 2), 'keep off (350,200) = black, alpha 229: ' + plain.top);
    assert(plain.interior.every(channel => channel === 0), 'keep off: unshadowed interior becomes transparent: ' + plain.interior);
    assert(plain.outside[3] === 0, 'keep off: the exterior stays transparent');
    await undo();
    await runEffect({...base, keep: false, strength: 0.5, color: '#ff8000'}, 'nokeep-color');
    let colored = await pixel(350, 200);
    measured.noKeepColor = colored;
    log('keep off, #ff8000, strength 0.5 (350,200) ' + colored);
    assert(near(colored, [255, 128, 0, 114], 2), 'color #ff8000, strength 0.5 gives alpha 114: ' + colored);
    await undo();
    assert((await changedCount()) === 0, 'undo restores the original after the color run');

    // 8. Light angle: 135 (samples down-right) moves the shadow to the bottom / right edges.
    await runEffect({...base, angle: 135}, 'angle-135');
    let flipped = {bottom: await pixel(350, 279), right: await pixel(399, 240), top: await pixel(350, 200),
        left: await pixel(300, 240)};
    measured.angle135 = flipped;
    log('angle 135 ' + JSON.stringify(flipped));
    assert(near(flipped.bottom, [26, 0, 0, 255], 3) && near(flipped.right, [26, 0, 0, 255], 3),
        'angle 135: bottom and right edges carry the shadow (' + flipped.bottom + ' / ' + flipped.right + ')');
    assert(near(flipped.top, [255, 0, 0, 255], 0) && near(flipped.left, [255, 0, 0, 255], 0),
        'angle 135: top and left edges are unchanged (' + flipped.top + ' / ' + flipped.left + ')');
    await undo();

    // 9. Blur radius: a large radius changes the profile (qualitative).
    await runEffect({...base, blur: 50}, 'blur-50');
    let blurred = await pixel(350, 200);
    measured.blur50 = blurred;
    log('blur 50 (350,200) ' + blurred);
    assert(Math.abs(blurred[0] - 26) > 20 && blurred[3] === 255, 'blur radius 50 changes the shadow at (350,200): ' + blurred);
    await undo();

    // 10. Fixture B (object with a hole): the shadow is on the sides facing away from the hole's up-left.
    await drawFixture(true);
    await runEffect(base, 'hole');
    let hole = {below: await pixel(350, 250), right: await pixel(360, 240), above: await pixel(350, 229),
        left: await pixel(339, 240), inside: await pixel(350, 240), top: await pixel(350, 200)};
    measured.hole = hole;
    log('hole ' + JSON.stringify(hole));
    assert(near(hole.below, [26, 0, 0, 255], 3), 'below the hole (350,250): ' + hole.below);
    assert(near(hole.right, [26, 0, 0, 255], 3), 'right of the hole (360,240): ' + hole.right);
    assert(near(hole.above, [255, 0, 0, 255], 0), 'above the hole (350,229) is unchanged: ' + hole.above);
    assert(near(hole.left, [255, 0, 0, 255], 0), 'left of the hole (339,240) is unchanged: ' + hole.left);
    assert(hole.inside.every(channel => channel === 0), 'the hole itself stays transparent: ' + hole.inside);
    assert(near(hole.top, [26, 0, 0, 255], 3), 'outer top edge still shadowed: ' + hole.top);
    assert((await exteriorChanged()) === 0, 'exterior and hole pixels are unchanged');
    await undo();
    await drawFixture(false);

    // 11. Selection boundary: only selected pixels change; the scratch is built from the whole layer.
    let selected = {x: 320, y: 190, width: 60, height: 40};
    await runEffect(base, 'selected', selected);
    let sel = {inside: await pixel(350, 200), edge: await pixel(320, 210), outside: await pixel(319, 200),
        below: await pixel(350, 230)};
    measured.selection = sel;
    log('selection ' + JSON.stringify(sel) + ' outside differences ' + await outsideChanged(selected));
    assert(near(sel.inside, [26, 0, 0, 255], 3), 'selected top edge (350,200) carries the shadow: ' + sel.inside);
    assert(near(sel.edge, [255, 0, 0, 255], 0), 'selection left column (320,210) is not an object edge: ' + sel.edge);
    assert(near(sel.outside, [255, 0, 0, 255], 0), 'pixel just outside the selection (319,200) is unchanged: ' + sel.outside);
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
