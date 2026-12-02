// bb-dream-001: Effects > Artistic > Dream (after BoltBait's Dream plugin).
// Level: real mouse clicks on Effects, the Artistic submenu, the entry and OK / Cancel; the Focus value is
// typed into the dialog's number field (page.fill). Pixels, history and selections go through the app API
// (page.evaluate). One check calls BitmapEffectEngine.dreamDefaultFocus directly with a stubbed document.
// The plugin's rule (decompiled DreamEffectPlugin.Render): Gaussian Blur with radius = Focus is rendered from
// the source, then every pixel of the render rectangle becomes Darken(source, blurred) with the source as
// the lower layer. The expected pixels are derived in this file, not read back from the production code:
//  - Focus 0: the blur is the identity, so each pixel is Darken(p, p): colors stay, alpha becomes
//    a + a * (255 - a) / 255 (zero alpha stays 0,0,0,0).
//  - Focus > 0 on opaque pixels: result = min(source, blur) per channel, so a channel that is darker than
//    its blurred neighbourhood stays exactly the source value. The blur of a vertical step edge is modeled
//    with the normal distribution (sigma = Focus / 3, the app's Gaussian Blur mapping).
module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    log('document ' + size.width + 'x' + size.height);
    assert(size.width >= 400 && size.height >= 400, 'blank document is large enough for the probe');
    let wantedDefault = size.width < 1000 ? 10 : 50;

    // Fixture. Opaque bright A = (220,180,40) for x < 300 and dark B = (30,60,200) for x >= 300, so the
    // red and green channels are darker on the right and blue is darker on the left of the edge.
    //  P  partly transparent patch x40..139, y200..259 = (200,100,50,128)
    //  T  fully transparent patch x40..79, y300..339
    let EDGE = 300;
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
            image.data[offset + 3] = a;
        };
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                if (x < 300) {
                    set(x, y, 220, 180, 40, 255);
                } else {
                    set(x, y, 30, 60, 200, 255);
                }
            }
        }
        for (let y = 200; y < 260; ++y) {
            for (let x = 40; x < 140; ++x) {
                set(x, y, 200, 100, 50, 128);
            }
        }
        for (let y = 300; y < 340; ++y) {
            for (let x = 40; x < 80; ++x) {
                set(x, y, 0, 0, 0, 0);
            }
        }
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
    let rowPixels = (y, from, to) => app(({y, from, to}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(from, y, to - from + 1, 1).data;
        let result = [];
        for (let i = 0; i < data.length; i += 4) {
            result.push([data[i], data[i + 1], data[i + 2], data[i + 3]]);
        }
        return result;
    }, {y, from, to});
    // Counts pixels that differ from the original image (whole image) and how many lie outside rect.
    let changedCount = rect => app(rect => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let data = surface.context.getImageData(0, 0, width, height).data;
        let changed = 0;
        let outside = 0;
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let offset = (y * width + x) * 4;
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
    let snapshot = name => app(name => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        window[name] = new Uint8ClampedArray(surface.context.getImageData(0, 0, surface.getWidth(), surface.getHeight()).data);
    }, name);

    let center = async selector => page.evaluate(selector => {
        let rect = document.querySelector(selector).getBoundingClientRect();
        return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
    }, selector);
    let click = async selector => {
        let box = await center(selector);
        await page.mouse.click(box.x, box.y);
    };
    let openArtisticMenu = async () => {
        await click('[id="menu.effects"]');
        await page.waitForFunction(() => document.getElementById('menu.effects.flipHorizontalEffect') !== null,
            null, {timeout: 5000});
        let submenuId = await app(() => {
            let entry = Array.from(document.querySelectorAll('.drop-entry.submenu-entry')).find(element =>
                (element.querySelector('.text') || element).textContent.trim() === 'Artistic');
            return entry === undefined ? null : entry.id;
        });
        assert(submenuId !== null, 'the Effects menu has an Artistic submenu');
        await click('[id="' + submenuId + '"]');
        await page.waitForFunction(() => document.getElementById('menu.effects.dreamEffect') !== null,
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
            numbers: Array.from(content.querySelectorAll('input[type=number]')).map(input => {
                let label = input.closest('.effect-config-row').querySelector('label');
                return {
                    value: input.value, min: input.min, max: input.max, step: input.step,
                    label: label === null ? '' : label.textContent.trim()
                };
            }),
            ranges: content.querySelectorAll('input[type=range]').length,
            others: content.querySelectorAll('select, input[type=checkbox], input[type=color], input[type=text]').length
        };
    });
    let openDialog = async () => {
        await openArtisticMenu();
        await click('[id="menu.effects.dreamEffect"]');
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
    let setFocus = value => page.fill('.effect-config-content input[type=number] >> nth=0', String(value));
    // Runs the effect through the dialog; focus === null keeps the dialog's default.
    let runEffect = async (focus, name) => {
        if (focus === null) {
            // The dialog remembers the last confirmed values; forget them to get the real defaults.
            await app(() => BitmapEffectAction.forgetDefinition(BitmapEffectEngine.EFFECTS.dreamEffect));
        }
        let opened = await openDialog();
        if (focus === null) {
            assert(opened.numbers[0].value === String(wantedDefault), name + ': the dialog opens with the default Focus');
        } else {
            await setFocus(focus);
        }
        await page.waitForTimeout(250);
        let state = await readDialog();
        await shot('dialog-' + name);
        let added = await confirmDialog();
        assert(added === 1, name + ' adds exactly one history entry (got ' + added + ')');
        await shot(name);
        return state.numbers[0].value;
    };

    // Normal distribution model of the blur of the vertical step edge at x = EDGE (pixel centers at x + .5).
    let erf = x => {
        let t = 1 / (1 + 0.3275911 * Math.abs(x));
        let y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592)
            * t * Math.exp(-x * x);
        return x >= 0 ? y : -y;
    };
    let A = [220, 180, 40];
    let B = [30, 60, 200];
    // Expected Dream pixel of an opaque step-edge pixel for a given Focus.
    let model = (x, focus) => {
        let sigma = focus / 3;
        let weightB = 0.5 * (1 + erf(((x + .5) - EDGE) / sigma / Math.SQRT2));
        let source = x < EDGE ? A : B;
        return source.map((value, channel) => Math.min(value, A[channel] * (1 - weightB) + B[channel] * weightB));
    };
    // Compares the row y over x in [from, to] with the model; returns the largest deviation.
    let edgeDeviation = async (y, from, to, focus) => {
        let pixels = await rowPixels(y, from, to);
        let worst = 0;
        let bad = [];
        pixels.forEach((got, index) => {
            let want = model(from + index, focus);
            for (let channel = 0; channel < 3; ++channel) {
                worst = Math.max(worst, Math.abs(got[channel] - want[channel]));
            }
            if (got[3] !== 255) {
                bad.push('alpha at x=' + (from + index));
            }
        });
        return {worst, bad, pixels};
    };

    // Sanity: the fixture is what the derivations assume.
    assert((await pixel(299, 100)).join() === '220,180,40,255' && (await pixel(300, 100)).join() === '30,60,200,255',
        'fixture: opaque step edge between x=299 and x=300');
    let patch = await pixel(90, 230);
    assert(Math.abs(patch[3] - 128) <= 1, 'fixture: partly transparent patch (' + patch.join() + ')');

    // 1. Menu: Dream sits in Effects > Artistic with the prepared icon; the other entries remain.
    await openArtisticMenu();
    let texts = await app(() => {
        let entry = document.getElementById('menu.effects.dreamEffect');
        return Array.from(entry.parentElement.children).map(child => (child.querySelector('.text') || child).textContent.trim());
    });
    log('Artistic submenu: ' + texts.join(' | '));
    assert(texts.includes('Dream'), 'Effects > Artistic lists Dream');
    assert(texts.includes('Oil Painting') && texts.includes('Ink Sketch') && texts.includes('Pencil Sketch')
        && texts.includes('Pointillism'), 'the other Artistic entries are still listed');
    let icon = await app(() => {
        let image = document.getElementById('menu.effects.dreamEffect').querySelector('img.icon');
        return {src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0};
    });
    assert(icon.src.endsWith('bb_dream_effect.png') && icon.loaded, 'the menu icon loads (' + icon.src + ')');
    await shot('artistic-submenu');
    await closeMenus();

    // 2. Dialog: one integer control, Focus, 0..100, default 10 below 1000 px wide (50 from 1000 px up).
    let dialog = await openDialog();
    log('dialog: ' + JSON.stringify(dialog));
    assert(dialog.title === 'Dream', 'the dialog title is the effect name (' + dialog.title + ')');
    assert(dialog.controlCount === 1 && dialog.numbers.length === 1 && dialog.ranges === 1 && dialog.others === 0,
        'the dialog has exactly one control, a slider with a number field');
    let focusControl = dialog.numbers[0];
    assert(focusControl.label === 'Focus', 'the control is labelled Focus (' + focusControl.label + ')');
    assert(focusControl.min === '0' && focusControl.max === '100' && focusControl.step === '1',
        'Focus ranges 0..100 in steps of 1 (' + focusControl.min + '..' + focusControl.max + ' step ' + focusControl.step + ')');
    assert(focusControl.value === String(wantedDefault),
        'Focus defaults to ' + wantedDefault + ' for a ' + size.width + ' px wide image (' + focusControl.value + ')');
    await shot('dialog-defaults');

    // Cancel after changing Focus: pixels and history unchanged.
    await setFocus(60);
    await page.waitForTimeout(250);
    let previewing = await changedCount(null);
    assert(previewing.changed > 0, 'the preview changes pixels while the dialog is open (' + previewing.changed + ')');
    let before = await historyLength();
    await click('.effect-config-footer button[type=button]');
    await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    let restored = await changedCount(null);
    assert(restored.changed === 0, 'Cancel restores the original pixels (changed: ' + restored.changed + ')');

    // Direct call: the plugin's size dependent default.
    let defaults = await app(() => {
        let real = window.app.getActiveDocumentWorkspace;
        let widthDefault = width => {
            window.app.getActiveDocumentWorkspace = () => ({
                getActiveLayer: () => ({getSurface: () => ({getWidth: () => width})})
            });
            try {
                return BitmapEffectEngine.defaults(BitmapEffectEngine.EFFECTS.dreamEffect).focus;
            } finally {
                window.app.getActiveDocumentWorkspace = real;
            }
        };
        return [widthDefault(999), widthDefault(1000), widthDefault(4000)];
    });
    log('default Focus at widths 999 / 1000 / 4000: ' + defaults.join(' / '));
    assert(defaults.join() === '10,50,50', 'Focus defaults to 10 below 1000 px width and 50 from 1000 px (direct call)');

    // 3. Non-default Focus 0: the blur is the identity, so every pixel is Darken(p, p). Colors stay,
    //    alpha becomes a + a * (255 - a) / 255, and transparent pixels become 0,0,0,0.
    let value = await runEffect(0, 'focus-0');
    assert(value === '0', 'Focus accepts 0 (' + value + ')');
    let identity = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let data = surface.context.getImageData(0, 0, width, height).data;
        let wrongColor = 0;
        let wrongAlpha = 0;
        let first = null;
        for (let offset = 0; offset < data.length; offset += 4) {
            let a = window.__orig[offset + 3];
            let wantAlpha = a === 0 ? 0 : a + a * (255 - a) / 255;
            if (Math.abs(data[offset + 3] - wantAlpha) > 1) {
                wrongAlpha += 1;
                first = first || {offset, got: Array.from(data.slice(offset, offset + 4)), wantAlpha};
            }
            for (let channel = 0; channel < 3; ++channel) {
                if (data[offset + channel] !== window.__orig[offset + channel]) {
                    wrongColor += 1;
                }
            }
        }
        let at = (x, y) => Array.from(data.slice((y * width + x) * 4, (y * width + x) * 4 + 4));
        return {wrongColor, wrongAlpha, first, patch: at(90, 230), transparent: at(60, 320), opaque: at(299, 100)};
    });
    log('focus 0: ' + JSON.stringify(identity));
    assert(identity.wrongColor === 0 && identity.wrongAlpha === 0,
        'Focus 0 keeps every color and sets alpha to a + a(255-a)/255 (colors off: ' + identity.wrongColor
        + ', alpha off: ' + identity.wrongAlpha + ', first: ' + JSON.stringify(identity.first) + ')');
    assert(identity.opaque.join() === '220,180,40,255', 'Focus 0 leaves an opaque boundary pixel unchanged');
    assert(Math.abs(identity.patch[3] - 192) <= 1 && identity.patch[1] === 100 && identity.patch[2] === 50,
        'Focus 0: alpha 128 becomes about 192 with the colors kept (' + identity.patch.join() + ')');
    assert(identity.transparent.join() === '0,0,0,0', 'Focus 0 keeps a transparent pixel at 0,0,0,0');
    await undo();
    assert((await changedCount(null)).changed === 0, 'undo after Focus 0 restores the original pixels');

    // 4. Default Focus, through the dialog: min(source, blur) on the step edge.
    value = await runEffect(null, 'default');
    assert(value === String(wantedDefault), 'the default run used Focus ' + wantedDefault + ' (' + value + ')');
    let focusUsed = wantedDefault;
    let edge = await edgeDeviation(120, 270, 330, focusUsed);
    log('default Focus ' + focusUsed + ': largest deviation from the step edge model ' + edge.worst.toFixed(2));
    assert(edge.worst <= 8 && edge.bad.length === 0,
        'row y=120 follows the min(source, blurred step edge) model within 8 levels (worst ' + edge.worst.toFixed(2)
        + ', alpha problems: ' + edge.bad.join() + ')');
    let ex = {};
    ex[299] = (await rowPixels(120, 299, 299))[0];
    ex[300] = (await rowPixels(120, 300, 300))[0];
    log('boundary pixels x=299: ' + ex[299].join() + '  x=300: ' + ex[300].join());
    // Exact: a channel darker than its blurred neighbourhood keeps the source value.
    assert(ex[299][2] === 40, 'x=299: blue (darker on the bright side) stays exactly 40');
    assert(ex[300][0] === 30 && ex[300][1] === 60, 'x=300: red and green (darker on the dark side) stay exactly 30 and 60');
    // Strictly darker: the other channels take the blurred value, between the two sides.
    assert(ex[299][0] < 220 && ex[299][0] > 30 && ex[299][1] < 180 && ex[299][1] > 60,
        'x=299: red and green are pulled down by the blur (' + ex[299].join() + ')');
    assert(ex[300][2] < 200 && ex[300][2] > 40, 'x=300: blue is pulled down by the blur (' + ex[300].join() + ')');
    // Far from the edge nothing is blurred away: within 1 level of the source.
    let far = [await pixel(100, 120), await pixel(500, 120)];
    assert(Math.abs(far[0][0] - 220) <= 1 && Math.abs(far[0][1] - 180) <= 1 && Math.abs(far[0][2] - 40) <= 1
        && Math.abs(far[1][0] - 30) <= 1 && Math.abs(far[1][1] - 60) <= 1 && Math.abs(far[1][2] - 200) <= 1
        && far[0][3] === 255 && far[1][3] === 255, 'flat opaque interiors stay within 1 level (' + far.map(p => p.join()).join(' | ') + ')');
    // Partly transparent interior: alpha 128 over flat surroundings of itself becomes about 192.
    let inside = await pixel(90, 230);
    log('semi transparent interior: ' + inside.join());
    assert(Math.abs(inside[3] - 192) <= 2 && Math.abs(inside[1] - 100) <= 3 && Math.abs(inside[2] - 50) <= 3
        && Math.abs(inside[0] - 200) <= 3, 'partly transparent interior: alpha 128 -> about 192, colors kept ('
        + inside.join() + ')');
    let transparentInside = await pixel(60, 320);
    assert(transparentInside[3] === 0, 'the transparent interior stays transparent (' + transparentInside.join() + ')');
    // The result never gets brighter than the source on opaque pixels.
    let brighter = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let data = surface.context.getImageData(0, 0, width, surface.getHeight()).data;
        let count = 0;
        for (let offset = 0; offset < data.length; offset += 4) {
            if (window.__orig[offset + 3] === 255 && data[offset + 3] === 255) {
                for (let channel = 0; channel < 3; ++channel) {
                    if (data[offset + channel] > window.__orig[offset + channel]) {
                        count += 1;
                    }
                }
            }
        }
        return count;
    });
    assert(brighter === 0, 'no opaque channel is brighter than the source (Darken), count ' + brighter);
    await snapshot('__whole');
    await undo();
    assert((await changedCount(null)).changed === 0, 'undo after the default run restores the original pixels');
    await redo();
    let afterRedo = await edgeDeviation(120, 270, 330, focusUsed);
    assert(afterRedo.worst <= 8, 'redo reapplies the default result');
    await undo();
    assert((await changedCount(null)).changed === 0, 'second undo restores the original pixels');

    // 5. Another non-default value: Focus 4 (sigma 1.33), the edge profile is much narrower.
    value = await runEffect(4, 'focus-4');
    assert(value === '4', 'Focus 4 was applied (' + value + ')');
    let narrow = await edgeDeviation(120, 290, 310, 4);
    log('Focus 4: largest deviation from the model ' + narrow.worst.toFixed(2));
    assert(narrow.worst <= 8 && narrow.bad.length === 0, 'Focus 4 follows the model within 8 levels (worst '
        + narrow.worst.toFixed(2) + ')');
    let near = await rowPixels(120, 289, 289);
    assert(near[0].join() === '220,180,40,255', 'Focus 4: x=289 (11 px from the edge) is the source');
    let narrowChanged = await changedCount(null);
    await undo();
    assert((await changedCount(null)).changed === 0, 'undo after Focus 4 restores the original pixels');
    // A smaller Focus changes fewer pixels than the default one did.
    log('Focus 4 changed pixels ' + narrowChanged.changed);

    // 6. Selection boundary. The plugin renders the selection bounds [296, 336) x [100, 140); the blur
    // still reads the neighbours outside it, so the pixels inside equal the whole-image result at the
    // same position (the default run saved above), while everything outside is the untouched source.
    let rect = {x: 296, y: 100, width: 40, height: 40};
    await setSelection(rect);
    await runEffect(null, 'selection');
    let selectionState = await changedCount(rect);
    log('selection run: ' + JSON.stringify(selectionState));
    assert(selectionState.changed > 20, 'the selection run changed pixels (' + selectionState.changed + ')');
    assert(selectionState.outside === 0, 'nothing outside the selection changed (' + selectionState.outside + ' pixels)');
    let comparison = await app(rect => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let data = surface.context.getImageData(0, 0, width, surface.getHeight()).data;
        let differing = 0;
        for (let y = rect.y; y < rect.y + rect.height; ++y) {
            for (let x = rect.x; x < rect.x + rect.width; ++x) {
                let offset = (y * width + x) * 4;
                for (let channel = 0; channel < 4; ++channel) {
                    if (Math.abs(data[offset + channel] - window.__whole[offset + channel]) > 0) {
                        differing += 1;
                    }
                }
            }
        }
        return differing;
    }, rect);
    assert(comparison === 0, 'inside the selection the result equals the whole-image result, so the blur reads outside pixels ('
        + comparison + ' channel values differ)');
    // The first selected column is 4 px left of the edge, the pixel beside it is outside.
    let leftEdge = (await rowPixels(120, 295, 296));
    let wholeLeft = await app(() => {
        let width = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface().getWidth();
        return [295, 296].map(x => Array.from(window.__whole.slice((120 * width + x) * 4, (120 * width + x) * 4 + 4)));
    });
    log('x=295 (outside): ' + leftEdge[0].join() + '  x=296 (inside): ' + leftEdge[1].join()
        + '  whole-image x=295: ' + wholeLeft[0].join());
    assert(leftEdge[0].join() === '220,180,40,255', 'x=295 just outside the selection is the source');
    assert(wholeLeft[0][0] < 220, 'the whole-image run did change x=295, so the selection really protected it ('
        + wholeLeft[0].join() + ')');
    assert(leftEdge[1][0] < 220 && leftEdge[1].join() === wholeLeft[1].join(),
        'x=296 inside the selection is blurred using the pixels beyond the selection edge (' + leftEdge[1].join() + ')');
    // Top and bottom: rows 99 and 140 are outside, 100 and 139 inside, at the edge column.
    let rows = [await pixel(299, 99), await pixel(299, 100), await pixel(299, 139), await pixel(299, 140)];
    assert(rows[0].join() === '220,180,40,255' && rows[3].join() === '220,180,40,255',
        'rows 99 and 140 (just outside) keep the source at the edge column (' + rows[0].join() + ' / ' + rows[3].join() + ')');
    assert(rows[1][0] < 220 && rows[2][0] < 220, 'rows 100 and 139 (just inside) are changed at the edge column ('
        + rows[1].join() + ' / ' + rows[2].join() + ')');
    await shot('selection-result');
    assert((await historyLength()) >= 1, 'the selection run is in history');
    await undo();
    assert((await changedCount(null)).changed === 0, 'undo after the selection run restores the original pixels');
    await setSelection(null);

    log('history length ' + (await historyLength()));
};
