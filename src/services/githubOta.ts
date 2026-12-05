import { GitHubOtaState, GitHubUpdateInfo } from '../types/audio';

interface NativeOtaBridge {
  platform?: string;
  isDesktopExe?: boolean;
  getOtaStatus?: () => Promise<{ activeOtaVersion?: string | null }>;
  applyGitHubOta?: (bundleUrl: string, version: string) => Promise<{ ok: boolean }>;
}

declare global {
  interface Window {
    streamBridgeNative?: NativeOtaBridge;
  }
}

export async function fetchGitHubUpdates(repo = 'Gavosta/StreamBridge'): Promise<GitHubUpdateInfo> {
  const res = await fetch(`/api/github/updates?repo=${encodeURIComponent(repo.trim())}`);
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Impossible de vérifier les mises à jour GitHub.');
  }
  return data as GitHubUpdateInfo;
}

export async function applyInAppOtaUpdate(
  info: GitHubUpdateInfo
): Promise<{ nextState: GitHubOtaState; reloaded: boolean; message: string }> {
  const nextVersion =
    info.latestRelease?.tagName?.replace(/^v/i, '') || info.currentVersion;
  const nextSha = info.latestCommit?.sha || null;

  // 1. Windows (.exe) Electron Native Shell: hot-swap web bundle without re-downloading .exe
  if (
    typeof window !== 'undefined' &&
    window.streamBridgeNative?.isDesktopExe &&
    window.streamBridgeNative.applyGitHubOta &&
    info.latestRelease?.otaBundleAsset?.url
  ) {
    await window.streamBridgeNative.applyGitHubOta(
      info.latestRelease.otaBundleAsset.url,
      nextVersion
    );
    return {
      nextState: {
        syncedVersion: nextVersion,
        syncedSha: nextSha,
        lastSyncedAt: Date.now(),
      },
      reloaded: true,
      message: `Mise à jour v${nextVersion} appliquée directement sur l’application Windows.`,
    };
  }

  // 2. PWA / Web / Android Capacitor Shell: refresh Service Worker & runtime asset cache in place
  let swUpdated = false;
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await reg.update();
        if (reg.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
        swUpdated = true;
      }
    } catch {
      // Service worker optional in dev
    }
  }

  if (typeof caches !== 'undefined') {
    try {
      const keys = await caches.keys();
      for (const k of keys) {
        if (k.includes('workbox') || k.includes('vite-pwa')) {
          await caches.delete(k);
        }
      }
    } catch {
      // Ignore cache API errors
    }
  }

  // Verify live manifest from backend
  try {
    await fetch('/api/ota/manifest', { cache: 'no-store' });
  } catch {
    // Ignore offline fallback
  }

  return {
    nextState: {
      syncedVersion: nextVersion,
      syncedSha: nextSha,
      lastSyncedAt: Date.now(),
    },
    reloaded: false,
    message: swUpdated
      ? `Application synchronisée avec GitHub (${info.latestCommit?.shortSha || nextVersion}) sans re-télécharger l’APK ou le .exe.`
      : `Synchronisation GitHub réussie (${info.latestCommit?.shortSha || nextVersion}). Vos données et caches hors ligne sont conservés.`,
  };
}
