// bb-dimensions-001: Effects > Render > Dimensions (after BoltBait's Dimensions plugin).
// Level: real mouse clicks on Effects, the Render submenu, the entry, the checkboxes and OK / Cancel;
// number and text inputs are filled with page.fill (fires input events). The native color picker cannot
// be driven by clicks, so the color is set by assigning the input value and dispatching an input event.
// Pixels, history and selections go through the app API (page.evaluate).
// Expected points are derived here from the plugin's rules, independent of the production code:
//   endpoint pixel = round-half-even((v + 1) / 2 * extent) + origin (selection bounds, or the image);
//   arrow head: triangle with its tip on the endpoint and body 3 line widths along the line, 6 wide;
//   tick bar: one line width wide, from 3 line widths before the tip across to 6 line widths after it,
//   in the head's frame (start: outside the tip, end: beyond the tip too, see below);
//   line: line width wide between the endpoints; label: centered on the whole-pixel midpoint.
module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    log('document ' + size.width + 'x' + size.height);
    assert(size.width >= 600 && size.height >= 500, 'blank document is large enough for the probe');

    // Opaque image whose channels all stay in 120..219, so pure red (255,0,0) never occurs naturally.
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
                image.data[offset] = (x * 31 + y * 17) % 100 + 120;
                image.data[offset + 1] = ((x * 7) ^ (y * 5)) % 100 + 120;
                image.data[offset + 2] = (x * 3 + y * 29) % 100 + 120;
                image.data[offset + 3] = 255;
            }
        }
        surface.context.putImageData(image, 0, 0);
        layer.invalidate();
        window.__orig = new Uint8ClampedArray(surface.context.getImageData(0, 0, width, height).data);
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
    let original = (x, y) => app(({x, y}) => {
        let width = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface().getWidth();
        return Array.from(window.__orig.slice((y * width + x) * 4, (y * width + x) * 4 + 4));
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
    // Number of changed pixels outside the half-open rectangle.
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
                for (let channel = 0; channel < 4; ++channel) {
                    if (data[offset + channel] !== window.__orig[offset + channel]) {
                        count += 1;
                        break;
                    }
                }
            }
        }
        return count;
    }, rect);
    // Number of pixels in the inclusive box that differ from the original image.
    let redInBox = box => app(box => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let data = surface.context.getImageData(box.x0, box.y0, box.x1 - box.x0 + 1, box.y1 - box.y0 + 1).data;
        let boxWidth = box.x1 - box.x0 + 1;
        let count = 0;
        for (let offset = 0; offset < data.length; offset += 4) {
            let pixel = offset / 4;
            let origin = ((box.y0 + Math.floor(pixel / boxWidth)) * width + box.x0 + pixel % boxWidth) * 4;
            if (data[offset] !== window.__orig[origin] || data[offset + 1] !== window.__orig[origin + 1]
                || data[offset + 2] !== window.__orig[origin + 2]) {
                count += 1;
            }
        }
        return count;
    }, box);

    let center = async selector => page.evaluate(selector => {
        let rect = document.querySelector(selector).getBoundingClientRect();
        return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
    }, selector);
    let click = async selector => {
        let box = await center(selector);
        await page.mouse.click(box.x, box.y);
    };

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
        await page.waitForFunction(() => document.getElementById('menu.effects.dimensionsEffect') !== null,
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
            numbers: Array.from(content.querySelectorAll('input[type=number]')).map(input => ({
                value: input.value, min: input.min, max: input.max, step: input.step,
                label: input.closest('.effect-config-row').querySelector('label').textContent.trim()
            })),
            colors: Array.from(content.querySelectorAll('input[type=color]')).map(input => input.value),
            texts: Array.from(content.querySelectorAll('input[type=text]')).map(input => ({
                value: input.value, maxLength: input.maxLength,
                label: input.closest('.effect-config-row').querySelector('span').textContent.trim()
            })),
            checkboxes: Array.from(content.querySelectorAll('input[type=checkbox]')).map(input => ({
                checked: input.checked, label: input.parentElement.textContent.trim()
            }))
        };
    });
    let openDialog = async () => {
        await openRenderMenu();
        await click('[id="menu.effects.dimensionsEffect"]');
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
    let setNumber = (index, value) => page.fill('.effect-config-content input[type=number] >> nth=' + index, String(value));
    let setColor = value => app(value => {
        let input = document.querySelector('.effect-config-content input[type=color]');
        input.value = value;
        input.dispatchEvent(new Event('input', {bubbles: true}));
    }, value);
    let setCheckbox = async (index, wanted) => {
        let selector = '.effect-config-content input[type=checkbox] >> nth=' + index;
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
        'checkbox ' + index + ' is ' + wanted + ' (' + selector + ')');
    };

    // The dialog remembers the last used values, so every run sets all controls.
    let configure = async cfg => {
        await setNumber(0, cfg.startX);
        await setNumber(1, cfg.startY);
        await setNumber(2, cfg.endX);
        await setNumber(3, cfg.endY);
        await setNumber(4, cfg.lineWidth);
        await setColor('#ff0000');
        await page.fill('.effect-config-content input[type=text]', cfg.label);
        await setCheckbox(0, cfg.rotate);
        await setCheckbox(1, cfg.ticks);
        await page.waitForTimeout(250);
        let state = await readDialog();
        let wanted = [cfg.startX, cfg.startY, cfg.endX, cfg.endY, cfg.lineWidth].join('|');
        assert(state.numbers.map(number => number.value).join('|') === wanted, 'dialog shows ' + wanted);
        assert(state.texts[0].value === cfg.label, 'dialog label is "' + cfg.label + '"');
    };
    let runEffect = async (cfg, name) => {
        await openDialog();
        await configure(cfg);
        await shot('dialog-' + name);
        let added = await confirmDialog();
        assert(added === 1, name + ' adds exactly one history entry (got ' + added + ')');
        await shot(name);
    };

    let isRed = value => value[0] === 255 && value[1] === 0 && value[2] === 0 && value[3] === 255;
    let isOriginal = async (x, y) => (await pixel(x, y)).join() === (await original(x, y)).join();
    let expectRed = async (x, y, what) => assert(isRed(await pixel(x, y)), what + ' is red at (' + x + ',' + y + '), got ' + (await pixel(x, y)).join());
    let expectKept = async (x, y, what) => assert(await isOriginal(x, y), what + ' is unchanged at (' + x + ',' + y + ')');
    let roundHalfEven = value => {
        let floor = Math.floor(value);
        let fraction = value - floor;
        if (fraction !== 0.5) {
            return Math.round(value);
        }
        return floor % 2 === 0 ? floor : floor + 1;
    };

    // 1. Menu: Dimensions sits in Effects > Render with the prepared icon.
    await openRenderMenu();
    let entries = await app(() => {
        let entry = document.getElementById('menu.effects.dimensionsEffect');
        return Array.from(entry.parentElement.children).map(child => (child.querySelector('.text') || child).textContent.trim());
    });
    log('Render submenu: ' + entries.join(' | '));
    assert(entries.includes('Dimensions'), 'Effects > Render lists Dimensions');
    assert(entries.includes('Clouds') && entries.includes('Grid / Checkerboard') && entries.includes('Polygon / Stars'),
        'the other Render entries are still listed');
    let icon = await app(() => {
        let image = document.getElementById('menu.effects.dimensionsEffect').querySelector('img.icon');
        return {src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0};
    });
    assert(icon.src.endsWith('bb_dimensions_effect.png') && icon.loaded, 'the menu icon loads (' + icon.src + ')');
    await shot('render-submenu');
    await closeMenus();

    // 2. Dialog layout and defaults, from the real dialog.
    let dialog = await openDialog();
    log('dialog: ' + JSON.stringify(dialog));
    assert(dialog.title === 'Dimensions', 'the dialog title is the effect name');
    let labels = dialog.numbers.map(number => number.label).join('|');
    assert(labels === 'Start Position X|Start Position Y|End Position X|End Position Y|Line Width',
        'number controls are the two positions and Line Width (got ' + labels + ')');
    let [startX, startY, endX, endY, lineWidth] = dialog.numbers;
    assert(startX.value === '-0.9' && startX.min === '-1' && startX.max === '1', 'Start X is -1..1, default -0.9');
    assert(startY.value === '0' && startY.min === '-1' && startY.max === '1', 'Start Y is -1..1, default 0');
    assert(endX.value === '0.9' && endX.min === '-1' && endX.max === '1', 'End X is -1..1, default 0.9');
    assert(endY.value === '0' && endY.min === '-1' && endY.max === '1', 'End Y is -1..1, default 0');
    assert(lineWidth.value === '3' && lineWidth.min === '1' && lineWidth.max === '100', 'Line Width is 1..100, default 3');
    assert(dialog.colors.length === 1, 'there is one color control');
    assert(dialog.texts.length === 1 && dialog.texts[0].label === 'Label' && dialog.texts[0].value === ''
        && dialog.texts[0].maxLength === 255, 'Label is an empty text field limited to 255 characters');
    assert(dialog.checkboxes.map(box => box.label + ':' + box.checked).join('|') === 'Rotate Label:true|Ticks:true',
        'Rotate Label and Ticks are present and checked by default');
    await shot('dialog-defaults');

    // Cancel after changing values: pixels and history unchanged.
    await setNumber(4, 9);
    await setColor('#ff0000');
    await page.fill('.effect-config-content input[type=text]', 'cancelled');
    await page.waitForTimeout(250);
    let before = await historyLength();
    await click('.effect-config-footer button[type=button]');
    await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    assert((await changedCount()) === 0, 'Cancel restores the original pixels');

    // 3. Whole image, horizontal, width 4, ticks on, no label. W=800, H=600 is not assumed:
    // the endpoints come from the plugin's rule.
    let ex = (fraction, extent) => roundHalfEven((fraction + 1) / 2 * extent);
    await runEffect({startX: -0.5, startY: 0, endX: 0.5, endY: 0, lineWidth: 4, label: '', rotate: true, ticks: true}, 'horizontal');
    let x1 = ex(-0.5, size.width);
    let y1 = ex(0, size.height);
    let x2 = ex(0.5, size.width);
    log('horizontal endpoints (' + x1 + ',' + y1 + ') -> (' + x2 + ',' + y1 + ')');
    // Line: rows y-2..y+1 (width 4 centered on y), between the heads.
    let mid = Math.trunc((x1 + x2) / 2);
    for (let row of [y1 - 2, y1 - 1, y1, y1 + 1]) {
        await expectRed(mid, row, 'line row ' + row);
    }
    await expectKept(mid, y1 - 3, 'above the line');
    await expectKept(mid, y1 + 2, 'below the line');
    // Start head: tip at (x1, y1), triangle to x1 + 12, half-width 12 at its base.
    await expectRed(x1 + 7, y1 + 5, 'start head inside');
    await expectRed(x1 + 7, y1 - 6, 'start head inside (above)');
    await expectRed(x1 + 10, y1 + 8, 'start head near the base corner');
    await expectKept(x1 + 3, y1 + 8, 'outside the start head edge');
    // End head: tip at (x2, y1), triangle to x2 - 12.
    await expectRed(x2 - 8, y1 + 5, 'end head inside');
    await expectRed(x2 - 8, y1 - 6, 'end head inside (above)');
    await expectKept(x2 - 4, y1 + 8, 'outside the end head edge');
    // Ticks: bar 4 wide, y from y1 - 12 to y1 + 24 (3 and 6 line widths), start left of the tip, end right of it.
    for (let [tx, label] of [[x1 - 2, 'start tick'], [x2 + 1, 'end tick']]) {
        await expectRed(tx, y1 - 10, label + ' top');
        await expectRed(tx, y1 + 22, label + ' bottom');
        await expectKept(tx, y1 - 14, label + ' above its top');
        await expectKept(tx, y1 + 26, label + ' below its bottom');
    }
    await expectKept(x1 - 6, y1, 'left of the start tick');
    await expectKept(x2 + 6, y1, 'right of the end tick');
    await shot('horizontal-result');
    await undo();
    assert((await changedCount()) === 0, 'undo restores the original pixels');

    // 4. Ticks off: same geometry without the bars.
    await runEffect({startX: -0.5, startY: 0, endX: 0.5, endY: 0, lineWidth: 4, label: '', rotate: true, ticks: false}, 'no-ticks');
    await expectRed(mid, y1, 'line');
    await expectRed(x1 + 7, y1 + 5, 'start head');
    await expectKept(x1 - 2, y1 - 10, 'start tick absent');
    await expectKept(x2 + 1, y1 + 22, 'end tick absent');
    await undo();

    // 5. Diagonal, reversed order (start lower right): the line, the heads and the rotation follow
    // the direction (400, 300) -> unit (0.8, 0.6) from the start to the end.
    for (let reversed of [false, true]) {
        let cfg = reversed
            ? {startX: 0.5, startY: 0.5, endX: -0.5, endY: -0.5}
            : {startX: -0.5, startY: -0.5, endX: 0.5, endY: 0.5};
        await runEffect({...cfg, lineWidth: 4, label: '', rotate: true, ticks: false}, reversed ? 'diagonal-reversed' : 'diagonal');
        // Plugin endpoints and direction, derived independently.
        let sx = ex(cfg.startX, size.width);
        let sy = ex(cfg.startY, size.height);
        let tx = ex(cfg.endX, size.width);
        let ty = ex(cfg.endY, size.height);
        let length = Math.hypot(tx - sx, ty - sy);
        let ux = (tx - sx) / length;
        let uy = (ty - sy) / length;
        let at = (along, across) => [Math.floor(sx + ux * along - uy * across), Math.floor(sy + uy * along + ux * across)];
        for (let along of [60, length / 2, length - 60]) {
            let [px, py] = at(along, 0);
            await expectRed(px, py, 'diagonal line at ' + Math.round(along));
            [px, py] = at(along, 0.4);
            await expectRed(px, py, 'diagonal line, 0.4 px off the axis, at ' + Math.round(along));
            [px, py] = at(along, 6);
            await expectKept(px, py, 'diagonal line, 6 px off the axis, at ' + Math.round(along));
        }
        // Heads: body runs 12 px from each tip along the line, 12 px each side at the base.
        for (let [tipAlong, sign, label] of [[0, 1, 'start head'], [length, -1, 'end head']]) {
            let [px, py] = at(tipAlong + sign * 6, 2);
            await expectRed(px, py, label + ' inside (6 along, 2 across)');
            [px, py] = at(tipAlong + sign * 10, -6);
            await expectRed(px, py, label + ' inside (10 along, -6 across)');
            [px, py] = at(tipAlong + sign * 4, 9);
            await expectKept(px, py, label + ' outside (4 along, 9 across)');
            [px, py] = at(tipAlong - sign * 4, 0);
            await expectKept(px, py, label + ' beyond the tip');
        }
        await undo();
        assert((await changedCount()) === 0, 'undo restores the original pixels after the diagonal');
    }

    // 6. Label: drawn at the midpoint, cuts the line around the text, rotates with the line.
    let labelBox = {x0: 390, y0: 290, x1: 410, y1: 297};
    let horizontalLabel = {startX: -0.5, startY: 0, endX: 0.5, endY: 0, lineWidth: 4, rotate: true, ticks: false};
    assert(size.width === 800 && size.height === 600, 'label boxes assume an 800x600 document');
    await runEffect({...horizontalLabel, label: '88'}, 'label');
    let textPixels = await redInBox(labelBox);
    log('label glyph pixels above the line: ' + textPixels);
    assert(textPixels > 10, 'the label glyphs are drawn above the line row around the midpoint (' + textPixels + ')');
    await expectRed(300, 300, 'line far from the label');
    await expectKept(412, 300, 'line cut by the label halo');
    await expectRed(425, 300, 'line beyond the halo');
    await undo();

    // Rotate Label on a vertical line: the glyphs run along the line, so the box to the right of the
    // text's unrotated extent stays empty; with Rotate Label off the text stays horizontal and fills it.
    let right = {x0: 407, y0: 294, x1: 409, y1: 305};
    let vertical = {startX: 0, startY: -0.5, endX: 0, endY: 0.5, lineWidth: 4, ticks: false};
    await runEffect({...vertical, label: '88', rotate: false}, 'label-upright');
    let upright = await redInBox(right);
    await undo();
    await runEffect({...vertical, label: '88', rotate: true}, 'label-rotated');
    let rotated = await redInBox(right);
    log('right-of-label box: upright ' + upright + ', rotated ' + rotated);
    assert(upright > 0 && rotated === 0, 'Rotate Label turns the text along the line (upright ' + upright + ', rotated ' + rotated + ')');
    await expectRed(400, 200, 'vertical line away from the label');
    await undo();
    assert((await changedCount()) === 0, 'undo restores the original pixels after the labels');

    // 7. Offset selection: endpoints follow the selection bounds with half-even rounding, and nothing
    // outside the selection changes. Rect 53,41 202x117: (-0.5 + 1) / 2 * 202 = 50.5 -> 50 (half up
    // would be 51); (0 + 1) / 2 * 117 = 58.5 -> 58 (half up 59).
    let rect = {x: 53, y: 41, width: 202, height: 117};
    await setSelection(rect);
    await runEffect({startX: -0.5, startY: 0, endX: 0.5, endY: 0, lineWidth: 2, label: '', rotate: true, ticks: true}, 'selection');
    let sx = rect.x + roundHalfEven(0.25 * rect.width);
    let sy = rect.y + roundHalfEven(0.5 * rect.height);
    assert(sx === 103 && sy === 99, 'derived start pixel is (103, 99) (got ' + sx + ',' + sy + ')');
    // Width 2: line rows sy-1 and sy; the start tick covers x sx-2..sx-1 from sy-6 to sy+12.
    await expectRed(150, sy - 1, 'line row above the center');
    await expectRed(150, sy, 'line row at the center');
    await expectKept(150, sy + 1, 'line row below (half-up rounding would be red)');
    await expectKept(150, sy - 2, 'above the line');
    await expectRed(sx - 2, sy - 4, 'start tick (left column)');
    await expectRed(sx - 1, sy - 4, 'start tick (right column)');
    await expectKept(sx, sy - 4, 'column at the tip (half-up rounding would be tick)');
    await expectKept(sx - 3, sy - 4, 'left of the start tick');
    let outside = await changedOutside(rect);
    let changed = await changedCount();
    log('selection: changed ' + changed + ', outside ' + outside);
    assert(changed > 50 && outside === 0, 'only pixels inside the selection changed (' + outside + ' outside)');
    await shot('selection-result');
    await undo();
    assert((await changedCount()) === 0, 'undo restores the original pixels after the selection run');

    // 8. Selection boundary: endpoints on the selection edges. The start tick and the end tick lie
    // outside the rectangle and are cut at its boundary; the heads inside are drawn.
    await runEffect({startX: -1, startY: 0, endX: 1, endY: 0, lineWidth: 4, label: '', rotate: true, ticks: true}, 'boundary');
    let bx1 = rect.x;
    let bx2 = rect.x + rect.width;
    let by = rect.y + roundHalfEven(0.5 * rect.height);
    assert(bx1 === 53 && bx2 === 255 && by === 99, 'derived boundary endpoints (53,99) and (255,99)');
    await expectRed(bx1 + 6, by + 3, 'start head inside the selection');
    await expectRed(bx2 - 7, by + 3, 'end head inside the selection');
    await expectKept(bx1 - 2, by - 8, 'start tick left of the selection');
    await expectKept(bx2 + 1, by - 8, 'end tick right of the selection');
    await expectKept(bx1 - 1, by, 'pixel just left of the selection');
    await expectKept(bx2, by, 'pixel just right of the selection');
    outside = await changedOutside(rect);
    log('boundary: outside ' + outside);
    assert(outside === 0, 'nothing outside the selection changed (' + outside + ')');
    assert((await changedCount()) > 50, 'the boundary run changed pixels inside');
    await undo();
    assert((await changedCount()) === 0, 'undo restores the original pixels after the boundary run');
    await setSelection(null);

    log('history length ' + (await historyLength()));
};
