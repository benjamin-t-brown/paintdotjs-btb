"""Shared mechanics for the paint.js agent queue: paths, lease, process trees, hashes, CLI commands."""
import hashlib
import json
import os
from datetime import datetime, timezone
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import time

ROOT = Path(os.environ.get('PDJ_AGENT_ROOT', Path(__file__).resolve().parents[2])).resolve()
QUEUE = ROOT / 'agent/tasks.json'
REGISTRY = ROOT / 'agent/tools.json'
RUNS = ROOT / 'build/agent-runs'
STOP = RUNS / 'STOP'
STATUSES = ('queued', 'ready', 'in_progress', 'needs_review', 'done', 'blocked', 'interrupted')
# Workers, planners and reviewers must not change these; any change refuses verification.
CONTROL_FILES = ('AGENTS.md', 'CLAUDE.md', 'agent/RULES.md', 'agent/LEAD.md', 'agent/tools.json',
                 'tools/agent_control/common.py', 'tools/agent_control/supervise.py',
                 'tools/agent_control/continuous.py', 'tools/agent_control/verify.py',
                 'tools/agent_control/smoke.cjs', 'tools/agent_control/smoke-electron-main.cjs',
                 'tools/agent_control/status_summary.py')


def utc():
    return datetime.now(timezone.utc).isoformat()


def print_status(outcome, message, *, stream=None):
    stream = sys.stdout if stream is None else stream
    color = {'blocked': 31, 'warning': 33, 'passed': 32}[outcome]
    # Reports may contain newlines or terminal controls. Keep the summary on one line.
    message = ''.join(char for char in ' '.join(message.split()) if char.isprintable())
    line = f'{outcome.upper()} | {message}'
    force = os.environ.get('FORCE_COLOR')
    use_color = not os.environ.get('NO_COLOR') and (
        force != '0' if force else stream.isatty() and os.environ.get('TERM') != 'dumb'
    )
    print(f'\x1b[{color}m{line}\x1b[0m' if use_color else line, file=stream, flush=True)


def atomic_json(path, data):
    path = Path(path)
    temporary = path.with_name(path.name + '.tmp')
    temporary.write_text(json.dumps(data, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
    os.replace(temporary, path)


def load_registry():
    return json.loads(REGISTRY.read_text(encoding='utf-8'))


def tool(registry, name):
    """Resolve a registered executable to an absolute path; never fall back silently."""
    value = registry['tools'][name]
    resolved = value if os.path.isabs(value) else shutil.which(value)
    if not resolved or not Path(resolved).is_file():
        raise ValueError(f'Registered tool {name!r} not found: {value}')
    return resolved


def model_settings(role, registry):
    """Pinned model/effort per role (worker, planner, reviewer). Missing pins are an error."""
    pins = registry.get('agent_models', {}).get(role)
    if not pins or not pins.get('model') or pins.get('effort') not in ('low', 'medium', 'high', 'xhigh', 'max'):
        raise ValueError(f'Missing or invalid model pin for role {role!r} in agent/tools.json')
    if os.environ.get('CLAUDE_CODE_EFFORT_LEVEL') not in (None, '', pins['effort']):
        raise ValueError('CLAUDE_CODE_EFFORT_LEVEL conflicts with the pinned effort; unset it')
    return {'model': pins['model'], 'effort': pins['effort']}


class RepositoryLease:
    """One controller or supervisor per checkout. A stale lock must be inspected, then removed by hand."""

    def __init__(self, root=ROOT):
        self.root = Path(root).resolve()
        self.path = self.root / 'build/agent-runs/LOCK'
        self.token = None

    def __enter__(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        try:
            fd = os.open(self.path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        except FileExistsError:
            raise RuntimeError(f'Another run holds {self.path}; inspect its pid before removing it:\n'
                               + self.path.read_text(encoding='utf-8', errors='replace'))
        self.token = f'{os.getpid()} {utc()}'
        with os.fdopen(fd, 'w') as stream:
            stream.write(self.token + '\n')
        return self

    def check(self):
        if not self.path.is_file() or self.path.read_text(encoding='utf-8').strip() != self.token:
            raise RuntimeError('Repository lease lost')

    def __exit__(self, *_):
        if self.token and self.path.is_file() and self.path.read_text(encoding='utf-8').strip() == self.token:
            self.path.unlink()
        self.token = None


def run_tree(command, *, cwd, stdin_path, stdout_path, stderr_path, deadline, stop_path=STOP, env=None):
    """Run a command in its own process group; kill the whole group on timeout or STOP."""
    stdin = open(stdin_path, 'rb') if stdin_path else subprocess.DEVNULL
    started = time.monotonic()
    try:
        with open(stdout_path, 'wb') as out, open(stderr_path, 'wb') as err:
            process = subprocess.Popen(command, cwd=cwd, stdin=stdin, stdout=out, stderr=err,
                                       start_new_session=True, env=env)
            reason = 'exited'
            try:
                while process.poll() is None:
                    if stop_path and Path(stop_path).exists():
                        reason = 'cancelled'
                        break
                    if time.monotonic() >= deadline:
                        reason = 'timeout'
                        break
                    time.sleep(0.5)
            except KeyboardInterrupt:
                reason = 'cancelled'
            # Give descendants time to close their own subprocesses after SIGTERM.
            kill_group(process)
    finally:
        if stdin is not subprocess.DEVNULL:
            stdin.close()
    return {'reason': reason, 'exit_code': process.returncode,
            'seconds': round(time.monotonic() - started, 1)}


def kill_group(process):
    for sig in (signal.SIGTERM, signal.SIGKILL):
        try:
            os.killpg(process.pid, sig)
        except (ProcessLookupError, PermissionError):
            process.poll()
            return
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            process.poll()
            try:
                os.killpg(process.pid, 0)
            except (ProcessLookupError, PermissionError):
                return
            time.sleep(0.05)


def git(*args, check=True):
    return subprocess.run(['git', '-C', str(ROOT), *args], check=check, capture_output=True,
                          text=True).stdout


def content_files():
    """Tracked plus untracked, non-ignored files: the reviewable source state (build/ is ignored)."""
    listing = git('ls-files', '--cached', '--others', '--exclude-standard', '-z')
    return sorted(name for name in listing.split('\0') if name and (ROOT / name).is_file())


def content_fingerprint():
    digest = hashlib.sha256()
    for name in content_files():
        digest.update(name.encode() + b'\0' + hashlib.sha256((ROOT / name).read_bytes()).digest())
    return digest.hexdigest()


def control_hashes():
    return {name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest() if (ROOT / name).is_file() else None
            for name in CONTROL_FILES}


def capture(run_dir, label):
    """Save status and a complete diff (tracked changes plus untracked files) against HEAD."""
    (run_dir / f'{label}-status.txt').write_text(git('status', '--porcelain=v1'), encoding='utf-8')
    patch = git('--no-pager', 'diff', '--no-ext-diff', '--binary', 'HEAD')
    for name in git('ls-files', '--others', '--exclude-standard', '-z').split('\0'):
        if name:
            patch += subprocess.run(['git', '-C', str(ROOT), '--no-pager', 'diff', '--no-index', '--binary',
                                     '/dev/null', name], capture_output=True, text=True).stdout
    (run_dir / f'{label}.patch').write_text(patch, encoding='utf-8')


def instructions():
    """Shared instructions every unattended pass receives (safe mode skips CLAUDE.md discovery)."""
    return ((ROOT / 'AGENTS.md').read_text(encoding='utf-8') + '\n\n'
            + (ROOT / 'agent/RULES.md').read_text(encoding='utf-8'))


# Exact commands only; everything else is denied without a prompt. Browser probes go through
# smoke.cjs --probe rather than arbitrary node so every probe leaves a screenshot and console log.
# Searching uses the Grep/Glob tools; rg is not allowed because --pre runs arbitrary programs.
READ_BASH = ('Bash(git status)', 'Bash(git status *)', 'Bash(git diff)', 'Bash(git diff *)',
             'Bash(git log *)', 'Bash(git show *)')
DENY_BASH = ('Bash(* --output*)', 'Bash(* --ext-diff*)', 'Bash(* --textconv*)', 'Bash(* -c *)')
WORKER_BASH = READ_BASH + (
    'Bash(npm run lint)', 'Bash(npm run gen-imports)', 'Bash(npm run headers)',
    'Bash(npm run check-headers)', 'Bash(npx webpack --config webpack.config.js)',
    'Bash(python3 tools/agent_control/verify.py --profile quick)',
    'Bash(python3 tools/agent_control/verify.py --profile smoke)',
    'Bash(node tools/agent_control/smoke.cjs)', 'Bash(node tools/agent_control/smoke.cjs *)')
# Reviewers may rerun a worker's probe against the already built bundle; they cannot rebuild.
REVIEW_BASH = READ_BASH + ('Bash(node tools/agent_control/smoke.cjs --probe *)',)


PARENT_SESSION_VARIABLES = ('CLAUDECODE', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_PID',
                            'CLAUDE_EFFORT', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SESSION_ATTENDED',
                            'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_EFFORT_LEVEL')


def user_connection_settings():
    """The user's gateway/model routing (env block) and auth helper from ~/.claude/settings.json."""
    user_settings = Path.home() / '.claude/settings.json'
    if not user_settings.is_file():
        return {}, None
    settings = json.loads(user_settings.read_text(encoding='utf-8'))
    return {k: str(v) for k, v in settings.get('env', {}).items()}, settings.get('apiKeyHelper')


def claude_env(extra=None):
    """Environment for a child CLI: the user's connection env (passed here rather than on the
    command line so header values are not logged), without an enclosing Claude session's variables."""
    env = {k: v for k, v in os.environ.items() if k not in PARENT_SESSION_VARIABLES}
    env.update(user_connection_settings()[0])
    env.update(extra or {})
    return env


def isolated_settings():
    """User/project setting files are not loaded: their permission allow rules (for example a blanket
    Bash allow) would override the harness allowlist. Only the auth helper is carried over."""
    carried = {'permissions': {'allow': [], 'deny': [], 'defaultMode': 'default'}}
    helper = user_connection_settings()[1]
    if helper:
        carried['apiKeyHelper'] = helper
    return carried


def claude_command(registry, role, *, read_only, schema=None):
    """One isolated claude --print invocation: no user/project settings, hooks, plugins, MCP or
    CLAUDE.md discovery; permissions come only from the flags below; pinned model."""
    selected = model_settings(role, registry)
    command = [tool(registry, 'claude'), '--print', '--safe-mode', '--strict-mcp-config',
               '--setting-sources', '', '--settings', json.dumps(isolated_settings()),
               '--no-session-persistence', '--disable-slash-commands',
               '--model', selected['model'], '--effort', selected['effort'],
               '--permission-mode', 'dontAsk' if read_only else 'acceptEdits',
               '--permission-prompts', 'none',
               '--tools', 'Read,Glob,Grep,Bash' if read_only else 'Read,Glob,Grep,Edit,Write,Bash',
               '--allowedTools', *(REVIEW_BASH if read_only else WORKER_BASH),
               '--disallowedTools', 'WebFetch', 'WebSearch', 'Agent', 'Task', *DENY_BASH,
               '--output-format', 'json' if schema else 'stream-json', '--verbose']
    if schema is not None:
        command += ['--json-schema', json.dumps(schema)]
    return command


def successful_transcript(path):
    """Exit zero alone can still carry an API/auth/turn failure; require a final success result."""
    completed = False
    with open(path, encoding='utf-8', errors='replace') as stream:
        for line in stream:
            try:
                event = json.loads(line)
            except json.JSONDecodeError:
                continue
            if isinstance(event, dict) and event.get('type') == 'result':
                completed = event.get('subtype') == 'success' and not event.get('is_error', False)
    return completed


def structured_result(response):
    """Claude JSON is a result object, or a verbose array ending in that result."""
    events = response if isinstance(response, list) else [response]
    results = [event for event in events if isinstance(event, dict) and event.get('type') == 'result']
    if not results or events[-1] is not results[-1]:
        raise ValueError('Claude response must end with a result event')
    result = results[-1]
    if result.get('subtype') != 'success' or result.get('is_error'):
        raise ValueError('Claude result was not successful; inspect response.json')
    answer = result.get('structured_output')
    if not isinstance(answer, dict):
        raise ValueError('Claude result is missing a structured output object')
    return answer


def refresh_status():
    from status_summary import write_summary
    write_summary(ROOT)
