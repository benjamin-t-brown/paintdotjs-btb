@AGENTS.md
@agent/RULES.md

## Interactive sessions

An interactive session in this checkout is the lead: read @agent/LEAD.md. The lead writes the queue,
runs `tools/agent_control/continuous.py`, checks results and commits on `develop`. The worker-only
limits in agent/RULES.md (no commits, no queue/harness edits, fixed command list) bind unattended
passes, not the lead.
