// Electron entry used only by smoke.cjs: one hidden window on the served web build, with a
// throwaway profile so probes never share storage with each other or the user's app.
// Usage (from smoke.cjs): electron smoke-electron-main.cjs <url> <profile-dir> <runner-pid>
const {app, BrowserWindow} = require('electron');

const [url, profile, runner] = process.argv.slice(-3);
const runnerPid = Number(runner);
if (!Number.isSafeInteger(runnerPid) || runnerPid < 2) {
    throw new Error('Expected the smoke runner PID');
}
app.setPath('userData', profile);

function runnerIsAlive() {
    if (process.platform !== 'win32') {
        return process.ppid === runnerPid;
    }
    try {
        process.kill(runnerPid, 0);
        return true;
    } catch (error) {
        return error.code !== 'ESRCH';
    }
}

const watchRunner = setInterval(() => {
    if (runnerIsAlive()) {
        return;
    }
    clearInterval(watchRunner);
    setTimeout(() => app.exit(1), 2000).unref();
    app.quit();
}, 500);
watchRunner.unref();

app.whenReady().then(() => {
    let window = new BrowserWindow({
        width: 1280,
        height: 800,
        useContentSize: true,
        show: false,
        paintWhenInitiallyHidden: true,
        webPreferences: {backgroundThrottling: false}
    });
    // The app asks before unloading an unsaved document; a probe always leaves one, so close anyway.
    window.webContents.on('will-prevent-unload', event => {
        event.preventDefault();
    });
    void window.loadURL(url);
});

app.on('window-all-closed', () => {
    app.quit();
});
