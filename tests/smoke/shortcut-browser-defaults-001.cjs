// shortcut-browser-defaults-001: application-owned keyboard shortcuts must run once and cancel the
// browser default, while native editing keeps working in text controls, dialogs and the Text tool.
//
// LEVEL: this runs in Electron (Chromium) serving the WEB build. It is web-mode coverage only. It is
// not a real browser (no tab/window chrome, no browser-reserved shortcuts) and not the packaged
// desktop app. Real key presses go through page.keyboard; cancellation is read from the keydown
// events themselves (event.defaultPrevented). IME composition and AltGraph are SYNTHETIC events
// (dispatchEvent), because Playwright cannot drive an IME or a physical AltGr key.
// Action bodies of the matrix are stubbed (counted, not run) so Open/Print/Close cannot open native
// dialogs; Select All, New and the dialog tests run the real code.
const fs = require('node:fs');
const path = require('node:path');

module.exports = async ({page, app, shot, assert, log}) => {
    let outDir = path.resolve(__dirname, '../../build/shortcut-browser-defaults-001');
    fs.mkdirSync(outDir, {recursive: true});

    let isMac = await app(() => Platform.isMac());
    let MOD = isMac ? 'Meta' : 'Control';
    log('platform mac=' + isMac + ' command modifier=' + MOD);

    // Records every keydown (capture phase on window, so Text tool stopPropagation cannot hide it).
    await app(() => {
        window.__events = [];
        window.addEventListener('keydown', event => window.__events.push(event), true);
    });
    let resetEvents = () => app(() => {
        window.__events = [];
    });
    let lastEvent = key => app(key => {
        let matching = window.__events.filter(event => event.key.toLowerCase() === key.toLowerCase());
        let event = matching[matching.length - 1];
        return event === undefined ? null
            : {key: event.key, defaultPrevented: event.defaultPrevented, count: matching.length};
    }, key);
    let historyLength = () => app(() => window.app.getActiveDocumentWorkspace().getHistory().getUndoStack().length);
    let selectionState = () => app(() => {
        let selection = window.app.getActiveDocumentWorkspace().getSelection();
        if (selection.isEmpty()) {
            return {empty: true};
        }
        let bounds = selection.getBounds();
        let documentBounds = window.app.getActiveDocumentWorkspace().getDocument().getBounds();
        return {
            empty: false,
            full: bounds.x === documentBounds.x && bounds.y === documentBounds.y
                && bounds.width === documentBounds.width && bounds.height === documentBounds.height
        };
    });
    let pageSelection = () => app(() => {
        let selection = window.getSelection();
        return {collapsed: selection.isCollapsed, text: selection.toString()};
    });
    let clearPageSelection = () => app(() => window.getSelection().removeAllRanges());
    let deselect = () => app(() => {
        window.app.getActiveDocumentWorkspace().getSelection().reset();
    });
    let center = async selector => page.evaluate(selector => {
        let rect = document.querySelector(selector).getBoundingClientRect();
        return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
    }, selector);
    // Pan tool: clicking the canvas focuses it without drawing or adding history.
    let clickCanvas = async () => {
        await app(() => window.app.setActiveToolFromType(ToolType.PAN));
        let box = await page.evaluate(() => {
            let rect = window.app.view.getBoundingClientRect();
            return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
        });
        await page.mouse.click(box.x, box.y);
    };
    let press = async combo => {
        await resetEvents();
        await page.keyboard.press(combo);
        await page.waitForTimeout(30);
    };

    // Playwright key combination for an inventory entry.
    let toKeyName = entry => {
        let names = {'+': 'Equal', '-': 'Minus', ' ': 'Space', '[': 'BracketLeft', ']': 'BracketRight'};
        let key = names[entry.key] || (entry.key.length === 1 ? entry.key.toLowerCase() : entry.key);
        let parts = [];
        if (entry.ctrl) {
            parts.push('Control');
        }
        if (entry.meta) {
            parts.push('Meta');
        }
        if (entry.alt) {
            parts.push('Alt');
        }
        if (entry.shift || entry.key === '+') {
            parts.push('Shift');
        }
        parts.push(key);
        return parts.join('+');
    };

    // 0. Inventory of every registered binding (defaults and user overrides) ------------------------
    let inventory = await app(() => ActionRegistry.getActionList().map(action => ({
        id: action.getActionId(),
        tool: action instanceof ToolAction,
        shortcut: action.getShortcutKey().toString(),
        key: action.getShortcutKey().getKey(),
        ctrl: action.getShortcutKey().isCtrl(),
        meta: action.getShortcutKey().isMeta(),
        alt: action.getShortcutKey().isAlt(),
        shift: action.getShortcutKey().isShift(),
        isDefault: action.getShortcutKey().equals(action.getDefaultShortcutKey())
    })).filter(entry => entry.key !== null));
    // Browser-colliding: command-modified single keys, command-modified navigation and the F-keys.
    let collides = entry => {
        let command = entry.ctrl || entry.meta;
        if (/^F([1-9]|1[0-2])$/.test(entry.key)) {
            return 'function key (F1 help, F3 find, F5 reload, F6 focus, F7 caret, F11 fullscreen, F12 devtools)';
        }
        if (command && /^[A-Z0-9]$/.test(entry.key)) {
            return 'browser command key';
        }
        if (command && ['+', '-', '=', '0', 'Tab', 'PageUp', 'PageDown', 'Home', 'End', 'ArrowLeft', 'ArrowRight',
            'ArrowUp', 'ArrowDown', 'Delete', 'Backspace', 'Space', '[', ']'].includes(entry.key)) {
            return 'browser command navigation/zoom key';
        }
        if (entry.alt && ['ArrowLeft', 'ArrowRight', 'Home', 'F4'].includes(entry.key)) {
            return 'browser/OS Alt navigation key';
        }
        return null;
    };
    // Not delivered to a web page as a cancelable keydown in real browsers (Chrome/Edge/Firefox) or by the OS.
    let reserved = entry => {
        let command = entry.ctrl || entry.meta;
        let plain = !entry.alt;
        if (command && plain && ['N', 'T', 'W'].includes(entry.key)) {
            return 'Ctrl/Cmd+' + (entry.shift ? 'Shift+' : '') + entry.key
                + ': new window/tab or close tab, handled by the browser before the page (Chrome/Edge/Firefox)';
        }
        if (command && entry.key === 'Tab') {
            return 'Ctrl+Tab/Ctrl+Shift+Tab: tab switching (browser), Cmd+Tab: OS app switcher';
        }
        if (command && ['PageUp', 'PageDown'].includes(entry.key) && !entry.alt) {
            return 'Ctrl+PageUp/PageDown: tab switching (browser)';
        }
        if (entry.meta && ['Q', 'H', 'M', 'Space'].includes(entry.key)) {
            return 'Cmd+' + entry.key + ': macOS application/OS shortcut';
        }
        if (entry.alt && entry.key === 'F4') {
            return 'Alt+F4: Windows window close';
        }
        if (entry.key === 'F11' || entry.key === 'F12' || entry.key === 'F5') {
            return entry.key + ': browser fullscreen/devtools/reload may never reach the page in some browsers';
        }
        return null;
    };
    let audit = inventory.map(entry => Object.assign({}, entry, {
        browserCollision: collides(entry), reservedNote: reserved(entry)
    }));
    fs.writeFileSync(path.join(outDir, 'inventory.json'), JSON.stringify(audit, null, 2));
    log('inventory: ' + audit.length + ' bound actions, ' + audit.filter(e => e.browserCollision).length
        + ' browser-colliding, ' + audit.filter(e => e.reservedNote).length + ' possibly browser/OS reserved');
    assert(audit.some(e => e.id === 'menu.edit.selectAll' && e.key === 'A'), 'Select All is bound to the A key');

    // 1. Ctrl/Cmd+A on a focused canvas -------------------------------------------------------------
    await clickCanvas();
    let before = await historyLength();
    assert((await selectionState()).empty, 'no selection before Select All');
    await press(MOD + '+a');
    let event = await lastEvent('a');
    assert(event !== null && event.count === 1, 'exactly one keydown for A');
    assert(event !== null && event.defaultPrevented, 'Select All keydown is canceled (browser select all suppressed)');
    let state = await selectionState();
    assert(!state.empty && state.full, 'the whole image is selected (' + JSON.stringify(state) + ')');
    assert((await historyLength()) === before + 1, 'Select All adds exactly one history entry (got '
        + ((await historyLength()) - before) + ')');
    let text = await pageSelection();
    assert(text.collapsed && text.text === '', 'no page text is selected');
    await shot('canvas-select-all');
    await app(() => window.app.getActiveDocumentWorkspace().getHistory().stepBackward());
    assert((await selectionState()).empty, 'undo returns to no selection');
    await app(() => window.app.getActiveDocumentWorkspace().getHistory().stepForward());
    assert((await selectionState()).full === true, 'redo restores the full selection');
    await deselect();

    // 2. Focus on a non-text control (footer zoom slider) must not hand Ctrl+A to the browser -------
    let slider = await center('#menuViewZoomSlider');
    await page.mouse.click(slider.x, slider.y);
    let focused = await app(() => document.activeElement.tagName + ':' + document.activeElement.type);
    log('after clicking the zoom slider the focus is ' + focused);
    assert(focused === 'INPUT:range', 'the zoom slider holds focus (' + focused + ')');
    await clearPageSelection();
    before = await historyLength();
    await press(MOD + '+a');
    event = await lastEvent('a');
    assert(event !== null && event.defaultPrevented, 'Ctrl/Cmd+A with the slider focused is canceled');
    state = await selectionState();
    assert(!state.empty && state.full, 'Ctrl/Cmd+A with the slider focused selects the whole image');
    assert((await historyLength()) === before + 1, 'exactly one Select All history entry with the slider focused');
    text = await pageSelection();
    assert(text.collapsed, 'no page text selected after Ctrl/Cmd+A with the slider focused');
    await deselect();
    // Plain arrow keys stay with the slider (native range behavior).
    let zoomBefore = await app(() => document.activeElement.value);
    await press('ArrowRight');
    event = await lastEvent('ArrowRight');
    assert(event !== null && !event.defaultPrevented, 'plain ArrowRight on the slider is not canceled');
    let zoomAfter = await app(() => document.activeElement.value);
    assert(zoomAfter !== zoomBefore, 'the slider still moves with the arrow key (' + zoomBefore + ' -> ' + zoomAfter + ')');

    // 3. Stale page text selection must not steal Ctrl+A once the canvas is clicked ----------------
    await app(() => {
        let block = document.createElement('div');
        block.id = 'probe-stale-text';
        block.textContent = 'stale selected text';
        block.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;background:#fff;color:#000;user-select:text';
        document.body.appendChild(block);
        window.getSelection().selectAllChildren(block);
    });
    assert(!(await pageSelection()).collapsed && (await pageSelection()).text.length > 0,
        'setup: some page text is selected (' + JSON.stringify(await pageSelection()) + ')');
    // Click the canvas away from the text block.
    await app(() => document.getElementById('probe-stale-text').style.pointerEvents = 'none');
    await clickCanvas();
    log('after clicking the canvas the page selection is ' + JSON.stringify(await pageSelection()));
    before = await historyLength();
    await press(MOD + '+a');
    event = await lastEvent('a');
    state = await selectionState();
    assert(event !== null && event.defaultPrevented && !state.empty && state.full,
        'after clicking the canvas, a stale page selection does not block Select All');
    assert((await historyLength()) === before + 1, 'exactly one Select All entry after clicking away from stale page text');
    await app(() => document.getElementById('probe-stale-text').remove());
    await clearPageSelection();
    await deselect();

    // 4. Intentional page text selection keeps native Ctrl+A / Ctrl+C ------------------------------
    await app(() => {
        let block = document.createElement('div');
        block.id = 'probe-page-text';
        block.textContent = 'selected page text';
        block.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;background:#fff;color:#000;user-select:text';
        document.body.appendChild(block);
        document.activeElement.blur();
        window.getSelection().selectAllChildren(block);
    });
    before = await historyLength();
    for (let key of ['a', 'c']) {
        await press(MOD + '+' + key);
        event = await lastEvent(key);
        assert(event !== null && !event.defaultPrevented, 'selected page text keeps native ' + MOD + '+' + key);
    }
    assert((await historyLength()) === before && (await selectionState()).empty,
        'native page-text shortcuts do not run canvas actions');
    await app(() => {
        document.getElementById('probe-page-text').remove();
    });
    await clearPageSelection();

    // 5. Native editing in an input, a textarea and a contenteditable ------------------------------
    for (let kind of ['input', 'textarea', 'contenteditable']) {
        await app(kind => {
            let element = kind === 'contenteditable' ? document.createElement('div') : document.createElement(kind);
            element.id = 'probe-field';
            if (kind === 'contenteditable') {
                element.contentEditable = 'true';
            }
            element.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;width:200px;height:30px;background:#fff;color:#000';
            document.body.appendChild(element);
            element.focus();
        }, kind);
        await page.keyboard.type('hello');
        let typed = await app(() => {
            let field = document.getElementById('probe-field');
            return field.value !== undefined ? field.value : field.textContent;
        });
        assert(typed === 'hello', kind + ' receives typed text (' + typed + ')');
        before = await historyLength();
        for (let combo of [MOD + '+a', MOD + '+c', MOD + '+x', MOD + '+v', MOD + '+z', MOD + '+y']) {
            await press(combo);
            let key = combo.split('+')[1];
            event = await lastEvent(key);
            assert(event !== null && !event.defaultPrevented, kind + ' keeps native ' + combo);
        }
        assert((await historyLength()) === before && (await selectionState()).empty,
            kind + ': no canvas action ran from native editing keys');
        await app(() => document.getElementById('probe-field').remove());
    }
    // Ctrl/Cmd+A in a text input really selects its text natively.
    await app(() => {
        let input = document.createElement('input');
        input.id = 'probe-field';
        input.style.cssText = 'position:fixed;left:0;top:0;z-index:99999';
        document.body.appendChild(input);
        input.focus();
    });
    await page.keyboard.type('hello');
    await press(MOD + '+a');
    let selected = await app(() => {
        let input = document.getElementById('probe-field');
        return input.selectionEnd - input.selectionStart;
    });
    assert(selected === 5, 'native select-all inside a text input selects its text (' + selected + ')');
    await app(() => document.getElementById('probe-field').remove());

    // 6. IME composition and AltGraph (synthetic events) -----------------------------------------------
    await clickCanvas();
    let synthetic = await app(() => {
        let runs = 0;
        let action = ActionRegistry.get('menu.edit.selectAll');
        let original = action.runPerformAction;
        action.runPerformAction = () => {
            runs += 1;
        };
        let result = {};
        let ime = new KeyboardEvent('keydown', {key: 'Process', isComposing: true, ctrlKey: false, bubbles: true, cancelable: true});
        document.body.dispatchEvent(ime);
        result.imeCanceled = ime.defaultPrevented;
        // AltGr on Windows reports Ctrl+Alt with the AltGraph modifier state; Ctrl+Alt+A is not bound but
        // a plain Ctrl+A is, so build an AltGr event whose key would match the Select All binding.
        let altGraph = new KeyboardEvent('keydown', {
            key: 'a', ctrlKey: !Platform.isMac(), metaKey: Platform.isMac(), altKey: false,
            modifierAltGraph: true, bubbles: true, cancelable: true
        });
        document.body.dispatchEvent(altGraph);
        result.altGraphCanceled = altGraph.defaultPrevented;
        result.altGraphRuns = runs;
        action.runPerformAction = original;
        return result;
    });
    assert(!synthetic.imeCanceled, 'IME composition keydown (key Process) is not canceled');
    assert(!synthetic.altGraphCanceled && synthetic.altGraphRuns === 0,
        'an AltGraph keydown is neither canceled nor dispatched as an app shortcut (synthetic)');

    // 7. Unrelated keys are not swallowed ---------------------------------------------------------------
    // F3 (find), F12 (devtools) and Cmd/Ctrl+J (downloads) are browser keys the app does not bind.
    for (let combo of ['F3', 'F12', MOD + '+j']) {
        let boundNow = audit.some(entry => combo === toKeyName(entry));
        assert(!boundNow, 'setup: ' + combo + ' is not bound to an action');
        await press(combo);
        let key = combo.split('+').pop();
        event = await lastEvent(key);
        assert(event !== null && !event.defaultPrevented, combo + ' (unbound) is not canceled by the app');
    }
    // Plain unbound keys keep their previous behavior (canceled while the canvas owns the keyboard).
    await press('Tab');
    event = await lastEvent('Tab');
    log('plain Tab on the canvas: canceled=' + (event !== null && event.defaultPrevented) + ' (unchanged behavior)');
    await clickCanvas();
    // A bound action that is currently disabled still owns its combination (Copy with no selection).
    before = await historyLength();
    await press(MOD + '+c');
    event = await lastEvent('c');
    assert(event !== null && event.defaultPrevented, 'bound but disabled ' + MOD + '+C (no selection) is canceled');
    assert((await historyLength()) === before, 'disabled Copy adds no history entry');
    // Non-Latin layout: Cyrillic "ф" on the physical A key is still Select All (synthetic event).
    before = await historyLength();
    let cyrillic = await app(() => {
        let event = new KeyboardEvent('keydown', {
            key: 'ф', code: 'KeyA', ctrlKey: !Platform.isMac(), metaKey: Platform.isMac(), bubbles: true, cancelable: true
        });
        document.body.dispatchEvent(event);
        return {canceled: event.defaultPrevented};
    });
    await page.waitForTimeout(100);
    cyrillic.added = (await historyLength()) - before;
    assert(cyrillic.canceled && cyrillic.added === 1,
        'Ctrl/Cmd+A on a Cyrillic layout (key ф, code KeyA) selects all once and is canceled (synthetic) '
        + JSON.stringify(cyrillic));
    await deselect();

    // 8. Modal dialog: native editing and Ctrl+A stay inside the dialog --------------------------------
    await press(MOD + '+n');
    await page.waitForSelector('.app-dialog-backdrop', {timeout: 5000});
    await page.waitForTimeout(100);
    before = await historyLength();
    let dialogField = await app(() => {
        let input = document.querySelector('.app-dialog input[type=number], .app-dialog input[type=text]');
        if (input === null) {
            return null;
        }
        input.focus();
        input.select();
        return input.type;
    });
    assert(dialogField !== null, 'the New dialog has a text-like input');
    await page.keyboard.type('77');
    await press(MOD + '+a');
    event = await lastEvent('a');
    assert(event !== null && !event.defaultPrevented, 'Ctrl/Cmd+A in a dialog input keeps native select-all');
    assert((await selectionState()).empty && (await historyLength()) === before,
        'Ctrl/Cmd+A in a dialog does not select the canvas');
    // Focus a dialog button: Ctrl+A must neither select the canvas nor the page behind.
    await app(() => document.querySelector('.app-dialog button').focus());
    await press(MOD + '+a');
    event = await lastEvent('a');
    assert(event !== null && event.defaultPrevented, 'Ctrl/Cmd+A on a dialog button does not select page text');
    assert((await selectionState()).empty && (await historyLength()) === before,
        'no canvas Select All while a modal dialog is open');
    await shot('modal-dialog');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('.app-dialog-backdrop') === null, null, {timeout: 5000});

    // 9. Settings > Keyboard capture: the capture field owns the keystroke ------------------------------
    await app(() => SettingsDialog.open('keyboard'));
    await page.waitForSelector('.shortcut-capture', {timeout: 5000});
    let captured = await app(() => {
        let row = Array.from(document.querySelectorAll('.shortcut-settings-row'))
            .find(element => element.querySelector('label').title === 'menu.file.print');
        row.querySelector('input').focus();
        return row.querySelector('input').value;
    });
    assert(captured === 'Press shortcut…', 'the capture field is armed (' + captured + ')');
    await press(MOD + '+k');
    event = await lastEvent('k');
    assert(event !== null && event.defaultPrevented, 'the capture field cancels the keystroke');
    let bound = await app(() => ActionRegistry.get('menu.file.print').getShortcutKey().toString());
    assert(bound === (isMac ? 'Cmd+K' : 'Ctrl+K'), 'the captured combination is stored (' + bound + ')');
    assert((await selectionState()).empty, 'capturing a shortcut does not run canvas actions');
    await app(() => {
        document.querySelector('.settings-dialog-footer button').click();
    });
    await page.waitForFunction(() => document.querySelector('.app-dialog-backdrop') === null, null, {timeout: 5000});

    // 10. User-rebound shortcuts take the same path ---------------------------------------------------------
    await clickCanvas();
    await app(() => {
        ActionRegistry.setShortcut('menu.edit.selectAll', ShortcutKey.fromCombo((Platform.isMac() ? 'Cmd' : 'Ctrl') + '+Shift+K'));
    });
    before = await historyLength();
    await press(MOD + '+Shift+k');
    event = await lastEvent('k');
    state = await selectionState();
    assert(event !== null && event.defaultPrevented && !state.empty && state.full
        && (await historyLength()) === before + 1, 'a rebound Select All (' + MOD + '+Shift+K) runs once and is canceled');
    await deselect();
    await press(MOD + '+a');
    assert((await selectionState()).empty, 'the old binding no longer selects after the rebinding');
    // Rebind to a browser-colliding combination (Find): still application-owned and canceled.
    await app(() => {
        ActionRegistry.setShortcut('menu.edit.selectAll', ShortcutKey.fromCombo((Platform.isMac() ? 'Cmd' : 'Ctrl') + '+F'));
    });
    before = await historyLength();
    await press(MOD + '+f');
    event = await lastEvent('f');
    assert(event !== null && event.defaultPrevented && (await selectionState()).full
        && (await historyLength()) === before + 1, 'Select All rebound to ' + MOD + '+F (browser Find) is canceled and runs once');
    await deselect();
    await app(() => ActionRegistry.resetAllShortcuts());

    // 10b. Text tool editing: native typing/clipboard/word keys stay in the textarea; Ctrl/Cmd+A is the app's ---
    await app(() => window.app.setActiveToolFromType(ToolType.TEXT));
    let textBox = await page.evaluate(() => {
        let rect = window.app.view.getBoundingClientRect();
        return {x: rect.x + 120, y: rect.y + 120};
    });
    await page.mouse.click(textBox.x, textBox.y);
    await page.waitForFunction(() => document.activeElement && document.activeElement.tagName === 'TEXTAREA',
        null, {timeout: 5000});
    await page.keyboard.type('Hi there');
    let textValue = await app(() => document.activeElement.value);
    assert(textValue === 'Hi there', 'the Text tool textarea receives typed text (' + textValue + ')');
    for (let combo of [MOD + '+c', MOD + '+v', MOD + '+x', MOD + '+ArrowLeft', MOD + '+Backspace']) {
        await press(combo);
        let key = combo.split('+')[1];
        event = await lastEvent(key);
        assert(event !== null && !event.defaultPrevented, 'Text tool keeps native ' + combo);
    }
    // Synthetic IME composition: neither canceled nor allowed to finish the text (Escape while composing).
    let composition = await app(() => {
        let editor = document.activeElement;
        let escape = new KeyboardEvent('keydown', {key: 'Escape', isComposing: true, bubbles: true, cancelable: true});
        editor.dispatchEvent(escape);
        let process = new KeyboardEvent('keydown', {key: 'Process', isComposing: true, bubbles: true, cancelable: true});
        editor.dispatchEvent(process);
        return {
            stillEditing: document.activeElement === editor && editor.isConnected,
            escapeCanceled: escape.defaultPrevented,
            processCanceled: process.defaultPrevented
        };
    });
    assert(composition.stillEditing && !composition.escapeCanceled && !composition.processCanceled,
        'IME composition keys in the Text tool are not canceled and do not finish the text (synthetic) '
        + JSON.stringify(composition));
    await deselect();
    before = await historyLength();
    await press(MOD + '+a');
    event = await lastEvent('a');
    state = await selectionState();
    assert(event !== null && event.count === 1 && event.defaultPrevented && !state.empty && state.full,
        'Ctrl/Cmd+A in the Text tool selects the whole canvas once and is canceled');
    log('Text tool Select All added ' + ((await historyLength()) - before) + ' history entries');
    await shot('text-tool');
    await page.keyboard.press('Escape');
    await app(() => window.app.setActiveToolFromType(ToolType.PAN));
    await deselect();

    // 11. Matrix: every bound action, real key press, action runs exactly once, default canceled ---------
    let toKey = toKeyName;
    await app(() => {
        window.__runs = {};
        for (let action of ActionRegistry.getActionList()) {
            action.runIsActionExecutable = () => true;
            action.runPerformAction = () => {
                window.__runs[action.getActionId()] = (window.__runs[action.getActionId()] || 0) + 1;
            };
        }
    });
    let matrix = [];
    let unsupported = [];
    for (let entry of audit) {
        if (!(entry.ctrl || entry.meta || entry.alt || /^F\d+$/.test(entry.key) || entry.browserCollision)) {
            continue;
        }
        let combo = toKey(entry);
        await app(() => {
            window.__runs = {};
        });
        await resetEvents();
        try {
            await page.keyboard.press(combo);
        } catch (error) {
            unsupported.push(entry.id + ' ' + combo + ': ' + error.message.split('\n')[0]);
            continue;
        }
        let result = await app(() => ({
            runs: Object.values(window.__runs).reduce((sum, value) => sum + value, 0),
            canceled: window.__events.filter(event => !['Control', 'Meta', 'Alt', 'Shift'].includes(event.key))
                .map(event => event.defaultPrevented)
        }));
        let row = {id: entry.id, shortcut: entry.shortcut, combo, collision: entry.browserCollision,
            runs: result.runs, canceled: result.canceled};
        matrix.push(row);
        // Several tool actions may share one hotkey (chord); they still run once per press in total.
        assert(result.runs === 1, entry.id + ' (' + entry.shortcut + ') runs exactly once, got ' + result.runs);
        assert(result.canceled.length === 1 && result.canceled[0] === true,
            entry.id + ' (' + entry.shortcut + ') keydown default is canceled');
    }
    fs.writeFileSync(path.join(outDir, 'matrix.json'), JSON.stringify({matrix, unsupported}, null, 2));
    log('matrix: ' + matrix.length + ' bindings pressed, ' + unsupported.length + ' not drivable by page.keyboard');
    assert(matrix.length >= 20, 'the matrix covered a representative number of bindings (' + matrix.length + ')');
};
