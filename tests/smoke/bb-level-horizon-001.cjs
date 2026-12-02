// bb-level-horizon-001: Effects > Photo > Level Horizon/Plumb Bob (after BoltBait's LevelHorizon plugin v4.6,
// LevelHorizonEffectPlugin.cs).
// Level: real mouse clicks on the menus, dialog buttons and checkboxes; endpoints are set by real mouse
// presses/drags on the dialog's thumbnail pickers (and typed into the X/Y number boxes for the coincident
// case). Selections, history and pixels are set or read through the app API.
//
// Expected values are derived from the plugin's intent and geometry, NOT from production code:
//   - Endpoints are normalized -1..1 inside the selection bounds (whole layer without a selection).
//   - The effect rotates the layer about its center so the line start -> end ends up level: a line within
//     45 degrees of the x axis (either direction) is turned to point along +x (a horizon, "left to right"), any
//     other line is turned to point along +y (a plumb line, "top to bottom"). So a horizon whose right end is
//     lower turns counterclockwise, a plumb line whose bottom end is to the right turns clockwise, and
//     swapping the endpoints of a horizon turns the image upside down as well.
//   - Equal endpoints leave the angle at 0. Zoom scales about the center. Tiling repeats the layer;
//     Preserve background keeps the original behind the rotated layer. Outside the selection nothing changes.
//   - With guidelines on (the default) the plugin only draws the guides: a red cross at each endpoint and
//     the direction/angle text at the top-left of the selection bounds. Zoom, Tiling and Preserve background
//     are read-only then; the endpoints are read-only when guidelines are off.
// Fixtures are 800x600, analytic and unantialiased: "horizon" has sky above the line y = 300 + 0.1 (x - 400),
// "plumb" has red left of the line x = 400 + 0.1 (y - 300).
module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    assert(size.width === 800 && size.height === 600, 'blank document is 800x600 (the fixtures assume it)');

    let fillFixture = fixture => app(fixture => {
        let workspace = window.app.getActiveDocumentWorkspace();
        let layer = workspace.getActiveLayer();
        let surface = layer.getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let image = new ImageData(width, height);
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let color;
                if (fixture === 'horizon') {
                    color = y + 0.5 > 300 + 0.1 * (x + 0.5 - 400) ? [40, 160, 60, 255] : [100, 150, 255, 255];
                } else {
                    color = x + 0.5 < 400 + 0.1 * (y + 0.5 - 300) ? [220, 40, 40, 255] : [40, 60, 220, 255];
                }
                image.data.set(color, (y * width + x) * 4);
            }
        }
        surface.context.putImageData(image, 0, 0);
        layer.invalidate();
        window.__orig = new Uint8ClampedArray(surface.context.getImageData(0, 0, width, height).data);
    }, fixture);

    let historyLength = () => app(() => window.app.getActiveDocumentWorkspace().getHistory().getUndoStack().length);
    let undo = () => app(() => window.app.getActiveDocumentWorkspace().getHistory().stepBackward());
    let forgetValues = () => app(() => BitmapEffectAction.rememberedValues.clear());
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
    let changedCount = rect => app(rect => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let data = surface.context.getImageData(0, 0, width, surface.getHeight()).data;
        let count = 0;
        for (let offset = 0; offset < data.length; offset += 4) {
            if (rect !== null) {
                let x = (offset / 4) % width;
                let y = Math.floor(offset / 4 / width);
                if (x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height) {
                    continue;
                }
            }
            if (data[offset] !== window.__orig[offset] || data[offset + 1] !== window.__orig[offset + 1]
                || data[offset + 2] !== window.__orig[offset + 2] || data[offset + 3] !== window.__orig[offset + 3]) {
                count += 1;
            }
        }
        return count;
    }, rect);

    // Compares samples of the layer (every 16th pixel) with the result derived from the geometry: the layer
    // is rotated counterclockwise by phi (radians, as seen on screen) about (400, 300), scaled by zoom.
    // Inside the selection rect (or everywhere) the sample must match the fixture at the inverse-mapped
    // source point; samples within 4 source pixels of the fixture boundary or the canvas edge are skipped.
    let compare = params => app(params => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let data = surface.context.getImageData(0, 0, width, height).data;
        let palette = {
            sky: [100, 150, 255], ground: [40, 160, 60], red: [220, 40, 40], blue: [40, 60, 220]
        };
        let classify = (r, g, b, a) => {
            if (a < 10) {
                return 'transparent';
            }
            let best = 'other';
            for (let [name, color] of Object.entries(palette)) {
                if (Math.abs(color[0] - r) + Math.abs(color[1] - g) + Math.abs(color[2] - b) < 45) {
                    best = name;
                }
            }
            return best;
        };
        let fixtureAt = (sx, sy) => params.fixture === 'horizon'
            ? (sy > 300 + 0.1 * (sx - 400) ? 'ground' : 'sky')
            : (sx < 400 + 0.1 * (sy - 300) ? 'red' : 'blue');
        let boundaryDistance = (sx, sy) => params.fixture === 'horizon'
            ? Math.abs(sy - (300 + 0.1 * (sx - 400))) / 1.005
            : Math.abs(sx - (400 + 0.1 * (sy - 300))) / 1.005;
        let cos = Math.cos(params.phi);
        let sin = Math.sin(params.phi);
        let checked = 0;
        let mismatches = 0;
        let first = null;
        let tally = {};
        let rect = params.rect;
        for (let y = 7; y < height; y += 16) {
            for (let x = 7; x < width; x += 16) {
                let inside = rect === null
                    || (x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height);
                let actual = classify(...data.slice((y * width + x) * 4, (y * width + x) * 4 + 4));
                let expected;
                if (!inside) {
                    expected = classify(...window.__orig.slice((y * width + x) * 4, (y * width + x) * 4 + 4));
                } else {
                    // inverse of "rotate counterclockwise by phi, then scale": rotate clockwise, divide
                    let rx = x + 0.5 - 400;
                    let ry = y + 0.5 - 300;
                    let sx = 400 + (rx * cos - ry * sin) / params.zoom;
                    let sy = 300 + (rx * sin + ry * cos) / params.zoom;
                    let margin = 4;
                    let inner = sx >= margin && sx < width - margin && sy >= margin && sy < height - margin;
                    let farOutside = sx < -margin || sx >= width + margin || sy < -margin || sy >= height + margin;
                    if (!inner && !farOutside) {
                        continue;
                    }
                    if (farOutside && !params.tiling) {
                        expected = params.preserve
                            ? classify(...window.__orig.slice((y * width + x) * 4, (y * width + x) * 4 + 4))
                            : 'transparent';
                    } else {
                        if (farOutside) {
                            sx = ((sx % width) + width) % width;
                            sy = ((sy % height) + height) % height;
                            if (sx < margin || sx >= width - margin || sy < margin || sy >= height - margin) {
                                continue;
                            }
                        }
                        if (boundaryDistance(sx, sy) < 4) {
                            continue;
                        }
                        expected = fixtureAt(sx, sy);
                    }
                }
                checked += 1;
                tally[actual] = (tally[actual] || 0) + 1;
                if (actual !== expected) {
                    mismatches += 1;
                    first = first || {x, y, expected, actual};
                }
            }
        }
        return {checked, mismatches, first, tally};
    }, params);

    let center = async selector => page.evaluate(selector => {
        let rect = document.querySelector(selector).getBoundingClientRect();
        return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
    }, selector);
    let click = async selector => {
        let box = await center(selector);
        await page.mouse.click(box.x, box.y);
    };
    let openMenu = async () => {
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
        await page.waitForFunction(() => document.getElementById('menu.effects.levelHorizonEffect') !== null,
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
        let checkboxes = Array.from(content.querySelectorAll('input[type=checkbox]')).map(input => ({
            text: input.parentElement.textContent.trim(), checked: input.checked, disabled: input.disabled
        }));
        return {
            title: dialog.querySelector('.app-dialog-title strong').textContent,
            icon: (dialog.querySelector('.app-dialog-title img') || {getAttribute: () => null}).getAttribute('src'),
            labels: Array.from(content.querySelectorAll('.effect-config-row > label')).map(label => label.textContent.trim()),
            numbers: Array.from(content.querySelectorAll('input[type=number]')).map(input => ({
                value: input.value, min: input.min, max: input.max, step: input.step, disabled: input.disabled
            })),
            ranges: content.querySelectorAll('input[type=range]').length,
            checkboxes,
            pickers: Array.from(content.querySelectorAll('canvas.effect-vector-picker')).map(canvas => ({
                width: canvas.width, height: canvas.height
            })),
            hints: Array.from(content.querySelectorAll('.effect-config-notice')).map(note => note.textContent),
            selects: content.querySelectorAll('select').length
        };
    });
    let openDialog = async () => {
        await openMenu();
        await click('[id="menu.effects.levelHorizonEffect"]');
        await page.waitForSelector('.effect-config-dialog', {timeout: 5000});
        await page.waitForTimeout(80);
        return readDialog();
    };
    let confirmDialog = async () => {
        let before = await historyLength();
        await click('.effect-config-dialog button[type=submit]');
        await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 15000});
        await page.waitForTimeout(100);
        return (await historyLength()) - before;
    };
    let cancelDialog = async () => {
        await click('.effect-config-footer button[type=button]');
        await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    };
    // Real mouse press, move and release on a picker at thumbnail pixel (px, py).
    let dragEndpoint = async (key, px, py) => {
        let target = await page.evaluate(({key, px, py}) => {
            let canvas = document.querySelector('[data-vector-key="' + key + '"] canvas.effect-vector-picker');
            canvas.scrollIntoView({block: 'center'});
            let rect = canvas.getBoundingClientRect();
            return {x: rect.left + px * rect.width / canvas.width, y: rect.top + py * rect.height / canvas.height};
        }, {key, px, py});
        await page.mouse.move(target.x + 6, target.y + 4);
        await page.mouse.down();
        await page.mouse.move(target.x + 2, target.y + 1, {steps: 3});
        await page.mouse.move(target.x, target.y, {steps: 3});
        await page.mouse.up();
        await page.waitForTimeout(250);
    };
    let setCheckbox = async (text, checked) => {
        let state = await app(text => {
            let input = Array.from(document.querySelectorAll('.effect-config-content input[type=checkbox]')).find(
                element => element.parentElement.textContent.includes(text));
            input.scrollIntoView({block: 'center'});
            let rect = input.getBoundingClientRect();
            return {checked: input.checked, x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
        }, text);
        if (state.checked !== checked) {
            await page.mouse.click(state.x, state.y);
        }
        await page.waitForTimeout(300);
    };
    let setNumber = async (index, value) => {
        await page.locator('.effect-config-content input[type=number]').nth(index).fill(String(value));
        await page.waitForTimeout(150);
    };
    let numbers = () => app(() => Array.from(document.querySelectorAll('.effect-config-content input[type=number]'))
        .map(input => Number(input.value)));
    // The rotation phi (counterclockwise on screen, radians) the geometry asks for, from the read-back
    // endpoints: start -> end is turned to +x when it is within 45 degrees of the x axis, else to +y.
    let derivePhi = (values, bounds) => {
        let dx = (values[2] - values[0]) / 2 * bounds.width;
        let dy = (values[3] - values[1]) / 2 * bounds.height;
        let angle = Math.atan2(dy, dx);
        let horizontal = Math.abs(dx) >= Math.abs(dy);
        return horizontal ? angle : angle - Math.PI / 2;
    };
    // Thumbnail pixel of a document point for a picker whose thumbnail shows `bounds` at 200x150.
    let thumb = (bounds, x, y) => [(x - bounds.x) / bounds.width * 200, (y - bounds.y) / bounds.height * 150];
    let full = {x: 0, y: 0, width: 800, height: 600};
    let finish = async (name, rect, bounds, fixture, extra = {}) => {
        // guidelines off, read back the values, compare the preview, then OK.
        await setCheckbox('Show guidelines', false);
        let values = await numbers();
        let phi = derivePhi(values, bounds);
        let zoom = extra.zoom || 1;
        let preview = await compare({fixture, phi, zoom, tiling: !!extra.tiling, preserve: !!extra.preserve, rect});
        log(name + ' preview phi=' + (phi * 180 / Math.PI).toFixed(3) + ' ' + JSON.stringify(preview));
        await shot(name + '-preview');
        return {values, phi, preview};
    };

    // 1. Menu entry, icon and neighbours.
    await fillFixture('horizon');
    await setSelection(null);
    await forgetValues();
    await openMenu();
    let entries = await app(() => {
        let entry = document.getElementById('menu.effects.levelHorizonEffect');
        let image = entry.querySelector('img.icon');
        let names = Array.from(entry.parentElement.querySelectorAll('.drop-entry')).map(element =>
            (element.querySelector('.text') || element).textContent.trim());
        return {
            text: (entry.querySelector('.text') || entry).textContent.trim(),
            src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0, names
        };
    });
    await shot('menu');
    log('Photo entries ' + entries.names.join(' | '));
    assert(entries.text === 'Level Horizon/Plumb Bob', 'the entry is named Level Horizon/Plumb Bob (' + entries.text + ')');
    assert(entries.src.endsWith('bb_level_horizon_effect.png') && entries.loaded, 'the prepared icon loads (' + entries.src + ')');
    for (let name of ['Landscape', 'Vignette', 'Glow', 'Sharpen', 'Meme Maker', 'Seam Carving - Horizontal',
        'Seam Carving - Vertical']) {
        assert(entries.names.some(entry => entry.startsWith(name)), 'Photo still lists ' + name);
    }
    await closeMenus();

    // 2. Dialog: controls, defaults, ranges, read-only rules.
    let state = await openDialog();
    log('dialog ' + JSON.stringify(state));
    await shot('dialog-defaults');
    assert(state.icon !== null && state.icon.endsWith('bb_level_horizon_effect.png'), 'the dialog title shows the icon (' + state.icon + ')');
    assert(state.title.includes('Level Horizon/Plumb Bob'), 'dialog title (' + state.title + ')');
    assert(state.labels.includes('Starting position (Left horizon or Top point)')
        && state.labels.includes('Ending position (Right horizon or Bottom point)'), 'both endpoint captions: ' + state.labels);
    assert(state.hints.includes('Move + for rough placement. Use sliders for fine control.'), 'the placement hint is shown');
    assert(state.pickers.length === 2 && state.pickers.every(picker => picker.width === 200 && picker.height === 150),
        'two 200x150 thumbnail pickers for the 800x600 layer: ' + JSON.stringify(state.pickers));
    assert(state.numbers.length === 5 && state.ranges === 5, 'four endpoint sliders and the zoom slider, each with a number box');
    let expectedValues = ['-0.9', '-0.33', '0.9', '-0.33', '1'];
    assert(state.numbers.every((n, i) => n.value === expectedValues[i]), 'defaults (-0.9, -0.33), (0.9, -0.33), zoom 1: '
        + JSON.stringify(state.numbers.map(n => n.value)));
    assert(state.numbers.slice(0, 4).every(n => n.min === '-1' && n.max === '1' && n.step === '0.01'), 'endpoints range -1..1 step 0.01');
    assert(state.numbers[4].min === '0.06' && state.numbers[4].max === '16', 'zoom range 0.06..16');
    assert(state.checkboxes.map(c => c.text).join('|') === 'Show guidelines (turn off before clicking OK)|Tiling|Preserve background',
        'checkboxes: ' + state.checkboxes.map(c => c.text));
    assert(state.checkboxes[0].checked && !state.checkboxes[1].checked && !state.checkboxes[2].checked, 'guidelines on, tiling and preserve off');
    assert(!state.numbers[0].disabled && !state.numbers[3].disabled && state.numbers[4].disabled
        && state.checkboxes[1].disabled && state.checkboxes[2].disabled,
        'guidelines on: endpoints editable; zoom, tiling and preserve read-only');
    // The default preview draws the guides over the image: red cross centers at the default endpoints.
    // start (-0.9, -0.33) -> (40, 200.82); end (0.9, -0.33) -> (760, 200.82); the vertical arm spans x-1..x+1.
    let cross = await pixel(40, 195);
    assert(cross.join() === '255,0,0,255', 'red cross arm at the default start endpoint (40,195): ' + cross);
    let crossEnd = await pixel(759, 195);
    assert(crossEnd.join() === '255,0,0,255', 'red cross arm at the default end endpoint (759,195): ' + crossEnd);
    let dark = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(0, 0, 160, 30).data;
        let count = 0;
        for (let i = 0; i < data.length; i += 4) {
            if (data[i] < 30 && data[i + 1] < 30 && data[i + 2] < 30 && data[i + 3] === 255) {
                count += 1;
            }
        }
        return count;
    });
    assert(dark > 20, 'the angle text is drawn in black at the top-left of the bounds (' + dark + ' dark pixels)');
    // Cancel: preview restored, no history entry.
    let historyBefore = await historyLength();
    await cancelDialog();
    assert((await historyLength()) === historyBefore, 'Cancel adds no history entry');
    assert((await changedCount(null)) === 0, 'Cancel restores the original pixels (guides removed)');

    // 3. Sloped horizon (right end lower), real drags, no selection.
    await forgetValues();
    await openDialog();
    // Points on the fixture line: doc (40, 264) and (760, 336).
    await dragEndpoint('start', ...thumb(full, 40, 264));
    await dragEndpoint('end', ...thumb(full, 760, 336));
    let readBack = await numbers();
    log('dragged values ' + JSON.stringify(readBack));
    assert(Math.abs(readBack[0] + 0.9) < 0.02 && Math.abs(readBack[1] + 0.12) < 0.03
        && Math.abs(readBack[2] - 0.9) < 0.02 && Math.abs(readBack[3] - 0.12) < 0.03,
        'the drags set the endpoints (and the number boxes follow): ' + readBack);
    // The vertical arm of the red cross at the start endpoint, 6 px above its center.
    let startX = (readBack[0] + 1) / 2 * 800;
    let startY = (readBack[1] + 1) / 2 * 600;
    let guideRed = await pixel(Math.floor(startX), Math.round(startY) - 6);
    assert(guideRed.join() === '255,0,0,255', 'guides follow the dragged start endpoint: ' + guideRed);
    await shot('horizon-guides');
    let horizon = await finish('horizon', null, full, 'horizon');
    assert(horizon.preview.checked > 1200 && horizon.preview.mismatches === 0,
        'the preview equals the derived counterclockwise rotation: ' + JSON.stringify(horizon.preview.first));
    assert(Math.abs(horizon.phi * 180 / Math.PI - 5.7106) < 0.3, 'derived leveling angle is about 5.71 degrees');
    // Explicit orientation samples: leveled horizon at y=300; unrotated it would be at y=330 at x=700.
    let afterRight = await pixel(700, 310);
    let afterLeft = await pixel(100, 290);
    assert(afterRight.join() === '40,160,60,255', 'right side: (700,310) is ground after leveling (it was sky): ' + afterRight);
    assert(afterLeft.join() === '100,150,255,255', 'left side: (100,290) is sky after leveling (it was ground): ' + afterLeft);
    assert((await pixel(0, 0))[3] === 0 || (await pixel(799, 0))[3] === 0, 'tiling off: an uncovered corner is transparent');
    // Cancel after the preview: nothing is kept.
    historyBefore = await historyLength();
    await cancelDialog();
    assert((await historyLength()) === historyBefore, 'Cancel after editing adds no history entry');
    assert((await changedCount(null)) === 0, 'Cancel after editing restores every pixel');
    // OK: a single undoable commit with the same pixels.
    await forgetValues();
    await openDialog();
    await dragEndpoint('start', ...thumb(full, 40, 264));
    await dragEndpoint('end', ...thumb(full, 760, 336));
    await setCheckbox('Show guidelines', false);
    let again = await numbers();
    assert(again.slice(0, 4).every((value, index) => Math.abs(value - readBack[index]) < 0.001),
        'the same drags give the same endpoints: ' + again);
    let added = await confirmDialog();
    assert(added === 1, 'OK adds exactly one history entry (got ' + added + ')');
    let committed = await compare({fixture: 'horizon', phi: horizon.phi, zoom: 1, tiling: false, preserve: false, rect: null});
    assert(committed.checked > 1200 && committed.mismatches === 0, 'committed pixels equal the derived rotation: '
        + JSON.stringify(committed.first));
    await undo();
    assert((await changedCount(null)) === 0, 'one Undo restores the original');

    // 4. Tilted plumb line (bottom end to the right), real drags.
    await fillFixture('plumb');
    await forgetValues();
    await openDialog();
    await dragEndpoint('start', ...thumb(full, 376, 60));
    await dragEndpoint('end', ...thumb(full, 424, 540));
    let plumb = await finish('plumb', null, full, 'plumb');
    assert(plumb.preview.checked > 1200 && plumb.preview.mismatches === 0,
        'the plumb preview equals the derived clockwise rotation: ' + JSON.stringify(plumb.preview.first));
    assert(Math.abs(plumb.phi * 180 / Math.PI + 5.7106) < 0.3, 'derived plumb angle is about -5.71 degrees (clockwise)');
    // red is left of the line. Leveled, the vertical edge is x=400: (380,50) red, (420,550) blue after;
    // before rotating the line was at x=375 near the top and x=425 near the bottom.
    assert((await pixel(390, 40)).join() === '220,40,40,255' && (await pixel(410, 40)).join() === '40,60,220,255',
        'top: (390,40) red, (410,40) blue (before: both red at the top)');
    assert((await pixel(390, 560)).join() === '220,40,40,255' && (await pixel(410, 560)).join() === '40,60,220,255',
        'bottom: (390,560) red, (410,560) blue (before: both blue at the bottom)');
    added = await confirmDialog();
    assert(added === 1, 'plumb OK adds one history entry');
    committed = await compare({fixture: 'plumb', phi: plumb.phi, zoom: 1, tiling: false, preserve: false, rect: null});
    assert(committed.mismatches === 0, 'committed plumb pixels equal the derived rotation: ' + JSON.stringify(committed.first));
    await undo();
    assert((await changedCount(null)) === 0, 'Undo restores the original (plumb)');

    // 5. Offset selection: endpoints are normalized into the selection bounds; outside nothing changes.
    await fillFixture('horizon');
    let S = {x: 200, y: 100, width: 400, height: 300};
    await setSelection(S);
    await forgetValues();
    state = await openDialog();
    assert(state.pickers.every(picker => picker.width === 200 && picker.height === 150), 'selection thumbnails are 200x150 (400x300 bounds)');
    // Guides: typed corner values map to the selection corners (200,100) and (600,400).
    await setNumber(0, -1);
    await setNumber(1, -1);
    await setNumber(2, 1);
    await setNumber(3, 1);
    await shot('selection-guides');
    assert((await pixel(200, 105)).join() === '255,0,0,255', 'start (-1,-1) maps to the selection top-left: red arm at (200,105)');
    assert((await pixel(599, 395)).join() === '255,0,0,255', 'end (1,1) maps to the selection bottom-right: red arm at (599,395)');
    assert((await changedCount(S)) === 0, 'guides stay inside the selection (nothing changed outside)');
    let darkInside = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let data = surface.context.getImageData(200, 100, 160, 30).data;
        let count = 0;
        for (let i = 0; i < data.length; i += 4) {
            if (data[i] < 30 && data[i + 1] < 30 && data[i + 2] < 30 && data[i + 3] === 255) {
                count += 1;
            }
        }
        return count;
    });
    assert(darkInside > 20, 'the angle text sits at the selection top-left (' + darkInside + ' dark pixels)');
    // Drag to points on the fixture line within the selection: (240, 284) and (560, 316).
    await dragEndpoint('start', ...thumb(S, 240, 284));
    await dragEndpoint('end', ...thumb(S, 560, 316));
    let selected = await finish('selection', S, S, 'horizon');
    assert(selected.preview.checked > 100 && selected.preview.mismatches === 0,
        'inside the selection the rotated layer, outside the original: ' + JSON.stringify(selected.preview.first));
    assert((await changedCount(S)) === 0, 'no pixel outside the selection changed');
    assert(selected.phi > 0.03 && selected.phi < 0.2, 'the selection-relative slope gives a counterclockwise angle');
    added = await confirmDialog();
    assert(added === 1, 'selection OK adds one history entry');
    assert((await changedCount(S)) === 0, 'committed: nothing outside the selection changed');
    committed = await compare({fixture: 'horizon', phi: selected.phi, zoom: 1, tiling: false, preserve: false, rect: S});
    assert(committed.mismatches === 0, 'committed selection pixels equal the derived result: ' + JSON.stringify(committed.first));
    await undo();
    assert((await changedCount(null)) === 0, 'Undo restores the original (selection)');
    await setSelection(null);

    // 6. Coincident endpoints: angle 0, so the layer is unchanged (zoom 1).
    await forgetValues();
    await openDialog();
    await setNumber(0, 0.25);
    await setNumber(1, -0.4);
    await setNumber(2, 0.25);
    await setNumber(3, -0.4);
    await shot('coincident-guides');
    await setCheckbox('Show guidelines', false);
    assert((await changedCount(null)) === 0, 'equal endpoints: the preview leaves every pixel as it was');
    added = await confirmDialog();
    assert(added === 1 && (await changedCount(null)) === 0, 'equal endpoints: one history entry, no pixel change');
    await undo();

    // 7. Reversed endpoints turn a horizon upside down as well (start -> end points left).
    await forgetValues();
    await openDialog();
    await dragEndpoint('start', ...thumb(full, 760, 336));
    await dragEndpoint('end', ...thumb(full, 40, 264));
    let reversed = await finish('reversed', null, full, 'horizon');
    assert(Math.abs(Math.abs(reversed.phi * 180 / Math.PI) - 174.29) < 0.4 || Math.abs(reversed.phi * 180 / Math.PI - 185.71) < 0.4
        || Math.abs(reversed.phi * 180 / Math.PI + 174.29) < 0.4, 'derived angle is the leveling angle plus a half turn');
    assert(reversed.preview.checked > 1200 && reversed.preview.mismatches === 0,
        'swapped endpoints: the preview equals the derived half-turn result: ' + JSON.stringify(reversed.preview.first));
    await cancelDialog();
    assert((await changedCount(null)) === 0, 'Cancel restores the original (reversed)');

    // 8. Zoom, Tiling, Preserve background (guidelines off enables them).
    await forgetValues();
    await openDialog();
    await dragEndpoint('start', ...thumb(full, 40, 264));
    await dragEndpoint('end', ...thumb(full, 760, 336));
    await setCheckbox('Show guidelines', false);
    state = await readDialog();
    assert(state.numbers[0].disabled && state.numbers[3].disabled && !state.numbers[4].disabled
        && !state.checkboxes[1].disabled && !state.checkboxes[2].disabled,
        'guidelines off: endpoints read-only; zoom, tiling and preserve editable');
    let values = await numbers();
    let phi = derivePhi(values, full);
    await setCheckbox('Tiling', true);
    let tiled = await compare({fixture: 'horizon', phi, zoom: 1, tiling: true, preserve: false, rect: null});
    log('tiling ' + JSON.stringify(tiled));
    assert(tiled.mismatches === 0 && !('transparent' in tiled.tally), 'tiling on: corners are filled by repeats, no transparency: '
        + JSON.stringify(tiled.first));
    for (let [x, y] of [[0, 0], [799, 0], [0, 599], [799, 599]]) {
        assert((await pixel(x, y))[3] === 255, 'tiling on: corner (' + x + ',' + y + ') is opaque');
    }
    await shot('tiling');
    await setCheckbox('Tiling', false);
    await setCheckbox('Preserve background', true);
    let preserved = await compare({fixture: 'horizon', phi, zoom: 1, tiling: false, preserve: true, rect: null});
    log('preserve ' + JSON.stringify(preserved));
    assert(preserved.mismatches === 0 && !('transparent' in preserved.tally),
        'preserve background: uncovered corners keep the original: ' + JSON.stringify(preserved.first));
    for (let [x, y] of [[0, 0], [799, 0], [0, 599], [799, 599]]) {
        assert((await pixel(x, y))[3] === 255, 'preserve: corner (' + x + ',' + y + ') is opaque');
    }
    await shot('preserve');
    await setCheckbox('Preserve background', false);
    await setNumber(4, 2);
    let zoomed = await compare({fixture: 'horizon', phi, zoom: 2, tiling: false, preserve: false, rect: null});
    log('zoom 2 ' + JSON.stringify(zoomed));
    assert(zoomed.checked > 300 && zoomed.mismatches === 0, 'zoom 2 enlarges about the center: ' + JSON.stringify(zoomed.first));
    await shot('zoom');
    added = await confirmDialog();
    assert(added === 1, 'zoom OK adds one history entry');
    committed = await compare({fixture: 'horizon', phi, zoom: 2, tiling: false, preserve: false, rect: null});
    assert(committed.mismatches === 0, 'committed zoom 2 equals the derived result: ' + JSON.stringify(committed.first));
    await undo();
    assert((await changedCount(null)) === 0, 'Undo restores the original (zoom)');

    // 9. Guidelines left on at OK commit the guides (as the plugin does): one history entry, red cross present.
    await forgetValues();
    await openDialog();
    added = await confirmDialog();
    assert(added === 1, 'OK with guidelines on adds one history entry');
    assert((await pixel(40, 195)).join() === '255,0,0,255', 'the guides are part of the committed pixels');
    await undo();
    assert((await changedCount(null)) === 0, 'one Undo removes the committed guides');
    await forgetValues();
    log('done, history length ' + (await historyLength()));
};
