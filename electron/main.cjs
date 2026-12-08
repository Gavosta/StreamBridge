const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const net = require('node:net');
const { spawn, execFile } = require('node:child_process');

const OTA_DIR = path.join(app.getPath('userData'), 'ota-dist');
const OTA_META_FILE = path.join(app.getPath('userData'), 'ota-meta.json');
const VAULT_FILE = path.join(app.getPath('userData'), 'streambridge-vault.json');

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');

let mainWindow = null;
let serverProcess = null;
let activeServerUrl = 'http://127.0.0.1:3000';

function escapePowerShellSingleQuoted(value) {
  return String(value).replace(/'/g, "''");
}

function parseVersionParts(raw) {
  const cleaned = String(raw || '').trim().replace(/^v/i, '');
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)(?:[-.+]b?(\d+))?/i);
  if (!match) return null;
  return [
    Number.parseInt(match[1], 10) || 0,
    Number.parseInt(match[2], 10) || 0,
    Number.parseInt(match[3], 10) || 0,
    match[4] ? Number.parseInt(match[4], 10) || 0 : 0,
  ];
}

function compareVersions(a, b) {
  const pa = parseVersionParts(a);
  const pb = parseVersionParts(b);
  if (!pa || !pb) {
    return String(a || '').localeCompare(String(b || ''));
  }
  for (let i = 0; i < 4; i++) {
    if (pa[i] > pb[i]) return 1;
    if (pa[i] < pb[i]) return -1;
  }
  return 0;
}

function readJsonSyncSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function pruneStaleOtaIfBundledIsNewer(appRoot) {
  try {
    const otaIndex = path.join(OTA_DIR, 'index.html');
    if (!fs.existsSync(otaIndex)) return;

    const bundledManifest =
      readJsonSyncSafe(path.join(appRoot, 'dist', 'ota-manifest.json')) ||
      readJsonSyncSafe(path.join(appRoot, 'public', 'ota-manifest.json'));
    const otaManifest = readJsonSyncSafe(path.join(OTA_DIR, 'ota-manifest.json'));
    const otaMeta = readJsonSyncSafe(OTA_META_FILE);

    const bundledVersion = bundledManifest?.version || '';
    const otaVersion = otaManifest?.version || otaMeta?.activeOtaVersion || '';

    if (bundledVersion && (!otaVersion || compareVersions(bundledVersion, otaVersion) >= 0)) {
      fs.rmSync(OTA_DIR, { recursive: true, force: true });
      fs.rmSync(OTA_META_FILE, { force: true });
    }
  } catch {
    // Keep existing OTA state if cleanup fails
  }
}

function probeAvailablePort(preferredPort = 3000) {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.unref();
    tester.once('error', () => {
      const ephemeral = net.createServer();
      ephemeral.unref();
      ephemeral.listen(0, '127.0.0.1', () => {
        const addr = ephemeral.address();
        const freePort = typeof addr === 'object' && addr ? addr.port : preferredPort;
        ephemeral.close(() => resolve(freePort));
      });
      ephemeral.once('error', () => resolve(preferredPort));
    });
    tester.listen(preferredPort, '127.0.0.1', () => {
      tester.close(() => resolve(preferredPort));
    });
  });
}

function isAllowedGitHubAssetUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return (
      host === 'github.com' ||
      host === 'objects.githubusercontent.com' ||
      host === 'release-assets.githubusercontent.com' ||
      host.endsWith('.githubusercontent.com')
    );
  } catch {
    return false;
  }
}

async function startLocalBridgeServer() {
  const appRoot = path.join(__dirname, '..');
  pruneStaleOtaIfBundledIsNewer(appRoot);

  const port = await probeAvailablePort(3000);
  activeServerUrl = `http://127.0.0.1:${port}`;

  process.env.NODE_ENV = 'production';
  process.env.HOST = '127.0.0.1';
  process.env.PORT = String(port);
  process.env.STREAMBRIDGE_ROOT = appRoot;
  process.env.STREAMBRIDGE_DESKTOP = '1';
  process.env.OTA_DIST_DIR = OTA_DIR;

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
  const cmd = fs.existsSync(tsxBin) ? tsxBin : 'npx';
  const args = fs.existsSync(tsxBin) ? [serverEntry] : ['tsx', serverEntry];

  serverProcess = spawn(cmd, args, {
    cwd: appRoot,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(port),
      STREAMBRIDGE_ROOT: appRoot,
      STREAMBRIDGE_DESKTOP: '1',
      OTA_DIST_DIR: OTA_DIR,
    },
    stdio: 'ignore',
    windowsHide: true,
  });
}

async function waitForLocalServer(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${activeServerUrl}/api/health`);
      if (res.ok) return true;
    } catch {
      // Server still starting
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 820,
    minWidth: 390,
    minHeight: 640,
    title: 'StreamBridge',
    autoHideMenuBar: true,
    backgroundColor: '#090A0D',
    icon: path.join(__dirname, '..', 'public', 'pwa-512x512.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  mainWindow.setMenuBarVisibility(false);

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

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  const serverReady = await waitForLocalServer();
  if (serverReady) {
    await mainWindow.loadURL(activeServerUrl);
    return;
  }

  const otaIndex = path.join(OTA_DIR, 'index.html');
  if (fs.existsSync(otaIndex)) {
    await mainWindow.loadFile(otaIndex);
    return;
  }

  const localDist = path.join(__dirname, '..', 'dist', 'index.html');
  if (fs.existsSync(localDist)) {
    await mainWindow.loadFile(localDist);
  }
}

ipcMain.handle('ota:get-status', async () => {
  try {
    const raw = await fsp.readFile(OTA_META_FILE, 'utf8');
    return JSON.parse(raw);
  } catch {
    return { activeOtaVersion: null };
  }
});

ipcMain.handle('ota:apply-github-bundle', async (_event, payload) => {
  const bundleUrl = String(payload?.bundleUrl || '');
  const version = String(payload?.version || '').slice(0, 40);

  if (!isAllowedGitHubAssetUrl(bundleUrl)) {
    throw new Error('URL de mise à jour GitHub non autorisée.');
  }

  const tempZip = path.join(app.getPath('temp'), `streambridge-ota-${Date.now()}.zip`);
  const stagingDir = path.join(app.getPath('userData'), `ota-staging-${Date.now()}`);

  try {
    const res = await fetch(bundleUrl);
    if (!res.ok) {
      throw new Error(`Téléchargement OTA impossible (HTTP ${res.status})`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    await fsp.writeFile(tempZip, buf);

    await fsp.rm(stagingDir, { recursive: true, force: true });
    await fsp.mkdir(stagingDir, { recursive: true });

    await new Promise((resolve, reject) => {
      if (process.platform === 'win32') {
        const psCommand = `Expand-Archive -LiteralPath '${escapePowerShellSingleQuoted(
          tempZip
        )}' -DestinationPath '${escapePowerShellSingleQuoted(stagingDir)}' -Force`;
        execFile(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psCommand],
          { windowsHide: true },
          (err, _stdout, stderr) => {
            if (err) {
              reject(new Error(stderr?.trim() || err.message));
            } else {
              resolve();
            }
          }
        );
      } else {
        execFile('unzip', ['-o', tempZip, '-d', stagingDir], (err, _stdout, stderr) => {
          if (err) {
            reject(new Error(stderr?.trim() || err.message));
          } else {
            resolve();
          }
        });
      }
    });

    if (!fs.existsSync(path.join(stagingDir, 'index.html'))) {
      throw new Error('Archive OTA invalide (index.html manquant).');
    }

    await fsp.rm(OTA_DIR, { recursive: true, force: true });
    await fsp.rename(stagingDir, OTA_DIR);
    await fsp.writeFile(
      OTA_META_FILE,
      JSON.stringify({ activeOtaVersion: version, updatedAt: Date.now() }, null, 2)
    );

    if (mainWindow && !mainWindow.isDestroyed()) {
      await mainWindow.webContents.session.clearCache();
      mainWindow.webContents.reloadIgnoringCache();
    }
    return { ok: true, version };
  } finally {
    await fsp.rm(tempZip, { force: true }).catch(() => {});
    await fsp.rm(stagingDir, { recursive: true, force: true }).catch(() => {});
  }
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
  if (!raw) return { ok: false };
  await fsp.mkdir(path.dirname(VAULT_FILE), { recursive: true });
  const tmp = `${VAULT_FILE}.tmp`;
  await fsp.writeFile(tmp, raw, 'utf8');
  await fsp.rename(tmp, VAULT_FILE);
  return { ok: true };
});

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    await startLocalBridgeServer();
    await createWindow();
  });
}

app.on('before-quit', () => {
  if (serverProcess) {
    serverProcess.kill();
    serverProcess = null;
  }
});

app.on('window-all-closed', () => {
  if (serverProcess) {
    serverProcess.kill();
    serverProcess = null;
  }
  if (process.platform !== 'darwin') app.quit();
});
