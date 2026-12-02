"""Write agent/RUN_STATUS.md from agent/tasks.json and the latest loop result."""
import json
from pathlib import Path
import sys


def write_summary(root):
    root = Path(root)
    queue = json.loads((root / 'agent/tasks.json').read_text(encoding='utf-8'))
    lines = ['# Current run status (generated)', '',
             'Derived from agent/tasks.json and the latest loop result; do not edit by hand.', '',
             '## Open', '']
    open_tasks = [t for t in queue['tasks'] if t['status'] != 'done']
    for task in open_tasks:
        extra = f' — {task["blocker"]}' if task.get('blocker') else ''
        extra += f' (attempts {task["loop_attempts"]})' if task.get('loop_attempts') else ''
        lines.append(f'- {task["id"]}: **{task["status"]}** — {task["title"]}{extra}')
    if not open_tasks:
        lines.append('- none')
    lines += ['', '## Recently done', '']
    done = sorted((t for t in queue['tasks'] if t['status'] == 'done'),
                  key=lambda t: t.get('accepted_at', ''), reverse=True)[:10]
    for task in done:
        lines.append(f'- {task["id"]}: {task["title"]} (accepted {task.get("accepted_at", "?")})')
    if not done:
        lines.append('- none')
    runs = sorted((root / 'build/agent-runs').glob('loop-*/result.json'), key=lambda p: p.stat().st_mtime)
    if runs:
        result = json.loads(runs[-1].read_text(encoding='utf-8'))
        lines += ['', '## Latest loop', '',
                  f'- {runs[-1].parent.name}: {result.get("status")} — {result.get("reason", "")}',
                  f'- elapsed {result.get("elapsed", "?")}, completed {len(result.get("completed_tasks", []))}']
    (root / 'agent/RUN_STATUS.md').write_text('\n'.join(lines) + '\n', encoding='utf-8')


if __name__ == '__main__':
    write_summary(Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parents[2])
