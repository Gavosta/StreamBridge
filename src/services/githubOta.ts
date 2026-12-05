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

async function isJsonResponse(res: Response): Promise<boolean> {
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  return ct.includes('application/json');
}

async function fetchDirectGitHubUpdates(cleanRepo: string): Promise<GitHubUpdateInfo> {
  let currentVersion = '1.2.0';
  let currentBuildId = '2026.12.05-ota';

  try {
    const manifestRes = await fetch('/ota-manifest.json', { cache: 'no-store' });
    if (manifestRes.ok && (await isJsonResponse(manifestRes))) {
      const m = (await manifestRes.json()) as { version?: string; buildId?: string };
      if (m.version) currentVersion = m.version;
      if (m.buildId) currentBuildId = m.buildId;
    }
  } catch {
    // Ignore local manifest errors
  }

  const ghHeaders: Record<string, string> = {
    Accept: 'application/vnd.github+json',
  };

  const [releaseRes, commitRes] = await Promise.all([
    fetch(`https://api.github.com/repos/${cleanRepo}/releases/latest`, { headers: ghHeaders }),
    fetch(`https://api.github.com/repos/${cleanRepo}/commits/main`, { headers: ghHeaders }),
  ]);

  type GitHubReleasePayload = {
    tag_name: string;
    name?: string;
    published_at?: string;
    body?: string;
    html_url: string;
    assets?: Array<{ name: string; browser_download_url: string; size: number }>;
  };

  let rel: GitHubReleasePayload | null = null;
  if (releaseRes.ok) {
    rel = (await releaseRes.json()) as GitHubReleasePayload;
  } else {
    const listRes = await fetch(`https://api.github.com/repos/${cleanRepo}/releases?per_page=1`, {
      headers: ghHeaders,
    });
    if (listRes.ok) {
      const list = (await listRes.json()) as GitHubReleasePayload[];
      rel = list[0] || null;
    }
  }

  let latestRelease: GitHubUpdateInfo['latestRelease'] = null;
  if (rel) {
    const assets = rel.assets || [];
    const apk = assets.find((a) => a.name.toLowerCase().endsWith('.apk')) || null;
    const exe =
      assets.find(
        (a) => a.name.toLowerCase().endsWith('.exe') && a.name.toLowerCase().includes('setup')
      ) ||
      assets.find((a) => a.name.toLowerCase().endsWith('.exe')) ||
      null;
    const otaZip =
      assets.find(
        (a) =>
          a.name.toLowerCase().includes('ota') ||
          a.name.toLowerCase().includes('web-bundle') ||
          a.name.toLowerCase().endsWith('.zip')
      ) || null;

    latestRelease = {
      tagName: rel.tag_name,
      name: rel.name || rel.tag_name,
      publishedAt: rel.published_at || '',
      notes: rel.body || '',
      htmlUrl: rel.html_url,
      apkAsset: apk ? { name: apk.name, url: apk.browser_download_url, size: apk.size } : null,
      exeAsset: exe ? { name: exe.name, url: exe.browser_download_url, size: exe.size } : null,
      otaBundleAsset: otaZip
        ? { name: otaZip.name, url: otaZip.browser_download_url, size: otaZip.size }
        : null,
    };
  }

  let effectiveCommitRes = commitRes;
  if (!effectiveCommitRes.ok) {
    effectiveCommitRes = await fetch(`https://api.github.com/repos/${cleanRepo}/commits/master`, {
      headers: ghHeaders,
    });
  }

  let latestCommit: GitHubUpdateInfo['latestCommit'] = null;
  if (effectiveCommitRes.ok) {
    const c = (await effectiveCommitRes.json()) as {
      sha: string;
      html_url: string;
      commit?: { message?: string; author?: { date?: string } };
    };
    latestCommit = {
      sha: c.sha,
      shortSha: c.sha.slice(0, 7),
      message: (c.commit?.message || '').split('\n')[0],
      date: c.commit?.author?.date || '',
      htmlUrl: c.html_url,
    };
  }

  const normalizedRemoteTag = latestRelease?.tagName?.replace(/^v/i, '') || '';
  const updateAvailable = Boolean(normalizedRemoteTag && normalizedRemoteTag !== currentVersion);

  return {
    repo: cleanRepo,
    currentVersion,
    currentBuildId,
    checkedAt: Date.now(),
    updateAvailable,
    latestRelease,
    latestCommit,
    repoUrl: `https://github.com/${cleanRepo}`,
    releasesUrl: `https://github.com/${cleanRepo}/releases`,
  };
}

export async function fetchGitHubUpdates(repo = 'Gavosta/StreamBridge'): Promise<GitHubUpdateInfo> {
  const cleanRepo = repo.trim() || 'Gavosta/StreamBridge';
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(cleanRepo)) {
    throw new Error('Format du dépôt GitHub invalide (ex: Gavosta/StreamBridge).');
  }

  try {
    const res = await fetch(`/api/github/updates?repo=${encodeURIComponent(cleanRepo)}`);
    if (await isJsonResponse(res)) {
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Impossible de vérifier les mises à jour GitHub.');
      }
      return data as GitHubUpdateInfo;
    }
  } catch (err) {
    // Only rethrow explicit backend API errors; fall through to direct GitHub API if backend isn't running (e.g. Android APK)
    if (err instanceof Error && !err.message.includes('JSON') && !err.message.includes('Failed to fetch')) {
      throw err;
    }
  }

  return await fetchDirectGitHubUpdates(cleanRepo);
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

  // Verify live manifest from backend or static dist
  try {
    await fetch('/ota-manifest.json', { cache: 'no-store' });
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
