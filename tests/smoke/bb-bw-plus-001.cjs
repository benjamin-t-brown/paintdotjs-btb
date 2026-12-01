// bb-bw-plus-001: Adjustments > Black and White+ (after BoltBait's Black and White+ adjustment).
// Level: real mouse clicks on the Adjustments menu, the entry and OK/Cancel; the method list is chosen with
// page.selectOption and the sliders are typed into the number inputs with page.fill (real input events).
// Pixels, history and selections are prepared and read through the app API (page.evaluate). Expected pixels
// are computed in this probe from the plugin formula (independently of the production code), and the six
// methods are also checked against hard-coded gray values for known probe pixels.
module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    log('document ' + size.width + 'x' + size.height);
    assert(size.width >= 400 && size.height >= 300, 'blank document is large enough for the probe');

    // Known probe pixels in the first row (x = 0..3), then an opaque colour ramp. Stores the canvas
    // read-back as the baseline (window.__orig).
    let fill = () => app(() => {
        let workspace = window.app.getActiveDocumentWorkspace();
        let layer = workspace.getActiveLayer();
        let surface = layer.getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let image = new ImageData(width, height);
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let offset = (y * width + x) * 4;
                image.data[offset] = Math.round(x * 255 / (width - 1));
                image.data[offset + 1] = Math.round(y * 255 / (height - 1));
                image.data[offset + 2] = (x * 3 + y * 5) & 255;
                image.data[offset + 3] = 255;
            }
        }
        let known = [[200, 100, 50], [255, 0, 0], [255, 255, 255], [128, 128, 128]];
        known.forEach((color, x) => {
            image.data.set([color[0], color[1], color[2], 255], x * 4);
        });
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

    let click = async selector => {
        let box = await page.evaluate(selector => {
            let rect = document.querySelector(selector).getBoundingClientRect();
            return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
        }, selector);
        await page.mouse.click(box.x, box.y);
    };
    let openMenu = async () => {
        await click('[id="menu.layers.adjustments"]');
        await page.waitForFunction(() => document.getElementById('adjustment.blackAndWhitePlusEffect') !== null,
            null, {timeout: 5000});
    };
    let closeMenus = async () => {
        await page.keyboard.press('Escape');
        await page.mouse.click(5, 400);
        await page.waitForTimeout(30);
    };
    let openDialog = async () => {
        await openMenu();
        await click('[id="adjustment.blackAndWhitePlusEffect"]');
        await page.waitForSelector('.effect-config-dialog', {timeout: 5000});
        await page.waitForTimeout(50);
        return app(() => {
            let dialog = document.querySelector('.effect-config-dialog');
            let content = dialog.querySelector('.effect-config-content');
            let select = content.querySelector('select');
            return {
                title: dialog.querySelector('.app-dialog-title strong').textContent,
                controlCount: content.children.length,
                method: select.value,
                options: Array.from(select.options).map(option => ({value: option.value, text: option.textContent})),
                sliders: Array.from(content.querySelectorAll('input[type=range]')).map(range => {
                    let row = range.closest('.effect-config-row');
                    return {
                        label: row.querySelector('label').textContent.trim(), min: range.min, max: range.max,
                        value: range.value, number: row.querySelector('input[type=number]').value
                    };
                })
            };
        });
    };
    // Chooses the method and types brightness / contrast (always set all three: the dialog remembers values).
    let setControls = async (method, brightness, contrast) => {
        await page.selectOption('.effect-config-content select', method);
        await page.fill('.effect-config-content .effect-config-row:nth-child(2) input[type=number]',
            String(brightness));
        await page.fill('.effect-config-content .effect-config-row:nth-child(3) input[type=number]',
            String(contrast));
        await page.waitForTimeout(30);
    };
    let confirmDialog = async () => {
        let before = await historyLength();
        await click('.effect-config-dialog button[type=submit]');
        await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
        await page.waitForFunction(count => window.app.getActiveDocumentWorkspace().getHistory()
            .getUndoStack().length > count, before, {timeout: 10000});
        return (await historyLength()) - before;
    };

    // Compares the canvas with window.__orig. mode 'none' = unchanged; 'bw' = the existing Black and White
    // formula; 'plus' = the ported formula for {method, brightness, contrast}, inside rect.
    let compare = (mode, options, rect, tolerance) => app(({mode, options, rect, tolerance}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let data = surface.context.getImageData(0, 0, width, height).data;
        let original = window.__orig;
        let bounds = rect || {x: 0, y: 0, width, height};
        let clamp = value => Math.max(0, Math.min(255, value));
        let f = Math.fround;
        let weighted = (wr, wg, wb, r, g, b) => Math.trunc(f(f(f(f(wr) * r) + f(f(wg) * g)) + f(f(wb) * b)));
        let plus = (r, g, b) => {
            let {method, brightness, contrast} = options;
            // Paint.NET Brightness / Contrast, rounded to bytes.
            let intensity = Math.round(r * 0.299 + g * 0.587 + b * 0.114);
            let multiply = 1;
            let divide = 1;
            if (contrast < 0) {
                multiply = contrast + 100;
                divide = 100;
            } else if (contrast > 0) {
                multiply = 100;
                divide = 100 - contrast;
            }
            let shift = divide === 100
                ? (intensity - 127) * multiply / divide + 127 - intensity + brightness
                : (intensity - 127 + brightness) * multiply / divide + 127 - intensity;
            let [red, green, blue] = [r, g, b].map(value => clamp(Math.round(value + shift)));
            if (red === green && green === blue) {
                return red;
            }
            switch (method) {
                case 'luminosity': return weighted(0.2126, 0.7152, 0.0722, red, green, blue);
                case 'average': return Math.trunc((red + green + blue) / 3);
                case 'lightness': return Math.trunc((Math.max(red, green, blue) + Math.min(red, green, blue)) / 2);
                case 'maximum': return Math.max(red, green, blue);
                case 'minimum': return Math.min(red, green, blue);
                default: return weighted(0.299, 0.587, 0.114, red, green, blue);
            }
        };
        let wrongInside = 0;
        let wrongOutside = 0;
        let first = null;
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let inside = x >= bounds.x && x < bounds.x + bounds.width
                    && y >= bounds.y && y < bounds.y + bounds.height;
                let offset = (y * width + x) * 4;
                let r = original[offset];
                let g = original[offset + 1];
                let b = original[offset + 2];
                let expected = [r, g, b, 255];
                if (inside && mode === 'bw') {
                    let gray = Math.round(r * 0.299 + g * 0.587 + b * 0.114);
                    expected = [gray, gray, gray, 255];
                } else if (inside && mode === 'plus') {
                    let gray = plus(r, g, b);
                    expected = [gray, gray, gray, 255];
                }
                let same = true;
                for (let channel = 0; channel < 4; ++channel) {
                    if (Math.abs(data[offset + channel] - expected[channel]) > (channel < 3 ? tolerance : 0)) {
                        same = false;
                    }
                }
                if (!same) {
                    if (first === null) {
                        first = {x, y, inside, got: Array.from(data.slice(offset, offset + 4)), expected};
                    }
                    if (inside) {
                        wrongInside += 1;
                    } else {
                        wrongOutside += 1;
                    }
                }
            }
        }
        return {wrongInside, wrongOutside, first};
    }, {mode, options, rect, tolerance});
    let pixel = x => app(x => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return Array.from(surface.context.getImageData(x, 0, 1, 1).data).slice(0, 3);
    }, x);

    // 1. Menu: Black and White+ is listed with its icon, right after Black and White.
    await fill();
    await openMenu();
    let entry = await app(() => {
        let element = document.getElementById('adjustment.blackAndWhitePlusEffect');
        let image = element.querySelector('img.icon');
        let names = Array.from(element.parentElement.children).map(child =>
            (child.querySelector('.text') || child).textContent.trim()).filter(text => text !== '');
        return {
            text: (element.querySelector('.text') || element).textContent.trim(),
            src: image === null ? null : image.getAttribute('src'),
            loaded: image !== null && image.complete && image.naturalWidth > 0,
            names
        };
    });
    log('Adjustments: ' + entry.names.join(' | '));
    assert(entry.text === 'Black and White+', 'Adjustments lists Black and White+ (got ' + entry.text + ')');
    assert(entry.src !== null && entry.src.endsWith('black_and_white_plus_effect.png') && entry.loaded,
        'the Black and White+ icon loads (src ' + entry.src + ')');
    assert(entry.names.indexOf('Black and White+') === entry.names.indexOf('Black and White') + 1
        && entry.names.includes('Black and White'), 'Black and White+ sits next to Black and White');
    await shot('adjustments-menu');
    await closeMenus();

    // 2. Dialog: method list with the six plugin labels (default Paint.NET), brightness -10, contrast 10.
    let dialog = await openDialog();
    log('dialog: ' + JSON.stringify(dialog));
    assert(dialog.title === 'Black and White+', 'the dialog title is the effect name (got ' + dialog.title + ')');
    assert(dialog.controlCount === 3, 'three controls (got ' + dialog.controlCount + ')');
    let methods = ['Paint.NET Method', 'Luminosity Method', 'Average Method', 'Lightness Method',
        'Maximum Method', 'Minimum Method'];
    assert(dialog.options.length === 6 && methods.every((text, index) => dialog.options[index].text === text),
        'the method list has the six plugin labels in order (got ' + dialog.options.map(o => o.text).join(', ') + ')');
    assert(dialog.method === 'paintNet', 'the default method is Paint.NET (got ' + dialog.method + ')');
    assert(dialog.sliders.length === 2, 'two sliders');
    assert(dialog.sliders[0].label === 'Brightness / Contrast' && dialog.sliders[1].label === 'Contrast',
        'slider labels (got ' + dialog.sliders.map(s => s.label).join(' / ') + ')');
    assert(dialog.sliders[0].min === '-100' && dialog.sliders[0].max === '100' && dialog.sliders[0].number === '-10',
        'brightness runs -100..100 and defaults to -10 (got ' + JSON.stringify(dialog.sliders[0]) + ')');
    assert(dialog.sliders[1].min === '-100' && dialog.sliders[1].max === '100' && dialog.sliders[1].number === '10',
        'contrast runs -100..100 and defaults to 10 (got ' + JSON.stringify(dialog.sliders[1]) + ')');
    await shot('dialog');

    // 2a. Cancel after a preview leaves pixels and history alone.
    let before = await historyLength();
    await page.selectOption('.effect-config-content select', 'maximum');
    await page.waitForTimeout(50);
    let preview = await compare('plus', {method: 'maximum', brightness: -10, contrast: 10}, null, 1);
    assert(preview.wrongInside === 0, 'the preview shows the Maximum result (wrong: ' + preview.wrongInside + ')');
    await click('.effect-config-footer button[type=button]');
    await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    let result = await compare('none', null, null, 0);
    assert(result.wrongInside === 0, 'Cancel restores the original pixels (wrong: ' + result.wrongInside + ')');

    // 3. Each method with brightness 0 / contrast 0: exact gray values for the known probe pixels, exact
    // full-image match, one history entry, undo restores. Hard-coded expectations are for (200,100,50),
    // (255,0,0), (255,255,255), (128,128,128).
    let known = {
        paintNet: [124, 76, 255, 128],
        luminosity: [117, 54, 255, 128],
        average: [116, 85, 255, 128],
        lightness: [125, 127, 255, 128],
        maximum: [200, 255, 255, 128],
        minimum: [50, 0, 255, 128]
    };
    for (let method of Object.keys(known)) {
        await fill();
        await openDialog();
        await setControls(method, 0, 0);
        let added = await confirmDialog();
        assert(added === 1, method + ': exactly one history entry (got ' + added + ')');
        let grays = [];
        for (let x = 0; x < 4; ++x) {
            let rgb = await pixel(x);
            assert(rgb[0] === rgb[1] && rgb[1] === rgb[2], method + ': probe pixel ' + x + ' is gray (' + rgb + ')');
            grays.push(rgb[0]);
        }
        log(method + ' known pixels -> ' + grays);
        assert(grays.every((value, index) => value === known[method][index]),
            method + ': probe pixels give ' + known[method] + ' (got ' + grays + ')');
        result = await compare('plus', {method, brightness: 0, contrast: 0}, null, 0);
        assert(result.wrongInside === 0, method + ': every pixel matches the ported formula (wrong: '
            + result.wrongInside + ', first: ' + JSON.stringify(result.first) + ')');
        let changed = await compare('none', null, null, 0);
        assert(changed.wrongInside > 1000, method + ': the image really changed (' + changed.wrongInside + ')');
        await undo();
        result = await compare('none', null, null, 0);
        assert(result.wrongInside === 0, method + ': undo restores the original pixels (wrong: '
            + result.wrongInside + ')');
        if (method === 'paintNet') {
            await shot('paintnet-method');
        }
    }

    // 4. Defaults (OK straight away, -10 / 10): Paint.NET method after Brightness / Contrast.
    await fill();
    await openDialog();
    await setControls('paintNet', -10, 10);
    let added = await confirmDialog();
    assert(added === 1, 'the defaults add exactly one history entry (got ' + added + ')');
    result = await compare('plus', {method: 'paintNet', brightness: -10, contrast: 10}, null, 1);
    log('defaults full image: ' + JSON.stringify(result));
    assert(result.wrongInside === 0, 'defaults match the ported formula within 1 (wrong: ' + result.wrongInside
        + ', first: ' + JSON.stringify(result.first) + ')');
    await undo();
    result = await compare('none', null, null, 0);
    assert(result.wrongInside === 0, 'undo restores the original after the defaults');

    // 5. Another method with non-default brightness / contrast.
    await fill();
    await openDialog();
    await setControls('lightness', 25, -30);
    added = await confirmDialog();
    assert(added === 1, 'a lightness apply adds exactly one history entry (got ' + added + ')');
    result = await compare('plus', {method: 'lightness', brightness: 25, contrast: -30}, null, 1);
    assert(result.wrongInside === 0, 'lightness 25 / -30 matches the ported formula within 1 (wrong: '
        + result.wrongInside + ', first: ' + JSON.stringify(result.first) + ')');
    await undo();
    result = await compare('none', null, null, 0);
    assert(result.wrongInside === 0, 'undo restores the original after the lightness apply');

    // 6. The existing Black and White adjustment still gives its old pixels (one history entry, no dialog).
    await fill();
    await openMenu();
    before = await historyLength();
    await click('[id="adjustment.desaturateEffect"]');
    await page.waitForFunction(count => window.app.getActiveDocumentWorkspace().getHistory()
        .getUndoStack().length > count, before, {timeout: 10000});
    assert((await historyLength()) - before === 1, 'Black and White adds exactly one history entry');
    result = await compare('bw', null, null, 0);
    assert(result.wrongInside === 0, 'Black and White gives the unchanged pixels (wrong: ' + result.wrongInside
        + ', first: ' + JSON.stringify(result.first) + ')');
    await undo();
    result = await compare('none', null, null, 0);
    assert(result.wrongInside === 0, 'undo restores the original after Black and White');

    // 7. Selection: only the selected rectangle changes.
    let rect = {x: 101, y: 53, width: 211, height: 97};
    await fill();
    await setSelection(rect);
    await openDialog();
    await setControls('minimum', 0, 0);
    added = await confirmDialog();
    assert(added === 1, 'a selection apply adds exactly one history entry (got ' + added + ')');
    result = await compare('plus', {method: 'minimum', brightness: 0, contrast: 0}, rect, 0);
    log('selection: ' + JSON.stringify(result));
    assert(result.wrongInside === 0 && result.wrongOutside === 0,
        'Black and White+ only changes the selection (inside wrong: ' + result.wrongInside
        + ', outside wrong: ' + result.wrongOutside + ', first: ' + JSON.stringify(result.first) + ')');
    await undo();
    result = await compare('none', null, null, 0);
    assert(result.wrongInside === 0, 'undo restores the original after a selection apply');
    await setSelection(null);
};
