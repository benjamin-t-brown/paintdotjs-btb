// bb-calendar-001: Effects > Render > Calendar (after BoltBait's Calendar plugin, Calendar Creator v4.6).
// Level: real mouse clicks on Effects, the Render submenu, the entry, the checkboxes and OK / Cancel;
// number inputs are filled with page.fill and the month list set with page.selectOption (real input
// events). Pixels, history and selections are read or set through the app API (page.evaluate).
// Expected geometry is derived here from the plugin source (CalendarEffectPlugin.cs Render), not from
// the production code, and cross-checked against hand-computed numbers for the first fixture:
//   selection (20,20) 760x520, line width 2, font 12 pt (em 16 px, Arial line height 2355/2048 em = 18.398):
//   cell width (760 - 8) / 7 = 107, frame left 22, right 22 + 749 = 771, frame top int(18.398 + 2 + 20) = 40,
//   header divider int(36.797 + 4 + 20) = 60, row height int((520 - 8 - 36.797) / 6) = 79,
//   bottom int(36.797 + 4 + 20 + 474) = 534, horizontal dividers 60 + 79 k (k = 1..5), vertical 22 + 107 k.
// Fixed fixture: February 2024 (leap, the 1st is a Thursday) and February 2023 (28 days, the 1st is a
// Wednesday), both with explicit month / year values in the dialog; names are fixed en-US, font Arial.
// Dates (which cells hold in-month days) are derived with an offset-from-the-1st formulation; glyph
// widths are compared with the page's own canvas measureText.
module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    log('document ' + size.width + 'x' + size.height);
    assert(size.width === 800 && size.height === 600, 'blank document is 800x600 (the fixtures assume it)');

    // Opaque image whose channels all stay in 120..219: black ink (< 70) and pure red never occur naturally.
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
    // Ink inside the inclusive box: pixels that differ from the original by more than 10 in some channel
    // ("changed"), black ink (all channels < 70, "dark"), red ink (r > 200, g and b < 70) and the bounding
    // box of the changed pixels.
    let ink = box => app(box => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let boxWidth = box.x1 - box.x0 + 1;
        let data = surface.context.getImageData(box.x0, box.y0, boxWidth, box.y1 - box.y0 + 1).data;
        let result = {changed: 0, dark: 0, red: 0, x0: 1e9, x1: -1, y0: 1e9, y1: -1};
        for (let offset = 0; offset < data.length; offset += 4) {
            let index = offset / 4;
            let x = box.x0 + index % boxWidth;
            let y = box.y0 + Math.floor(index / boxWidth);
            let origin = (y * width + x) * 4;
            let difference = Math.max(Math.abs(data[offset] - window.__orig[origin]),
                Math.abs(data[offset + 1] - window.__orig[origin + 1]),
                Math.abs(data[offset + 2] - window.__orig[origin + 2]));
            if (data[offset] < 70 && data[offset + 1] < 70 && data[offset + 2] < 70) {
                result.dark += 1;
            }
            if (data[offset] > 200 && data[offset + 1] < 70 && data[offset + 2] < 70) {
                result.red += 1;
            }
            if (difference > 10) {
                result.changed += 1;
                result.x0 = Math.min(result.x0, x);
                result.x1 = Math.max(result.x1, x);
                result.y0 = Math.min(result.y0, y);
                result.y1 = Math.max(result.y1, y);
            }
        }
        return result;
    }, box);
    let textWidth = (text, bold, em) => app(({text, bold, em}) => {
        let context = document.createElement('canvas').getContext('2d');
        context.font = (bold ? 'bold ' : '') + em + 'px Arial, Helvetica, sans-serif';
        return context.measureText(text).width;
    }, {text, bold, em});
    // Width of the glyphs themselves (excludes side bearings, which matter for "1").
    let glyphWidth = (text, em) => app(({text, em}) => {
        let context = document.createElement('canvas').getContext('2d');
        context.font = em + 'px Arial, Helvetica, sans-serif';
        let metrics = context.measureText(text);
        return metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight;
    }, {text, em});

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
        await page.waitForFunction(() => document.getElementById('menu.effects.calendarEffect') !== null,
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
                // The plugin leaves the year caption blank, so the row has no label element.
                label: (input.closest('.effect-config-row').querySelector('label') || {textContent: ''}).textContent.trim()
            })),
            selects: Array.from(content.querySelectorAll('select')).map(select => ({
                value: select.value,
                options: Array.from(select.options).map(option => option.value + '=' + option.textContent)
            })),
            checkboxes: Array.from(content.querySelectorAll('input[type=checkbox]')).map(input => ({
                checked: input.checked, label: input.parentElement.textContent.trim()
            }))
        };
    });
    let openDialog = async () => {
        await openRenderMenu();
        await click('[id="menu.effects.calendarEffect"]');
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

    let defaults = {lineWidth: 2, fontSize: 12, surrounding: true, short: false, hdiv: true, vdiv: true,
        monday: false, red: false, left: false};
    // The dialog remembers the last used values, so every run sets all controls.
    let configure = async cfg => {
        await setNumber(0, cfg.lineWidth);
        await setNumber(1, cfg.fontSize);
        await setNumber(2, cfg.year);
        await page.selectOption('.effect-config-content select', String(cfg.month));
        let flags = [cfg.surrounding, cfg.short, cfg.hdiv, cfg.vdiv, cfg.monday, cfg.red, cfg.left];
        for (let index = 0; index < flags.length; ++index) {
            await setCheckbox(index, flags[index]);
        }
        await page.waitForTimeout(250);
        let state = await readDialog();
        assert(state.numbers.map(number => number.value).join('|') === [cfg.lineWidth, cfg.fontSize, cfg.year].join('|'),
            'dialog shows line width, font size and year ' + [cfg.lineWidth, cfg.fontSize, cfg.year].join('|'));
        assert(state.selects[0].value === String(cfg.month), 'dialog shows month index ' + cfg.month);
    };
    let runEffect = async (cfg, name) => {
        await openDialog();
        await configure(cfg);
        await shot('dialog-' + name);
        let added = await confirmDialog();
        assert(added === 1, name + ' adds exactly one history entry (got ' + added + ')');
        await shot(name);
    };

    // Geometry from the plugin source for a selection rect, line width and point size.
    let geometry = (rect, lineWidth, fontSize) => {
        let em = fontSize * 96 / 72;
        let lineHeight = em * 2355 / 2048;
        let cell = Math.trunc((rect.width - lineWidth * 4) / 7);
        let left = rect.x + lineWidth;
        let rowHeight = Math.trunc((rect.height - lineWidth * 4 - lineHeight * 2) / 6);
        return {
            em, cell, left, rowHeight,
            right: left + cell * 7,
            frameTop: Math.trunc(lineHeight + lineWidth + rect.y),
            header: Math.trunc(lineHeight * 2 + lineWidth * 2 + rect.y),
            bottom: Math.trunc(lineHeight * 2 + lineWidth * 2 + rect.y + rowHeight * 6),
            divider: k => Math.trunc(lineHeight * 2 + lineWidth * 2 + rowHeight * k + rect.y),
            // Top of the weekday label line box and of the first day-number row.
            labelTop: Math.trunc(lineHeight) + lineWidth * 2 + rect.y,
            dayTop: 2 * (Math.trunc(lineHeight) + lineWidth * 2) + rect.y
        };
    };
    // Cell contents for a month: index of the 1st within the 42 cells, derived from its weekday.
    let cells = (year, month, monday) => {
        let weekday = new Date(Date.UTC(year, month, 1)).getUTCDay();
        let first = (weekday - (monday ? 1 : 0) + 7) % 7;
        let result = [];
        for (let j = 0; j < 42; ++j) {
            let date = new Date(Date.UTC(year, month, j - first + 1));
            result.push({text: String(date.getUTCDate()), inMonth: date.getUTCMonth() === month,
                weekday: date.getUTCDay()});
        }
        return {first, cells: result};
    };
    let dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    // Interior box of a day cell (clear of the dividers, which are lineWidth thick and centered).
    let cellBox = (geo, lineWidth, row, column) => ({
        x0: geo.left + geo.cell * column + lineWidth / 2,
        x1: geo.left + geo.cell * (column + 1) - lineWidth / 2 - 1,
        y0: (row === 0 ? geo.header : geo.divider(row)) + lineWidth / 2,
        y1: (row === 5 ? geo.bottom : geo.divider(row + 1)) - lineWidth / 2 - 1
    });
    let isBlack = value => value[0] === 0 && value[1] === 0 && value[2] === 0 && value[3] === 255;
    let expectBlack = async (x, y, what) => assert(isBlack(await pixel(x, y)),
        what + ' is black at (' + x + ',' + y + '), got ' + (await pixel(x, y)).join());
    let expectKept = async (x, y, what) => assert((await pixel(x, y)).join() === (await original(x, y)).join(),
        what + ' is unchanged at (' + x + ',' + y + ')');

    // 1. Menu: Calendar sits in Effects > Render with the prepared icon.
    await openRenderMenu();
    let entries = await app(() => {
        let entry = document.getElementById('menu.effects.calendarEffect');
        return Array.from(entry.parentElement.children).map(child => (child.querySelector('.text') || child).textContent.trim());
    });
    log('Render submenu: ' + entries.join(' | '));
    assert(entries.includes('Calendar'), 'Effects > Render lists Calendar');
    assert(entries.includes('Clouds') && entries.includes('Grid / Checkerboard') && entries.includes('HSV Gradients')
        && entries.includes('Dimensions'), 'the other Render entries are still listed');
    let icon = await app(() => {
        let image = document.getElementById('menu.effects.calendarEffect').querySelector('img.icon');
        return {src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0};
    });
    assert(icon.src.endsWith('bb_calendar_effect.png') && icon.loaded, 'the menu icon loads (' + icon.src + ')');
    await shot('render-submenu');
    await closeMenus();

    // 2. Dialog layout and defaults, from the real dialog.
    let dialog = await openDialog();
    log('dialog: ' + JSON.stringify(dialog));
    assert(dialog.title === 'Calendar', 'the dialog title is the effect name');
    let now = await app(() => ({month: new Date().getMonth(), year: new Date().getFullYear()}));
    assert(dialog.numbers.length === 3, 'three number controls: line width, font size, year');
    let [lineWidthControl, fontSizeControl, yearControl] = dialog.numbers;
    assert(lineWidthControl.label === 'Line Width' && lineWidthControl.value === '2' && lineWidthControl.min === '1'
        && lineWidthControl.max === '100', 'Line Width is 1..100, default 2');
    assert(fontSizeControl.label === 'Font Size' && fontSizeControl.value === '12' && fontSizeControl.min === '8'
        && fontSizeControl.max === '72', 'Font Size is 8..72, default 12');
    assert(yearControl.value === String(now.year) && yearControl.min === String(now.year - 120)
        && yearControl.max === String(now.year + 120), 'Year is today +- 120, default the current year ' + now.year);
    assert(dialog.selects.length === 1 && dialog.selects[0].options.length === 12, 'one month list with 12 entries');
    assert(dialog.selects[0].value === String(now.month), 'the month defaults to the current month (index ' + now.month + ')');
    assert(dialog.selects[0].options[0] === '0=January (1)' && dialog.selects[0].options[1] === '1=February (2)'
        && dialog.selects[0].options[11] === '11=December (12)', 'month entries are "January (1)" .. "December (12)"');
    assert(dialog.checkboxes.map(box => box.label + ':' + box.checked).join('|') === [
        'Show surrounding days:true', 'Short day of week labels:false', 'Show horizontal dividers:true',
        'Show vertical dividers:true', 'Week starts with Monday:false', 'Show weekends in Red:false',
        'Days align left:false'].join('|'), 'the seven checkboxes and their defaults match the plugin');
    await shot('dialog-defaults');

    // Cancel after changing values: pixels and history unchanged.
    await setNumber(0, 9);
    await page.selectOption('.effect-config-content select', '1');
    await page.waitForTimeout(250);
    let before = await historyLength();
    await click('.effect-config-footer button[type=button]');
    await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    assert((await changedCount()) === 0, 'Cancel restores the original pixels');

    // 3. February 2024, Sunday first, default options, selection (20,20) 760x520.
    let rect = {x: 20, y: 20, width: 760, height: 520};
    await setSelection(rect);
    let geo = geometry(rect, 2, 12);
    assert(geo.cell === 107 && geo.left === 22 && geo.right === 771 && geo.frameTop === 40 && geo.header === 60
        && geo.rowHeight === 79 && geo.bottom === 534 && geo.divider(1) === 139 && geo.divider(5) === 455,
    'derived geometry matches the hand-computed numbers (' + JSON.stringify({cell: geo.cell, right: geo.right,
        frameTop: geo.frameTop, header: geo.header, rowHeight: geo.rowHeight, bottom: geo.bottom}) + ')');
    let feb2024 = {...defaults, month: 1, year: 2024};
    await runEffect(feb2024, 'feb-2024');
    let measured = {};
    // Frame, header divider and dividers (line width 2: pixels y - 1 and y).
    for (let row of [geo.frameTop - 1, geo.frameTop, geo.header - 1, geo.header, geo.bottom - 1, geo.bottom]) {
        await expectBlack(400, row, 'horizontal line row ' + row);
    }
    await expectKept(400, geo.frameTop - 2, 'above the frame');
    await expectKept(400, geo.frameTop + 1, 'below the frame top line');
    await expectKept(400, geo.bottom + 1, 'below the frame');
    await expectBlack(geo.left - 1, geo.frameTop - 1, 'the square cap at the frame corner');
    await expectKept(geo.left - 2, geo.frameTop - 1, 'left of the square cap');
    for (let column of [geo.left - 1, geo.left, geo.right - 1, geo.right]) {
        await expectBlack(column, 300, 'frame side column ' + column);
    }
    await expectKept(geo.right + 1, 300, 'right of the frame');
    for (let k = 1; k <= 6; ++k) {
        let x = geo.left + geo.cell * k;
        await expectBlack(x - 1, 110, 'vertical divider ' + k + ' (left column)');
        await expectBlack(x, 110, 'vertical divider ' + k + ' (right column)');
        await expectKept(x + 1, 110, 'next to vertical divider ' + k);
    }
    for (let k = 1; k <= 5; ++k) {
        let y = geo.divider(k);
        await expectBlack(geo.left + geo.cell * 3 + 20, y - 1, 'horizontal divider ' + k + ' (upper row)');
        await expectBlack(geo.left + geo.cell * 3 + 20, y, 'horizontal divider ' + k + ' (lower row)');
        await expectKept(geo.left + geo.cell * 3 + 20, y + 1, 'below horizontal divider ' + k);
    }
    log('dividers at x ' + [1, 2, 3, 4, 5, 6].map(k => geo.left + geo.cell * k).join(',') + ' and y '
        + [1, 2, 3, 4, 5].map(k => geo.divider(k)).join(','));

    // Title: bold "February 2024" centered on the selection's middle.
    let title = await ink({x0: geo.left, x1: geo.right, y0: rect.y, y1: geo.frameTop - 3});
    let titleWidth = await textWidth('February 2024', true, geo.em);
    let titleCenter = (title.x0 + title.x1 + 1) / 2;
    log('title ink x ' + title.x0 + '..' + title.x1 + ' (center ' + titleCenter + ', width ' + (title.x1 - title.x0 + 1)
        + ', measured text ' + titleWidth.toFixed(1) + ')');
    assert(Math.abs(titleCenter - (rect.x + Math.trunc(rect.width / 2))) <= 3,
        'the title is centered on the selection (' + titleCenter + ' vs ' + (rect.x + Math.trunc(rect.width / 2)) + ')');
    assert(Math.abs((title.x1 - title.x0 + 1) - titleWidth) <= 4, 'the title ink width matches "February 2024" in bold');
    assert(title.dark > 30 && title.y0 >= rect.y, 'the title is black ink inside the selection');
    measured.title = {x0: title.x0, x1: title.x1, width: titleWidth};

    // Weekday labels, Sunday first, full names.
    measured.labels = [];
    for (let i = 0; i < 7; ++i) {
        let box = {x0: geo.left + geo.cell * i + 2, x1: geo.left + geo.cell * (i + 1) - 3,
            y0: geo.labelTop, y1: geo.labelTop + 15};
        let found = await ink(box);
        let wanted = await textWidth(dayNames[i], false, geo.em);
        let labelCenter = (found.x0 + found.x1 + 1) / 2;
        measured.labels.push({name: dayNames[i], x0: found.x0, x1: found.x1, wanted});
        assert(Math.abs((found.x1 - found.x0 + 1) - wanted) <= 3, 'weekday label ' + i + ' is "' + dayNames[i]
            + '" (ink ' + (found.x1 - found.x0 + 1) + ' vs ' + wanted.toFixed(1) + ')');
        assert(Math.abs(labelCenter - (geo.left + Math.trunc(geo.cell / 2) + geo.cell * i)) <= 3,
            'weekday label ' + i + ' is centered in its column (' + labelCenter + ')');
        assert(found.dark > 5 && found.red === 0, 'weekday label ' + i + ' is black');
    }

    // The 42 cells: February 2024 starts on a Thursday, so cells 4..32 are in the month (29 days).
    let layout = cells(2024, 1, false);
    assert(layout.first === 4 && layout.cells[32].text === '29' && layout.cells[32].inMonth
        && !layout.cells[33].inMonth && layout.cells[33].text === '1' && layout.cells[0].text === '28',
    'fixture layout: Feb 1 in cell 4, Feb 29 in cell 32, Jan 28 in cell 0, Mar 1 in cell 33');
    let right = (row, column) => rect.x + geo.cell * (column + 1);
    measured.cells2024 = [];
    for (let j = 0; j < 42; ++j) {
        let row = Math.trunc(j / 7);
        let column = j % 7;
        let found = await ink(cellBox(geo, 2, row, column));
        let expected = layout.cells[j];
        let wanted = await glyphWidth(expected.text, geo.em);
        measured.cells2024.push({j, text: expected.text, inMonth: expected.inMonth, dark: found.dark,
            changed: found.changed, x1: found.x1, width: found.x1 - found.x0 + 1});
        assert(found.changed >= 4, 'cell ' + j + ' (' + expected.text + ') has ink');
        if (expected.inMonth) {
            assert(found.dark >= 4, 'in-month cell ' + j + ' (' + expected.text + ') is solid black');
        } else {
            assert(found.dark === 0, 'surrounding cell ' + j + ' (' + expected.text + ') is faint (alpha 64), not solid');
        }
        assert(Math.abs((found.x1 - found.x0 + 1) - wanted) <= 3, 'cell ' + j + ' ink width matches "' + expected.text
            + '" (' + (found.x1 - found.x0 + 1) + ' vs ' + wanted.toFixed(1) + ')');
        // Right aligned: the glyphs end a little left of the cell's right edge.
        assert(found.x1 <= right(row, column) - 1 && found.x1 >= right(row, column) - 9,
            'cell ' + j + ' is right aligned (ink ends ' + (right(row, column) - found.x1) + ' px before the cell edge)');
    }
    let outside = await changedOutside(rect);
    let changed2024 = await changedCount();
    log('Feb 2024: changed ' + changed2024 + ', outside the selection ' + outside);
    assert(outside === 0, 'nothing outside the selection changed (' + outside + ')');
    await undo();
    assert((await changedCount()) === 0, 'one undo restores the original pixels after the Feb 2024 run');

    // 4. February 2023: starts on a Wednesday, 28 days; cell 32 becomes a faint "2" (March), cell 3 is the 1st.
    await runEffect({...defaults, month: 1, year: 2023}, 'feb-2023');
    layout = cells(2023, 1, false);
    assert(layout.first === 3 && layout.cells[30].text === '28' && layout.cells[30].inMonth
        && !layout.cells[31].inMonth, 'fixture layout: Feb 1 in cell 3, Feb 28 in cell 30');
    measured.cells2023 = {};
    for (let j of [2, 3, 30, 31, 32]) {
        let found = await ink(cellBox(geo, 2, Math.trunc(j / 7), j % 7));
        measured.cells2023[j] = {text: layout.cells[j].text, dark: found.dark, changed: found.changed};
        if (layout.cells[j].inMonth) {
            assert(found.dark >= 4, 'Feb 2023 in-month cell ' + j + ' (' + layout.cells[j].text + ') is solid');
        } else {
            assert(found.changed >= 4 && found.dark === 0, 'Feb 2023 surrounding cell ' + j + ' ('
                + layout.cells[j].text + ') is faint');
        }
    }
    log('Feb 2023 cells: ' + JSON.stringify(measured.cells2023));
    await undo();

    // 5. February 2024 again with Monday weeks, no surrounding days, short labels, red weekends, left aligned
    // days and no dividers. Monday start: Feb 1 (Thursday) is cell 3, Feb 29 is cell 31, Saturday and Sunday
    // are columns 5 and 6.
    await runEffect({...defaults, month: 1, year: 2024, surrounding: false, short: true, hdiv: false, vdiv: false,
        monday: true, red: true, left: true}, 'feb-2024-monday');
    layout = cells(2024, 1, true);
    assert(layout.first === 3 && layout.cells[31].text === '29' && layout.cells[31].inMonth
        && !layout.cells[32].inMonth && layout.cells[0].weekday === 1, 'Monday fixture layout: Feb 1 in cell 3, Feb 29 in cell 31');
    let shortNames = dayNames.slice(1).concat(dayNames[0]).map(name => name.slice(0, 3));
    measured.mondayLabels = [];
    for (let i = 0; i < 7; ++i) {
        let found = await ink({x0: geo.left + geo.cell * i + 2, x1: geo.left + geo.cell * (i + 1) - 3,
            y0: geo.labelTop, y1: geo.labelTop + 15});
        let wanted = await textWidth(shortNames[i], false, geo.em);
        measured.mondayLabels.push({name: shortNames[i], width: found.x1 - found.x0 + 1, wanted, red: found.red});
        assert(Math.abs((found.x1 - found.x0 + 1) - wanted) <= 3, 'short label ' + i + ' is "' + shortNames[i]
            + '" (ink ' + (found.x1 - found.x0 + 1) + ' vs ' + wanted.toFixed(1) + ')');
        if (i >= 5) {
            assert(found.red > 4 && found.dark === 0, 'weekend label ' + shortNames[i] + ' is red');
        } else {
            assert(found.red === 0 && found.dark > 3, 'weekday label ' + shortNames[i] + ' is black');
        }
    }
    measured.cells2024Monday = [];
    for (let j = 0; j < 42; ++j) {
        let row = Math.trunc(j / 7);
        let column = j % 7;
        let found = await ink(cellBox(geo, 2, row, column));
        let expected = layout.cells[j];
        measured.cells2024Monday.push({j, text: expected.text, inMonth: expected.inMonth, changed: found.changed,
            red: found.red, dark: found.dark, x0: found.x0});
        if (!expected.inMonth) {
            assert(found.changed === 0, 'surrounding cell ' + j + ' is not drawn without "Show surrounding days"');
            continue;
        }
        assert(found.changed >= 4, 'in-month cell ' + j + ' (' + expected.text + ') has ink');
        if (column >= 5) {
            assert(found.red >= 3 && found.dark === 0, 'weekend cell ' + j + ' (' + expected.text + ') is red');
        } else {
            assert(found.dark >= 3 && found.red === 0, 'weekday cell ' + j + ' (' + expected.text + ') is black');
        }
        // Left aligned: the glyphs start 5 px (plus a little text padding) right of the column origin.
        let origin = rect.x + geo.cell * column + 5;
        assert(found.x0 >= origin && found.x0 <= origin + 7, 'cell ' + j + ' is left aligned (ink starts '
            + (found.x0 - origin) + ' px after the origin)');
    }
    await expectKept(geo.left + geo.cell, 110, 'no vertical divider');
    await expectKept(geo.left + geo.cell * 3 + 20, geo.divider(1), 'no horizontal divider');
    await expectBlack(400, geo.frameTop, 'the frame is still drawn');
    await expectBlack(400, geo.header, 'the header divider is still drawn');
    assert((await changedOutside(rect)) === 0, 'Monday run changed nothing outside the selection');
    await undo();
    assert((await changedCount()) === 0, 'undo restores the original pixels after the Monday run');

    // 6. Selection boundary with an odd rectangle, line width 4, font 10 pt, December 2025 (Monday 1st).
    let odd = {x: 33, y: 27, width: 641, height: 433};
    await setSelection(odd);
    let oddGeo = geometry(odd, 4, 10);
    log('odd selection geometry: ' + JSON.stringify({cell: oddGeo.cell, left: oddGeo.left, right: oddGeo.right,
        frameTop: oddGeo.frameTop, header: oddGeo.header, rowHeight: oddGeo.rowHeight, bottom: oddGeo.bottom}));
    await runEffect({...defaults, lineWidth: 4, fontSize: 10, month: 11, year: 2025}, 'dec-2025-odd-selection');
    // Width 4 centered on the coordinate: pixels y - 2 .. y + 1; square caps reach 2 px beyond the line ends.
    for (let row of [oddGeo.frameTop - 2, oddGeo.frameTop + 1, oddGeo.bottom - 2, oddGeo.bottom + 1]) {
        await expectBlack(300, row, 'horizontal line row ' + row);
    }
    await expectKept(300, oddGeo.frameTop - 3, 'above the frame');
    await expectKept(300, oddGeo.bottom + 2, 'below the frame');
    await expectBlack(oddGeo.right + 1, 200, 'frame right column');
    await expectKept(oddGeo.right + 2, 200, 'right of the frame');
    await expectBlack(oddGeo.left - 2, oddGeo.frameTop - 2, 'square cap at the top-left corner');
    outside = await changedOutside(odd);
    log('odd selection: changed ' + (await changedCount()) + ', outside ' + outside);
    assert(outside === 0, 'nothing outside the odd selection changed (' + outside + ')');
    assert(oddGeo.right + 2 <= odd.x + odd.width && oddGeo.bottom + 2 <= odd.y + odd.height,
        'the frame lies inside the selection bounds');
    // December 2025: the 1st is a Monday, so cell 1 is Dec 1 and cell 31 is Dec 31.
    layout = cells(2025, 11, false);
    assert(layout.first === 1 && layout.cells[31].text === '31' && layout.cells[31].inMonth,
        'Dec 2025 layout: Dec 1 in cell 1, Dec 31 in cell 31');
    for (let j of [0, 1, 31, 32]) {
        let found = await ink(cellBox(oddGeo, 4, Math.trunc(j / 7), j % 7));
        if (layout.cells[j].inMonth) {
            assert(found.dark >= 4, 'Dec 2025 in-month cell ' + j + ' (' + layout.cells[j].text + ') is solid');
        } else {
            assert(found.changed >= 4 && found.dark === 0, 'Dec 2025 surrounding cell ' + j + ' ('
                + layout.cells[j].text + ') is faint');
        }
    }
    await undo();
    assert((await changedCount()) === 0, 'undo restores the original pixels after the odd-selection run');
    await setSelection(null);

    // 7. No selection: the layout spans the whole image.
    let whole = {x: 0, y: 0, width: size.width, height: size.height};
    let wholeGeo = geometry(whole, 2, 12);
    await runEffect({...defaults, month: 1, year: 2024}, 'feb-2024-whole-image');
    await expectBlack(400, wholeGeo.frameTop, 'frame top line (no selection)');
    await expectBlack(400, wholeGeo.bottom, 'frame bottom line (no selection)');
    await expectKept(400, wholeGeo.bottom + 2, 'below the frame (no selection)');
    await undo();
    assert((await changedCount()) === 0, 'undo restores the original pixels after the whole-image run');

    plainLog('measured: ' + JSON.stringify(measured));
    log('history length ' + (await historyLength()));
};
