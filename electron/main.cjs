// Tempo desktop shell (Electron main process).
// Security posture: no Node in the renderer, context isolation on, sandbox on,
// no popups, no navigation away from the bundled app, no permission grants.
// The renderer is the same static build as the web app (dist/index.html).

const { app, BrowserWindow, Menu, session, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const APP_NAME = 'Tempo';
const SMOKE = process.argv.includes('--smoke');
const INDEX_PATH = path.join(__dirname, '..', 'dist', 'index.html');

app.setName(APP_NAME);
app.setAppUserModelId('com.purysho.tempo');

// One window only; a second launch focuses the existing window.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

/** @type {BrowserWindow | null} */
let mainWindow = null;

function isAppUrl(url) {
  return typeof url === 'string' && url.startsWith('file://');
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1320,
    height: 880,
    minWidth: 380,
    minHeight: 560,
    show: false,
    backgroundColor: '#F7F5EF',
    title: 'Tempo',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      allowRunningInsecureContent: false,
      spellcheck: false,
      devTools: !app.isPackaged && !SMOKE,
    },
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    // Only open ordinary https links externally; never create child windows.
    if (typeof url === 'string' && url.startsWith('https://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) {
      event.preventDefault();
      if (typeof url === 'string' && url.startsWith('https://')) void shell.openExternal(url);
    }
  });

  win.webContents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });

  win.webContents.on('will-redirect', (event, url) => {
    if (!isAppUrl(url)) event.preventDefault();
  });

  win.once('ready-to-show', () => {
    if (!SMOKE) win.show();
  });

  win.on('closed', () => {
    mainWindow = null;
  });

  return win;
}

function sessionPolicy() {
  // Deny every renderer permission request (camera, microphone, notifications, geolocation...).
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.setDevicePermissionHandler(() => false);
  // Block any network request the app itself does not need. Tempo is fully local.
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const url = details.url;
    const allowed = url.startsWith('file://') || url.startsWith('devtools://') || url.startsWith('data:') || url.startsWith('blob:');
    callback({ cancel: !allowed });
  });
}

function installMenu() {
  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: APP_NAME, submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' }] },
      { label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
      { label: 'View', submenu: [{ role: 'togglefullscreen' }] },
      { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'close' }] },
    ]));
  } else {
    // Minimal menu keeps copy/paste/select-all and fullscreen accelerators without a reload item.
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: 'Edit', submenu: [{ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
      { label: 'View', submenu: [{ role: 'togglefullscreen' }] },
    ]));
  }
}

async function runSmoke() {
  // Headless self-check used by the release workflow. Exit 0 only when the
  // packaged app loads the bundled renderer and renders the Tempo shell.
  try {
    if (!fs.existsSync(INDEX_PATH)) throw new Error(`Missing renderer bundle at ${INDEX_PATH}`);
    const win = createWindow();
    const timeout = setTimeout(() => {
      console.error('SMOKE_FAIL timeout');
      app.exit(1);
    }, 20000);
    await win.loadFile(INDEX_PATH);
    const result = await win.webContents.executeJavaScript(
      `new Promise((resolve) => {
        const started = Date.now();
        const check = () => {
          const root = document.getElementById('root');
          const heading = document.querySelector('h1');
          const text = document.body.innerText || '';
          if (root && root.childElementCount > 0 && heading && text.includes('Tempo')) {
            resolve({ ok: true, title: document.title, heading: heading.textContent });
          } else if (Date.now() - started > 10000) {
            resolve({ ok: false, title: document.title, text: text.slice(0, 200) });
          } else {
            setTimeout(check, 150);
          }
        };
        check();
      })`,
    );
    clearTimeout(timeout);
    if (result && result.ok) {
      console.log(`SMOKE_OK ${JSON.stringify(result)}`);
      app.exit(0);
    } else {
      console.error(`SMOKE_FAIL ${JSON.stringify(result)}`);
      app.exit(1);
    }
  } catch (error) {
    console.error(`SMOKE_FAIL ${error && error.stack ? error.stack : String(error)}`);
    app.exit(1);
  }
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(async () => {
  sessionPolicy();
  if (SMOKE) {
    await runSmoke();
    return;
  }
  installMenu();
  mainWindow = createWindow();
  await mainWindow.loadFile(INDEX_PATH);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createWindow();
      void mainWindow.loadFile(INDEX_PATH);
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Belt and braces: refuse webview attachment anywhere in the app.
app.on('web-contents-created', (_event, contents) => {
  contents.on('will-attach-webview', (event) => event.preventDefault());
});
