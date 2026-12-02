// bb-seam-carving-horizontal-001: Effects > Photo > Seam Carving - Horizontal (after BoltBait's Seam
// Carving plugin v4.5, SeamCarvingEffectHPlugin.cs).
// Level: real mouse clicks on Effects, the Photo submenu, the entry and OK / Cancel; the amount is typed
// with page.fill (real input events). Selections, history and pixels are set or read through the app API.
//
// Expected values are derived from the plugin source, not from production code:
//   - The surface keeps its size. A cut removes one pixel per column along a seam (left to right) over the
//     WHOLE image; the pixels below it move up one row and the last row becomes transparent (0,0,0,0).
//   - A seam may start only on an opaque pixel of column 0; the first start row with the lowest cost wins;
//     each step takes the opaque neighbour (straight, then up, then down; each later one only if strictly
//     closer in squared RGB distance) closest to the previously chosen pixel.
//   - The selection only limits which result pixels are written: inside it the output equals the whole-image
//     carve, outside it the image is unchanged.
// Fixture "stripe": every pixel is noise (adjacent pixels always differ) except a staircase of one color C:
// row 450 + floor(x / 200). It is the only zero-cost seam, so exactly that staircase is removed.
// A second, independent reference port (a line by line transcription of the C# with lists) checks Amount > 1.
module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    assert(size.width === 800 && size.height === 600, 'blank document is 800x600 (the fixtures assume it)');

    // fixture: 'stripe' (see header) or 'rows' (a color per row, column 0 transparent for rows 0..9).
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
                    if (y === 450 + Math.floor(x / 200)) {
                        color = [10, 200, 30, 255];
                    } else {
                        color = [(x * 53 + y * 97) % 251, (x * 29 + y * 61) % 241, (x * 13 + y * 7) % 239, 255];
                        if (color[0] === 10 && color[1] === 200 && color[2] === 30) {
                            clashes += 1;
                        }
                    }
                } else {
                    color = x === 0 && y < 10 ? [0, 0, 0, 0] : [y % 256, (y * 3) % 256, 255 - (y % 200), 255];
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
    // Compares the layer with the derived expectation. seamRow(x) gives the row removed in column x for the
    // first cut ('stripe'); rect (or null) is the selection: outside it the original must be unchanged.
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
            for (let x = 0; x < width; ++x) {
                let inside = rect === null
                    || (x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height);
                let seam = 450 + Math.floor(x / 200);
                let expected = !inside ? source(x, y)
                    : y < seam ? source(x, y) : y < height - 1 ? source(x, y + 1) : [0, 0, 0, 0];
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
    // Independent reference: a transcription of OnSetRenderInfo + FindNearestColor with lists, run on the
    // original pixels (window.__orig); compared with the layer. Returns mismatching pixel count.
    let compareReference = amount => app(amount => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let data = surface.context.getImageData(0, 0, width, height).data;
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
            for (let j = 0; j < height; ++j) {
                let list2 = [j];
                let num2 = 0;
                let row = j;
                let color = wrk[0][row];
                if (color.a === 255) {
                    for (let k = 1; k < width; ++k) {
                        let up = row > 0 ? wrk[k][row - 1] : transparent;
                        let mid = wrk[k][row];
                        let down = row < height - 2 ? wrk[k][row + 1] : transparent;
                        if (up.a === 255 || mid.a === 255 || down.a === 255) {
                            let found = nearest(color, up, mid, down);
                            row += found.move;
                            num2 += found.distance;
                            color = found.color;
                            list2.push(row);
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
            for (let l = 0; l < width; ++l) {
                for (let m = 0; m < height; ++m) {
                    if (m >= list[l]) {
                        wrk[l][m] = m < height - 1 ? wrk[l][m + 1] : transparent;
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
        await page.waitForFunction(() => document.getElementById('menu.effects.seamCarvingHorizontalEffect') !== null,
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
        await click('[id="menu.effects.seamCarvingHorizontalEffect"]');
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
    // The selection is set right before the dialog opens (clicking the canvas clears it and the dialog
    // rasterizes it once on open).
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
        let entry = document.getElementById('menu.effects.seamCarvingHorizontalEffect');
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
    assert(entries.text === 'Seam Carving - Horizontal', 'the entry is named Seam Carving - Horizontal (' + entries.text + ')');
    assert(entries.src.endsWith('bb_seam_carving_horizontal_effect.png') && entries.loaded,
        'the prepared icon loads (' + entries.src + ')');
    for (let name of ['Landscape', 'Vignette', 'Glow', 'Sharpen', 'Meme Maker']) {
        assert(entries.names.some(entry => entry.startsWith(name)), 'Photo still lists ' + name);
    }
    assert(entries.names.includes('Seam Carving - Vertical'), 'the Vertical entry (second stage) sits beside it');
    await closeMenus();

    // 2. Dialog: one integer control, "Amount to cut", 0..200, default 1; no selection, so no notice.
    await setSelection(null);
    let state = await openDialog();
    log('dialog ' + JSON.stringify(state));
    await shot('dialog-defaults');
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

    // 4. Amount 1 without a selection: exactly the staircase is removed, the last row is transparent.
    let run = await runEffect(1, 'cut1', null);
    assert(run.added === 1, 'OK adds one history entry (got ' + run.added + ')');
    let result = await compareStripe(null);
    log('amount 1 vs derived result: ' + JSON.stringify(result));
    assert(result.mismatches === 0, 'amount 1 equals the derived result (staircase removed) for all 480000 pixels: '
        + JSON.stringify(result.first));
    assert((await surfaceSize()) === '800x600', 'the surface keeps its 800x600 size (the reduced height is shown as transparency)');
    for (let x of [0, 199, 200, 399, 400, 799]) {
        let bottom = await pixel(x, 599);
        assert(bottom.join() === '0,0,0,0', 'bottom row pixel (' + x + ',599) is transparent: ' + bottom);
        let stripeColumn = await pixel(x, 449);
        assert(stripeColumn.join() !== '10,200,30,255', 'stripe color is gone above the seam at x=' + x);
    }
    // Hand-derived samples: column 0 removed row 450 (stripe), column 250 removed row 451, column 799 row 453.
    let src = (x, y) => [(x * 53 + y * 97) % 251, (x * 29 + y * 61) % 241, (x * 13 + y * 7) % 239, 255];
    assert((await pixel(0, 450)).join() === src(0, 451).join(), '(0,450) now holds the old (0,451)');
    assert((await pixel(250, 451)).join() === src(250, 452).join(), '(250,451) now holds the old (250,452)');
    assert((await pixel(799, 452)).join() === src(799, 452).join() && (await pixel(799, 453)).join() === src(799, 454).join(),
        '(799,452) is above the seam (row 453) and unchanged; (799,453) holds the old (799,454)');
    assert((await pixel(300, 100)).join() === src(300, 100).join(), 'rows above the seam are unchanged');
    // Single undo.
    await undo();
    assert((await changedCount()) === 0, 'one Undo restores the original');

    // 5. Selection boundary: the seam is found over the whole image; only the selection receives the result.
    let S = {x: 100, y: 440, width: 300, height: 80};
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
    log('selection (100,440) 300x80 vs derived result: ' + JSON.stringify(selected));
    assert(selected.mismatches === 0, 'inside the selection the whole-image carve, outside the original: ' + JSON.stringify(selected.first));
    assert(selected.insideChanged > 0, 'pixels inside the selection changed (' + selected.insideChanged + ')');
    let lastSelectedRow = await pixel(150, 519);
    assert(lastSelectedRow.join() === src(150, 520).join(), 'the selection bottom row (150,519) holds the old (150,520), not transparency: ' + lastSelectedRow);
    assert((await pixel(150, 599)).join() === src(150, 599).join(), 'outside the selection the bottom row is not made transparent');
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
    for (let x of [0, 400, 799]) {
        for (let y of [597, 598, 599]) {
            assert((await pixel(x, y)).join() === '0,0,0,0', 'the last 3 rows are transparent: (' + x + ',' + y + ')');
        }
        assert((await pixel(x, 596))[3] === 255, '(' + x + ',596) is still opaque');
    }
    await undo();
    assert((await changedCount()) === 0, 'one Undo restores the original');

    // 7. Tie ordering and start rows: a color per row, column 0 transparent in rows 0..9. Every straight
    // seam costs 0, so the first row whose column-0 pixel is opaque (row 10) is cut.
    await fillFixture('rows');
    let rowsRun = await runEffect(1, 'rows', null);
    assert(rowsRun.added === 1, 'rows fixture: one history entry');
    let rowColor = y => [y % 256, (y * 3) % 256, 255 - (y % 200), 255];
    assert((await pixel(0, 9)).join() === '0,0,0,0', 'row 9 (above the seam, transparent in column 0) is unchanged');
    assert((await pixel(5, 9)).join() === rowColor(9).join(), 'row 9 is unchanged for x=5');
    assert((await pixel(5, 0)).join() === rowColor(0).join(), 'a seam did not start at row 0 (row 0 unchanged)');
    assert((await pixel(0, 10)).join() === rowColor(11).join() && (await pixel(500, 10)).join() === rowColor(11).join(),
        'row 10 was cut: (0,10) and (500,10) hold the old row 11');
    assert((await pixel(500, 598)).join() === rowColor(599).join(), '(500,598) holds the old last row');
    assert((await pixel(500, 599)).join() === '0,0,0,0', 'the vacated last row is transparent');
    let rowsReference = await compareReference(1);
    assert(rowsReference.mismatches === 0, 'rows fixture equals the reference port (' + JSON.stringify(rowsReference) + ')');
    await undo();
    assert((await changedCount()) === 0, 'one Undo restores the original');
    log('done, history length ' + (await historyLength()));
};
