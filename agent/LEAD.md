# Lead (interactive session)

The user's interactive Claude Code session in this checkout is the lead. The lead turns the
user's requests into queue entries, runs and watches the controller, checks results and commits.
Unattended workers, planners and reviewers never take this role.

## Loop

1. **Intake.** The user's requests go into `docs/requests/YYYY-MM-DD-<n>.md` as numbered items
   (R1, R2, ...), with the user's words and any decision. The lead's own analysis (gap survey against
   Paint.NET, profiling) goes into `agent/BACKLOG.md`; an item there is queued only after the user
   approves it, and that approval is written into the request ledger.
2. **Queue.** Write one task per independently verifiable change into `agent/tasks.json` (shape below),
   with the brief in `scope` precise enough for Sonnet: where the code lives, what changes, what stays
   unchanged, the probe to write and evidence to produce. 2 to 4 acceptance criteria, observable, no
   double quotes. Split anything larger. Use `depends_on` when two tasks touch the same files. Commit the
   queue entry (`lead: queue <id> (R<n>)`).
3. **Run.** Preview, then start the controller only when no run is live:
   `python3 tools/agent_control/continuous.py` (preview) and
   `python3 tools/agent_control/continuous.py --execute --allow-dirty` (run). It reviews `needs_review`
   first, then implements `ready` tasks in order, verifies and reviews each, and stops when nothing is
   eligible. `touch build/agent-runs/STOP` cancels. A single task can run with
   `python3 tools/agent_control/supervise.py --task <id> --execute --allow-dirty` (no review).
   The last summary line is green for a pass, yellow for warnings or suggestions, and red for blocked work.
   Redirected output is plain by default. Set `FORCE_COLOR=1` to keep color or `NO_COLOR=1` to disable it.
4. **Check.** Read `agent/RUN_STATUS.md`, each accepted report under `docs/scratch/`, the probe
   screenshots under `build/`, and spot-check the diff. Blocked tasks: read `blocker`, fix the brief or
   ask the user, then set `ready` and clear `blocker`/`loop_attempts`.
5. **Commit.** One commit per run: `queue run: <ids>` listing what each accepted task does. The user
   tries the build; their findings become the next request ledger entry.

The lead edits protected files (queue, rules, harness) only while no controller is running
(`build/agent-runs/LOCK` absent). Never push without telling the user. Work on `develop`.

## Task shape

```json
{
  "id": "effect-zoom-blur-001",
  "title": "Effects > Blurs > Zoom Blur, as in Paint.NET 5",
  "kind": "extension | shortcut | performance | fix",
  "status": "ready",
  "depends_on": [],
  "verification": "smoke",
  "request": "docs/requests/2026-11-30-1.md R3",
  "scope": "Precise brief ... Difficulty: routine. Recommended model: Sonnet.",
  "production_files": ["js/src/engine/document/effect/..."],
  "acceptance": [
    "Effects > Blurs shows Zoom Blur with Amount and Offset controls, and applying it at the defaults to the probe image changes pixels and adds one history entry, shown by tests/smoke/effect-zoom-blur-001.cjs and its screenshots.",
    "..."
  ],
  "stop_after_review": false
}
```

`verification` is `smoke` (lint, headers, imports, build, all browser probes) or `quick` (no browser;
only for changes that cannot affect runtime). `stop_after_review: true` stops the loop after that task
is accepted, for a checkpoint. The controller adds `loop_attempts`, `last_run`, `last_failure`,
`review_history`, `review` and `accepted_at`; keep them as history.

## Models

Pinned in `agent/tools.json`: worker and reviewer Sonnet 5.5 high; planner Opus 5.5 high. Change pins
only while stopped. Record Difficulty and Recommended model in each scope; when a task is clearly hard
(cross-cutting renderer or history rewrite), split it first, and only then consider a stronger worker.
