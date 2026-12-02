// bb-chart-001: Effects > Render > Chart or Graph, stage 2 (chart styles and settings), after BoltBait's
// BBChart plugin (ChartBuilder, ChartDataForm, EffectPlugin.Render).
// Level: real mouse clicks (menu, checkboxes, OK / Cancel), page.selectOption for the type list, page.fill +
// Tab for text cells. Selection setup, pixel reads and history reads go through the app API.
//
// Expected values come from the plugin source and from geometry, not from the renderer's layout code:
//  - ChartBuilder's type list: SeriesChartType minus the filtered numbers 32 31 27 29 8 11 15 16 9 12 30 23
//    24 28 20 19, names split at camel case and sorted ordinally. The enum is written out below.
//  - Pie like types (17 Pie, 18 Doughnut, 33 Funnel, 34 Pyramid): the first series' points are the slices,
//    the axis titles are hidden, Explode applies to Pie and Doughnut, Key lists the points.
//  - Geometry: slice angles follow value / total; bar heights and radar distances follow value / axis max;
//    the circle and polygon centers are recovered from the pixels (bounding boxes), not from the layout.
// Where the plugin (MS Chart) is not known exactly the report lists it as inferred (first slice at 12 o'clock,
// 80% bar fill, bubble size from the value, Range = Area with an outline).
module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);

    // Opaque noise image: every channel in 120..219, so white and the pure chart colors never occur naturally.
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
    let changedCount = () => app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(0, 0, 800, 600).data;
        let count = 0;
        for (let offset = 0; offset < data.length; offset += 4) {
            if (data[offset] !== window.__orig[offset] || data[offset + 1] !== window.__orig[offset + 1]
                || data[offset + 2] !== window.__orig[offset + 2]) {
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
                if (data[offset] !== window.__orig[offset] || data[offset + 1] !== window.__orig[offset + 1]
                    || data[offset + 2] !== window.__orig[offset + 2]) {
                    count += 1;
                }
            }
        }
        return count;
    }, rect);
    // Pixels of the rectangle matching a color (within tol per channel; null = anything not near white):
    // count, bounding box and, from a center, the nearest and farthest distance.
    let scan = (rect, color, tol, center) => app(({rect, color, tol, center}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(rect.x, rect.y, rect.width, rect.height).data;
        let result = {count: 0, minX: 1e9, maxX: -1, minY: 1e9, maxY: -1, far: 0};
        for (let y = 0; y < rect.height; ++y) {
            for (let x = 0; x < rect.width; ++x) {
                let offset = (y * rect.width + x) * 4;
                let r = data[offset];
                let g = data[offset + 1];
                let b = data[offset + 2];
                let hit = color === null
                    ? (r < 235 || g < 235 || b < 235)
                    : (Math.abs(r - color[0]) <= tol && Math.abs(g - color[1]) <= tol && Math.abs(b - color[2]) <= tol);
                if (hit) {
                    let ax = x + rect.x;
                    let ay = y + rect.y;
                    result.count += 1;
                    result.minX = Math.min(result.minX, ax);
                    result.maxX = Math.max(result.maxX, ax);
                    result.minY = Math.min(result.minY, ay);
                    result.maxY = Math.max(result.maxY, ay);
                    if (center !== null && center !== undefined) {
                        result.far = Math.max(result.far, Math.hypot(ax - center.x, ay - center.y));
                    }
                }
            }
        }
        return result;
    }, {rect, color, tol, center: center === undefined ? null : center});
    // Runs of a color along a row (x ranges) or a column (y ranges) of the document.
    let runs = (axis, fixed, from, to, color, tol) => app(({axis, fixed, from, to, color, tol}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let result = [];
        let open = null;
        for (let i = from; i < to; ++i) {
            let data = axis === 'row' ? surface.context.getImageData(i, fixed, 1, 1).data
                : surface.context.getImageData(fixed, i, 1, 1).data;
            let hit = Math.abs(data[0] - color[0]) <= tol && Math.abs(data[1] - color[1]) <= tol && Math.abs(data[2] - color[2]) <= tol;
            if (hit && open === null) {
                open = i;
            } else if (!hit && open !== null) {
                result.push([open, i - 1]);
                open = null;
            }
        }
        if (open !== null) {
            result.push([open, to - 1]);
        }
        return result;
    }, {axis, fixed, from, to, color, tol});
    // The plot rectangle from the black axis lines (longest black column and row) inside the rectangle.
    let axes = rect => app(rect => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(0, 0, 800, 600).data;
        let black = (x, y) => data[(y * 800 + x) * 4] < 60 && data[(y * 800 + x) * 4 + 1] < 60 && data[(y * 800 + x) * 4 + 2] < 60;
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
        let result = {left: best(columns)[0], bottom: best(rows)[0], top: 1e9, right: -1};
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
        return result;
    }, rect);

    let center = selector => page.evaluate(selector => {
        let box = document.querySelector(selector).getBoundingClientRect();
        return {x: box.x + box.width / 2, y: box.y + box.height / 2};
    }, selector);
    let click = async selector => {
        let box = await center(selector);
        await page.mouse.click(box.x, box.y);
    };
    let openDialog = async () => {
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
        await click('[id="menu.effects.chartEffect"]');
        await page.waitForSelector('.effect-chart-dialog', {timeout: 5000});
        await page.waitForTimeout(200);
    };
    let readDialog = () => app(() => {
        let dialog = document.querySelector('.effect-chart-dialog');
        let all = selector => Array.from(dialog.querySelectorAll(selector));
        let visible = element => element !== null && element.offsetParent !== null;
        let points = {};
        for (let input of all('[data-chart="point"]')) {
            points[input.dataset.series + ',' + input.dataset.column] = input.value;
        }
        let explode = dialog.querySelector('[data-chart="explode"]');
        return {
            typeOptions: Array.from(dialog.querySelector('[data-chart="type"]').options).map(option => option.value + '=' + option.textContent),
            type: dialog.querySelector('[data-chart="type"]').value,
            threeD: dialog.querySelector('[data-chart="three-d"]').checked,
            key: dialog.querySelector('[data-chart="key"]').checked,
            xVisible: visible(dialog.querySelector('[data-chart="x-title"]')),
            yVisible: visible(dialog.querySelector('[data-chart="y-title"]')),
            explodeVisible: visible(explode),
            explodeSelected: Array.from(explode.selectedOptions).map(option => Number(option.value)),
            columns: all('[data-chart="column-name"]').map(input => input.value),
            seriesNames: all('[data-chart="series-name"]').map(input => input.value),
            pointColors: all('[data-chart="point-color"]').map(input => input.value),
            addSeriesVisible: visible(dialog.querySelector('[data-chart="add-series"]')),
            points,
            icon: dialog.querySelector('.app-dialog-title img').getAttribute('src')
        };
    });
    let chooseType = async id => {
        await page.selectOption('[data-chart="type"]', id);
        await page.waitForTimeout(250);
    };
    let enter = async (selector, text) => {
        await page.fill(selector, text);
        await page.keyboard.press('Tab');
        await page.waitForTimeout(150);
    };
    let point = (series, column) => '[data-chart="point"][data-series="' + series + '"][data-column="' + column + '"]';
    let cancelDialog = async () => {
        await click('.effect-chart-dialog .effect-config-footer button[type=button]:not([data-chart])');
        await page.waitForSelector('.effect-chart-dialog', {state: 'detached', timeout: 5000});
        await page.waitForTimeout(100);
    };
    let confirmDialog = async () => {
        let before = await historyLength();
        await click('.effect-chart-dialog button[type=submit]');
        await page.waitForSelector('.effect-chart-dialog', {state: 'detached', timeout: 5000});
        await page.waitForFunction(count => window.app.getActiveDocumentWorkspace().getHistory()
            .getUndoStack().length > count, before, {timeout: 10000});
        return (await historyLength()) - before;
    };
    let near = (value, expected, tolerance, why) => assert(Math.abs(value - expected) <= tolerance,
        why + ': ' + (typeof value === 'number' ? value.toFixed(1) : value) + ', expected ' + expected.toFixed(1) + ' +-' + tolerance);

    let rect = {x: 37, y: 23, width: 520, height: 340};
    await setSelection(rect);
    let red = [255, 0, 0];
    let blue = [30, 144, 255];
    let green = [0, 128, 0];

    // ---- The type list (derived from ChartBuilder) ---------------------------------------------------
    let enumNames = ['Point', 'FastPoint', 'Bubble', 'Line', 'Spline', 'StepLine', 'FastLine', 'Bar', 'StackedBar',
        'StackedBar100', 'Column', 'StackedColumn', 'StackedColumn100', 'Area', 'SplineArea', 'StackedArea',
        'StackedArea100', 'Pie', 'Doughnut', 'Stock', 'Candlestick', 'Range', 'SplineRange', 'RangeBar',
        'RangeColumn', 'Radar', 'Polar', 'ErrorBar', 'BoxPlot', 'Renko', 'ThreeLineBreak', 'Kagi', 'PointAndFigure',
        'Funnel', 'Pyramid'];
    let filtered = [32, 31, 27, 29, 8, 11, 15, 16, 9, 12, 30, 23, 24, 28, 20, 19];
    let split = name => name.replace(/(\P{Ll})(\P{Ll}\p{Ll})/gu, '$1 $2').replace(/(\p{Ll})(\P{Ll})/gu, '$1 $2');
    let expectedNames = enumNames.filter((name, index) => !filtered.includes(index)).map(split)
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    assert(expectedNames.length === 19, 'the plugin offers 19 chart types (derived: ' + expectedNames.join(', ') + ')');

    await openDialog();
    let dialog = await readDialog();
    log('type options ' + dialog.typeOptions.join(' | '));
    assert(dialog.typeOptions.map(entry => entry.split('=')[1]).join('|') === expectedNames.join('|'),
        'the Type list shows exactly the plugin\'s 19 types in its order');
    assert(dialog.type === 'line' && dialog.threeD === false && dialog.key === false, 'defaults: Line, 3D off, Key off');
    assert(dialog.icon.endsWith('bb_chart_effect.png'), 'dialog icon is bb_chart_effect.png');
    assert(dialog.xVisible && dialog.yVisible && !dialog.explodeVisible, 'Line shows the axis titles and no Explode list');
    await shot('dialog-types');

    // ---- Round trips of the data across type changes (the data is kept, the editor follows the type) ---
    await enter(point(0, 2), '50');
    await chooseType('pie');
    let pieDialog = await readDialog();
    assert(!pieDialog.xVisible && !pieDialog.yVisible && pieDialog.explodeVisible && !pieDialog.addSeriesVisible,
        'Pie hides the axis titles and Add series and shows the Explode list');
    assert(pieDialog.pointColors.length === 3 && pieDialog.columns.join('|') === 'Sunday|Monday|Tuesday'
        && pieDialog.points['0,0'] === '4' && pieDialog.points['0,1'] === '10' && pieDialog.points['0,2'] === '50',
    'the pie editor lists the points Sunday 4, Monday 10, Tuesday 50 (the first series)');
    await enter(point(0, 1), '12');
    await chooseType('doughnut');
    assert((await readDialog()).explodeVisible, 'Doughnut shows the Explode list');
    await chooseType('funnel');
    let funnelDialog = await readDialog();
    assert(!funnelDialog.explodeVisible && funnelDialog.pointColors.length === 3, 'Funnel: pie like editor, no Explode list');
    await chooseType('column');
    let back = await readDialog();
    assert(back.xVisible && back.seriesNames.join('|') === 'Red Series|Blue Series' && back.points['0,1'] === '12'
        && back.points['1,1'] === '70' && back.points['0,2'] === '50', 'back on Column the grid, both series and the edited value (12) are intact');
    await enter(point(0, 1), '10');
    await chooseType('line');
    assert((await readDialog()).points['0,1'] === '10', 'Line again: data intact');
    await cancelDialog();

    // ---- Column ----------------------------------------------------------------------------------------
    await openDialog();
    await chooseType('column');
    let plot = await axes(rect);
    let cw = (plot.right - plot.left) / 3;
    let plotHeight = plot.bottom - plot.top;
    log('column plot ' + JSON.stringify(plot));
    // Blue 70 (category 1, second series) is the largest value: it fixes the scale. Red 10 sits left of it.
    let groupLeft = plot.left + cw + cw * 0.1;
    let blueBar = await runs('row', plot.bottom - 4, Math.floor(plot.left + cw), Math.ceil(plot.left + 2 * cw), blue, 40);
    let redBar = await runs('row', plot.bottom - 4, Math.floor(plot.left + cw), Math.ceil(plot.left + 2 * cw), red, 40);
    assert(blueBar.length === 1 && redBar.length === 1, 'category Monday has one red and one blue bar');
    assert(redBar[0][1] < blueBar[0][0] + 2, 'the red bar is left of the blue bar (series side by side)');
    near(blueBar[0][1] - blueBar[0][0], redBar[0][1] - redBar[0][0], 2, 'both bars of a category are equally wide');
    assert(redBar[0][0] > plot.left + cw && blueBar[0][1] < plot.left + 2 * cw, 'the bars stay inside their category');
    near(redBar[0][0], groupLeft, 4, 'the group starts at 10% of the category');
    let blueTop = await runs('col', Math.round((blueBar[0][0] + blueBar[0][1]) / 2), plot.top - 5, plot.bottom, blue, 40);
    let max = 70 * plotHeight / (plot.bottom - blueTop[0][0]);
    assert(max > 69 && max < 71.5, 'the Blue 70 bar fixes the axis maximum at 70: ' + max.toFixed(2));
    let heightOf = async (bar, color) => {
        let r = await runs('col', Math.round((bar[0] + bar[1]) / 2), plot.top - 5, plot.bottom, color, 40);
        return plot.bottom - r[0][0];
    };
    near(await heightOf(redBar[0], red), 10 * plotHeight / max, 2.5, 'the Red 10 bar height');
    let redZero = await runs('row', plot.bottom - 4, Math.floor(plot.left), Math.ceil(plot.left + cw), red, 40);
    near(await heightOf(redZero[0], red), 4 * plotHeight / max, 2.5, 'the Red 4 bar height');
    let blueFirst = await runs('row', plot.bottom - 4, Math.floor(plot.left), Math.ceil(plot.left + cw), blue, 40);
    near(await heightOf(blueFirst[0], blue), 30 * plotHeight / max, 2.5, 'the Blue 30 bar height');
    let lastCategory = await runs('row', plot.bottom - 4, Math.floor(plot.left + 2 * cw), Math.ceil(plot.right), blue, 40);
    assert(lastCategory.length === 0, 'the Blue Series has no Tuesday bar');
    await shot('column');
    // Legend
    await page.check('[data-chart="key"]');
    await page.waitForTimeout(200);
    let keyed = await axes(rect);
    assert(keyed.right < plot.right - 20, 'Key narrows the plot (' + plot.right + ' -> ' + keyed.right + ')');
    let box = await scan({x: keyed.right + 4, y: rect.y, width: rect.x + rect.width - keyed.right - 4, height: rect.height}, red, 30);
    near(box.maxX - box.minX + 1, 10, 1, 'the key shows a 10 px red box swatch for a Column chart');
    await shot('column-key');
    await cancelDialog();

    // ---- Bar (the axes swap) -------------------------------------------------------------------------
    await openDialog();
    await chooseType('bar');
    await enter('[data-chart="x-title"]', 'Day');
    await enter('[data-chart="y-title"]', 'Units');
    plot = await axes(rect);
    let ch = (plot.bottom - plot.top) / 3;
    let barWidth = ch * 0.8 / 2;
    // Category 1 (Monday, from the bottom): red 10 is the lower bar, blue 70 the upper bar.
    let redRow = Math.round(plot.bottom - ch - ch * 0.1 - barWidth * 0.5);
    let blueRow = Math.round(plot.bottom - ch - ch * 0.1 - barWidth * 1.5);
    let blueLength = await runs('row', blueRow, plot.left + 1, plot.right + 1, blue, 40);
    let redLength = await runs('row', redRow, plot.left + 1, plot.right + 1, red, 40);
    assert(blueLength.length === 1 && redLength.length === 1, 'Bar: one red and one blue bar in Monday');
    let blueSpan = blueLength[0][1] - plot.left;
    let redSpan = redLength[0][1] - plot.left;
    near(redSpan / blueSpan, 10 / 70, 0.03, 'Bar lengths follow the values (10 : 70)');
    assert(blueSpan > (plot.right - plot.left) * 0.7 && blueSpan <= plot.right - plot.left, 'Bar: the longest bar (70) nearly spans the value axis');
    let tuesdayRow = Math.round(plot.bottom - 2 * ch - ch * 0.1 - barWidth * 0.5);
    let tuesday = await runs('row', tuesdayRow, plot.left + 1, plot.right + 1, red, 40);
    near((tuesday[0][1] - plot.left) / blueSpan, 50 / 70, 0.03, 'Bar: Tuesday red 50 against Monday blue 70');
    let titles = await scan({x: rect.x, y: rect.y, width: 30, height: rect.height}, [0, 0, 0], 90);
    assert(titles.count > 30, 'the X title is drawn on the left of a Bar chart (' + titles.count + ' dark pixels)');
    await shot('bar');
    await cancelDialog();

    // ---- Area, Step Line, Spline ------------------------------------------------------------------------
    await openDialog();
    await chooseType('area');
    plot = await axes(rect);
    cw = (plot.right - plot.left) / 3;
    let at = (index, frac) => Math.round(plot.left + (index + 0.5) * cw + (frac || 0));
    // The areas run from the first point's center to the last point's center, so sample just inside them.
    assert((await pixel(at(0) + 5, plot.bottom - 3)).slice(0, 3).join() === blue.join(), 'Area: Blue (value 30, drawn later) fills the first category above the baseline');
    assert((await pixel(at(2) - 5, plot.bottom - 3)).slice(0, 3).join() === red.join(), 'Area: Red fills the last category (Blue has no point there)');
    assert((await pixel(at(0) + 5, plot.top + 3)).slice(0, 3).join() !== red.join(), 'Area: nothing is filled above the data');
    await shot('area');
    await chooseType('range');
    let rangeBorder = await scan({x: plot.left, y: plot.top, width: plot.right - plot.left, height: plot.bottom - plot.top}, [153, 0, 0], 4);
    assert(rangeBorder.count > 50, 'Range: the area has a darker outline (' + rangeBorder.count + ' px)');
    await chooseType('stepLine');
    plot = await axes(rect);
    cw = (plot.right - plot.left) / 3;
    // Line chart: red goes 4 -> 10 -> 50 linearly; a step line stays at 4 until the next category's center.
    let lineMax = 70;
    let stepRuns = await runs('col', Math.round(plot.left + cw), plot.top - 2, plot.bottom, red, 60);
    assert(stepRuns.length >= 1, 'Step Line: red is present at the category boundary');
    let stepRow = (stepRuns[0][0] + stepRuns[0][1]) / 2;
    near(plot.bottom - stepRow, 4 * (plot.bottom - plot.top) / lineMax, 3, 'Step Line holds the value 4 at the boundary (a line would show 7)');
    await shot('step-line');
    // Spline: red 10, 60, 10 bulges above the straight line between 10 and 60.
    await chooseType('line');
    await enter(point(0, 0), '10');
    await enter(point(0, 1), '60');
    await enter(point(0, 2), '10');
    plot = await axes(rect);
    cw = (plot.right - plot.left) / 3;
    let boundary = Math.round(plot.left + cw);
    let lineRuns = await runs('col', boundary, plot.top - 2, plot.bottom, red, 60);
    let lineRow = (lineRuns[0][0] + lineRuns[0][1]) / 2;
    near(plot.bottom - lineRow, 35 * (plot.bottom - plot.top) / lineMax, 3, 'Line: the straight line is at 35 between 10 and 60');
    await chooseType('spline');
    let splineRuns = await runs('col', boundary, plot.top - 2, plot.bottom, red, 60);
    let splineRow = (splineRuns[0][0] + splineRuns[0][1]) / 2;
    assert(lineRow - splineRow > 6, 'Spline bulges above the straight line (' + lineRow.toFixed(1) + ' -> ' + splineRow.toFixed(1) + ')');
    let atPoint = await runs('col', Math.floor(plot.left + 1.5 * cw), plot.top - 2, plot.bottom, red, 60);
    near(plot.bottom - (atPoint[0][0] + atPoint[0][1]) / 2, 60 * (plot.bottom - plot.top) / lineMax, 4, 'Spline passes through the Red 60 point');
    await shot('spline');
    await cancelDialog();

    // ---- Point, Fast Point, Bubble, Fast Line --------------------------------------------------------------
    await openDialog();
    await chooseType('point');
    plot = await axes(rect);
    cw = (plot.right - plot.left) / 3;
    // The Blue 70 marker is centred on the axis maximum, so scan above the plot top to see all of it.
    let markerRuns = await runs('col', Math.floor(plot.left + 1.5 * cw), plot.top - 14, plot.bottom, blue, 60);
    near(markerRuns[0][1] - markerRuns[0][0] + 1, 9, 2, 'Point: the Blue 70 marker is a 9 px circle');
    assert((await runs('col', Math.round(plot.left + cw), plot.top - 2, plot.bottom, blue, 60)).length === 0, 'Point: no line between the markers');
    await chooseType('bubble');
    let bigBubble = await runs('col', Math.floor(plot.left + 1.5 * cw), plot.top - 20, plot.bottom, blue, 130);
    let smallBubble = await runs('col', Math.floor(plot.left + 1.5 * cw), plot.top - 20, plot.bottom, red, 130);
    // Take the longest run of the series color: thin gridline pixels can also fall inside the tolerance.
    let longest = found => Math.max(...found.map(run => run[1] - run[0] + 1));
    let bubbleBig = longest(bigBubble);
    let bubbleSmall = longest(smallBubble);
    assert(bubbleBig > 30 && bubbleSmall > 12 && bubbleBig > bubbleSmall + 8,
        'Bubble: the largest value (70) is the biggest bubble (' + bubbleBig + ' px) against Red 10 (' + bubbleSmall + ' px)');
    await shot('bubble');
    await chooseType('fastPoint');
    markerRuns = await runs('col', Math.floor(plot.left + 1.5 * cw), plot.top - 2, plot.bottom, blue, 60);
    near(markerRuns[0][1] - markerRuns[0][0] + 1, 3, 1, 'Fast Point: a 3 px marker');
    await chooseType('fastLine');
    let thin = await runs('col', Math.round(plot.left + cw), plot.top - 2, plot.bottom, red, 130);
    assert(thin.length > 0 && thin[0][1] - thin[0][0] <= 3, 'Fast Line: a thin line (' + (thin.length ? thin[0][1] - thin[0][0] + 1 : 0) + ' px)');
    await cancelDialog();

    // ---- Pie, Doughnut, Explode, Key -----------------------------------------------------------------------
    await openDialog();
    await chooseType('pie');
    let pie = await scan(rect, null, 0);
    let cx = (pie.minX + pie.maxX) / 2;
    let cy = (pie.minY + pie.maxY) / 2;
    let radius = (pie.maxX - pie.minX + 1) / 2;
    near(pie.maxY - pie.minY + 1, 2 * radius, 3, 'Pie is round');
    assert(radius > 100, 'the pie fills the selection (radius ' + radius.toFixed(1) + ')');
    log('pie center ' + cx.toFixed(1) + ',' + cy.toFixed(1) + ' radius ' + radius.toFixed(1));
    // Values 4, 10, 50 (total 64): slices clockwise from 12 o'clock, 22.5 / 56.25 / 281.25 degrees.
    let onPie = (degrees, factor) => pixel(Math.round(cx + Math.sin(degrees * Math.PI / 180) * radius * factor),
        Math.round(cy - Math.cos(degrees * Math.PI / 180) * radius * factor));
    assert((await onPie(11.25, 0.6)).slice(0, 3).join() === red.join(), 'Pie: the 4 slice (0..22.5 deg) is red');
    assert((await onPie(50.6, 0.6)).slice(0, 3).join() === blue.join(), 'Pie: the 10 slice (22.5..78.75 deg) is blue');
    assert((await onPie(219.4, 0.6)).slice(0, 3).join() === green.join(), 'Pie: the 50 slice (78.75..360 deg) is green');
    assert((await onPie(20.5, 0.8)).slice(0, 3).join() === red.join() && (await onPie(24.5, 0.8)).slice(0, 3).join() === blue.join(),
        'Pie: the red/blue boundary is at 22.5 degrees');
    assert((await onPie(76.7, 0.8)).slice(0, 3).join() === blue.join() && (await onPie(80.8, 0.8)).slice(0, 3).join() === green.join(),
        'Pie: the blue/green boundary is at 78.75 degrees');
    await shot('pie');
    // Explode the Tuesday slice (the green one): its farthest pixel moves out to the old radius, the others shrink.
    await page.selectOption('[data-chart="explode"]', ['2']);
    await page.waitForTimeout(250);
    let greenSlice = await scan(rect, green, 6, {x: cx, y: cy});
    let redSlice = await scan(rect, red, 6, {x: cx, y: cy});
    near(greenSlice.far, radius, 2.5, 'Explode: the exploded slice reaches the original radius from the old center');
    near(redSlice.far, radius * 0.88, 3, 'Explode: the other slices shrink to 0.88 of the radius (12% make room for the offset)');
    assert((await readDialog()).explodeSelected.join() === '2', 'the Explode list shows Tuesday selected');
    await shot('pie-exploded');
    // 3D pie: flatter than wide
    await page.check('[data-chart="three-d"]');
    await page.waitForTimeout(250);
    let flat = await scan(rect, null, 0);
    let aspect = (flat.maxY - flat.minY + 1) / (flat.maxX - flat.minX + 1);
    assert(aspect > 0.5 && aspect < 0.85, '3D Pie is tilted: height / width = ' + aspect.toFixed(2));
    await shot('pie-3d');
    await page.uncheck('[data-chart="three-d"]');
    await page.selectOption('[data-chart="explode"]', []);
    await chooseType('doughnut');
    await page.waitForTimeout(150);
    let ring = await scan(rect, null, 0);
    let rcx = (ring.minX + ring.maxX) / 2;
    let rcy = (ring.minY + ring.maxY) / 2;
    let rr = (ring.maxX - ring.minX + 1) / 2;
    near(rr, radius, 2, 'Doughnut has the Pie\'s outer radius');
    assert((await pixel(Math.round(rcx), Math.round(rcy))).slice(0, 3).join() === '255,255,255', 'Doughnut: the center is a hole');
    let holeEdge = await pixel(Math.round(rcx + Math.sin(219.4 * Math.PI / 180) * rr * 0.5), Math.round(rcy - Math.cos(219.4 * Math.PI / 180) * rr * 0.5));
    assert(holeEdge.slice(0, 3).join() === '255,255,255', 'Doughnut: 50% of the radius is still hole (the hole is 60%)');
    assert((await pixel(Math.round(rcx + Math.sin(219.4 * Math.PI / 180) * rr * 0.8), Math.round(rcy - Math.cos(219.4 * Math.PI / 180) * rr * 0.8)))
        .slice(0, 3).join() === green.join(), 'Doughnut: the ring at 80% of the radius is the green slice');
    await shot('doughnut');
    // Key: one swatch per point (red, blue, green) right of the circle, and value labels
    await page.check('[data-chart="key"]');
    await page.waitForTimeout(250);
    let strip = {x: rect.x + rect.width - 120, y: rect.y, width: 120, height: rect.height};
    for (let [name, color] of [['red', red], ['blue', blue], ['green', green]]) {
        let swatch = await scan(strip, color, 4);
        assert(swatch.count >= 90, 'Doughnut key: a ' + name + ' swatch for its point (' + swatch.count + ' px)');
    }
    await shot('doughnut-key');
    await cancelDialog();

    // ---- Funnel and Pyramid --------------------------------------------------------------------------------
    await openDialog();
    await chooseType('pyramid');
    let pyramid = await scan(rect, null, 0);
    let pyramidHeight = pyramid.maxY - pyramid.minY + 1;
    let pyramidX = Math.round((pyramid.minX + pyramid.maxX) / 2);
    let column = await runs('col', pyramidX, pyramid.minY, pyramid.maxY + 1, red, 6);
    let blueColumn = await runs('col', pyramidX, pyramid.minY, pyramid.maxY + 1, blue, 6);
    let greenColumn = await runs('col', pyramidX, pyramid.minY, pyramid.maxY + 1, green, 6);
    assert(column.length === 1 && blueColumn.length === 1 && greenColumn.length === 1, 'Pyramid: red, blue and green slices stack once each');
    // Slice heights follow 4 : 10 : 50 of the total height (a 2 px gap between slices)
    near((column[0][1] + 1 - pyramid.minY) / pyramidHeight, 4 / 64, 0.02, 'Pyramid: the first slice ends at 4/64 of the height');
    near((blueColumn[0][1] + 1 - pyramid.minY) / pyramidHeight, 14 / 64, 0.02, 'Pyramid: the second slice ends at 14/64');
    assert(column[0][0] <= pyramid.minY + 4 && greenColumn[0][1] >= pyramid.maxY - 2, 'Pyramid: the first point is at the top, the last at the bottom');
    let widthAt = async fraction => {
        let y = Math.round(pyramid.minY + fraction * pyramidHeight);
        let row = await scan({x: rect.x, y, width: rect.width, height: 1}, null, 0);
        return row.maxX - row.minX + 1;
    };
    near((await widthAt(0.8)) / (await widthAt(0.4)), 2, 0.2, 'Pyramid: the width grows linearly from the apex (0.8H is twice 0.4H)');
    await shot('pyramid');
    await chooseType('funnel');
    let funnel = await scan(rect, null, 0);
    assert(funnel.maxY - funnel.minY + 1 > 200, 'Funnel is drawn over the plot height');
    let fh = funnel.maxY - funnel.minY + 1;
    let funnelWidth = async fraction => {
        let y = Math.round(funnel.minY + fraction * fh);
        let row = await scan({x: rect.x, y, width: rect.width, height: 1}, null, 0);
        return row.maxX - row.minX + 1;
    };
    let topWidth = await funnelWidth(0.1);
    let neckWidth = await funnelWidth(0.95);
    assert(topWidth > neckWidth * 2.2 && neckWidth > 20, 'Funnel narrows to a neck (' + topWidth + ' px at the top, ' + neckWidth + ' at the bottom)');
    near(await funnelWidth(0.85), await funnelWidth(0.97), 3, 'Funnel: the neck is straight');
    await shot('funnel');
    await cancelDialog();

    // ---- Radar and Polar ------------------------------------------------------------------------------------
    await openDialog();
    await chooseType('radar');
    await enter(point(0, 0), '50');
    await enter(point(0, 1), '50');
    await enter(point(0, 2), '50');
    await enter(point(1, 0), '25');
    await enter(point(1, 1), '40');
    await enter(point(1, 2), '10');
    // The red polygon (all 50, the axis maximum) is an equilateral triangle with a vertex at 12 o'clock.
    let redLine = await scan(rect, red, 40);
    let rad = (redLine.maxX - redLine.minX + 1) / Math.sqrt(3);
    let rcx2 = (redLine.minX + redLine.maxX) / 2;
    let rcy2 = redLine.minY + rad;
    log('radar center ' + rcx2.toFixed(1) + ',' + rcy2.toFixed(1) + ' radius ' + rad.toFixed(1));
    assert(rad > 60, 'Radar fills the plot (radius ' + rad.toFixed(1) + ')');
    let vertex = async (index, fraction, color) => {
        let angle = index * 2 * Math.PI / 3;
        let x = Math.round(rcx2 + Math.sin(angle) * rad * fraction);
        let y = Math.round(rcy2 - Math.cos(angle) * rad * fraction);
        let found = await scan({x: x - 3, y: y - 3, width: 7, height: 7}, color, 70);
        return found.count;
    };
    assert(await vertex(0, 0.5, blue) > 0, 'Radar: Blue 25 (half the axis) is at 12 o\'clock, half the radius out');
    assert(await vertex(1, 0.8, blue) > 0, 'Radar: Blue 40 is at 120 degrees clockwise, 0.8 of the radius out');
    assert(await vertex(2, 0.2, blue) > 0, 'Radar: Blue 10 is at 240 degrees, 0.2 of the radius out');
    assert(await vertex(1, 0.5, blue) === 0, 'Radar: no blue vertex at half radius on the second spoke');
    let closing = async () => {
        // Midpoint of the segment from the third to the first red vertex
        let a = {x: rcx2 - Math.sqrt(3) / 2 * rad, y: rcy2 + rad / 2};
        let b = {x: rcx2, y: rcy2 - rad};
        let found = await scan({x: Math.round((a.x + b.x) / 2) - 2, y: Math.round((a.y + b.y) / 2) - 2, width: 5, height: 5}, red, 40);
        return found.count;
    };
    assert(await closing() > 0, 'Radar: the polygon is closed (a red edge from the last point to the first)');
    await shot('radar');
    await chooseType('polar');
    assert(await closing() === 0, 'Polar: the line is open (no edge from the last point back to the first)');
    assert(await vertex(2, 1, red) > 0 && await vertex(0, 1, red) > 0, 'Polar: the red points are on the same circle positions');
    await shot('polar');
    await cancelDialog();

    // ---- 3D column --------------------------------------------------------------------------------------------
    await openDialog();
    await chooseType('column');
    await page.check('[data-chart="three-d"]');
    await page.waitForTimeout(250);
    plot = await axes(rect);
    cw = (plot.right - plot.left) / 3;
    let lastRed = await runs('row', plot.bottom - 6, Math.floor(plot.left + 2 * cw), Math.ceil(plot.right + 14), red, 10);
    assert(lastRed.length >= 1, '3D Column: the Red 50 bar front face is red');
    let sideColor = await pixel(lastRed[0][1] + 5, plot.bottom - 6);
    near(sideColor[0], 153, 4, '3D Column: the right face is a darker red (' + sideColor.slice(0, 3).join() + ')');
    await shot('column-3d');
    await cancelDialog();

    // ---- Commit: one history entry, boundary, Undo; Cancel; persistence --------------------------------------
    let historyBefore = await historyLength();
    await openDialog();
    await chooseType('pie');
    await page.selectOption('[data-chart="explode"]', ['1']);
    await page.check('[data-chart="three-d"]');
    await page.check('[data-chart="key"]');
    await page.fill('[data-chart="point-color"][data-column="0"]', '#00ff00');
    await page.waitForTimeout(250);
    assert(await changedCount() > 1000, 'the live preview shows the chart in the document');
    assert(await changedOutside(rect) === 0, 'preview: 0 changed pixels outside the selection bounds');
    let added = await confirmDialog();
    assert(added === 1, 'OK adds exactly one history entry (got ' + added + ')');
    assert(await changedOutside(rect) === 0, 'after OK: 0 changed pixels outside the selection bounds');
    assert((await pixel(rect.x, rect.y)).slice(0, 3).join() === '255,255,255' && (await pixel(rect.x + rect.width - 1, rect.y + rect.height - 1)).slice(0, 3).join() === '255,255,255',
        'the chart starts at the bounds\' top-left and ends at its bottom-right');
    let committed = await scan(rect, [0, 255, 0], 6);
    assert(committed.count > 300, 'the edited point color (#00ff00) is in the committed pie (' + committed.count + ' px)');
    await shot('committed-pie');
    await undo();
    await page.waitForTimeout(100);
    assert(await changedCount() === 0, 'one Undo restores the original (0 changed pixels)');
    assert(await historyLength() === historyBefore, 'Undo returns the history to its earlier length');

    // Persistence: the dialog reopens with the committed type and settings
    await openDialog();
    let remembered = await readDialog();
    assert(remembered.type === 'pie' && remembered.threeD && remembered.key && remembered.explodeSelected.join() === '1'
        && remembered.pointColors[0] === '#00ff00' && remembered.points['0,2'] === '50',
    'the dialog remembers type Pie, 3D, Key, Explode Monday, the point color and the data: ' + JSON.stringify({
        type: remembered.type, threeD: remembered.threeD, key: remembered.key, explode: remembered.explodeSelected, colors: remembered.pointColors}));
    await chooseType('line');
    await page.waitForTimeout(150);
    assert((await readDialog()).seriesNames.join('|') === 'Red Series|Blue Series', 'switching back to Line restores the grid with both series');
    historyBefore = await historyLength();
    await cancelDialog();
    assert(await changedCount() === 0, 'Cancel restores the original image (0 changed pixels)');
    assert(await historyLength() === historyBefore, 'Cancel adds no history entry');
};
