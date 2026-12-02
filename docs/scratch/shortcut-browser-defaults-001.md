# shortcut-browser-defaults-001: application shortcuts vs. browser defaults

Status: worker finished. `verify.py --profile smoke` is **pending** (the supervisor runs it). I ran
`npm run lint` (clean) and `node tools/agent_control/smoke.cjs` (8/8 probes passed, including the new one).

## Test levels used (read this first)

| Level | What it proves | Done? |
| --- | --- | --- |
| Served web build inside Electron (`smoke.cjs`, macOS, Chromium) with real `page.keyboard` / `page.mouse` input | Web-mode keydown routing, cancellation (`event.defaultPrevented`), history, selection, page text selection | Yes, this report |
| Synthetic `KeyboardEvent` dispatch | IME composition, AltGraph, non-Latin layout. Playwright cannot press an IME or AltGr | Yes, labelled "synthetic" |
| Isolated packaged / `npm run desktop:build` Electron protocol check | `paintjs://app` scheme, Electron menu accelerators | **No, for the interactive lead** (checklist below) |
| Real browser (Chrome/Edge/Firefox/Safari) | Browser-reserved combinations, the original user report | **No, for the lead** (checklist below) |

The smoke process is not a real browser and not the packaged desktop app. Electron's own default menu
accelerators and browser tab/window chrome are not modelled.

## Cause of the reported Ctrl+A problem (observed with the probe on the unfixed code)

The only application keydown handler is `window` `keydown` in `AppView.js` (≈ line 411). It already
called `preventDefault()` on every key outside input fields, so the problem was the early returns:

1. **Any `<input>` counted as a text field.** After a click on the footer zoom slider (`input[type=range]`)
   the focus stays on it. Ctrl/Cmd+A then hit `if (isInputField) return;`: no action, no cancel, and the browser
   selected all page text. (Observed: `defaultPrevented=false`, no selection, no history entry.) The same
   applied to checkboxes and buttons of type `input`. `TextTool.js` already notes that zoom controls take focus.
2. **A stale page-text selection.** The canvas is `user-select:none`, so clicking it did not clear an earlier
   page-text selection, and `isNativeSelectionShortcut` then handed Ctrl+A/C/X to the browser.
   (Observed: selection still non-collapsed after a canvas click; Select All did not run.)
3. IME composition (`key:"Process"`) and AltGraph keydowns were cancelled and dispatched as application shortcuts.
4. Unbound keys such as F12 and Ctrl/Cmd+J were cancelled (global swallow).

## Traced production path

`window keydown` (AppView) → `ModalDialogController.blockBackgroundEvent` (capture, document) runs first and only
blocks events outside the active dialog → AppView handler: modifier tracking, composition/AltGraph exit,
text-entry check, modal branch, `AppView.onKeyPress` (tool keys: Enter/Escape/arrows) →
`ActionRegistry.dispatch(event)` → `Action.matchesShortcutEvent` → `ShortcutKey.isEvent` → `runPerformAction`.
Text tool: the hidden textarea's `onEditorKeyDown` runs first, handles its own cases, calls `stopPropagation`, so
AppView does not see the event (no double dispatch). Settings capture:
`SettingsKeyboardEntry` input `onkeydown` cancels and stops propagation, then `ActionRegistry.setShortcut`.
User rebinds are stored as `ShortcutKey` on the same `Action` objects, so they use the identical path.

## Changes (all within the named production files unless justified)

| File | Change |
| --- | --- |
| `js/src/engine/AppView.js` | New `AppView.isTextEntryElement()`: only textarea, contenteditable and text-like inputs count as native editors (range, checkbox, radio, button, color, file, etc. do not). Early return for `isComposing` / keyCode 229 / AltGraph. Non-text inputs keep their plain keys (slider arrows, Space) but receive Ctrl/Cmd/Alt shortcuts and F-keys. Cancel is applied when the app handled the key **or** a bound (even disabled) action owns the combination; unassigned Ctrl/Cmd/Alt combos and F-keys are no longer swallowed. Plain unmodified keys keep the old behaviour (cancelled). `clearPageTextSelection()` on a canvas press, so a stale page selection cannot take Ctrl+A later. Handler cancels in `finally` if an action throws. |
| `js/src/engine/document/history/action/ActionRegistry.js` | New `isShortcutBound(event)`, true when an action owns the combination even if currently disabled (Print with no document must not open the browser print dialog). |
| `js/src/engine/document/tool/tool/TextTool.js` | Ignore IME composition keys in the editor (Escape/Enter during composition no longer finishes the text). Uses `isShortcutBound` for the cancel decision. |
| `js/src/engine/util/ShortcutKey.js` | `keyFromEvent`: on non-Latin layouts (key is a non-ASCII character, Ctrl/Cmd held, no Alt) use the physical `KeyX`/`DigitN`. Without this, now that unhandled combos pass through, Ctrl+A on a Cyrillic layout would reach the browser. Shortcut assignments are unchanged. |
| `js/src/interface/window/settings/entry/SettingsKeyboardEntry.js` | Capture field ignores composition, `Process`, `Dead` and `Unidentified`, so they are not stored as shortcuts. |
| `ModalDialogController.js` | Traced, **no change needed**: it only blocks events outside the dialog; its cancelling of Ctrl/Cmd combos now also applies to a focused range/checkbox inside a dialog because that branch uses the new `isTextEntryElement`. |

No change to assignments, queue files, packaging or release flow. No new files, so no `gen-imports`/`headers` run needed.

## Before / after (probe `tests/smoke/shortcut-browser-defaults-001.cjs`)

Before (unfixed code, first revision of the probe; `build/shortcut-browser-defaults-001/before/`): failed
Ctrl/Cmd+A with the slider focused (not cancelled, no selection, no history), stale page selection blocking Select All,
IME and AltGraph cancelled/dispatched, F12/Cmd+J swallowed. Passing already: plain canvas Ctrl+A, native editing in
fields, dialogs, Settings capture, rebind. Note: the later assertions (Text tool, Cyrillic, disabled Copy) were added
after that run and were not run against the old code.

After (`build/shortcut-browser-defaults-001/after/`): all assertions pass.

Probe coverage (web mode, real `page.keyboard` unless noted):
- Canvas Ctrl/Cmd+A: one keydown, cancelled, full image selected, exactly 1 history entry, no page selection; undo and redo.
- Slider focused Ctrl/Cmd+A: same result. Plain ArrowRight still moves the slider and is not cancelled.
- Stale page text selection cleared by a canvas click; Select All runs once.
- Intentional page text (`user-select:text` block, no canvas click): Ctrl/Cmd+A and +C stay native, no canvas action.
- Native A/C/X/V/Z/Y in input, textarea, contenteditable: not cancelled, no canvas action; typing works; native select-all selects the input text.
- Synthetic IME (`Process`) and AltGraph: not cancelled, no action. Synthetic Cyrillic `ф`/`KeyA`: Select All once.
- F3, F12, Cmd/Ctrl+J (unbound): not cancelled. Copy with no selection (bound, disabled): cancelled, no history.
- Modal New dialog: native select-all in its input; on a dialog button, Ctrl/Cmd+A is cancelled and the canvas is untouched.
- Settings > Keyboard capture: Cmd/Ctrl+K captured, stored, cancelled.
- User rebinds: Select All moved to Cmd/Ctrl+Shift+K and to Cmd/Ctrl+F (browser Find): runs once, cancelled; old binding inert.
- Text tool: typing, native C/V/X/word navigation/word delete not cancelled; synthetic composition Escape does not finish the text;
  Ctrl/Cmd+A stays the application's Select All (as before, as in Paint.NET) and is cancelled.
- Matrix: all 52 bound actions with a Ctrl/Cmd/Alt modifier or F-key, pressed with real keys (action bodies stubbed and counted so
  Open/Print/Close cannot open native dialogs): each ran exactly once and its keydown was cancelled.

Artifacts: `build/shortcut-browser-defaults-001/inventory.json` (74 bound actions on this macOS run, 47 flagged
browser-colliding, 6 possibly reserved), `matrix.json`, `after/shortcut-browser-defaults-001/*.png`, `console.log`.

## Binding audit

Defaults map Ctrl to Cmd on macOS (`Action` constructor), so the same actions collide with the browser's Cmd set there.
Browser-colliding defaults (Ctrl/Cmd + letter/digit/symbol, or F-keys): New, Open, Save (+Shift, +Alt), Print, Close,
Undo/Redo, Cut/Copy/Paste (+variants), Select All, Deselect, Invert Selection, Resize (R), Canvas size, Rotate 90 (H),
Merge down (M), Add layer (Shift+N), zoom +/-/0 and F5 (Tools window). All 47 are app-owned: they run once and cancel in web mode.
Tool hotkeys are plain letters and not browser-colliding. The user override store is `paintdotjs.shortcuts.v1`; rebinds go through the same `ActionRegistry`.

## Not deliverable to a cancelable keydown (do not claim these work in a browser tab)

| Combination (default action) | Where | Follow-up decision for the lead |
| --- | --- | --- |
| Ctrl/Cmd+N (New) | Chrome/Edge/Firefox open a new window; Safari/Firefox may deliver | Keep and document; offer an alternative default for web (for example Ctrl+Alt+N) or accept menu-only in a tab |
| Ctrl/Cmd+Shift+N (Add new layer) | Chrome/Edge incognito, Firefox private window | Same: consider a web-only alternative |
| Ctrl/Cmd+W (Close) | Closes the browser tab | Same; the PWA/installed app and Electron do deliver it |
| Cmd+H (Rotate 90) / Cmd+M (Merge down) | macOS hide app / minimize (Cmd+M in Chrome minimizes) | macOS-only conflict in all modes; decide on different mac defaults |
| Ctrl+H on Windows/Linux (Rotate 90) | Opens browser history, may not be cancelable in all browsers | Check in the real browser |
| F5 (Tools window), F11/F12 | Reload / fullscreen / devtools handled before the page by some browsers | F5 is cancelable in Chrome when not in devtools; verify per browser |
| Ctrl+Tab, Ctrl+PageUp/Down, Alt+F4, Cmd+Q, Cmd+Space | Browser/OS (none are bound by default) | Warn users in the capture UI if they rebind these |

I could not observe any of these in a real browser from this environment. This table is **inferred** from
documented browser behaviour, not tested. Also open: the capture UI cannot record these combos in a browser tab.

## Left out / decisions for the lead

- Plain unmodified keys on the canvas are still cancelled (including Tab), as before. Letting Tab and Enter/Space
  reach focused buttons would help keyboard accessibility but could re-click a focused toolbar button; not changed.
- Holding Ctrl/Cmd+A auto-repeats the action (one history entry per repeat). A single press is exactly once. Not changed.
- Unbound Ctrl/Cmd+letter combos (for example Ctrl+F, Ctrl+J) now reach the browser. If you prefer the canvas to swallow all
  of them (so a user who clears Select All never gets browser page selection), say so; it is a one-line change.
- Select (`<select>`) elements still follow the old non-input rules; untouched.

## What to check

Real browser (web mode; Chrome first, then Edge/Firefox/Safari), build served from `npm run desktop:build` output or the web build:
1. Open a document, click the zoom slider in the status bar, then press Ctrl+A (Cmd+A on Mac): the whole image gets the
   selection outline, one "Select All" history entry, and no blue page-text selection anywhere.
2. Select some text in a dialog or the settings window, then click the canvas and press Ctrl+A: the image is selected.
3. Settings > Keyboard: rebind Select All to Ctrl+Shift+K. Ctrl+Shift+K now selects the image once and Ctrl+A no longer does.
4. With a document open press Ctrl+O, Ctrl+S, Ctrl+P, Ctrl+Z: each runs once and the browser's own dialog does not appear.
5. Press Ctrl+N, Ctrl+W, Ctrl+Shift+N and note which ones the browser steals (expected to be stolen in a normal tab).
6. Type in the Text tool and in dialog fields: Ctrl+C/V/X/A and Ctrl+Left/Backspace work natively in text fields.
7. On a non-Latin layout (for example Russian), Ctrl+A on the canvas selects the image.

Packaged / isolated Electron (interactive lead, per `AGENTS.md`, `paintjs://app/index.html`, temporary profile): repeat 1, 2
and 4. There Ctrl+N/W/Shift+N should be delivered to the app; also confirm no Electron menu accelerator doubles an action
(each shortcut one history entry).
