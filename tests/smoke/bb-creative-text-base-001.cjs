// bb-creative-text-base-001: Effects > Text Formations > Creative Text Pro, stage 1 (text mask, object output,
// Normal surface lighting), after BoltBait and Welshblue's Creative Text Pro plugin v1.1
// (CreativeTextProEffectPlugin.cs).
// Level: real mouse clicks on Effects, the Text Formations submenu, the entry and OK / Cancel; the text area, the
// number inputs and the font list are driven with page.fill / page.selectOption (real input events) and the
// checkboxes by mouse clicks. Pixels, history and selections are read or set through the app API.
// Fixtures: (a) the bundled "Noto Sans" (loaded through document.fonts before use) drawing "H" at 100 pt
// (em 133.33 px) on a flat gray image; (b) a hand-built object, an opaque 100x100 square with one column of
// alpha-128 pixels beside it, on transparent pixels. Expected values are derived here from the plugin source,
// not from production code:
//   - text mask: DrawString at the top left of the selection bounds; the first baseline an ascent below it; GDI+
//     indents by 1/6 em; the alpha of the output is the text coverage, so everything else in the selection
//     becomes transparent;
//   - object output: alpha = source alpha; the layer (opaque white with the object as gray 27 at its alpha) is
//     embossed: gray = 128 + (int)(sum of weight * intensity) over the 3x3 neighbourhood, weights cos(r + k * 45)
//     with the center 0 and out-of-image neighbours skipped; flat areas give exactly 128;
//   - a light-angle change of 180 degrees negates every weight, so the deviation from 128 flips sign;
//   - blur (Unfocus disc, radius = lighting size) widens the edge ramp, Soft uses a Gaussian blur instead;
//   - nothing outside the selection changes.
const fs = require('fs');

module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);
    let measurements = {};
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    assert(size.width === 800 && size.height === 600, 'blank document is 800x600 (the fixtures assume it)');

    let fontReady = await app(async () => {
        await document.fonts.load('133px "Noto Sans"');
        return document.fonts.check('133px "Noto Sans"');
    });
    assert(fontReady === true, 'the bundled Noto Sans font is loaded for the fixture');

    // Fixture images. 'gray' is opaque gray 200; 'object' is transparent with the square and the alpha column.
    let SQUARE = {x0: 150, x1: 249, y0: 200, y1: 299, partialX: 250};
    let setImage = kind => app(({kind, square}) => {
        let workspace = window.app.getActiveDocumentWorkspace();
        let layer = workspace.getActiveLayer();
        let surface = layer.getSurface();
        let image = new ImageData(surface.getWidth(), surface.getHeight());
        for (let y = 0; y < image.height; ++y) {
            for (let x = 0; x < image.width; ++x) {
                let offset = (y * image.width + x) * 4;
                let color = [0, 0, 0, 0];
                if (kind === 'gray') {
                    color = [200, 200, 200, 255];
                } else if (y >= square.y0 && y <= square.y1) {
                    if (x >= square.x0 && x <= square.x1) {
                        color = [0, 0, 255, 255];
                    } else if (x === square.partialX) {
                        color = [255, 0, 0, 128];
                    }
                }
                image.data.set(color, offset);
            }
        }
        surface.context.putImageData(image, 0, 0);
        layer.invalidate();
        window.__orig = new Uint8ClampedArray(surface.context.getImageData(0, 0, image.width, image.height).data);
    }, {kind, square: SQUARE});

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
    let rowGray = (y, x0, x1) => app(({y, x0, x1}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(x0, y, x1 - x0 + 1, 1).data;
        return Array.from({length: x1 - x0 + 1}, (_, index) => ({gray: data[index * 4], alpha: data[index * 4 + 3]}));
    }, {y, x0, x1});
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
    // Changed pixels (against the original) outside the half-open rectangle.
    let changedOutside = rect => app(rect => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let data = surface.context.getImageData(0, 0, width, height).data;
        let count = 0;
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                if (x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height) {
                    continue;
                }
                let offset = (y * width + x) * 4;
                if (data[offset] !== window.__orig[offset] || data[offset + 1] !== window.__orig[offset + 1]
                    || data[offset + 2] !== window.__orig[offset + 2] || data[offset + 3] !== window.__orig[offset + 3]) {
                    count += 1;
                }
            }
        }
        return count;
    }, rect);
    // Alpha statistics of the layer inside a rectangle: bounding box of alpha > 0, pixels with 0 < alpha < 255,
    // opaque pixels and fully transparent pixels.
    let alphaStats = rect => app(rect => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let data = surface.context.getImageData(0, 0, width, surface.getHeight()).data;
        let result = {x0: 1e9, x1: -1, y0: 1e9, y1: -1, partial: 0, opaque: 0, clear: 0};
        for (let y = rect.y; y < rect.y + rect.height; ++y) {
            for (let x = rect.x; x < rect.x + rect.width; ++x) {
                let alpha = data[(y * width + x) * 4 + 3];
                if (alpha === 0) {
                    result.clear += 1;
                    continue;
                }
                result.x0 = Math.min(result.x0, x);
                result.x1 = Math.max(result.x1, x);
                result.y0 = Math.min(result.y0, y);
                result.y1 = Math.max(result.y1, y);
                if (alpha === 255) {
                    result.opaque += 1;
                } else {
                    result.partial += 1;
                }
            }
        }
        return result;
    }, rect);

    // Expected text geometry (see the header): glyph bounds of the lines from the selection's top left.
    let geometry = (rect, text, fontPoints) => app(({rect, text, fontPoints}) => {
        let context = document.createElement('canvas').getContext('2d');
        let em = fontPoints * 96 / 72;
        context.font = em + 'px "Noto Sans"';
        context.textAlign = 'left';
        let sample = context.measureText('Hg');
        let metrics = context.measureText(text);
        let originX = rect.x + em / 6;
        let baseline = rect.y + sample.fontBoundingBoxAscent;
        return {
            em, baseline,
            left: originX - metrics.actualBoundingBoxLeft, right: originX + metrics.actualBoundingBoxRight,
            upper: baseline - metrics.actualBoundingBoxAscent, lower: baseline + metrics.actualBoundingBoxDescent
        };
    }, {rect, text, fontPoints});

    // The plugin's lighting, written here from the source: weights cos(r + k * 45 degrees), 8 neighbours, center 0.
    let embossModel = (angle, intensityAt, x, y) => {
        let r = angle * 2 * Math.PI / 360;
        let table = [[-1, -1, 1], [0, -1, 2], [1, -1, 3], [-1, 0, 0], [1, 0, 4], [-1, 1, -1], [0, 1, -2], [1, 1, -3]];
        let sum = 0;
        for (let [dx, dy, k] of table) {
            sum += Math.cos(r + k * Math.PI / 4) * intensityAt(x + dx, y + dy);
        }
        // The plugin clamps the result to a byte.
        return Math.min(255, Math.max(0, Math.trunc(sum) + 128));
    };
    // The object fixture as gray intensity of the lighting layer: white, gray 27 at the object's alpha.
    let intensityOfObject = (x, y) => {
        if (x >= SQUARE.x0 && x <= SQUARE.x1 && y >= SQUARE.y0 && y <= SQUARE.y1) {
            return 27;
        }
        if (x === SQUARE.partialX && y >= SQUARE.y0 && y <= SQUARE.y1) {
            return Math.trunc((255 * 127 + 27 * 128) / 255);
        }
        return 255;
    };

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
                (element.querySelector('.text') || element).textContent.trim() === 'Text Formations');
            return entry === undefined ? null : entry.id;
        });
        assert(submenuId !== null, 'the Effects menu has a Text Formations submenu');
        await click('[id="' + submenuId + '"]');
        await page.waitForFunction(() => document.getElementById('menu.effects.creativeTextProEffect') !== null,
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
        let area = content.querySelector('textarea');
        return {
            title: dialog.querySelector('.app-dialog-title strong').textContent,
            text: {value: area.value, maxLength: area.maxLength, tag: area.tagName, disabled: area.disabled},
            numbers: Array.from(content.querySelectorAll('input[type=number]')).map(input => ({
                value: input.value, min: input.min, max: input.max, disabled: input.disabled,
                label: (input.closest('.effect-config-row').querySelector('label') || {textContent: ''}).textContent.trim()
            })),
            selects: Array.from(content.querySelectorAll('select')).map(select => ({
                value: select.value, disabled: select.disabled,
                options: Array.from(select.options).map(option => option.value + '=' + option.textContent)
            })),
            checkboxes: Array.from(content.querySelectorAll('input[type=checkbox]')).map(input => ({
                checked: input.checked, label: input.parentElement.textContent.trim()
            }))
        };
    });
    let openDialog = async () => {
        await openMenu();
        await click('[id="menu.effects.creativeTextProEffect"]');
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
    let setCheckbox = async (index, wanted) => {
        let checked = await page.evaluate(index => document.querySelectorAll(
            '.effect-config-content input[type=checkbox]')[index].checked, index);
        if (checked !== wanted) {
            let box = await page.evaluate(index => {
                let rect = document.querySelectorAll('.effect-config-content input[type=checkbox]')[index]
                    .getBoundingClientRect();
                return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
            }, index);
            await page.mouse.click(box.x, box.y);
        }
        assert(await page.evaluate(index => document.querySelectorAll(
            '.effect-config-content input[type=checkbox]')[index].checked, index) === wanted,
        'checkbox ' + index + ' is ' + wanted);
    };
    // The dialog remembers the last used values, so every run sets every control.
    let configure = async cfg => {
        await setCheckbox(0, cfg.object);
        if (!cfg.object) {
            await page.fill('.effect-config-content textarea', cfg.text);
            await page.selectOption('.effect-config-content select >> nth=0', cfg.font);
            await page.fill('.effect-config-content input[type=number] >> nth=0', String(cfg.fontSize));
        }
        await page.fill('.effect-config-content input[type=number] >> nth=1', String(cfg.blur));
        await page.fill('.effect-config-content input[type=number] >> nth=2', String(cfg.angle));
        await setCheckbox(1, cfg.soft);
        await page.waitForTimeout(250);
    };
    // The selection is set right before the dialog opens: clicking the canvas (closing menus) clears it,
    // and the dialog rasterizes the selection once when it opens.
    let runEffect = async (cfg, name, rect) => {
        await setSelection(rect);
        await openDialog();
        await configure(cfg);
        await shot('dialog-' + name);
        let added = await confirmDialog();
        assert(added === 1, name + ' adds exactly one history entry (got ' + added + ')');
        await shot(name);
    };
    let textBase = {object: false, text: 'H', font: 'Noto Sans', fontSize: 100, blur: 0, angle: -45, soft: false};
    let objectBase = {object: true, blur: 0, angle: -45, soft: false};
    let wide = {x: 100, y: 150, width: 300, height: 200};

    await setImage('gray');

    // 1. Menu: Text Formations > Creative Text Pro, with the prepared icon.
    await setSelection(wide);
    await openMenu();
    let entry = await app(() => {
        let item = document.getElementById('menu.effects.creativeTextProEffect');
        let image = item.querySelector('img.icon');
        return {
            text: (item.querySelector('.text') || item).textContent.trim(),
            src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0
        };
    });
    await shot('menu');
    assert(entry.text === 'Creative Text Pro', 'the entry is named Creative Text Pro (' + entry.text + ')');
    assert(entry.src.endsWith('bb_creative_text_pro_effect.png') && entry.loaded,
        'the prepared icon loads (' + entry.src + ')');
    let outlined = await app(() => document.getElementById('menu.effects.outlinedGradientTextEffect') !== null);
    assert(outlined, 'the Outlined / Gradient text entry is still in the submenu');
    await closeMenus();
    await setSelection(wide);

    // 2. Dialog defaults, ranges and read-only rules (the plugin's property collection).
    let state = await openDialog();
    log('dialog ' + JSON.stringify(state));
    await shot('dialog-defaults');
    assert(state.text.tag === 'TEXTAREA' && state.text.value === 'Enter text here' && state.text.maxLength === 32767,
        'a multi-line text box, default "Enter text here", 32767 characters');
    // Stage 2 appends the Texture list, number sliders and checkboxes after the stage-1 controls.
    assert(state.selects.length >= 1 && state.selects[0].value === 'Arial' && state.selects[0].options[0] === 'Arial=Arial'
        && state.selects[0].options.includes('Noto Sans=Noto Sans'), 'font list defaults to Arial and lists the bundled fonts');
    assert(state.numbers.map(number => number.value + '[' + number.min + '..' + number.max + ']' + number.label).join('|')
        .startsWith('108[10..500]|4[0..50]Lighting - Size / Direction|-45[-180..180]'),
    'font size 10..500 = 108, lighting size 0..50 = 4, light angle -180..180 = -45 (' + JSON.stringify(state.numbers) + ')');
    assert(state.checkboxes.map(box => box.label + ':' + box.checked).join('|')
        .startsWith('Apply to object instead of this text::false|Soft:false'),
    'object checkbox off and Soft off by default (' + JSON.stringify(state.checkboxes) + ')');
    assert(!state.text.disabled && !state.selects[0].disabled && !state.numbers[0].disabled,
        'text, font and size are editable while Apply to object is off');
    await setCheckbox(0, true);
    state = await readDialog();
    assert(state.text.disabled && state.selects[0].disabled && state.numbers[0].disabled
        && !state.numbers[1].disabled && !state.numbers[2].disabled,
    'text, font and size are read-only while Apply to object is on; lighting stays editable');
    await shot('dialog-object');
    await setCheckbox(0, false);
    assert(!(await readDialog()).text.disabled, 'text is editable again when Apply to object is turned off');

    // 3. Cancel after changing values: pixels and history unchanged.
    await page.fill('.effect-config-content textarea', 'CANCEL');
    await page.fill('.effect-config-content input[type=number] >> nth=1', '10');
    await page.waitForTimeout(300);
    let previewStats = await alphaStats(wide);
    assert(previewStats.opaque > 0 && previewStats.clear > 0, 'the live preview draws the text mask before Cancel');
    let before = await historyLength();
    await click('.effect-config-footer button[type=button]');
    await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    assert((await changedCount()) === 0, 'Cancel restores the original pixels');

    // 4. Text mask on the offset selection (100,150) 300x200.
    await runEffect(textBase, 'text', wide);
    let geo = await geometry(wide, 'H', 100);
    let stats = await alphaStats(wide);
    measurements.textGeometry = geo;
    measurements.textAlpha = stats;
    log('text geometry ' + JSON.stringify(geo) + ' alpha ' + JSON.stringify(stats));
    assert(Math.abs(stats.x0 - Math.floor(geo.left)) <= 2 && Math.abs(stats.x1 - Math.ceil(geo.right)) <= 2,
        'text spans the derived glyph width from the selection left + 1/6 em: x ' + stats.x0 + '..' + stats.x1
        + ' vs ' + geo.left.toFixed(1) + '..' + geo.right.toFixed(1));
    assert(Math.abs(stats.y0 - Math.floor(geo.upper)) <= 2 && Math.abs(stats.y1 - Math.ceil(geo.lower)) <= 2,
        'text spans the derived cap height from the selection top + ascent: y ' + stats.y0 + '..' + stats.y1
        + ' vs ' + geo.upper.toFixed(1) + '..' + geo.lower.toFixed(1));
    assert(stats.partial >= 30, 'text edges have translucent pixels (' + stats.partial + ')');
    assert(stats.clear > 0.8 * wide.width * wide.height, 'everything in the selection but the text is transparent ('
        + stats.clear + ' clear pixels)');
    let stemRow = Math.round(geo.baseline) - 20;
    let stemX = Math.floor(geo.left) + 6;
    let stem = await pixel(stemX, stemRow);
    assert(stem[0] === 128 && stem[1] === 128 && stem[2] === 128 && stem[3] === 255,
        'inside the H stem the surface is flat gray 128, opaque: ' + stem);
    let edge = await rowGray(stemRow, Math.floor(geo.left) - 3, Math.floor(geo.left) + 4);
    log('row across the left H edge: ' + edge.map(item => item.gray + '/' + item.alpha).join(' '));
    assert(edge.some(item => item.alpha > 0 && item.gray !== 128), 'the glyph edge carries lighting (not flat 128)');
    assert(await changedOutside(wide) === 0, 'nothing outside the selection changes');
    await undo();
    assert(await changedCount() === 0, 'one undo restores the original image');

    // 5. Selection boundary: the text follows the selection's top left (offset by 60, 40) and stays inside it.
    let moved = {x: 160, y: 190, width: 300, height: 200};
    await runEffect(textBase, 'text-moved', moved);
    let movedStats = await alphaStats(moved);
    measurements.movedAlpha = movedStats;
    assert(Math.abs((movedStats.x0 - stats.x0) - 60) <= 1 && Math.abs((movedStats.y0 - stats.y0) - 40) <= 1,
        'moving the selection by (60, 40) moves the text by the same amount: ' + (movedStats.x0 - stats.x0)
        + ', ' + (movedStats.y0 - stats.y0));
    assert(await changedOutside(moved) === 0, 'nothing outside the moved selection changes');
    await undo();
    // Narrow selection that cuts the glyph: the part outside is untouched (still the original gray).
    let narrow = {x: 100, y: 150, width: Math.floor(geo.left - 100) + 12, height: 200};
    await runEffect(textBase, 'text-clipped', narrow);
    let clippedStats = await alphaStats(narrow);
    assert(clippedStats.opaque > 0 && await changedOutside(narrow) === 0,
        'a selection cutting the glyph keeps only its part and leaves the outside unchanged (opaque '
        + clippedStats.opaque + ')');
    let beyond = await pixel(narrow.x + narrow.width + 30, stemRow);
    assert(beyond[0] === 200 && beyond[3] === 255, 'beyond the clipped selection the original gray remains: ' + beyond);
    await undo();
    assert(await changedCount() === 0, 'undo restores the original after the clipped run');

    // 6. Object mode: exact lighting on the square, alpha kept from the source.
    await setImage('object');
    await runEffect(objectBase, 'object', wide);
    let rowY = 250;
    let sampleXs = [SQUARE.x0, SQUARE.x0 + 1, 200, SQUARE.x1, SQUARE.partialX];
    let observed = {};
    for (let x of sampleXs) {
        let value = await pixel(x, rowY);
        observed[x] = value;
        let expected = embossModel(-45, intensityOfObject, x, rowY);
        assert(Math.abs(value[0] - expected) <= 2 && value[0] === value[1] && value[1] === value[2],
            'object pixel (' + x + ',' + rowY + ') gray ' + value[0] + ' matches the derived emboss ' + expected);
    }
    let corner = await pixel(SQUARE.x0, SQUARE.y0);
    let cornerExpected = embossModel(-45, intensityOfObject, SQUARE.x0, SQUARE.y0);
    assert(Math.abs(corner[0] - cornerExpected) <= 2, 'object corner gray ' + corner[0] + ' vs derived ' + cornerExpected);
    measurements.objectSamples = observed;
    measurements.objectCorner = {observed: corner, expected: cornerExpected};
    assert((await pixel(200, 250))[0] === 128 && (await pixel(200, 250))[3] === 255,
        'the object interior is flat 128 and opaque');
    let partial = await pixel(SQUARE.partialX, rowY);
    assert(partial[3] === 128, 'the translucent object pixel keeps the source alpha 128 (' + partial[3] + ')');
    assert((await pixel(120, 250))[3] === 0, 'transparent source pixels inside the selection stay transparent');
    assert(await changedOutside(wide) === 0, 'nothing outside the selection changes in object mode');
    let edgeSharp = (await rowGray(rowY, SQUARE.x0, SQUARE.x0 + 12)).filter(item => item.alpha === 255 && item.gray !== 128).length;
    measurements.sharpEdgeInside = edgeSharp;
    assert(edgeSharp === 1, 'with lighting size 0 only the edge pixel is shaded (' + edgeSharp + ')');
    let sharpRow = (await rowGray(rowY, SQUARE.x0, SQUARE.x0 + 12)).map(item => item.gray);
    await undo();
    assert(await changedCount() === 0, 'one undo restores the object fixture');

    // 7. Light angle: 135 = -45 + 180, every weight negates, so the deviation from 128 flips sign.
    await runEffect({...objectBase, angle: 135}, 'object-angle', wide);
    let flipped = await pixel(SQUARE.x0, rowY);
    let edgeValue = observed[SQUARE.x0];
    measurements.angleFlip = {minus45: edgeValue[0], plus135: flipped[0]};
    assert(edgeValue[0] !== 128 && Math.abs((edgeValue[0] - 128) + (flipped[0] - 128)) <= 1,
        'changing the light angle by 180 flips the edge shading: ' + edgeValue[0] + ' -> ' + flipped[0]);
    let flippedModel = embossModel(135, intensityOfObject, SQUARE.x0, rowY);
    assert(Math.abs(flipped[0] - flippedModel) <= 2, 'the 135 degree result matches the derived emboss ' + flippedModel);
    await shot('object-angle-135');
    await undo();

    // 8. Lighting size (disc blur) and Soft (Gaussian): the edge ramp widens inside the object.
    await runEffect({...objectBase, blur: 4}, 'object-blur', wide);
    let discRow = await rowGray(rowY, SQUARE.x0, SQUARE.x0 + 16);
    let discShaded = discRow.filter(item => item.gray !== 128).length;
    measurements.discRow = discRow.map(item => item.gray);
    assert(discShaded >= 4 && discShaded <= 7, 'blur 4 widens the edge ramp to ' + discShaded + ' shaded pixels');
    assert(discRow.slice(0, 13).some((item, index) => item.gray !== sharpRow[index]),
        'blur changes the edge profile (' + sharpRow.join(',') + ' -> ' + discRow.slice(0, 13).map(item => item.gray).join(',') + ')');
    await undo();
    await runEffect({...objectBase, blur: 4, soft: true}, 'object-soft', wide);
    let softRow = await rowGray(rowY, SQUARE.x0, SQUARE.x0 + 16);
    let softShaded = softRow.filter(item => item.gray !== 128).length;
    measurements.softRow = softRow.map(item => item.gray);
    assert(softShaded >= 3, 'Soft (Gaussian) at lighting size 4 also widens the ramp (' + softShaded + ' shaded pixels)');
    assert(softRow.some((item, index) => item.gray !== discRow[index].gray), 'Soft differs from the disc blur profile');
    await undo();
    assert(await changedCount() === 0, 'every run undoes cleanly back to the original');

    fs.mkdirSync('build/bb-creative-text-base-001', {recursive: true});
    fs.writeFileSync('build/bb-creative-text-base-001/measurements.json', JSON.stringify(measurements, null, 2));
    log('done');
};
