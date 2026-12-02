// bb-outline-object-001: Effects > Object > Outline Object (after BoltBait's Outline Object plugin v5.0,
// OutlineObjectEffectPlugin.cs).
// Level: real mouse clicks on Effects, the Object submenu, the entry and OK / Cancel; the number and color
// controls are driven with page.fill (real input events). Pixels, history and selections are read or set
// through the app API. Expected values are derived here from the plugin source, not from production code:
//   - the outline is the layer's alpha blurred with Outline Width as radius, painted in the chosen color
//     with alpha = blurredAlpha * max(1, colorAlpha) / 8 (clamped; 255 once non-zero when colorAlpha is 255)
//     and then the source layer is blended NORMAL on top: opaque pixels never change, transparent pixels
//     (outside the silhouette and inside holes) take the outline, semitransparent pixels gain the outline
//     behind them;
//   - for a straight hard edge the blurred alpha at a pixel center d px outside the edge is
//     255 * Phi(-d / sigma) with sigma = radius / 3 (the Gaussian Blur convention of this project);
//   - semitransparent pixel (alpha a over an opaque outline): alpha = lowerOnly + a with
//     lowerOnly = (255 - a) after the plugin's /255 rounding, color = (outline * lowerOnly + source * a) / total;
//   - the blur reads the whole layer, the selection only decides which result pixels are kept.
module.exports = async ({page, app, shot, assert, log}) => {
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    assert(size.width === 800 && size.height === 600, 'blank document is 800x600 (the fixtures assume it)');

    // Fixture: transparent layer, opaque red object x 200..399, y 200..399 with a transparent 40x40 hole at
    // x 280..319, y 280..319, and a semitransparent blue strip (alpha 100) at x 400..401, y 200..399.
    let drawFixture = () => app(() => {
        let workspace = window.app.getActiveDocumentWorkspace();
        let layer = workspace.getActiveLayer();
        let surface = layer.getSurface();
        let image = new ImageData(surface.getWidth(), surface.getHeight());
        let put = (x, y, color) => {
            let offset = (y * image.width + x) * 4;
            image.data.set(color, offset);
        };
        for (let y = 200; y < 400; ++y) {
            for (let x = 200; x < 400; ++x) {
                let hole = x >= 280 && x < 320 && y >= 280 && y < 320;
                put(x, y, hole ? [0, 0, 0, 0] : [255, 0, 0, 255]);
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
    // Pixels differing from the fixture (window.__orig).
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
    // Compares the layer with window.__orig outside the rectangle and window.__full inside it.
    let compareSelected = rect => app(rect => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let data = surface.context.getImageData(0, 0, width, surface.getHeight()).data;
        let insideBad = 0;
        let outsideBad = 0;
        let insideChanged = 0;
        for (let offset = 0; offset < data.length; offset += 4) {
            let pixelIndex = offset / 4;
            let x = pixelIndex % width;
            let y = Math.floor(pixelIndex / width);
            let inside = x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height;
            let reference = inside ? window.__full : window.__orig;
            for (let channel = 0; channel < 4; ++channel) {
                if (data[offset + channel] !== reference[offset + channel]) {
                    if (inside) {
                        insideBad += 1;
                    } else {
                        outsideBad += 1;
                    }
                    break;
                }
            }
            if (inside && (data[offset + 3] !== window.__orig[offset + 3])) {
                insideChanged += 1;
            }
        }
        return {insideBad, outsideBad, insideChanged};
    }, rect);
    // Pixels (r,g,b,a) along a row from x0 (inclusive) for count pixels.
    let rowPixels = (y, x0, count) => app(({y, x0, count}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(x0, y, count, 1).data;
        return Array.from({length: count}, (_, index) => Array.from(data.slice(index * 4, index * 4 + 4)));
    }, {y, x0, count});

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
        await page.waitForFunction(() => document.getElementById('menu.effects.outlineObjectEffect') !== null,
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
            checkboxes: content.querySelectorAll('input[type=checkbox]').length,
            notices: Array.from(content.querySelectorAll('.effect-config-source-notice')).map(note => note.textContent)
        };
    });
    let openDialog = async () => {
        await openMenu();
        await click('[id="menu.effects.outlineObjectEffect"]');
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
    let configure = async cfg => {
        await page.fill('.effect-config-content input[type=number] >> nth=0', String(cfg.width));
        await page.fill('.effect-config-content input[type=color] >> nth=0', cfg.color);
        await page.fill('.effect-config-content input[type=number] >> nth=1', String(cfg.alpha));
        await page.waitForTimeout(250);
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
    let YELLOW = '#ffff00';

    // 1. No objects: an all-transparent layer shows the plugin's note and Cancel changes nothing.
    await clearLayer();
    let emptyState = await openDialog();
    await shot('dialog-no-objects');
    assert(emptyState.notices.length === 1 && emptyState.notices[0].includes('Error: No objects detected on this layer.')
        && emptyState.notices[0].includes('surrounded by transparent pixels'),
    'an empty layer shows the "No objects detected" note (' + JSON.stringify(emptyState.notices) + ')');
    await cancelDialog();

    // 2. Menu: Effects > Object > Outline Object with the prepared icon; Outline Edge ("Outline") stays.
    await drawFixture();
    await setSelection(null);
    await openMenu();
    let entries = await app(() => {
        let submenu = Array.from(document.querySelectorAll('.drop-entry.submenu-entry')).find(element =>
            (element.querySelector('.text') || element).textContent.trim() === 'Object');
        let entry = document.getElementById('menu.effects.outlineObjectEffect');
        let image = entry.querySelector('img.icon');
        let names = ['alphaToGrayEffect', 'dropShadowEffect', 'grayToAlphaEffect', 'morphologyEffect', 'outlineEffect']
            .map(id => {
                let element = document.getElementById('menu.effects.' + id);
                return element === null ? null : (element.querySelector('.text') || element).textContent.trim();
            });
        return {
            text: (entry.querySelector('.text') || entry).textContent.trim(),
            src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0,
            submenuText: submenu.textContent.trim(), names
        };
    });
    await shot('menu');
    log('object menu ' + JSON.stringify(entries));
    assert(entries.text === 'Outline Object', 'the entry is named Outline Object (' + entries.text + ')');
    assert(entries.src.endsWith('bb_outline_object_effect.png') && entries.loaded,
        'the prepared icon loads (' + entries.src + ')');
    assert(entries.names.every(name => name !== null) && entries.names[4] === 'Outline',
        'the earlier Object entries, including Outline Edge ("Outline"), are still there (' + entries.names.join('|') + ')');
    await page.keyboard.press('Escape');
    await page.mouse.click(5, 400);
    await page.waitForTimeout(30);

    // 3. Dialog defaults and ranges (the plugin's property collection).
    let palette = await app(() => {
        let colors = FormRegistry.get('colorsForm');
        let hex = color => '#' + [color.red, color.green, color.blue].map(value => value.toString(16).padStart(2, '0')).join('');
        return hex(colors.mainColor);
    });
    await setSelection(null);
    let state = await openDialog();
    log('dialog ' + JSON.stringify(state));
    await shot('dialog-defaults');
    assert(state.title === 'Outline Object', 'dialog title is Outline Object (' + state.title + ')');
    assert(state.numbers[0].label === 'Outline Width' && state.numbers[0].value === '2'
        && state.numbers[0].min === '1' && state.numbers[0].max === '10',
    'Outline Width is 1..10 = 2 (' + JSON.stringify(state.numbers[0]) + ')');
    assert(state.colors.length === 1 && state.colors[0] === palette,
        'the outline color defaults to the primary color (' + state.colors[0] + ' vs ' + palette + ')');
    assert(state.numbers[1].value === '128' && state.numbers[1].min === '0' && state.numbers[1].max === '255',
        'the color alpha is 0..255 = 128 (' + JSON.stringify(state.numbers[1]) + ')');
    assert(state.selects === 0 && state.checkboxes === 0 && state.notices.length === 0,
        'no other controls, and no note on a layer that has objects');

    // 4. Cancel after changing values: pixels and history unchanged, live preview did show an outline.
    await configure({width: 6, color: YELLOW, alpha: 255});
    let previewEdge = await pixel(199, 230);
    assert(previewEdge[3] === 255 && near(previewEdge, [255, 255, 0, 255], 0),
        'the live preview already shows the outline (' + previewEdge + ')');
    let before = await historyLength();
    await cancelDialog();
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    assert((await changedCount()) === 0, 'Cancel restores the original image');

    // 5. Blurred-alpha profile: width 6 (sigma 2), color alpha 8 so the outline alpha equals the blurred alpha.
    // Row y = 230 crosses the straight left edge at x = 200 (the corners are 30 px away).
    await runEffect({width: 6, color: YELLOW, alpha: 8}, 'profile');
    let profile = await rowPixels(230, 190, 14);
    log('profile row y=230 x=190..203: ' + profile.map(value => value.join(',')).join(' '));
    for (let distance of [0.5, 1.5, 2.5, 3.5]) {
        let x = 200 - Math.round(distance + 0.5);
        let expected = 255 * phi(-distance / 2);
        let actual = profile[x - 190];
        assert(Math.abs(actual[3] - expected) <= 8 && near(actual, [255, 255, 0], 1),
            'x=' + x + ' (' + distance + ' px outside the edge): alpha ' + actual[3] + ' vs derived '
            + expected.toFixed(1) + ', color ' + actual.slice(0, 3));
    }
    assert(profile[0][3] === 0 && profile[1][3] === 0, 'far from the edge (9-10 px out) nothing is drawn');
    assert(near(profile[10 + 0], [255, 0, 0, 255], 0), 'the opaque pixel at the edge keeps its exact color');
    await undo();
    assert((await changedCount()) === 0, 'undo after the profile run restores the original image');

    // 6. Alpha 0 still draws (the plugin multiplies by max(1, alpha) / 8): blurred alpha / 8 at the edge.
    await runEffect({width: 6, color: YELLOW, alpha: 0}, 'alpha-zero');
    let faint = await pixel(199, 230);
    let faintExpected = 255 * phi(-0.5 / 2) / 8;
    assert(Math.abs(faint[3] - faintExpected) <= 2, 'alpha 0 draws blurred alpha / 8 at the edge: '
        + faint[3] + ' vs derived ' + faintExpected.toFixed(1));
    await undo();

    // 7. Full run, width 3, opaque yellow: hard silhouette with a hole and a semitransparent edge.
    await runEffect({width: 3, color: YELLOW, alpha: 255}, 'full');
    await storeFull();
    let outsideLeft = await rowPixels(230, 190, 14);
    log('width 3 row y=230 x=190..203: ' + outsideLeft.map(value => value.join(',')).join(' '));
    assert(near(await pixel(199, 230), [255, 255, 0, 255], 0),
        'outside the silhouette next to the edge is the outline color, fully opaque: ' + (await pixel(199, 230)));
    assert((await pixel(185, 230))[3] === 0, '15 px outside the silhouette is untouched');
    let extentLeft = 0;
    while (extentLeft < 12 && outsideLeft[9 - extentLeft][3] > 0) {
        extentLeft += 1;
    }
    log('outline extent outside the left edge for width 3: ' + extentLeft + ' px');
    assert(extentLeft >= 2 && extentLeft <= 5, 'the outline reaches about the width (2..5 px for width 3): ' + extentLeft);
    assert(near(await pixel(210, 230), [255, 0, 0, 255], 0) && near(await pixel(399, 300), [255, 0, 0, 255], 0),
        'opaque object pixels do not change');
    // Hole: the pixel against the hole edge gets the outline, the middle of the hole stays transparent.
    assert(near(await pixel(280, 300), [255, 255, 0, 255], 0),
        'inside the hole, against its edge, the outline color shows: ' + (await pixel(280, 300)));
    assert((await pixel(300, 300))[3] === 0, 'the middle of the 40 px hole stays transparent');
    // Semitransparent edge (alpha 100 over an opaque yellow halo): alpha 255, color (255*155 + 0*100)/255 etc.
    let semi = await pixel(400, 300);
    assert(near(semi, [155, 155, 100, 255], 1),
        'semitransparent edge pixel is the outline behind it: ' + semi + ' vs derived 155,155,100,255');
    assert(near(await pixel(402, 300), [255, 255, 0, 255], 0), 'the pixel just right of the strip is outline');
    // Transparent corners and untouched areas.
    assert((await pixel(50, 50))[3] === 0 && (await pixel(780, 580))[3] === 0, 'distant transparent pixels are unchanged');
    let colorUsed = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(0, 0, surface.getWidth(), surface.getHeight()).data;
        let onlyYellowOrRed = true;
        for (let offset = 0; offset < data.length; offset += 4) {
            let x = (offset / 4) % surface.getWidth();
            // The strip x 400..401 legitimately blends blue into the outline.
            if (data[offset + 3] === 255 && data[offset + 2] !== 0 && x !== 400 && x !== 401) {
                onlyYellowOrRed = false;
            }
        }
        return onlyYellowOrRed;
    });
    assert(colorUsed, 'every opaque pixel outside the strip is red or yellow (no blue leaks into the outline)');
    let undoLength = await historyLength();
    await undo();
    assert((await historyLength()) === undoLength - 1 && (await changedCount()) === 0,
        'one undo removes the whole effect (history ' + undoLength + ' -> ' + (await historyLength()) + ')');

    // 8. Wider width draws further out than a narrower one.
    await runEffect({width: 6, color: YELLOW, alpha: 255}, 'wide');
    let wideRow = await rowPixels(230, 190, 14);
    let extentWide = 0;
    while (extentWide < 12 && wideRow[9 - extentWide][3] > 0) {
        extentWide += 1;
    }
    log('outline extent outside the left edge for width 6: ' + extentWide + ' px');
    assert(extentWide > extentLeft && extentWide >= 5 && extentWide <= 8,
        'width 6 reaches further than width 3 (' + extentWide + ' > ' + extentLeft + ')');
    await undo();

    // 9. Selection boundary: only result pixels inside the selection are kept; the blur still reads the whole
    // layer, so pixels at the selection edge equal the unselected result.
    let selected = {x: 250, y: 150, width: 300, height: 300};
    await runEffect({width: 3, color: YELLOW, alpha: 255}, 'selected', selected);
    let comparison = await compareSelected(selected);
    log('selection comparison ' + JSON.stringify(comparison));
    assert(comparison.insideBad === 0, 'inside the selection the result equals the unselected result');
    assert(comparison.outsideBad === 0, 'outside the selection every pixel equals the original');
    assert(comparison.insideChanged > 100, 'the selected run changes pixels inside the selection (' + comparison.insideChanged + ')');
    assert(near(await pixel(199, 230), [0, 0, 0, 0], 0), 'the outline left of the selection (x=199) is not drawn');
    assert(near(await pixel(260, 199), [255, 255, 0, 255], 0), 'the outline above the object inside the selection is drawn');
    await undo();
    assert((await changedCount()) === 0, 'undo after the selected run restores the original image');
    await setSelection(null);
};
