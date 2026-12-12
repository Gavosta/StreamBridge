import { randomBytes } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number.parseInt(process.env.PORT || '3000', 10);
const password =
  process.env.STREAMBRIDGE_REMOTE_ACCESS_PASSWORD || randomBytes(24).toString('base64url');
const tailscaleCommand = process.platform === 'win32' ? 'tailscale.exe' : 'tailscale';
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';

let serverProcess = null;
let funnelProcess = null;
let shuttingDown = false;

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  process.exitCode = exitCode;
  funnelProcess?.kill('SIGTERM');
  serverProcess?.kill('SIGTERM');
}

function waitForPort(child, targetPort) {
  return new Promise((resolve, reject) => {
    let attempts = 0;
    const probe = () => {
      if (child.exitCode !== null) {
        reject(new Error('Le serveur StreamBridge s’est arrêté avant de démarrer.'));
        return;
      }

      fetch(`http://127.0.0.1:${targetPort}/api/health`)
        .then((response) => {
          if (
            response.status === 401 &&
            response.headers.get('www-authenticate')?.includes('StreamBridge Funnel')
          ) {
            resolve();
            return;
          }
          reject(
            new Error(
              `Le port ${targetPort} est utilisé par un serveur qui n’est pas protégé par StreamBridge Funnel. Fermez-le avant de continuer.`
            )
          );
        })
        .catch((error) => {
          attempts += 1;
          if (attempts >= 40) {
            reject(
              new Error(
                `StreamBridge ne répond pas sur le port ${targetPort}. Fermez les autres instances et réessayez.`
              )
            );
            return;
          }
          setTimeout(probe, 500);
        });
    };
    probe();
  });
}

async function main() {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error('PORT doit être un nombre entre 1024 et 65535.');
  }
  if (password.length < 24) {
    throw new Error('STREAMBRIDGE_REMOTE_ACCESS_PASSWORD doit contenir au moins 24 caractères.');
  }

  let tailscaleStatus;
  try {
    tailscaleStatus = JSON.parse(
      execFileSync(tailscaleCommand, ['status', '--json'], {
        cwd: rootDir,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      })
    );
  } catch {
    throw new Error('Tailscale est absent ou déconnecté. Installez-le puis connectez cet appareil.');
  }
  if (tailscaleStatus.BackendState !== 'Running' || !tailscaleStatus.Self) {
    throw new Error('Connectez cet appareil à Tailscale avant de lancer Funnel.');
  }

  try {
    execFileSync(npmCommand, ['run', 'build'], {
      cwd: rootDir,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
  } catch {
    throw new Error('La compilation de StreamBridge a échoué.');
  }

  console.log('\nAuthentification StreamBridge Funnel');
  console.log('Utilisateur : streambridge');
  console.log(`Mot de passe : ${password}`);
  console.log('Conservez ce mot de passe : il protège aussi les API et les flux audio.\n');

  serverProcess = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: rootDir,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      STREAMBRIDGE_REMOTE_ACCESS_PASSWORD: password,
    },
    stdio: 'inherit',
  });
  serverProcess.on('error', (error) => {
    console.error('Impossible de démarrer StreamBridge :', error.message);
    shutdown(1);
  });
  serverProcess.on('exit', (code) => {
    if (!shuttingDown) {
      console.error('Le serveur StreamBridge s’est arrêté.');
      shutdown(code || 1);
    }
  });

  await waitForPort(serverProcess, port);
  console.log('Attention : Funnel rendra StreamBridge accessible publiquement sur Internet.');
  console.log('Activation de Tailscale Funnel. Ctrl+C arrête le partage public.');

  funnelProcess = spawn(tailscaleCommand, ['funnel', String(port)], {
    cwd: rootDir,
    stdio: 'inherit',
  });
  funnelProcess.on('error', (error) => {
    console.error('Impossible de démarrer Tailscale Funnel :', error.message);
    shutdown(1);
  });
  funnelProcess.on('exit', (code) => {
    if (!shuttingDown) shutdown(code || 1);
  });
}

process.on('SIGINT', () => shutdown(130));
process.on('SIGTERM', () => shutdown(143));

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  shutdown(1);
});
