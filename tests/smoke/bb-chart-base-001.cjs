// bb-chart-base-001: Effects > Render > Chart or Graph, stage 1 (Line chart and data editor), after
// BoltBait's BBChart plugin (EffectPlugin.Render, ChartBuilder, ChartDataForm).
// Level: real mouse clicks on Effects, the Render submenu, the entry, the checkbox and OK / Cancel;
// text fields are filled with page.fill and committed with a real Tab key press (change event).
// Pixels, history and the selection are read or set through the app API (page.evaluate).
//
// Expected values are derived here from the plugin source and from the rendered pixels, not from the
// production layout code:
//  - EffectPlugin.Render: the chart image has the size of the selection bounds, and every pixel of the
//    selection takes the chart pixel at (x - bounds.left, y - bounds.top). So the first and last pixel
//    of the bounds are the chart's (white) margin, and the pixels around the bounds are untouched.
//  - ChartBuilder defaults: Line, no title, no key, empty axis titles; series "Red Series" (4, 10, 50)
//    and "Blue Series" (30, 70) over Sunday, Monday, Tuesday.
//  - ChartDataForm.CellEndEdit: text that is not a number is refused and the old value comes back;
//    editing a later cell fills the empty cells before it with 0.
// The plot rectangle is found from the black axis lines in the output (longest black column and row).
// A point's pixel position is then checked against a linear value -> row mapping fitted from the
// 70 of the Blue Series (axis from 0, so row = bottom - value / max * plot height) and against the
// categories' centres left + (i + 0.5) * width / columns. Text rasterization is not compared.
module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    assert(size.width === 800 && size.height === 600, 'blank document is 800x600 (the fixtures assume it)');

    // Opaque noise image: every channel in 120..219, so white (255) and black ink never occur naturally.
    await app(() => {
        let layer = window.app.getActiveDocumentWorkspace().getActiveLayer();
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
        selection.setContinuation(new Rectangle(rect.x, rect.y, rect.width, rect.height), CombineMode.REPLACE);
        selection.commitContinuation();
    }, rect);
    let pixel = (x, y) => app(({x, y}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return Array.from(surface.context.getImageData(x, y, 1, 1).data);
    }, {x, y});
    let original = (x, y) => app(({x, y}) => Array.from(window.__orig.slice((y * 800 + x) * 4, (y * 800 + x) * 4 + 4)), {x, y});
    let changedCount = () => app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(0, 0, 800, 600).data;
        let count = 0;
        for (let offset = 0; offset < data.length; offset += 4) {
            if (data[offset] !== window.__orig[offset] || data[offset + 1] !== window.__orig[offset + 1]
                || data[offset + 2] !== window.__orig[offset + 2] || data[offset + 3] !== window.__orig[offset + 3]) {
                count += 1;
            }
        }
        return count;
    });
    let changedOutside = rect => app(rect => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(0, 0, 800, 600).data;
        let count = 0;
        for (let y = 0; y < 600; ++y) {
            for (let x = 0; x < 800; ++x) {
                if (x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height) {
                    continue;
                }
                let offset = (y * 800 + x) * 4;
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
    // A checksum of the rectangle's pixels, to see whether an action changed anything there.
    let checksum = rect => app(rect => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(rect.x, rect.y, rect.width, rect.height).data;
        let sum = 0;
        for (let index = 0; index < data.length; ++index) {
            sum = (sum * 31 + data[index]) % 1000000007;
        }
        return sum;
    }, rect);

    // The plot geometry and the series' rows, measured from the output pixels inside the rectangle.
    // queries: {name, x, color:[r,g,b]} -> the rows between the plot's top and bottom whose pixel at
    // column x is within 60 of the color in every channel (count and mean row, null when none).
    let measure = (rect, queries) => app(({rect, queries}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(0, 0, 800, 600).data;
        let at = (x, y) => (y * 800 + x) * 4;
        let black = (x, y) => data[at(x, y)] < 60 && data[at(x, y) + 1] < 60 && data[at(x, y) + 2] < 60;
        let columns = new Map();
        let rows = new Map();
        for (let y = rect.y; y < rect.y + rect.height; ++y) {
            for (let x = rect.x; x < rect.x + rect.width; ++x) {
                if (black(x, y)) {
                    columns.set(x, (columns.get(x) || 0) + 1);
                    rows.set(y, (rows.get(y) || 0) + 1);
                }
            }
        }
        let best = map => Array.from(map.entries()).sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
        let axisColumn = best(columns);
        let axisRow = best(rows);
        let result = {left: axisColumn[0], bottom: axisRow[0], top: 1e9, right: -1, series: {}};
        for (let y = rect.y; y < rect.y + rect.height; ++y) {
            if (black(result.left, y)) {
                result.top = Math.min(result.top, y);
            }
        }
        for (let x = rect.x; x < rect.x + rect.width; ++x) {
            if (black(x, result.bottom)) {
                result.right = Math.max(result.right, x);
            }
        }
        for (let query of queries) {
            let count = 0;
            let sum = 0;
            for (let y = result.top; y < result.bottom; ++y) {
                let offset = at(query.x, y);
                // 130 accepts anti-aliased line pixels; white, grey grid and black axes stay out.
                if (Math.abs(data[offset] - query.color[0]) < 130 && Math.abs(data[offset + 1] - query.color[1]) < 130
                    && Math.abs(data[offset + 2] - query.color[2]) < 130) {
                    count += 1;
                    sum += y;
                }
            }
            result.series[query.name] = {count, mean: count === 0 ? null : sum / count};
        }
        return result;
    }, {rect, queries});

    let center = selector => page.evaluate(selector => {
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
        await page.waitForFunction(() => document.getElementById('menu.effects.chartEffect') !== null,
            null, {timeout: 5000});
    };
    let readDialog = () => app(() => {
        let dialog = document.querySelector('.effect-chart-dialog');
        let field = selector => dialog.querySelector(selector);
        let all = selector => Array.from(dialog.querySelectorAll(selector));
        let points = {};
        for (let input of all('[data-chart="point"]')) {
            points[input.dataset.series + ',' + input.dataset.column] = input.value;
        }
        return {
            title: dialog.querySelector('.app-dialog-title strong').textContent,
            icon: dialog.querySelector('.app-dialog-title img').getAttribute('src'),
            chartTitle: field('[data-chart="title"]').value,
            typeOptions: Array.from(field('[data-chart="type"]').options).map(option => option.value + '=' + option.textContent),
            key: field('[data-chart="key"]').checked,
            xTitle: field('[data-chart="x-title"]').value,
            yTitle: field('[data-chart="y-title"]').value,
            columns: all('[data-chart="column-name"]').map(input => input.value),
            seriesNames: all('[data-chart="series-name"]').map(input => input.value),
            seriesColors: all('[data-chart="series-color"]').map(input => input.value),
            points,
            message: field('[data-chart="message"]').textContent,
            previewSize: [field('[data-chart="preview"]').width, field('[data-chart="preview"]').height]
        };
    });
    let openDialog = async () => {
        await openRenderMenu();
        await click('[id="menu.effects.chartEffect"]');
        await page.waitForSelector('.effect-chart-dialog', {timeout: 5000});
        await page.waitForTimeout(150);
        return readDialog();
    };
    let confirmDialog = async () => {
        let before = await historyLength();
        await click('.effect-chart-dialog button[type=submit]');
        await page.waitForSelector('.effect-chart-dialog', {state: 'detached', timeout: 5000});
        await page.waitForFunction(count => window.app.getActiveDocumentWorkspace().getHistory()
            .getUndoStack().length > count, before, {timeout: 10000});
        return (await historyLength()) - before;
    };
    let point = (series, column) => '[data-chart="point"][data-series="' + series + '"][data-column="' + column + '"]';
    // Fill a field with text and commit it with the Tab key (a real change event).
    let enter = async (selector, text) => {
        await page.fill(selector, text);
        await page.keyboard.press('Tab');
        await page.waitForTimeout(150);
    };

    let rect = {x: 37, y: 23, width: 520, height: 340};
    await setSelection(rect);
    let red = [255, 0, 0];
    let blue = [30, 144, 255];

    // ---- Menu and dialog defaults -----------------------------------------------------------------
    await openRenderMenu();
    let menu = await app(() => {
        let entry = document.getElementById('menu.effects.chartEffect');
        let image = entry.querySelector('img');
        return {text: entry.textContent.trim(), icon: image === null ? null : image.getAttribute('src')};
    });
    log('menu entry ' + JSON.stringify(menu));
    assert(menu.text.includes('Chart or Graph'), 'Effects > Render lists "Chart or Graph"');
    assert(menu.icon !== null && menu.icon.endsWith('bb_chart_effect.png'), 'the entry uses bb_chart_effect.png');
    await shot('menu');
    await click('[id="menu.effects.chartEffect"]');
    await page.waitForSelector('.effect-chart-dialog', {timeout: 5000});
    await page.waitForTimeout(150);
    let dialog = await readDialog();
    log('dialog ' + JSON.stringify(dialog));
    assert(dialog.title === 'Chart or Graph', 'dialog title is Chart or Graph');
    assert(dialog.icon.endsWith('bb_chart_effect.png'), 'dialog icon is bb_chart_effect.png');
    assert(dialog.chartTitle === '' && dialog.xTitle === '' && dialog.yTitle === '', 'title and axis titles default to empty');
    assert(dialog.key === false, 'Key defaults to off');
    assert(dialog.typeOptions.includes('line=Line') && dialog.typeOptions.length === 19,
        'type list holds Line (stage 2 added the other 18 types; bb-chart-001 checks the list)');
    assert(dialog.columns.join('|') === 'Sunday|Monday|Tuesday', 'columns Sunday, Monday, Tuesday');
    assert(dialog.seriesNames.join('|') === 'Red Series|Blue Series', 'series Red Series, Blue Series');
    assert(dialog.seriesColors.join('|') === '#ff0000|#1e90ff', 'series colors red and DodgerBlue');
    assert(['0,0=4', '0,1=10', '0,2=50', '1,0=30', '1,1=70', '1,2='].every(entry => {
        let [key, value] = entry.split('=');
        return dialog.points[key] === value;
    }), 'the default points are 4, 10, 50 and 30, 70, (none)');
    assert(dialog.previewSize[0] > 100 && dialog.previewSize[1] > 100, 'the dialog shows a preview canvas');
    await shot('dialog-defaults');

    // ---- Default chart in the offset selection ----------------------------------------------------
    let queries = columnCenters => [
        {name: 'r0', x: columnCenters[0], color: red}, {name: 'r1', x: columnCenters[1], color: red},
        {name: 'r2', x: columnCenters[2], color: red}, {name: 'b0', x: columnCenters[0], color: blue},
        {name: 'b1', x: columnCenters[1], color: blue}, {name: 'b2', x: columnCenters[2], color: blue}
    ];
    // Plot geometry first (queries need the plot's columns), then the series at the category centres.
    let plotOf = async () => {
        let first = await measure(rect, []);
        let width = first.right - first.left;
        // The pixel column that contains the category centre (a line ends at the centre's x).
        let centers = [0, 1, 2].map(index => Math.floor(first.left + (index + 0.5) * width / 3));
        let full = await measure(rect, queries(centers));
        return {...full, centers, width};
    };
    let plot = await plotOf();
    log('plot ' + JSON.stringify(plot));
    assert(plot.left > rect.x + 5 && plot.top > rect.y && plot.right < rect.x + rect.width - 5
        && plot.bottom < rect.y + rect.height - 5, 'the plot lies inside the selection bounds');
    assert(plot.right - plot.left > 300 && plot.bottom - plot.top > 150, 'the plot has a usable size');
    let plotHeight = plot.bottom - plot.top;
    // Fit the value scale from the Blue Series' 70 (the axis starts at 0, so row = bottom - v / max * height).
    let max = 70 * plotHeight / (plot.bottom - plot.series.b1.mean);
    log('fitted axis maximum ' + max.toFixed(2));
    assert(max > 69 && max < 71.5, 'the value axis spans 0..70 (the largest value sits on a step): ' + max.toFixed(2));
    let expectedRow = value => plot.bottom - value * plotHeight / max;
    let near = (name, value, tolerance = 2) => {
        let measured = plot.series[name];
        assert(measured.count > 0 && Math.abs(measured.mean - expectedRow(value)) <= tolerance,
            name + ' is at row ' + (measured.mean === null ? 'none' : measured.mean.toFixed(1)) +
            ', expected ' + expectedRow(value).toFixed(1) + ' for ' + value);
    };
    near('r0', 4); near('r1', 10); near('r2', 50); near('b0', 30); near('b1', 70);
    assert(plot.series.b2.count === 0, 'the Blue Series has no third point: no blue at the Tuesday column');
    // The line of the Blue Series ends at its second point.
    let blueBeyond = await measure(rect, [{name: 'beyond', x: Math.round(plot.left + 2.6 * plot.width / 3), color: blue}]);
    assert(blueBeyond.series.beyond.count === 0, 'no blue line after the second category');
    // Selection boundary: chart pixel (0,0) is the bounds' top left, the neighbours are untouched.
    assert((await pixel(rect.x, rect.y)).join() === '255,255,255,255', 'bounds top-left pixel is the chart background');
    assert((await pixel(rect.x + rect.width - 1, rect.y + rect.height - 1)).join() === '255,255,255,255',
        'bounds bottom-right pixel is the chart background');
    // Preview already applied to the document while the dialog is open.
    assert(await changedOutside(rect) === 0, 'no pixel outside the selection changed (preview)');
    await shot('preview-default');

    // ---- Edit a value ------------------------------------------------------------------------------
    await enter(point(0, 2), '20');
    plot = {...plot, ...(await measure(rect, queries(plot.centers)))};
    near('r2', 20);
    near('r1', 10);
    assert((await readDialog()).points['0,2'] === '20', 'the edited cell shows 20');
    assert(plot.top === (await measure(rect, [])).top, 'the plot is unchanged by the edit (axis max stays 70)');
    await shot('edited-20');

    // ---- Invalid, empty and non-finite input is refused without a change ---------------------------
    let before = await checksum(rect);
    let refused = async (selector, text, expected, why) => {
        await enter(selector, text);
        let state = await readDialog();
        let value = await page.inputValue(selector);
        assert(value === expected, why + ': the cell shows ' + expected + ' again (got "' + value + '")');
        assert(state.message.length > 0, why + ': a message is shown (' + state.message + ')');
        assert(await checksum(rect) === before, why + ': the document pixels did not change');
    };
    await refused(point(0, 1), 'abc', '10', 'text');
    assert((await readDialog()).message.includes('abc'), 'the message names the refused text');
    await refused(point(0, 1), '1e999', '10', 'a value that overflows');
    await refused(point(0, 1), '12 apples', '10', 'a number with trailing text');
    await refused(point(0, 1), '', '10', 'clearing a filled cell');
    await shot('invalid-refused');
    // A missing point stays missing when left blank; a valid value still works after refusals.
    await enter(point(1, 2), '');
    assert((await page.inputValue(point(1, 2))) === '', 'a blank, never-set cell stays blank');
    await enter(point(1, 2), '40');
    plot = {...plot, ...(await measure(rect, queries(plot.centers)))};
    near('b2', 40);
    assert((await page.inputValue(point(0, 1))) === '10', 'refused edits left the Monday value at 10');
    await enter(point(1, 2), '1,000');
    assert((await page.inputValue(point(1, 2))) === '1000', 'thousands separators are accepted (en-US double.TryParse)');
    await enter(point(1, 2), '40');

    // ---- Series and columns -------------------------------------------------------------------------
    await click('[data-chart="add-series"]');
    await page.waitForTimeout(100);
    let added = await readDialog();
    assert(added.seriesNames.length === 3 && added.seriesNames[2] === 'Series 3', 'Add series adds "Series 3"');
    await enter(point(2, 1), '25');
    assert((await page.inputValue(point(2, 0))) === '0', 'setting a later cell fills the empty cell before it with 0');
    await enter('[data-chart="series-name"][data-series="2"]', 'Red Series');
    assert((await page.inputValue('[data-chart="series-name"][data-series="2"]')) === 'Red Series 2',
        'a duplicate series name gets a number ("Red Series 2")');
    await click('[data-chart="remove-series"][data-series="2"]');
    await page.waitForTimeout(100);
    assert((await readDialog()).seriesNames.join('|') === 'Red Series|Blue Series', 'Remove series removes the third series');
    await click('[data-chart="add-column"]');
    await page.waitForTimeout(100);
    assert((await readDialog()).columns.join('|') === 'Sunday|Monday|Tuesday|Untitled', 'Add column adds "Untitled"');
    await enter('[data-chart="column-name"][data-column="3"]', 'Wednesday');
    await enter(point(0, 3), '60');
    let wide = await measure(rect, []);
    let widePlot = wide.right - wide.left;
    let centers4 = [0, 1, 2, 3].map(index => Math.floor(wide.left + (index + 0.5) * widePlot / 4));
    let four = await measure(rect, centers4.map((x, index) => ({name: 'r' + index, x, color: red})));
    let max4 = 70 * (wide.bottom - wide.top) / (wide.bottom - (await measure(rect, [{name: 'b', x: centers4[1], color: blue}])).series.b.mean);
    assert(max4 > 69 && max4 < 71.5, 'four columns: the axis still spans 0..70');
    let expect4 = value => wide.bottom - value * (wide.bottom - wide.top) / max4;
    for (let [index, value] of [[0, 4], [1, 10], [2, 20], [3, 60]]) {
        let measured = four.series['r' + index];
        assert(measured.count > 0 && Math.abs(measured.mean - expect4(value)) <= 2,
            'four columns: red at category ' + index + ' is at row ' + (measured.mean === null ? 'none' : measured.mean.toFixed(1))
            + ', expected ' + expect4(value).toFixed(1));
    }
    await shot('four-columns');
    await click('[data-chart="remove-column"][data-column="3"]');
    await page.waitForTimeout(150);
    assert((await readDialog()).columns.join('|') === 'Sunday|Monday|Tuesday', 'Remove column removes the fourth column');
    plot = {...plot, ...(await measure(rect, queries(plot.centers))), centers: plot.centers};
    near('r2', 20);

    // ---- Title and Key --------------------------------------------------------------------------------
    await enter('[data-chart="title"]', 'Weekly');
    let titled = await measure(rect, []);
    assert(titled.top > plot.top + 10, 'a title moves the plot top down (' + plot.top + ' -> ' + titled.top + ')');
    let titleInk = await app(({rect, top}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(rect.x, rect.y, rect.width, top - rect.y).data;
        let dark = 0;
        for (let offset = 0; offset < data.length; offset += 4) {
            if (data[offset] < 90 && data[offset + 1] < 90 && data[offset + 2] < 90) {
                dark += 1;
            }
        }
        return dark;
    }, {rect, top: titled.top});
    assert(titleInk > 20, 'title ink above the plot (' + titleInk + ' dark pixels)');
    await page.check('[data-chart="key"]');
    await page.waitForTimeout(150);
    let keyed = await measure(rect, []);
    assert(keyed.right < titled.right - 20, 'Key reserves room on the right (' + titled.right + ' -> ' + keyed.right + ')');
    let swatch = await measure(rect, [{name: 'swatch', x: keyed.right + 15, color: red}]);
    assert(await app(({x0, x1, rect}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(x0, rect.y, x1 - x0, rect.height).data;
        for (let offset = 0; offset < data.length; offset += 4) {
            if (data[offset] > 200 && data[offset + 1] < 60 && data[offset + 2] < 60) {
                return true;
            }
        }
        return false;
    }, {x0: keyed.right + 1, x1: rect.x + rect.width, rect}), 'the key shows a red swatch right of the plot');
    assert(swatch !== null, 'measured');
    await enter('[data-chart="x-title"]', 'Day');
    await enter('[data-chart="y-title"]', 'Sales');
    await shot('title-key-axes');
    assert(await changedOutside(rect) === 0, 'no pixel outside the selection changed (preview with title, key, axis titles)');

    // ---- OK commits one history entry; Undo restores -----------------------------------------------
    let finalDialog = await readDialog();
    let added2 = await confirmDialog();
    assert(added2 === 1, 'OK adds exactly one history entry (got ' + added2 + ')');
    assert(await changedOutside(rect) === 0, 'after OK: 0 changed pixels outside the selection');
    assert((await pixel(rect.x - 1, rect.y + 50)).join() === (await original(rect.x - 1, rect.y + 50)).join()
        && (await pixel(rect.x + rect.width, rect.y + 50)).join() === (await original(rect.x + rect.width, rect.y + 50)).join(),
    'the pixels just left and right of the bounds are untouched');
    assert((await pixel(rect.x, rect.y)).join() === '255,255,255,255', 'after OK: bounds top-left is the chart background');
    let committed = await checksum(rect);
    assert(committed !== before, 'the committed chart differs from the earlier state');
    await shot('committed');
    await undo();
    await page.waitForTimeout(100);
    assert(await changedCount() === 0, 'one Undo restores the original image (0 changed pixels)');
    assert(finalDialog.chartTitle === 'Weekly' && finalDialog.key === true, 'the dialog held the final settings at OK');

    // ---- Cancel restores the original and adds no history -------------------------------------------
    let historyBefore = await historyLength();
    let reopened = await openDialog();
    assert(reopened.chartTitle === 'Weekly' && reopened.points['0,2'] === '20',
        'the dialog remembers the last used settings');
    await enter('[data-chart="title"]', 'Throwaway');
    await enter(point(0, 0), '65');
    assert(await changedCount() > 1000, 'the live preview changed the image while the dialog is open');
    await click('.effect-chart-dialog .effect-config-footer button[type=button]:not([data-chart])');
    await page.waitForSelector('.effect-chart-dialog', {state: 'detached', timeout: 5000});
    await page.waitForTimeout(100);
    assert(await changedCount() === 0, 'Cancel restores the original image (0 changed pixels)');
    assert(await historyLength() === historyBefore, 'Cancel adds no history entry');
    await shot('cancelled');

    // ---- No selection: the chart fills the image ---------------------------------------------------
    await app(() => window.app.getActiveDocumentWorkspace().getSelection().reset());
    await openDialog();
    let whole = await confirmDialog();
    assert(whole === 1, 'no selection: OK adds one history entry');
    assert((await pixel(0, 0)).join() === '255,255,255,255' && (await pixel(799, 599)).join() === '255,255,255,255',
        'no selection: the chart covers the whole image');
    await shot('no-selection');
    await undo();
    await page.waitForTimeout(100);
    assert(await changedCount() === 0, 'no selection: Undo restores the original');
};
