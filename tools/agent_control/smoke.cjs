// Browser smoke and probe runner: serve the repository, load the built web app in the project's
// Electron (a hidden window; managed Chrome on this machine forbids remote debugging), run the
// startup check plus every tests/smoke/*.cjs probe (or only --probe FILE), fail on page errors or
// failed assertions, and keep a screenshot and console log per probe.
//
// A probe is a CommonJS module: module.exports = async ({page, app, shot, assert, log}) => {...}
// where app(fn, ...args) evaluates fn in the page, shot(name) saves a screenshot, and
// assert(condition, message) records a failure. Real input goes through page.keyboard/mouse.
//
// Usage: node tools/agent_control/smoke.cjs [--probe FILE] [--out DIR]
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {once} = require('node:events');
const {_electron: electron} = require('playwright-core');

const root = path.resolve(__dirname, '../..');
const args = process.argv.slice(2);
const option = (name, fallback) => {
    const index = args.indexOf(name);
    return index === -1 ? fallback : args[index + 1];
};
const outDir = path.resolve(root, option('--out', 'build/smoke'));
const onlyProbe = option('--probe', null);
const electronPath = require(path.join(root, 'node_modules/electron'));
const electronMain = path.join(__dirname, 'smoke-electron-main.cjs');
const cancellation = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(signal, () => cancellation.abort(new Error(`Smoke run interrupted by ${signal}`)));
}
const types = {
    '.html': 'text/html', '.js': 'text/javascript', '.cjs': 'text/javascript', '.css': 'text/css',
    '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.wasm': 'application/wasm',
    '.ttf': 'font/ttf', '.woff': 'font/woff', '.woff2': 'font/woff2', '.cur': 'image/x-icon', '.ico': 'image/x-icon'
};

function serve() {
    const server = http.createServer((request, response) => {
        const url = new URL(request.url, 'http://localhost');
        const file = path.resolve(root, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
        if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
            response.writeHead(404);
            response.end();
            return;
        }
        response.writeHead(200, {'Content-Type': types[path.extname(file)] || 'application/octet-stream'});
        fs.createReadStream(file).pipe(response);
    });
    return once(server.listen(0, '127.0.0.1'), 'listening').then(() => server);
}

function probeFiles() {
    if (onlyProbe) {
        return [path.resolve(root, onlyProbe)];
    }
    const directory = path.join(root, 'tests/smoke');
    if (!fs.existsSync(directory)) {
        return [];
    }
    return fs.readdirSync(directory).filter(name => name.endsWith('.cjs')).sort()
        .map(name => path.join(directory, name));
}

async function bounded(operation, milliseconds, message, signal) {
    let timer;
    let abort;
    try {
        signal?.throwIfAborted();
        const limit = new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(message)), milliseconds);
            abort = () => reject(signal.reason);
            signal?.addEventListener('abort', abort, {once: true});
        });
        return await Promise.race([operation(), limit]);
    } finally {
        clearTimeout(timer);
        if (abort) {
            signal?.removeEventListener('abort', abort);
        }
    }
}

async function closeElectron(application, failures) {
    const child = application.process();
    const running = () => child.exitCode === null && child.signalCode === null;
    if (!running()) {
        return;
    }
    const exited = once(child, 'exit');
    try {
        await bounded(() => Promise.all([application.close(), exited]), 3000, 'Electron did not close in time');
    } catch (error) {
        if (running()) {
            failures.push(`cleanup: ${error.message}; stopping the test process tree`);
            try {
                // Playwright launches Electron in its own process group on Unix.
                if (process.platform === 'win32') {
                    const result = spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {timeout: 1000});
                    if (result.error || (result.status !== 0 && running())) {
                        throw result.error || new Error(`taskkill exited with status ${result.status}`);
                    }
                } else {
                    process.kill(-child.pid, 'SIGKILL');
                }
            } catch (killError) {
                if (killError.code !== 'ESRCH') {
                    throw killError;
                }
            }
        }
        await bounded(() => exited, 1000, 'Electron did not exit after cleanup');
    }
}

async function runOne(base, name, body) {
    const directory = path.join(outDir, name);
    fs.mkdirSync(directory, {recursive: true});
    const failures = [];
    const log = [];
    // A fresh Electron process and profile per probe: no shared storage, settings or plugins.
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pdj-smoke-'));
    const url = base + '/index.html?skipWelcome&createBlankDocument';
    const signal = cancellation.signal;
    let application;
    let page;
    try {
        application = await electron.launch({
            executablePath: electronPath, args: [electronMain, url, profile, String(process.pid)], timeout: 30000
        });
        signal.throwIfAborted();
        page = await application.firstWindow({timeout: 30000});
        page.on('pageerror', error => failures.push('pageerror: ' + error.message));
        page.on('console', message => {
            log.push(`[${message.type()}] ${message.text()}`);
            if (message.type() === 'error') {
                failures.push('console.error: ' + message.text());
            }
        });
        page.on('requestfailed', request => log.push('requestfailed: ' + request.url()));
        await page.waitForLoadState('load', {timeout: 30000});
        await page.waitForFunction(() => window.app && window.app.activeDocumentWorkspace, null, {timeout: 30000});
        await page.waitForTimeout(500);
        let shots = 0;
        await bounded(() => body({
            page,
            app: (fn, ...rest) => page.evaluate(fn, ...rest),
            shot: async label => {
                shots += 1;
                let file = path.join(directory, `${String(shots).padStart(2, '0')}-${label}.png`);
                await page.screenshot({path: file});
                return path.relative(root, file);
            },
            assert: (condition, message) => {
                if (!condition) {
                    failures.push('assert: ' + message);
                }
            },
            log: line => log.push('probe: ' + line)
        }), 90000, 'Smoke probe did not finish within 90 seconds', signal);
    } catch (error) {
        failures.push('exception: ' + (error.stack || error));
        if (page && !signal.aborted) {
            await page.screenshot({path: path.join(directory, 'failure.png'), timeout: 3000}).catch(() => {});
        }
    } finally {
        try {
            if (application) {
                await closeElectron(application, failures);
            }
            fs.rmSync(profile, {recursive: true, force: true, maxRetries: 3});
        } catch (error) {
            failures.push(`cleanup: ${error.message} (profile ${profile})`);
        }
    }
    fs.writeFileSync(path.join(directory, 'console.log'), log.concat(failures.map(f => 'FAIL ' + f)).join('\n') + '\n');
    return failures;
}

async function startup({app, shot, assert, log}) {
    let state = await app(() => ({
        workspaces: window.app.documentWorkspaces.length,
        plugins: typeof window.paintDotJs === 'object',
        effects: window.paintDotJs ? window.paintDotJs.effects.list().length : 0
    }));
    log(JSON.stringify(state));
    assert(state.workspaces >= 1, 'a document workspace exists after startup');
    assert(state.plugins, 'window.paintDotJs plugin API is installed');
    await shot('startup');
}

async function main() {
    if (!fs.existsSync(path.join(root, 'build/web/bundle.js'))) {
        throw new Error('build/web/bundle.js is missing; run the webpack build first');
    }
    fs.mkdirSync(outDir, {recursive: true});
    const server = await serve();
    const base = `http://127.0.0.1:${server.address().port}`;
    let failed = 0;
    try {
        let runs = onlyProbe ? [] : [['startup', startup]];
        for (let file of probeFiles()) {
            delete require.cache[require.resolve(file)];
            runs.push([path.basename(file, '.cjs'), require(file)]);
        }
        for (let [name, body] of runs) {
            cancellation.signal.throwIfAborted();
            let failures = await runOne(base, name, body);
            if (failures.length) {
                failed += 1;
                console.error(`FAIL ${name}\n  ` + failures.join('\n  '));
            } else {
                console.log(`PASS ${name}`);
            }
        }
        cancellation.signal.throwIfAborted();
        console.log(`${runs.length - failed}/${runs.length} passed; artifacts in ${path.relative(root, outDir)}/`);
    } finally {
        server.close();
    }
    process.exit(failed ? 1 : 0);
}

main().catch(error => {
    console.error('SMOKE FAILED\n' + (error.stack || error));
    process.exit(1);
});
