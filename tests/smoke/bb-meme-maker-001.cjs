// bb-meme-maker-001: Effects > Photo > Meme Maker (after BoltBait's Meme Maker plugin v4.5,
// MemeMakerEffectPlugin.cs).
// Level: real mouse clicks on Effects, the Photo submenu, the entry, the checkboxes and OK / Cancel; the
// text areas, number inputs are driven with page.fill (real input events). Selections, palette colors,
// history and pixels are set or read through the app API (page.evaluate).
// Fixed-font fixture: the plugin hard-codes Impact, which is not installed everywhere, so the probe pins the
// engine's memeFontFamily to the bundled "Noto Sans" (loaded through document.fonts first) at 36 pt
// (em 48 px) on a flat gray (200,200,200) image. Expected values are derived here from the plugin source and
// the page's own measureText, not from production code:
//   - x origin = Width / 2 (integer division) + Left when Centered (each line centered on it), else Left;
//   - top caption: first line top = selection top, baseline = top + font ascent;
//   - bottom caption: top = (int)(selection bottom - lines * line pitch), a multi-line caption grows upward;
//   - pen = size / 9 px (round joins): size / 18 = 2 px of outline outside the glyphs, the fill is drawn over
//     the pen, so the stem interiors are the exact fill color;
//   - ALL CAPS upper-cases both captions; Swap Colors swaps outline / fill (black / white by default, the
//     primary / secondary palette colors with Use Primary/Secondary Colors);
//   - Shadow: black captions at +3,+3 with a size / 8 pen, Gaussian blur radius 3, alpha * 0.4, composited
//     under the captions: a pixel fully inside the shadow reads 200 * (1 - 0.4) = 120 on the gray image;
//   - drawing is clipped to the selection bounds, nothing outside it changes.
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
        await document.fonts.load('48px "Noto Sans"');
        BitmapEffectEngine.memeFontFamily = '"Noto Sans"';
        return document.fonts.check('48px "Noto Sans"');
    });
    assert(fontReady === true, 'the bundled Noto Sans font is loaded and pinned for the fixture');

    // Fills the layer with a flat color (alpha 255) or with full transparency (null).
    let fillImage = color => app(color => {
        let workspace = window.app.getActiveDocumentWorkspace();
        let layer = workspace.getActiveLayer();
        let surface = layer.getSurface();
        let image = new ImageData(surface.getWidth(), surface.getHeight());
        for (let offset = 0; offset < image.data.length; offset += 4) {
            if (color !== null) {
                image.data[offset] = color[0];
                image.data[offset + 1] = color[1];
                image.data[offset + 2] = color[2];
                image.data[offset + 3] = 255;
            }
        }
        surface.context.putImageData(image, 0, 0);
        layer.invalidate();
        window.__orig = new Uint8ClampedArray(surface.context.getImageData(0, 0, image.width, image.height).data);
    }, color);
    await fillImage(BG);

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
    let setPalette = (primary, secondary) => app(({primary, secondary}) => {
        let colors = FormRegistry.get('colorsForm');
        colors.setMainColor(Color.fromRGB(primary[0], primary[1], primary[2]), 'probe');
        colors.setSecondaryColor(Color.fromRGB(secondary[0], secondary[1], secondary[2]), 'probe');
    }, {primary, secondary});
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
        let inked = 0;
        for (let y = rect.y; y < rect.y + rect.height; ++y) {
            for (let x = rect.x; x < rect.x + rect.width; ++x) {
                let offset = (y * width + x) * 4;
                if (data[offset] !== window.__orig[offset] || data[offset + 1] !== window.__orig[offset + 1]
                    || data[offset + 2] !== window.__orig[offset + 2] || data[offset + 3] !== window.__orig[offset + 3]) {
                    inked += 1;
                }
                for (let channel = 0; channel < 4; ++channel) {
                    if (data[offset + channel] !== window.__snap[offset + channel]) {
                        count += 1;
                        break;
                    }
                }
            }
        }
        return {different: count, inked};
    }, rect);
    // Bounding box and count of pixels that differ from the original by more than 40 in some channel,
    // optionally only for rows in [fromY, toY).
    let inkBox = (fromY = 0, toY = 600) => app(({fromY, toY}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let data = surface.context.getImageData(0, 0, width, surface.getHeight()).data;
        let result = {count: 0, x0: 1e9, x1: -1, y0: 1e9, y1: -1};
        for (let y = fromY; y < toY; ++y) {
            for (let x = 0; x < width; ++x) {
                let offset = (y * width + x) * 4;
                let difference = Math.max(Math.abs(data[offset] - window.__orig[offset]),
                    Math.abs(data[offset + 1] - window.__orig[offset + 1]),
                    Math.abs(data[offset + 2] - window.__orig[offset + 2]),
                    Math.abs(data[offset + 3] - window.__orig[offset + 3]));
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
    }, {fromY, toY});
    // Pixels that are neither the original nor one of the given pure colors: anti-aliased edge pixels.
    let edgePixels = pure => app(pure => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(0, 0, surface.getWidth(), surface.getHeight()).data;
        let same = (offset, color) => color.every((channel, index) => data[offset + index] === channel);
        let count = 0;
        for (let offset = 0; offset < data.length; offset += 4) {
            let original = [window.__orig[offset], window.__orig[offset + 1], window.__orig[offset + 2], window.__orig[offset + 3]];
            if (!same(offset, original) && !pure.some(color => same(offset, color))) {
                count += 1;
            }
        }
        return count;
    }, pure);

    // Expected caption geometry from the plugin source (see the header). lines: array of line strings.
    let geometry = ({rect, lines, points, centered, bottom}) => app(({rect, lines, points, centered, bottom}) => {
        let context = document.createElement('canvas').getContext('2d');
        context.font = (points * 96 / 72) + 'px "Noto Sans"';
        context.textAlign = centered ? 'center' : 'left';
        let sample = context.measureText('Hg');
        let ascent = sample.fontBoundingBoxAscent;
        let pitch = ascent + sample.fontBoundingBoxDescent;
        let x = centered ? Math.trunc(rect.width / 2) + rect.x : rect.x;
        let top = bottom ? Math.trunc(rect.y + rect.height - lines.length * pitch) : rect.y;
        let left = 1e9;
        let right = -1e9;
        let upper = 1e9;
        let lower = -1e9;
        let baselines = [];
        lines.forEach((line, index) => {
            let baseline = top + index * pitch + ascent;
            let metrics = context.measureText(line);
            baselines.push(baseline);
            left = Math.min(left, x - metrics.actualBoundingBoxLeft);
            right = Math.max(right, x + metrics.actualBoundingBoxRight);
            upper = Math.min(upper, baseline - metrics.actualBoundingBoxAscent);
            lower = Math.max(lower, baseline + metrics.actualBoundingBoxDescent);
        });
        return {x, top, ascent, pitch, baselines, left, right, upper, lower};
    }, {rect, lines, points, centered, bottom});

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
                (element.querySelector('.text') || element).textContent.trim() === 'Photo');
            return entry === undefined ? null : entry.id;
        });
        assert(submenuId !== null, 'the Effects menu has a Photo submenu');
        await click('[id="' + submenuId + '"]');
        await page.waitForFunction(() => document.getElementById('menu.effects.memeMakerEffect') !== null,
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
        let rowLabel = element => {
            let label = element.closest('.effect-config-row').querySelector('label, span');
            return label === null ? '' : label.textContent.trim();
        };
        return {
            title: dialog.querySelector('.app-dialog-title strong').textContent,
            areas: Array.from(content.querySelectorAll('textarea')).map(area => ({
                value: area.value, maxLength: area.maxLength, label: rowLabel(area)
            })),
            numbers: Array.from(content.querySelectorAll('input[type=number]')).map(input => ({
                value: input.value, min: input.min, max: input.max, label: rowLabel(input)
            })),
            checkboxes: Array.from(content.querySelectorAll('input[type=checkbox]')).map(input => ({
                checked: input.checked, label: input.parentElement.textContent.trim()
            })),
            others: content.querySelectorAll('select, input[type=color]').length
        };
    });
    let openDialog = async () => {
        await openMenu();
        await click('[id="menu.effects.memeMakerEffect"]');
        await page.waitForSelector('.effect-config-dialog', {timeout: 5000});
        await page.waitForTimeout(50);
        return readDialog();
    };
    // Clicks OK and returns how many history entries it added.
    let confirmDialog = async () => {
        let before = await historyLength();
        await click('.effect-config-dialog button[type=submit]');
        await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
        await page.waitForFunction(count => window.app.getActiveDocumentWorkspace().getHistory()
            .getUndoStack().length > count, before, {timeout: 3000}).catch(() => {});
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
        await page.fill('.effect-config-content textarea >> nth=0', cfg.top);
        await page.fill('.effect-config-content input[type=number] >> nth=0', String(cfg.topSize));
        await page.fill('.effect-config-content textarea >> nth=1', cfg.bottom);
        await page.fill('.effect-config-content input[type=number] >> nth=1', String(cfg.bottomSize));
        await setCheckbox(0, cfg.caps);
        await setCheckbox(1, cfg.centered);
        await setCheckbox(2, cfg.palette);
        await setCheckbox(3, cfg.swap);
        await setCheckbox(4, cfg.shadow);
        await page.waitForTimeout(250);
    };
    // The selection is set right before the dialog opens: clicking the canvas (closing menus) clears it,
    // and the dialog rasterizes the selection once when it opens.
    let runEffect = async (cfg, name, rect, expectedEntries = 1) => {
        await setSelection(rect);
        await openDialog();
        await configure(cfg);
        await shot('dialog-' + name);
        let added = await confirmDialog();
        assert(added === expectedEntries, name + ' adds ' + expectedEntries + ' history entry (got ' + added + ')');
        await shot(name);
    };
    let near = (actual, expected, tolerance) => expected.every((channel, index) => Math.abs(actual[index] - channel) <= tolerance);
    let base = {top: 'hi', bottom: 'lo', topSize: 36, bottomSize: 36, caps: true, centered: true,
        palette: false, swap: false, shadow: false};
    let S = {x: 100, y: 150, width: 300, height: 200};

    // 1. Menu: Effects > Photo > Meme Maker with the prepared icon; neighbors intact.
    await setSelection(S);
    await openMenu();
    let entries = await app(() => {
        let entry = document.getElementById('menu.effects.memeMakerEffect');
        let image = entry.querySelector('img.icon');
        let names = Array.from(entry.parentElement.querySelectorAll('.drop-entry')).map(element =>
            (element.querySelector('.text') || element).textContent.trim());
        return {
            text: (entry.querySelector('.text') || entry).textContent.trim(),
            src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0, names
        };
    });
    await shot('menu');
    log('Photo entries ' + entries.names.join(' | '));
    assert(entries.text === 'Meme Maker', 'the entry is named Meme Maker (' + entries.text + ')');
    assert(entries.src.endsWith('bb_meme_maker_effect.png') && entries.loaded, 'the prepared icon loads (' + entries.src + ')');
    for (let name of ['Landscape', 'Vignette', 'Glow', 'Sharpen']) {
        assert(entries.names.some(entry => entry.startsWith(name)), 'Photo still lists ' + name);
    }
    await closeMenus();
    await setSelection(S);

    // 2. Dialog defaults and ranges (the plugin's property collection).
    let state = await openDialog();
    log('dialog ' + JSON.stringify(state));
    await shot('dialog-defaults');
    assert(state.areas.length === 2 && state.areas.every(area => area.value === '' && area.maxLength === 32767),
        'two multi-line text boxes, empty by default, 32767 characters');
    assert(state.areas[0].label === 'Top Text' && state.areas[1].label === 'Bottom Text', 'captions Top Text / Bottom Text');
    assert(state.numbers.map(number => number.value + '[' + number.min + '..' + number.max + ']').join('|')
        === '36[10..100]|36[10..100]', 'both sizes 10..100 = 36 (' + JSON.stringify(state.numbers) + ')');
    assert(state.checkboxes.map(box => box.label + ':' + box.checked).join('|')
        === 'ALL CAPS:true|Centered:true|Use Primary/Secondary Colors:false|Swap Colors:false|Shadow:false',
    'ALL CAPS and Centered on; Use Primary/Secondary Colors, Swap Colors and Shadow off (' + JSON.stringify(state.checkboxes) + ')');
    assert(state.others === 0, 'no further controls');

    // 3. Cancel after changing values: pixels and history unchanged.
    await page.fill('.effect-config-content textarea >> nth=0', 'cancel');
    await page.fill('.effect-config-content textarea >> nth=1', 'me');
    await page.waitForTimeout(300);
    let previewInk = await inkBox();
    assert(previewInk.count > 0, 'the live preview draws the captions before Cancel');
    let before = await historyLength();
    await click('.effect-config-footer button[type=button]');
    await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    assert((await changedCount()) === 0, 'Cancel restores the original pixels');

    // 4. Centered, both captions, ALL CAPS ("hi" / "lo" drawn as HI / LO), selection (100,150) 300x200.
    await runEffect(base, 'centered', S);
    let top = await geometry({rect: S, lines: ['HI'], points: 36, centered: true, bottom: false});
    let bottom = await geometry({rect: S, lines: ['LO'], points: 36, centered: true, bottom: true});
    let topInk = await inkBox(0, 250);
    let bottomInk = await inkBox(250, 600);
    log('top geometry ' + JSON.stringify(top) + ' ink ' + JSON.stringify(topInk));
    log('bottom geometry ' + JSON.stringify(bottom) + ' ink ' + JSON.stringify(bottomInk));
    assert(top.x === 250 && top.top === 150, 'top origin is (250, 150): center of the selection, its top');
    assert(bottom.top === Math.trunc(350 - bottom.pitch), 'bottom top is (int)(350 - measured height) = ' + bottom.top);
    // pen 36 / 9 = 4: 2 px of outline outside the glyphs on every side.
    assert(Math.abs(topInk.x0 - (top.left - 2)) <= 2 && Math.abs(topInk.x1 - (top.right + 2)) <= 2,
        'top ink spans the derived width plus the outline: x ' + topInk.x0 + '..' + topInk.x1
        + ' vs ' + (top.left - 2).toFixed(1) + '..' + (top.right + 2).toFixed(1));
    assert(Math.abs(topInk.y0 - (top.upper - 2)) <= 2 && Math.abs(topInk.y1 - (top.lower + 2)) <= 2,
        'top ink spans the derived height plus the outline: y ' + topInk.y0 + '..' + topInk.y1
        + ' vs ' + (top.upper - 2).toFixed(1) + '..' + (top.lower + 2).toFixed(1));
    assert(Math.abs(bottomInk.x0 - (bottom.left - 2)) <= 2 && Math.abs(bottomInk.x1 - (bottom.right + 2)) <= 2,
        'bottom ink x ' + bottomInk.x0 + '..' + bottomInk.x1 + ' vs ' + (bottom.left - 2).toFixed(1) + '..' + (bottom.right + 2).toFixed(1));
    assert(Math.abs(bottomInk.y0 - (bottom.upper - 2)) <= 2 && Math.abs(bottomInk.y1 - (bottom.lower + 2)) <= 2,
        'bottom ink y ' + bottomInk.y0 + '..' + bottomInk.y1 + ' vs ' + (bottom.upper - 2).toFixed(1) + '..' + (bottom.lower + 2).toFixed(1));
    let row = Math.round(top.baselines[0]) - 6;
    let stem = Math.ceil(top.left) + 2;
    assert(near(await pixel(stem, row), [255, 255, 255, 255], 0), 'inside the H stem is exact white: ' + (await pixel(stem, row)));
    // Canvas fillText covers slightly more than the exact path, so the pixel next to the edge is within 40 of black.
    assert(near(await pixel(Math.floor(top.left) - 1, row), [0, 0, 0, 255], 40),
        'the outline is black (within 40) 1 px left of the glyph edge: ' + (await pixel(Math.floor(top.left) - 1, row)));
    assert(near(await pixel(Math.floor(top.left) - 5, row), [...BG, 255], 0), 'beyond the 2 px outline (5 px out) the image is unchanged');
    assert(await edgePixels([[0, 0, 0, 255], [255, 255, 255, 255]]) > 60, 'anti-aliased edge pixels exist at the outline and fill edges');
    let edge = await app(({x, y}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(x - 5, y, 12, 1).data;
        return Array.from({length: 12}, (_, index) => Array.from(data.slice(index * 4, index * 4 + 3)).join(','));
    }, {x: Math.round(top.left), y: row});
    log('row across the left H edge: ' + edge.join(' '));
    assert(await changedOutside(S) === 0, 'nothing outside the selection changes');
    await snapshot();
    await undo();
    assert(await changedCount() === 0, 'one undo restores the original image');

    // 5. Selection boundary: the same captions in a narrower selection with the same x origin, top and bottom
    // are an exact crop of the wide render (clipped to the selection bounds).
    let N = {x: 235, y: 150, width: 30, height: 200};
    await runEffect(base, 'selection-crop', N);
    let crop = await differFromSnapshot(N);
    log('crop vs wide: ' + JSON.stringify(crop));
    assert(crop.different === 0, 'inside the narrow selection the pixels equal the wide render, ' + crop.different + ' differ');
    assert(crop.inked > 100, 'the narrow selection holds ink (' + crop.inked + ' px)');
    assert(await changedOutside(N) === 0, 'nothing outside the narrow selection changes');
    let cropInk = await inkBox();
    assert(cropInk.x0 >= 235 && cropInk.x1 <= 264, 'ink stays inside x 235..264 (' + cropInk.x0 + '..' + cropInk.x1 + ')');
    assert(cropInk.x0 <= 237 && cropInk.x1 >= 262, 'ink reaches the selection edges, so the captions were cut');
    await undo();
    assert(await changedCount() === 0, 'undo restores the original image after the cropped run');

    // 6. Not centered: both captions start at the selection left.
    await runEffect({...base, centered: false}, 'left', S);
    let leftTop = await geometry({rect: S, lines: ['HI'], points: 36, centered: false, bottom: false});
    let leftBottom = await geometry({rect: S, lines: ['LO'], points: 36, centered: false, bottom: true});
    let leftTopInk = await inkBox(0, 250);
    let leftBottomInk = await inkBox(250, 600);
    log('left top ' + JSON.stringify(leftTopInk) + ' bottom ' + JSON.stringify(leftBottomInk));
    assert(leftTop.x === 100 && leftBottom.x === 100, 'left origin is the selection left (100)');
    assert(Math.abs(leftTopInk.x0 - (leftTop.left - 2)) <= 2 && Math.abs(leftTopInk.x1 - (leftTop.right + 2)) <= 2,
        'left-aligned top ink x ' + leftTopInk.x0 + '..' + leftTopInk.x1 + ' vs ' + (leftTop.left - 2).toFixed(1) + '..' + (leftTop.right + 2).toFixed(1));
    assert(Math.abs(leftBottomInk.x0 - (leftBottom.left - 2)) <= 2 && Math.abs(leftBottomInk.x1 - (leftBottom.right + 2)) <= 2,
        'left-aligned bottom ink x ' + leftBottomInk.x0 + '..' + leftBottomInk.x1 + ' vs ' + (leftBottom.left - 2).toFixed(1) + '..' + (leftBottom.right + 2).toFixed(1));
    assert(Math.abs(leftTopInk.y0 - (leftTop.upper - 2)) <= 2 && Math.abs(leftBottomInk.y1 - (leftBottom.lower + 2)) <= 2,
        'left-aligned vertical placement is unchanged');
    assert(await changedOutside(S) === 0, 'left: nothing outside the selection changes');
    await undo();

    // 7. Multi-line bottom caption grows upward; the empty top caption draws nothing; ALL CAPS off.
    let two = await geometry({rect: S, lines: ['a', 'b'], points: 36, centered: true, bottom: true});
    await runEffect({...base, top: '', bottom: 'a\nb', caps: false}, 'two-lines', S);
    let twoInk = await inkBox();
    log('two-line geometry ' + JSON.stringify(two) + ' ink ' + JSON.stringify(twoInk));
    assert(two.top === Math.trunc(350 - 2 * two.pitch), 'two-line bottom top is (int)(350 - 2 lines) = ' + two.top);
    assert(Math.abs(twoInk.y0 - (two.upper - 2)) <= 2 && Math.abs(twoInk.y1 - (two.lower + 2)) <= 2,
        'two lines span the derived block: y ' + twoInk.y0 + '..' + twoInk.y1 + ' vs ' + (two.upper - 2).toFixed(1) + '..' + (two.lower + 2).toFixed(1));
    assert((await inkBox(150, 235)).count === 0, 'the empty top caption leaves the top of the selection untouched');
    assert(Math.abs(twoInk.x0 - (two.left - 2)) <= 2 && Math.abs(twoInk.x1 - (two.right + 2)) <= 2,
        'lowercase kept with ALL CAPS off, centered: x ' + twoInk.x0 + '..' + twoInk.x1 + ' vs ' + (two.left - 2).toFixed(1) + '..' + (two.right + 2).toFixed(1));
    await undo();

    // 8. Long caption: cut off at the selection edge (clipping), nothing outside.
    await runEffect({...base, top: 'WWWWWWWWWWWWWWWWWWWWWWWW', bottom: ''}, 'long', S);
    let longInk = await inkBox();
    log('long caption ink ' + JSON.stringify(longInk));
    assert(longInk.x0 >= 100 && longInk.x1 <= 399 && longInk.x0 <= 102 && longInk.x1 >= 397,
        'the long caption fills the selection width and is cut at x 100..399 (' + longInk.x0 + '..' + longInk.x1 + ')');
    assert(await changedOutside(S) === 0, 'long caption: nothing outside the selection changes');
    await undo();
    assert(await changedCount() === 0, 'undo restores the original image after the long caption');

    // 9. Empty captions: the pixels stay as they are.
    await runEffect({...base, top: '', bottom: ''}, 'empty', S, 1);
    assert(await changedCount() === 0, 'two empty captions leave every pixel unchanged');
    await undo();

    // 10. Alpha edges: on a transparent layer the outline edge has partial alpha with the outline color.
    await fillImage(null);
    await runEffect(base, 'transparent', S);
    let alpha = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(0, 0, surface.getWidth(), surface.getHeight()).data;
        let partial = 0;
        let partialDark = 0;
        let opaque = 0;
        for (let offset = 0; offset < data.length; offset += 4) {
            if (data[offset + 3] > 0 && data[offset + 3] < 255) {
                partial += 1;
                if (data[offset] <= 20 && data[offset + 1] <= 20 && data[offset + 2] <= 20) {
                    partialDark += 1;
                }
            } else if (data[offset + 3] === 255) {
                opaque += 1;
            }
        }
        return {partial, partialDark, opaque};
    });
    log('transparent layer ' + JSON.stringify(alpha));
    assert(alpha.partial > 60 && alpha.opaque > 500, 'the captions have partially transparent edge pixels and opaque cores');
    assert(alpha.partialDark / alpha.partial > 0.5, 'outer edge pixels carry the black outline color (' + alpha.partialDark + ' of ' + alpha.partial + ')');
    assert(near(await pixel(stem, row), [255, 255, 255, 255], 0), 'the stem is opaque white on the transparent layer');
    let transparentEdge = await pixel(Math.floor(top.left) - 1, row);
    log('transparent layer, pixel next to the glyph ' + transparentEdge);
    assert(transparentEdge[0] <= 40 && transparentEdge[1] <= 40 && transparentEdge[2] <= 40 && transparentEdge[3] >= 150,
        'the outline is black and mostly opaque (anti-aliased alpha) next to the glyph: ' + transparentEdge);
    assert(await pixel(Math.floor(top.left) - 5, row).then(value => value[3]) === 0, 'beyond the outline the layer stays transparent');
    await undo();
    await fillImage(BG);

    // 11. Colors: Swap Colors, then the palette colors with and without swap.
    let swapTop = await geometry({rect: S, lines: ['HI'], points: 36, centered: true, bottom: false});
    let colorRow = Math.round(swapTop.baselines[0]) - 6;
    let colorStem = Math.ceil(swapTop.left) + 2;
    let colorOutline = Math.floor(swapTop.left) - 1;
    await runEffect({...base, swap: true}, 'swap', S);
    assert(near(await pixel(colorStem, colorRow), [0, 0, 0, 255], 0), 'Swap Colors: the fill is black');
    assert(near(await pixel(colorOutline, colorRow), [255, 255, 255, 255], 40), 'Swap Colors: the outline is white');
    await undo();
    await setPalette([255, 0, 0], [0, 0, 255]);
    await runEffect({...base, palette: true}, 'palette', S);
    assert(near(await pixel(colorStem, colorRow), [0, 0, 255, 255], 0), 'palette colors: the fill is the secondary color (blue)');
    assert(near(await pixel(colorOutline, colorRow), [255, 0, 0, 255], 40), 'palette colors: the outline is the primary color (red)');
    await undo();
    await runEffect({...base, palette: true, swap: true}, 'palette-swap', S);
    assert(near(await pixel(colorStem, colorRow), [255, 0, 0, 255], 0), 'palette + swap: the fill is the primary color (red)');
    assert(near(await pixel(colorOutline, colorRow), [0, 0, 255, 255], 40), 'palette + swap: the outline is the secondary color (blue)');
    await undo();
    await setPalette([0, 0, 0], [255, 255, 255]);
    assert(await changedCount() === 0, 'undo restores the original image after the color runs');

    // 12. Shadow: the I has a flat serif on the baseline, so below it (outline ends 2 px under the baseline, the
    // shadow 3 + 4.5 / 2 = 5.25 px under) the pixel row at baseline + 3 is inside the shadow but outside the outline.
    await runEffect({...base, bottom: '', shadow: true}, 'shadow', S);
    let shadowX = Math.floor(top.right) - 3;
    let shadowRow = Math.round(top.baselines[0]) + 3;
    let inShadow = await pixel(shadowX, shadowRow);
    let farOut = await pixel(shadowX, shadowRow + 12);
    log('shadow sample (' + shadowX + ',' + shadowRow + ') ' + inShadow + ' far ' + farOut);
    assert(Math.abs(inShadow[0] - 120) <= 14 && Math.abs(inShadow[1] - 120) <= 14 && Math.abs(inShadow[2] - 120) <= 14,
        'inside the shadow the gray darkens to about 200 * 0.6 = 120: ' + inShadow);
    assert(near(farOut, [...BG, 255], 0), 'beyond the shadow the image is unchanged: ' + farOut);
    assert(near(await pixel(stem, row), [255, 255, 255, 255], 0), 'with Shadow the stem is still exact white');
    assert(await changedOutside(S) === 0, 'shadow: nothing outside the selection changes');
    await snapshot();
    await undo();
    assert(await changedCount() === 0, 'one undo removes the shadow render');
    log('done');
};
