// bb-blur-selection-edge-001: Effects > Selection > Blur Selection Edge (after BoltBait's Blur Selection Edge
// plugin v5.0, SelectionTools/BlurSelectionEdgeEffectPlugin.cs).
// Level: real mouse clicks on Effects, the Selection submenu, the entry and OK / Cancel. Selections and pixels are
// set or read through the app API. Expected values are derived here from the plugin source, not from production
// code. The plugin has no properties. Its Render() runs the host Gaussian Blur (radius 1) over the render rectangle,
// then copies the SOURCE pixel back wherever the pixel and its four neighbours (left, up, right, down) are all
// visible in the selection region. So:
//   - a selected pixel with a 4-neighbour outside the selection (or outside the canvas) keeps the blur result;
//   - every other selected pixel (the interior) equals the source;
//   - pixels outside the selection are not part of the render rectangle: they keep the source;
//   - the selection region is not anti-aliased, but the final composite still blends the result by the selection's
//     coverage, so a partly covered pixel is source + (blur - source) * coverage.
// The blur kernel itself is the host's: the strip pixels are compared with the app's own Gaussian Blur (radius 1),
// and independently checked to be a real smoothing (inside the min / max of the 3x3 source neighbourhood, and
// different from the source for most strip pixels).
module.exports = async ({page, app, shot, assert, log}) => {
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    assert(size.width === 800 && size.height === 600, 'blank document is 800x600 (the fixtures assume it)');

    // Selection A (pixel aligned): rectangle x 200..499, y 150..399 with a hole x 300..359, y 230..289, plus an
    // offset rectangle x 500..599, y 300..499 (an L shape with a concave corner at (500, 300)).
    let SELECTION_A = {add: [[200, 150, 300, 250], [500, 300, 100, 200]], sub: [[300, 230, 60, 60]]};
    // Selection B: an offset rectangle 100.25..300.25 x 100.25..250.25 (anti-aliased edges). Column / row 100
    // are covered 75% (selected: >= 50%), column 300 / row 250 are covered 25% (outside).
    let SELECTION_B = {add: [[100.25, 100.25, 200, 150]], sub: []};

    // Source image with strong contrast everywhere: a color pattern, and alpha 128 from x = 480 on (an alpha edge
    // right at the selection A edge x = 499 / 500).
    let fillPattern = () => app(() => {
        let layer = window.app.getActiveDocumentWorkspace().getActiveLayer();
        let surface = layer.getSurface();
        let image = new ImageData(surface.getWidth(), surface.getHeight());
        for (let y = 0; y < image.height; ++y) {
            for (let x = 0; x < image.width; ++x) {
                let offset = (y * image.width + x) * 4;
                image.data[offset] = (x * 37 + y * 11) % 256;
                image.data[offset + 1] = ((x * 23) ^ (y * 7)) % 256;
                image.data[offset + 2] = (x % 2 === 0 ? 255 : 0);
                image.data[offset + 3] = x >= 480 ? 128 : 255;
            }
        }
        surface.context.putImageData(image, 0, 0);
        layer.invalidate();
        window.__orig = new Uint8ClampedArray(
            surface.context.getImageData(0, 0, image.width, image.height).data);
    });
    let historyLength = () => app(() => window.app.getActiveDocumentWorkspace().getHistory().getUndoStack().length);
    let undo = () => app(() => window.app.getActiveDocumentWorkspace().getHistory().stepBackward());
    let setSelection = shape => app(shape => {
        let selection = window.app.getActiveDocumentWorkspace().getSelection();
        selection.reset();
        if (shape !== null) {
            let rectangle = rect => new Rectangle(rect[0], rect[1], rect[2], rect[3]);
            selection.setContinuation(rectangle(shape.add[0]), CombineMode.REPLACE);
            selection.commitContinuation();
            for (let rect of shape.add.slice(1)) {
                selection.setContinuation(rectangle(rect), CombineMode.UNION);
                selection.commitContinuation();
            }
            for (let rect of shape.sub) {
                selection.setContinuation(rectangle(rect), CombineMode.EXCLUDE);
                selection.commitContinuation();
            }
        }
    }, shape);
    let selectionState = () => app(() => {
        let selection = window.app.getActiveDocumentWorkspace().getSelection();
        return JSON.stringify({empty: selection.isEmpty(), bounds: selection.getBounds()});
    });
    let pixel = (x, y) => app(({x, y}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return Array.from(surface.context.getImageData(x, y, 1, 1).data);
    }, {x, y});
    let origPixel = (x, y) => app(({x, y}) => {
        let offset = (y * 800 + x) * 4;
        return Array.from(window.__orig.slice(offset, offset + 4));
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
    // Compare the layer with the analytic expectation for a selection shape ('A', 'B' or 'none'). Reports:
    //   strip: number of strip pixels (selected, with a 4-neighbour outside the selection or the canvas)
    //   stripChanged: strip pixels that differ from the source
    //   interiorChanged: selected non-strip pixels that differ from the source (must be 0)
    //   outsideChanged: not selected pixels with zero coverage that differ from the source (must be 0)
    //   stripBlurMismatch: strip pixels with full coverage that differ from the app's Gaussian Blur radius 1
    //   stripOutOfBounds: strip pixels with full coverage whose opaque-region channels leave the min / max of the
    //     3x3 source neighbourhood
    //   edgeBlendMismatch: partly covered pixels that differ (> 2) from source + (blur - source) * coverage
    let compare = shape => app(shape => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let data = surface.context.getImageData(0, 0, width, height).data;
        let orig = window.__orig;
        let blurred = BitmapEffectEngine.gaussianBlur(new ImageData(new Uint8ClampedArray(orig), width, height),
            width, height, 1, 0).data;
        let inRect = (x, y, rect) => x >= rect[0] && x < rect[0] + rect[2] && y >= rect[1] && y < rect[1] + rect[3];
        // Hard selection predicate and coverage per shape.
        let coverage1 = (value, start, length) => {
            // coverage of pixel `value` by the interval [start, start + length)
            let low = Math.max(value, start);
            let high = Math.min(value + 1, start + length);
            return Math.max(0, high - low);
        };
        let coverage = (x, y) => {
            if (shape === 'none') {
                return 1;
            }
            if (shape === 'A') {
                return selectedA(x, y) ? 1 : 0;
            }
            return coverage1(x, 100.25, 200) * coverage1(y, 100.25, 150);
        };
        let selectedA = (x, y) => x >= 0 && x < width && y >= 0 && y < height
            && [[200, 150, 300, 250], [500, 300, 100, 200]].some(rect => inRect(x, y, rect))
            && !inRect(x, y, [300, 230, 60, 60]);
        // Hard selection used by the plugin region: a pixel is selected when at least half of it is covered
        // (coverage 0.75 -> selected, 0.25 -> not). Corners of shape B are products (0.5625 etc): selected when
        // both axes are selected.
        let selected = (x, y) => {
            if (x < 0 || x >= width || y < 0 || y >= height) {
                return false;
            }
            if (shape === 'none') {
                return true;
            }
            if (shape === 'A') {
                return selectedA(x, y);
            }
            return x >= 100 && x < 300 && y >= 100 && y < 250;
        };
        let result = {strip: 0, stripChanged: 0, interiorChanged: 0, outsideChanged: 0, stripBlurMismatch: 0,
            stripOutOfBounds: 0, edgeBlendMismatch: 0, edgeBlendChecked: 0, fullStripChecked: 0};
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let offset = (y * width + x) * 4;
                let differs = [0, 1, 2, 3].some(channel => data[offset + channel] !== orig[offset + channel]);
                let cover = coverage(x, y);
                if (!selected(x, y)) {
                    if (cover === 0) {
                        if (differs) {
                            result.outsideChanged += 1;
                        }
                    } else if (cover < 1) {
                        // Outside the plugin region but partly covered: blur (never restored) blended by coverage.
                        result.edgeBlendChecked += 1;
                        let bad = [0, 1, 2, 3].some(channel => Math.abs(data[offset + channel]
                            - (orig[offset + channel] + (blurred[offset + channel] - orig[offset + channel]) * cover)) > 2);
                        if (bad) {
                            result.edgeBlendMismatch += 1;
                        }
                    }
                    continue;
                }
                let strip = !(selected(x - 1, y) && selected(x + 1, y) && selected(x, y - 1) && selected(x, y + 1));
                if (!strip) {
                    if (differs) {
                        result.interiorChanged += 1;
                    }
                    continue;
                }
                result.strip += 1;
                if (differs) {
                    result.stripChanged += 1;
                }
                if (cover === 1) {
                    result.fullStripChecked += 1;
                    if ([0, 1, 2, 3].some(channel => Math.abs(data[offset + channel] - blurred[offset + channel]) > 1)) {
                        result.stripBlurMismatch += 1;
                    }
                    // Bounds of the 3x3 source neighbourhood, only for opaque neighbourhoods (alpha-weighted blur
                    // otherwise).
                    let min = [255, 255, 255];
                    let max = [0, 0, 0];
                    let opaque = true;
                    for (let dy = -1; dy <= 1; ++dy) {
                        for (let dx = -1; dx <= 1; ++dx) {
                            let sx = Math.min(width - 1, Math.max(0, x + dx));
                            let sy = Math.min(height - 1, Math.max(0, y + dy));
                            let so = (sy * width + sx) * 4;
                            if (orig[so + 3] !== 255) {
                                opaque = false;
                            }
                            for (let channel = 0; channel < 3; ++channel) {
                                min[channel] = Math.min(min[channel], orig[so + channel]);
                                max[channel] = Math.max(max[channel], orig[so + channel]);
                            }
                        }
                    }
                    if (opaque && [0, 1, 2].some(channel => data[offset + channel] < min[channel] - 1
                        || data[offset + channel] > max[channel] + 1)) {
                        result.stripOutOfBounds += 1;
                    }
                } else {
                    // Partly covered strip pixel: blended by coverage (selection B left column / top row).
                    result.edgeBlendChecked += 1;
                    let bad = [0, 1, 2, 3].some(channel => Math.abs(data[offset + channel]
                        - (orig[offset + channel] + (blurred[offset + channel] - orig[offset + channel]) * cover)) > 2);
                    if (bad) {
                        result.edgeBlendMismatch += 1;
                    }
                }
            }
        }
        return result;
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
    let openMenu = async () => {
        await click('[id="menu.effects"]');
        await page.waitForFunction(() => document.getElementById('menu.effects.flipHorizontalEffect') !== null,
            null, {timeout: 5000});
        let submenuId = await menuSubmenu('Selection');
        assert(submenuId !== null, 'the Effects menu has a Selection submenu');
        await click('[id="' + submenuId + '"]');
        await page.waitForFunction(() => document.getElementById('menu.effects.blurSelectionEdgeEffect') !== null,
            null, {timeout: 5000});
    };
    let readDialog = () => app(() => {
        let dialog = document.querySelector('.effect-config-dialog');
        let content = dialog.querySelector('.effect-config-content');
        return {
            title: dialog.querySelector('.app-dialog-title strong').textContent,
            rows: content.querySelectorAll('.effect-config-row').length,
            inputs: content.querySelectorAll('input, select, textarea').length,
            notices: Array.from(content.querySelectorAll('.effect-config-notice')).map(note => note.textContent)
        };
    });
    let openDialog = async () => {
        await openMenu();
        await click('[id="menu.effects.blurSelectionEdgeEffect"]');
        await page.waitForSelector('.effect-config-dialog', {timeout: 5000});
        await page.waitForTimeout(150);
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
    let runEffect = async (name, shape) => {
        await setSelection(shape);
        await openDialog();
        let before = await selectionState();
        let added = await confirmDialog();
        assert(added === 1, name + ' adds exactly one history entry (got ' + added + ')');
        assert((await selectionState()) === before, name + ' leaves the selection unchanged (pixels only)');
        await shot(name);
    };

    // 1. Menu: Effects > Selection > Blur Selection Edge with the prepared icon; the Outline Selection entry, the
    //    other submenus and the root entries stay.
    await fillPattern();
    await setSelection(SELECTION_A);
    await openMenu();
    let entries = await app(() => {
        let entry = document.getElementById('menu.effects.blurSelectionEdgeEffect');
        let image = entry.querySelector('img.icon');
        return {
            text: (entry.querySelector('.text') || entry).textContent.trim(),
            src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0,
            outline: document.getElementById('menu.effects.outlineSelectionEffect') !== null
        };
    });
    await shot('menu');
    log('selection menu ' + JSON.stringify(entries));
    assert(entries.text === 'Blur Selection Edge', 'the entry is named Blur Selection Edge (' + entries.text + ')');
    assert(entries.src.endsWith('bb_blur_selection_edge_effect.png') && entries.loaded,
        'the prepared icon loads (' + entries.src + ')');
    assert(entries.outline, 'Outline Selection is still in the Selection submenu');
    await page.keyboard.press('Escape');
    await page.mouse.click(5, 400);
    await page.waitForTimeout(30);
    await click('[id="menu.effects"]');
    await page.waitForFunction(() => document.getElementById('menu.effects.flipHorizontalEffect') !== null,
        null, {timeout: 5000});
    let names = await app(() => Array.from(document.querySelectorAll('.drop-entry.submenu-entry')).map(element =>
        (element.querySelector('.text') || element).textContent.trim()));
    for (let name of ['Artistic', 'Blurs', 'Color', 'Distort', 'Noise', 'Object', 'Photo', 'Render', 'Selection', 'Stylize']) {
        assert(names.includes(name), 'the Effects menu still has the ' + name + ' submenu');
    }
    assert(await app(() => document.getElementById('menu.effects.flipVerticalEffect') !== null),
        'the root Effects entries (Flip) are still there');
    await page.keyboard.press('Escape');
    await page.mouse.click(5, 400);
    await page.waitForTimeout(30);

    // 2. Dialog: the plugin has no properties, so the dialog holds no controls (standard OK / Cancel preview).
    await setSelection(SELECTION_A);
    let state = await openDialog();
    log('dialog ' + JSON.stringify(state));
    await shot('dialog-defaults');
    assert(state.title === 'Blur Selection Edge', 'dialog title is Blur Selection Edge (' + state.title + ')');
    assert(state.rows === 0 && state.inputs === 0, 'the plugin has no controls: no rows or inputs ('
        + JSON.stringify(state) + ')');

    // 3. Cancel after the live preview: the preview shows the blurred edge, then pixels and history are restored.
    await page.waitForTimeout(300);
    let preview = await compare('A');
    log('preview comparison ' + JSON.stringify(preview));
    assert(preview.strip > 1000 && preview.stripChanged > 0.7 * preview.strip,
        'the live preview already blurs the edge strip (' + preview.stripChanged + ' of ' + preview.strip + ')');
    let beforeCancel = await historyLength();
    let selectionBefore = await selectionState();
    await cancelDialog();
    assert((await historyLength()) === beforeCancel, 'Cancel adds no history entry');
    assert((await changedCount()) === 0, 'Cancel restores the original image');
    assert((await selectionState()) === selectionBefore, 'Cancel leaves the selection unchanged');

    // 4. Selection A: hand-derived boundary samples and the full-layer comparison.
    await runEffect('selection-a', SELECTION_A);
    let samples = [
        // [x, y, blurred, why]
        [199, 200, false, 'outside the left edge: source'],
        [200, 200, true, 'inside, first pixel at the left edge: blurred'],
        [201, 260, false, 'inside, 2nd pixel from the edge: all four neighbours selected -> source'],
        [202, 260, false, 'inside, 3rd pixel from the edge: source'],
        [299, 260, true, 'inside, against the hole: blurred'],
        [300, 260, false, 'in the hole (outside the selection): source'],
        [330, 260, false, 'middle of the hole: source'],
        [360, 260, true, 'inside, right of the hole: blurred'],
        [361, 260, false, 'inside, 2nd pixel right of the hole: source'],
        [350, 200, false, 'deep inside: source'],
        [350, 150, true, 'top row of the rectangle: blurred'],
        [350, 151, false, 'second row of the rectangle: source'],
        [350, 149, false, 'above the rectangle: source'],
        [499, 350, true, 'right edge below the concave corner... (499,350) has neighbour (500,350) selected: source'],
        [599, 400, true, 'right edge of the offset rectangle: blurred'],
        [600, 400, false, 'right of the offset rectangle: source'],
        [150, 100, false, 'far outside the selection: source']
    ];
    // (499,350) is interior: its right neighbour (500,350) is part of the offset rectangle (y 300..499).
    samples[13] = [499, 350, false, 'next to the offset rectangle (neighbour (500,350) selected): source'];
    for (let [x, y, blurred, why] of samples) {
        let actual = await pixel(x, y);
        let source = await origPixel(x, y);
        let differs = actual.join() !== source.join();
        assert(differs === blurred, '(' + x + ',' + y + ') ' + why + ': ' + actual + ' vs source ' + source);
    }
    // Concave corner: (499, 299) is selected (rectangle 1), its lower neighbour (499, 300) is selected, right
    // neighbour (500, 299) is not (the offset rectangle starts at y 300): strip.
    let concave = await pixel(499, 299);
    let concaveSource = await origPixel(499, 299);
    assert(concave.join() !== concaveSource.join(), '(499,299) concave corner: blurred (' + concave + ')');
    let resultA = await compare('A');
    log('selection A comparison ' + JSON.stringify(resultA));
    assert(resultA.interiorChanged === 0, 'no interior pixel changed (' + resultA.interiorChanged + ')');
    assert(resultA.outsideChanged === 0, 'no pixel outside the selection changed (' + resultA.outsideChanged + ')');
    assert(resultA.strip > 1500 &&resultA.stripChanged > 0.9 * resultA.strip,
        'the edge strip is blurred (' + resultA.stripChanged + ' of ' + resultA.strip + ' strip pixels changed)');
    assert(resultA.stripBlurMismatch === 0,
        'strip pixels equal the Gaussian Blur radius 1 result (' + resultA.stripBlurMismatch + ' of '
        + resultA.fullStripChecked + ' differ)');
    assert(resultA.stripOutOfBounds === 0,
        'strip pixels stay inside the min / max of their 3x3 source neighbourhood (' + resultA.stripOutOfBounds + ')');
    let undoLength = await historyLength();
    await undo();
    assert((await historyLength()) === undoLength - 1 && (await changedCount()) === 0,
        'one undo removes the whole effect (history ' + undoLength + ' -> ' + (await historyLength()) + ')');

    // 5. Selection B (offset, anti-aliased edges).
    await runEffect('selection-b', SELECTION_B);
    let leftColumn = [await pixel(100, 180), await origPixel(100, 180)];
    let rightColumn = [await pixel(300, 180), await origPixel(300, 180)];
    log('selection B edge pixels left ' + JSON.stringify(leftColumn) + ' right ' + JSON.stringify(rightColumn));
    assert(leftColumn[0].join() !== leftColumn[1].join(),
        '(100,180) 75% covered, selected: blurred and blended with the source');
    assert(rightColumn[0].join() !== rightColumn[1].join(),
        '(300,180) 25% covered, outside the plugin region: still partly blended');
    assert((await pixel(99, 180)).join() === (await origPixel(99, 180)).join(), '(99,180) uncovered: source');
    assert((await pixel(301, 180)).join() === (await origPixel(301, 180)).join(), '(301,180) uncovered: source');
    assert((await pixel(101, 180)).join() === (await origPixel(101, 180)).join(),
        '(101,180) second pixel from the edge: source');
    assert((await pixel(299, 180)).join() !== (await origPixel(299, 180)).join(),
        '(299,180) last selected pixel: blurred');
    assert((await pixel(298, 180)).join() === (await origPixel(298, 180)).join(), '(298,180): source');
    assert((await pixel(200, 250)).join() !== (await origPixel(200, 250)).join(),
        '(200,250) 25% covered bottom row: partly blended');
    assert((await pixel(200, 251)).join() === (await origPixel(200, 251)).join(), '(200,251) uncovered: source');
    let resultB = await compare('B');
    log('selection B comparison ' + JSON.stringify(resultB));
    assert(resultB.interiorChanged === 0 && resultB.outsideChanged === 0,
        'selection B: interior and outside untouched (' + resultB.interiorChanged + ', ' + resultB.outsideChanged + ')');
    assert(resultB.stripBlurMismatch === 0 && resultB.stripOutOfBounds === 0,
        'selection B: fully covered strip pixels equal the blur and stay smooth ('
        + resultB.stripBlurMismatch + ', ' + resultB.stripOutOfBounds + ')');
    assert(resultB.edgeBlendChecked > 300 && resultB.edgeBlendMismatch === 0,
        'selection B: partly covered pixels are source + (blur - source) * coverage ('
        + resultB.edgeBlendMismatch + ' of ' + resultB.edgeBlendChecked + ' differ by more than 2)');
    await undo();
    assert((await changedCount()) === 0, 'undo after selection B restores the original image');

    // 6. No selection (whole canvas): only the canvas border pixels have a neighbour outside the region.
    await runEffect('whole-canvas', null);
    assert((await pixel(0, 300)).join() !== (await origPixel(0, 300)).join(), '(0,300) canvas border: blurred');
    assert((await pixel(799, 300)).join() !== (await origPixel(799, 300)).join(), '(799,300) canvas border: blurred');
    assert((await pixel(1, 300)).join() === (await origPixel(1, 300)).join(), '(1,300) one pixel in: source');
    assert((await pixel(400, 1)).join() === (await origPixel(400, 1)).join(), '(400,1) one pixel in: source');
    let resultWhole = await compare('none');
    log('whole canvas comparison ' + JSON.stringify(resultWhole));
    assert(resultWhole.interiorChanged === 0 && resultWhole.stripBlurMismatch === 0,
        'whole canvas: only the border strip changed, equal to the blur (' + resultWhole.interiorChanged + ', '
        + resultWhole.stripBlurMismatch + ')');
    assert(resultWhole.strip === 2 * 800 + 2 * 598, 'whole canvas strip is the canvas border (' + resultWhole.strip + ')');
    await undo();
    assert((await changedCount()) === 0, 'undo after the whole-canvas run restores the original image');
};
