// bb-fill-clipboard-001: Effects > Fill > Fill from Clipboard (after BoltBait's Fill From Clipboard plugin).
// Level: real mouse clicks on Effects, the Fill submenu, the entry, the dialog's OK / Cancel; number inputs
// are filled with page.fill, the tiling list with page.selectOption (both fire the dialog's own events).
// The clipboard is simulated by replacing navigator.clipboard.read in the page, so the real
// DocumentIO.readClipboardImageData() -> readClipboardImage() -> loadImage() path decodes a PNG blob;
// 'denied' makes read() reject, 'empty' returns no items, 'text' returns a text-only item.
// Pixels, history and selections go through the app API (page.evaluate).
// Expected pixels are derived here from the plugin's rules, independent of the production code:
//   anchor = (placement + 1) / 2 * selection-bounds size, measured from the IMAGE origin;
//   sample = (pixel - anchor) / zoom; tiling wraps it into the 4x3 tile, odd copies are mirrored
//   (x for "vertical mirror", y for "horizontal mirror", both for "both"); one copy leaves everything
//   outside the stamp transparent; nearest neighbor rounds half-to-even.
const fs = require('node:fs');
const path = require('node:path');

module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);
    let measured = {};
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    log('document ' + size.width + 'x' + size.height);
    assert(size.width === 800 && size.height === 600, 'the blank document is 800x600');

    // Opaque background whose channels stay in 120..219 (the clipboard tile uses other values).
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

    // The clipboard tile: 4x3, opaque, every texel different and no symmetry.
    let tile = {width: 4, height: 3};
    let texel = (i, j) => [40 + i * 50, 30 + j * 70, 20 + (i * 3 + j) * 13, 255];
    await app(({tile, texels}) => {
        let canvas = document.createElement('canvas');
        canvas.width = tile.width;
        canvas.height = tile.height;
        let context = canvas.getContext('2d');
        let image = new ImageData(tile.width, tile.height);
        for (let j = 0; j < tile.height; ++j) {
            for (let i = 0; i < tile.width; ++i) {
                image.data.set(texels[j * tile.width + i], (j * tile.width + i) * 4);
            }
        }
        context.putImageData(image, 0, 0);
        return new Promise(resolve => canvas.toBlob(blob => {
            window.__clipBlob = blob;
            resolve(true);
        }, 'image/png'));
    }, {tile, texels: Array.from({length: 12}, (_, index) => texel(index % 4, Math.floor(index / 4)))});
    let setClipboard = mode => app(mode => {
        DocumentIO.internalClipboard = null;
        DocumentIO.internalClipboardInfo = null;
        if (!navigator.clipboard) {
            throw new Error('navigator.clipboard is missing');
        }
        navigator.clipboard.read = async () => {
            if (mode === 'denied') {
                throw new DOMException('Read permission denied.', 'NotAllowedError');
            }
            if (mode === 'empty') {
                return [];
            }
            if (mode === 'text') {
                return [{types: ['text/plain'], getType: async () => new Blob(['hello'], {type: 'text/plain'})}];
            }
            return [{types: ['image/png'], getType: async () => window.__clipBlob}];
        };
    }, mode);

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
    let readBox = box => app(box => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return Array.from(surface.context.getImageData(box.x, box.y, box.width, box.height).data);
    }, box);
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

    let center = async selector => page.evaluate(selector => {
        let rect = document.querySelector(selector).getBoundingClientRect();
        return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
    }, selector);
    let click = async selector => {
        let box = await center(selector);
        await page.mouse.click(box.x, box.y);
    };

    let openFillMenu = async () => {
        await click('[id="menu.effects"]');
        await page.waitForFunction(() => document.getElementById('menu.effects.flipHorizontalEffect') !== null,
            null, {timeout: 5000});
        let submenuId = await app(() => {
            let entry = Array.from(document.querySelectorAll('.drop-entry.submenu-entry')).find(element =>
                (element.querySelector('.text') || element).textContent.trim() === 'Fill');
            return entry === undefined ? null : entry.id;
        });
        assert(submenuId !== null, 'the Effects menu has a Fill submenu');
        await click('[id="' + submenuId + '"]');
        await page.waitForFunction(() => document.getElementById('menu.effects.fillFromClipboardEffect') !== null,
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
            checkboxes: Array.from(content.querySelectorAll('input[type=checkbox]')).map(input => ({
                checked: input.checked, label: input.parentElement.textContent.trim()
            })),
            selects: Array.from(content.querySelectorAll('select')).map(select => ({
                value: select.value,
                options: Array.from(select.options).map(option => option.value + '=' + option.textContent),
                labelled: select.closest('.effect-config-row').querySelector('label') !== null
            })),
            notices: Array.from(content.querySelectorAll('.effect-config-notice')).map(note => note.textContent)
        };
    });
    let openDialog = async () => {
        await openFillMenu();
        await click('[id="menu.effects.fillFromClipboardEffect"]');
        await page.waitForSelector('.effect-config-dialog', {timeout: 5000});
        await page.waitForTimeout(50);
        return readDialog();
    };
    let confirmDialog = async () => {
        let before = await historyLength();
        await click('.effect-config-dialog button[type=submit]');
        await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
        await page.waitForTimeout(150);
        return (await historyLength()) - before;
    };
    let cancelDialog = async () => {
        await click('.effect-config-footer button[type=button]');
        await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    };
    let setNumber = (index, value) => page.fill('.effect-config-content input[type=number] >> nth=' + index, String(value));
    let setNearest = async wanted => {
        let checked = await page.evaluate(() => document.querySelector('.effect-config-content input[type=checkbox]').checked);
        if (checked !== wanted) {
            await click('.effect-config-content input[type=checkbox]');
        }
        assert(await page.evaluate(() => document.querySelector('.effect-config-content input[type=checkbox]').checked)
            === wanted, 'Nearest neighbor sampling is ' + wanted);
    };
    // The dialog remembers the last used values, so every run sets all controls.
    let configure = async cfg => {
        await setNumber(0, cfg.placementX);
        await setNumber(1, cfg.placementY);
        await setNumber(2, cfg.zoom);
        await setNearest(cfg.nearest);
        await page.selectOption('.effect-config-content select', cfg.tiling);
        await page.waitForTimeout(300);
        let state = await readDialog();
        let wanted = [cfg.placementX, cfg.placementY, cfg.zoom].join('|');
        assert(state.numbers.map(number => number.value).join('|') === wanted, 'dialog shows ' + wanted);
        assert(state.selects[0].value === cfg.tiling, 'dialog tiling is ' + cfg.tiling);
    };
    let runEffect = async (cfg, name) => {
        await openDialog();
        await configure(cfg);
        await shot('dialog-' + name);
        let added = await confirmDialog();
        assert(added === 1, name + ' adds exactly one history entry (got ' + added + ')');
        await shot(name);
    };

    // Expected pixel of the clipboard tile for a sample position (whole texels).
    let expectedTexel = (tiling, sx, sy) => {
        let wrapped = tiling !== 'single';
        if (!wrapped) {
            return sx >= 0 && sx < tile.width && sy >= 0 && sy < tile.height ? texel(sx, sy) : [0, 0, 0, 0];
        }
        let copyX = Math.floor(sx / tile.width);
        let copyY = Math.floor(sy / tile.height);
        let lx = sx - copyX * tile.width;
        let ly = sy - copyY * tile.height;
        if ((tiling === 'mirrorVertical' || tiling === 'mirrorBoth') && copyX % 2 !== 0) {
            lx = tile.width - 1 - lx;
        }
        if ((tiling === 'mirrorHorizontal' || tiling === 'mirrorBoth') && copyY % 2 !== 0) {
            ly = tile.height - 1 - ly;
        }
        return texel(lx, ly);
    };
    // Compares a box of the layer with the expected pixel per (x, y); returns the mismatch count.
    let compareBox = async (box, expected, tolerance = 0) => {
        let data = await readBox(box);
        let mismatches = 0;
        let first = null;
        for (let row = 0; row < box.height; ++row) {
            for (let column = 0; column < box.width; ++column) {
                let want = expected(box.x + column, box.y + row);
                let offset = (row * box.width + column) * 4;
                let got = Array.from(data.slice(offset, offset + 4));
                if (got.some((value, channel) => Math.abs(value - want[channel]) > tolerance)) {
                    mismatches += 1;
                    if (first === null) {
                        first = {x: box.x + column, y: box.y + row, got, want};
                    }
                }
            }
        }
        return {mismatches, first, total: box.width * box.height};
    };
    let expectBox = async (what, box, expected, tolerance = 0) => {
        let result = await compareBox(box, expected, tolerance);
        log(what + ': ' + (result.total - result.mismatches) + '/' + result.total + ' pixels match'
            + (result.first ? ', first mismatch ' + JSON.stringify(result.first) : ''));
        measured[what] = {matching: result.total - result.mismatches, total: result.total, first: result.first};
        assert(result.mismatches === 0, what + ': every pixel of the box equals the independently derived one');
    };
    let roundHalfEven = value => {
        let floor = Math.floor(value);
        let fraction = value - floor;
        if (fraction !== 0.5) {
            return Math.round(value);
        }
        return floor % 2 === 0 ? floor : floor + 1;
    };

    await setClipboard('image');

    // 1. Menu: the Fill submenu holds the entry with the prepared icon; other menus are intact.
    await openFillMenu();
    let entries = await app(() => {
        let entry = document.getElementById('menu.effects.fillFromClipboardEffect');
        return Array.from(entry.parentElement.children).map(child => (child.querySelector('.text') || child).textContent.trim());
    });
    log('Fill submenu: ' + entries.join(' | '));
    assert(entries[0] === 'Fill from Clipboard' && entries.every(name => name === 'Fill from Clipboard' || name === 'Fill from File'),
        'Effects > Fill lists Fill from Clipboard (alongside the later Fill from File entry)');
    let icon = await app(() => {
        let image = document.getElementById('menu.effects.fillFromClipboardEffect').querySelector('img.icon');
        return {src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0};
    });
    assert(icon.src.endsWith('bb_fill_clipboard_effect.png') && icon.loaded, 'the menu icon loads (' + icon.src + ')');
    await shot('fill-submenu');
    await closeMenus();
    await click('[id="menu.effects"]');
    await page.waitForFunction(() => document.getElementById('menu.effects.flipHorizontalEffect') !== null,
        null, {timeout: 5000});
    let top = await app(() => Array.from(document.querySelectorAll('.drop-entry.submenu-entry'))
        .map(element => (element.querySelector('.text') || element).textContent.trim()));
    log('Effects submenus: ' + top.join(' | '));
    for (let name of ['Artistic', 'Blurs', 'Distort', 'Fill', 'Noise', 'Object', 'Photo', 'Render', 'Stylize']) {
        assert(top.includes(name), 'the Effects menu still lists ' + name);
    }
    assert(await app(() => document.getElementById('menu.effects.flipVerticalEffect') !== null),
        'Flip Vertical is still at the root of Effects');
    await closeMenus();

    // 2. Dialog layout and defaults, from the real dialog.
    let dialog = await openDialog();
    log('dialog: ' + JSON.stringify(dialog));
    assert(dialog.title === 'Fill from Clipboard', 'the dialog title is the effect name');
    assert(dialog.numbers.map(number => number.label).join('|') === 'Placement X|Placement Y|Zoom',
        'number controls are Placement X, Placement Y and Zoom');
    let [placementX, placementY, zoom] = dialog.numbers;
    assert(placementX.value === '-1' && placementX.min === '-2' && placementX.max === '2', 'Placement X is -2..2, default -1');
    assert(placementY.value === '-1' && placementY.min === '-2' && placementY.max === '2', 'Placement Y is -2..2, default -1');
    assert(zoom.value === '1' && zoom.min === '0.01' && zoom.max === '10', 'Zoom is 0.01..10, default 1');
    assert(dialog.checkboxes.length === 1 && dialog.checkboxes[0].label === 'Nearest neighbor sampling'
        && dialog.checkboxes[0].checked === false, 'Nearest neighbor sampling is off by default');
    assert(dialog.selects.length === 1 && dialog.selects[0].labelled === false && dialog.selects[0].value === 'single'
        && dialog.selects[0].options.join('|') === 'single=No Tiling - One copy only|tile=Tiling - No Mirroring'
        + '|mirrorVertical=Tiling with Vertical Mirror|mirrorHorizontal=Tiling with Horizontal Mirror'
        + '|mirrorBoth=Tiling and Mirror Both Directions',
    'the unlabelled list has the five plugin choices, default one copy only (got ' + JSON.stringify(dialog.selects) + ')');
    assert(dialog.notices.length === 0, 'no notice while the clipboard holds an image');
    await shot('dialog-defaults');

    // Default placement (-1, -1) puts the stamp at the image origin; the preview already shows it.
    await page.waitForTimeout(250);
    await expectBox('default stamp at the origin (preview)', {x: 0, y: 0, width: 8, height: 6},
        (x, y) => expectedTexel('single', x, y));
    // Cancel after changing values: pixels and history unchanged.
    await setNumber(0, 0);
    await setNumber(1, 0);
    await page.selectOption('.effect-config-content select', 'tile');
    await page.waitForTimeout(300);
    assert((await changedCount()) > 100000, 'the preview fills the image before Cancel');
    let before = await historyLength();
    await cancelDialog();
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    assert((await changedCount()) === 0, 'Cancel restores the original pixels');

    // 3. Whole image, default anchor (origin), one copy: stamp at (0,0), transparent elsewhere.
    await runEffect({placementX: -1, placementY: -1, zoom: 1, nearest: false, tiling: 'single'}, 'single-origin');
    await expectBox('single stamp at the origin', {x: 0, y: 0, width: 12, height: 8}, (x, y) => expectedTexel('single', x, y));
    assert((await pixel(799, 599)).join() === '0,0,0,0', 'far from the stamp the pixel is transparent');
    assert((await pixel(4, 0)).join() === '0,0,0,0' && (await pixel(0, 3)).join() === '0,0,0,0',
        'the pixels right of and below the stamp are transparent');
    await undo();
    assert((await changedCount()) === 0, 'undo restores the original pixels');

    // 4. Placement (0, 0) is the middle of the image: anchor (400, 300). Every tiling choice.
    let box = {x: 388, y: 290, width: 25, height: 19};
    for (let tiling of ['single', 'tile', 'mirrorVertical', 'mirrorHorizontal', 'mirrorBoth']) {
        await runEffect({placementX: 0, placementY: 0, zoom: 1, nearest: false, tiling}, 'center-' + tiling);
        await expectBox('placement 0,0 ' + tiling, box, (x, y) => expectedTexel(tiling, x - 400, y - 300));
        for (let [x, y] of [[0, 0], [799, 599], [1, 598], [798, 3]]) {
            let want = expectedTexel(tiling, x - 400, y - 300);
            assert((await pixel(x, y)).join() === want.join(), tiling + ' far pixel (' + x + ',' + y + ') is ' + want);
        }
        await undo();
        assert((await changedCount()) === 0, 'undo restores the original pixels after ' + tiling);
    }

    // 5. The four mirror modes differ from each other where the odd copies are (not a repeated tile).
    await runEffect({placementX: 0, placementY: 0, zoom: 1, nearest: false, tiling: 'mirrorBoth'}, 'mirror-both-shot');
    let copyOne = await pixel(404, 303);
    assert(copyOne.join() === expectedTexel('mirrorBoth', 4, 3).join() && copyOne.join() === texel(3, 2).join(),
        'copy (1,1) of Tiling and Mirror Both Directions is mirrored in x and y: texel (3,2)');
    await undo();

    // 6. Zoom 2 with nearest neighbor: sample = round-half-even((pixel - anchor) / 2).
    await runEffect({placementX: 0, placementY: 0, zoom: 2, nearest: true, tiling: 'tile'}, 'zoom2-nearest');
    await expectBox('zoom 2 nearest tile', box, (x, y) =>
        expectedTexel('tile', roundHalfEven((x - 400) / 2), roundHalfEven((y - 300) / 2)));
    await undo();

    // 7. Zoom 2 bilinear (tile): odd offsets sit halfway between two texels; wrapped edge texels repeat.
    await runEffect({placementX: 0, placementY: 0, zoom: 2, nearest: false, tiling: 'tile'}, 'zoom2-bilinear');
    let blend = (a, b) => a.map((value, channel) => (value + b[channel]) / 2);
    await expectBox('zoom 2 bilinear, even offsets are whole texels', {x: 400, y: 300, width: 1, height: 1},
        () => texel(0, 0));
    let halfway = (await pixel(401, 300));
    let want = blend(texel(0, 0), texel(1, 0));
    log('halfway pixel ' + halfway + ' expected about ' + want);
    measured.halfway = {got: halfway, want};
    assert(halfway.every((value, channel) => Math.abs(value - want[channel]) <= 1),
        'a half-texel position is the average of its two texels (within 1)');
    let quarter = await pixel(401, 301);
    want = blend(blend(texel(0, 0), texel(1, 0)), blend(texel(0, 1), texel(1, 1)));
    assert(quarter.every((value, channel) => Math.abs(value - want[channel]) <= 1),
        'the middle of four texels is their average (' + quarter + ' vs ' + want + ')');
    await undo();

    // 8. Selection 53,41 202x116, placement (0,0): the anchor is half the selection size from the IMAGE
    // origin, (101, 58), not from the selection's corner. Only the selection changes.
    let rect = {x: 53, y: 41, width: 202, height: 116};
    await setSelection(rect);
    await runEffect({placementX: 0, placementY: 0, zoom: 1, nearest: false, tiling: 'mirrorBoth'}, 'selection-tile');
    await expectBox('selection fill (anchor 101,58 from the origin)', {x: 53, y: 41, width: 202, height: 116},
        (x, y) => expectedTexel('mirrorBoth', x - 101, y - 58));
    assert((await changedOutside(rect)) === 0, 'nothing outside the selection changed');
    for (let [x, y, inside] of [[52, 41, false], [53, 41, true], [254, 156, true], [255, 156, false],
        [53, 40, false], [53, 157, false], [254, 157, false]]) {
        let got = (await pixel(x, y)).join();
        let wanted = inside ? expectedTexel('mirrorBoth', x - 101, y - 58).join() : (await original(x, y)).join();
        assert(got === wanted, 'selection edge pixel (' + x + ',' + y + ') is ' + (inside ? 'filled' : 'unchanged'));
    }
    await shot('selection-tile-result');
    await undo();
    assert((await changedCount()) === 0, 'undo restores the original pixels after the selection run');
    // One copy inside the selection: transparent where the stamp does not reach, original outside.
    await runEffect({placementX: 0, placementY: 0, zoom: 1, nearest: false, tiling: 'single'}, 'selection-single');
    await expectBox('selection single stamp', {x: 53, y: 41, width: 202, height: 116},
        (x, y) => expectedTexel('single', x - 101, y - 58));
    assert((await changedOutside(rect)) === 0, 'nothing outside the selection changed (single)');
    assert((await pixel(60, 50)).join() === '0,0,0,0', 'selected pixel away from the stamp is transparent');
    await undo();
    await setSelection(null);
    assert((await changedCount()) === 0, 'undo restores the original pixels after the single selection run');

    // 9. Denied, empty and text-only clipboards: the dialog says so and the effect changes nothing.
    for (let mode of ['denied', 'empty', 'text']) {
        await setClipboard(mode);
        let state = await openDialog();
        assert(state.notices.length === 1 && state.notices[0].includes('does not contain an image'),
            mode + ' clipboard: the dialog shows the no-image notice (' + JSON.stringify(state.notices) + ')');
        await page.waitForTimeout(250);
        assert((await changedCount()) === 0, mode + ' clipboard: the preview leaves the image unchanged');
        await shot('dialog-' + mode);
        let added = await confirmDialog();
        measured['history after OK, ' + mode + ' clipboard'] = added;
        log(mode + ' clipboard: OK added ' + added + ' history entries');
        assert((await changedCount()) === 0, mode + ' clipboard: OK leaves the pixels unchanged');
        while ((await historyLength()) > before) {
            await undo();
        }
    }
    assert((await changedCount()) === 0, 'the image is unchanged after the clipboard failures');
    assert((await historyLength()) === before, 'history is back to its starting length');

    let directory = path.resolve(__dirname, '../../build/bb-fill-clipboard-001');
    fs.mkdirSync(directory, {recursive: true});
    fs.writeFileSync(path.join(directory, 'measurements.json'), JSON.stringify(measured, null, 2));
    log('history length ' + (await historyLength()));
};
