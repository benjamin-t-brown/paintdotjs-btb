// bb-flames-001: Effects > Render > Flames (after BoltBait's Flames / Burninate plugin).
// Level: real mouse clicks on Effects, the Render submenu, the entry, the Randomize button, the Black and White
// checkbox and OK / Cancel; number inputs are filled with page.fill (fires input events). Pixels, history and
// selections go through the app API (page.evaluate). Math.random is replaced in the page only while the Randomize
// button is clicked, so the "randomized" seed is a fixed fixture.
//
// Expected pixels are derived here from the plugin's render path, independent of the production code:
//   1. Clouds fill the destination. They cannot be derived here, so the cloud map for each parameter set is
//      MEASURED: the plugin shows the clouds unchanged where the source is fully transparent (the clouds are
//      opaque and the source alpha weights the blend), so a run on an all-transparent layer in Black and White
//      mode reads the cloud gray c of every pixel.
//   2. i = (7471 B + 38470 G + 19595 R) >> 16 (desaturate);
//      F = i < 128 ? floor(2 i c / 255) : 255 - floor(2 (255 - i)(255 - c) / 255)   (Overlay, source below clouds);
//      v = floor((c (255 - a) + F a) / 255); alpha 255.
//   3. Colored (Black and White off): R = v, B = clamp((v - 204) * 5), G = clamp(trunc((v - 140) * 2.2173));
//      B&W: R = G = B = v.
// Opaque and fully transparent pixels must match exactly; the partly transparent band within 1.
module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    log('document ' + size.width + 'x' + size.height);
    assert(size.width === 800 && size.height === 600, 'the probe assumes an 800x600 document');

    // Test image: x < 400 opaque textured colors; x >= 400, y < 300 fully transparent;
    // x >= 400, y >= 300 gray at alpha 128.
    let fillTestImage = () => app(() => {
        let workspace = window.app.getActiveDocumentWorkspace();
        let layer = workspace.getActiveLayer();
        let surface = layer.getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let image = new ImageData(width, height);
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let offset = (y * width + x) * 4;
                if (x < 400) {
                    image.data[offset] = (x * 31 + y * 17) % 256;
                    image.data[offset + 1] = ((x * 7) ^ (y * 5)) % 256;
                    image.data[offset + 2] = (x * 3 + y * 29) % 256;
                    image.data[offset + 3] = 255;
                } else if (y >= 300) {
                    image.data[offset] = image.data[offset + 1] = image.data[offset + 2] = 100 + (x + y) % 100;
                    image.data[offset + 3] = 128;
                }
            }
        }
        surface.context.putImageData(image, 0, 0);
        layer.invalidate();
        window.__orig = new Uint8ClampedArray(surface.context.getImageData(0, 0, width, height).data);
    });
    let fillTransparent = () => app(() => {
        let layer = window.app.getActiveDocumentWorkspace().getActiveLayer();
        let surface = layer.getSurface();
        surface.context.putImageData(new ImageData(surface.getWidth(), surface.getHeight()), 0, 0);
        layer.invalidate();
    });
    let restoreTestImage = () => app(() => {
        let layer = window.app.getActiveDocumentWorkspace().getActiveLayer();
        let surface = layer.getSurface();
        surface.context.putImageData(
            new ImageData(new Uint8ClampedArray(window.__orig), surface.getWidth(), surface.getHeight()), 0, 0);
        layer.invalidate();
    });
    await fillTestImage();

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
    let original = (x, y) => app(({x, y}) => Array.from(window.__orig.slice((y * 800 + x) * 4, (y * 800 + x) * 4 + 4)), {x, y});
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
        let data = surface.context.getImageData(0, 0, surface.getWidth(), surface.getHeight()).data;
        let count = 0;
        for (let y = 0; y < surface.getHeight(); ++y) {
            for (let x = 0; x < surface.getWidth(); ++x) {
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
    // Saves the current layer pixels under a name for later comparison.
    let snapshot = name => app(name => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        window['__snap_' + name] = new Uint8ClampedArray(
            surface.context.getImageData(0, 0, surface.getWidth(), surface.getHeight()).data);
    }, name);
    let sameSnapshots = (a, b) => app(({a, b}) => {
        let left = window['__snap_' + a];
        let right = window['__snap_' + b];
        for (let index = 0; index < left.length; ++index) {
            if (left[index] !== right[index]) {
                return false;
            }
        }
        return true;
    }, {a, b});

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
        await page.waitForFunction(() => document.getElementById('menu.effects.flamesEffect') !== null,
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
            numbers: Array.from(content.querySelectorAll('input[type=number]')).map(input => {
                let label = input.closest('.effect-config-row').querySelector('label');
                return {
                    value: input.value, min: input.min, max: input.max, step: input.step,
                    label: label === null ? '' : label.textContent.trim()
                };
            }),
            buttons: Array.from(content.querySelectorAll('button.effect-row-reset')).length,
            randomize: Array.from(content.querySelectorAll('.effect-config-randomize-row button'))
                .map(button => button.textContent.trim()),
            checkboxes: Array.from(content.querySelectorAll('input[type=checkbox]')).map(input => ({
                checked: input.checked, label: input.parentElement.textContent.trim()
            })),
            rowOrder: Array.from(content.children).map(row => row.className.includes('randomize') ? 'randomize'
                : row.querySelector('input[type=range]') !== null ? 'range'
                    : row.querySelector('input[type=checkbox]') !== null ? 'checkbox' : 'other')
        };
    });
    let openDialog = async () => {
        await openRenderMenu();
        await click('[id="menu.effects.flamesEffect"]');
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
    let setBlackAndWhite = async wanted => {
        let checked = await page.evaluate(() => document.querySelector('.effect-config-content input[type=checkbox]').checked);
        if (checked !== wanted) {
            await click('.effect-config-content input[type=checkbox]');
        }
        assert(await page.evaluate(() => document.querySelector('.effect-config-content input[type=checkbox]').checked)
            === wanted, 'Black and White is ' + wanted);
    };
    // Presses Randomize with Math.random fixed so that the seed becomes `seed`. The seed the dialog starts with is
    // the remembered one (0 on first use); the button never keeps the current seed, so a request for the current
    // seed is not possible and is avoided by the caller.
    let randomizeTo = async seed => {
        let current = await app(() => {
            let remembered = BitmapEffectAction.getRememberedValues(BitmapEffectEngine.EFFECTS.flamesEffect);
            return remembered === null ? 0 : remembered.seed;
        });
        assert(current !== seed, 'the requested seed ' + seed + ' differs from the dialog seed ' + current);
        await app(seed => {
            window.__realRandom = Math.random;
            Math.random = () => (seed + 0.5) / 256;
        }, seed);
        await click('.effect-config-randomize-row button');
        await app(() => { Math.random = window.__realRandom; });
        await page.waitForTimeout(60);
    };

    // Runs the effect through the dialog. cfg.seed (optional) is reached with the Randomize button.
    let runEffect = async (cfg, name) => {
        await openDialog();
        await setNumber(0, cfg.scale);
        await setNumber(1, cfg.roughness);
        await setBlackAndWhite(cfg.blackAndWhite);
        // The dialog starts with the remembered seed, so the button is only needed when the seed must change.
        let startSeed = await app(() => {
            let rememberedValues = BitmapEffectAction.getRememberedValues(BitmapEffectEngine.EFFECTS.flamesEffect);
            return rememberedValues === null ? 0 : rememberedValues.seed;
        });
        if (cfg.seed !== undefined && cfg.seed !== startSeed) {
            await randomizeTo(cfg.seed);
        }
        await page.waitForTimeout(250);
        let state = await readDialog();
        assert(state.numbers.map(number => number.value).join('|') === cfg.scale + '|' + cfg.roughness,
            'dialog shows scale ' + cfg.scale + ' and roughness ' + cfg.roughness);
        await shot('dialog-' + name);
        let added = await confirmDialog();
        assert(added === 1, name + ' adds exactly one history entry (got ' + added + ')');
        await shot(name);
    };
    // Measures the cloud map of a parameter set: Black and White run on an all-transparent layer.
    let measureClouds = async cfg => {
        await fillTransparent();
        await runEffect({...cfg, blackAndWhite: true}, 'clouds-' + cfg.tag);
        let stats = await app(() => {
            let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
            let data = surface.context.getImageData(0, 0, surface.getWidth(), surface.getHeight()).data;
            window.__clouds = new Uint8Array(data.length / 4);
            let min = 255, max = 0, notGray = 0, notOpaque = 0;
            for (let pixel = 0; pixel < window.__clouds.length; ++pixel) {
                let value = data[pixel * 4];
                window.__clouds[pixel] = value;
                min = Math.min(min, value);
                max = Math.max(max, value);
                if (data[pixel * 4 + 1] !== value || data[pixel * 4 + 2] !== value) {
                    notGray += 1;
                }
                if (data[pixel * 4 + 3] !== 255) {
                    notOpaque += 1;
                }
            }
            return {min, max, notGray, notOpaque};
        });
        await undo();
        await restoreTestImage();
        return stats;
    };
    // Compares the layer with the plugin's rules, using the measured cloud map. Returns mismatch counts.
    let verifyAgainstRules = blackAndWhite => app(blackAndWhite => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(0, 0, surface.getWidth(), surface.getHeight()).data;
        let clamp = value => value < 0 ? 0 : value > 255 ? 255 : value;
        let exactBad = 0, partialBad = 0, partialMax = 0, checked = {opaque: 0, transparent: 0, partial: 0};
        let first = null;
        for (let pixel = 0; pixel < window.__clouds.length; ++pixel) {
            let o = pixel * 4;
            let r = window.__orig[o], g = window.__orig[o + 1], b = window.__orig[o + 2], a = window.__orig[o + 3];
            let c = window.__clouds[pixel];
            let i = (7471 * b + 38470 * g + 19595 * r) >> 16;
            let f = i < 128 ? Math.floor(2 * i * c / 255) : 255 - Math.floor(2 * (255 - i) * (255 - c) / 255);
            let v = Math.floor((c * (255 - a) + f * a) / 255);
            let want = blackAndWhite ? [v, v, v, 255] : [v, clamp(Math.trunc((v - 140) * 2.2173)), clamp((v - 204) * 5), 255];
            let worst = 0;
            for (let channel = 0; channel < 4; ++channel) {
                worst = Math.max(worst, Math.abs(data[o + channel] - want[channel]));
            }
            if (a === 0) {
                checked.transparent += 1;
            } else if (a === 255) {
                checked.opaque += 1;
            } else {
                checked.partial += 1;
            }
            if (a === 0 || a === 255) {
                if (worst !== 0) {
                    exactBad += 1;
                    if (first === null) {
                        first = {x: pixel % 800, y: Math.floor(pixel / 800), got: Array.from(data.slice(o, o + 4)), want, a};
                    }
                }
            } else {
                partialMax = Math.max(partialMax, worst);
                // The colored mapping multiplies by 5 / 2.2173, so a 1 step difference in v can show as more.
                if (worst > (blackAndWhite ? 1 : 6)) {
                    partialBad += 1;
                }
            }
        }
        return {exactBad, partialBad, partialMax, checked, first};
    }, blackAndWhite);

    // 1. Menu: Flames sits in Effects > Render with the prepared icon.
    await openRenderMenu();
    let entries = await app(() => {
        let entry = document.getElementById('menu.effects.flamesEffect');
        return Array.from(entry.parentElement.children).map(child => (child.querySelector('.text') || child).textContent.trim());
    });
    log('Render submenu: ' + entries.join(' | '));
    assert(entries.includes('Flames'), 'Effects > Render lists Flames');
    for (let name of ['Clouds', 'Grid / Checkerboard', 'Polygon / Stars', 'Dimensions']) {
        assert(entries.includes(name), 'the other Render entry ' + name + ' is still listed');
    }
    let icon = await app(() => {
        let image = document.getElementById('menu.effects.flamesEffect').querySelector('img.icon');
        return {src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0};
    });
    assert(icon.src.endsWith('bb_flames_effect.png') && icon.loaded, 'the menu icon loads (' + icon.src + ')');
    await shot('render-submenu');
    await closeMenus();

    // 2. Dialog layout and defaults from the real dialog, then Cancel.
    let dialog = await openDialog();
    log('dialog: ' + JSON.stringify(dialog));
    assert(dialog.title === 'Flames', 'the dialog title is the effect name');
    assert(dialog.numbers.length === 2, 'two number inputs (Scale and Roughness)');
    let [scale, roughness] = dialog.numbers;
    assert(scale.label === 'Scale / Roughness' && scale.value === '100' && scale.min === '2' && scale.max === '1000',
        'Scale is 2..1000, default 100, labelled "Scale / Roughness" (got ' + JSON.stringify(scale) + ')');
    assert(roughness.label === '' && roughness.value === '0.5' && roughness.min === '0' && roughness.max === '1',
        'Roughness is 0..1, default 0.5, with no label like the plugin (got ' + JSON.stringify(roughness) + ')');
    assert(dialog.randomize.join() === 'Randomize', 'there is one Randomize button');
    assert(dialog.checkboxes.map(box => box.label + ':' + box.checked).join('|') === 'Black and White:false',
        'Black and White is present and unchecked by default');
    assert(dialog.rowOrder.join() === 'range,range,randomize,checkbox',
        'control order is Scale, Roughness, Randomize, Black and White (got ' + dialog.rowOrder.join() + ')');
    await shot('dialog-defaults');
    // Randomize really randomizes: with the real Math.random the preview changes; then Cancel restores.
    await setNumber(0, 50);
    await click('.effect-config-randomize-row button');
    await page.waitForTimeout(300);
    assert((await changedCount()) > 1000, 'the live preview shows the effect while the dialog is open');
    let before = await historyLength();
    await click('.effect-config-footer button[type=button]');
    await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    assert((await changedCount()) === 0, 'Cancel restores the original pixels');
    let remembered = await app(() => BitmapEffectAction.getRememberedValues(BitmapEffectEngine.EFFECTS.flamesEffect));
    assert(remembered === null, 'Cancel does not remember the values');

    // 3. Fixed parameter set A, seed 77 via the Randomize button with Math.random fixed (the fixture).
    let setA = {tag: 'a', scale: 120, roughness: 0.6, seed: 77};
    let cloudsA = await measureClouds(setA);
    log('clouds A: ' + JSON.stringify(cloudsA));
    assert(cloudsA.notGray === 0 && cloudsA.notOpaque === 0, 'the transparent-source output is opaque gray (the clouds)');
    assert(cloudsA.max - cloudsA.min > 60, 'the clouds are not flat (range ' + cloudsA.min + '..' + cloudsA.max + ')');
    await app(() => { window.__cloudsA = window.__clouds; });
    // The same seed through the engine directly gives the same clouds (direct call, not UI).
    let direct = await app(() => {
        let width = 800, height = 600;
        let blank = new ImageData(width, height);
        let result = BitmapEffectEngine.apply(blank, width, height, BitmapEffectEngine.EFFECTS.flamesEffect,
            {scale: 120, roughness: 0.6, seed: 77, blackAndWhite: true}, null);
        let different = 0;
        for (let pixel = 0; pixel < width * height; ++pixel) {
            if (result.data[pixel * 4] !== window.__cloudsA[pixel]) {
                different += 1;
            }
        }
        return different;
    });
    assert(direct === 0, 'seed 77 from the Randomize button equals the engine with seed 77 (direct call, ' + direct + ' differ)');

    await runEffect({...setA, blackAndWhite: false}, 'flames-a');
    let verdictA = await verifyAgainstRules(false);
    log('A colored vs rules: ' + JSON.stringify(verdictA));
    assert(verdictA.exactBad === 0, 'opaque and transparent pixels match the plugin rules exactly (' + verdictA.exactBad
        + ' bad, first ' + JSON.stringify(verdictA.first) + ')');
    assert(verdictA.partialBad === 0, 'half-transparent pixels are within tolerance (max ' + verdictA.partialMax + ')');
    assert(verdictA.checked.opaque > 100000 && verdictA.checked.transparent > 50000 && verdictA.checked.partial > 50000,
        'all three alpha regions were compared ' + JSON.stringify(verdictA.checked));
    // Hand samples of the compositing stages.
    let sampleC = await app(() => ({
        opaque: window.__clouds[10 * 800 + 10], transparent: window.__clouds[10 * 800 + 700]
    }));
    let outOpaque = await pixel(10, 10);
    let outTransparent = await pixel(700, 10);
    let srcOpaque = await original(10, 10);
    log('sample opaque (10,10): source ' + srcOpaque + ' cloud ' + sampleC.opaque + ' out ' + outOpaque);
    log('sample transparent (700,10): cloud ' + sampleC.transparent + ' out ' + outTransparent);
    assert(outTransparent[0] === sampleC.transparent && outTransparent[3] === 255,
        'over transparent pixels the red channel is the cloud value and the pixel becomes opaque');
    assert(outTransparent[2] === Math.max(0, Math.min(255, (sampleC.transparent - 204) * 5)),
        'over transparent pixels blue is clamp((cloud - 204) * 5)');
    await snapshot('a1');
    await shot('flames-a-result');
    await undo();
    assert((await changedCount()) === 0, 'undo restores the original pixels');
    await snapshot('orig');

    // Repeatability: the same parameters give identical output.
    await runEffect({...setA, blackAndWhite: false}, 'flames-a-again');
    await snapshot('a2');
    assert(await sameSnapshots('a1', 'a2'), 'the same input and seed give identical output twice');
    await undo();

    // 4. Parameter set B: other scale, roughness, seed and Black and White; differs from A.
    let setB = {tag: 'b', scale: 40, roughness: 0.8, seed: 200};
    let cloudsB = await measureClouds(setB);
    log('clouds B: ' + JSON.stringify(cloudsB));
    await runEffect({...setB, blackAndWhite: true}, 'flames-b');
    let verdictB = await verifyAgainstRules(true);
    log('B black and white vs rules: ' + JSON.stringify(verdictB));
    assert(verdictB.exactBad === 0 && verdictB.partialBad === 0,
        'Black and White output matches the plugin rules (' + verdictB.exactBad + ' bad, first ' + JSON.stringify(verdictB.first) + ')');
    await snapshot('b');
    let grayOnly = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(0, 0, 800, 600).data;
        let colored = 0;
        for (let offset = 0; offset < data.length; offset += 4) {
            if (data[offset] !== data[offset + 1] || data[offset] !== data[offset + 2]) {
                colored += 1;
            }
        }
        return colored;
    });
    assert(grayOnly === 0, 'Black and White output has R = G = B');
    assert(!(await sameSnapshots('a1', 'b')), 'parameter set B differs visibly from set A');
    let diff = await app(() => {
        let left = window.__snap_a1;
        let right = window.__snap_b;
        let count = 0;
        for (let index = 0; index < left.length; index += 4) {
            if (left[index] !== right[index]) {
                count += 1;
            }
        }
        return count;
    });
    log('A and B differ in ' + diff + ' red values');
    assert(diff > 100000, 'A and B differ in many pixels (' + diff + ')');
    await shot('flames-b-result');
    await undo();
    assert((await changedCount()) === 0, 'undo restores the original pixels after B');

    // 5. Selection boundary: only pixels inside the rectangle change; the cloud map is that of the whole image.
    let rect = {x: 53, y: 41, width: 202, height: 117};
    await setSelection(rect);
    await runEffect({...setA, blackAndWhite: false}, 'selection');
    await app(() => { window.__clouds = window.__cloudsA; });
    let outside = await changedOutside(rect);
    log('selection: changed outside ' + outside);
    assert(outside === 0, 'nothing outside the selection changed (' + outside + ')');
    let c = await app(() => ({
        topLeft: window.__clouds[41 * 800 + 53], bottomRight: window.__clouds[157 * 800 + 254]
    }));
    let expectOpaque = (r, g, b, cloud) => {
        let i = (7471 * b + 38470 * g + 19595 * r) >> 16;
        let f = i < 128 ? Math.floor(2 * i * cloud / 255) : 255 - Math.floor(2 * (255 - i) * (255 - cloud) / 255);
        let clamp = value => Math.max(0, Math.min(255, value));
        return [f, clamp(Math.trunc((f - 140) * 2.2173)), clamp((f - 204) * 5), 255];
    };
    for (let [x, y, cloud, label] of [[53, 41, c.topLeft, 'top-left corner'], [254, 157, c.bottomRight, 'bottom-right corner']]) {
        let source = await original(x, y);
        let want = expectOpaque(source[0], source[1], source[2], cloud);
        let got = await pixel(x, y);
        assert(got.join() === want.join(), label + ' (' + x + ',' + y + ') inside the selection is flames: got ' + got + ' want ' + want);
    }
    for (let [x, y, label] of [[52, 41, 'left of the selection'], [53, 40, 'above the selection'],
        [255, 157, 'right of the selection'], [254, 158, 'below the selection']]) {
        assert((await pixel(x, y)).join() === (await original(x, y)).join(), label + ' is unchanged at (' + x + ',' + y + ')');
    }
    let changed = await changedCount();
    assert(changed > 202 * 117 * 0.9, 'most pixels inside the selection changed (' + changed + ')');
    await shot('selection-result');
    assert((await historyLength()) >= 1, 'the selection run was one history entry');
    await undo();
    assert((await changedCount()) === 0, 'undo restores the original pixels after the selection run');
    await setSelection(null);

    log('history length ' + (await historyLength()));
};
