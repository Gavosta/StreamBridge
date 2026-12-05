const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const { spawn } = require('node:child_process');
const { execFile } = require('node:child_process');

const OTA_DIR = path.join(app.getPath('userData'), 'ota-dist');
const OTA_META_FILE = path.join(app.getPath('userData'), 'ota-meta.json');
let mainWindow = null;
let serverProcess = null;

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

function startLocalBridgeServer() {
  const serverEntry = path.join(__dirname, '..', 'server.ts');
  if (!fs.existsSync(serverEntry)) return;

  const tsxBin = path.join(
    __dirname,
    '..',
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'tsx.cmd' : 'tsx'
  );
  const cmd = fs.existsSync(tsxBin) ? tsxBin : 'npx';
  const args = fs.existsSync(tsxBin) ? [serverEntry] : ['tsx', serverEntry];

  serverProcess = spawn(cmd, args, {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, NODE_ENV: 'production' },
    stdio: 'ignore',
  });
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 820,
    minWidth: 390,
    minHeight: 640,
    backgroundColor: '#090A0D',
    icon: path.join(__dirname, '..', 'public', 'pwa-512x512.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.setMenuBarVisibility(false);

  const otaIndex = path.join(OTA_DIR, 'index.html');
  if (fs.existsSync(otaIndex)) {
    await mainWindow.loadFile(otaIndex);
  } else {
    await mainWindow.loadURL('http://127.0.0.1:3000').catch(async () => {
      const localDist = path.join(__dirname, '..', 'dist', 'index.html');
      if (fs.existsSync(localDist)) {
        await mainWindow.loadFile(localDist);
      }
    });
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
  const res = await fetch(bundleUrl);
  if (!res.ok) {
    throw new Error(`Téléchargement OTA impossible (HTTP ${res.status})`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  await fsp.writeFile(tempZip, buf);

  await fsp.rm(OTA_DIR, { recursive: true, force: true });
  await fsp.mkdir(OTA_DIR, { recursive: true });

  await new Promise((resolve, reject) => {
    if (process.platform === 'win32') {
      execFile(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          'Expand-Archive',
          '-Path',
          tempZip,
          '-DestinationPath',
          OTA_DIR,
          '-Force',
        ],
        (err) => (err ? reject(err) : resolve())
      );
    } else {
      execFile('unzip', ['-o', tempZip, '-d', OTA_DIR], (err) =>
        err ? reject(err) : resolve()
      );
    }
  });

  await fsp.rm(tempZip, { force: true });
  await fsp.writeFile(
    OTA_META_FILE,
    JSON.stringify({ activeOtaVersion: version, updatedAt: Date.now() }, null, 2)
  );

  const otaIndex = path.join(OTA_DIR, 'index.html');
  if (mainWindow && fs.existsSync(otaIndex)) {
    await mainWindow.loadFile(otaIndex);
  } else if (mainWindow) {
    mainWindow.reload();
  }
  return { ok: true, version };
});

app.whenReady().then(() => {
  startLocalBridgeServer();
  setTimeout(() => {
    void createWindow();
  }, 600);
});

app.on('window-all-closed', () => {
  if (serverProcess) serverProcess.kill();
  if (process.platform !== 'darwin') app.quit();
});
