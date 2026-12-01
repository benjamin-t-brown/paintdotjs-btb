// Electron entry used only by smoke.cjs: one hidden window on the served web build, with a
// throwaway profile so probes never share storage with each other or the user's app.
// Usage (from smoke.cjs): electron smoke-electron-main.cjs <url> <profile-dir>
const {app, BrowserWindow} = require('electron');

const [url, profile] = process.argv.slice(-2);
app.setPath('userData', profile);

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
