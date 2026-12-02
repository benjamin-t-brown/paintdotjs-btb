// bb-paste-alpha-001: Effects > Object > Paste Alpha (after BoltBait's Paste Alpha plugin, v4.6).
// Level: real mouse clicks on Effects, the Object submenu, the entry and the dialog's OK / Cancel; number
// inputs are filled with page.fill, the two lists with page.selectOption, the checkboxes are clicked.
// The clipboard is simulated by replacing navigator.clipboard.read in the page, so the real
// DocumentIO.readClipboardImageData() -> readClipboardImage() -> loadImage() path decodes a PNG blob
// ('denied' makes read() reject, 'empty' returns no items, 'text' a text-only item). The OS clipboard is not used.
// Pixels, history and selections go through the app API (page.evaluate).
//
// Expected alpha is derived here from the plugin's rules, independent of the production code, for the WHOLE image:
//   x' = ((placementX + 1) / 2 * clipHeight + x) * zoom      (the offset on x scales with the clip HEIGHT)
//   y' = ((placementY + 1) / 2 * clipWidth  + y) * zoom      (the offset on y scales with the clip WIDTH)
//   single precision, nearest neighbor = round half to even, the clip repeats in both directions;
//   gray source: Paint.NET intensity (7471 B + 38470 G + 19595 R) >> 16 of the sample; alpha source: its alpha;
//   invert: 255 - a; replace: a; minimum: min(a, current); multiply: FastScaleByteByte(a, current).
// RGB must be untouched. Whole-texel positions must match exactly; fractional (bilinear) positions within 1.
const fs = require('node:fs');
const path = require('node:path');

module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);
    let measured = {};
    let f32 = Math.fround;
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    let W = size.width, H = size.height;
    assert(W === 800 && H === 600, 'the blank document is 800x600');

    // Background: alpha 40..239, colors 120..219.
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
                image.data[offset + 3] = 40 + (x * 7 + y * 13) % 200;
            }
        }
        surface.context.putImageData(image, 0, 0);
        layer.invalidate();
        window.__orig = new Uint8ClampedArray(surface.context.getImageData(0, 0, width, height).data);
    });

    // Clipboard fixtures, 5x4 (width != height on purpose). gray: opaque texels; alpha: varying alpha.
    let CW = 5, CH = 4;
    let grayTexel = (i, j) => [30 + i * 40, 200 - j * 45 + i * 3, 10 + (i + j * 5) * 9, 255];
    let alphaTexel = (i, j) => [200, 10, 90, 20 + ((i * 53 + j * 91) % 230)];
    let clips = {};
    for (let [name, texel] of [['gray', grayTexel], ['alpha', alphaTexel]]) {
        let data = new Uint8Array(CW * CH * 4);
        for (let j = 0; j < CH; ++j) {
            for (let i = 0; i < CW; ++i) {
                data.set(texel(i, j), (j * CW + i) * 4);
            }
        }
        clips[name] = {data};
    }
    await app(({CW, CH, gray, alpha}) => {
        let make = bytes => {
            let canvas = document.createElement('canvas');
            canvas.width = CW;
            canvas.height = CH;
            let image = new ImageData(new Uint8ClampedArray(bytes), CW, CH);
            canvas.getContext('2d').putImageData(image, 0, 0);
            return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        };
        return Promise.all([make(gray), make(alpha)]).then(([g, a]) => {
            window.__clipBlobs = {gray: g, alpha: a};
            return true;
        });
    }, {CW, CH, gray: Array.from(clips.gray.data), alpha: Array.from(clips.alpha.data)});
    let setClipboard = (mode, fixture = 'gray') => app(({mode, fixture}) => {
        DocumentIO.internalClipboard = null;
        DocumentIO.internalClipboardInfo = null;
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
            return [{types: ['image/png'], getType: async () => window.__clipBlobs[fixture]}];
        };
    }, {mode, fixture});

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
    let getAlpha = async () => Buffer.from(await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(0, 0, surface.getWidth(), surface.getHeight()).data;
        let out = new Uint8Array(data.length / 4);
        for (let i = 0; i < out.length; ++i) {
            out[i] = data[i * 4 + 3];
        }
        let text = '';
        for (let i = 0; i < out.length; i += 8192) {
            text += String.fromCharCode.apply(null, out.subarray(i, i + 8192));
        }
        return btoa(text);
    }), 'base64');
    let origAlpha = await getAlpha();
    // Compares the layer's alpha with the expected bytes; also checks RGB against the original where visible.
    let compare = (expected, tolerance) => app(({b64, tolerance}) => {
        let want = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(0, 0, surface.getWidth(), surface.getHeight()).data;
        let mismatches = 0, first = null, rgbBad = 0, rgbChecked = 0, changed = 0;
        for (let i = 0; i < want.length; ++i) {
            let got = data[i * 4 + 3];
            if (Math.abs(got - want[i]) > tolerance) {
                mismatches += 1;
                if (first === null) {
                    first = {x: i % surface.getWidth(), y: Math.floor(i / surface.getWidth()), got, want: want[i]};
                }
            }
            if (got !== window.__orig[i * 4 + 3]) {
                changed += 1;
            }
            if (got >= 32) {
                rgbChecked += 1;
                let limit = Math.ceil(128 / got) + 1;
                for (let c = 0; c < 3; ++c) {
                    if (Math.abs(data[i * 4 + c] - window.__orig[i * 4 + c]) > limit) {
                        rgbBad += 1;
                        break;
                    }
                }
            }
        }
        return {mismatches, first, rgbBad, rgbChecked, changed, total: want.length};
    }, {b64: expected.toString('base64'), tolerance});
    let pixel = (x, y) => app(({x, y}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return Array.from(surface.context.getImageData(x, y, 1, 1).data);
    }, {x, y});
    let changedCount = () => app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(0, 0, surface.getWidth(), surface.getHeight()).data;
        let count = 0;
        for (let offset = 0; offset < data.length; ++offset) {
            if (data[offset] !== window.__orig[offset]) {
                count += 1;
            }
        }
        return count;
    });
    // Direct call of the renderer: the RGB of every pixel must be identical to the source.
    let directRgbCheck = (values, fixture) => app(async ({values, fixture}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let source = surface.context.getImageData(0, 0, surface.getWidth(), surface.getHeight());
        let blobs = window.__clipBlobs;
        navigator.clipboard.read = async () => [{types: ['image/png'], getType: async () => blobs[fixture]}];
        let clip = await DocumentIO.readClipboardImageData();
        let result = BitmapEffectEngine.apply(source, source.width, source.height,
            BitmapEffectEngine.EFFECTS.pasteAlphaEffect, values, null, clip);
        let bad = 0, alphaChanged = 0;
        for (let i = 0; i < source.data.length; i += 4) {
            if (result.data[i] !== source.data[i] || result.data[i + 1] !== source.data[i + 1]
                || result.data[i + 2] !== source.data[i + 2]) {
                bad += 1;
            }
            if (result.data[i + 3] !== source.data[i + 3]) {
                alphaChanged += 1;
            }
        }
        return {bad, alphaChanged};
    }, {values, fixture});

    // ---------- independent expectation ----------
    let roundHalfEven = value => {
        let floor = Math.floor(value);
        let fraction = value - floor;
        if (fraction !== 0.5) {
            return Math.round(value);
        }
        return floor % 2 === 0 ? floor : floor + 1;
    };
    let wrap = (v, n) => ((v % n) + n) % n;
    let sampleClip = (clip, x, y) => {
        // Bilinear, repeating; colors weighted by alpha.
        let x0 = Math.floor(x), y0 = Math.floor(y);
        let fx = x - x0, fy = y - y0;
        let a = 0, r = 0, g = 0, b = 0;
        for (let [dx, dy, weight] of [[0, 0, (1 - fx) * (1 - fy)], [1, 0, fx * (1 - fy)],
            [0, 1, (1 - fx) * fy], [1, 1, fx * fy]]) {
            if (weight === 0) {
                continue;
            }
            let o = (wrap(y0 + dy, CH) * CW + wrap(x0 + dx, CW)) * 4;
            let ta = clip.data[o + 3] * weight;
            a += ta;
            r += clip.data[o] * ta;
            g += clip.data[o + 1] * ta;
            b += clip.data[o + 2] * ta;
        }
        return a === 0 ? [0, 0, 0, 0] : [Math.round(r / a), Math.round(g / a), Math.round(b / a), Math.round(a)];
    };
    let expectedAlpha = (cfg, clip, rect = null, swapped = false) => {
        let out = Buffer.alloc(W * H);
        let offX = (cfg.placementX + 1) / 2 * (swapped ? CW : CH);
        let offY = (cfg.placementY + 1) / 2 * (swapped ? CH : CW);
        let zoom = f32(cfg.zoom);
        for (let y = 0; y < H; ++y) {
            for (let x = 0; x < W; ++x) {
                let current = origAlpha[y * W + x];
                if (rect !== null && !(x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height)) {
                    out[y * W + x] = current;
                    continue;
                }
                let sx = f32(f32(offX + x) * zoom);
                let sy = f32(f32(offY + y) * zoom);
                if (cfg.nearest) {
                    sx = f32(roundHalfEven(sx));
                    sy = f32(roundHalfEven(sy));
                }
                let [r, g, b, a] = sampleClip(clip, sx, sy);
                let value = cfg.source === 'gray' ? (7471 * b + 38470 * g + 19595 * r) >> 16 : a;
                if (cfg.invert) {
                    value = 255 - value;
                }
                if (cfg.merge === 'minimum') {
                    value = Math.min(value, current);
                } else if (cfg.merge === 'multiply') {
                    let product = value * current + 128;
                    value = ((product >> 8) + product) >> 8;
                }
                out[y * W + x] = value;
            }
        }
        return out;
    };

    // ---------- UI helpers ----------
    let center = async selector => page.evaluate(selector => {
        let rect = document.querySelector(selector).getBoundingClientRect();
        return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
    }, selector);
    let click = async selector => {
        let box = await center(selector);
        await page.mouse.click(box.x, box.y);
    };
    let openObjectMenu = async () => {
        await click('[id="menu.effects"]');
        await page.waitForFunction(() => document.getElementById('menu.effects.flipHorizontalEffect') !== null,
            null, {timeout: 5000});
        let submenuId = await app(() => {
            let entry = Array.from(document.querySelectorAll('.drop-entry.submenu-entry')).find(element =>
                (element.querySelector('.text') || element).textContent.trim() === 'Object');
            return entry === undefined ? null : entry.id;
        });
        assert(submenuId !== null, 'the Effects menu has an Object submenu');
        await click('[id="' + submenuId + '"]');
        await page.waitForFunction(() => document.getElementById('menu.effects.pasteAlphaEffect') !== null,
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
        await openObjectMenu();
        await click('[id="menu.effects.pasteAlphaEffect"]');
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
    let setCheckbox = async (index, wanted) => {
        let selector = '.effect-config-content input[type=checkbox] >> nth=' + index;
        let checked = await page.evaluate(index => document.querySelectorAll(
            '.effect-config-content input[type=checkbox]')[index].checked, index);
        if (checked !== wanted) {
            await page.click(selector);
        }
        assert(await page.evaluate(index => document.querySelectorAll(
            '.effect-config-content input[type=checkbox]')[index].checked, index) === wanted,
        'checkbox ' + index + ' is ' + wanted);
    };
    // The dialog remembers the last used values, so every run sets all controls.
    let configure = async cfg => {
        await page.selectOption('.effect-config-content select >> nth=0', cfg.merge);
        await page.selectOption('.effect-config-content select >> nth=1', cfg.source);
        await setNumber(0, cfg.placementX);
        await setNumber(1, cfg.placementY);
        await setNumber(2, cfg.zoom);
        await setCheckbox(0, cfg.nearest);
        await setCheckbox(1, cfg.invert);
        await page.waitForTimeout(300);
        let state = await readDialog();
        assert(state.numbers.map(n => n.value).join('|') === [cfg.placementX, cfg.placementY, cfg.zoom].join('|'),
            'dialog numbers are ' + [cfg.placementX, cfg.placementY, cfg.zoom]);
        assert(state.selects[0].value === cfg.merge && state.selects[1].value === cfg.source,
            'dialog lists are ' + cfg.merge + ' / ' + cfg.source);
    };
    let runEffect = async (cfg, name, extra = {}) => {
        await setClipboard('image', cfg.clip);
        await openDialog();
        await configure(cfg);
        if (extra.checkPreview) {
            let preview = await compare(extra.checkPreview, cfg.tolerance || 0);
            log(name + ' preview: ' + (preview.total - preview.mismatches) + '/' + preview.total + ' match');
            assert(preview.mismatches === 0, name + ': the live preview already equals the expected alpha');
        }
        await shot('dialog-' + name);
        let added = await confirmDialog();
        assert(added === 1, name + ' adds exactly one history entry (got ' + added + ')');
        await shot(name);
    };
    let verify = async (cfg, name, rect = null) => {
        let expected = expectedAlpha(cfg, clips[cfg.clip], rect);
        let result = await compare(expected, cfg.tolerance || 0);
        log(name + ': ' + (result.total - result.mismatches) + '/' + result.total + ' alpha match, '
            + result.changed + ' changed, rgb ok on ' + (result.rgbChecked - result.rgbBad) + '/' + result.rgbChecked
            + (result.first ? ', first mismatch ' + JSON.stringify(result.first) : ''));
        measured[name] = {...result, tolerance: cfg.tolerance || 0};
        assert(result.mismatches === 0, name + ': every pixel alpha equals the independently derived one');
        assert(result.rgbBad === 0, name + ': RGB is preserved');
        assert(result.changed > (rect === null ? 100000 : 5000), name + ': the effect actually changed the image');
        return result;
    };

    // ---------- 1. Menu ----------
    await setClipboard('image', 'gray');
    await openObjectMenu();
    let entries = await app(() => {
        let entry = document.getElementById('menu.effects.pasteAlphaEffect');
        return Array.from(entry.parentElement.children).map(child => (child.querySelector('.text') || child).textContent.trim());
    });
    log('Object submenu: ' + entries.join(' | '));
    for (let name of ['Paste Alpha', 'Object Shadow Pro', 'Outline Object']) {
        assert(entries.includes(name), 'Effects > Object still lists / now lists ' + name);
    }
    let icon = await app(() => {
        let image = document.getElementById('menu.effects.pasteAlphaEffect').querySelector('img.icon');
        return {src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0};
    });
    assert(icon.src.endsWith('bb_paste_alpha_effect.png') && icon.loaded, 'the menu icon loads (' + icon.src + ')');
    await shot('object-submenu');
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

    // ---------- 2. Dialog layout and defaults ----------
    let dialog = await openDialog();
    log('dialog: ' + JSON.stringify(dialog));
    assert(dialog.title === 'Paste Alpha', 'the dialog title is the effect name');
    assert(dialog.selects.length === 2 && dialog.selects.every(s => s.labelled === false),
        'two unlabelled lists');
    assert(dialog.selects[0].value === 'replace' && dialog.selects[0].options.join('|')
        === 'replace=Replace current alpha with|minimum=Minimum of current alpha &|multiply=Multiply current alpha with',
    'merge list: three plugin choices, default replace (' + JSON.stringify(dialog.selects[0]) + ')');
    assert(dialog.selects[1].value === 'gray' && dialog.selects[1].options.join('|')
        === 'gray=Shades of gray on clipboard|alpha=Alpha channel on clipboard',
    'source list: two plugin choices, default gray (' + JSON.stringify(dialog.selects[1]) + ')');
    assert(dialog.numbers.map(n => n.label).join('|') === 'Placement X|Placement Y|Zoom', 'number controls');
    let [px, py, zm] = dialog.numbers;
    assert(px.value === '-1' && px.min === '-2' && px.max === '2', 'Placement X is -2..2, default -1');
    assert(py.value === '-1' && py.min === '-2' && py.max === '2', 'Placement Y is -2..2, default -1');
    assert(zm.value === '1' && zm.min === '0.01' && zm.max === '10', 'Zoom is 0.01..10, default 1');
    assert(dialog.checkboxes.map(c => c.label + '=' + c.checked).join('|')
        === 'Nearest neighbor sampling=false|Invert calculation=false', 'two checkboxes, both off');
    assert(dialog.notices.length === 0, 'no notice while the clipboard holds an image');
    await shot('dialog-defaults');
    // Default values with the gray clip: placement (-1,-1) replace; preview already shows it.
    let defaults = {merge: 'replace', source: 'gray', placementX: -1, placementY: -1, zoom: 1, nearest: false, invert: false,
        clip: 'gray'};
    await page.waitForTimeout(250);
    let previewResult = await compare(expectedAlpha(defaults, clips.gray), 0);
    assert(previewResult.mismatches === 0, 'the default preview equals the derived alpha');
    // Cancel after changing values: pixels and history unchanged.
    await setNumber(0, 0.5);
    await page.selectOption('.effect-config-content select >> nth=1', 'alpha');
    await page.waitForTimeout(300);
    assert((await changedCount()) > 100000, 'the preview changes the image before Cancel');
    let before = await historyLength();
    await cancelDialog();
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    assert((await changedCount()) === 0, 'Cancel restores the original pixels');

    // ---------- 3. Both sources x three merge rules (whole-texel positions) ----------
    // Placement (0.5, 0.2): x offset = 0.75 * clipHeight(4) = 3, y offset = 0.6 * clipWidth(5) = 3.
    let place = {placementX: 0.5, placementY: 0.2, zoom: 1, nearest: false};
    let runs = [
        {name: 'gray-replace', merge: 'replace', source: 'gray', invert: false, clip: 'gray'},
        {name: 'gray-minimum-invert', merge: 'minimum', source: 'gray', invert: true, clip: 'gray'},
        {name: 'gray-multiply', merge: 'multiply', source: 'gray', invert: false, clip: 'gray'},
        {name: 'alpha-replace', merge: 'replace', source: 'alpha', invert: false, clip: 'alpha'},
        {name: 'alpha-minimum', merge: 'minimum', source: 'alpha', invert: false, clip: 'alpha'},
        {name: 'alpha-multiply-invert', merge: 'multiply', source: 'alpha', invert: true, clip: 'alpha'}
    ];
    for (let run of runs) {
        let cfg = {...place, ...run};
        let expected = expectedAlpha(cfg, clips[cfg.clip]);
        await runEffect(cfg, run.name, run.name === 'gray-replace' ? {checkPreview: expected} : {});
        await verify(cfg, run.name);
        await undo();
        assert((await changedCount()) === 0, run.name + ': undo restores the original pixels');
        // Direct renderer call on the restored original (replace and minimum are idempotent on a result).
        let direct = await directRgbCheck({merge: cfg.merge, source: cfg.source, placementX: cfg.placementX,
            placementY: cfg.placementY, zoom: cfg.zoom, nearest: cfg.nearest, invert: cfg.invert}, cfg.clip);
        assert(direct.bad === 0 && direct.alphaChanged > 100000,
            run.name + ' (direct renderer call): RGB identical for every pixel, alpha changed on ' + direct.alphaChanged);
    }
    // Source-defined geometry: the offset on x uses the clip HEIGHT and the one on y its WIDTH. The swapped
    // reading would give a different image, so the exact match above distinguishes them.
    {
        let cfg = {...place, merge: 'replace', source: 'gray', invert: false, clip: 'gray'};
        let real = expectedAlpha(cfg, clips.gray);
        let swapped = expectedAlpha(cfg, clips.gray, null, true);
        let differing = 0;
        for (let i = 0; i < real.length; ++i) {
            if (real[i] !== swapped[i]) {
                differing += 1;
            }
        }
        log('pixels where the swapped-offset reading would differ: ' + differing);
        measured.swappedReadingDiffers = differing;
        assert(differing > 100000, 'the fixture distinguishes the plugin geometry from the swapped one');
    }
    // An opaque clip read as alpha is 255 everywhere: multiply leaves the alpha unchanged, replace makes it opaque.
    {
        let cfg = {...place, merge: 'multiply', source: 'alpha', invert: false, clip: 'gray'};
        await runEffect(cfg, 'opaque-alpha-multiply');
        let result = await compare(origAlpha, 0);
        assert(result.mismatches === 0, 'multiplying by an opaque alpha channel keeps the current alpha');
        await undo();
    }

    // ---------- 4. Zoom and nearest neighbor ----------
    // Zoom 0.5, nearest: x' = x * 0.5 exactly, so every odd x/y is a half position rounded to even.
    {
        let cfg = {merge: 'replace', source: 'gray', placementX: -1, placementY: -1, zoom: 0.5, nearest: true,
            invert: false, clip: 'gray'};
        await runEffect(cfg, 'zoom-half-nearest');
        await verify(cfg, 'zoom-half-nearest');
        await undo();
    }
    // Zoom 0.5, bilinear: odd positions are the average of two texels (rounding within 1).
    {
        let cfg = {merge: 'replace', source: 'alpha', placementX: -1, placementY: -1, zoom: 0.5, nearest: false,
            invert: false, clip: 'alpha', tolerance: 1};
        await runEffect(cfg, 'zoom-half-bilinear');
        await verify(cfg, 'zoom-half-bilinear');
        await undo();
    }

    // ---------- 5. Selection ----------
    let rect = {x: 53, y: 41, width: 202, height: 116};
    await setSelection(rect);
    {
        let cfg = {...place, merge: 'minimum', source: 'gray', invert: true, clip: 'gray'};
        await runEffect(cfg, 'selection-gray-minimum-invert');
        await verify(cfg, 'selection-gray-minimum-invert', rect);
        // The boundary: pixels just inside change like the unselected render, pixels just outside keep their alpha.
        let whole = expectedAlpha(cfg, clips.gray);
        let current = await getAlpha();
        for (let [x, y, inside] of [[52, 41, false], [53, 41, true], [254, 156, true], [255, 156, false],
            [53, 40, false], [53, 157, false], [254, 157, false], [100, 100, true]]) {
            let want = inside ? whole[y * W + x] : origAlpha[y * W + x];
            assert(current[y * W + x] === want, 'selection edge pixel (' + x + ',' + y + ') is '
                + (inside ? 'rendered' : 'unchanged') + ' (alpha ' + current[y * W + x] + ', want ' + want + ')');
        }
        await shot('selection-result');
        await undo();
        assert((await changedCount()) === 0, 'undo restores the original pixels after the selection run');
    }
    await setSelection(null);

    // ---------- 6. Clipboard denied / empty / text-only: no result ----------
    let baseline = await historyLength();
    for (let mode of ['denied', 'empty', 'text']) {
        await setClipboard(mode);
        let state = await openDialog();
        assert(state.notices.length === 1 && state.notices[0].includes('does not contain an image'),
            mode + ' clipboard: the dialog shows the no-image notice (' + JSON.stringify(state.notices) + ')');
        await configure({merge: 'replace', source: 'gray', placementX: 0.5, placementY: 0.2, zoom: 1,
            nearest: false, invert: false});
        assert((await changedCount()) === 0, mode + ' clipboard: the preview leaves the image unchanged');
        await shot('dialog-' + mode);
        let added = await confirmDialog();
        measured['history after OK, ' + mode + ' clipboard'] = added;
        assert(added === 0, mode + ' clipboard: OK commits no history entry (got ' + added + ')');
        assert((await changedCount()) === 0, mode + ' clipboard: OK leaves the pixels unchanged');
    }
    assert((await historyLength()) === baseline, 'history is back to its starting length');

    let directory = path.resolve(__dirname, '../../build/bb-paste-alpha-001');
    fs.mkdirSync(directory, {recursive: true});
    fs.writeFileSync(path.join(directory, 'measurements.json'), JSON.stringify(measured, null, 2));
    log('done, history length ' + (await historyLength()));
};
