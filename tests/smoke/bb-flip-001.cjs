// bb-flip-001: Effects > Flip Horizontal / Flip Vertical (after BoltBait's Flip plugin).
// Level: real menu clicks and selection/move drags; pixels and history are checked through the app API.
module.exports = async ({page, app, shot, assert, log}) => {
    // Asymmetric RGBA image: every pixel depends on both x and y, so a wrong mirror axis, an
    // off-by-one about the bounds or a transpose all change pixels.
    let size = await app(() => {
        let workspace = window.app.getActiveDocumentWorkspace();
        let surface = workspace.getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let image = new ImageData(width, height);
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let offset = (y * width + x) * 4;
                image.data[offset] = (x * 31 + y * 17) & 255;
                image.data[offset + 1] = ((x * 7) ^ (y * 5)) & 255;
                image.data[offset + 2] = (x * 3 + y * 29) & 255;
                image.data[offset + 3] = 255;
            }
        }
        surface.context.putImageData(image, 0, 0);
        workspace.getActiveLayer().invalidate();
        window.__orig = new Uint8ClampedArray(image.data);
        return {width, height};
    });
    log('document ' + size.width + 'x' + size.height);
    assert(size.width >= 400 && size.height >= 300, 'blank document is large enough for the probe');

    let historyLength = () => app(() => window.app.getActiveDocumentWorkspace().getHistory().getUndoStack().length);

    // Opens Effects with a real click and returns the menu entry texts in DOM order.
    let openEffectsMenu = async () => {
        let box = await page.evaluate(() => {
            let rect = document.getElementById('menu.effects').getBoundingClientRect();
            return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
        });
        await page.mouse.click(box.x, box.y);
        await page.waitForFunction(() => document.getElementById('menu.effects.flipHorizontalEffect') !== null,
            null, {timeout: 5000});
    };

    let menuEntries = () => app(() => {
        let flip = document.getElementById('menu.effects.flipHorizontalEffect');
        return Array.from(flip.parentElement.children).map(child => ({
            id: child.id,
            text: (child.querySelector('.text') || child).textContent.trim(),
            top: child.getBoundingClientRect().top
        }));
    });

    // Real click path: open Effects, click the entry, wait for the one history entry.
    let applyFromMenu = async id => {
        let before = await historyLength();
        await openEffectsMenu();
        let box = await page.evaluate(entryId => {
            let rect = document.getElementById(entryId).getBoundingClientRect();
            return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
        }, 'menu.effects.' + id);
        await page.mouse.click(box.x, box.y);
        await page.waitForFunction(count => window.app.getActiveDocumentWorkspace().getHistory()
            .getUndoStack().length > count, before, {timeout: 10000});
        await page.waitForTimeout(100);
        return (await historyLength()) - before;
    };

    // Compares the layer with the saved original. mode: 'h' or 'v'; rect: null (whole image) or
    // {x, y, width, height}. Returns the number of wrong pixels inside and outside the rectangle.
    let compare = (mode, rect) => app(({mode, rect}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let data = surface.context.getImageData(0, 0, width, height).data;
        let original = window.__orig;
        let bounds = rect || {x: 0, y: 0, width, height};
        let wrongInside = 0;
        let wrongOutside = 0;
        let changed = 0;
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let inside = x >= bounds.x && x < bounds.x + bounds.width
                    && y >= bounds.y && y < bounds.y + bounds.height;
                let sourceX = x;
                let sourceY = y;
                if (inside && mode === 'h') {
                    sourceX = bounds.x + bounds.width - 1 - (x - bounds.x);
                } else if (inside && mode === 'v') {
                    sourceY = bounds.y + bounds.height - 1 - (y - bounds.y);
                } else if (mode === 'none') {
                    inside = true;
                }
                let offset = (y * width + x) * 4;
                let expected = (sourceY * width + sourceX) * 4;
                let same = true;
                for (let channel = 0; channel < 4; ++channel) {
                    if (data[offset + channel] !== original[expected + channel]) {
                        same = false;
                    }
                    if (data[offset + channel] !== original[offset + channel]) {
                        changed += inside ? 0 : 1;
                    }
                }
                if (!same) {
                    if (inside) {
                        wrongInside += 1;
                    } else {
                        wrongOutside += 1;
                    }
                }
            }
        }
        return {wrongInside, wrongOutside, changedOutside: changed};
    }, {mode, rect});

    let undo = () => app(() => window.app.getActiveDocumentWorkspace().getHistory().stepBackward());
    let redo = () => app(() => window.app.getActiveDocumentWorkspace().getHistory().stepForward());
    let selectionBounds = () => app(() => {
        let bounds = window.app.getActiveDocumentWorkspace().getSelection().getBounds();
        return {x: bounds.getX(), y: bounds.getY(), width: bounds.getWidth(), height: bounds.getHeight()};
    });
    let drag = async (toolType, start, end) => {
        let points = await app(({toolType, start, end}) => {
            window.app.setActiveToolFromType(ToolType[toolType]);
            let workspace = window.app.getActiveDocumentWorkspace();
            let editor = document.getElementById('editor').getBoundingClientRect();
            return [start, end].map(([x, y]) => {
                let point = workspace.toScreenPosition(new Point(x, y));
                return {x: point.x + editor.left, y: point.y + editor.top};
            });
        }, {toolType, start, end});
        await page.mouse.move(points[0].x, points[0].y);
        await page.mouse.down();
        await page.mouse.move(points[1].x, points[1].y, {steps: 12});
        if (toolType === 'RECTANGLE_SELECT') {
            await page.waitForFunction(() => {
                let tool = window.app.getActiveTool();
                return tool.tracking && Date.now() - tool.startTime > 50;
            });
        }
        await page.mouse.up();
    };
    // 1. Menu layout: the two entries sit at the root, after every submenu, behind a separator.
    await openEffectsMenu();
    let entries = await menuEntries();
    log('menu: ' + entries.map(entry => entry.text || ('[' + entry.id + ']')).join(' | '));
    let texts = entries.map(entry => entry.text);
    let horizontal = texts.indexOf('Flip Horizontal');
    let vertical = texts.indexOf('Flip Vertical');
    assert(horizontal !== -1 && vertical !== -1, 'Effects lists Flip Horizontal and Flip Vertical');
    assert(horizontal < vertical, 'Flip Horizontal is listed before Flip Vertical');
    for (let submenu of ['Artistic', 'Distort', 'Noise', 'Render', 'Stylize']) {
        let index = texts.indexOf(submenu);
        assert(index !== -1 && index < horizontal, 'submenu ' + submenu + ' is listed before the flip entries');
    }
    assert(horizontal > 0 && entries[horizontal - 1].text === '' && !entries[horizontal - 1].id.startsWith('menu.effects.'),
        'a separator precedes the root entries');
    assert(vertical === entries.length - 1, 'no entry follows Flip Vertical (nothing but built-ins at the root)');
    let icons = await app(() => ['flipHorizontalEffect', 'flipVerticalEffect'].map(id => {
        let image = document.getElementById('menu.effects.' + id).querySelector('img.icon');
        return {src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0};
    }));
    log('icons: ' + JSON.stringify(icons));
    assert(icons[0].src.endsWith('flip_horizontal_effect.png') && icons[0].loaded, 'Flip Horizontal icon loads');
    assert(icons[1].src.endsWith('flip_vertical_effect.png') && icons[1].loaded, 'Flip Vertical icon loads');
    await shot('effects-menu-root-entries');
    await page.keyboard.press('Escape');
    await page.mouse.click(5, 400);
    await page.waitForTimeout(150);

    // 2. Whole image (no selection), through real menu clicks.
    for (let [mode, id] of [['h', 'flipHorizontalEffect'], ['v', 'flipVerticalEffect']]) {
        let added = await applyFromMenu(id);
        assert(added === 1, id + ' without a selection adds exactly one history entry (got ' + added + ')');
        let result = await compare(mode, null);
        log(id + ' full image: ' + JSON.stringify(result));
        assert(result.wrongInside === 0, id + ' mirrors every pixel of the image (wrong: ' + result.wrongInside + ')');
        await shot(id + '-full-image');
        await undo();
        result = await compare('none', null);
        assert(result.wrongInside === 0, 'undo restores the original image after ' + id);
        await redo();
        result = await compare(mode, null);
        assert(result.wrongInside === 0, 'redo reapplies ' + id);
        await undo();
    }

    // 3. Rectangular selection with odd width and height, away from the image center.
    let rect = {x: 101, y: 53, width: 211, height: 97};
    await drag('RECTANGLE_SELECT', [rect.x + 0.5, rect.y + 0.5],
        [rect.x + rect.width - 0.5, rect.y + rect.height - 0.5]);
    let bounds = await selectionBounds();
    assert(Object.keys(rect).every(key => bounds[key] === rect[key]),
        'Rectangle Select commits the dragged bounds (got ' + JSON.stringify(bounds) + ')');
    for (let [mode, id] of [['h', 'flipHorizontalEffect'], ['v', 'flipVerticalEffect']]) {
        let added = await applyFromMenu(id);
        assert(added === 1, id + ' with a selection adds exactly one history entry (got ' + added + ')');
        let result = await compare(mode, rect);
        log(id + ' selection: ' + JSON.stringify(result));
        assert(result.wrongInside === 0, id + ' mirrors the selection about its own bounds (wrong: ' + result.wrongInside + ')');
        assert(result.wrongOutside === 0 && result.changedOutside === 0,
            id + ' leaves pixels outside the selection unchanged (changed: ' + result.changedOutside + ')');
        await shot(id + '-selection');
        await undo();
        result = await compare('none', null);
        assert(result.wrongInside === 0, 'undo restores the original image after selection ' + id);
    }

    // 4. Flipping twice returns the original pixels (two history entries).
    let start = await historyLength();
    await applyFromMenu('flipHorizontalEffect');
    await applyFromMenu('flipHorizontalEffect');
    assert((await historyLength()) - start === 2, 'two applies add two history entries');
    let twice = await compare('none', null);
    assert(twice.wrongInside === 0, 'Flip Horizontal twice restores the original (selection active)');

    // 5. A pending move must commit before the layer is read for the flip.
    await drag('MOVE', [rect.x + 50, rect.y + 35], [rect.x + 80, rect.y + 35]);
    let floating = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        window.__orig = surface.context.getImageData(0, 0, surface.getWidth(), surface.getHeight()).data;
        return window.app.getActiveTool().context.lifted;
    });
    let moved = await selectionBounds();
    assert(floating && moved.x === rect.x + 30, 'the dragged pixels are still floating at their new position');
    let added = await applyFromMenu('flipHorizontalEffect');
    assert(added === 2, 'the pending move and the flip each get a history entry');
    let flipped = await compare('h', moved);
    assert(flipped.wrongInside === 0 && flipped.wrongOutside === 0,
        'Flip Horizontal mirrors the moved selection without changing its surroundings: ' + JSON.stringify(flipped));
    await app(() => window.app.setActiveToolFromType(ToolType.RECTANGLE_SELECT));
    let afterSwitch = await compare('h', moved);
    assert(afterSwitch.wrongInside === 0 && afterSwitch.wrongOutside === 0,
        'switching tools preserves the flipped result');
    await undo();
    assert((await compare('none', null)).wrongInside === 0, 'undo restores the moved pixels before the flip');
    await redo();
    assert((await compare('h', moved)).wrongInside === 0, 'redo applies the flip to the moved pixels');

    // 6. The effect is repeatable from the menu (Repeat entry appears once an effect has run).
    await openEffectsMenu();
    let repeat = await menuEntries();
    assert(repeat.some(entry => entry.id === 'menu.effects.repeat'), 'Effects shows Repeat after a flip ran');
    await page.keyboard.press('Escape');
};
