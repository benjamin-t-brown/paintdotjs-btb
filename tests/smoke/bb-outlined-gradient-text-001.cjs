// bb-outlined-gradient-text-001: Effects > Text Formations > Outlined / Gradient text (after BoltBait's
// Outlined / Gradient text plugin v4.6, OutlinedGradientTextEffectPlugin.cs).
// Level: real mouse clicks on Effects, the Text Formations submenu, the entry and OK / Cancel; the text
// area, number, color and list controls are driven with page.fill / page.selectOption (real input events)
// and the checkboxes by mouse clicks. Pixels, history and selections are read or set through the app API.
// Fixed-font fixture: the bundled "Noto Sans" (regular, loaded through document.fonts before use) drawing "HI"
// at 100 pt (em 133.33 px) on a flat gray image, so every ink pixel is the effect's. Expected values are
// derived here from the plugin source, not from production code:
//   - text center = C# Math.Round(0.5 * size + origin) of the selection bounds, each line centered on it,
//     the block of lines centered vertically (line pitch = font ascent + descent, baseline = top + ascent);
//   - outline = a pen of the Outline width centered on the glyph edge, so (width / 2) px show outside the
//     fill; the fill covers the inside half, which leaves the fill color exact inside the stems;
//   - gradient rectangle = path bounds (X - 1, Y - 1, (int)W + 4, (int)H + 4), colors
//     Vertical: t = v, Horizontal: t = u, ForwardDiagonal: t = (u + v) / 2, BackwardDiagonal:
//     t = ((1 - u) + v) / 2 with u, v the pixel-center position across / down that rectangle;
//   - the text is clipped to the selection; nothing outside it changes.
module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    assert(size.width === 800 && size.height === 600, 'blank document is 800x600 (the fixtures assume it)');
    const BG = [200, 200, 200];

    let fontReady = await app(async () => {
        await document.fonts.load('133px "Noto Sans"');
        return document.fonts.check('133px "Noto Sans"');
    });
    assert(fontReady === true, 'the bundled Noto Sans font is loaded for the fixture');

    await app(bg => {
        let workspace = window.app.getActiveDocumentWorkspace();
        let layer = workspace.getActiveLayer();
        let surface = layer.getSurface();
        let image = new ImageData(surface.getWidth(), surface.getHeight());
        for (let offset = 0; offset < image.data.length; offset += 4) {
            image.data[offset] = bg[0];
            image.data[offset + 1] = bg[1];
            image.data[offset + 2] = bg[2];
            image.data[offset + 3] = 255;
        }
        surface.context.putImageData(image, 0, 0);
        layer.invalidate();
        window.__orig = new Uint8ClampedArray(surface.context.getImageData(0, 0, image.width, image.height).data);
    }, BG);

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
    let snapshot = () => app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        window.__snap = new Uint8ClampedArray(
            surface.context.getImageData(0, 0, surface.getWidth(), surface.getHeight()).data);
    });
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
    // Pixels inside the rectangle that differ from the snapshot taken with snapshot().
    let differFromSnapshot = rect => app(rect => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let data = surface.context.getImageData(0, 0, width, surface.getHeight()).data;
        let count = 0;
        let inside = 0;
        for (let y = rect.y; y < rect.y + rect.height; ++y) {
            for (let x = rect.x; x < rect.x + rect.width; ++x) {
                let offset = (y * width + x) * 4;
                if (data[offset] !== window.__orig[offset] || data[offset + 1] !== window.__orig[offset + 1]
                    || data[offset + 2] !== window.__orig[offset + 2]) {
                    inside += 1;
                }
                for (let channel = 0; channel < 4; ++channel) {
                    if (data[offset + channel] !== window.__snap[offset + channel]) {
                        count += 1;
                        break;
                    }
                }
            }
        }
        return {different: count, inked: inside};
    }, rect);
    // Bounding box and count of pixels that differ from the flat background by more than 40 in some channel.
    let inkBox = () => app(bg => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let data = surface.context.getImageData(0, 0, width, height).data;
        let result = {count: 0, x0: 1e9, x1: -1, y0: 1e9, y1: -1, partial: 0};
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let offset = (y * width + x) * 4;
                let difference = Math.max(Math.abs(data[offset] - bg[0]), Math.abs(data[offset + 1] - bg[1]),
                    Math.abs(data[offset + 2] - bg[2]));
                if (difference > 40) {
                    result.count += 1;
                    result.x0 = Math.min(result.x0, x);
                    result.x1 = Math.max(result.x1, x);
                    result.y0 = Math.min(result.y0, y);
                    result.y1 = Math.max(result.y1, y);
                }
            }
        }
        return result;
    }, BG);
    // Pixels that are neither the background nor one of the given pure colors: anti-aliased edge pixels.
    let edgePixels = pure => app(({bg, pure}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(0, 0, surface.getWidth(), surface.getHeight()).data;
        let isColor = (offset, color) => data[offset] === color[0] && data[offset + 1] === color[1]
            && data[offset + 2] === color[2];
        let count = 0;
        for (let offset = 0; offset < data.length; offset += 4) {
            if (!isColor(offset, bg) && !pure.some(color => isColor(offset, color))) {
                count += 1;
            }
        }
        return count;
    }, {bg: BG, pure: pure});

    // Expected text geometry (see the header): center, line baselines and the glyph bounds of the lines.
    let geometry = (rect, lines, fontPoints) => app(({rect, lines, fontPoints}) => {
        let roundEven = value => {
            let floor = Math.floor(value);
            let fraction = value - floor;
            return fraction < 0.5 ? floor : fraction > 0.5 ? floor + 1 : (floor % 2 === 0 ? floor : floor + 1);
        };
        let context = document.createElement('canvas').getContext('2d');
        let em = fontPoints * 96 / 72;
        context.font = em + 'px "Noto Sans"';
        context.textAlign = 'center';
        let sample = context.measureText('Hg');
        let pitch = sample.fontBoundingBoxAscent + sample.fontBoundingBoxDescent;
        let cx = roundEven(0.5 * rect.width + rect.x);
        let cy = roundEven(0.5 * rect.height + rect.y);
        let top = cy - pitch * lines.length / 2;
        let left = 1e9;
        let right = -1e9;
        let upper = 1e9;
        let lower = -1e9;
        let baselines = [];
        lines.forEach((line, index) => {
            let baseline = top + index * pitch + sample.fontBoundingBoxAscent;
            let metrics = context.measureText(line);
            baselines.push(baseline);
            left = Math.min(left, cx - metrics.actualBoundingBoxLeft);
            right = Math.max(right, cx + metrics.actualBoundingBoxRight);
            upper = Math.min(upper, baseline - metrics.actualBoundingBoxAscent);
            lower = Math.max(lower, baseline + metrics.actualBoundingBoxDescent);
        });
        return {em, pitch, cx, cy, baselines, left, right, upper, lower};
    }, {rect, lines, fontPoints});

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
        await page.waitForFunction(() => document.getElementById('menu.effects.outlinedGradientTextEffect') !== null,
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
        let rowLabel = element => {
            let label = element.closest('.effect-config-row').querySelector('label, span');
            return label === null ? '' : label.textContent.trim();
        };
        return {
            title: dialog.querySelector('.app-dialog-title strong').textContent,
            text: {value: area.value, maxLength: area.maxLength, tag: area.tagName},
            numbers: Array.from(content.querySelectorAll('input[type=number]')).map(input => ({
                value: input.value, min: input.min, max: input.max,
                label: (input.closest('.effect-config-row').querySelector('label') || {textContent: ''}).textContent.trim()
            })),
            selects: Array.from(content.querySelectorAll('select')).map(select => ({
                value: select.value,
                options: Array.from(select.options).map(option => option.value + '=' + option.textContent)
            })),
            checkboxes: Array.from(content.querySelectorAll('input[type=checkbox]')).map(input => ({
                checked: input.checked, label: input.parentElement.textContent.trim()
            })),
            colors: Array.from(content.querySelectorAll('input[type=color]')).map(input => ({
                value: input.value, disabled: input.disabled, label: rowLabel(input)
            }))
        };
    });
    let openDialog = async () => {
        await openMenu();
        await click('[id="menu.effects.outlinedGradientTextEffect"]');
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
        await page.fill('.effect-config-content textarea', cfg.text);
        await page.selectOption('.effect-config-content select >> nth=0', cfg.font);
        await setCheckbox(0, cfg.bold);
        await setCheckbox(1, cfg.italic);
        await page.fill('.effect-config-content input[type=number] >> nth=0', String(cfg.fontSize));
        await page.fill('.effect-config-content input[type=number] >> nth=1', String(cfg.outline));
        await page.fill('.effect-config-content input[type=color] >> nth=0', cfg.outlineColor);
        if (cfg.secondary !== undefined) {
            // The secondary color is read-only for a Solid Fill: switch away, set it, switch back.
            await page.selectOption('.effect-config-content select >> nth=1', 'vertical');
            await page.fill('.effect-config-content input[type=color] >> nth=2', cfg.secondary);
        }
        await page.selectOption('.effect-config-content select >> nth=1', cfg.fill);
        await page.fill('.effect-config-content input[type=color] >> nth=1', cfg.fillColor);
        if (cfg.fill !== 'solid') {
            await page.fill('.effect-config-content input[type=color] >> nth=2', cfg.secondaryFillColor);
        }
        await page.waitForTimeout(250);
    };
    // The selection is set right before the dialog opens: clicking the canvas (closing menus) clears it,
    // and the dialog rasterizes the selection once when it opens.
    let runEffect = async (cfg, name, rect = wide) => {
        await setSelection(rect);
        await openDialog();
        await configure(cfg);
        await shot('dialog-' + name);
        let added = await confirmDialog();
        assert(added === 1, name + ' adds exactly one history entry (got ' + added + ')');
        await shot(name);
    };
    let base = {text: 'HI', font: 'Noto Sans', bold: false, italic: false, fontSize: 100, outline: 0,
        outlineColor: '#000000', fill: 'solid', fillColor: '#0000ff'};
    let near = (actual, expected, tolerance) => expected.every((channel, index) => Math.abs(actual[index] - channel) <= tolerance);
    let lerp = (from, to, t) => from.map((channel, index) => Math.round(channel + (to[index] - channel) * Math.min(1, Math.max(0, t))));

    // 1. Menu: Text Formations > Outlined / Gradient text, with the prepared icon.
    let wide = {x: 100, y: 150, width: 300, height: 200};
    await setSelection(wide);
    await openMenu();
    let entries = await app(() => {
        let submenu = Array.from(document.querySelectorAll('.drop-entry.submenu-entry')).find(element =>
            (element.querySelector('.text') || element).textContent.trim() === 'Text Formations');
        let entry = document.getElementById('menu.effects.outlinedGradientTextEffect');
        let image = entry.querySelector('img.icon');
        return {
            text: (entry.querySelector('.text') || entry).textContent.trim(),
            src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0,
            submenuText: submenu.textContent.trim()
        };
    });
    await shot('menu');
    assert(entries.text === 'Outlined / Gradient text', 'the entry is named Outlined / Gradient text (' + entries.text + ')');
    assert(entries.src.endsWith('bb_outlined_gradient_text_effect.png') && entries.loaded,
        'the prepared icon loads (' + entries.src + ')');
    await closeMenus();
    await setSelection(wide);

    // 2. Dialog defaults, choices and ranges (the plugin's property collection).
    let palette = await app(() => {
        let colors = FormRegistry.get('colorsForm');
        let hex = color => '#' + [color.red, color.green, color.blue].map(value => value.toString(16).padStart(2, '0')).join('');
        return {primary: hex(colors.mainColor), secondary: hex(colors.secondaryColor)};
    });
    let state = await openDialog();
    log('dialog ' + JSON.stringify(state));
    await shot('dialog-defaults');
    assert(state.text.tag === 'TEXTAREA' && state.text.value === 'Enter text here' && state.text.maxLength === 32767,
        'a multi-line text box, default "Enter text here", 32767 characters');
    assert(state.selects[0].value === 'Arial' && state.selects[0].options[0] === 'Arial=Arial'
        && state.selects[0].options.includes('Noto Sans=Noto Sans'), 'font list defaults to Arial and lists the bundled fonts');
    assert(state.checkboxes.map(box => box.label + ':' + box.checked).join('|') === 'Bold:true|Italics:false',
        'Bold on and Italics off by default');
    assert(state.numbers.map(number => number.value + '[' + number.min + '..' + number.max + ']' + number.label).join('|')
        === '72[2..400]|8[0..100]Outline', 'font size 2..400 = 72 and Outline 0..100 = 8 (' + JSON.stringify(state.numbers) + ')');
    assert(state.selects[1].value === 'solid' && state.selects[1].options.join('|') === [
        'solid=Solid Fill', 'vertical=Vertical Gradient Fill', 'horizontal=Horizontal Gradient Fill',
        'diagonal=Diagonal Gradient Fill', 'reverseDiagonal=Reverse Diagonal Gradient Fill'].join('|'),
    'the five fill choices, default Solid Fill (' + state.selects[1].options.join('|') + ')');
    assert(state.colors.length === 3 && state.colors[0].value === palette.primary
        && state.colors[1].value === palette.secondary && state.colors[2].value === palette.secondary,
    'outline color defaults to the primary color and both fill colors to the secondary color ('
        + JSON.stringify(state.colors) + ' vs ' + JSON.stringify(palette) + ')');
    assert(state.colors[2].label === 'Secondary Fill Color' && state.colors[2].disabled === true,
        'Secondary Fill Color is read-only for a Solid Fill');
    await page.selectOption('.effect-config-content select >> nth=1', 'horizontal');
    await page.waitForTimeout(100);
    assert((await readDialog()).colors[2].disabled === false, 'Secondary Fill Color is editable for a gradient fill');
    await shot('dialog-gradient');

    // 3. Cancel after changing values: pixels and history unchanged.
    await page.fill('.effect-config-content textarea', 'CANCEL');
    await page.fill('.effect-config-content input[type=number] >> nth=1', '30');
    await page.waitForTimeout(300);
    let previewInk = await inkBox();
    assert(previewInk.count > 0, 'the live preview draws text before Cancel');
    let before = await historyLength();
    await click('.effect-config-footer button[type=button]');
    await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    assert((await changedCount()) === 0, 'Cancel restores the original pixels');

    // 4. Solid fill with outline, selection (100,150) 300x200: placement, outline, anti-aliased edges.
    await runEffect({...base, outline: 8, outlineColor: '#ff0000', fillColor: '#0000ff', secondary: '#00ff00'}, 'solid-outline');
    let geo = await geometry(wide, ['HI'], 100);
    let ink = await inkBox();
    log('solid geometry ' + JSON.stringify(geo) + ' ink ' + JSON.stringify(ink));
    assert(geo.cx === 250 && geo.cy === 250, 'text center is the selection center (250, 250)');
    // The pen is 8 wide: 4 px of outline outside the glyph edge on every side.
    assert(Math.abs(ink.x0 - (geo.left - 4)) <= 2 && Math.abs(ink.x1 - (geo.right + 4)) <= 2,
        'ink spans the derived glyph width plus the outline: x ' + ink.x0 + '..' + ink.x1
        + ' vs ' + (geo.left - 4).toFixed(1) + '..' + (geo.right + 4).toFixed(1));
    assert(Math.abs(ink.y0 - (geo.upper - 4)) <= 2 && Math.abs(ink.y1 - (geo.lower + 4)) <= 2,
        'ink spans the derived cap height plus the outline: y ' + ink.y0 + '..' + ink.y1
        + ' vs ' + (geo.upper - 4).toFixed(1) + '..' + (geo.lower + 4).toFixed(1));
    let row = Math.round((geo.upper + geo.lower) / 2) - 20;
    let stem = Math.floor(geo.left) + 6;
    assert(near(await pixel(stem, row), [0, 0, 255], 0), 'inside the H stem is the exact fill color (secondary ignored for Solid Fill): '
        + (await pixel(stem, row)));
    let outer = Math.round(geo.left) - 2;
    assert(near(await pixel(outer, row), [255, 0, 0], 0), 'the outline color is exact 2 px left of the glyph edge: '
        + (await pixel(outer, row)));
    assert(near(await pixel(Math.round(geo.left) - 8, row), BG, 0), 'beyond the outline (8 px out) the image is unchanged');
    assert(await edgePixels([[255, 0, 0], [0, 0, 255]]) > 60, 'anti-aliased edge pixels exist at the glyph and outline edges');
    let outline = await app(({x, y}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(x - 6, y, 12, 1).data;
        return Array.from({length: 12}, (_, index) => Array.from(data.slice(index * 4, index * 4 + 3)).join(','));
    }, {x: Math.round(geo.left), y: row});
    log('row across the left H edge: ' + outline.join(' '));
    assert(await changedOutside(wide) === 0, 'nothing outside the selection changes');
    await snapshot();
    await undo();
    assert(await changedCount() === 0, 'one undo restores the original image');

    // 5. Selection boundary: the same text in a narrower selection with the same center is clipped to it.
    let narrow = {x: 190, y: 150, width: 120, height: 200};
    await runEffect({...base, outline: 8, outlineColor: '#ff0000', fillColor: '#0000ff'}, 'clipped', narrow);
    let clipped = await differFromSnapshot(narrow);
    log('clipped vs wide: ' + JSON.stringify(clipped));
    assert(clipped.different === 0, 'inside the narrow selection the pixels equal the wide render (same center, clipped), '
        + clipped.different + ' differ');
    assert(clipped.inked > 1000, 'the clipped selection holds ink (' + clipped.inked + ' px)');
    assert(await changedOutside(narrow) === 0, 'nothing outside the narrow selection changes');
    let clipInk = await inkBox();
    assert(clipInk.x0 >= 190 && clipInk.x1 <= 309, 'ink stays inside x 190..309 (' + clipInk.x0 + '..' + clipInk.x1 + ')');
    assert(clipInk.x0 <= 191 && clipInk.x1 >= 308, 'ink reaches the selection edges, so the text really was cut');
    await undo();
    assert(await changedCount() === 0, 'undo restores the original image after the clipped run');

    // 6. Gradients: outline 0 so the fill is the only ink; sample inside the H and I stems.
    let gradientGeo = geo;
    let x0 = Math.trunc(gradientGeo.left) - 1;
    let y0 = Math.trunc(gradientGeo.upper) - 1;
    let boxWidth = Math.trunc(gradientGeo.right - gradientGeo.left) + 4;
    let boxHeight = Math.trunc(gradientGeo.lower - gradientGeo.upper) + 4;
    let xl = Math.floor(gradientGeo.left) + 6;
    let xr = Math.floor(gradientGeo.right) - 6;
    let yt = Math.ceil(gradientGeo.upper) + 6;
    let yb = Math.floor(gradientGeo.lower) - 6;
    let ym = Math.round((gradientGeo.upper + gradientGeo.lower) / 2) - 20;
    let u = x => (x + 0.5 - x0) / boxWidth;
    let v = y => (y + 0.5 - y0) / boxHeight;
    let RED = [255, 0, 0];
    let BLUE = [0, 0, 255];
    let modes = {
        vertical: {points: [[xl, yt], [xl, ym], [xr, yb]], t: (x, y) => v(y)},
        horizontal: {points: [[xl, ym], [xr, yt], [xr, yb]], t: x => u(x)},
        diagonal: {points: [[xl, yt], [xr, yb], [xr, yt]], t: (x, y) => (u(x) + v(y)) / 2},
        reverseDiagonal: {points: [[xr, yt], [xl, yb], [xl, yt]], t: (x, y) => ((1 - u(x)) + v(y)) / 2}
    };
    for (let [mode, spec] of Object.entries(modes)) {
        await runEffect({...base, fill: mode, fillColor: '#ff0000', secondaryFillColor: '#0000ff'}, 'gradient-' + mode);
        let samples = [];
        for (let [x, y] of spec.points) {
            let actual = await pixel(x, y);
            let expected = lerp(RED, BLUE, spec.t(x, y));
            samples.push('(' + x + ',' + y + ') ' + actual.slice(0, 3) + ' vs ' + expected + ' t=' + spec.t(x, y).toFixed(3));
            assert(near(actual.slice(0, 3), expected, 10), mode + ' gradient at (' + x + ',' + y + ') is '
                + actual.slice(0, 3) + ', expected ' + expected + ' (t ' + spec.t(x, y).toFixed(3) + ')');
        }
        log(mode + ': ' + samples.join('; '));
        assert(await changedOutside(wide) === 0, mode + ': nothing outside the selection changes');
        await undo();
        assert(await changedCount() === 0, mode + ': undo restores the original image');
    }
    // The two diagonals differ at the same pixel (upper right is the start color of the reverse diagonal).
    assert(modes.diagonal.t(xr, yt) > 0.4 && modes.diagonal.t(xr, yt) < 0.6
        && modes.reverseDiagonal.t(xr, yt) < 0.1, 'derived fractions: the upper right is mid color for Diagonal, start for Reverse');

    // 7. Two lines: each centered, the block centered vertically; the outline can be switched off.
    let tall = {x: 100, y: 100, width: 300, height: 400};
    let multi = await geometry(tall, ['H', 'I'], 100);
    await runEffect({...base, text: 'H\nI', fill: 'vertical', fillColor: '#ff0000', secondaryFillColor: '#0000ff'},
        'two-lines', tall);
    let twoInk = await inkBox();
    log('two lines geometry ' + JSON.stringify(multi) + ' ink ' + JSON.stringify(twoInk));
    assert(Math.abs(twoInk.y0 - multi.upper) <= 2 && Math.abs(twoInk.y1 - multi.lower) <= 2,
        'two lines span the derived block: y ' + twoInk.y0 + '..' + twoInk.y1 + ' vs ' + multi.upper.toFixed(1) + '..' + multi.lower.toFixed(1));
    assert(Math.abs(twoInk.x0 - multi.left) <= 2 && Math.abs(twoInk.x1 - multi.right) <= 2,
        'the widest line (H) sets the horizontal extent: x ' + twoInk.x0 + '..' + twoInk.x1
        + ' vs ' + multi.left.toFixed(1) + '..' + multi.right.toFixed(1));
    assert(await changedOutside(tall) === 0, 'two lines: nothing outside the selection changes');
    await undo();

    // 8. No selection: the whole image bounds; the text is centered on (400, 300).
    let whole = await geometry({x: 0, y: 0, width: 800, height: 600}, ['HI'], 100);
    await runEffect({...base, fillColor: '#0000ff'}, 'no-selection', null);
    let wholeInk = await inkBox();
    assert(whole.cx === 400 && whole.cy === 300, 'center without a selection is (400, 300)');
    assert(Math.abs(wholeInk.x0 - whole.left) <= 2 && Math.abs(wholeInk.x1 - whole.right) <= 2
        && Math.abs(wholeInk.y0 - whole.upper) <= 2 && Math.abs(wholeInk.y1 - whole.lower) <= 2,
    'whole-image text is placed at the derived position: ' + JSON.stringify(wholeInk));
    await undo();
    assert(await changedCount() === 0, 'undo restores the original image');
    log('done');
};
