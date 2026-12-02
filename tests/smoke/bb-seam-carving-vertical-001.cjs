// bb-seam-carving-vertical-001: Effects > Photo > Seam Carving - Vertical (after BoltBait's Seam Carving
// plugin v4.5, SeamCarvingEffectPlugin.cs, display name "Seam Carving - Vertical").
// Level: real mouse clicks on Effects, the Photo submenu, the entry and OK / Cancel; the amount is typed
// with page.fill (real input events). Selections, history and pixels are set or read through the app API.
//
// Expected values are derived from the plugin source, not from production code:
//   - The surface keeps its size. A cut removes one pixel per ROW along a seam (top to bottom) over the
//     WHOLE image; the pixels to the right move left one column and the last COLUMN becomes transparent.
//   - A seam may start only on an opaque pixel of row 0; the first start column with the lowest cost wins;
//     each step takes the opaque neighbour (straight, then left, then right; each later one only if strictly
//     closer in squared RGB distance) closest to the previously chosen pixel.
//   - The selection only limits which result pixels are written.
// Fixture "stripe" (800x600, so width != height): noise (adjacent pixels always differ) except a staircase
// of one color C: column 650 + floor(y / 200) (650, 651, 652 with diagonal steps at y = 200 and 400). It is
// the only zero-cost seam, so exactly that staircase is removed. This is deliberately not the transpose of
// the Horizontal probe's fixture (different size of the seam axis: 600 rows, 800 columns).
// Fixture "cols": a color per column, row 0 transparent for columns 0..9 (tie rule: first opaque start).
// A second, independent transcription of the C# (lists, no pruning) checks Amount > 1.
module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    assert(size.width === 800 && size.height === 600, 'blank document is 800x600 (the fixtures assume it)');

    let fillFixture = fixture => app(fixture => {
        let workspace = window.app.getActiveDocumentWorkspace();
        let layer = workspace.getActiveLayer();
        let surface = layer.getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let image = new ImageData(width, height);
        let clashes = 0;
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let offset = (y * width + x) * 4;
                let color;
                if (fixture === 'stripe') {
                    if (x === 650 + Math.floor(y / 200)) {
                        color = [10, 200, 30, 255];
                    } else {
                        color = [(x * 53 + y * 97) % 251, (x * 29 + y * 61) % 241, (x * 13 + y * 7) % 239, 255];
                        if (color[0] === 10 && color[1] === 200 && color[2] === 30) {
                            clashes += 1;
                        }
                    }
                } else {
                    color = y === 0 && x < 10 ? [0, 0, 0, 0] : [x % 256, (x * 3) % 256, 255 - (x % 200), 255];
                }
                image.data.set(color, offset);
            }
        }
        surface.context.putImageData(image, 0, 0);
        layer.invalidate();
        window.__orig = new Uint8ClampedArray(surface.context.getImageData(0, 0, width, height).data);
        return clashes;
    }, fixture);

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
    let surfaceSize = () => app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return surface.getWidth() + 'x' + surface.getHeight();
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
    // Compares the layer with the derived expectation for one cut of 'stripe'; rect (or null) is the
    // selection: outside it the original must be unchanged.
    let compareStripe = rect => app(rect => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let data = surface.context.getImageData(0, 0, width, height).data;
        let source = (x, y) => Array.from(window.__orig.slice((y * width + x) * 4, (y * width + x) * 4 + 4));
        let mismatches = 0;
        let first = null;
        let insideChanged = 0;
        for (let y = 0; y < height; ++y) {
            let seam = 650 + Math.floor(y / 200);
            for (let x = 0; x < width; ++x) {
                let inside = rect === null
                    || (x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height);
                let expected = !inside ? source(x, y)
                    : x < seam ? source(x, y) : x < width - 1 ? source(x + 1, y) : [0, 0, 0, 0];
                let actual = Array.from(data.slice((y * width + x) * 4, (y * width + x) * 4 + 4));
                if (expected.some((channel, index) => channel !== actual[index])) {
                    mismatches += 1;
                    first = first || {x, y, expected, actual};
                }
                if (inside && actual.some((channel, index) => channel !== source(x, y)[index])) {
                    insideChanged += 1;
                }
            }
        }
        return {mismatches, first, insideChanged};
    }, rect);
    // Independent reference: a transcription of the Vertical plugin's OnSetRenderInfo + FindNearestColor with
    // lists, run on the original pixels (window.__orig); compared with the layer.
    let compareReference = amount => app(amount => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let data = surface.context.getImageData(0, 0, width, height).data;
        // wrk[x][y], as the plugin's wrk[x, y].
        let wrk = [];
        for (let x = 0; x < width; ++x) {
            wrk.push([]);
            for (let y = 0; y < height; ++y) {
                let o = (y * width + x) * 4;
                wrk[x].push({r: window.__orig[o], g: window.__orig[o + 1], b: window.__orig[o + 2], a: window.__orig[o + 3]});
            }
        }
        let transparent = {r: 0, g: 0, b: 0, a: 0};
        let nearest = (color, c1, c2, c3) => {
            let dist = (p, q) => (p.r - q.r) ** 2 + (p.g - q.g) ** 2 + (p.b - q.b) ** 2;
            let best = dist(color, c2);
            if (c2.a !== 255) {
                best = Number.MAX_SAFE_INTEGER;
            }
            let result = 0;
            let chosen = c2;
            if (c1.a === 255) {
                let d = dist(color, c1);
                if (d < best) {
                    best = d;
                    result = -1;
                    chosen = c1;
                }
            }
            if (c3.a === 255) {
                let d = dist(color, c3);
                if (d < best) {
                    best = d;
                    result = 1;
                    chosen = c3;
                }
            }
            return {move: result, distance: best, color: chosen};
        };
        let cuts = 0;
        for (let i = 0; i < amount; ++i) {
            let num = Number.MAX_SAFE_INTEGER;
            let list = [];
            for (let j = 0; j < width; ++j) {
                let list2 = [j];
                let num2 = 0;
                let column = j;
                let color = wrk[column][0];
                if (color.a === 255) {
                    for (let k = 1; k < height; ++k) {
                        let left = column > 0 ? wrk[column - 1][k] : transparent;
                        let mid = wrk[column][k];
                        let right = column < width - 2 ? wrk[column + 1][k] : transparent;
                        if (left.a === 255 || mid.a === 255 || right.a === 255) {
                            let found = nearest(color, left, mid, right);
                            column += found.move;
                            num2 += found.distance;
                            color = found.color;
                            list2.push(column);
                        } else {
                            num2 = Number.MAX_SAFE_INTEGER;
                            break;
                        }
                    }
                } else {
                    num2 = Number.MAX_SAFE_INTEGER;
                }
                if (num2 !== Number.MAX_SAFE_INTEGER && num2 < num) {
                    list = list2;
                    num = num2;
                }
            }
            if (num === Number.MAX_SAFE_INTEGER) {
                continue;
            }
            cuts += 1;
            for (let l = 0; l < height; ++l) {
                for (let m = 0; m < width; ++m) {
                    if (m >= list[l]) {
                        wrk[m][l] = m < width - 1 ? wrk[m + 1][l] : transparent;
                    }
                }
            }
        }
        let mismatches = 0;
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let o = (y * width + x) * 4;
                let p = wrk[x][y];
                if (data[o] !== p.r || data[o + 1] !== p.g || data[o + 2] !== p.b || data[o + 3] !== p.a) {
                    mismatches += 1;
                }
            }
        }
        return {mismatches, cuts};
    }, amount);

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
        await page.waitForFunction(() => document.getElementById('menu.effects.seamCarvingVerticalEffect') !== null,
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
        let notice = content.querySelector('.effect-config-notice');
        return {
            title: dialog.querySelector('.app-dialog-title strong').textContent,
            icon: (dialog.querySelector('.app-dialog-title img') || {getAttribute: () => null}).getAttribute('src'),
            labels: Array.from(content.querySelectorAll('.effect-config-row label')).map(label => label.textContent.trim()),
            numbers: Array.from(content.querySelectorAll('input[type=number]')).map(input => ({
                value: input.value, min: input.min, max: input.max, step: input.step
            })),
            ranges: content.querySelectorAll('input[type=range]').length,
            others: content.querySelectorAll('select, input[type=color], input[type=checkbox], textarea').length,
            notice: notice === null ? null : notice.textContent
        };
    });
    let openDialog = async () => {
        await openMenu();
        await click('[id="menu.effects.seamCarvingVerticalEffect"]');
        await page.waitForSelector('.effect-config-dialog', {timeout: 5000});
        await page.waitForTimeout(50);
        return readDialog();
    };
    let confirmDialog = async () => {
        let before = await historyLength();
        await click('.effect-config-dialog button[type=submit]');
        await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 15000});
        await page.waitForFunction(count => window.app.getActiveDocumentWorkspace().getHistory()
            .getUndoStack().length > count, before, {timeout: 15000}).catch(() => {});
        return (await historyLength()) - before;
    };
    let setAmount = async amount => {
        await page.fill('.effect-config-content input[type=number]', String(amount));
        await page.waitForTimeout(300);
    };
    let runEffect = async (amount, name, rect) => {
        await setSelection(rect);
        let state = await openDialog();
        await setAmount(amount);
        await shot('dialog-' + name);
        let added = await confirmDialog();
        await shot(name);
        return {added, state};
    };

    // 1. Menu entry, icon, neighbors.
    assert(await fillFixture('stripe') === 0, 'fixture: no noise pixel equals the stripe color');
    await setSelection(null);
    await openMenu();
    let entries = await app(() => {
        let entry = document.getElementById('menu.effects.seamCarvingVerticalEffect');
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
    assert(entries.text === 'Seam Carving - Vertical', 'the entry is named Seam Carving - Vertical (' + entries.text + ')');
    assert(entries.src.endsWith('bb_seam_carving_vertical_effect.png') && entries.loaded,
        'the prepared icon loads (' + entries.src + ')');
    for (let name of ['Landscape', 'Vignette', 'Glow', 'Sharpen', 'Meme Maker', 'Seam Carving - Horizontal']) {
        assert(entries.names.some(entry => entry.startsWith(name)), 'Photo still lists ' + name);
    }
    let horizontalIcon = await app(() => document.getElementById('menu.effects.seamCarvingHorizontalEffect')
        .querySelector('img.icon').getAttribute('src'));
    assert(horizontalIcon.endsWith('bb_seam_carving_horizontal_effect.png'), 'the Horizontal entry keeps its own icon');
    await closeMenus();

    // 2. Dialog: one integer control, "Amount to cut", 0..200, default 1; no selection, so no notice.
    await setSelection(null);
    let state = await openDialog();
    log('dialog ' + JSON.stringify(state));
    await shot('dialog-defaults');
    assert(state.icon !== null && state.icon.endsWith('bb_seam_carving_vertical_effect.png'), 'the dialog title shows the icon (' + state.icon + ')');
    assert(state.title.includes('Seam Carving - Vertical'), 'dialog title (' + state.title + ')');
    assert(state.numbers.length === 1 && state.ranges === 1, 'a single slider with a number box (' + JSON.stringify(state.numbers) + ')');
    assert(state.numbers[0].value === '1' && state.numbers[0].min === '0' && state.numbers[0].max === '200'
        && state.numbers[0].step === '1', 'Amount is an integer 0..200 defaulting to 1');
    assert(state.labels.includes('Amount to cut'), 'the control is captioned "Amount to cut" (' + state.labels + ')');
    assert(state.others === 0, 'no further controls');
    assert(state.notice === null, 'no selection: no selection notice');

    // 3. Cancel after changing the value: the preview shows the cut, Cancel restores everything.
    await setAmount(3);
    let previewDiff = await changedCount();
    assert(previewDiff > 100000, 'the live preview cuts the image (' + previewDiff + ' pixels differ)');
    let before = await historyLength();
    await click('.effect-config-footer button[type=button]');
    await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    assert((await changedCount()) === 0, 'Cancel restores the original pixels');
    assert((await surfaceSize()) === '800x600', 'size unchanged after Cancel');

    // 4. Amount 1 without a selection: exactly the staircase is removed, the last column is transparent.
    let run = await runEffect(1, 'cut1', null);
    assert(run.added === 1, 'OK adds one history entry (got ' + run.added + ')');
    let result = await compareStripe(null);
    log('amount 1 vs derived result: ' + JSON.stringify(result));
    assert(result.mismatches === 0, 'amount 1 equals the derived result (staircase removed) for all 480000 pixels: '
        + JSON.stringify(result.first));
    assert((await surfaceSize()) === '800x600', 'the surface keeps its 800x600 size (the reduced width is shown as transparency)');
    for (let y of [0, 199, 200, 399, 400, 599]) {
        let right = await pixel(799, y);
        assert(right.join() === '0,0,0,0', 'right column pixel (799,' + y + ') is transparent: ' + right);
        assert((await pixel(798, y))[3] === 255, 'only the right edge column is vacated at y=' + y);
        let atSeam = await pixel(650 + Math.floor(y / 200), y);
        assert(atSeam.join() !== '10,200,30,255', 'the stripe color is gone at the seam position for y=' + y);
    }
    // The bottom row is NOT transparent (that would be the Horizontal behavior).
    assert((await pixel(100, 599))[3] === 255, 'the bottom row stays opaque (width, not height, is reduced)');
    // Hand-derived samples: row 0 removed column 650, row 250 column 651, row 599 column 652.
    let src = (x, y) => [(x * 53 + y * 97) % 251, (x * 29 + y * 61) % 241, (x * 13 + y * 7) % 239, 255];
    assert((await pixel(650, 0)).join() === src(651, 0).join(), '(650,0) now holds the old (651,0)');
    assert((await pixel(651, 250)).join() === src(652, 250).join(), '(651,250) now holds the old (652,250)');
    assert((await pixel(649, 199)).join() === src(649, 199).join() && (await pixel(650, 199)).join() === src(651, 199).join(),
        'row 199 (seam column 650): (649,199) unchanged, (650,199) holds the old (651,199)');
    assert((await pixel(650, 200)).join() === src(650, 200).join() && (await pixel(651, 200)).join() === src(652, 200).join(),
        'row 200 (diagonal step, seam column 651): (650,200) unchanged, (651,200) holds the old (652,200)');
    assert((await pixel(652, 599)).join() === src(653, 599).join() && (await pixel(651, 599)).join() === src(651, 599).join(),
        '(651,599) is left of the seam (column 652) and unchanged; (652,599) holds the old (653,599)');
    assert((await pixel(100, 300)).join() === src(100, 300).join(), 'columns left of the seam are unchanged');
    await undo();
    assert((await changedCount()) === 0, 'one Undo restores the original');

    // 5. Selection boundary: the seam is found over the whole image; only the selection receives the result.
    let S = {x: 640, y: 100, width: 80, height: 300};
    await setSelection(S);
    let withSelection = await openDialog();
    log('dialog with selection ' + JSON.stringify(withSelection));
    await shot('dialog-selection');
    assert(withSelection.notice !== null && withSelection.notice.includes('not designed to work with selections')
        && withSelection.notice.includes('Ctrl-D'), 'a selection shows the plugin notice: ' + withSelection.notice);
    await setAmount(1);
    let addedSelected = await confirmDialog();
    await shot('cut1-selection');
    assert(addedSelected === 1, 'OK with a selection adds one history entry');
    let selected = await compareStripe(S);
    log('selection (640,100) 80x300 vs derived result: ' + JSON.stringify(selected));
    assert(selected.mismatches === 0, 'inside the selection the whole-image carve, outside the original: ' + JSON.stringify(selected.first));
    assert(selected.insideChanged > 0, 'pixels inside the selection changed (' + selected.insideChanged + ')');
    let lastSelectedColumn = await pixel(719, 150);
    assert(lastSelectedColumn.join() === src(720, 150).join(), 'the selection right column (719,150) holds the old (720,150), not transparency: ' + lastSelectedColumn);
    assert((await pixel(799, 150)).join() === src(799, 150).join(), 'outside the selection the right column is not made transparent');
    await undo();
    assert((await changedCount()) === 0, 'one Undo restores the original');

    // 6. Amount 0 changes nothing; Amount 3 matches the independent reference port.
    let zero = await runEffect(0, 'cut0', null);
    assert(zero.added === 1 && (await changedCount()) === 0, 'Amount 0: one history entry, no pixel changes');
    await undo();
    let three = await runEffect(3, 'cut3', null);
    assert(three.added === 1, 'Amount 3 adds a single history entry (got ' + three.added + ')');
    let reference = await compareReference(3);
    log('amount 3 vs reference port: ' + JSON.stringify(reference));
    assert(reference.cuts === 3 && reference.mismatches === 0, 'Amount 3 equals the reference port (' + JSON.stringify(reference) + ')');
    for (let y of [0, 300, 599]) {
        for (let x of [797, 798, 799]) {
            assert((await pixel(x, y)).join() === '0,0,0,0', 'the last 3 columns are transparent: (' + x + ',' + y + ')');
        }
        assert((await pixel(796, y))[3] === 255, '(796,' + y + ') is still opaque');
    }
    await undo();
    assert((await changedCount()) === 0, 'one Undo restores the original');

    // 7. Tie ordering and start columns: a color per column, row 0 transparent for columns 0..9. Every
    // straight seam costs 0, so the first column whose row-0 pixel is opaque (column 10) is cut.
    await fillFixture('cols');
    let colsRun = await runEffect(1, 'cols', null);
    assert(colsRun.added === 1, 'cols fixture: one history entry');
    let colColor = x => [x % 256, (x * 3) % 256, 255 - (x % 200), 255];
    assert((await pixel(9, 0)).join() === '0,0,0,0', 'column 9 (left of the seam, transparent in row 0) is unchanged');
    assert((await pixel(9, 5)).join() === colColor(9).join(), 'column 9 is unchanged for y=5');
    assert((await pixel(0, 5)).join() === colColor(0).join(), 'a seam did not start at column 0 (column 0 unchanged)');
    assert((await pixel(10, 0)).join() === colColor(11).join() && (await pixel(10, 400)).join() === colColor(11).join(),
        'column 10 was cut: (10,0) and (10,400) hold the old column 11');
    assert((await pixel(798, 300)).join() === colColor(799).join(), '(798,300) holds the old last column');
    assert((await pixel(799, 300)).join() === '0,0,0,0', 'the vacated last column is transparent');
    let colsReference = await compareReference(1);
    assert(colsReference.mismatches === 0, 'cols fixture equals the reference port (' + JSON.stringify(colsReference) + ')');
    await undo();
    assert((await changedCount()) === 0, 'one Undo restores the original');
    log('done, history length ' + (await historyLength()));
};
