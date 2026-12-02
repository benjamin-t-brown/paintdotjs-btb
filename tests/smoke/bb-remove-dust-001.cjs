// bb-remove-dust-001: Effects > Photo > Remove Dust (after BoltBait's Remove Dust plugin).
// Level: real mouse clicks on Effects, the Photo submenu, the entry and OK / Cancel; the Dust Color
// choice is set with page.selectOption (DOM select, fires the change event). Pixels, history and
// selections go through the app API (page.evaluate).
// The plugin's rule (decompiled RemoveDustEffectPlugin.Render): inside the render rectangle each
// pixel is blended with the SOURCE pixel to its left, Darken for the White choice and Lighten for
// Black; the first pixel of each row pairs with itself. The expected pixels below are derived by
// hand (the explicit samples) and by an independent floating point model in this file; the
// production code is not called for them. Pixels with partial alpha may differ by 2.
module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    log('document ' + size.width + 'x' + size.height);
    assert(size.width >= 400 && size.height >= 300, 'blank document is large enough for the probe');

    // Fixture: opaque mid gray (128) with isolated specks, edges and a larger feature.
    //  A  light 1px speck (20,20)=250, dark 1px speck (40,20)=10, light 2px speck (60..61,20)=250
    //  B  light speck at the image's left edge (0,30)=255
    //  C  light band x100..129 and dark band x150..179, rows 50..80
    //  D  larger light feature x200..209, y100..109
    //  E  1px tall light line y=200, x20..60
    //  F  selection edge case: dark (149,95)=10, light (150,95)=255
    //  G  partly transparent pair: (299,50)=(20,40,60,255), (300,50)=(200,100,50,128)
    await app(() => {
        let workspace = window.app.getActiveDocumentWorkspace();
        let layer = workspace.getActiveLayer();
        let surface = layer.getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let image = new ImageData(width, height);
        let set = (x, y, r, g, b, a) => {
            let offset = (y * width + x) * 4;
            image.data[offset] = r;
            image.data[offset + 1] = g;
            image.data[offset + 2] = b;
            image.data[offset + 3] = a === undefined ? 255 : a;
        };
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                set(x, y, 128, 128, 128);
            }
        }
        set(20, 20, 250, 250, 250);
        set(40, 20, 10, 10, 10);
        set(60, 20, 250, 250, 250);
        set(61, 20, 250, 250, 250);
        set(0, 30, 255, 255, 255);
        for (let y = 50; y <= 80; ++y) {
            for (let x = 100; x <= 129; ++x) {
                set(x, y, 255, 255, 255);
            }
            for (let x = 150; x <= 179; ++x) {
                set(x, y, 0, 0, 0);
            }
        }
        for (let y = 100; y <= 109; ++y) {
            for (let x = 200; x <= 209; ++x) {
                set(x, y, 255, 255, 255);
            }
        }
        for (let x = 20; x <= 60; ++x) {
            set(x, 200, 255, 255, 255);
        }
        set(149, 95, 10, 10, 10);
        set(150, 95, 255, 255, 255);
        set(299, 50, 20, 40, 60, 255);
        set(300, 50, 200, 100, 50, 128);
        surface.context.putImageData(image, 0, 0);
        layer.invalidate();
        window.__orig = new Uint8ClampedArray(surface.context.getImageData(0, 0, width, height).data);
    });

    let historyLength = () => app(() => window.app.getActiveDocumentWorkspace().getHistory().getUndoStack().length);
    let undo = () => app(() => window.app.getActiveDocumentWorkspace().getHistory().stepBackward());
    let redo = () => app(() => window.app.getActiveDocumentWorkspace().getHistory().stepForward());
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
    // Gray value (red channel) of a sample, for the opaque fixture pixels.
    let gray = async (x, y) => (await pixel(x, y))[0];
    let row = async (y, from, to) => {
        let values = [];
        for (let x = from; x <= to; ++x) {
            values.push(await gray(x, y));
        }
        return values.join(',');
    };

    let center = async selector => page.evaluate(selector => {
        let rect = document.querySelector(selector).getBoundingClientRect();
        return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
    }, selector);
    let click = async selector => {
        let box = await center(selector);
        await page.mouse.click(box.x, box.y);
    };

    let openPhotoMenu = async () => {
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
        await page.waitForFunction(() => document.getElementById('menu.effects.removeDustEffect') !== null,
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
            controlCount: content.children.length,
            numbers: content.querySelectorAll('input[type=number]').length,
            colors: content.querySelectorAll('input[type=color]').length,
            selects: Array.from(content.querySelectorAll('select')).map(select => ({
                value: select.value,
                label: select.closest('.effect-config-row').querySelector('label').textContent.trim(),
                options: Array.from(select.options).map(option => option.value + ':' + option.textContent)
            }))
        };
    });
    let openDialog = async () => {
        await openPhotoMenu();
        await click('[id="menu.effects.removeDustEffect"]');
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
    let setDustColor = value => page.selectOption('.effect-config-content select >> nth=0', value);

    // Independent model: for every pixel in rect (the whole image when null) blend the source pixel
    // to the left (the pixel itself at the rectangle's left edge) with the pixel, in floating point
    // with the standard alpha compositing weights. Returns the number of pixels outside tolerance
    // (0 when both pixels are opaque, 2 otherwise) and the number of pixels that changed.
    let compare = cfg => app(cfg => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let data = surface.context.getImageData(0, 0, width, height).data;
        let orig = window.__orig;
        let b = cfg.rect || {x: 0, y: 0, width, height};
        let wrong = 0;
        let changed = 0;
        let first = null;
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let offset = (y * width + x) * 4;
                let expected = Array.from(orig.slice(offset, offset + 4));
                let tolerance = 0;
                let inside = x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height;
                if (inside && cfg.mode !== 'none') {
                    let previous = x === b.x ? offset : offset - 4;
                    let aL = orig[previous + 3] / 255;
                    let aU = orig[offset + 3] / 255;
                    let alpha = aL + aU - aL * aU;
                    if (aL < 1 || aU < 1) {
                        tolerance = 2;
                    }
                    if (alpha > 0) {
                        for (let channel = 0; channel < 3; ++channel) {
                            let lower = orig[previous + channel];
                            let upper = orig[offset + channel];
                            let blended = cfg.mode === 'white' ? Math.min(lower, upper) : Math.max(lower, upper);
                            expected[channel] = (lower * aL * (1 - aU) + upper * aU * (1 - aL) + blended * aL * aU) / alpha;
                        }
                        expected[3] = alpha * 255;
                    } else {
                        expected = [0, 0, 0, 0];
                    }
                }
                let same = true;
                for (let channel = 0; channel < 4; ++channel) {
                    if (Math.abs(data[offset + channel] - expected[channel]) > tolerance + 1e-9) {
                        same = false;
                    }
                }
                if (data[offset] !== orig[offset] || data[offset + 1] !== orig[offset + 1]
                    || data[offset + 2] !== orig[offset + 2] || data[offset + 3] !== orig[offset + 3]) {
                    changed += 1;
                }
                if (!same) {
                    wrong += 1;
                    if (first === null) {
                        first = {x, y, got: Array.from(data.slice(offset, offset + 4)), expected};
                    }
                }
            }
        }
        return {wrong, changed, first};
    }, cfg);

    // Sanity: the fixture is what the hand derived samples assume.
    assert((await row(20, 19, 22)) === '128,250,128,128', 'fixture: light speck at (20,20)');
    assert((await gray(0, 30)) === 255 && (await gray(149, 95)) === 10 && (await gray(150, 95)) === 255,
        'fixture: edge and selection edge specks');
    let alphaPixel = await pixel(300, 50);
    assert(Math.abs(alphaPixel[3] - 128) <= 1, 'fixture: partly transparent pixel (' + alphaPixel.join() + ')');

    // 1. Menu: Remove Dust sits in Effects > Photo with the prepared icon.
    await openPhotoMenu();
    let texts = await app(() => {
        let entry = document.getElementById('menu.effects.removeDustEffect');
        return Array.from(entry.parentElement.children).map(child => (child.querySelector('.text') || child).textContent.trim());
    });
    log('Photo submenu: ' + texts.join(' | '));
    assert(texts.includes('Remove Dust'), 'Effects > Photo lists Remove Dust');
    assert(texts.includes('Vignette+') && texts.includes('Vignette') && texts.includes('Glow') && texts.includes('Sharpen'),
        'the other Photo entries are still listed');
    let icon = await app(() => {
        let image = document.getElementById('menu.effects.removeDustEffect').querySelector('img.icon');
        return {src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0};
    });
    assert(icon.src.endsWith('bb_remove_dust_effect.png') && icon.loaded, 'the menu icon loads (' + icon.src + ')');
    await shot('photo-submenu');
    await closeMenus();

    // 2. Dialog layout and defaults: one choice, Dust Color, White (default) and Black.
    let dialog = await openDialog();
    log('dialog: ' + JSON.stringify(dialog));
    assert(dialog.title === 'Remove Dust', 'the dialog title is the effect name (' + dialog.title + ')');
    assert(dialog.controlCount === 1 && dialog.selects.length === 1 && dialog.numbers === 0 && dialog.colors === 0,
        'the dialog has exactly one control, a choice list');
    assert(dialog.selects[0].label === 'Dust Color', 'the choice is labelled Dust Color (' + dialog.selects[0].label + ')');
    assert(dialog.selects[0].options.join('|') === 'white:White|black:Black', 'choices are White and Black (' + dialog.selects[0].options.join('|') + ')');
    assert(dialog.selects[0].value === 'white', 'Dust Color defaults to White');
    await shot('dialog-defaults');

    // Cancel after changing the choice: pixels and history unchanged.
    await setDustColor('black');
    await page.waitForTimeout(150);
    let before = await historyLength();
    await click('.effect-config-footer button[type=button]');
    await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    let result = await compare({mode: 'none'});
    assert(result.wrong === 0 && result.changed === 0, 'Cancel restores the original pixels (changed: ' + result.changed + ')');

    // 3. White (default): Darken against the left neighbour, whole image.
    dialog = await openDialog();
    assert(dialog.selects[0].value === 'white', 'the dialog reopens with White');
    await page.waitForTimeout(100);
    let added = await confirmDialog();
    assert(added === 1, 'Remove Dust (White) adds exactly one history entry (got ' + added + ')');
    result = await compare({mode: 'white'});
    log('white, whole image: ' + JSON.stringify(result));
    assert(result.wrong === 0, 'White matches the Darken pair rule on every pixel (wrong: ' + result.wrong
        + ', first: ' + JSON.stringify(result.first) + ')');
    assert(result.changed > 50, 'White changed pixels (' + result.changed + ')');
    // Hand derived samples (background 128).
    let samples = {
        lightSpeck: await row(20, 19, 22),
        darkSpeck: await row(20, 39, 42),
        twoPixelSpeck: await row(20, 59, 63),
        leftEdgeSpeck: await row(30, 0, 2),
        lightBand: await row(60, 99, 102) + ' | ' + await row(60, 128, 131),
        darkBand: await row(60, 148, 151) + ' | ' + await row(60, 178, 181),
        larger: await row(105, 199, 202) + ' | ' + await row(105, 208, 211),
        verticalNeighbours: (await gray(205, 99)) + ',' + (await gray(205, 110)),
        line: await row(200, 19, 22) + ' | ' + await row(200, 59, 62),
        partlyTransparent: (await pixel(300, 50)).join()
    };
    log('white samples: ' + JSON.stringify(samples));
    assert(samples.lightSpeck === '128,128,128,128', 'a 1px light speck is removed');
    assert(samples.darkSpeck === '128,10,10,128', 'a 1px dark speck is kept and grows one pixel to the right');
    assert(samples.twoPixelSpeck === '128,128,250,128,128', 'a 2px light speck shrinks to its right pixel');
    assert(samples.leftEdgeSpeck === '255,128,128', 'the first pixel of the row pairs with itself (stays 255), the next one is darkened');
    assert(samples.lightBand === '128,128,255,255 | 255,255,128,128', 'a light band loses its left pixel (its left edge moves right)');
    assert(samples.darkBand === '128,128,0,0 | 0,0,0,128', 'a dark band keeps its left edge and gains a pixel on its right');
    assert(samples.larger === '128,128,255,255 | 255,255,128,128', 'a larger light feature keeps its body and loses one column on its left');
    assert(samples.verticalNeighbours === '128,128', 'rows above and below the feature are not touched');
    assert(samples.line === '128,128,255,255 | 255,255,128,128', 'a 1px tall light line stays, shortened by one on its left');
    let alphaWhite = await pixel(300, 50);
    assert(alphaWhite[3] >= 254 && Math.abs(alphaWhite[0] - 20) <= 1 && Math.abs(alphaWhite[1] - 40) <= 1,
        'partly transparent pixel over an opaque left neighbour becomes opaque and darker (' + alphaWhite.join() + ')');
    await shot('white-whole-image');
    await undo();
    result = await compare({mode: 'none'});
    assert(result.changed === 0, 'undo restores the original pixels');
    await redo();
    result = await compare({mode: 'white'});
    assert(result.wrong === 0, 'redo reapplies the White result');
    await undo();
    result = await compare({mode: 'none'});
    assert(result.changed === 0, 'second undo restores the original pixels');

    // 4. Black: Lighten, whole image.
    dialog = await openDialog();
    await setDustColor('black');
    await page.waitForTimeout(150);
    assert((await readDialog()).selects[0].value === 'black', 'Black is selected');
    await shot('dialog-black');
    added = await confirmDialog();
    assert(added === 1, 'Remove Dust (Black) adds exactly one history entry (got ' + added + ')');
    result = await compare({mode: 'black'});
    log('black, whole image: ' + JSON.stringify(result));
    assert(result.wrong === 0, 'Black matches the Lighten pair rule on every pixel (wrong: ' + result.wrong
        + ', first: ' + JSON.stringify(result.first) + ')');
    samples = {
        lightSpeck: await row(20, 19, 22),
        darkSpeck: await row(20, 39, 42),
        twoPixelSpeck: await row(20, 59, 63),
        leftEdgeSpeck: await row(30, 0, 2),
        lightBand: await row(60, 99, 102) + ' | ' + await row(60, 128, 131),
        darkBand: await row(60, 148, 151) + ' | ' + await row(60, 178, 181),
        larger: await row(105, 199, 202) + ' | ' + await row(105, 208, 211),
        partlyTransparent: (await pixel(300, 50)).join()
    };
    log('black samples: ' + JSON.stringify(samples));
    assert(samples.lightSpeck === '128,250,250,128', 'a 1px light speck is kept and grows one pixel to the right');
    assert(samples.darkSpeck === '128,128,128,128', 'a 1px dark speck is removed');
    assert(samples.twoPixelSpeck === '128,250,250,250,128', 'a 2px light speck grows one pixel to the right');
    assert(samples.leftEdgeSpeck === '255,255,128', 'the first pixel of the row pairs with itself, its right neighbour takes the light value');
    assert(samples.lightBand === '128,255,255,255 | 255,255,255,128', 'a light band gains a pixel on its right');
    assert(samples.darkBand === '128,128,128,0 | 0,0,128,128', 'a dark band loses its left pixel and its right edge moves left');
    assert(samples.larger === '128,255,255,255 | 255,255,255,128', 'a larger light feature grows one column on its right');
    let alphaBlack = await pixel(300, 50);
    assert(alphaBlack[3] >= 254 && alphaBlack[0] > 100 && alphaBlack[0] < 120,
        'partly transparent pixel blends the lighter channel by its alpha (' + alphaBlack.join() + ')');
    await shot('black-whole-image');
    await undo();
    result = await compare({mode: 'none'});
    assert(result.changed === 0, 'undo restores the original pixels after Black');

    // 5. Selection boundary. The plugin renders the selection bounds [150, 250) x [90, 130): the
    // first pixel of each row pairs with itself, so the light pixel at (150,95) survives although
    // its left neighbour (149,95) is dark; the whole-image run above darkens it. Outside the
    // selection nothing changes, including pixels the whole-image run changed.
    let rect = {x: 150, y: 90, width: 100, height: 40};
    await setSelection(rect);
    dialog = await openDialog();
    // The dialog remembers the last confirmed choice (Black); choose White for this run.
    await setDustColor('white');
    await page.waitForTimeout(150);
    assert((await readDialog()).selects[0].value === 'white', 'White is selected for the selection run');
    await shot('dialog-selection');
    added = await confirmDialog();
    assert(added === 1, 'Remove Dust in a selection adds exactly one history entry (got ' + added + ')');
    result = await compare({mode: 'white', rect});
    log('white, selection: ' + JSON.stringify(result));
    assert(result.wrong === 0, 'selection result matches the rule inside the bounds and the source outside (wrong: '
        + result.wrong + ', first: ' + JSON.stringify(result.first) + ')');
    assert(result.changed > 5, 'the selection run changed pixels (' + result.changed + ')');
    assert((await row(95, 148, 152)) === '128,10,255,128,128', 'the left edge pixel of the selection pairs with itself, not with the pixel outside');
    assert((await gray(149, 95)) === 10, 'the pixel just left of the selection is unchanged');
    assert((await row(105, 199, 202)) === '128,128,255,255', 'the feature inside the selection loses its left column');
    for (let [x, y] of [[100, 60], [101, 60], [129, 60], [20, 20], [250, 95], [200, 89], [200, 130], [149, 105]]) {
        let now = await pixel(x, y);
        let was = await original(x, y);
        assert(now.join() === was.join(), 'pixel (' + x + ',' + y + ') outside the selection is unchanged');
    }
    let wasLight = await original(100, 60);
    assert(wasLight[0] === 255, 'pixel (100,60) is a light band edge that the whole-image run would darken');
    await shot('selection');
    await undo();
    result = await compare({mode: 'none'});
    assert(result.changed === 0, 'undo restores the original pixels after the selection run');
    await setSelection(null);

    log('history length ' + (await historyLength()));
};
