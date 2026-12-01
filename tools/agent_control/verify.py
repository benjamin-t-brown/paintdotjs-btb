"""Registered verification gate for paint.js tasks.

quick: lint, version info, source headers, generated script tags, webpack build.
smoke: quick plus the browser smoke run (startup + every tests/smoke/*.cjs probe).
"""
import argparse
from pathlib import Path
import shutil
import subprocess
import tempfile
import sys
import time

from common import ROOT, load_registry, tool

STEPS = {
    'lint': ['npm', 'run', 'lint'],
    'version-info': ['npm', 'run', 'check-version-info'],
    'headers': ['npm', 'run', 'check-headers'],
    'build': ['npx', 'webpack', '--config', 'webpack.config.js'],
    'browser-smoke': ['node', 'tools/agent_control/smoke.cjs', '--out', 'build/verify-smoke'],
}
PROFILES = {'quick': ['lint', 'version-info', 'headers', 'imports', 'build'],
            'smoke': ['lint', 'version-info', 'headers', 'imports', 'build', 'browser-smoke']}


def check_imports(registry):
    """index.html must list every js/src file exactly as generate_imports.js would.

    The generator rewrites ./index.html in its working directory, so it runs against a copy.
    """
    with tempfile.TemporaryDirectory() as scratch:
        scratch = Path(scratch)
        shutil.copyfile(ROOT / 'index.html', scratch / 'index.html')
        (scratch / 'js').symlink_to(ROOT / 'js', target_is_directory=True)
        subprocess.run([tool(registry, 'node'), str(ROOT / 'scripts/generate_imports.js')], cwd=scratch, check=True)
        changed = (scratch / 'index.html').read_bytes() != (ROOT / 'index.html').read_bytes()
    if changed:
        print('index.html script tags are stale: run `npm run gen-imports`', flush=True)
        return 1
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--profile', choices=sorted(PROFILES), required=True)
    args = parser.parse_args(argv)
    registry = load_registry()
    failed = []
    started = time.monotonic()
    for step in PROFILES[args.profile]:
        print(f'== {step}', flush=True)
        if step == 'imports':
            code = check_imports(registry)
        else:
            command = STEPS[step]
            command = [tool(registry, command[0]), *command[1:]]
            code = subprocess.run(command, cwd=ROOT).returncode
        print(f'== {step}: {"ok" if code == 0 else f"FAILED ({code})"}', flush=True)
        if code != 0:
            failed.append(step)
            if step in ('build',):
                break
    print(f'VERIFY {args.profile}: {"PASS" if not failed else "FAIL " + ", ".join(failed)} '
          f'in {time.monotonic() - started:.0f}s', flush=True)
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
