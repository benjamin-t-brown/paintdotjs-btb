// bb-polygon-stars-001: Effects > Render > Polygon / Stars (after BoltBait's Polygon / Stars plugin).
// Level: real mouse clicks on Effects, the Render submenu, the entry, the Anti-Aliased checkbox and
// OK / Cancel; number inputs are filled with page.fill (fires input events). The native color picker
// cannot be driven by clicks, so the color is set by assigning the input value and dispatching an
// input event. Pixels, history and selections go through the app API (page.evaluate).
// The expected geometry is derived here from the plugin's rule (center = whole-pixel half of the
// selection bounds, radius = smaller half extent * Size, vertex i at 360 / n * i - Angle degrees,
// skip = trunc((n - 0.5) / 2 * depth) + 1 lowered when it reaches (n - 0.5) / 2), independent of
// the production code.
module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    log('document ' + size.width + 'x' + size.height);
    assert(size.width >= 400 && size.height >= 300, 'blank document is large enough for the probe');

    // Opaque image whose channels all stay in 120..219, so pure red (255,0,0) never occurs naturally.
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
        await page.waitForFunction(() => document.getElementById('menu.effects.polygonStarsEffect') !== null,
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
            numbers: Array.from(content.querySelectorAll('input[type=number]')).map(input => ({
                value: input.value, min: input.min, max: input.max, step: input.step,
                label: input.closest('.effect-config-row').querySelector('label').textContent.trim()
            })),
            colors: Array.from(content.querySelectorAll('input[type=color]')).map(input => input.value),
            checkboxes: Array.from(content.querySelectorAll('input[type=checkbox]')).map(input => ({
                checked: input.checked, label: input.parentElement.textContent.trim()
            }))
        };
    });
    let openDialog = async () => {
        await openRenderMenu();
        await click('[id="menu.effects.polygonStarsEffect"]');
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
    let setColor = value => app(value => {
        let input = document.querySelector('.effect-config-content input[type=color]');
        input.value = value;
        input.dispatchEvent(new Event('input', {bubbles: true}));
    }, value);

    // The dialog remembers the last used values, so every run sets all controls; the checkbox is
    // clicked (real input) only when it differs from the wanted state.
    let configure = async cfg => {
        await setNumber(0, cfg.vertices);
        await setNumber(1, cfg.depth);
        await setNumber(2, cfg.size);
        await setNumber(3, cfg.angle);
        await setNumber(4, cfg.lineWidth);
        await setColor('#ff0000');
        let checked = await app(() => document.querySelector('.effect-config-content input[type=checkbox]').checked);
        if (checked !== cfg.antiAlias) {
            await click('.effect-config-content input[type=checkbox]');
        }
        await page.waitForTimeout(150);
        let state = await readDialog();
        assert(state.checkboxes[0].checked === cfg.antiAlias, 'Anti-Aliased is ' + cfg.antiAlias);
        let wanted = [cfg.vertices, cfg.depth, cfg.size, cfg.angle, cfg.lineWidth].join('|');
        assert(state.numbers.map(number => number.value).join('|') === wanted, 'dialog shows ' + wanted);
    };

    // Independent geometry from the plugin's rule.
    let geometry = (rect, vertices, depth, sizeFactor, angle) => {
        let cx = Math.trunc(rect.width / 2) + rect.x;
        let cy = Math.trunc(rect.height / 2) + rect.y;
        let radius = Math.min(cx - rect.x, cy - rect.y) * sizeFactor;
        let limit = (vertices - 0.5) / 2;
        let skip = Math.trunc(limit * depth) + 1;
        if (skip >= limit) {
            skip -= 1;
        }
        let at = index => {
            let theta = (360 / vertices * index - angle) * Math.PI / 180;
            return {x: cx + radius * Math.cos(theta), y: cy + radius * Math.sin(theta)};
        };
        let points = [];
        let segments = [];
        for (let i = 0; i < vertices; ++i) {
            points.push(at(i));
            segments.push([at(i), at(i + skip)]);
        }
        return {cx, cy, radius, skip, points, segments};
    };
    let isRed = value => value[0] === 255 && value[1] === 0 && value[2] === 0 && value[3] === 255;
    // True when a pixel of the 3x3 neighborhood of the point is pure red.
    let redNear = async point => {
        let x = Math.floor(point.x);
        let y = Math.floor(point.y);
        for (let dy = -1; dy <= 1; ++dy) {
            for (let dx = -1; dx <= 1; ++dx) {
                if (isRed(await pixel(x + dx, y + dy))) {
                    return true;
                }
            }
        }
        return false;
    };
    let middle = (a, b) => ({x: (a.x + b.x) / 2, y: (a.y + b.y) / 2});

    // Every pixel against the aliased capsule rule (center within half the width of a segment).
    let compareAliased = cfg => app(cfg => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let data = surface.context.getImageData(0, 0, width, height).data;
        let wrong = 0;
        let red = 0;
        let first = null;
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let inside = false;
                let px = x + 0.5;
                let py = y + 0.5;
                for (let [a, b] of cfg.segments) {
                    let ex = b.x - a.x;
                    let ey = b.y - a.y;
                    let t = Math.max(0, Math.min(1, ((px - a.x) * ex + (py - a.y) * ey) / (ex * ex + ey * ey)));
                    let nearestX = a.x + t * ex;
                    let nearestY = a.y + t * ey;
                    if ((px - nearestX) ** 2 + (py - nearestY) ** 2 <= (cfg.lineWidth / 2) ** 2) {
                        inside = true;
                        break;
                    }
                }
                let offset = (y * width + x) * 4;
                let expected = inside ? [255, 0, 0, 255]
                    : Array.from(window.__orig.slice(offset, offset + 4));
                if (inside) {
                    red += 1;
                }
                let got = Array.from(data.slice(offset, offset + 4));
                if (got.join() !== expected.join()) {
                    wrong += 1;
                    if (first === null) {
                        first = {x, y, got, expected};
                    }
                }
            }
        }
        return {wrong, red, first};
    }, cfg);

    // 1. Menu: Polygon / Stars sits in Effects > Render with the prepared icon.
    await openRenderMenu();
    let entries = await app(() => {
        let entry = document.getElementById('menu.effects.polygonStarsEffect');
        return Array.from(entry.parentElement.children).map(child => ({
            id: child.id,
            text: (child.querySelector('.text') || child).textContent.trim()
        }));
    });
    let texts = entries.map(entry => entry.text);
    log('Render submenu: ' + texts.join(' | '));
    assert(texts.includes('Polygon / Stars'), 'Effects > Render lists Polygon / Stars');
    assert(texts.includes('Clouds') && texts.includes('Grid / Checkerboard')
        && texts.includes('Julia Fractal') && texts.includes('Mandelbrot Fractal'),
    'the other Render entries are still listed');
    let icon = await app(() => {
        let image = document.getElementById('menu.effects.polygonStarsEffect').querySelector('img.icon');
        return {src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0};
    });
    assert(icon.src.endsWith('bb_polygon_stars_effect.png') && icon.loaded, 'the menu icon loads (' + icon.src + ')');
    await shot('render-submenu');
    await closeMenus();

    // 2. Dialog layout and defaults, from the real dialog.
    let dialog = await openDialog();
    log('dialog: ' + JSON.stringify(dialog));
    assert(dialog.title === 'Polygon / Stars', 'the dialog title is the effect name');
    let labels = dialog.numbers.map(number => number.label).join('|');
    assert(labels === 'Vertices|Star depth|Size/Orientation|Angle|Line width',
        'controls are Vertices, Star depth, Size/Orientation, Angle, Line width (got ' + labels + ')');
    let [vertexInput, depthInput, sizeInput, angleInput, widthInput] = dialog.numbers;
    assert(vertexInput.value === '5' && vertexInput.min === '3' && vertexInput.max === '100', 'Vertices is 3..100, default 5');
    assert(depthInput.value === '0' && depthInput.min === '0' && depthInput.max === '1' && depthInput.step === '0.01',
        'Star depth is 0..1, default 0');
    assert(sizeInput.value === '0.9' && sizeInput.min === '0.01' && sizeInput.max === '1', 'Size/Orientation is 0.01..1, default 0.9');
    assert(angleInput.value === '90' && angleInput.min === '-180' && angleInput.max === '180', 'Angle is -180..180, default 90');
    assert(widthInput.value === '2' && widthInput.min === '1' && widthInput.max === '100', 'Line width is 1..100, default 2');
    assert(dialog.colors.length === 1, 'there is one color control');
    assert(dialog.checkboxes.length === 1 && dialog.checkboxes[0].label === 'Anti-Aliased' && dialog.checkboxes[0].checked,
        'Anti-Aliased is present and checked by default');
    await shot('dialog-defaults');

    // Cancel after changing values: pixels and history unchanged.
    await setNumber(0, 8);
    await setColor('#ff0000');
    await page.waitForTimeout(150);
    let before = await historyLength();
    await click('.effect-config-footer button[type=button]');
    await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    assert((await changedCount()) === 0, 'Cancel restores the original pixels');

    // 3. Whole image, aliased, width 3, hexagon (vertices 6, depth 0, size 0.9, angle 90), red.
    let whole = {x: 0, y: 0, width: size.width, height: size.height};
    dialog = await openDialog();
    await configure({vertices: 6, depth: 0, size: 0.9, angle: 90, lineWidth: 3, antiAlias: false});
    await shot('dialog-hexagon');
    let added = await confirmDialog();
    assert(added === 1, 'Polygon / Stars adds exactly one history entry (got ' + added + ')');
    let hexagon = geometry(whole, 6, 0, 0.9, 90);
    log('hexagon: center ' + hexagon.cx + ',' + hexagon.cy + ' radius ' + hexagon.radius + ' skip ' + hexagon.skip);
    assert(hexagon.skip === 1, 'derived skip for depth 0 is 1');
    let result = await compareAliased({segments: hexagon.segments, lineWidth: 3});
    log('hexagon full compare: ' + JSON.stringify(result));
    assert(result.wrong === 0, 'aliased hexagon matches the capsule rule on every pixel (wrong: ' + result.wrong
        + ', first: ' + JSON.stringify(result.first) + ')');
    assert(result.red > 1000, 'the hexagon outline is drawn (' + result.red + ' red pixels)');
    // Orientation: vertex 0 straight up (Angle 90), so the top vertex is at (cx, cy - radius).
    assert(Math.abs(hexagon.points[0].x - hexagon.cx) < 1e-9 && hexagon.points[0].y < hexagon.cy, 'derived vertex 0 is straight up');
    assert(isRed(await pixel(hexagon.cx, Math.floor(hexagon.points[0].y) + 1)), 'the top vertex pixel is red');
    for (let i = 0; i < 6; ++i) {
        assert(await redNear(hexagon.points[i]), 'vertex ' + i + ' is on the outline');
        assert(await redNear(middle(hexagon.points[i], hexagon.points[(i + 1) % 6])), 'edge ' + i + ' to ' + ((i + 1) % 6) + ' is drawn');
        assert(!(await redNear(middle(hexagon.points[i], hexagon.points[(i + 2) % 6]))), 'chord ' + i + ' to ' + ((i + 2) % 6) + ' is not drawn');
    }
    // Fill: the outline is hollow, so the center keeps the source.
    assert((await pixel(hexagon.cx, hexagon.cy)).join() === (await original(hexagon.cx, hexagon.cy)).join(), 'the hexagon center is not filled');
    await shot('hexagon');
    await undo();
    assert((await changedCount()) === 0, 'undo restores the original pixels');
    await redo();
    result = await compareAliased({segments: hexagon.segments, lineWidth: 3});
    assert(result.wrong === 0, 'redo reapplies the hexagon');
    await undo();

    // 4. Whole image, anti-aliased (default checkbox), star: 5 vertices, depth 1, angle 0, size 0.8, width 4.
    dialog = await openDialog();
    await configure({vertices: 5, depth: 1, size: 0.8, angle: 0, lineWidth: 4, antiAlias: true});
    await shot('dialog-star');
    added = await confirmDialog();
    assert(added === 1, 'the star adds exactly one history entry (got ' + added + ')');
    let star = geometry(whole, 5, 1, 0.8, 0);
    assert(star.skip === 2, 'derived skip for 5 vertices at depth 1 is 2 (pentagram)');
    assert(star.points[0].y === star.cy && star.points[0].x > star.cx, 'derived vertex 0 is to the right for Angle 0');
    let soft = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let data = surface.context.getImageData(0, 0, width, height).data;
        let solid = 0;
        let partial = 0;
        for (let offset = 0; offset < data.length; offset += 4) {
            if (data[offset] === 255 && data[offset + 1] === 0 && data[offset + 2] === 0) {
                solid += 1;
            } else if (data[offset] !== window.__orig[offset] || data[offset + 1] !== window.__orig[offset + 1]
                || data[offset + 2] !== window.__orig[offset + 2]) {
                partial += 1;
            }
        }
        return {solid, partial};
    });
    log('star: ' + JSON.stringify(soft));
    assert(soft.solid > 500, 'the star has solid stroke pixels (' + soft.solid + ')');
    assert(soft.partial > 200, 'anti-aliasing produces blended edge pixels (' + soft.partial + ')');
    for (let i = 0; i < 5; ++i) {
        assert(await redNear(star.points[i]), 'star vertex ' + i + ' is on the stroke');
        assert(await redNear(middle(star.points[i], star.points[(i + 2) % 5])), 'star line ' + i + ' to ' + ((i + 2) % 5) + ' is drawn');
        assert(!(await redNear(middle(star.points[i], star.points[(i + 1) % 5]))), 'pentagon edge ' + i + ' to ' + ((i + 1) % 5) + ' is not drawn');
    }
    // Far from every stroke (more than the half width plus a pixel of anti-aliasing): unchanged.
    for (let [x, y] of [[0, 0], [size.width - 1, size.height - 1], [star.cx, star.cy], [star.cx, 5]]) {
        assert((await pixel(x, y)).join() === (await original(x, y)).join(), 'pixel (' + x + ',' + y + ') away from the stroke is unchanged');
    }
    await shot('star-antialiased');
    await undo();
    assert((await changedCount()) === 0, 'undo restores the original pixels after the star');

    // 5. Offset selection, 1 pixel aliased line (the plugin's DrawThinLine), pentagram, defaults for
    // angle. Everything is framed by the 201x119 rectangle: center (153, 100), radius min(100, 59) * 0.9.
    let rect = {x: 53, y: 41, width: 201, height: 119};
    await setSelection(rect);
    dialog = await openDialog();
    await configure({vertices: 5, depth: 1, size: 0.9, angle: 90, lineWidth: 1, antiAlias: false});
    await shot('dialog-selection');
    added = await confirmDialog();
    assert(added === 1, 'Polygon / Stars in a selection adds exactly one history entry (got ' + added + ')');
    let framed = geometry(rect, 5, 1, 0.9, 90);
    log('selection: center ' + framed.cx + ',' + framed.cy + ' radius ' + framed.radius.toFixed(2));
    assert(framed.cx === 153 && framed.cy === 100, 'derived center is the selection bounds center');
    let changed = await changedCount();
    log('selection changed pixels: ' + changed);
    assert(changed > 100 && changed < 1000, 'the thin star changed a plausible number of pixels (' + changed + ')');
    for (let i = 0; i < 5; ++i) {
        assert(await redNear(framed.points[i]), 'selection star vertex ' + i + ' is on the line');
        assert(await redNear(middle(framed.points[i], framed.points[(i + 2) % 5])), 'selection star line ' + i + ' is drawn');
        assert(!(await redNear(middle(framed.points[i], framed.points[(i + 1) % 5]))), 'selection pentagon edge ' + i + ' is not drawn');
    }
    // Vertex 0 is straight above the framed center, at (153, 46.9); the plugin's DrawThinLine starts
    // at the truncated vertex, pixel (153, 46), inside the rectangle.
    assert(isRed(await pixel(153, 46)), 'the top vertex of the offset star is the pixel (153, 46)');
    // Selection boundary: every changed pixel lies inside [53, 254) x [41, 160).
    let outside = await app(rect => {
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
    assert(outside === 0, 'no pixel outside the selection changed (' + outside + ')');
    for (let [x, y] of [[52, 41], [254, 100], [100, 40], [100, 160], [0, 0], [size.width - 1, size.height - 1]]) {
        assert((await pixel(x, y)).join() === (await original(x, y)).join(), 'pixel (' + x + ',' + y + ') outside the selection is unchanged');
    }
    await shot('selection');
    await undo();
    assert((await changedCount()) === 0, 'undo restores the original pixels after the selection star');
    await setSelection(null);

    log('history length ' + (await historyLength()));
};
