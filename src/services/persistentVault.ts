import {
  AudioBitrate,
  AudioQualityFormat,
  CacheOptions,
  EqBand,
  GitHubOtaState,
  HomeDisplaySettings,
  Playlist,
  RepeatMode,
  ServerConnection,
  Track,
} from '../types/audio';
import { loadVaultRecord, saveVaultRecord } from './offlineStore';

export const VAULT_TIMESTAMP_KEY = 'streambridge_vault_ts_v1';
export const PLEX_CID_KEY = 'streambridge_plex_cid';

export interface StreamBridgeVaultPayload {
  version: 1;
  updatedAt: number;
  servers: ServerConnection[];
  playlists: Playlist[];
  tracks: Track[];
  favoriteIds: string[];
  recentIds: string[];
  eqBands: EqBand[];
  eqEnabled: boolean;
  volume: number;
  preferredFormat: AudioQualityFormat;
  preferredBitrate: AudioBitrate;
  cacheOptions: CacheOptions;
  homeSettings: HomeDisplaySettings;
  lyricsAutoScroll: boolean;
  lyricsScrollSpeed: number;
  shuffle: boolean;
  repeatMode: RepeatMode;
  githubRepo: string;
  otaAutoCheck: boolean;
  otaState: GitHubOtaState;
  plexClientId?: string;
  plexGenreSyncCache?: Record<string, number>;
  genreLookupCache?: Record<string, number>;
  currentTrackId: string | null;
  currentTime: number;
  queueIds: string[];
  playbackContextIds: string[];
}

interface NativeAndroidVaultPlugin {
  savePersistentVault?: (opts: { data: string }) => Promise<{ ok?: boolean }>;
  loadPersistentVault?: () => Promise<{
    data?: string | null;
    updatedAt?: number;
    serversFallback?: string | null;
    playlistsFallback?: string | null;
    githubRepoFallback?: string | null;
    plexClientIdFallback?: string | null;
  }>;
}

interface ElectronVaultBridge {
  isDesktopExe?: boolean;
  loadPersistentVault?: () => Promise<{ data?: string | null }>;
  savePersistentVault?: (data: string) => Promise<{ ok?: boolean }>;
}

function getAndroidVaultPlugin(): NativeAndroidVaultPlugin | null {
  if (typeof window === 'undefined') return null;
  const cap = (
    window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        Plugins?: { MediaVolume?: NativeAndroidVaultPlugin };
      };
    }
  ).Capacitor;
  if (!cap?.isNativePlatform?.() || !cap.Plugins?.MediaVolume) return null;
  return cap.Plugins.MediaVolume;
}

function getElectronVaultBridge(): ElectronVaultBridge | null {
  if (typeof window === 'undefined') return null;
  const native = (window as unknown as { streamBridgeNative?: ElectronVaultBridge }).streamBridgeNative;
  if (!native?.isDesktopExe) return null;
  return native;
}

export function getLocalVaultTimestamp(): number {
  try {
    const raw = localStorage.getItem(VAULT_TIMESTAMP_KEY);
    if (!raw) return 0;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

export function setLocalVaultTimestamp(ts: number): void {
  try {
    localStorage.setItem(VAULT_TIMESTAMP_KEY, String(ts));
  } catch {
    // Ignore localStorage restrictions
  }
}

function sanitizeVaultPayload(raw: unknown): StreamBridgeVaultPayload | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Partial<StreamBridgeVaultPayload>;
  if (typeof obj.updatedAt !== 'number' || !Number.isFinite(obj.updatedAt) || obj.updatedAt <= 0) {
    return null;
  }
  return {
    version: 1,
    updatedAt: obj.updatedAt,
    servers: Array.isArray(obj.servers) ? obj.servers : [],
    playlists: Array.isArray(obj.playlists) ? obj.playlists : [],
    tracks: Array.isArray(obj.tracks) ? obj.tracks : [],
    favoriteIds: Array.isArray(obj.favoriteIds) ? obj.favoriteIds : [],
    recentIds: Array.isArray(obj.recentIds) ? obj.recentIds : [],
    eqBands: Array.isArray(obj.eqBands) ? obj.eqBands : [],
    eqEnabled: typeof obj.eqEnabled === 'boolean' ? obj.eqEnabled : true,
    volume: typeof obj.volume === 'number' && Number.isFinite(obj.volume) ? obj.volume : 0.8,
    preferredFormat:
      obj.preferredFormat === 'mp3' || obj.preferredFormat === 'wav' || obj.preferredFormat === 'mp4'
        ? obj.preferredFormat
        : 'mp3',
    preferredBitrate:
      obj.preferredBitrate === 320 || obj.preferredBitrate === 256 || obj.preferredBitrate === 192
        ? obj.preferredBitrate
        : 320,
    cacheOptions:
      obj.cacheOptions && typeof obj.cacheOptions === 'object'
        ? obj.cacheOptions
        : { cacheAudio: true, cacheLyrics: true, cacheArtwork: true, enforce320Kbps: true },
    homeSettings:
      obj.homeSettings && typeof obj.homeSettings === 'object'
        ? obj.homeSettings
        : {
            showQuickTiles: true,
            showGenres: true,
            showPlaylists: true,
            showRecentlyPlayed: true,
            showRecentlyAdded: true,
            showDiscoverArtists: true,
            showServers: true,
            showLibrary: true,
          },
    lyricsAutoScroll: typeof obj.lyricsAutoScroll === 'boolean' ? obj.lyricsAutoScroll : true,
    lyricsScrollSpeed:
      typeof obj.lyricsScrollSpeed === 'number' && Number.isFinite(obj.lyricsScrollSpeed)
        ? obj.lyricsScrollSpeed
        : 1,
    shuffle: typeof obj.shuffle === 'boolean' ? obj.shuffle : false,
    repeatMode:
      obj.repeatMode === 'off' || obj.repeatMode === 'all' || obj.repeatMode === 'one'
        ? obj.repeatMode
        : 'all',
    githubRepo:
      typeof obj.githubRepo === 'string' && obj.githubRepo.trim()
        ? obj.githubRepo.trim()
        : 'Gavosta/StreamBridge',
    otaAutoCheck: typeof obj.otaAutoCheck === 'boolean' ? obj.otaAutoCheck : true,
    otaState:
      obj.otaState && typeof obj.otaState === 'object'
        ? obj.otaState
        : { syncedVersion: '1.2.0', syncedSha: null, lastSyncedAt: null },
    plexClientId: typeof obj.plexClientId === 'string' && obj.plexClientId ? obj.plexClientId : undefined,
    plexGenreSyncCache:
      obj.plexGenreSyncCache && typeof obj.plexGenreSyncCache === 'object'
        ? obj.plexGenreSyncCache
        : undefined,
    genreLookupCache:
      obj.genreLookupCache && typeof obj.genreLookupCache === 'object'
        ? obj.genreLookupCache
        : undefined,
    currentTrackId: typeof obj.currentTrackId === 'string' ? obj.currentTrackId : null,
    currentTime:
      typeof obj.currentTime === 'number' && Number.isFinite(obj.currentTime) && obj.currentTime > 0
        ? obj.currentTime
        : 0,
    queueIds: Array.isArray(obj.queueIds) ? obj.queueIds : [],
    playbackContextIds: Array.isArray(obj.playbackContextIds) ? obj.playbackContextIds : [],
  };
}

export async function savePersistentVault(payload: StreamBridgeVaultPayload): Promise<void> {
  const serializable: StreamBridgeVaultPayload = {
    ...payload,
    tracks: payload.tracks.map((t) => ({
      ...t,
      streamUrl: t.sourceType === 'local' ? '' : t.streamUrl,
      artworkUrl: t.artworkUrl?.startsWith('blob:') ? undefined : t.artworkUrl,
      lyrics: t.hasCachedLyrics ? undefined : t.lyrics,
    })),
  };

  setLocalVaultTimestamp(serializable.updatedAt);

  const json = JSON.stringify(serializable);
  const tasks: Promise<unknown>[] = [];

  tasks.push(saveVaultRecord(serializable).catch(() => {}));

  const androidPlugin = getAndroidVaultPlugin();
  if (typeof androidPlugin?.savePersistentVault === 'function') {
    tasks.push(
      Promise.resolve(androidPlugin.savePersistentVault({ data: json })).catch(() => {})
    );
  }

  const electronBridge = getElectronVaultBridge();
  if (typeof electronBridge?.savePersistentVault === 'function') {
    tasks.push(
      Promise.resolve(electronBridge.savePersistentVault(json)).catch(() => {})
    );
  }

  await Promise.allSettled(tasks);
}

export async function loadPersistentVault(): Promise<StreamBridgeVaultPayload | null> {
  const candidates: StreamBridgeVaultPayload[] = [];

  const [idbRes, androidRes, electronRes] = await Promise.allSettled([
    loadVaultRecord<StreamBridgeVaultPayload>(),
    (async () => {
      const plugin = getAndroidVaultPlugin();
      if (typeof plugin?.loadPersistentVault !== 'function') return null;
      return await plugin.loadPersistentVault();
    })(),
    (async () => {
      const bridge = getElectronVaultBridge();
      if (typeof bridge?.loadPersistentVault !== 'function') return null;
      return await bridge.loadPersistentVault();
    })(),
  ]);

  if (idbRes.status === 'fulfilled' && idbRes.value) {
    const parsed = sanitizeVaultPayload(idbRes.value);
    if (parsed) candidates.push(parsed);
  }

  if (androidRes.status === 'fulfilled' && androidRes.value) {
    const res = androidRes.value;
    if (res.data) {
      try {
        const parsed = sanitizeVaultPayload(JSON.parse(res.data));
        if (parsed) candidates.push(parsed);
      } catch {
        // Fallback to SharedPreferences fields below
      }
    }
    if (res.serversFallback || res.playlistsFallback || res.githubRepoFallback) {
      try {
        const fallbackServers = res.serversFallback ? JSON.parse(res.serversFallback) : [];
        const fallbackPlaylists = res.playlistsFallback ? JSON.parse(res.playlistsFallback) : [];
        const fallbackPayload = sanitizeVaultPayload({
          version: 1,
          updatedAt: typeof res.updatedAt === 'number' && res.updatedAt > 0 ? res.updatedAt : 1,
          servers: Array.isArray(fallbackServers) ? fallbackServers : [],
          playlists: Array.isArray(fallbackPlaylists) ? fallbackPlaylists : [],
          tracks: [],
          githubRepo: res.githubRepoFallback || 'Gavosta/StreamBridge',
          plexClientId: res.plexClientIdFallback || undefined,
        });
        if (fallbackPayload && (fallbackPayload.servers.length > 0 || fallbackPayload.playlists.length > 0)) {
          candidates.push(fallbackPayload);
        }
      } catch {
        // Ignore corrupt fallback prefs
      }
    }
  }

  if (electronRes.status === 'fulfilled' && electronRes.value?.data) {
    try {
      const parsed = sanitizeVaultPayload(JSON.parse(electronRes.value.data));
      if (parsed) candidates.push(parsed);
    } catch {
      // Ignore corrupt desktop vault JSON
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.updatedAt - a.updatedAt);
  return candidates[0];
}
