const { app, BrowserWindow, Tray, Menu, ipcMain, shell, screen } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const net = require('node:net');
const { spawn, execFile } = require('node:child_process');

const OTA_DIR = path.join(app.getPath('userData'), 'ota-dist');
const OTA_BACKUP_DIR = path.join(app.getPath('userData'), 'ota-dist-backup');
const OTA_META_FILE = path.join(app.getPath('userData'), 'ota-meta.json');
const VAULT_FILE = path.join(app.getPath('userData'), 'streambridge-vault.json');
const WINDOW_STATE_FILE = path.join(app.getPath('userData'), 'window-state.json');
const ICON_PATH = path.join(__dirname, '..', 'public', 'pwa-512x512.png');

const MAX_VAULT_BYTES = 32 * 1024 * 1024;
const MAX_OTA_DOWNLOAD_BYTES = 150 * 1024 * 1024;

let mainWindow = null;
let tray = null;
let serverProcess = null;
let activeServerUrl = 'http://127.0.0.1:4178';
let isQuitting = false;

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
  process.exit(0);
}

app.on('second-instance', () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
});

function isAllowedGitHubAssetUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return (
      host === 'github.com' ||
      host === 'objects.githubusercontent.com' ||
      host === 'release-assets.githubusercontent.com' ||
      host === 'codeload.github.com' ||
      host.endsWith('.githubusercontent.com')
    );
  } catch {
    return false;
  }
}

function isAllowedExternalUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function findAvailablePort(preferredPort = 4178) {
  const tryListen = (port) =>
    new Promise((resolve) => {
      const tester = net.createServer();
      tester.unref();
      tester.once('error', () => resolve(null));
      tester.listen({ port, host: '127.0.0.1', exclusive: true }, () => {
        const addr = tester.address();
        const chosen = addr && typeof addr === 'object' ? addr.port : null;
        tester.close(() => resolve(chosen));
      });
    });

  return tryListen(preferredPort).then((p) => p || tryListen(0)).then((p) => p || preferredPort);
}

function startLocalBridgeServer(port) {
  const appRoot = path.join(__dirname, '..');
  process.env.NODE_ENV = 'production';
  process.env.PORT = String(port);
  process.env.STREAMBRIDGE_ROOT = appRoot;
  process.env.OTA_DIST_DIR = OTA_DIR;
  process.env.STREAMBRIDGE_LOCAL_DESKTOP = '1';

  const bundledServer = path.join(appRoot, 'dist-electron', 'server.cjs');
  if (fs.existsSync(bundledServer)) {
    try {
      require(bundledServer);
      return;
    } catch (err) {
      console.error('Failed to start bundled StreamBridge server:', err);
    }
  }

  const serverEntry = path.join(appRoot, 'server.ts');
  if (!fs.existsSync(serverEntry)) return;

  const tsxBin = path.join(
    appRoot,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'tsx.cmd' : 'tsx'
  );
  const useLocalTsx = fs.existsSync(tsxBin);
  const cmd = useLocalTsx ? tsxBin : 'npx';
  const args = useLocalTsx ? [serverEntry] : ['tsx', serverEntry];

  serverProcess = spawn(cmd, args, {
    cwd: appRoot,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      STREAMBRIDGE_ROOT: appRoot,
      OTA_DIST_DIR: OTA_DIR,
      STREAMBRIDGE_LOCAL_DESKTOP: '1',
    },
    stdio: 'ignore',
    windowsHide: true,
    shell: process.platform === 'win32',
  });
}

function stopLocalBridgeServer() {
  if (!serverProcess) return;
  const proc = serverProcess;
  serverProcess = null;
  try {
    if (process.platform === 'win32' && proc.pid) {
      execFile('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true }, () => {});
    } else {
      proc.kill('SIGTERM');
    }
  } catch {
    // Ignore shutdown errors
  }
}

async function waitForLocalServer(serverUrl, timeoutMs = 4500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${serverUrl}/api/health`);
      if (res.ok) return true;
    } catch {
      // Server still starting
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  return false;
}

function loadWindowState() {
  const defaults = { width: 1200, height: 820, isMaximized: false };
  try {
    if (!fs.existsSync(WINDOW_STATE_FILE)) return defaults;
    const raw = JSON.parse(fs.readFileSync(WINDOW_STATE_FILE, 'utf8'));
    const width = Number.isFinite(raw.width) ? Math.max(390, Math.min(4096, raw.width)) : defaults.width;
    const height = Number.isFinite(raw.height) ? Math.max(640, Math.min(2560, raw.height)) : defaults.height;
    const isMaximized = Boolean(raw.isMaximized);

    if (Number.isFinite(raw.x) && Number.isFinite(raw.y)) {
      const bounds = { x: raw.x, y: raw.y, width, height };
      const visible = screen.getAllDisplays().some((d) => {
        const area = d.workArea;
        return (
          bounds.x < area.x + area.width - 80 &&
          bounds.x + bounds.width > area.x + 80 &&
          bounds.y < area.y + area.height - 60 &&
          bounds.y + bounds.height > area.y + 60
        );
      });
      if (visible) {
        return { ...bounds, isMaximized };
      }
    }
    return { width, height, isMaximized };
  } catch {
    return defaults;
  }
}

let saveWindowTimer = null;
function scheduleSaveWindowState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (saveWindowTimer) clearTimeout(saveWindowTimer);
  saveWindowTimer = setTimeout(() => {
    saveWindowTimer = null;
    if (!mainWindow || mainWindow.isDestroyed()) return;
    try {
      const isMaximized = mainWindow.isMaximized();
      const bounds = isMaximized ? mainWindow.getNormalBounds() : mainWindow.getBounds();
      fs.writeFileSync(
        WINDOW_STATE_FILE,
        JSON.stringify({ ...bounds, isMaximized }),
        'utf8'
      );
    } catch {
      // Ignore write errors
    }
  }, 350);
}

function createTray() {
  if (tray || !fs.existsSync(ICON_PATH)) return;
  try {
    tray = new Tray(ICON_PATH);
    tray.setToolTip('StreamBridge');
    const contextMenu = Menu.buildFromTemplate([
      {
        label: 'Ouvrir StreamBridge',
        click: () => {
          if (!mainWindow) return;
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.show();
          mainWindow.focus();
        },
      },
      { type: 'separator' },
      {
        label: 'Quitter',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]);
    tray.setContextMenu(contextMenu);
    tray.on('double-click', () => {
      if (!mainWindow) return;
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    });
  } catch {
    tray = null;
  }
}

async function hasValidOtaIndex(dir) {
  try {
    const stat = await fsp.stat(path.join(dir, 'index.html'));
    return stat.isFile() && stat.size >= 100;
  } catch {
    return false;
  }
}

async function downloadGitHubBundle(bundleUrl, destZip) {
  let currentUrl = bundleUrl;
  for (let hop = 0; hop < 6; hop++) {
    if (!isAllowedGitHubAssetUrl(currentUrl)) {
      throw new Error('URL de redirection OTA GitHub non autorisée.');
    }
    const res = await fetch(currentUrl, {
      redirect: 'manual',
      headers: { 'User-Agent': 'StreamBridge-Desktop-OTA/1.2' },
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) {
        throw new Error('Redirection OTA invalide.');
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }
    if (!res.ok) {
      throw new Error(`Téléchargement OTA impossible (HTTP ${res.status})`);
    }
    const contentLength = Number(res.headers.get('content-length') || 0);
    if (contentLength > MAX_OTA_DOWNLOAD_BYTES) {
      throw new Error('Archive OTA trop volumineuse.');
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0) {
      throw new Error('Archive OTA vide reçue.');
    }
    if (buf.length > MAX_OTA_DOWNLOAD_BYTES) {
      throw new Error('Archive OTA trop volumineuse.');
    }
    await fsp.writeFile(destZip, buf);
    return;
  }
  throw new Error('Trop de redirections lors du téléchargement OTA.');
}

async function extractZip(zipFile, destDir) {
  await new Promise((resolve, reject) => {
    if (process.platform === 'win32') {
      execFile(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          'Expand-Archive',
          '-LiteralPath',
          zipFile,
          '-DestinationPath',
          destDir,
          '-Force',
        ],
        { windowsHide: true },
        (err) => (err ? reject(err) : resolve())
      );
    } else {
      execFile('unzip', ['-o', zipFile, '-d', destDir], (err) =>
        err ? reject(err) : resolve()
      );
    }
  });
}

async function createWindow() {
  const winState = loadWindowState();

  mainWindow = new BrowserWindow({
    width: winState.width,
    height: winState.height,
    ...(Number.isFinite(winState.x) && Number.isFinite(winState.y)
      ? { x: winState.x, y: winState.y }
      : {}),
    minWidth: 390,
    minHeight: 640,
    show: false,
    backgroundColor: '#090A0D',
    icon: ICON_PATH,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      spellcheck: false,
    },
  });

  if (winState.isMaximized) {
    mainWindow.maximize();
  }

  mainWindow.setMenuBarVisibility(false);

  const revealFallbackTimer = setTimeout(() => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      mainWindow.show();
    }
  }, 4000);

  mainWindow.once('ready-to-show', () => {
    clearTimeout(revealFallbackTimer);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
    }
  });

  mainWindow.on('resize', scheduleSaveWindowState);
  mainWindow.on('move', scheduleSaveWindowState);
  mainWindow.on('maximize', scheduleSaveWindowState);
  mainWindow.on('unmaximize', scheduleSaveWindowState);
  mainWindow.on('closed', () => {
    clearTimeout(revealFallbackTimer);
    mainWindow = null;
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (
        (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
        parsed.hostname !== '127.0.0.1' &&
        parsed.hostname !== 'localhost'
      ) {
        void shell.openExternal(url);
        return { action: 'deny' };
      }
    } catch {
      // Ignore malformed URLs
    }
    return { action: 'allow' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith(activeServerUrl) || url.startsWith('file://')) return;
    if (isAllowedExternalUrl(url)) {
      event.preventDefault();
      void shell.openExternal(url);
    }
  });

  createTray();

  const serverReady = await waitForLocalServer(activeServerUrl);
  if (serverReady) {
    await mainWindow.loadURL(activeServerUrl);
    return;
  }

  if (await hasValidOtaIndex(OTA_DIR)) {
    await mainWindow.loadFile(path.join(OTA_DIR, 'index.html'));
    return;
  }

  const localDist = path.join(__dirname, '..', 'dist', 'index.html');
  if (fs.existsSync(localDist)) {
    await mainWindow.loadFile(localDist);
  }
}

ipcMain.handle('ota:get-status', async () => {
  try {
    const valid = await hasValidOtaIndex(OTA_DIR);
    if (!valid) return { hasOtaBundle: false, activeOtaVersion: null };
    const raw = await fsp.readFile(OTA_META_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return { hasOtaBundle: true, ...parsed };
  } catch {
    return { hasOtaBundle: false, activeOtaVersion: null };
  }
});

ipcMain.handle('ota:rollback', async () => {
  await fsp.rm(OTA_DIR, { recursive: true, force: true });
  await fsp.rm(OTA_BACKUP_DIR, { recursive: true, force: true });
  await fsp.rm(OTA_META_FILE, { force: true });
  if (mainWindow && !mainWindow.isDestroyed()) {
    await mainWindow.loadURL(activeServerUrl);
  }
  return { ok: true };
});

ipcMain.handle('ota:apply-github-bundle', async (_event, payload) => {
  const bundleUrl = String(payload?.bundleUrl || '');
  const version = String(payload?.version || '').slice(0, 48);

  if (!isAllowedGitHubAssetUrl(bundleUrl)) {
    throw new Error('URL de mise à jour GitHub non autorisée.');
  }

  const tempZip = path.join(app.getPath('temp'), `streambridge-ota-${Date.now()}.zip`);
  const stagingDir = path.join(app.getPath('userData'), `ota-staging-${Date.now()}`);
  let hadBackup = false;

  try {
    await downloadGitHubBundle(bundleUrl, tempZip);
    await fsp.mkdir(stagingDir, { recursive: true });
    await extractZip(tempZip, stagingDir);

    let bundleSource = stagingDir;
    if (!(await hasValidOtaIndex(bundleSource))) {
      const nestedDist = path.join(stagingDir, 'dist');
      if (await hasValidOtaIndex(nestedDist)) {
        bundleSource = nestedDist;
      } else {
        throw new Error('Archive OTA invalide ou incomplète (index.html manquant).');
      }
    }

    await fsp.rm(OTA_BACKUP_DIR, { recursive: true, force: true });
    if (fs.existsSync(OTA_DIR)) {
      await fsp.rename(OTA_DIR, OTA_BACKUP_DIR);
      hadBackup = true;
    }

    await fsp.rename(bundleSource, OTA_DIR);
    if (!(await hasValidOtaIndex(OTA_DIR))) {
      await fsp.rm(OTA_DIR, { recursive: true, force: true });
      if (hadBackup && fs.existsSync(OTA_BACKUP_DIR)) {
        await fsp.rename(OTA_BACKUP_DIR, OTA_DIR);
      }
      throw new Error('Échec de vérification de la mise à jour OTA extraite.');
    }

    await fsp.rm(OTA_BACKUP_DIR, { recursive: true, force: true });
    await fsp.writeFile(
      OTA_META_FILE,
      JSON.stringify({ activeOtaVersion: version, updatedAt: Date.now() }, null, 2)
    );

    if (mainWindow && !mainWindow.isDestroyed()) {
      await mainWindow.loadURL(activeServerUrl);
    }
    return { ok: true, version };
  } catch (err) {
    if (!fs.existsSync(OTA_DIR) && hadBackup && fs.existsSync(OTA_BACKUP_DIR)) {
      await fsp.rename(OTA_BACKUP_DIR, OTA_DIR).catch(() => {});
    }
    throw err;
  } finally {
    await fsp.rm(tempZip, { force: true }).catch(() => {});
    await fsp.rm(stagingDir, { recursive: true, force: true }).catch(() => {});
  }
});

ipcMain.handle('shell:open-external', async (_event, rawUrl) => {
  const url = String(rawUrl || '');
  if (!isAllowedExternalUrl(url)) {
    throw new Error('URL externe non autorisée.');
  }
  await shell.openExternal(url);
  return { ok: true };
});

ipcMain.handle('vault:load', async () => {
  try {
    const raw = await fsp.readFile(VAULT_FILE, 'utf8');
    return { data: raw || null };
  } catch {
    return { data: null };
  }
});

ipcMain.handle('vault:save', async (_event, payload) => {
  const raw = typeof payload?.data === 'string' ? payload.data : '';
  if (!raw || Buffer.byteLength(raw, 'utf8') > MAX_VAULT_BYTES) {
    return { ok: false };
  }
  const tmp = `${VAULT_FILE}.tmp`;
  const fh = await fsp.open(tmp, 'w');
  try {
    await fh.writeFile(raw, 'utf8');
    await fh.sync();
  } finally {
    await fh.close();
  }
  await fsp.rename(tmp, VAULT_FILE);
  return { ok: true };
});

app.whenReady().then(async () => {
  const port = await findAvailablePort(Number(process.env.PORT) || 4178);
  activeServerUrl = `http://127.0.0.1:${port}`;
  startLocalBridgeServer(port);
  await createWindow();
});

app.on('before-quit', () => {
  isQuitting = true;
  if (saveWindowTimer) {
    clearTimeout(saveWindowTimer);
    saveWindowTimer = null;
  }
  if (tray) {
    tray.destroy();
    tray = null;
  }
  stopLocalBridgeServer();
});

app.on('window-all-closed', () => {
  stopLocalBridgeServer();
  if (process.platform !== 'darwin' || isQuitting) {
    app.quit();
  }
});
