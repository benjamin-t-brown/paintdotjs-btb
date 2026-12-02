// bb-gaussian-blur-plus-001: Effects > Blurs > Gaussian Blur+ (after BoltBait's Gaussian Blur+ plugin).
// Level: real mouse clicks on Effects, the Blurs submenu, the entry, the dialog checkboxes and OK / Cancel;
// the Radius is typed into the number field (page.fill) and the blending mode is chosen with
// page.selectOption (DOM select, fires change). Pixels, history and selections go through the app API
// (page.evaluate).
// The plugin's rule (decompiled GaussianBlurPlusEffectPlugin.Render): Paint.NET's Gaussian Blur with the
// Radius is rendered from the source, then per pixel of the render rectangle: every unchecked channel is
// copied back from the source, "Use most opaque alpha" takes max(blurred A, source A), and the pixel is
// blended with the chosen layer blend mode, source = lower layer, processed pixel = upper layer.
// The expected values are derived in this file from the fixture, not read back from the production code:
//  - the blur is modeled as a separable Gaussian (sigma = Radius / 3, the app's Gaussian Blur mapping) with
//    pixel-integrated weights and replicated border pixels;
//  - the blend result of two alphas follows the integer layer blend alpha math (lower-only + upper).
module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    log('document ' + size.width + 'x' + size.height);
    assert(size.width >= 400 && size.height >= 400, 'blank document is large enough for the probe');
    let width = size.width;
    let height = size.height;

    // Fixture (pure function of x, y; shared with the page by source text):
    //  rows y < 230   opaque background BG = (20,40,60,255)
    //   I1 impulse (200,100), I2 corner impulse (0,0), I3 right edge impulse (width-1,150): (220,200,180,255)
    //  rows y >= 230  fully transparent (0,0,0,0), except
    //   ramp    y 250..259, x 100..355: color (200,60,20), alpha = x - 100 (0..255)
    //   S       (300,300): (120,200,40,128), an isolated half transparent pixel
    let fixture = (x, y, w) => {
        let impulse = [220, 200, 180, 255];
        if (y < 230) {
            if ((x === 200 && y === 100) || (x === 0 && y === 0) || (x === w - 1 && y === 150)) {
                return impulse;
            }
            return [20, 40, 60, 255];
        }
        if (y >= 250 && y <= 259 && x >= 100 && x <= 355) {
            return [200, 60, 20, x - 100];
        }
        if (x === 300 && y === 300) {
            return [120, 200, 40, 128];
        }
        return [0, 0, 0, 0];
    };
    await app(({source, width, height}) => {
        let fixture = new Function('return ' + source)();
        let workspace = window.app.getActiveDocumentWorkspace();
        let layer = workspace.getActiveLayer();
        let surface = layer.getSurface();
        let image = new ImageData(width, height);
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                image.data.set(fixture(x, y, width), (y * width + x) * 4);
            }
        }
        surface.context.putImageData(image, 0, 0);
        layer.invalidate();
        window.__orig = new Uint8ClampedArray(surface.context.getImageData(0, 0, width, height).data);
        BitmapEffectAction.forgetDefinition(BitmapEffectEngine.EFFECTS.gaussianBlurPlusEffect);
    }, {source: fixture.toString(), width, height});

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
    let snapshot = name => app(name => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        window[name] = new Uint8ClampedArray(surface.context.getImageData(0, 0, surface.getWidth(), surface.getHeight()).data);
    }, name);
    let snapshotPixel = (name, x, y) => app(({name, x, y}) => {
        let w = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface().getWidth();
        return Array.from(window[name].slice((y * w + x) * 4, (y * w + x) * 4 + 4));
    }, {name, x, y});
    // Compares the current layer with a snapshot over rect for the listed channels.
    let compareWith = (name, rect, channels) => app(({name, rect, channels}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let w = surface.getWidth();
        let data = surface.context.getImageData(0, 0, w, surface.getHeight()).data;
        let differing = 0;
        let largest = 0;
        for (let y = rect.y; y < rect.y + rect.height; ++y) {
            for (let x = rect.x; x < rect.x + rect.width; ++x) {
                for (let channel of channels) {
                    let offset = (y * w + x) * 4 + channel;
                    let delta = Math.abs(data[offset] - window[name][offset]);
                    largest = Math.max(largest, delta);
                    if (delta !== 0) {
                        differing += 1;
                    }
                }
            }
        }
        return {differing, largest};
    }, {name, rect, channels});
    // Counts pixels differing from the original (whole image) and how many of them lie outside rect.
    let changedCount = rect => app(rect => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let w = surface.getWidth();
        let h = surface.getHeight();
        let data = surface.context.getImageData(0, 0, w, h).data;
        let changed = 0;
        let outside = 0;
        for (let y = 0; y < h; ++y) {
            for (let x = 0; x < w; ++x) {
                let offset = (y * w + x) * 4;
                if (data[offset] !== window.__orig[offset] || data[offset + 1] !== window.__orig[offset + 1]
                    || data[offset + 2] !== window.__orig[offset + 2] || data[offset + 3] !== window.__orig[offset + 3]) {
                    changed += 1;
                    if (rect !== null && !(x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height)) {
                        outside += 1;
                    }
                }
            }
        }
        return {changed, outside};
    }, rect);

    let center = selector => page.evaluate(selector => {
        let rect = document.querySelector(selector).getBoundingClientRect();
        return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
    }, selector);
    let click = async selector => {
        let box = await center(selector);
        await page.mouse.click(box.x, box.y);
    };
    let openBlursMenu = async () => {
        await click('[id="menu.effects"]');
        await page.waitForFunction(() => document.getElementById('menu.effects.flipHorizontalEffect') !== null,
            null, {timeout: 5000});
        let submenuId = await app(() => {
            let entry = Array.from(document.querySelectorAll('.drop-entry.submenu-entry')).find(element =>
                (element.querySelector('.text') || element).textContent.trim() === 'Blurs');
            return entry === undefined ? null : entry.id;
        });
        assert(submenuId !== null, 'the Effects menu has a Blurs submenu');
        await click('[id="' + submenuId + '"]');
        await page.waitForFunction(() => document.getElementById('menu.effects.gaussianBlurPlusEffect') !== null,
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
        let select = content.querySelector('select');
        return {
            title: dialog.querySelector('.app-dialog-title strong').textContent,
            controlCount: content.children.length,
            numbers: Array.from(content.querySelectorAll('input[type=number]')).map(input => ({
                value: input.value, min: input.min, max: input.max, step: input.step,
                label: input.closest('.effect-config-row').querySelector('label').textContent.trim()
            })),
            ranges: content.querySelectorAll('input[type=range]').length,
            checkboxes: Array.from(content.querySelectorAll('input[type=checkbox]')).map(input => ({
                checked: input.checked, label: input.parentElement.textContent.trim()
            })),
            selectLabel: select === null ? null : select.closest('.effect-config-row').querySelector('label').textContent.trim(),
            selectValue: select === null ? null : select.value,
            choices: select === null ? [] : Array.from(select.options).map(option => option.textContent.trim()),
            others: content.querySelectorAll('input[type=color], input[type=text]').length
        };
    });
    let openDialog = async () => {
        await openBlursMenu();
        await click('[id="menu.effects.gaussianBlurPlusEffect"]');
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
    // Sets every control of the open dialog: radius typed, checkboxes clicked when they differ, select chosen.
    let configure = async options => {
        await page.fill('.effect-config-content input[type=number] >> nth=0', String(options.radius));
        let labels = ['Red', 'Green', 'Blue', 'Alpha', 'Use most opaque alpha'];
        let wanted = [options.red, options.green, options.blue, options.alpha, options.mostOpaque];
        for (let index = 0; index < labels.length; ++index) {
            let checked = await app(index => document.querySelectorAll('.effect-config-content input[type=checkbox]')[index].checked, index);
            if (checked !== wanted[index]) {
                let box = await page.evaluate(index => {
                    let rect = document.querySelectorAll('.effect-config-content input[type=checkbox]')[index].getBoundingClientRect();
                    return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
                }, index);
                await page.mouse.click(box.x, box.y);
            }
        }
        await page.selectOption('.effect-config-content select', options.blend);
        await page.waitForTimeout(250);
    };
    let ALL = {radius: 3, red: true, green: true, blue: true, alpha: true, mostOpaque: false, blend: 'normal'};
    let runEffect = async (options, name) => {
        let opened = await openDialog();
        assert(opened.title === 'Gaussian Blur+', name + ': dialog title (' + opened.title + ')');
        await configure(options);
        let state = await readDialog();
        assert(state.numbers[0].value === String(options.radius) && state.selectValue === options.blend
            && state.checkboxes.map(box => box.checked).join() === [options.red, options.green, options.blue,
                options.alpha, options.mostOpaque].join(), name + ': the dialog holds the requested values');
        await shot('dialog-' + name);
        let added = await confirmDialog();
        assert(added === 1, name + ' adds exactly one history entry (got ' + added + ')');
        await shot(name);
    };
    let restore = async name => {
        await undo();
        assert((await changedCount(null)).changed === 0, 'undo after ' + name + ' restores the original pixels');
    };

    // Independent blur model: separable Gaussian with sigma, pixel integrated weights, clamped (replicated) border.
    let erf = x => {
        let t = 1 / (1 + 0.3275911 * Math.abs(x));
        let y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592)
            * t * Math.exp(-x * x);
        return x >= 0 ? y : -y;
    };
    let cdf = (x, sigma) => 0.5 * (1 + erf(x / sigma / Math.SQRT2));
    let weights = sigma => {
        let reach = Math.ceil(sigma * 5);
        let list = [];
        for (let j = -reach; j <= reach; ++j) {
            list.push([j, cdf(j + .5, sigma) - cdf(j - .5, sigma)]);
        }
        let total = list.reduce((sum, item) => sum + item[1], 0);
        return list.map(([j, w]) => [j, w / total]);
    };
    // Modeled blurred value of a channel (0..3, straight values; use only on opaque areas for colors).
    let modelBlur = (x, y, channel, radius) => {
        let sigma = radius / 3;
        let kernel = weights(sigma);
        let sum = 0;
        for (let [dy, wy] of kernel) {
            for (let [dx, wx] of kernel) {
                let sx = Math.max(0, Math.min(width - 1, x + dx));
                let sy = Math.max(0, Math.min(height - 1, y + dy));
                sum += wx * wy * fixture(sx, sy, width)[channel];
            }
        }
        return sum;
    };
    // Blur of the corner impulse if the outside pixels were ignored and the weights renormalized instead.
    let modelIgnoringOutside = (x, y, channel, radius) => {
        let kernel = weights(radius / 3);
        let sum = 0;
        let norm = 0;
        for (let [dy, wy] of kernel) {
            for (let [dx, wx] of kernel) {
                if (x + dx >= 0 && x + dx < width && y + dy >= 0 && y + dy < height) {
                    sum += wx * wy * fixture(x + dx, y + dy, width)[channel];
                    norm += wx * wy;
                }
            }
        }
        return sum / norm;
    };
    // Integer alpha of a blended pixel: lower-only + upper.
    let blendAlpha = (lower, upper) => {
        let p = lower * (255 - upper) + 128;
        return (((p >> 8) + p) >> 8) + upper;
    };

    // Sanity: the fixture is what the derivations assume.
    assert((await pixel(200, 100)).join() === '220,200,180,255' && (await pixel(10, 10)).join() === '20,40,60,255',
        'fixture: impulse and background');
    // (Colors of partly transparent pixels may be off by a few levels after the canvas round trip.)
    let rampFixture = await pixel(150, 254);
    let isolatedFixture = await pixel(300, 300);
    assert(rampFixture[3] === 50 && Math.abs(rampFixture[0] - 200) <= 6 && isolatedFixture[3] === 128
        && Math.abs(isolatedFixture[1] - 200) <= 3 && (await pixel(356, 254)).join() === '0,0,0,0',
        'fixture: alpha ramp (' + rampFixture.join() + '), isolated half transparent pixel (' + isolatedFixture.join() + ')');

    // 1. Menu: Gaussian Blur+ sits in Effects > Blurs with the prepared icon; the other entries remain.
    await openBlursMenu();
    let texts = await app(() => {
        let entry = document.getElementById('menu.effects.gaussianBlurPlusEffect');
        return Array.from(entry.parentElement.children).map(child => (child.querySelector('.text') || child).textContent.trim());
    });
    log('Blurs submenu: ' + texts.join(' | '));
    assert(texts.includes('Gaussian Blur+'), 'Effects > Blurs lists Gaussian Blur+');
    assert(texts.includes('Gaussian Blur') && texts.includes('Bokeh Blur') && texts.includes('Motion Blur')
        && texts.includes('Zoom Blur'), 'the other Blurs entries are still listed');
    let icon = await app(() => {
        let image = document.getElementById('menu.effects.gaussianBlurPlusEffect').querySelector('img.icon');
        return {src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0};
    });
    assert(icon.src.endsWith('bb_gaussian_blur_plus_effect.png') && icon.loaded, 'the menu icon loads (' + icon.src + ')');
    await shot('blurs-submenu');
    await closeMenus();

    // 2. Dialog: Radius 0..100 = 2; Red, Green, Blue, Alpha on; Use most opaque alpha off; Blending Mode Normal.
    let dialog = await openDialog();
    log('dialog: ' + JSON.stringify(dialog));
    assert(dialog.title === 'Gaussian Blur+', 'the dialog title is the effect name (' + dialog.title + ')');
    assert(dialog.controlCount === 7 && dialog.numbers.length === 1 && dialog.ranges === 1 && dialog.others === 0,
        'the dialog has seven controls: a radius slider with number field, five checkboxes, one list (' + dialog.controlCount + ')');
    let radiusControl = dialog.numbers[0];
    assert(radiusControl.label === 'Radius' && radiusControl.min === '0' && radiusControl.max === '100'
        && radiusControl.step === '1' && radiusControl.value === '2',
        'Radius ranges 0..100 in steps of 1 and defaults to 2 (' + JSON.stringify(radiusControl) + ')');
    assert(dialog.checkboxes.map(box => box.label).join() === 'Red,Green,Blue,Alpha,Use most opaque alpha',
        'the checkboxes are Red, Green, Blue, Alpha, Use most opaque alpha (' + dialog.checkboxes.map(box => box.label).join() + ')');
    assert(dialog.checkboxes.map(box => box.checked).join() === 'true,true,true,true,false',
        'defaults: the four channels on, Use most opaque alpha off (' + dialog.checkboxes.map(box => box.checked).join() + ')');
    assert(dialog.selectLabel === 'Blending Mode' && dialog.selectValue === 'normal' && dialog.choices[0] === 'Normal',
        'the list is Blending Mode with Normal selected (' + dialog.selectLabel + ' / ' + dialog.selectValue + ')');
    assert(dialog.choices.join() === 'Normal,Multiply,Additive,Color Burn,Color Dodge,Reflect,Glow,Overlay,Difference,'
        + 'Negation,Lighten,Darken,Screen,Xor', 'the blending modes are the layer blend modes (' + dialog.choices.join() + ')');
    await shot('dialog-defaults');

    // Cancel after changing the settings: pixels and history unchanged.
    await configure({radius: 20, red: true, green: false, blue: true, alpha: true, mostOpaque: false, blend: 'multiply'});
    let previewing = await changedCount(null);
    assert(previewing.changed > 0, 'the preview changes pixels while the dialog is open (' + previewing.changed + ')');
    let before = await historyLength();
    await click('.effect-config-footer button[type=button]');
    await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    let restored = await changedCount(null);
    assert(restored.changed === 0, 'Cancel restores the original pixels (changed: ' + restored.changed + ')');

    // 3. All channels, Normal, Radius 3 (sigma 1): the reference result.
    await runEffect(ALL, 'all-channels');
    await snapshot('__normal');
    // Color impulse I1: neighbourhood against the model, all three colors.
    let worst = 0;
    for (let dy = -2; dy <= 2; ++dy) {
        for (let dx = -2; dx <= 2; ++dx) {
            let got = await pixel(200 + dx, 100 + dy);
            for (let channel = 0; channel < 3; ++channel) {
                worst = Math.max(worst, Math.abs(got[channel] - modelBlur(200 + dx, 100 + dy, channel, 3)));
            }
            assert(got[3] === 255, 'opaque pixels stay opaque (' + (200 + dx) + ',' + (100 + dy) + ' alpha ' + got[3] + ')');
        }
    }
    let peak = await pixel(200, 100);
    log('impulse peak ' + peak.join() + ', model ' + [0, 1, 2].map(c => modelBlur(200, 100, c, 3).toFixed(1)).join()
        + ', worst deviation over 5x5: ' + worst.toFixed(2));
    assert(worst <= 6, 'the impulse neighbourhood follows the Gaussian model within 6 levels (worst ' + worst.toFixed(2) + ')');
    assert(peak[0] < 100 && peak[1] < 100 && peak[2] < 100 && peak[0] > 30, 'the impulse is spread out (' + peak.join() + ')');
    // Border: corner impulse and right edge impulse use replicated border pixels.
    let corner = await pixel(0, 0);
    let wantCorner = [0, 1, 2].map(c => modelBlur(0, 0, c, 3));
    let ignoreCorner = [0, 1, 2].map(c => modelIgnoringOutside(0, 0, c, 3));
    log('corner (0,0) ' + corner.join() + ', replicate model ' + wantCorner.map(v => v.toFixed(1)).join()
        + ', ignore-outside model ' + ignoreCorner.map(v => v.toFixed(1)).join());
    for (let channel = 0; channel < 3; ++channel) {
        assert(Math.abs(corner[channel] - wantCorner[channel]) <= 6, 'corner channel ' + channel + ' matches the replicated border model');
        assert(Math.abs(corner[channel] - ignoreCorner[channel]) > 12,
            'corner channel ' + channel + ' is not the ignore-outside result');
    }
    let edge = await pixel(width - 1, 150);
    let wantEdge = [0, 1, 2].map(c => modelBlur(width - 1, 150, c, 3));
    log('right edge ' + edge.join() + ', model ' + wantEdge.map(v => v.toFixed(1)).join());
    assert([0, 1, 2].every(c => Math.abs(edge[c] - wantEdge[c]) <= 6), 'the right edge impulse matches the replicated border model');
    // Alpha ramp at row 254: blurred alpha beyond the end (x = 356 had alpha 0) and inside the ramp.
    let beyond = await pixel(356, 254);
    let wantBeyond = modelBlur(356, 254, 3, 3);
    log('x=356 alpha ' + beyond[3] + ', model ' + wantBeyond.toFixed(1));
    assert(Math.abs(beyond[3] - wantBeyond) <= 4 && beyond[3] > 60, 'Alpha is blurred: the transparent pixel past the ramp end gains alpha');
    let rampWorst = 0;
    for (let x = 110; x <= 345; x += 5) {
        let got = (await pixel(x, 254))[3];
        let upper = modelBlur(x, 254, 3, 3);
        rampWorst = Math.max(rampWorst, Math.abs(got - blendAlpha(x - 100, Math.round(upper))));
    }
    log('ramp alpha worst deviation from the blend model ' + rampWorst);
    assert(rampWorst <= 3, 'ramp alpha follows the blur + blend model (worst ' + rampWorst + ')');
    // Isolated half transparent pixel S.
    let isolated = await pixel(300, 300);
    let wantIsolated = blendAlpha(128, Math.round(modelBlur(300, 300, 3, 3)));
    log('S (300,300) ' + isolated.join() + ', modeled alpha ' + wantIsolated);
    assert(Math.abs(isolated[3] - wantIsolated) <= 3 && isolated[3] < 160, 'S alpha follows the model without most opaque alpha');
    // Opaque rows stay opaque.
    assert((await compareWith('__orig', {x: 0, y: 0, width, height: 230}, [3])).differing === 0, 'the opaque rows keep alpha 255');
    await restore('all channels');

    // 4. Red, Blue and Alpha only: Green keeps the source value everywhere, Red and Blue are blurred as before.
    await runEffect({...ALL, green: false}, 'green-off');
    let greenSame = await compareWith('__orig', {x: 0, y: 0, width, height: 230}, [1]);
    assert(greenSame.differing === 0, 'disabled Green keeps the source value over the whole opaque area (' + greenSame.differing + ' differ)');
    let redBlue = await compareWith('__normal', {x: 0, y: 0, width, height: 230}, [0, 2, 3]);
    assert(redBlue.differing === 0, 'enabled Red, Blue and Alpha equal the all-channel result (' + redBlue.differing + ' differ)');
    let greenNormal = await snapshotPixel('__normal', 200, 100);
    let greenHere = await pixel(200, 100);
    log('impulse G: all channels ' + greenNormal[1] + ', Green off ' + greenHere[1]);
    assert(greenNormal[1] < 100 && greenHere[1] === 200, 'Green is blurred when enabled and stays 200 when disabled');
    let neighbour = await pixel(201, 100);
    assert(neighbour[1] === 40 && neighbour[0] > 20 && neighbour[2] > 60, 'neighbour: G stays 40 while R and B are blurred (' + neighbour.join() + ')');
    await restore('Green off');
    // Red off and Blue off (only Green blurred): R and B retain.
    await runEffect({...ALL, red: false, blue: false}, 'red-blue-off');
    let redBlueSame = await compareWith('__orig', {x: 0, y: 0, width, height: 230}, [0, 2]);
    assert(redBlueSame.differing === 0, 'disabled Red and Blue keep the source values (' + redBlueSame.differing + ' differ)');
    assert((await compareWith('__normal', {x: 0, y: 0, width, height: 230}, [1])).differing === 0, 'enabled Green equals the all-channel result');
    await restore('Red and Blue off');

    // 5. Alpha off: the source alpha is the upper layer's alpha, so each pixel becomes a + a(255-a)/255 exactly
    //    and the blurred alpha beyond the ramp end is not applied.
    await runEffect({...ALL, alpha: false}, 'alpha-off');
    let alphaWrong = [];
    for (let x = 90; x <= 365; ++x) {
        let source = fixture(x, 254, width)[3];
        let got = (await pixel(x, 254))[3];
        if (got !== blendAlpha(source, source)) {
            alphaWrong.push(x + ':' + got + '!=' + blendAlpha(source, source));
        }
    }
    assert(alphaWrong.length === 0, 'Alpha off: every ramp pixel has alpha a + a(255-a)/255 (wrong: ' + alphaWrong.slice(0, 5).join(' ') + ')');
    let beyondOff = await pixel(356, 254);
    log('Alpha off: x=356 -> ' + beyondOff.join() + ' (Alpha on gave alpha ' + beyond[3] + ')');
    assert(beyondOff.join() === '0,0,0,0', 'Alpha off: a transparent pixel stays 0,0,0,0');
    let rampColor = await pixel(200, 254);
    assert(Math.abs(rampColor[0] - 200) <= 8 && Math.abs(rampColor[1] - 60) <= 8 && Math.abs(rampColor[2] - 20) <= 8,
        'Alpha off: the ramp colors are blurred but stay near the ramp color (' + rampColor.join() + ')');
    assert((await compareWith('__orig', {x: 0, y: 0, width, height: 230}, [3])).differing === 0, 'Alpha off: opaque rows keep alpha 255');
    await restore('Alpha off');

    // 6. Use most opaque alpha: S keeps at least its own alpha (128 -> 192 exactly), without it the blurred alpha is used.
    await runEffect({...ALL, mostOpaque: true}, 'most-opaque');
    let isolatedOn = await pixel(300, 300);
    let haloOn = await pixel(301, 300);
    log('most opaque: S ' + isolatedOn.join() + ', halo (301,300) ' + haloOn.join());
    assert(isolatedOn[3] === blendAlpha(128, 128) && blendAlpha(128, 128) === 192,
        'Use most opaque alpha: S alpha = lower-only + upper = 192 (' + isolatedOn[3] + ')');
    assert(isolated[3] < isolatedOn[3] - 25, 'without Use most opaque alpha S alpha was lower (' + isolated[3] + ' vs ' + isolatedOn[3] + ')');
    let wantHalo = Math.round(modelBlur(301, 300, 3, 3));
    assert(Math.abs(haloOn[3] - wantHalo) <= 3, 'a transparent neighbour still gets the blurred alpha (' + haloOn[3] + ' vs model ' + wantHalo + ')');
    let rampOn = await pixel(356, 254);
    assert(Math.abs(rampOn[3] - beyond[3]) <= 1, 'x=356 is the same with the option on (' + rampOn[3] + ' vs ' + beyond[3] + ')');
    await restore('Use most opaque alpha');

    // 7. Blending modes: lower = source, upper = blurred (the all-channel result), opaque pixels.
    let blends = {
        multiply: (lower, upper) => Math.round(lower * upper / 255),
        glow: (lower, upper) => lower === 255 ? 255 : Math.min(255, upper * upper / (255 - lower)),
        difference: (lower, upper) => Math.abs(lower - upper),
        darken: (lower, upper) => Math.min(lower, upper)
    };
    for (let mode of Object.keys(blends)) {
        await runEffect({...ALL, blend: mode}, 'blend-' + mode);
        let report = await app(({mode, source, rows}) => {
            let formula = new Function('return ' + source)();
            let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
            let w = surface.getWidth();
            let data = surface.context.getImageData(0, 0, w, surface.getHeight()).data;
            let largest = 0;
            let bad = 0;
            for (let y = 0; y < rows; ++y) {
                for (let x = 0; x < w; ++x) {
                    for (let channel = 0; channel < 3; ++channel) {
                        let offset = (y * w + x) * 4 + channel;
                        let want = formula(window.__orig[offset], window.__normal[offset]);
                        let delta = Math.abs(data[offset] - want);
                        largest = Math.max(largest, delta);
                        if (delta > 1) {
                            bad += 1;
                        }
                    }
                }
            }
            return {largest, bad};
        }, {mode, source: blends[mode].toString(), rows: 220});
        log('blend ' + mode + ': largest deviation from blend(source, blurred) ' + report.largest.toFixed(2) + ', ' + report.bad + ' channels off by more than 1');
        assert(report.bad === 0, 'Blending Mode ' + mode + ' = ' + mode + '(source, blurred) on the opaque area (' + report.bad + ' off)');
        if (mode === 'glow') {
            await shot('blend-glow-result');
        }
        await restore('blend ' + mode);
    }
    // The blend modes really differ from Normal at the impulse.
    await runEffect({...ALL, blend: 'multiply'}, 'blend-multiply-peak');
    let multiplied = await pixel(200, 100);
    assert(multiplied[0] < peak[0] && multiplied[0] > 20, 'Multiply darkens the impulse peak compared to Normal (' + multiplied.join() + ' vs ' + peak.join() + ')');
    await restore('Multiply');

    // 8. Selection boundary. The plugin renders the selection bounds [201, 231) x [90, 110); the blur still reads
    //    the neighbours outside it, so pixels inside equal the whole-image result and everything outside is untouched.
    let rect = {x: 201, y: 90, width: 30, height: 20};
    await setSelection(rect);
    await runEffect(ALL, 'selection');
    let selectionState = await changedCount(rect);
    log('selection run: ' + JSON.stringify(selectionState));
    assert(selectionState.changed >= 8,'the selection run changed pixels (' + selectionState.changed + ')');
    assert(selectionState.outside === 0, 'nothing outside the selection changed (' + selectionState.outside + ' pixels)');
    let inside = await compareWith('__normal', rect, [0, 1, 2, 3]);
    assert(inside.differing === 0, 'inside the selection the result equals the whole-image result (' + inside.differing + ' values differ)');
    let outsideImpulse = await pixel(200, 100);
    let beside = await pixel(201, 100);
    let wholeBeside = await snapshotPixel('__normal', 201, 100);
    log('x=200 (outside, the impulse): ' + outsideImpulse.join() + '  x=201 (inside): ' + beside.join());
    assert(outsideImpulse.join() === '220,200,180,255', 'the impulse pixel just outside the selection keeps the source');
    assert(beside.join() === wholeBeside.join() && beside[0] > 20, 'x=201 is blurred using the impulse outside the selection (' + beside.join() + ')');
    assert((await pixel(200, 89)).join() === '20,40,60,255' && (await pixel(231, 100)).join() === '20,40,60,255',
        'pixels just outside the other selection edges keep the source');
    await shot('selection-result');
    await undo();
    assert((await changedCount(null)).changed === 0, 'undo after the selection run restores the original pixels');
    await setSelection(null);

    log('history length ' + (await historyLength()));
};
