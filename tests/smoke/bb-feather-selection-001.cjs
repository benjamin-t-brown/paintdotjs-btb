// bb-feather-selection-001: Effects > Selection > Feather Selection Pro (after BoltBait's Feather Selection Pro
// plugin v1.0, SelectionTools/FeatherSelectionEffectPlugin.cs).
// Level: real mouse clicks on Effects, the Selection submenu, the entry, the radius field, the checkbox and OK /
// Cancel. Selections and layer pixels are set or read through the app API (not real canvas drags). Expected values
// come from the plugin source, not from production code:
//   Properties: Amount1 = Feather Radius, Int32 default 1, range 1..10; Amount2 = "Combine alpha", bool, default on.
//   PreRender: work image white everywhere, black inside the selection region; Median (radius = Feather Radius,
//     percentile 100 = neighbourhood maximum, so the white grows into the selection by the radius); then Gaussian Blur
//     (same radius). R of the result is the falloff.
//   Render: Combine alpha on: alpha = trunc(alpha * (255 - R) / 255) for every pixel.
//           Off: alpha > 0 -> alpha = 255 - R; alpha 0 -> pixel unchanged. Colors never change.
//   The render rectangle is the selection: pixels outside the selection (and in holes) keep the source; partly
//   covered (anti-aliased) edge pixels are blended by coverage in the final composite. The selection is not changed.
// Facts derived by hand from this (no kernel needed): the white covers selected pixels whose distance to an
// unselected pixel is <= r, so a selected pixel k (0 = next to the edge) sees white within k - r .. k + r, hence it is
// untouched for k >= 2r and feathered at k = 0, and alpha never decreases going inward. The Gaussian kernel is the
// app's (gaussianBlur, shared with other effects); everything else is re-derived here by brute force.
module.exports = async ({page, app, shot, assert, log}) => {
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    assert(size.width === 800 && size.height === 600, 'blank document is 800x600 (the fixtures assume it)');

    // Selection A: rectangle x 200..499, y 150..399 with a hole x 300..359, y 230..289, plus an offset rectangle
    // x 500..599, y 300..499.
    let SELECTION_A = {add: [[200, 150, 300, 250], [500, 300, 100, 200]], sub: [[300, 230, 60, 60]]};
    // Selection B: offset rectangle 100.25..300.25 x 100.25..250.25 (anti-aliased edges).
    let SELECTION_B = {add: [[100.25, 100.25, 200, 150]], sub: []};

    // Source: color pattern, alpha 255 except alpha 128 from x = 480 and a fully transparent block
    // x 220..239, y 160..239.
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
                let clear = x >= 220 && x < 240 && y >= 160 && y < 240;
                image.data[offset + 3] = clear ? 0 : (x >= 480 ? 128 : 255);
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
    // Alpha values of a row / column run: [[x, y], ...] -> alphas in the layer.
    let alphas = points => app(points => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(0, 0, surface.getWidth(), surface.getHeight()).data;
        return points.map(([x, y]) => data[(y * surface.getWidth() + x) * 4 + 3]);
    }, points);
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
    // Full-layer comparison against a brute-force re-derivation of the plugin:
    //   white(p) = some unselected pixel q (on the canvas) with |p - q|^2 <= r^2   (Median percentile 100, disc)
    //   R = red of the Gaussian Blur(radius r) of the gray image (white 255, else 0)
    //   expected alpha: combine -> trunc(A * (255 - R) / 255); else A > 0 ? 255 - R : A
    // Reported: fullChecked / fullMismatch (coverage-1 selected pixels: alpha within 1 and colors equal),
    // outsideChanged (coverage 0 pixels differing from the source), partChecked / partMismatch (partly covered pixels
    // against source + (expected - source) * coverage, tolerance 2), colorChanged (any color channel changed) and
    // featheredCount (selected pixels whose alpha changed).
    let compare = cfg => app(cfg => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let data = surface.context.getImageData(0, 0, width, height).data;
        let orig = window.__orig;
        let inRect = (x, y, rect) => x >= rect[0] && x < rect[0] + rect[2] && y >= rect[1] && y < rect[1] + rect[3];
        let coverage1 = (value, start, length) =>
            Math.max(0, Math.min(value + 1, start + length) - Math.max(value, start));
        let selectedA = (x, y) => [[200, 150, 300, 250], [500, 300, 100, 200]].some(rect => inRect(x, y, rect))
            && !inRect(x, y, [300, 230, 60, 60]);
        // Shape B coverage is read from the app's rasterized selection (the canvas anti-aliasing is not exactly the
        // area product at the corners); only the coverage comes from there, never the effect result.
        let rasterized = cfg.shape === 'B'
            ? BitmapEffectEngine.createSelectionMask(width, height, window.app.getActiveDocumentWorkspace().getSelection())
            : null;
        let coverage = (x, y) => cfg.shape === 'A' ? (selectedA(x, y) ? 1 : 0)
            : rasterized[y * width + x] / 255;
        // The analytic area (for a sanity check of the rasterized coverage).
        let area = (x, y) => coverage1(x, 100.25, 200) * coverage1(y, 100.25, 150);
        // The plugin's region is not anti-aliased: a pixel is selected when at least half covered (analytic area).
        let selected = (x, y) => (cfg.shape === 'A' ? coverage(x, y) : area(x, y)) >= 0.5;
        let r = cfg.radius;
        let gray = new ImageData(width, height);
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let white = false;
                for (let dy = -r; dy <= r && !white; ++dy) {
                    for (let dx = -r; dx <= r; ++dx) {
                        let qx = x + dx;
                        let qy = y + dy;
                        if (dx * dx + dy * dy <= r * r && qx >= 0 && qx < width && qy >= 0 && qy < height
                            && !selected(qx, qy)) {
                            white = true;
                            break;
                        }
                    }
                }
                let offset = (y * width + x) * 4;
                gray.data[offset] = gray.data[offset + 1] = gray.data[offset + 2] = white ? 255 : 0;
                gray.data[offset + 3] = 255;
            }
        }
        let blurred = BitmapEffectEngine.gaussianBlur(gray, width, height, r, 0).data;
        let result = {fullChecked: 0, fullMismatch: 0, outsideChanged: 0, partChecked: 0, partMismatch: 0,
            colorChanged: 0, featheredCount: 0, maxFalloff: 0};
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let offset = (y * width + x) * 4;
                let cover = coverage(x, y);
                let a = orig[offset + 3];
                let red = blurred[offset];
                let expected = cfg.combine ? Math.trunc(a * ((255 - red) / 255)) : (a > 0 ? 255 - red : a);
                // The layer is a canvas with premultiplied alpha, so the colors of a pixel whose alpha was lowered
                // are quantized to about 255 / alpha steps; allow that, and skip fully transparent results.
                let slack = 1 + Math.ceil(255 / Math.max(1, data[offset + 3]));
                if (data[offset + 3] > 0 && [0, 1, 2].some(channel =>
                    Math.abs(data[offset + channel] - orig[offset + channel]) > slack)) {
                    result.colorChanged += 1;
                }
                if (cover === 0) {
                    if (data[offset + 3] !== a) {
                        result.outsideChanged += 1;
                    }
                } else if (cover === 1) {
                    result.fullChecked += 1;
                    if (Math.abs(data[offset + 3] - expected) > 1) {
                        result.fullMismatch += 1;
                    }
                    if (data[offset + 3] !== a) {
                        result.featheredCount += 1;
                    }
                } else {
                    result.partChecked += 1;
                    if (Math.abs(data[offset + 3] - (a + (expected - a) * cover)) > 2) {
                        result.partMismatch += 1;
                    }
                }
            }
        }
        return result;
    }, cfg);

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
        await page.waitForFunction(() => document.getElementById('menu.effects.featherSelectionEffect') !== null,
            null, {timeout: 5000});
    };
    let closeMenu = async () => {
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
                value: input.value, min: input.min, max: input.max,
                label: (input.closest('.effect-config-row').querySelector('label') || {textContent: ''}).textContent.trim()
            })),
            others: content.querySelectorAll('input[type=color], select, textarea').length,
            checkboxes: Array.from(content.querySelectorAll('input[type=checkbox]')).map(input => ({
                checked: input.checked,
                text: input.closest('label').textContent.trim()
            })),
            notices: Array.from(content.querySelectorAll('.effect-config-notice')).map(note => note.textContent)
        };
    });
    let openDialog = async () => {
        await openMenu();
        await click('[id="menu.effects.featherSelectionEffect"]');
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
    // The dialog remembers the last used values, so every run sets every control.
    let configure = async cfg => {
        await page.fill('.effect-config-content input[type=number] >> nth=0', String(cfg.radius));
        let checked = await app(() => document.querySelector('.effect-config-content input[type=checkbox]').checked);
        if (checked !== cfg.combine) {
            await click('.effect-config-content input[type=checkbox]');
        }
        await page.waitForTimeout(400);
        let now = await app(() => document.querySelector('.effect-config-content input[type=checkbox]').checked);
        assert(now === cfg.combine, 'Combine alpha is ' + cfg.combine + ' after the click (' + now + ')');
    };
    let runEffect = async (cfg, name) => {
        await setSelection(cfg.shape === 'A' ? SELECTION_A : SELECTION_B);
        await openDialog();
        await configure(cfg);
        await shot('dialog-' + name);
        let before = await selectionState();
        let added = await confirmDialog();
        assert(added === 1, name + ' adds exactly one history entry (got ' + added + ')');
        assert((await selectionState()) === before, name + ' leaves the selection unchanged (pixels only)');
        await shot(name);
    };
    // Alphas along the run starting at (x, y) in direction (dx, dy), `count` pixels.
    let run = (x, y, dx, dy, count) => alphas(Array.from({length: count}, (_, k) => [x + dx * k, y + dy * k]));
    let nondecreasing = values => values.every((value, index) => index === 0 || value >= values[index - 1]);

    // 1. Menu entry with the prepared icon; neighbours and other submenus stay.
    await fillPattern();
    await setSelection(SELECTION_A);
    await openMenu();
    let entries = await app(() => {
        let entry = document.getElementById('menu.effects.featherSelectionEffect');
        let image = entry.querySelector('img.icon');
        return {
            text: (entry.querySelector('.text') || entry).textContent.trim(),
            src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0,
            outline: document.getElementById('menu.effects.outlineSelectionEffect') !== null,
            blur: document.getElementById('menu.effects.blurSelectionEdgeEffect') !== null
        };
    });
    await shot('menu');
    log('selection menu ' + JSON.stringify(entries));
    assert(entries.text === 'Feather Selection Pro', 'the entry is named Feather Selection Pro (' + entries.text + ')');
    assert(entries.src.endsWith('bb_feather_selection_effect.png') && entries.loaded,
        'the prepared icon loads (' + entries.src + ')');
    assert(entries.outline && entries.blur, 'Outline Selection and Blur Selection Edge are still in the submenu');
    await closeMenu();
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
    await closeMenu();

    // 2. Dialog: Feather Radius 1..10 default 1, Combine alpha default on, no other controls, no note.
    //    (The canvas click that closes the menu clears the selection, so it is set again.)
    await setSelection(SELECTION_A);
    let state = await openDialog();
    log('dialog ' + JSON.stringify(state));
    await shot('dialog-defaults');
    assert(state.title === 'Feather Selection Pro', 'dialog title is Feather Selection Pro (' + state.title + ')');
    assert(state.numbers.length === 1 && state.numbers[0].label === 'Feather Radius'
        && state.numbers[0].value === '1' && state.numbers[0].min === '1' && state.numbers[0].max === '10',
        'Feather Radius is 1..10, default 1 (' + JSON.stringify(state.numbers) + ')');
    assert(state.checkboxes.length === 1 && state.checkboxes[0].text === 'Combine alpha'
        && state.checkboxes[0].checked === true, 'Combine alpha is a checkbox, default on ('
        + JSON.stringify(state.checkboxes) + ')');
    assert(state.others === 0, 'no other controls (' + state.others + ')');
    assert(state.notices.length === 0, 'no whole-canvas note with a selection (' + JSON.stringify(state.notices) + ')');

    // 3. Cancel after a live preview restores the image and adds no history entry.
    await configure({radius: 5, combine: true});
    await page.waitForTimeout(300);
    let previewChanged = await changedCount();
    log('preview changed pixels ' + previewChanged);
    assert(previewChanged > 1000, 'the live preview already feathers the edge (' + previewChanged + ' pixels)');
    await shot('preview');
    let beforeCancel = await historyLength();
    let selectionBefore = await selectionState();
    await cancelDialog();
    assert((await historyLength()) === beforeCancel, 'Cancel adds no history entry');
    assert((await changedCount()) === 0, 'Cancel restores the original image');
    assert((await selectionState()) === selectionBefore, 'Cancel leaves the selection unchanged');

    // 4. Whole canvas selected: the plugin's "Entire canvas selected" error note is shown.
    await setSelection(null);
    let whole = await openDialog();
    log('whole-canvas dialog ' + JSON.stringify(whole.notices));
    await shot('dialog-whole-canvas');
    assert(whole.notices.length === 1 && whole.notices[0].includes('Error: Entire canvas selected.'),
        'the whole-canvas note is shown (' + JSON.stringify(whole.notices) + ')');
    await cancelDialog();

    // 5. Selection A, strength 1 (combine on).
    await runEffect({shape: 'A', radius: 1, combine: true}, 'a-r1');
    let cmp1 = await compare({shape: 'A', radius: 1, combine: true});
    log('A r1 comparison ' + JSON.stringify(cmp1));
    assert(cmp1.fullMismatch === 0 && cmp1.partChecked === 0, 'r=1: every selected pixel matches the plugin math ('
        + cmp1.fullMismatch + ' of ' + cmp1.fullChecked + ' differ)');
    assert(cmp1.outsideChanged === 0, 'r=1: nothing outside the selection or in the hole changed (' + cmp1.outsideChanged + ')');
    assert(cmp1.colorChanged === 0, 'r=1: colors are never changed (' + cmp1.colorChanged + ')');
    assert(cmp1.featheredCount > 1500, 'r=1: the edge is feathered (' + cmp1.featheredCount + ' pixels)');
    let left1 = await run(200, 200, 1, 0, 8);
    let hole1 = await run(299, 260, -1, 0, 8);
    let holeRight1 = await run(360, 260, 1, 0, 8);
    let top1 = await run(350, 150, 0, 1, 8);
    log('r1 alphas left ' + left1 + ' hole ' + hole1 + ' holeRight ' + holeRight1 + ' top ' + top1);
    for (let [label, values] of [['left edge', left1], ['hole left side', hole1], ['hole right side', holeRight1],
        ['top edge', top1]]) {
        assert(values[0] < 255 && values[0] > 0, 'r=1 ' + label + ': first pixel is feathered (' + values[0] + ')');
        assert(nondecreasing(values), 'r=1 ' + label + ': alpha rises going inward (' + values + ')');
        assert(values.slice(2).every(value => value === 255), 'r=1 ' + label + ': untouched from k = 2r (' + values + ')');
    }
    // Outside / hole / far inside samples.
    assert((await pixel(199, 200)).join() === (await origPixel(199, 200)).join(), '(199,200) outside the edge: source');
    assert((await pixel(330, 260)).join() === (await origPixel(330, 260)).join(), '(330,260) middle of the hole: source');
    assert((await pixel(300, 260)).join() === (await origPixel(300, 260)).join(), '(300,260) in the hole: source');
    assert((await pixel(350, 200)).join() === (await origPixel(350, 200)).join(), '(350,200) deep inside: source');
    assert((await pixel(150, 100)).join() === (await origPixel(150, 100)).join(), '(150,100) far outside: source');
    let singleUndo = await historyLength();
    await undo();
    assert((await historyLength()) === singleUndo - 1 && (await changedCount()) === 0,
        'one undo removes the whole effect (history ' + singleUndo + ' -> ' + (await historyLength()) + ')');

    // 6. Selection A, strength 5 (combine on): wider falloff, same boundary rules.
    await runEffect({shape: 'A', radius: 5, combine: true}, 'a-r5');
    let cmp5 = await compare({shape: 'A', radius: 5, combine: true});
    log('A r5 comparison ' + JSON.stringify(cmp5));
    assert(cmp5.fullMismatch === 0, 'r=5: every selected pixel matches the plugin math (' + cmp5.fullMismatch + ' of '
        + cmp5.fullChecked + ' differ)');
    assert(cmp5.outsideChanged === 0 && cmp5.colorChanged === 0,
        'r=5: nothing outside changed, colors unchanged (' + cmp5.outsideChanged + ', ' + cmp5.colorChanged + ')');
    assert(cmp5.featheredCount > 2 * cmp1.featheredCount,
        'r=5 feathers a wider band than r=1 (' + cmp5.featheredCount + ' vs ' + cmp1.featheredCount + ')');
    let left5 = await run(200, 200, 1, 0, 16);
    let hole5 = await run(299, 260, -1, 0, 16);
    let top5 = await run(350, 150, 0, 1, 16);
    log('r5 alphas left ' + left5 + ' hole ' + hole5 + ' top ' + top5);
    for (let [label, values] of [['left edge', left5], ['hole left side', hole5], ['top edge', top5]]) {
        assert(values[0] > 0 && values[0] < left1[0], 'r=5 ' + label + ': first pixel is more transparent than at r=1 ('
            + values[0] + ' vs ' + left1[0] + ')');
        assert(nondecreasing(values), 'r=5 ' + label + ': alpha rises going inward (' + values + ')');
        assert(values.slice(10).every(value => value === 255), 'r=5 ' + label + ': untouched from k = 2r (' + values + ')');
        assert(values[5] < 255, 'r=5 ' + label + ': the falloff reaches at least r + 1 pixels in (' + values[5] + ')');
    }
    // The falloff does not leak across the hole or edge: pixels outside are exactly the source.
    assert((await run(199, 200, -1, 0, 8)).every(value => value === 255), 'r=5: pixels left of the edge keep alpha 255');
    await undo();
    assert((await changedCount()) === 0, 'undo restores the original image');

    // 7. Combine alpha off at strength 3: alpha > 0 becomes 255 - R, alpha 0 stays.
    await runEffect({shape: 'A', radius: 3, combine: false}, 'a-r3-no-combine');
    let cmp3 = await compare({shape: 'A', radius: 3, combine: false});
    log('A r3 no-combine comparison ' + JSON.stringify(cmp3));
    assert(cmp3.fullMismatch === 0 && cmp3.outsideChanged === 0 && cmp3.colorChanged === 0,
        'Combine off: matches the plugin math, nothing outside, colors unchanged (' + cmp3.fullMismatch + ', '
        + cmp3.outsideChanged + ', ' + cmp3.colorChanged + ')');
    assert((await alphas([[490, 200]]))[0] === 255, '(490,200) alpha 128 deep inside becomes 255 with Combine off');
    assert((await alphas([[230, 200]]))[0] === 0, '(230,200) alpha 0 stays 0 with Combine off');
    await undo();
    assert((await changedCount()) === 0, 'undo restores the original image');
    await runEffect({shape: 'A', radius: 3, combine: true}, 'a-r3-combine');
    assert((await alphas([[490, 200]]))[0] === 128, '(490,200) alpha 128 deep inside stays 128 with Combine on');
    assert((await alphas([[230, 200]]))[0] === 0, '(230,200) alpha 0 stays 0 with Combine on');
    await undo();

    // 8. Selection B (offset rectangle, anti-aliased edges): the visible selection and the pixel result differ at
    //    the edge: partly covered pixels blend between the source and the feathered value by coverage.
    await runEffect({shape: 'B', radius: 2, combine: true}, 'b-r2');
    let cmpB = await compare({shape: 'B', radius: 2, combine: true});
    log('B r2 comparison ' + JSON.stringify(cmpB));
    assert(cmpB.fullMismatch === 0 && cmpB.outsideChanged === 0 && cmpB.colorChanged === 0,
        'B: selected pixels match, outside untouched, colors unchanged (' + cmpB.fullMismatch + ', '
        + cmpB.outsideChanged + ', ' + cmpB.colorChanged + ')');
    assert(cmpB.partChecked > 300 && cmpB.partMismatch === 0,
        'B: partly covered pixels are source + (feathered - source) * coverage (' + cmpB.partMismatch + ' of '
        + cmpB.partChecked + ' differ)');
    assert((await alphas([[99, 180], [301, 180]])).every(value => value === 255), 'B: uncovered neighbours keep alpha 255');
    await undo();
    assert((await changedCount()) === 0, 'undo after B restores the original image');
};
