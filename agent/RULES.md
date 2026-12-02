# Queue rules for unattended passes

These rules apply to every worker, planner and reviewer launched by `tools/agent_control/`.
`AGENTS.md` above is the project's code style and debugging guide and applies as well, except
where this file narrows it: unattended passes test through `tools/agent_control/smoke.cjs`, which
drives its own hidden Electron window, instead of a CDP-attached instance (managed Chrome on this
machine forbids remote debugging).

## Objective

Extend this fork of paint.js (a JavaScript port of Paint.NET) toward Paint.NET 5.x: add missing
effects, adjustments and tools, make keyboard shortcuts complete and efficient, and make the app
faster. Work order comes from the lead through `agent/tasks.json`; requests and decisions are in
`docs/requests/`, the analysed backlog in `agent/BACKLOG.md`.

## Boundaries

- One task per worker. Change only what the task scope names; preserve unrelated edits.
- Never edit `agent/tasks.json`, `agent/tools.json`, `agent/RULES.md`, `agent/LEAD.md`, `AGENTS.md`,
  `CLAUDE.md` or anything in `tools/agent_control/`. The supervisor refuses verification if they change.
- No commits, pushes, branch switches, resets, stashes or cleans. No subagents. No network access,
  no package installs, no new dependencies.
- `reference/` holds the user's plugin DLLs (`reference/dlls/`) and their ILSpy output
  (`reference/decompiled/<Dll>/`). It is read-only: never execute, copy or link it. Porting the
  decompiled logic directly is allowed (user decision, docs/requests/2026-11-30-1.md). Keep the
  plugin's controls, defaults, ranges and pixel math; write the code in this project's style; and add
  attribution to NOTICE.md (a "Third-party effect ports" section, one line per effect: name, author,
  original plugin). The lead copies plugin icons into `assets/icons/` before queueing (workers cannot copy binaries);
  the task names the icon file.
- Do not change version info, release flow, packaging, PWA or service worker behavior unless the task says so.

## How the app is put together

- Plain browser globals, one class per file under `js/src/`, loaded by `<script>` tags in
  `index.html` between `<!-- Sources$start -->` and `<!-- Sources$end -->`. After adding or removing a
  `js/src` file run `npm run gen-imports`; the verifier fails on stale tags.
- New source files need the managed header: run `npm run headers`.
- `src/` is the webpack entry (codecs, languages) built to `build/web/`.
- User-visible strings go through `i18n(...)` with English entries in `assets/lang/`; add the English
  string, do not machine-translate others.
- Built-in effects live in `js/src/engine/document/effect/` (see `BitmapEffectEngine`); the plugin API is
  `js/src/engine/plugin/PluginManager.js` (`window.paintDotJs`). Prefer the built-in pattern for
  first-party effects unless the task says plugin.

## Commands

Workers may run exactly these, verbatim, from the repository root (no pipes, `&&`, `cd` or wrappers):

```
npm run lint
npm run gen-imports
npm run headers
npm run check-headers
npx webpack --config webpack.config.js
python3 tools/agent_control/verify.py --profile quick
python3 tools/agent_control/verify.py --profile smoke
node tools/agent_control/smoke.cjs
node tools/agent_control/smoke.cjs --probe tests/smoke/<file>.cjs --out build/<task-id>/<name>
git status | git diff ... | git log ... | git show ...   (read-only, one at a time)
```

Search with the Grep and Glob tools. Reviewers may run the read-only git commands and `smoke.cjs --probe ...` (no rebuilds).
Everything else is denied without a prompt; do not retry a denied command, work around it with file tools.

## Testing a change

- Every task adds or updates a browser probe `tests/smoke/<task-id>.cjs` that exercises the change
  through real input where it matters (keyboard shortcuts via `page.keyboard`, menus via clicks) and
  asserts results: menu entries present, history entries, pixel values via `getImageData()`, tool
  state, timings. See the header of `tools/agent_control/smoke.cjs` for the probe API. All probes run
  in the smoke gate, so a probe must be deterministic and finish in seconds.
- For performance tasks, the probe measures before/after on a fixed synthetic image (state size and
  iterations) and records both numbers in the report; it asserts the new path is not slower and the
  output pixels are identical (or within a stated tolerance) to the old path.
- Rebuild (`npx webpack ...`) before running probes; the smoke runner loads `build/web/bundle.js`.
- A clean build alone does not verify behavior. State which level each check ran at (direct method
  call vs real UI input).

## Report

Write `docs/scratch/<task-id>.md`, short: what changed and where (the production call path from the
UI entry point to the new code), the probe and its artifacts under `build/`, before/after numbers for
performance work, anything left out and why, and a final **What to check** note for the user:
menu path or key, action, expected result. Distinguish what you observed from what you inferred.

## Status

The supervisor sets task status. Workers finish by exiting; the supervisor runs the verifier, then an
independent reviewer decides done or revise. Stop and say what is missing if you lack a decision,
access or information; do not guess at product decisions the scope leaves open beyond choosing the
behavior Paint.NET 5.x has, labelled as such.
