import { GitHubOtaState, GitHubUpdateInfo } from '../types/audio';

interface NativeOtaBridge {
  platform?: string;
  isDesktopExe?: boolean;
  getOtaStatus?: () => Promise<{ activeOtaVersion?: string | null }>;
  applyGitHubOta?: (bundleUrl: string, version: string) => Promise<{ ok: boolean }>;
}

interface AndroidOtaPlugin {
  getOtaStatus?: () => Promise<{
    hasOtaBundle?: boolean;
    activeOtaVersion?: string | null;
    apkVersionCode?: number;
  }>;
  applyGitHubOta?: (options: {
    bundleUrl: string;
    version: string;
  }) => Promise<{ ok: boolean; version?: string; path?: string }>;
  confirmOtaBoot?: () => Promise<{ ok: boolean }>;
  rollbackFailedOta?: () => Promise<{ ok: boolean }>;
  openAuthTab?: (options: { url: string }) => Promise<{ opened?: boolean }>;
  openExternalUrl?: (options: { url: string }) => Promise<{ opened?: boolean }>;
  installApkUpdate?: (options: {
    url: string;
    version?: string;
  }) => Promise<{ ok: boolean; path?: string; fallbackBrowser?: boolean }>;
}

declare global {
  interface Window {
    streamBridgeNative?: NativeOtaBridge;
  }
}

function getAndroidOtaPlugin(): AndroidOtaPlugin | null {
  if (typeof window === 'undefined') return null;
  const cap = (
    window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        Plugins?: { MediaVolume?: AndroidOtaPlugin };
      };
    }
  ).Capacitor;
  if (!cap?.isNativePlatform?.() || !cap.Plugins?.MediaVolume) return null;
  return cap.Plugins.MediaVolume;
}

export async function confirmNativeOtaBoot(): Promise<void> {
  try {
    const plugin = getAndroidOtaPlugin();
    if (plugin?.confirmOtaBoot) {
      await plugin.confirmOtaBoot();
    }
  } catch {
    // Older APK versions may not expose confirmOtaBoot
  }
}

export async function hasActiveNativeOtaBundle(): Promise<boolean> {
  try {
    const plugin = getAndroidOtaPlugin();
    if (plugin?.getOtaStatus) {
      const status = await plugin.getOtaStatus();
      return Boolean(status?.hasOtaBundle);
    }
  } catch {
    // Ignore status errors
  }
  return false;
}

export async function rollbackNativeOta(): Promise<boolean> {
  try {
    await clearWebViewCachesAndSw();
    const plugin = getAndroidOtaPlugin();
    if (plugin?.rollbackFailedOta) {
      await plugin.rollbackFailedOta();
      return true;
    }
  } catch {
    // Ignore rollback failure
  }
  return false;
}

function parseVersionParts(raw: string): [number, number, number, number] | null {
  const cleaned = raw.trim().replace(/^v/i, '');
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)(?:[-.+]b?(\d+))?/i);
  if (!match) return null;
  return [
    Number.parseInt(match[1], 10) || 0,
    Number.parseInt(match[2], 10) || 0,
    Number.parseInt(match[3], 10) || 0,
    match[4] ? Number.parseInt(match[4], 10) || 0 : 0,
  ];
}

export function isRemoteVersionNewer(remoteTag: string, currentVersion: string): boolean {
  const cleanRemote = remoteTag.trim().replace(/^v/i, '');
  const cleanCurrent = currentVersion.trim().replace(/^v/i, '');
  if (!cleanRemote || cleanRemote === cleanCurrent) return false;
  const r = parseVersionParts(cleanRemote);
  const c = parseVersionParts(cleanCurrent);
  if (!r || !c) {
    return cleanRemote !== cleanCurrent;
  }
  for (let i = 0; i < 4; i++) {
    if (r[i] > c[i]) return true;
    if (r[i] < c[i]) return false;
  }
  return false;
}

async function clearWebViewCachesAndSw(): Promise<void> {
  if (typeof caches !== 'undefined') {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    } catch {
      // Ignore cache API errors
    }
  }
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      if (regs.length > 0) {
        await Promise.all(regs.map((r) => r.unregister()));
        await new Promise((r) => setTimeout(r, 150));
      }
    } catch {
      // Ignore SW errors
    }
  }
}

async function parseJsonSafe<T>(res: Response): Promise<T | null> {
  try {
    const text = await res.text();
    const trimmed = text.trim();
    if (!trimmed || trimmed.startsWith('<')) {
      return null;
    }
    return JSON.parse(trimmed) as T;
  } catch {
    return null;
  }
}

async function fetchDirectGitHubUpdates(cleanRepo: string): Promise<GitHubUpdateInfo> {
  let currentVersion = '1.2.0';
  let currentBuildId = '2026.12.05-ota';
  let apkVersionCode: number | null = null;

  try {
    const manifestRes = await fetch(`/ota-manifest.json?ts=${Date.now()}`, { cache: 'no-store' });
    if (manifestRes.ok) {
      const m = await parseJsonSafe<{ version?: string; buildId?: string }>(manifestRes);
      if (m?.version) currentVersion = m.version;
      if (m?.buildId) currentBuildId = m.buildId;
    }
  } catch {
    // Ignore local manifest errors
  }

  try {
    const androidPlugin = getAndroidOtaPlugin();
    if (androidPlugin?.getOtaStatus) {
      const status = await androidPlugin.getOtaStatus();
      if (typeof status?.apkVersionCode === 'number' && status.apkVersionCode > 0) {
        apkVersionCode = status.apkVersionCode;
      }
      if (status?.hasOtaBundle && status.activeOtaVersion) {
        if (
          !currentVersion ||
          isRemoteVersionNewer(status.activeOtaVersion, currentVersion) ||
          currentVersion === '1.2.0'
        ) {
          currentVersion = status.activeOtaVersion;
        }
      }
    } else if (typeof window !== 'undefined' && window.streamBridgeNative?.getOtaStatus) {
      const status = await window.streamBridgeNative.getOtaStatus();
      if (status?.activeOtaVersion) {
        currentVersion = status.activeOtaVersion;
      }
    }
  } catch {
    // Ignore native status probe failure
  }

  const bust = Date.now();
  const ghHeaders: Record<string, string> = {
    Accept: 'application/vnd.github+json',
  };

  const [releaseRes, listRes, commitRes] = await Promise.all([
    fetch(`https://api.github.com/repos/${cleanRepo}/releases/latest?_=${bust}`, {
      headers: ghHeaders,
      cache: 'no-store',
    }),
    fetch(`https://api.github.com/repos/${cleanRepo}/releases?per_page=5&_=${bust}`, {
      headers: ghHeaders,
      cache: 'no-store',
    }),
    fetch(`https://api.github.com/repos/${cleanRepo}/commits/main?_=${bust}`, {
      headers: ghHeaders,
      cache: 'no-store',
    }),
  ]);

  if (!releaseRes.ok && !listRes.ok) {
    const status = releaseRes.status || listRes.status;
    if (status === 403 || status === 429) {
      throw new Error('Limite de requêtes GitHub atteinte. Réessayez dans quelques minutes.');
    }
    throw new Error(
      `Impossible de vérifier les mises à jour sur GitHub (HTTP ${status || 'réseau'}).`
    );
  }

  type GitHubReleasePayload = {
    tag_name: string;
    name?: string;
    published_at?: string;
    body?: string;
    html_url: string;
    draft?: boolean;
    prerelease?: boolean;
    assets?: Array<{ name: string; browser_download_url: string; size: number }>;
  };

  let relLatest: GitHubReleasePayload | null = null;
  if (releaseRes.ok) {
    relLatest = await parseJsonSafe<GitHubReleasePayload>(releaseRes);
  }
  let relNewest: GitHubReleasePayload | null = null;
  if (listRes.ok) {
    const list = (await parseJsonSafe<GitHubReleasePayload[]>(listRes)) || [];
    const stableList = list.filter((r) => !r.draft && !r.prerelease);
    const candidates = stableList.length > 0 ? stableList : list.filter((r) => !r.draft);
    for (const candidate of candidates) {
      if (
        !relNewest ||
        (candidate.tag_name &&
          relNewest.tag_name &&
          isRemoteVersionNewer(candidate.tag_name, relNewest.tag_name))
      ) {
        relNewest = candidate;
      }
    }
  }

  let rel: GitHubReleasePayload | null = relLatest || relNewest;
  if (relLatest && relNewest && relNewest.tag_name && relLatest.tag_name) {
    if (isRemoteVersionNewer(relNewest.tag_name, relLatest.tag_name)) {
      rel = relNewest;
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
    effectiveCommitRes = await fetch(
      `https://api.github.com/repos/${cleanRepo}/commits/master?_=${bust}`,
      {
        headers: ghHeaders,
        cache: 'no-store',
      }
    );
  }

  let latestCommit: GitHubUpdateInfo['latestCommit'] = null;
  if (effectiveCommitRes.ok) {
    const c = await parseJsonSafe<{
      sha: string;
      html_url: string;
      commit?: { message?: string; author?: { date?: string } };
    }>(effectiveCommitRes);
    if (c?.sha) {
      latestCommit = {
        sha: c.sha,
        shortSha: c.sha.slice(0, 7),
        message: (c.commit?.message || '').split('\n')[0],
        date: c.commit?.author?.date || '',
        htmlUrl: c.html_url,
      };
    }
  }

  const normalizedRemoteTag = latestRelease?.tagName?.replace(/^v/i, '') || '';
  const updateAvailable = Boolean(
    normalizedRemoteTag && isRemoteVersionNewer(normalizedRemoteTag, currentVersion)
  );
  const remoteParts = normalizedRemoteTag ? parseVersionParts(normalizedRemoteTag) : null;
  const remoteBuildNumber = remoteParts && remoteParts[3] > 0 ? remoteParts[3] : null;
  const apkUpdateAvailable = Boolean(
    isCapacitorNativeShell() &&
      apkVersionCode &&
      remoteBuildNumber &&
      remoteBuildNumber > apkVersionCode &&
      latestRelease?.apkAsset?.url
  );

  return {
    repo: cleanRepo,
    currentVersion,
    currentBuildId,
    checkedAt: Date.now(),
    updateAvailable,
    apkVersionCode,
    remoteBuildNumber,
    apkUpdateAvailable,
    latestRelease,
    latestCommit,
    repoUrl: `https://github.com/${cleanRepo}`,
    releasesUrl: `https://github.com/${cleanRepo}/releases`,
  };
}

export async function fetchGitHubUpdates(repo = 'Gavosta/StreamBridge'): Promise<GitHubUpdateInfo> {
  const cleanRepo = repo.trim() || 'Gavosta/StreamBridge';
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(cleanRepo)) {
    throw new Error('Dépôt de mise à jour invalide.');
  }

  if (
    isCapacitorNativeShell() ||
    (typeof window !== 'undefined' && Boolean(window.streamBridgeNative?.isDesktopExe))
  ) {
    return await fetchDirectGitHubUpdates(cleanRepo);
  }

  try {
    const res = await fetch(`/api/github/updates?repo=${encodeURIComponent(cleanRepo)}`);
    const data = await parseJsonSafe<GitHubUpdateInfo & { error?: string }>(res);
    if (data) {
      if (!res.ok) {
        throw new Error(data.error || 'Impossible de vérifier les mises à jour.');
      }
      return data;
    }
  } catch (err) {
    // Only rethrow explicit backend API errors; fall through to direct GitHub API if backend isn't running
    if (
      err instanceof Error &&
      !err.message.includes('JSON') &&
      !err.message.includes('Unexpected token') &&
      !err.message.includes('Failed to fetch')
    ) {
      throw err;
    }
  }

  return await fetchDirectGitHubUpdates(cleanRepo);
}

function isCapacitorNativeShell(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  if (cap?.isNativePlatform?.()) return true;
  return (
    /android/i.test(navigator.userAgent) &&
    window.location.hostname === 'localhost' &&
    !window.streamBridgeNative?.isDesktopExe
  );
}

function triggerBrowserDownload(url: string, filename?: string): void {
  if (typeof document === 'undefined') return;
  const link = document.createElement('a');
  link.href = url;
  if (filename) link.download = filename;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export async function triggerAndroidApkInstall(info: GitHubUpdateInfo): Promise<{
  mode: 'native_installer' | 'external_browser' | 'browser_download';
  message: string;
}> {
  const apkUrl = info.latestRelease?.apkAsset?.url;
  const apkName = info.latestRelease?.apkAsset?.name || 'StreamBridge-android.apk';
  const tagName = info.latestRelease?.tagName || '';
  const cleanVer = tagName.replace(/^v/i, '');

  if (!apkUrl) {
    throw new Error('Aucun fichier APK disponible pour cette version.');
  }

  const androidPlugin = getAndroidOtaPlugin();
  if (androidPlugin?.installApkUpdate) {
    const res = await androidPlugin.installApkUpdate({ url: apkUrl, version: cleanVer });
    if (res?.fallbackBrowser) {
      return {
        mode: 'external_browser',
        message: `Téléchargement de l’APK ${tagName} lancé dans le navigateur. Ouvrez le fichier téléchargé pour installer.`,
      };
    }
    return {
      mode: 'native_installer',
      message: `Installateur Android ouvert pour l’APK ${tagName}.`,
    };
  }

  if (androidPlugin?.openExternalUrl) {
    await androidPlugin.openExternalUrl({ url: apkUrl });
    return {
      mode: 'external_browser',
      message: `Téléchargement de l’APK ${tagName} lancé dans le navigateur. Ouvrez le fichier téléchargé pour installer.`,
    };
  }

  if (androidPlugin?.openAuthTab) {
    await androidPlugin.openAuthTab({ url: apkUrl });
    return {
      mode: 'external_browser',
      message: `Téléchargement de l’APK ${tagName} lancé. Ouvrez le fichier téléchargé pour mettre à jour l’APK.`,
    };
  }

  triggerBrowserDownload(apkUrl, apkName);
  return {
    mode: 'browser_download',
    message: `Téléchargement de l’APK ${tagName} démarré.`,
  };
}

export async function applyInAppOtaUpdate(info: GitHubUpdateInfo): Promise<{
  nextState: GitHubOtaState;
  reloaded: boolean;
  updated: boolean;
  tone: 'success' | 'info';
  message: string;
}> {
  const nextVersion =
    info.latestRelease?.tagName?.replace(/^v/i, '') || info.currentVersion;
  const nextSha = info.latestCommit?.sha || null;

  // 1. Windows (.exe) Electron Native Shell: hot-swap web bundle internally
  if (
    typeof window !== 'undefined' &&
    window.streamBridgeNative?.isDesktopExe &&
    window.streamBridgeNative.applyGitHubOta
  ) {
    if (!info.updateAvailable) {
      return {
        nextState: {
          syncedVersion: info.currentVersion,
          syncedSha: nextSha,
          lastSyncedAt: Date.now(),
        },
        reloaded: false,
        updated: false,
        tone: 'info',
        message: `Application déjà à jour (v${info.currentVersion}).`,
      };
    }

    if (info.latestRelease?.otaBundleAsset?.url) {
      await clearWebViewCachesAndSw();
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
        updated: true,
        tone: 'success',
        message: `Mise à jour v${nextVersion} installée automatiquement.`,
      };
    }

    if (info.latestRelease?.exeAsset?.url) {
      triggerBrowserDownload(
        info.latestRelease.exeAsset.url,
        info.latestRelease.exeAsset.name
      );
      return {
        nextState: {
          syncedVersion: info.currentVersion,
          syncedSha: nextSha,
          lastSyncedAt: Date.now(),
        },
        reloaded: false,
        updated: true,
        tone: 'info',
        message: `Téléchargement de l’installateur Windows v${nextVersion} démarré.`,
      };
    }
  }

  // 2. Android Capacitor Native Shell: apply OTA web bundle or launch APK installer if native APK is older
  if (isCapacitorNativeShell()) {
    if (!info.updateAvailable) {
      if (info.apkUpdateAvailable && info.latestRelease?.apkAsset?.url) {
        const apkInstall = await triggerAndroidApkInstall(info);
        return {
          nextState: {
            syncedVersion: info.currentVersion,
            syncedSha: nextSha,
            lastSyncedAt: Date.now(),
          },
          reloaded: false,
          updated: true,
          tone: 'success',
          message: apkInstall.message,
        };
      }
      return {
        nextState: {
          syncedVersion: info.currentVersion,
          syncedSha: nextSha,
          lastSyncedAt: Date.now(),
        },
        reloaded: false,
        updated: false,
        tone: 'info',
        message: `Application déjà à jour (v${info.currentVersion}).`,
      };
    }

    const androidPlugin = getAndroidOtaPlugin();
    const bundleUrl = info.latestRelease?.otaBundleAsset?.url;

    if (androidPlugin?.applyGitHubOta && bundleUrl) {
      await clearWebViewCachesAndSw();
      await androidPlugin.applyGitHubOta({
        bundleUrl,
        version: nextVersion,
      });
      return {
        nextState: {
          syncedVersion: nextVersion,
          syncedSha: nextSha,
          lastSyncedAt: Date.now(),
        },
        reloaded: true,
        updated: true,
        tone: 'success',
        message: `Mise à jour v${nextVersion} téléchargée et installée dans l’application...`,
      };
    }

    if (info.latestRelease?.apkAsset?.url) {
      const apkInstall = await triggerAndroidApkInstall(info);
      return {
        nextState: {
          syncedVersion: info.currentVersion,
          syncedSha: nextSha,
          lastSyncedAt: Date.now(),
        },
        reloaded: false,
        updated: true,
        tone: 'success',
        message: apkInstall.message,
      };
    }

    if (!bundleUrl) {
      throw new Error(
        `Aucun paquet interne disponible pour la release v${nextVersion}.`
      );
    }

    throw new Error(
      `Module de mise à jour interne absent de cette base Android (v${info.currentVersion}).`
    );
  }

  // 3. Web / PWA: only claim updated & reload if a genuinely new SW or manifest build is detected
  let swActivatedNewWorker = false;
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        const hadWaitingBefore = Boolean(reg.waiting);
        await reg.update();
        const hasNewWorker = hadWaitingBefore || Boolean(reg.waiting) || Boolean(reg.installing);
        if (hasNewWorker) {
          if (reg.waiting) {
            reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          }
          swActivatedNewWorker = true;
        }
      }
    } catch {
      // Service worker optional
    }
  }

  let serverBuildChanged = false;
  try {
    const manifestRes = await fetch(`/ota-manifest.json?ts=${Date.now()}`, { cache: 'no-store' });
    if (manifestRes.ok) {
      const fresh = await parseJsonSafe<{ version?: string; buildId?: string }>(manifestRes);
      if (
        (fresh?.version && fresh.version !== info.currentVersion) ||
        (fresh?.buildId && fresh.buildId !== info.currentBuildId)
      ) {
        serverBuildChanged = true;
      }
    }
  } catch {
    // Ignore offline fallback
  }

  if (swActivatedNewWorker || serverBuildChanged) {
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

    setTimeout(() => {
      window.location.reload();
    }, 600);

    return {
      nextState: {
        syncedVersion: nextVersion,
        syncedSha: nextSha,
        lastSyncedAt: Date.now(),
      },
      reloaded: true,
      updated: true,
      tone: 'success',
      message: `Nouvelle version chargée — rechargement de l’application...`,
    };
  }

  if (!info.updateAvailable) {
    return {
      nextState: {
        syncedVersion: info.currentVersion,
        syncedSha: nextSha,
        lastSyncedAt: Date.now(),
      },
      reloaded: false,
      updated: false,
      tone: 'info',
      message: `Application déjà à jour (v${info.currentVersion}).`,
    };
  }

  return {
    nextState: {
      syncedVersion: info.currentVersion,
      syncedSha: null,
      lastSyncedAt: Date.now(),
    },
    reloaded: false,
    updated: false,
    tone: 'info',
    message: `Version v${nextVersion} publiée sur GitHub (version active : v${info.currentVersion}).`,
  };
}
