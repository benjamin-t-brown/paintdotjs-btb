# bb-alpha-gray-001: Switch Alpha to Gray and Switch Gray to Alpha

## What changed

Ports of BoltBait's Alpha2Gray and Gray2Alpha plugins (`reference/decompiled/Alpha2Gray`, `.../Gray2Alpha`)
as built-in effects in **Effects > Object**.

| File | Change |
| --- | --- |
| `js/src/engine/document/effect/BitmapEffectEngine.js` | `EFFECTS.alphaToGrayEffect` and `EFFECTS.grayToAlphaEffect` (`configurableSpatial` definitions, after `outlineEffect`) calling new `alphaToGray()` / `grayToAlpha()` typed-array loops (retry: these replaced the first attempt's per-pixel `configurable` transforms, which allocated an object and an array per pixel; output is identical) |
| `js/src/interface/panel/header/main/menu/EffectsMenu.js` | both ids added to `CATEGORIES.object` |
| `assets/lang/en.json` | `alphaToGrayEffect.name` = "Switch Alpha to Gray", `grayToAlphaEffect.name` = "Switch Gray to Alpha" |
| `NOTICE.md` | two lines in the existing "Third-party effect ports" section |
| `tests/smoke/bb-alpha-gray-001.cjs` | the probe |

Production call path: Effects menu (`EffectsMenu.CATEGORIES.object`) -> `createBuiltInEntry(id)` ->
`ActionRegistry` action `menu.effects.<id>` (registered from `BitmapEffectEngine.EFFECTS`) ->
`BitmapEffectAction.performAction` -> `EffectConfigDialog.open` (generic checkbox/select controls) ->
`BitmapEffectEngine.apply`, which calls the definition's `apply` (`alphaToGray` / `grayToAlpha`) and blends the result with the selection mask in `maskResult`.
No new source files, so `gen-imports` and `headers` had nothing to add. Icons `alpha_to_gray_effect.png` and
`gray_to_alpha_effect.png` were already in `assets/icons/` and are used as is.

### Ported behavior

- **Switch Alpha to Gray**: one checkbox, label "Invert", default off (plugin's `Amount1` boolean).
  Pixel: `gray = alpha; A = 255`; when the box is **off** the gray is inverted (`255 - alpha`).
  This is the plugin's actual logic (`if (!Amount1) invert`), kept as is: with defaults,
  transparent becomes white and opaque becomes black; ticking "Invert" gives gray = alpha.
- **Switch Gray to Alpha**: one choice, label "Switch gray to alpha by deleting", White (default) / Black.
  `gray = (7471*B + 38470*G + 19595*R) >> 16` (Paint.NET intensity, what the plugin's `Desaturate` op returns in R).
  White: color black, `A = 255 - gray`. Black: color white, `A = gray`.
  So deleting White makes white transparent and black opaque; deleting Black does the reverse.

The plugin's input alpha is ignored by both (they overwrite A), as in the original.

## Evidence

- Probe `tests/smoke/bb-alpha-gray-001.cjs`, run with `node tools/agent_control/smoke.cjs --probe tests/smoke/bb-alpha-gray-001.cjs --out build/bb-alpha-gray-001/probe`: **PASS**.
  Artifacts: `build/bb-alpha-gray-001/probe/bb-alpha-gray-001/` (`console.log`, 7 screenshots).
- Regression: `bb-flip-001` probe still passes (`build/bb-alpha-gray-001/flip-regression/`).
- `npm run lint`, `npm run check-headers`, `npx webpack --config webpack.config.js`, `verify.py --profile quick`: all passed.
- `verify.py --profile smoke`: **pending** (the supervisor runs it). See the blocker below: I expect it to fail
  for an environment reason unrelated to this change.

### Blocker found on retry: the headless Chrome used by the smoke gate dies about 6 s after Node starts

The previous attempt's verifier failure (`verification.log`: `PASS startup`, then `FAILED (1)`) was not an
assertion. `verification.stderr.log` shows `Target page, context or browser has been closed` in the middle of
my probe, then `browser.newContext: ... closed` for the next probe. I reproduced it:

- `node tools/agent_control/smoke.cjs` (startup + all probes, one shared browser): four runs, the browser closed
  every time during my probe, at a different step each time (2.8 to 3.1 s into the probe).
- The probe alone, and `bb-flip-001` alone: pass (several runs).
- Observed, no app involved: a scratch probe that only idles on `about:blank`
  (`build/bb-alpha-gray-001/idle.cjs`, output `idle-uptime.txt`) was alive at Node uptime 5.94 s and the browser
  was closed by about 6.2 s. So Chrome (`/Applications/Google Chrome.app`, headless, launched by
  `tools/agent_control/smoke.cjs` with `--no-sandbox`) lives about 5.5 s whatever the page does. Chrome's own
  stderr shows `CVDisplayLinkCreateWithCGDisplay failed` and `Trying to load the allocator multiple times`.
- With my probe trimmed (fewer waits and screenshots) the full run went `PASS startup`, `PASS bb-alpha-gray-001`,
  then `bb-flip-001` died after 1 s. Startup (about 2 s) plus any two probes (about 1.7 s page load each plus
  their work) does not fit in that lifetime, so the gate fails for whichever probe is running when the browser
  closes. `bb-flip-001` passed in the gate earlier only because it was the last of two probes.

Observed on the second retry: I re-ran the full gate command (`node tools/agent_control/smoke.cjs`): `PASS startup`,
`PASS bb-alpha-gray-001`, then `bb-flip-001` failed with `page.waitForTimeout: Target page, context or browser
has been closed` (a different line than in the verifier log, so not an assertion). A diagnostic probe that ran my
probe and then `bb-flip-001` in fresh contexts of one browser (`build/bb-alpha-gray-001/diag.cjs`, overwritten for
this run; output in `build/bb-alpha-gray-001/diag/`) ended with Chrome's own stderr line:
**`DevTools remote debugging is disallowed by the system admin.`** That is a machine policy that disables the
DevTools/CDP connection Playwright uses, and it lines up with the browser being cut off a few seconds after launch.
I did not try to get around it (no other browser binary via `--chrome`, no policy or flag changes): it is an
administrator control, and changing it or working around it is the lead's or the machine owner's decision.

Inferred (not verified): the cause is the system policy above, or how Chrome is launched on this machine (the
`CVDisplayLinkCreateWithCGDisplay` errors point at no display); it is not in the app or the effects. I cannot fix
it from here: `tools/agent_control/` is off limits and I did not run anything outside the allowed command list.
Lead decision needed: for example launch Chrome with `--disable-gpu` or another display setting, run one
browser per probe (`browser.close()` between runs), or find what ends the process at about 5.5 s. Until then
the smoke gate cannot hold more than one probe after `startup`.

What I did in my power: shortened the probe (removed most fixed sleeps and 4 of its 8 screenshots; it now runs
in about 3 s after page load) and made the effects allocation-free so they are not the slow part. That is not
enough to fit the gate while the browser lifetime is about 5.5 s.

### Probe levels

Real input (page.mouse clicks): Effects menu, the Object submenu entry, the effect entry, the dialog's Invert
checkbox, OK and Cancel. The White/Black choice is set with `page.selectOption` (DOM select, fires `change`; not a
mouse click on the native dropdown). Selections, pixel reads, fills, undo and redo go through the app API
(`page.evaluate`).

Observed (from `console.log` and screenshots):
- Object submenu: Drop Shadow | Morphology | Outline | Switch Alpha to Gray | Switch Gray to Alpha; both icons load.
- Alpha to Gray dialog: one checkbox "Invert", unchecked. Gray to Alpha dialog: one select labelled
  "Switch gray to alpha by deleting", options White, Black, value White.
- 800x600 alpha ramp: default apply matches `255 - alpha` on every pixel; Invert matches `alpha` on every pixel;
  samples: alpha 0 -> 255,255,255,255 and alpha 255 -> 0,0,0,255 by default (reversed with Invert).
- Opaque gray/color image: White and Black modes match the formula on every pixel; samples: white (255) -> alpha 0
  and black -> opaque black with White; white -> opaque white and black -> alpha 0 with Black; mid gray 128 ->
  alpha 127 / 128; pure red uses the intensity weights (gray 76).
- Each apply adds exactly one history entry; undo restores the pixels, redo reapplies; Cancel adds nothing and
  restores the pixels.
- Rectangular selection (101,53 211x97): pixels inside change, pixels outside are unchanged (both effects).

### Probe tolerance, and why

Undo and Cancel comparisons on **translucent** pixels allow up to 3 levels of difference in R, G, B (alpha stays
exact; opaque pixels stay exact; the effects' own output is compared exactly, except the Black mode's color on
translucent output, which allows for the same rounding). Reason (observed with an earlier scratch diagnostic; that file,
`build/bb-alpha-gray-001/diag.cjs`, was later overwritten by the browser-lifetime diagnostic): the canvas stores premultiplied alpha, so each
`putImageData`/`getImageData` round trip of a translucent pixel can move a color channel by 1, and the drift
accumulates. A plain canvas round trip does it, and so do undo after the existing Invert Colors and Invert Alpha
effects (max drift 2 and 3 after 2 and 3 round trips in that run). It is not introduced by these effects. The probe
refills the ramp before each apply group to keep the drift small.

## Left out

- No keyboard shortcut and no Adjustments-menu entry (not in the scope).
- Control labels ("Invert", "Switch gray to alpha by deleting", White, Black) are plain strings in the engine
  definitions, like every existing built-in effect; only the effect names are in `en.json`.
- Not run in Electron (the queue uses the browser smoke runner).

## What to check

1. **Effects > Object > Switch Alpha to Gray** on a layer with transparency (for example a soft brush stroke).
   Expected: one dialog with a single "Invert" checkbox, off. OK turns the layer opaque gray: transparent areas
   white, opaque areas black (the plugin's default). Ticking Invert swaps that (transparent black, opaque white).
2. **Effects > Object > Switch Gray to Alpha** on a black-and-white or photo layer. Expected: one dropdown
   "Switch gray to alpha by deleting", White by default. White: white areas become transparent, black stays
   solid black. Black: black areas become transparent, the rest becomes white with alpha equal to its brightness.
3. With a selection active, only the selected area changes; Ctrl+Z restores the layer in one step.
