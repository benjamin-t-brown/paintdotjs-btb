// bb-fill-file-001: Effects > Fill > Fill from File (after BoltBait's Fill From File plugin).
// Level: real mouse clicks on Effects, the Fill submenu, the entry, Browse..., the dialog's OK / Cancel;
// number inputs are filled with page.fill, the tiling list with page.selectOption. The file goes through
// the real picker path: clicking Browse... opens an <input type=file> chooser, answered with
// chooser.setFiles(<fixture on disk>), then DocumentIO.readImageData() -> loadImage() decodes it.
// Fixtures are written to build/bb-fill-file-001/: a 4x3 PNG (every texel different) and a text file
// named like an image (invalid). Pixels, history and selections go through the app API (page.evaluate).
// Expected pixels are derived here from the plugin's rules, independent of the production code:
//   anchor = (placement + 1) / 2 * selection-bounds size, measured from the IMAGE origin;
//   sample = (pixel - anchor) / zoom; tiling wraps it into the 4x3 tile, odd copies are mirrored
//   (x for "vertical mirror", y for "horizontal mirror", both for "both"); one copy leaves everything
//   outside the stamp transparent. No file / invalid file: the destination equals the source.
const fs = require('node:fs');
const path = require('node:path');

module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);
    let measured = {};
    let directory = path.resolve(__dirname, '../../build/bb-fill-file-001');
    fs.mkdirSync(directory, {recursive: true});
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    assert(size.width === 800 && size.height === 600, 'the blank document is 800x600');

    // Opaque background whose channels stay in 120..219 (the fixture uses other values).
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

    // The fixture: 4x3, opaque, every texel different and no symmetry.
    let tile = {width: 4, height: 3};
    let texel = (i, j) => [40 + i * 50, 30 + j * 70, 20 + (i * 3 + j) * 13, 255];
    let png = await app(({tile, texels}) => {
        let canvas = document.createElement('canvas');
        canvas.width = tile.width;
        canvas.height = tile.height;
        let image = new ImageData(tile.width, tile.height);
        for (let j = 0; j < tile.height; ++j) {
            for (let i = 0; i < tile.width; ++i) {
                image.data.set(texels[j * tile.width + i], (j * tile.width + i) * 4);
            }
        }
        canvas.getContext('2d').putImageData(image, 0, 0);
        return new Promise(resolve => canvas.toBlob(async blob => {
            let bytes = new Uint8Array(await blob.arrayBuffer());
            let text = '';
            for (let byte of bytes) {
                text += String.fromCharCode(byte);
            }
            resolve(btoa(text));
        }, 'image/png'));
    }, {tile, texels: Array.from({length: 12}, (_, index) => texel(index % 4, Math.floor(index / 4)))});
    let goodFile = path.join(directory, 'fixture-tile.png');
    let badFile = path.join(directory, 'fixture-invalid.png');
    fs.writeFileSync(goodFile, Buffer.from(png, 'base64'));
    fs.writeFileSync(badFile, 'this is not an image');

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
        await page.waitForFunction(() => document.getElementById('menu.effects.fillFromFileEffect') !== null,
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
        let fileRow = content.querySelector('.effect-config-file-row');
        return {
            title: dialog.querySelector('.app-dialog-title strong').textContent,
            file: fileRow === null ? null : {
                label: fileRow.querySelector('label').textContent.trim(),
                button: fileRow.querySelector('button').textContent.trim(),
                name: fileRow.querySelector('.effect-config-file-name').textContent,
                status: fileRow.querySelector('.effect-config-file-status').textContent
            },
            numbers: Array.from(content.querySelectorAll('input[type=number]')).map(input => ({
                value: input.value, min: input.min, max: input.max,
                label: input.closest('.effect-config-row').querySelector('label').textContent.trim()
            })),
            checkboxes: Array.from(content.querySelectorAll('input[type=checkbox]')).map(input => ({
                checked: input.checked, label: input.parentElement.textContent.trim()
            })),
            selects: Array.from(content.querySelectorAll('select')).map(select => ({
                value: select.value,
                options: Array.from(select.options).map(option => option.value + '=' + option.textContent),
                labelled: select.closest('.effect-config-row').querySelector('label') !== null
            }))
        };
    });
    let openDialog = async () => {
        await openFillMenu();
        await click('[id="menu.effects.fillFromFileEffect"]');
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
    // Clicks Browse... with real mouse input and answers the file chooser with the given files.
    let browse = async files => {
        let accepted = null;
        let [chooser] = await Promise.all([
            page.waitForEvent('filechooser', {timeout: 5000}),
            click('.effect-config-file-browse')
        ]);
        accepted = await chooser.element().evaluate(input => input.accept);
        await chooser.setFiles(files);
        await page.waitForTimeout(400);
        return accepted;
    };
    let setNumber = (index, value) => page.fill('.effect-config-content input[type=number] >> nth=' + index, String(value));
    let setNearest = async wanted => {
        let checked = await page.evaluate(() => document.querySelector('.effect-config-content input[type=checkbox]').checked);
        if (checked !== wanted) {
            await click('.effect-config-content input[type=checkbox]');
        }
    };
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
    // The dialog remembers values and the chosen file: every run sets every control.
    let runEffect = async (cfg, name) => {
        await openDialog();
        await configure(cfg);
        await shot('dialog-' + name);
        let added = await confirmDialog();
        assert(added === 1, name + ' adds exactly one history entry (got ' + added + ')');
        await shot(name);
    };

    let expectedTexel = (tiling, sx, sy) => {
        if (tiling === 'single') {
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
    let expectBox = async (what, box, expected) => {
        let data = await readBox(box);
        let mismatches = 0;
        let first = null;
        for (let row = 0; row < box.height; ++row) {
            for (let column = 0; column < box.width; ++column) {
                let want = expected(box.x + column, box.y + row);
                let offset = (row * box.width + column) * 4;
                let got = Array.from(data.slice(offset, offset + 4));
                if (got.some((value, channel) => value !== want[channel])) {
                    mismatches += 1;
                    if (first === null) {
                        first = {x: box.x + column, y: box.y + row, got, want};
                    }
                }
            }
        }
        let total = box.width * box.height;
        log(what + ': ' + (total - mismatches) + '/' + total + ' pixels match' + (first ? ', first mismatch ' + JSON.stringify(first) : ''));
        measured[what] = {matching: total - mismatches, total, first};
        assert(mismatches === 0, what + ': every pixel of the box equals the independently derived one');
    };

    // 1. Menu: the Fill submenu holds both entries; the new one has the prepared icon.
    await openFillMenu();
    let entries = await app(() => {
        let entry = document.getElementById('menu.effects.fillFromFileEffect');
        return Array.from(entry.parentElement.children).map(child => (child.querySelector('.text') || child).textContent.trim());
    });
    log('Fill submenu: ' + entries.join(' | '));
    assert(entries.join('|') === 'Fill from Clipboard|Fill from File', 'Effects > Fill lists Fill from Clipboard and Fill from File');
    let icon = await app(() => {
        let image = document.getElementById('menu.effects.fillFromFileEffect').querySelector('img.icon');
        return {src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0};
    });
    assert(icon.src.endsWith('bb_fill_file_effect.png') && icon.loaded, 'the menu icon loads (' + icon.src + ')');
    await shot('fill-submenu');
    await closeMenus();
    await click('[id="menu.effects"]');
    await page.waitForFunction(() => document.getElementById('menu.effects.flipHorizontalEffect') !== null,
        null, {timeout: 5000});
    let top = await app(() => Array.from(document.querySelectorAll('.drop-entry.submenu-entry'))
        .map(element => (element.querySelector('.text') || element).textContent.trim()));
    for (let name of ['Artistic', 'Blurs', 'Distort', 'Fill', 'Noise', 'Object', 'Photo', 'Render', 'Stylize']) {
        assert(top.includes(name), 'the Effects menu still lists ' + name);
    }
    assert(await app(() => document.getElementById('menu.effects.flipVerticalEffect') !== null),
        'Flip Vertical is still at the root of Effects');
    await closeMenus();

    // 2. Dialog layout and defaults, from the real dialog (no file chosen yet).
    let dialog = await openDialog();
    log('dialog: ' + JSON.stringify(dialog));
    assert(dialog.title === 'Fill from File', 'the dialog title is the effect name');
    assert(dialog.file !== null && dialog.file.label === 'Image File' && dialog.file.button === 'Browse...'
        && dialog.file.name === '' && dialog.file.status.includes('No image file chosen'),
    'the first control is the Image File chooser with no file (' + JSON.stringify(dialog.file) + ')');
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
    'the unlabelled list has the five plugin choices, default one copy only');
    await shot('dialog-defaults');

    // 3. No file: the preview leaves the image unchanged. An invalid file and a cancelled picker change nothing.
    await page.waitForTimeout(250);
    assert((await changedCount()) === 0, 'with no file the preview leaves the image unchanged');
    let accept = await browse(badFile);
    log('picker accept: ' + accept);
    assert(accept === '.jpg,.jpeg,.png,.gif,.bmp', 'the picker offers jpg, png, gif and bmp');
    let state = await readDialog();
    assert(state.file.name === '' && state.file.status.includes('could not be read'),
        'an invalid file shows the error and keeps no name (' + JSON.stringify(state.file) + ')');
    assert((await changedCount()) === 0, 'an invalid file leaves the preview unchanged');
    await shot('dialog-invalid-file');
    await browse([]);
    assert((await readDialog()).file.name === '', 'a cancelled picker leaves the file choice as it was');
    assert((await changedCount()) === 0, 'a cancelled picker leaves the pixels unchanged');
    let before = await historyLength();
    await cancelDialog();
    assert((await historyLength()) === before && (await changedCount()) === 0,
        'Cancel after an invalid file leaves pixels and history unchanged');

    // OK with no usable file commits an unchanged image (the plugin's dst = src): one entry, same pixels.
    await openDialog();
    await browse(badFile);
    let added = await confirmDialog();
    assert((await changedCount()) === 0, 'OK with an invalid file leaves the pixels unchanged');
    measured['history after OK, invalid file'] = added;
    while ((await historyLength()) > before) {
        await undo();
    }

    // 4. Valid file through the picker, mirrored fill. Placement (0,0) = anchor (400,300).
    dialog = await openDialog();
    await browse(goodFile);
    dialog = await readDialog();
    assert(dialog.file.name === 'fixture-tile.png' && dialog.file.status === '',
        'the chosen file name is shown and the notice is gone (' + JSON.stringify(dialog.file) + ')');
    await shot('dialog-file-chosen');
    await configure({placementX: -1, placementY: -1, zoom: 1, nearest: false, tiling: 'single'});
    await expectBox('preview: default stamp at the origin', {x: 0, y: 0, width: 8, height: 6},
        (x, y) => expectedTexel('single', x, y));
    // Cancel after a changed preview restores the original image and adds no history entry.
    await configure({placementX: 0, placementY: 0, zoom: 1, nearest: false, tiling: 'mirrorBoth'});
    assert((await changedCount()) > 100000, 'the preview fills the image before Cancel');
    before = await historyLength();
    await cancelDialog();
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    assert((await changedCount()) === 0, 'Cancel restores the original pixels');

    // The chosen file is remembered when the dialog is reopened (the plugin keeps its path).
    dialog = await openDialog();
    assert(dialog.file.name === 'fixture-tile.png', 'the chosen file is still shown after reopening');
    await cancelDialog();

    let box = {x: 388, y: 290, width: 25, height: 19};
    for (let tiling of ['mirrorBoth', 'mirrorVertical', 'mirrorHorizontal', 'tile', 'single']) {
        await runEffect({placementX: 0, placementY: 0, zoom: 1, nearest: false, tiling}, 'center-' + tiling);
        await expectBox('placement 0,0 ' + tiling, box, (x, y) => expectedTexel(tiling, x - 400, y - 300));
        for (let [x, y] of [[0, 0], [799, 599], [1, 598], [798, 3]]) {
            let want = expectedTexel(tiling, x - 400, y - 300);
            assert((await pixel(x, y)).join() === want.join(), tiling + ' far pixel (' + x + ',' + y + ') is ' + want);
        }
        await undo();
        assert((await changedCount()) === 0, 'undo restores the original pixels after ' + tiling);
    }
    let mirrored = await (async () => {
        await runEffect({placementX: 0, placementY: 0, zoom: 1, nearest: false, tiling: 'mirrorBoth'}, 'mirror-both-shot');
        return pixel(404, 303);
    })();
    assert(mirrored.join() === texel(3, 2).join(), 'copy (1,1) of the mirror-both fill is texel (3,2) (got ' + mirrored + ')');
    assert((await historyLength()) === before + 1, 'the mirrored fill is a single undoable history entry');
    await undo();
    assert((await changedCount()) === 0 && (await historyLength()) === before, 'undo returns to the original state');

    // 5. Selection 53,41 202x116: anchor = half the selection size from the IMAGE origin: (101, 58).
    let rect = {x: 53, y: 41, width: 202, height: 116};
    await setSelection(rect);
    await runEffect({placementX: 0, placementY: 0, zoom: 1, nearest: false, tiling: 'mirrorBoth'}, 'selection-tile');
    await expectBox('selection fill', rect, (x, y) => expectedTexel('mirrorBoth', x - 101, y - 58));
    assert((await changedOutside(rect)) === 0, 'nothing outside the selection changed');
    for (let [x, y, inside] of [[52, 41, false], [53, 41, true], [254, 156, true], [255, 156, false],
        [53, 40, false], [53, 157, false], [254, 157, false]]) {
        let got = (await pixel(x, y)).join();
        let wanted = inside ? expectedTexel('mirrorBoth', x - 101, y - 58).join() : (await original(x, y)).join();
        assert(got === wanted, 'selection edge pixel (' + x + ',' + y + ') is ' + (inside ? 'filled' : 'unchanged'));
    }
    await shot('selection-tile-result');
    await undo();
    await setSelection(null);
    assert((await changedCount()) === 0 && (await historyLength()) === before, 'undo restores the original state after the selection run');

    // 6. An invalid file after a valid one keeps the valid choice and its preview.
    await openDialog();
    await configure({placementX: 0, placementY: 0, zoom: 1, nearest: false, tiling: 'mirrorBoth'});
    let changedBefore = await changedCount();
    await browse(badFile);
    state = await readDialog();
    assert(state.file.name === 'fixture-tile.png' && state.file.status.includes('could not be read'),
        'an invalid file after a valid one keeps the previous choice and shows the error');
    assert((await changedCount()) === changedBefore, 'the preview is unchanged by the invalid file');
    await cancelDialog();
    assert((await changedCount()) === 0 && (await historyLength()) === before, 'final state is the original image');

    fs.writeFileSync(path.join(directory, 'measurements.json'), JSON.stringify(measured, null, 2));
    log('history length ' + (await historyLength()));
};
