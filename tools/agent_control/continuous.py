"""Sequential queue controller: review needs_review work, implement ready tasks, verify, repeat.

The lead (an interactive session) writes the queue. This loop never commits, never edits the
queue beyond status/attempt fields, and stops when the queue has no eligible work unless
--allow-planning lets a read-only planner propose one task at a time.
"""
import argparse
import contextlib
import hashlib
import json
from pathlib import Path
import re
import sys
import time
import uuid

import supervise as worker
from common import (QUEUE, ROOT, RUNS, STATUSES, STOP, RepositoryLease, atomic_json, capture, claude_command,
                    claude_env, content_fingerprint, control_hashes, git, instructions, load_registry, model_settings,
                    print_status, refresh_status, run_tree, structured_result, tool, utc)


def obj(properties):
    return {'type': 'object', 'properties': properties,
            'required': list(properties), 'additionalProperties': False}


TEXT = {'type': 'string', 'minLength': 1}
STRINGS = {'type': 'array', 'items': TEXT}
EVIDENCE = obj({'path': TEXT, 'detail': TEXT})
CHECKS = {'type': 'array', 'items': obj({
    'criterion': TEXT, 'passed': {'type': 'boolean'},
    'evidence': {'type': 'array', 'items': EVIDENCE}})}
TASK = obj({'id': TEXT, 'title': TEXT, 'kind': {'enum': ['extension', 'shortcut', 'performance', 'fix']},
            'scope': TEXT, 'production_files': {'type': 'array', 'items': TEXT, 'minItems': 1},
            'acceptance': {'type': 'array', 'items': TEXT, 'minItems': 1}, 'depends_on': STRINGS})
PLAN = obj({'decision': {'enum': ['task', 'blocked']}, 'reason': TEXT,
            'task': {'anyOf': [TASK, {'type': 'null'}]}})
REVIEW = obj({'decision': {'enum': ['accept', 'revise', 'blocked']}, 'reason': TEXT,
              'checks': CHECKS, 'warnings': STRINGS})
DONE_SUMMARY_FIELDS = ('id', 'title', 'kind', 'status', 'depends_on', 'accepted_at', 'production_files')


def schema_with_criteria(schema, criteria):
    """Constrain the reviewer to literal criterion labels, never paraphrases."""
    bound = json.loads(json.dumps(schema))
    bound['properties']['checks']['items']['properties']['criterion'] = {'type': 'string', 'enum': list(criteria)}
    return bound


class StopLoop(RuntimeError):
    def __init__(self, status, reason):
        self.status = status
        super().__init__(reason)


def format_duration(seconds):
    hours, remainder = divmod(max(0, int(seconds)), 3600)
    minutes, seconds = divmod(remainder, 60)
    return f'{hours}h {minutes:02d}m {seconds:02d}s'


def validate(value, schema):
    """Validate the small closed schema vocabulary used above, without packages."""
    if 'anyOf' in schema:
        for alternative in schema['anyOf']:
            try:
                validate(value, alternative)
                return
            except ValueError:
                pass
        raise ValueError('Response does not match any allowed schema')
    if 'enum' in schema and value not in schema['enum']:
        raise ValueError(f'Invalid value: {value!r}')
    kind = schema.get('type')
    expected = {'object': dict, 'array': list, 'string': str, 'boolean': bool, 'null': type(None)}
    if kind and type(value) is not expected[kind]:
        raise ValueError(f'Expected {kind}')
    if kind == 'object':
        if set(value) != set(schema['required']):
            raise ValueError('Missing or unexpected response fields')
        for key, child in schema['properties'].items():
            validate(value[key], child)
    elif kind == 'array':
        if len(value) < schema.get('minItems', 0):
            raise ValueError('Empty required list')
        for item in value:
            validate(item, schema['items'])
    elif kind == 'string' and not value.strip():
        raise ValueError('Empty required text')


def validate_queue(queue):
    tasks = queue['tasks']
    ids = [task['id'] for task in tasks]
    if len(ids) != len(set(ids)):
        raise ValueError('Duplicate task IDs')
    by_id = {task['id']: task for task in tasks}
    visited, visiting = set(), set()

    def visit(task_id):
        if task_id in visiting:
            raise ValueError('Cyclic task dependencies')
        if task_id in visited:
            return
        if task_id not in by_id:
            raise ValueError(f'Missing dependency: {task_id}')
        visiting.add(task_id)
        task = by_id[task_id]
        if not re.fullmatch(r'[a-z0-9][a-z0-9-]*', task_id):
            raise ValueError(f'Invalid task ID: {task_id}')
        if task['status'] not in STATUSES:
            raise ValueError(f'{task_id}: invalid status {task["status"]}')
        for field in ('title', 'scope', 'acceptance', 'verification'):
            if not task.get(field):
                raise ValueError(f'{task_id}: missing {field}')
        if task['verification'] not in ('quick', 'smoke'):
            raise ValueError(f'{task_id}: verification must be quick or smoke')
        if task['status'] not in ('done', 'blocked') and any('"' in c or '\n' in c for c in task['acceptance']):
            # Criteria become string literals in the strict review schema, which rejects both.
            raise ValueError(f'{task_id}: acceptance criteria cannot contain double quotes or newlines')
        if len(set(task['acceptance'])) != len(task['acceptance']):
            raise ValueError(f'{task_id}: acceptance criteria must be distinct')
        for dependency in task.get('depends_on', []):
            visit(dependency)
        visiting.remove(task_id)
        visited.add(task_id)

    for task_id in ids:
        visit(task_id)


def dependencies_done(task, queue):
    by_id = {t['id']: t for t in queue['tasks']}
    return all(by_id[d]['status'] == 'done' for d in task.get('depends_on', []))


def choose_action(queue):
    validate_queue(queue)
    for task in queue['tasks']:
        if task['status'] in ('in_progress', 'interrupted'):
            return 'interrupted', task
    for task in queue['tasks']:
        if task['status'] == 'needs_review' and dependencies_done(task, queue):
            return 'review', task
    for task in queue['tasks']:
        if task['status'] in ('ready', 'queued') and dependencies_done(task, queue):
            return 'implement', task
    return 'plan', None


def prompt_queue(queue):
    """Open tasks in full, done ones summarized; read-only passes can open agent/tasks.json."""
    tasks = []
    for task in queue['tasks']:
        if task['status'] != 'done':
            tasks.append(task)
        else:
            tasks.append({key: task[key] for key in DONE_SUMMARY_FIELDS if key in task})
    return {'tasks': tasks, 'note': 'Done tasks are summarized; agent/tasks.json has full records.'}


def require_checks(checks, criteria):
    if len(checks) != len(criteria) or {c['criterion'] for c in checks} != set(criteria):
        received = [c['criterion'] for c in checks]
        raise ValueError('Review must cover every exact acceptance criterion once: '
                         f'missing={[c for c in criteria if c not in received]!r}')
    for check in checks:
        if not check['passed'] or not check['evidence']:
            raise ValueError('Acceptance requires passing checks with evidence')
        for evidence in check['evidence']:
            path = Path(evidence['path'])
            resolved = (ROOT / path).resolve()
            if path.is_absolute() or not resolved.is_relative_to(ROOT) or not resolved.is_file():
                raise ValueError(f'Evidence must name an existing repo-relative file: {path}')


def runtime_file(name):
    parts = name.replace('\\', '/').split('/')
    if Path(name).is_absolute() or '..' in parts:
        return False
    normalized = '/'.join(parts)
    return (normalized.startswith(('js/src/', 'src/', 'css/')) and Path(name).suffix in ('.js', '.css'))


def apply_plan(queue, proposal, max_tasks):
    validate(proposal, PLAN)
    if proposal['decision'] != 'task' or proposal['task'] is None:
        raise ValueError('Expected one concrete next task')
    task = proposal['task']
    if not any(runtime_file(name) for name in task['production_files']):
        raise ValueError('A task must change app code under js/src/, src/ or css/, not only tests or docs')
    if any(t['id'] == task['id'] for t in queue['tasks']):
        raise ValueError('Planner reused an existing task ID')
    if any(t.get('scope', '').strip() == task['scope'].strip() for t in queue['tasks']):
        raise ValueError('Planner repeated an existing task scope')
    if len(queue['tasks']) >= max_tasks:
        raise StopLoop('limit_reached', 'Task queue size limit reached')
    by_id = {t['id']: t for t in queue['tasks']}
    if any(d not in by_id or by_id[d]['status'] != 'done' for d in task['depends_on']):
        raise ValueError('Proposed task must have completed dependencies')
    queue['tasks'].append(dict(task, status='ready', verification='smoke', proposed_by='planner',
                               proposed_at=utc(), loop_attempts=0))
    validate_queue(queue)


ROLE_TEXT = {
    'plan': (
        'You are the read-only PLANNER. Propose exactly one bounded next task from the requests ledger '
        '(docs/requests/) and agent/BACKLOG.md that is not already queued or done. Prefer items the lead '
        'marked as approved. Write the scope as a precise brief (where in the code, what changes, what '
        'stays unchanged, evidence to produce) and 2 to 4 observable acceptance criteria without double '
        'quotes. Use decision blocked with the reason if nothing approved remains.'),
    'review': (
        'You are the independent read-only REVIEWER. Read the task, the worker report under docs/scratch/, '
        'the full diff in the run directory (after.patch), the verification log, and the code itself. '
        'Check every acceptance criterion against the actual call path and behavior, not the report. '
        'You may rerun a worker probe with `node tools/agent_control/smoke.cjs --probe tests/smoke/<file> '
        '--out build/review/<task-id>` and view its screenshots. Also check AGENTS.md style rules, that no '
        'unrelated behavior changed, and that the change is reachable from the UI. Decide accept only if '
        'every criterion passes with evidence. Each checks[].evidence[].path must be an existing '
        'repo-relative file, never a directory. For a smoke rerun cite its console.log or an exact screenshot '
        'filename, rather than the output directory. Use revise with a specific, actionable reason the worker can '
        'fix; use blocked only for missing access or a decision only the user can make. For an accepted '
        'change, list remaining limitations or follow-up suggestions in warnings, or return an empty list. Copy each '
        'checks[].criterion verbatim from the schema enum.'),
}


class Controller:
    def __init__(self, args, registry, lease, run_dir):
        self.started_monotonic = time.monotonic()
        self.args, self.registry, self.lease, self.run_dir = args, registry, lease, run_dir
        self.expected = QUEUE.read_bytes()
        self.queue = json.loads(self.expected)
        self.controls = control_hashes()
        self.deadline = time.monotonic() + args.total_minutes * 60 if args.total_minutes else float('inf')
        self.state = {'status': 'running', 'started_at': utc(), 'cycles': 0, 'completed_tasks': [], 'events': [],
                      'requested_models': {role: model_settings(role, registry)
                                           for role in ('worker', 'planner', 'reviewer')}}

    def check(self):
        self.lease.check()
        if STOP.exists():
            raise StopLoop('cancelled', 'STOP requested')
        if time.monotonic() >= self.deadline:
            raise StopLoop('limit_reached', 'Total time limit reached')
        if QUEUE.read_bytes() != self.expected:
            raise StopLoop('blocked', 'Queue changed externally; preserved without overwrite')
        if control_hashes() != self.controls:
            raise StopLoop('blocked', 'Harness controls or shared instructions changed')

    def save(self):
        self.check()
        validate_queue(self.queue)
        atomic_json(QUEUE, self.queue)
        self.expected = QUEUE.read_bytes()
        refresh_status()

    def event(self, phase, **details):
        elapsed = round(time.monotonic() - self.started_monotonic, 1)
        self.state.update(elapsed_seconds=elapsed, elapsed=format_duration(elapsed))
        event = {'phase': phase, **details, 'elapsed': self.state['elapsed'], 'at': utc()}
        self.state['events'].append(event)
        atomic_json(self.run_dir / 'result.json', self.state)
        print(json.dumps(event), flush=True)
        if phase == 'accepted':
            warnings = details['warnings']
            summary = f'{details["task"]} | ' + (' | '.join(warnings) if warnings else 'Review accepted')
            print_status('warning' if warnings else 'passed', summary)
        elif phase in ('blocked', 'retry_queued', 'review_evidence_retry'):
            print_status('blocked' if phase == 'blocked' else 'warning',
                         f'{details["task"]} | {details["reason"]}')

    def phase_directory(self, phase):
        path = self.run_dir / f'{self.state["cycles"]:04d}-{phase}-{uuid.uuid4().hex[:6]}'
        path.mkdir()
        return path

    def phase_result(self, result, label):
        if result['reason'] == 'cancelled':
            raise StopLoop('cancelled', f'{label} cancelled')
        if result['reason'] == 'timeout':
            raise StopLoop('interrupted', f'{label} timed out; no automatic restart')
        if result['exit_code'] != 0:
            raise StopLoop('blocked', f'{label} failed; inspect the saved logs')

    def verify(self, profile):
        self.check()
        phase = self.phase_directory('verify')
        before = content_fingerprint()
        result = run_tree([tool(self.registry, 'python'), str(ROOT / 'tools/agent_control/verify.py'),
                           '--profile', profile], cwd=ROOT, stdin_path=None,
                          stdout_path=phase / 'verification.log', stderr_path=phase / 'stderr.log',
                          deadline=min(self.deadline, time.monotonic() + self.args.verification_minutes * 60))
        self.check()
        if content_fingerprint() != before:
            raise StopLoop('blocked', 'Source changed during verification')
        return {'profile': profile, 'passed': result['reason'] == 'exited' and result['exit_code'] == 0,
                'log': (phase / 'verification.log').relative_to(ROOT).as_posix(), 'verified_content': before}

    def ask(self, role, payload, schema, criteria=None):
        self.check()
        if criteria:
            schema = schema_with_criteria(schema, criteria)
        phase = self.phase_directory(role)
        capture(phase, 'before')
        before = content_fingerprint()
        prompt = (instructions() + '\n\n' + ROLE_TEXT[role] + '\n'
                  'Do not edit files, build, or delegate. Return only the requested JSON.\n\n'
                  f'Context:\n```json\n{json.dumps(payload, indent=2)}\n```\n')
        (phase / 'prompt.txt').write_text(prompt, encoding='utf-8')
        atomic_json(phase / 'schema.json', schema)
        command = claude_command(self.registry, 'planner' if role == 'plan' else 'reviewer',
                                 read_only=True, schema=schema)
        minutes = self.args.plan_minutes if role == 'plan' else self.args.review_minutes
        result = run_tree(command, cwd=ROOT, stdin_path=phase / 'prompt.txt', stdout_path=phase / 'response.json',
                          stderr_path=phase / 'stderr.log', deadline=min(self.deadline, time.monotonic() + minutes * 60),
                          env=claude_env())
        self.phase_result(result, role)
        self.check()
        if content_fingerprint() != before:
            raise StopLoop('blocked', f'Read-only {role} pass changed source')
        answer = structured_result(json.loads((phase / 'response.json').read_text(encoding='utf-8')))
        validate(answer, schema)
        atomic_json(phase / 'decision.json', answer)
        self.event(role, decision=answer['decision'], evidence=(phase / 'decision.json').relative_to(ROOT).as_posix())
        return answer

    def task_verification(self, task):
        if task.get('last_run'):
            path = ROOT / task['last_run'] / 'result.json'
            if path.is_file():
                result = json.loads(path.read_text(encoding='utf-8'))
                if result.get('status') == 'needs_review' and result.get('verified_content') == content_fingerprint():
                    return {'profile': task['verification'], 'passed': True,
                            'log': task['last_run'] + '/verification.log',
                            'verified_content': result['verified_content']}
        return self.verify(task['verification'])

    def review(self, task):
        verification = self.task_verification(task)
        if not verification['passed']:
            self.retry(task, 'Verification no longer passes; read ' + verification['log'])
            return
        payload = {'task': task, 'verification': verification,
                   'diff': (task.get('last_run') or '') + '/after.patch',
                   'report': f'docs/scratch/{task["id"]}.md'}
        answer = self.ask('review', payload, REVIEW, task['acceptance'])
        if answer['decision'] == 'accept':
            try:
                require_checks(answer['checks'], task['acceptance'])
            except ValueError as error:
                # Give the reviewer one chance to correct the invalid acceptance evidence.
                self.event('review_evidence_retry', task=task['id'], reason=str(error))
                payload.update(previous_review=answer, review_validation_error=str(error),
                               correction_request='Check the previous review and return a corrected decision. '
                               'Cite individual existing files for each evidence entry. '
                               'Use the actual console.log or screenshot path for a probe rerun.')
                answer = self.ask('review', payload, REVIEW, task['acceptance'])
        if answer['decision'] == 'accept':
            require_checks(answer['checks'], task['acceptance'])
            task.update(status='done', review=answer, accepted_at=utc(), accepted_verification=verification)
            task.pop('last_failure', None)
            self.state['completed_tasks'].append(task['id'])
            self.save()
            self.event('accepted', task=task['id'], warnings=answer['warnings'])
            if task.get('stop_after_review') is True:
                raise StopLoop('milestone_reached', f'Accepted {task["id"]}; stopped at the requested boundary')
        elif answer['decision'] == 'revise':
            task.setdefault('review_history', []).append({'at': utc(), 'reason': answer['reason']})
            self.retry(task, answer['reason'])
        else:
            task.update(status='blocked', blocker=answer['reason'], review=answer)
            self.save()
            self.event('blocked', task=task['id'], reason=answer['reason'])

    def retry(self, task, reason):
        task['last_failure'] = reason
        if task.get('loop_attempts', 0) >= self.args.max_attempts:
            task.update(status='blocked', blocker='Attempt limit: ' + reason)
            self.save()
            self.event('blocked', task=task['id'], reason=task['blocker'])
            return
        task['status'] = 'ready'
        self.save()
        self.event('retry_queued', task=task['id'], reason=reason)

    def implement(self, task):
        if task.get('loop_attempts', 0) >= self.args.max_attempts:
            task.update(status='blocked', blocker='Attempt limit reached')
            self.save()
            self.event('blocked', task=task['id'], reason=task['blocker'])
            return
        remaining = (self.deadline - time.monotonic()) / 60 if self.deadline != float('inf') else self.args.minutes
        minutes = int(min(self.args.minutes, remaining))
        if minutes < 1:
            raise StopLoop('limit_reached', 'Less than one minute remains')
        task['loop_attempts'] = task.get('loop_attempts', 0) + 1
        self.save()
        self.event('implement', task=task['id'], attempt=task['loop_attempts'])
        results = []
        phase = self.phase_directory('worker')
        with (phase / 'supervisor.log').open('w', encoding='utf-8') as log, contextlib.redirect_stdout(log):
            worker.main(['--task', task['id'], '--minutes', str(minutes),
                         '--verification-minutes', str(self.args.verification_minutes), '--execute', '--allow-dirty'],
                        lease=self.lease, result_sink=results, overall_deadline=self.deadline)
        result = results[0]
        if hashlib.sha256(QUEUE.read_bytes()).hexdigest() != result.get('queue_sha256'):
            raise StopLoop('blocked', 'Queue/control conflict after worker; inspect logs')
        self.expected = QUEUE.read_bytes()
        self.queue = json.loads(self.expected)
        task = next(t for t in self.queue['tasks'] if t['id'] == task['id'])
        self.event('worker_finished', task=task['id'], status=result['status'], run=task.get('last_run'))
        if result['status'] in ('needs_review', 'verification_failed'):
            return
        if STOP.exists() or result.get('worker', {}).get('reason') == 'cancelled':
            raise StopLoop('cancelled', 'Worker cancelled')
        if result['status'] == 'interrupted':
            raise StopLoop('interrupted', 'Worker timed out or was interrupted; inspect ' + task.get('last_run', 'logs'))
        if result['status'] == 'blocked':
            self.event('blocked', task=task['id'], reason=task.get('blocker') or 'Worker blocked; inspect logs')
        # A blocked task stays blocked for the lead; independent tasks continue.

    def plan(self):
        if not self.args.allow_planning:
            raise StopLoop('queue_empty', 'No eligible tasks; the lead should queue more work')
        proposal = self.ask('plan', {'queue': prompt_queue(self.queue)}, PLAN)
        if proposal['decision'] == 'blocked':
            raise StopLoop('blocked', 'Planner: ' + proposal['reason'])
        apply_plan(self.queue, proposal, self.args.max_tasks)
        self.save()

    def run(self):
        try:
            while True:
                self.check()
                if self.args.max_cycles and self.state['cycles'] >= self.args.max_cycles:
                    raise StopLoop('limit_reached', 'Cycle limit reached; queue preserved')
                self.state['cycles'] += 1
                action, task = choose_action(self.queue)
                self.event('dispatch', action=action, task=task['id'] if task else None)
                if action == 'interrupted':
                    raise StopLoop('interrupted', f'Inspect interrupted task {task["id"]} before resuming')
                if action == 'review':
                    self.review(task)
                elif action == 'implement':
                    self.implement(task)
                else:
                    self.plan()
        except StopLoop as stopped:
            self.state.update(status=stopped.status, reason=str(stopped))
        except KeyboardInterrupt:
            self.state.update(status='cancelled', reason='Keyboard interrupt')
        except Exception as error:
            self.state.update(status='blocked', reason=f'{type(error).__name__}: {error}')
        finally:
            elapsed = round(time.monotonic() - self.started_monotonic, 1)
            self.state.update(elapsed_seconds=elapsed, elapsed=format_duration(elapsed), finished_at=utc())
            atomic_json(self.run_dir / 'result.json', self.state)
            with contextlib.suppress(OSError, ValueError):
                refresh_status()
        return self.state


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--minutes', type=int, choices=range(1, 121), default=45, metavar='1..120',
                        help='worker budget per attempt')
    parser.add_argument('--verification-minutes', type=int, choices=range(1, 61), default=15, metavar='1..60')
    parser.add_argument('--review-minutes', type=int, choices=range(1, 61), default=15, metavar='1..60')
    parser.add_argument('--plan-minutes', type=int, choices=range(1, 61), default=10, metavar='1..60')
    parser.add_argument('--max-attempts', type=int, default=3)
    parser.add_argument('--max-tasks', type=int, default=500)
    parser.add_argument('--max-cycles', type=int, default=0, help='0 continues until the queue is empty or blocked')
    parser.add_argument('--total-minutes', type=int)
    parser.add_argument('--allow-planning', action='store_true',
                        help='let a read-only planner propose a task when nothing is eligible')
    parser.add_argument('--execute', action='store_true')
    parser.add_argument('--allow-dirty', action='store_true')
    args = parser.parse_args(argv)
    registry = load_registry()
    queue = json.loads(QUEUE.read_text(encoding='utf-8'))
    action, task = choose_action(queue)
    if not args.execute:
        print(json.dumps({'mode': 'preview; no AI launched', 'next_action': action,
                          'task': task['id'] if task else None, 'settings': vars(args),
                          'requested_models': {role: model_settings(role, registry)
                                               for role in ('worker', 'planner', 'reviewer')}}, indent=2))
        return 0
    if STOP.exists():
        print_status('warning', f'Remove the cancellation file after review: {STOP}', stream=sys.stderr)
        return 2
    if git('status', '--porcelain') and not args.allow_dirty:
        raise RuntimeError('Review existing changes and use --allow-dirty to preserve them alongside this run')
    with RepositoryLease(ROOT) as lease:
        run_dir = RUNS / ('loop-' + time.strftime('%Y%m%dT%H%M%S') + '-' + uuid.uuid4().hex[:6])
        run_dir.mkdir(parents=True)
        result = Controller(args, registry, lease, run_dir).run()
    blocked = sum(event['phase'] == 'blocked' for event in result['events'])
    warnings = sum(len(event.get('warnings', [])) for event in result['events'])
    completed = len(result['completed_tasks'])
    if result['status'] == 'blocked' or blocked:
        outcome = 'blocked'
    elif warnings or not completed or result['status'] not in ('queue_empty', 'milestone_reached'):
        outcome = 'warning'
    else:
        outcome = 'passed'
    print_status(outcome, f'Run duration: {result["elapsed"]} | Status: {result["status"]} | '
                 f'{result.get("reason", "")} | Tasks completed this run: {completed} | '
                 f'Blocked: {blocked} | Review warnings: {warnings} | Logs: {run_dir.relative_to(ROOT)}')
    return 0 if result['status'] in ('queue_empty', 'milestone_reached') else 1


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (OSError, RuntimeError, ValueError) as error:
        print_status('blocked', f'CONTINUOUS RUN REFUSED: {error}', stream=sys.stderr)
        sys.exit(2)
