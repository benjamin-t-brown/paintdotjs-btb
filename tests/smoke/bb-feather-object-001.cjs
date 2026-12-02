// bb-feather-object-001: Effects > Object > Feather Object Pro (after BoltBait's Feather Object Pro plugin v1.0,
// FeatherObjectEffectPlugin.cs).
// Level: real mouse clicks on Effects, the Object submenu, the entry, the checkbox and OK / Cancel; the number
// control is driven with page.fill (real input events). Pixels, history and selections are read or set through
// the app API. Expected values are derived here by hand from the plugin source, not from production code.
//
// Fixture: transparent layer, a staircase object: row y (200..279) is opaque red from x = 300 + floor((y - 200) / 4)
// to x = 399, plus a semitransparent blue strip (alpha 100) at x 400..401, y 200..279.
//
// Feather Radius 1 (work image: alpha > 0 becomes 255, then the staircase edge pass):
//   The transparent pixel column x = 305 touches opaque x = 306 over rows 224..227 (run length L = 4, the run is
//   bounded above by opaque (305, 223) and below by transparent (305, 228)). With top = 223 and bottom = 228 the
//   plugin's ramp for i <= (top + bottom) / 2 = 225 is (bottom + top - 2 i) / L * 127, so row 224 gets
//   trunc(3 / 4 * 127) = 95 and row 225 gets trunc(1 / 4 * 127) = 31, colored like the opaque neighbor (red); rows 226
//   and 227 stay 0. The opaque column x = 305 over rows 220..223 (left neighbor 304 transparent) has top = 219 and
//   bottom = 224 (transparent (305, 224)); for i > 221 the ramp is negative, wraps in byte arithmetic, and lowers alpha:
//   row 222 -> 255 - 31 = 224 and row 223 -> 255 - 95 = 160. Rows 220 and 221 stay 255.
//   Strip: (401, 250) is an opaque-side edge pixel of a vertical run top = 199, bottom = 280 (L = 80), so
//   alpha = 255 - trunc((280 + 199 - 500) / 80 * 127) = 255 - 33 = 222. (400, 250) has no edge: with Combine alpha it is
//   the source pixel (blue, alpha 100); without it the work pixel (blue, alpha 255).
//
// Feather Radius 4 (mask: black where alpha > 0, median/max with a disc of radius r = 2, Gaussian blur radius 2 =
//   sigma 2 / 3): the object shrinks by r. For a straight edge the black coverage at a pixel center d px inside the
//   eroded edge is Phi(d / sigma). Combine alpha on: alpha = trunc(srcAlpha * (255 - R) / 255); off: srcAlpha > 0 ->
//   255 - R, srcAlpha = 0 -> pixel unchanged.
//
// Feather Radius 2 (mask r = 1, then alpha 0 where the blurred mask R > 190): the silhouette shrinks 1 px, the pixel
//   color under alpha 0 stays the source color in the plugin; the canvas stores premultiplied pixels, so it reads
//   back as 0,0,0,0 here.
//
// Selection: the plugin limits every scan to the selection's bounding rectangle and the edge pass needs
//   j > left and j < right - 1 (and the same for rows); the selection only decides which result pixels are kept.
module.exports = async ({page, app, shot, assert, log}) => {
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    assert(size.width === 800 && size.height === 600, 'blank document is 800x600 (the fixtures assume it)');

    let drawFixture = () => app(() => {
        let workspace = window.app.getActiveDocumentWorkspace();
        let layer = workspace.getActiveLayer();
        let surface = layer.getSurface();
        let image = new ImageData(surface.getWidth(), surface.getHeight());
        let put = (x, y, color) => {
            image.data.set(color, (y * image.width + x) * 4);
        };
        for (let y = 200; y < 280; ++y) {
            for (let x = 300 + Math.floor((y - 200) / 4); x < 400; ++x) {
                put(x, y, [255, 0, 0, 255]);
            }
            put(400, y, [0, 0, 255, 100]);
            put(401, y, [0, 0, 255, 100]);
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
    let storeFull = () => app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        window.__full = new Uint8ClampedArray(
            surface.context.getImageData(0, 0, surface.getWidth(), surface.getHeight()).data);
    });
    // Compares the layer with window.__orig outside the rectangle and counts the pixels inside it that differ from
    // window.__full (the unselected result) and from window.__orig.
    let compareSelected = rect => app(rect => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let data = surface.context.getImageData(0, 0, width, surface.getHeight()).data;
        let outsideBad = 0;
        let insideDiffersFromFull = 0;
        let insideChanged = 0;
        let differs = (a, b, offset) => a[offset] !== b[offset] || a[offset + 1] !== b[offset + 1]
            || a[offset + 2] !== b[offset + 2] || a[offset + 3] !== b[offset + 3];
        for (let offset = 0; offset < data.length; offset += 4) {
            let pixelIndex = offset / 4;
            let x = pixelIndex % width;
            let y = Math.floor(pixelIndex / width);
            let inside = x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height;
            if (inside) {
                if (differs(data, window.__full, offset)) {
                    insideDiffersFromFull += 1;
                }
                if (differs(data, window.__orig, offset)) {
                    insideChanged += 1;
                }
            } else if (differs(data, window.__orig, offset)) {
                outsideBad += 1;
            }
        }
        return {outsideBad, insideDiffersFromFull, insideChanged};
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
        await page.waitForFunction(() => document.getElementById('menu.effects.featherObjectEffect') !== null,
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
        await click('[id="menu.effects.featherObjectEffect"]');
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
    // The dialog remembers the last used values, so every run sets every control. The checkbox is clicked with
    // the mouse only when its state differs.
    let configure = async cfg => {
        await page.fill('.effect-config-content input[type=number] >> nth=0', String(cfg.radius));
        let checked = await app(() => document.querySelector('.effect-config-content input[type=checkbox]').checked);
        if (checked !== cfg.combine) {
            await click('.effect-config-content input[type=checkbox]');
        }
        await page.waitForTimeout(250);
        let now = await app(() => document.querySelector('.effect-config-content input[type=checkbox]').checked);
        assert(now === cfg.combine, 'Combine alpha is ' + cfg.combine + ' after the click (' + now + ')');
    };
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
    // Standard normal cumulative distribution (Abramowitz and Stegun 7.1.26).
    let phi = z => {
        let x = Math.abs(z) / Math.SQRT2;
        let t = 1 / (1 + 0.3275911 * x);
        let erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
        return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
    };
    let measured = {};

    // 1. No objects: an all-transparent layer shows the plugin's note and Cancel changes nothing.
    await clearLayer();
    let emptyState = await openDialog();
    await shot('dialog-no-objects');
    assert(emptyState.notices.length === 1 && emptyState.notices[0].includes('Error: No objects detected on this layer.'),
        'an empty layer shows the "No objects detected" note (' + JSON.stringify(emptyState.notices) + ')');
    await cancelDialog();

    // 2. Menu: Effects > Object > Feather Object Pro with the prepared icon; neighbours stay.
    await drawFixture();
    await setSelection(null);
    await openMenu();
    let entries = await app(async () => {
        let entry = document.getElementById('menu.effects.featherObjectEffect');
        let image = entry.querySelector('img.icon');
        // The icon may still be loading right after the menu opens; wait for it (bounded).
        for (let attempt = 0; attempt < 50 && !(image.complete && image.naturalWidth > 0); attempt++) {
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        let names = ['alphaToGrayEffect', 'dropShadowEffect', 'grayToAlphaEffect', 'morphologyEffect',
            'outlineEffect', 'outlineObjectEffect'].map(id => {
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
    assert(entries.text === 'Feather Object Pro', 'the entry is named Feather Object Pro (' + entries.text + ')');
    assert(entries.src.endsWith('bb_feather_object_effect.png') && entries.loaded,
        'the prepared icon loads (' + entries.src + ')');
    assert(entries.names.every(name => name !== null), 'the earlier Object entries are still there (' + entries.names.join('|') + ')');
    await page.keyboard.press('Escape');
    await page.mouse.click(5, 400);
    await page.waitForTimeout(30);

    // 3. Dialog defaults and ranges (the plugin's property collection).
    await setSelection(null);
    let state = await openDialog();
    log('dialog ' + JSON.stringify(state));
    await shot('dialog-defaults');
    measured.dialog = state;
    assert(state.title === 'Feather Object Pro', 'dialog title is Feather Object Pro (' + state.title + ')');
    assert(state.numbers.length === 1 && state.numbers[0].label === 'Feather Radius' && state.numbers[0].value === '2'
        && state.numbers[0].min === '1' && state.numbers[0].max === '10',
    'Feather Radius is 1..10 = 2 (' + JSON.stringify(state.numbers) + ')');
    assert(state.checkboxes.length === 1 && state.checkboxes[0].checked === true
        && state.checkboxes[0].text.includes('Combine alpha'),
    'one checkbox "Combine alpha", on by default (' + JSON.stringify(state.checkboxes) + ')');
    assert(state.selects === 0 && state.colors === 0 && state.notices.length === 0,
        'no other controls, and no note on a layer that has objects');

    // 4. Cancel after changing values: pixels and history unchanged, live preview did show the feather.
    await configure({radius: 1, combine: true});
    let previewPixel = await pixel(305, 224);
    assert(previewPixel[3] > 0, 'the live preview already shows the feathered edge (' + previewPixel + ')');
    let before = await historyLength();
    await cancelDialog();
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    assert((await changedCount()) === 0, 'Cancel restores the original image');

    // 5. Radius 1, Combine alpha on: the staircase edge samples derived in the header.
    await runEffect({radius: 1, combine: true}, 'radius1-combine');
    await storeFull();
    let stair = {};
    for (let y of [220, 221, 222, 223, 224, 225, 226, 227]) {
        stair[y] = await pixel(305, y);
    }
    measured.radius1Stair = stair;
    log('radius 1 column x=305 y=220..227: ' + Object.values(stair).map(value => value.join(',')).join(' '));
    assert(near(stair[224], [255, 0, 0, 95], 2), 'transparent (305,224) becomes red alpha 95: ' + stair[224]);
    assert(near(stair[225], [255, 0, 0, 31], 2), 'transparent (305,225) becomes red alpha 31: ' + stair[225]);
    assert(stair[226][3] === 0 && stair[227][3] === 0, 'transparent (305,226) and (305,227) stay alpha 0');
    assert(near(stair[222], [255, 0, 0, 224], 2), 'opaque (305,222) drops to alpha 224: ' + stair[222]);
    assert(near(stair[223], [255, 0, 0, 160], 2), 'opaque (305,223) drops to alpha 160: ' + stair[223]);
    assert(near(stair[220], [255, 0, 0, 255], 0) && near(stair[221], [255, 0, 0, 255], 0),
        'opaque (305,220) and (305,221) keep their exact color');
    let nextStep = await pixel(306, 228);
    assert(near(nextStep, [255, 0, 0, 95], 2), 'the next step down, (306,228), is also alpha 95: ' + nextStep);
    let stripEdge = await pixel(401, 250);
    let stripInside = await pixel(400, 250);
    measured.radius1Strip = {edge: stripEdge, inside: stripInside};
    assert(near(stripEdge, [0, 0, 255, 222], 2), 'strip edge (401,250) has alpha 222 and keeps blue: ' + stripEdge);
    assert(near(stripInside, [0, 0, 255, 100], 1), 'with Combine alpha the strip interior keeps alpha 100: ' + stripInside);
    assert(near(await pixel(350, 250), [255, 0, 0, 255], 0), 'interior object pixel is untouched');
    assert((await pixel(50, 50)).every(channel => channel === 0), 'distant transparent pixels are untouched (0,0,0,0)');
    assert((await pixel(402, 250))[3] === 0, 'right of the strip stays transparent');
    let radius1Undo = await historyLength();
    await undo();
    assert((await historyLength()) === radius1Undo - 1 && (await changedCount()) === 0,
        'one undo removes the whole effect (history ' + radius1Undo + ' -> ' + (await historyLength()) + ')');

    // 6. Radius 1, Combine alpha off: the work pixel is kept, so the semitransparent strip interior becomes opaque.
    await runEffect({radius: 1, combine: false}, 'radius1-nocombine');
    let noCombineInside = await pixel(400, 250);
    let noCombineEdge = await pixel(401, 250);
    let noCombineStair = await pixel(305, 224);
    measured.radius1NoCombine = {inside: noCombineInside, edge: noCombineEdge, stair: noCombineStair};
    assert(near(noCombineInside, [0, 0, 255, 255], 0), 'without Combine alpha the strip interior is opaque blue: ' + noCombineInside);
    assert(near(noCombineEdge, [0, 0, 255, 222], 2), 'the strip edge is the same alpha 222: ' + noCombineEdge);
    assert(near(noCombineStair, [255, 0, 0, 95], 2), 'the staircase sample does not depend on Combine alpha: ' + noCombineStair);
    await undo();

    // 7. Radius 4 (mask r = 2, sigma 2/3): top edge at x = 340 (eroded edge at y = 202) and the strip's right edge.
    let sigma = 2 / 3;
    await runEffect({radius: 4, combine: true}, 'radius4-combine');
    let topCombine = {};
    for (let y = 198; y <= 205; ++y) {
        topCombine[y] = await pixel(340, y);
    }
    measured.radius4TopCombine = topCombine;
    log('radius 4 combine column x=340 y=198..205: ' + Object.values(topCombine).map(value => value.join(',')).join(' '));
    for (let y of [200, 201, 202, 203, 204]) {
        let expected = 255 * phi((y + 0.5 - 202) / sigma);
        assert(Math.abs(topCombine[y][3] - expected) <= 10 && (topCombine[y][3] === 0 || near(topCombine[y], [255, 0, 0], 3)),
            'combine, y=' + y + ': alpha ' + topCombine[y][3] + ' vs derived ' + expected.toFixed(1) + ', color ' + topCombine[y].slice(0, 3));
    }
    assert(topCombine[198][3] === 0 && topCombine[199][3] === 0, 'above the object (transparent source) alpha stays 0');
    assert(near(topCombine[205], [255, 0, 0, 255], 0), 'deep inside the object the pixel is untouched');
    let stripCombine = {};
    for (let x of [398, 399, 400, 401, 402]) {
        stripCombine[x] = await pixel(x, 250);
    }
    measured.radius4StripCombine = stripCombine;
    log('radius 4 combine row y=250 x=398..402: ' + Object.values(stripCombine).map(value => value.join(',')).join(' '));
    for (let [x, srcAlpha] of [[398, 255], [399, 255], [400, 100], [401, 100]]) {
        let expected = srcAlpha * phi((400 - (x + 0.5)) / sigma);
        assert(Math.abs(stripCombine[x][3] - expected) <= 10, 'combine, x=' + x + ' (source alpha ' + srcAlpha
            + '): alpha ' + stripCombine[x][3] + ' vs derived ' + expected.toFixed(1));
    }
    assert(near(stripCombine[400], [0, 0, 255, stripCombine[400][3]], 6) && stripCombine[402][3] === 0,
        'the semitransparent strip keeps its blue and the pixel beyond it stays transparent');
    let radius4Undo = await historyLength();
    await undo();
    assert((await historyLength()) === radius4Undo - 1 && (await changedCount()) === 0,
        'one undo removes the radius 4 run');

    // 8. Radius 4, Combine alpha off: alpha = 255 - R where the source alpha > 0, untouched where it is 0.
    await runEffect({radius: 4, combine: false}, 'radius4-nocombine');
    let stripOff = {};
    for (let x of [398, 399, 400, 401, 402]) {
        stripOff[x] = await pixel(x, 250);
    }
    measured.radius4StripNoCombine = stripOff;
    log('radius 4 no-combine row y=250 x=398..402: ' + Object.values(stripOff).map(value => value.join(',')).join(' '));
    for (let x of [399, 400, 401]) {
        let expected = 255 * phi((400 - (x + 0.5)) / sigma);
        assert(Math.abs(stripOff[x][3] - expected) <= 10, 'no combine, x=' + x + ': alpha ' + stripOff[x][3]
            + ' vs derived ' + expected.toFixed(1));
    }
    assert(stripOff[400][3] > stripCombine[400][3] + 15, 'without Combine alpha the semitransparent strip pixel ends up more opaque ('
        + stripOff[400][3] + ' vs ' + stripCombine[400][3] + ')');
    assert(stripOff[402].every(channel => channel === 0), 'transparent source pixels are left as they are (0,0,0,0)');
    assert((await pixel(340, 199)).every(channel => channel === 0), 'above the object stays 0,0,0,0');
    await undo();

    // 9. Radius 2 (mask r = 1; silhouette shrinks 1 px): top edge at x = 340. The row-200 pixel becomes alpha 0 and
    // reads back as 0,0,0,0 (premultiplied canvas; the plugin keeps the source color under alpha 0 in its surface).
    await runEffect({radius: 2, combine: true}, 'radius2-combine');
    let r2 = {};
    for (let y of [199, 200, 201, 202, 203]) {
        r2[y] = await pixel(340, y);
    }
    measured.radius2Top = r2;
    log('radius 2 column x=340 y=199..203: ' + Object.values(r2).map(value => value.join(',')).join(' '));
    assert(r2[199][3] === 0 && r2[200][3] === 0, 'the silhouette shrank: (340,200) is now alpha 0 (' + r2[200] + ')');
    // Row 201 is the new top edge; its run spans x = 300 (transparent) .. 401 (transparent), mid 350, so
    // (340, 201) = 255 + trunc((2 * 340 - 701) / 100 * 127) wrapped = 255 - 26 = 229.
    assert(near(r2[201], [255, 0, 0, 229], 2), '(340,201) is the feathered new top edge, alpha 229: ' + r2[201]);
    assert(near(r2[202], [255, 0, 0, 255], 0) && near(r2[203], [255, 0, 0, 255], 0), 'rows below keep the source pixel');
    await undo();

    // 10. Selection boundary: radius 1 with the selection rectangle starting at x = 305, the staircase column. The
    // plugin's guard j > selectionLeft means column 305 is never edge-feathered, while column 306 (j > 305) is.
    await runEffect({radius: 1, combine: true}, 'unselected-reference');
    await storeFull();
    await undo();
    assert((await changedCount()) === 0, 'undo after the reference run restores the original image');
    let selected = {x: 305, y: 150, width: 200, height: 200};
    await runEffect({radius: 1, combine: true}, 'selected', selected);
    let comparison = await compareSelected(selected);
    let guarded = await pixel(305, 224);
    let notGuarded = await pixel(306, 228);
    measured.selection = {comparison, guarded, notGuarded};
    log('selection comparison ' + JSON.stringify(comparison) + ' guarded (305,224) ' + guarded
        + ' not guarded (306,228) ' + notGuarded);
    assert(comparison.outsideBad === 0, 'outside the selection every pixel equals the original');
    assert(guarded[3] === 0, '(305,224) is on the selection\'s left column: the edge pass does not feather it (alpha '
        + guarded[3] + ', 95 without a selection)');
    assert(near(notGuarded, [255, 0, 0, 95], 2), '(306,228) is one column inside the selection and is feathered: ' + notGuarded);
    assert(comparison.insideDiffersFromFull > 0 && comparison.insideChanged > 0,
        'the selected run differs from the unselected one inside the selection (' + JSON.stringify(comparison) + ')');
    let outsideSample = await pixel(304, 224);
    assert(outsideSample[3] === 0, 'left of the selection (304,224) is not feathered');
    await undo();
    assert((await changedCount()) === 0, 'undo after the selected run restores the original image');
    await setSelection(null);

    await app(m => {
        window.__measured = m;
    }, measured);
    log('measured ' + JSON.stringify(measured));
};
