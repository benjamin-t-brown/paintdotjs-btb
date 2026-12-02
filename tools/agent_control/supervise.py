"""Run one bounded Claude Code worker on one ready task, then the registered verifier."""
import argparse
import hashlib
import json
import os
import sys
import time
import uuid
from datetime import datetime, timezone

from common import (QUEUE, ROOT, RUNS, STOP, RepositoryLease, atomic_json, capture, claude_command, claude_env,
                    content_fingerprint, control_hashes, git, instructions, load_registry, print_status, refresh_status,
                    run_tree, successful_transcript, tool, utc)


def select_task(queue, task_id):
    task = next((t for t in queue['tasks'] if t['id'] == task_id), None)
    if task is None:
        raise ValueError(f'Unknown task: {task_id}')
    if task['status'] not in ('ready', 'queued'):
        raise ValueError(f'Task {task_id} is {task["status"]}; only ready/queued tasks can be dispatched')
    by_id = {t['id']: t for t in queue['tasks']}
    pending = [d for d in task.get('depends_on', []) if by_id.get(d, {}).get('status') != 'done']
    if pending:
        raise ValueError(f'Dependencies not done: {pending}')
    return task


def make_prompt(task, minutes, run_dir):
    """The shared instructions carry the rules; this adds the task and per-run mechanics."""
    feedback = ''
    if task.get('last_failure'):
        feedback = ('\nThis is a retry. The previous attempt was rejected for this reason; fix it first:\n'
                    + task['last_failure'] + '\n')
    return (f'{instructions()}\n\n# Assigned task\n\n```json\n{json.dumps(task, indent=2)}\n```\n{feedback}\n'
            f'You are the WORKER for this task only. Budget: {minutes:.0f} minutes. '
            f'Your run directory is {run_dir.relative_to(ROOT).as_posix()}/ (put scratch files under '
            f'build/{task["id"]}/). Bash is limited to the commands listed in agent/RULES.md, run verbatim '
            'from the repo root with no pipes, chaining or wrappers; anything else is denied. Do not retry '
            'a denied command. After you exit the supervisor runs '
            f'`verify.py --profile {task["verification"]}` itself: report it as pending, do not claim it '
            'passed. If you lack access, a decision or information, stop and say exactly what is missing. '
            f'Write the report to docs/scratch/{task["id"]}.md and end your reply with changed files, '
            'evidence paths, checks run, unknowns and next action.\n')


def main(argv=None, *, lease=None, result_sink=None, overall_deadline=float('inf')):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--task', required=True)
    parser.add_argument('--minutes', type=int, choices=range(1, 121), default=45, metavar='1..120')
    parser.add_argument('--verification-minutes', type=int, choices=range(1, 61), default=15, metavar='1..60')
    parser.add_argument('--execute', action='store_true', help='Actually launch the AI worker')
    parser.add_argument('--allow-dirty', action='store_true', help='Work alongside existing edits')
    args = parser.parse_args(argv)
    registry = load_registry()
    queue_bytes = QUEUE.read_bytes()
    queue = json.loads(queue_bytes)
    task = select_task(queue, args.task)
    run_id = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S') + f'-{task["id"]}-{uuid.uuid4().hex[:6]}'
    run_dir = RUNS / run_id
    command = claude_command(registry, 'worker', read_only=False)
    if not args.execute:
        print(json.dumps({'mode': 'preview; no worker launched', 'task': task['id'], 'command': command,
                          'worker_minutes': args.minutes, 'verification_minutes': args.verification_minutes,
                          'logs': str(run_dir)}, indent=2))
        return 0
    if STOP.exists():
        print_status('warning', f'Remove the cancellation file after review: {STOP}', stream=sys.stderr)
        return 2
    if git('status', '--porcelain') and not args.allow_dirty:
        raise RuntimeError('Repository has edits. Review them, then use --allow-dirty if appropriate.')
    owned_lease = lease is None
    if owned_lease:
        lease = RepositoryLease(ROOT).__enter__()
    lease.check()
    result = {'run_id': run_id, 'task': task['id'], 'started': utc(), 'command': command, 'status': 'interrupted'}
    expected_queue = queue_bytes
    try:
        if QUEUE.read_bytes() != queue_bytes:
            raise RuntimeError('Queue changed before dispatch')
        run_dir.mkdir(parents=True)
        capture(run_dir, 'before')
        prompt_file = run_dir / 'prompt.txt'
        prompt_file.write_text(make_prompt(task, args.minutes, run_dir), encoding='utf-8')
        task.update(status='in_progress', run_id=run_id, started=utc())
        atomic_json(QUEUE, queue)
        expected_queue = QUEUE.read_bytes()
        controls_before = control_hashes()
        deadline = min(overall_deadline, time.monotonic() + args.minutes * 60)
        env = claude_env({'PDJ_TASK_ID': task['id']})
        result['worker'] = run_tree(command, cwd=ROOT, stdin_path=prompt_file,
                                    stdout_path=run_dir / 'worker.jsonl', stderr_path=run_dir / 'worker.stderr.log',
                                    deadline=deadline, env=env)
        worker = result['worker']
        if control_hashes() != controls_before:
            raise RuntimeError('Worker changed harness controls or shared instructions; verification refused')
        if QUEUE.read_bytes() != expected_queue:
            raise RuntimeError('Queue changed during worker execution; verification refused')
        if worker['reason'] == 'exited' and worker['exit_code'] == 0 and successful_transcript(run_dir / 'worker.jsonl'):
            verified_content = content_fingerprint()
            result['verification'] = run_tree(
                [tool(registry, 'python'), str(ROOT / 'tools/agent_control/verify.py'), '--profile', task['verification']],
                cwd=ROOT, stdin_path=None, stdout_path=run_dir / 'verification.log',
                stderr_path=run_dir / 'verification.stderr.log',
                deadline=min(overall_deadline, time.monotonic() + args.verification_minutes * 60))
            if content_fingerprint() != verified_content:
                raise RuntimeError('Source changed during verification')
            verified = result['verification']
            if verified['reason'] == 'exited' and verified['exit_code'] == 0:
                result['status'] = 'needs_review'
                result['verified_content'] = verified_content
            else:
                result['status'] = 'verification_failed' if verified['reason'] == 'exited' else 'interrupted'
        elif worker['reason'] == 'exited':
            result['status'] = 'blocked'
        else:
            result['status'] = 'interrupted'
    except KeyboardInterrupt:
        result['error'] = 'Cancelled by keyboard interrupt'
    except Exception as error:
        result['status'] = 'blocked'
        result['error'] = f'{type(error).__name__}: {error}'
    finally:
        result['finished'] = utc()
        if run_dir.exists():
            try:
                capture(run_dir, 'after')
            except Exception as error:
                result['capture_error'] = str(error)
                result['status'] = 'blocked'
            if QUEUE.read_bytes() == expected_queue:
                # A failed verifier returns the task to ready so the controller can retry with feedback.
                status = 'ready' if result['status'] == 'verification_failed' else result['status']
                task.update(status=status, finished=utc(), last_run=run_dir.relative_to(ROOT).as_posix())
                if result['status'] == 'verification_failed':
                    task['last_failure'] = ('The registered verifier failed after your previous attempt; read '
                                            + task['last_run'] + '/verification.log and fix the failure.')
                elif result['status'] == 'blocked':
                    task['blocker'] = result.get('error') or 'Worker exited without a successful result; inspect ' + task['last_run']
                atomic_json(QUEUE, queue)
                result['queue_sha256'] = hashlib.sha256(QUEUE.read_bytes()).hexdigest()
            else:
                result['queue_conflict'] = 'Queue changed externally; preserved without overwrite'
                result['status'] = 'blocked'
            atomic_json(run_dir / 'result.json', result)
            try:
                refresh_status()
            except (OSError, ValueError) as error:
                result['status_summary_error'] = str(error)
                atomic_json(run_dir / 'result.json', result)
        if owned_lease:
            lease.__exit__()
    if result_sink is not None:
        result_sink.append(result)
    print(json.dumps({k: v for k, v in result.items() if k != 'command'}, indent=2))
    if result['status'] == 'needs_review' and not result.get('status_summary_error'):
        print_status('passed', f'{task["id"]} | Verification passed | Review pending')
    elif result['status'] == 'blocked':
        print_status('blocked', f'{task["id"]} | {result.get("error") or result["status"]}')
    else:
        detail = result.get('status_summary_error') or result['status'].replace('_', ' ')
        print_status('warning', f'{task["id"]} | {detail}')
    return 0 if result['status'] == 'needs_review' else 1


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (OSError, RuntimeError, ValueError) as error:
        print_status('blocked', f'SUPERVISOR REFUSED: {error}', stream=sys.stderr)
        sys.exit(2)
