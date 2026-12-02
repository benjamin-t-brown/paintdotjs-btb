"""Synthetic end-to-end tests of the queue controller with a fake claude CLI and stub verifier.

Each case builds a throwaway git repository holding copies of the harness, runs
continuous.py --execute in it, and checks queue state. No AI is launched.
Run: python3 tools/agent_control/test_harness.py
"""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import textwrap
import unittest

HERE = Path(__file__).resolve().parent

FAKE_CLAUDE = r'''#!/usr/bin/env python3
import json, os, sys
from pathlib import Path
argv = sys.argv[1:]
prompt = sys.stdin.read()
mode = os.environ.get('FAKE_MODE', 'accept')
state = Path(os.environ['FAKE_STATE'])
calls = json.loads(state.read_text()) if state.exists() else []
if '--json-schema' in argv:
    schema = json.loads(argv[argv.index('--json-schema') + 1])
    criteria = schema['properties'].get('checks', {}).get('items', {}).get('properties', {}).get('criterion', {}).get('enum', [])
    reviews = sum(1 for c in calls if c == 'review')
    calls.append('review')
    decision = 'accept'
    if mode == 'revise_once' and reviews == 0:
        decision = 'revise'
    if mode == 'always_revise':
        decision = 'revise'
    evidence_path = ('js/src' if mode == 'invalid_evidence' or (mode == 'invalid_evidence_once' and reviews == 0)
                     else 'js/src/Feature.js')
    if mode == 'invalid_evidence_once' and reviews == 1 and 'review_validation_error' in prompt:
        Path('build/saw-review-feedback').write_text('yes')
    answer = {'decision': decision, 'reason': 'fake ' + decision,
              'warnings': ['Check the remaining example.'] if mode == 'warn' else [],
              'checks': [{'criterion': c, 'passed': decision == 'accept',
                          'evidence': [{'path': evidence_path, 'detail': 'fake'}]} for c in criteria]}
    print(json.dumps({'type': 'result', 'subtype': 'success', 'is_error': False, 'structured_output': answer}))
else:
    calls.append('worker')
    Path('js/src').mkdir(parents=True, exist_ok=True)
    with open('js/src/Feature.js', 'a') as stream:
        stream.write('// attempt %d\n' % calls.count('worker'))
    if mode == 'tamper':
        Path('agent/RULES.md').write_text('changed')
    if 'This is a retry' in prompt:
        Path('build').mkdir(exist_ok=True)
        Path('build/saw-feedback').write_text('yes')
    print(json.dumps({'type': 'result', 'subtype': 'success', 'is_error': False, 'result': 'done'}))
state.write_text(json.dumps(calls))
'''

STUB_VERIFY = '''import os, sys
sys.exit(1 if os.environ.get('FAKE_VERIFY') == 'fail' else 0)
'''


def task(task_id, **extra):
    return dict({'id': task_id, 'title': task_id, 'kind': 'extension', 'status': 'ready', 'depends_on': [],
                 'verification': 'smoke', 'scope': 'scope of ' + task_id,
                 'production_files': ['js/src/Feature.js'],
                 'acceptance': [f'{task_id} works.', f'{task_id} is reachable.']}, **extra)


class Harness(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        tools = self.root / 'tools/agent_control'
        tools.mkdir(parents=True)
        for name in ('common.py', 'supervise.py', 'continuous.py', 'status_summary.py', 'smoke.cjs',
                     'smoke-electron-main.cjs'):
            shutil.copy(HERE / name, tools / name)
        (tools / 'verify.py').write_text(STUB_VERIFY)
        (self.root / 'agent').mkdir()
        fake = self.root / 'fake_claude.py'
        fake.write_text(FAKE_CLAUDE)
        fake.chmod(0o755)
        (self.root / 'agent/tools.json').write_text(json.dumps({
            'tools': {'claude': str(fake), 'python': sys.executable, 'node': 'node', 'npm': 'npm', 'npx': 'npx'},
            'agent_models': {r: {'model': 'fake', 'effort': 'high'} for r in ('worker', 'planner', 'reviewer')}}))
        for name in ('AGENTS.md', 'CLAUDE.md', 'agent/RULES.md', 'agent/LEAD.md'):
            (self.root / name).write_text(name + '\n')
        (self.root / '.gitignore').write_text('/build/\n/state.json\n')
        subprocess.run(['git', 'init', '-q'], cwd=self.root, check=True)
        subprocess.run(['git', 'add', '-A'], cwd=self.root, check=True)
        subprocess.run(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false',
                        'commit', '-qm', 'init'],
                       cwd=self.root, check=True)

    def tearDown(self):
        self.temp.cleanup()

    def run_loop(self, tasks, *args, **env):
        (self.root / 'agent/tasks.json').write_text(json.dumps({'schema_version': 1, 'tasks': tasks}))
        environment = dict(os.environ, FAKE_STATE=str(self.root / 'state.json'), PDJ_AGENT_ROOT=str(self.root), **env)
        environment.pop('CLAUDE_CODE_EFFORT_LEVEL', None)
        for color_option in ('FORCE_COLOR', 'NO_COLOR'):
            if color_option not in env:
                environment.pop(color_option, None)
        completed = subprocess.run([sys.executable, str(self.root / 'tools/agent_control/continuous.py'),
                                    '--execute', '--allow-dirty', *args],
                                   cwd=self.root, env=environment, capture_output=True, text=True, timeout=120)
        self.output = completed.stdout + completed.stderr
        queue = json.loads((self.root / 'agent/tasks.json').read_text())
        return {t['id']: t for t in queue['tasks']}

    def test_accepts_in_dependency_order_then_stops_on_empty_queue(self):
        tasks = self.run_loop([task('b-001', depends_on=['a-001']), task('a-001')])
        self.assertEqual(tasks['a-001']['status'], 'done', self.output)
        self.assertEqual(tasks['b-001']['status'], 'done', self.output)
        self.assertLess(tasks['a-001']['accepted_at'], tasks['b-001']['accepted_at'])
        self.assertIn('queue_empty', self.output)
        self.assertTrue(self.output.splitlines()[-1].startswith('PASSED |'))
        self.assertTrue((self.root / tasks['a-001']['last_run'] / 'after.patch').is_file())
        self.assertIn('a-001', (self.root / 'agent/RUN_STATUS.md').read_text())

    def test_revise_feeds_reason_back_to_worker(self):
        tasks = self.run_loop([task('a-001')], FAKE_MODE='revise_once')
        self.assertEqual(tasks['a-001']['status'], 'done', self.output)
        self.assertEqual(tasks['a-001']['loop_attempts'], 2)
        self.assertEqual(len(tasks['a-001']['review_history']), 1)
        self.assertTrue((self.root / 'build/saw-feedback').is_file())

    def test_retries_invalid_citations_without_rerunning_worker(self):
        tasks = self.run_loop([task('a-001')], FAKE_MODE='invalid_evidence_once')
        self.assertEqual(tasks['a-001']['status'], 'done', self.output)
        self.assertEqual(json.loads((self.root / 'state.json').read_text()), ['worker', 'review', 'review'])
        self.assertTrue((self.root / 'build/saw-review-feedback').is_file())
        self.assertIn('review_evidence_retry', self.output)

    def test_stops_after_second_invalid_citation(self):
        tasks = self.run_loop([task('a-001')], FAKE_MODE='invalid_evidence')
        self.assertEqual(tasks['a-001']['status'], 'needs_review', self.output)
        self.assertEqual(json.loads((self.root / 'state.json').read_text()), ['worker', 'review', 'review'])
        self.assertIn('Evidence must name an existing repo-relative file: js/src', self.output)

    def test_attempt_limit_blocks_and_continues_with_other_tasks(self):
        tasks = self.run_loop([task('a-001'), task('b-001')], '--max-attempts', '2',
                              FAKE_MODE='always_revise', FORCE_COLOR='1')
        self.assertEqual(tasks['a-001']['status'], 'blocked', self.output)
        self.assertIn('Attempt limit', tasks['a-001']['blocker'])
        self.assertEqual(tasks['b-001']['status'], 'blocked')
        self.assertTrue(self.output.splitlines()[-1].startswith('\x1b[31mBLOCKED |'))

    def test_review_suggestion_stays_accepted_and_makes_summary_yellow(self):
        tasks = self.run_loop([task('a-001', stop_after_review=True)], FAKE_MODE='warn', FORCE_COLOR='1')
        self.assertEqual(tasks['a-001']['status'], 'done', self.output)
        self.assertIn('\x1b[33mWARNING | a-001 | Check the remaining example.\x1b[0m', self.output)
        self.assertTrue(self.output.splitlines()[-1].startswith('\x1b[33mWARNING |'))

    def test_clean_pass_ends_with_green_summary(self):
        self.run_loop([task('a-001', stop_after_review=True)], FORCE_COLOR='1')
        self.assertIn('\x1b[32mPASSED | a-001 | Review accepted\x1b[0m', self.output)
        self.assertTrue(self.output.splitlines()[-1].startswith('\x1b[32mPASSED |'))

    def test_verification_failure_retries_then_blocks(self):
        tasks = self.run_loop([task('a-001')], '--max-attempts', '2', FAKE_VERIFY='fail')
        self.assertEqual(tasks['a-001']['status'], 'blocked', self.output)
        self.assertEqual(tasks['a-001']['loop_attempts'], 2)
        self.assertIn('verification.log', tasks['a-001']['last_failure'])

    def test_worker_editing_controls_is_blocked(self):
        tasks = self.run_loop([task('a-001')], FAKE_MODE='tamper')
        self.assertEqual(tasks['a-001']['status'], 'blocked', self.output)
        self.assertIn('controls', tasks['a-001']['blocker'])

    def test_stop_file_cancels_before_dispatch(self):
        (self.root / 'build/agent-runs').mkdir(parents=True)
        (self.root / 'build/agent-runs/STOP').write_text('')
        tasks = self.run_loop([task('a-001')])
        self.assertEqual(tasks['a-001']['status'], 'ready')
        self.assertIn('STOP', self.output)

    def test_invalid_acceptance_quotes_refused(self):
        self.run_loop([task('a-001', acceptance=['has "quotes"'])])
        self.assertIn('double quotes', self.output)


if __name__ == '__main__':
    unittest.main(verbosity=2)
