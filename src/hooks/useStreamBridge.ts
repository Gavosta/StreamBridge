import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_EQ_BANDS,
  DEFAULT_PLAYLISTS,
  DEFAULT_TRACKS,
  EQ_PRESETS,
} from '../data/defaultCatalog';
import { audioEngine } from '../services/audioEngine';
import {
  getRecentServerTracks,
  RECENT_SERVER_PLAYLIST_ID,
} from '../utils/recentServerTracks';
import {
  cacheTrackForOffline,
  clearAllOfflineTracks,
  deleteOfflineArtworksBatch,
  deleteOfflineLyricsBatch,
  deleteOfflineTrack,
  deleteOfflineTracksBatch,
  getAllOfflineSnapshot,
  getCachedOfflineArtworkUrlSync,
  getOfflineAudioBlob,
  getOfflineAudioKeySet,
  lookupOnlineLyrics,
  lookupOnlineTrackMetadata,
  prewarmTrackArtwork,
  saveOfflineArtwork,
  saveOfflineBlob,
  saveOfflineLyrics,
} from '../services/offlineStore';
import {
  runWithBackgroundCacheLock,
  startBackgroundCacheService,
  stopBackgroundCacheService,
  updateBackgroundCacheProgress,
} from '../services/backgroundCache';
import {
  registerMediaControlHandlers,
  syncBackgroundMediaState,
} from '../services/backgroundMedia';

const MAX_CONCURRENT_OFFLINE_DOWNLOADS = 4;
import {
  applyInAppOtaUpdate,
  fetchGitHubUpdates,
  triggerAndroidApkInstall,
} from '../services/githubOta';
import {
  getLocalVaultTimestamp,
  loadPersistentVault,
  PLEX_CID_KEY,
  savePersistentVault,
  setLocalVaultTimestamp,
  StreamBridgeVaultPayload,
} from '../services/persistentVault';
import {
  downloadTextFile,
  deletePlayOnPlaylist,
  ensureProxyConnection,
  fetchPlexTrackGenres,
  findServerForTrack,
  invalidateProxyConnection,
  isProxyConnectionVerified,
  parsePlaylistFile,
  preparePlayOnDirectAudioUrl,
  pushPlaylistToServer,
  registerServerProxyConnection,
  resolvePlayOnDirectStreamUrl,
  serializePlaylistToJson,
  serializePlaylistToM3u8,
  ServerSyncResult,
  syncAmazonBridgeServer,
  syncKodiServer,
  syncPlayOnServer,
  syncPlexServer,
  syncSubsonicServer,
} from '../services/serverSync';

function isNativeCapacitorApp(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } })
    .Capacitor;
  return Boolean(cap?.isNativePlatform?.());
}

function extractArtworkSignature(url?: string): string {
  if (!url || url.startsWith('blob:')) return '';
  if (url.startsWith('/api/proxy/stream?')) {
    try {
      const q = new URLSearchParams(url.split('?')[1] || '');
      return q.get('path') || url;
    } catch {
      return url;
    }
  }
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return url;
  }
}

function extractProxyConnId(url?: string): string {
  if (!url || !url.startsWith('/api/proxy/stream?')) return '';
  try {
    const q = new URLSearchParams(url.split('?')[1] || '');
    const conn = q.get('conn') || '';
    return /^[a-f0-9]{16,32}$/i.test(conn) ? conn : '';
  } catch {
    return '';
  }
}
import {
  AudioBitrate,
  AudioQualityFormat,
  AudioSourceType,
  CacheOptions,
  EqBand,
  GitHubOtaState,
  GitHubUpdateInfo,
  HomeDisplaySettings,
  OfflineTransferProgress,
  Playlist,
  RadioStation,
  RepeatMode,
  ServerConnection,
  ToastMessage,
  Track,
} from '../types/audio';
import { extractRawRadioUrl, getPlayableRadioUrl } from '../services/radioDirectory';
import { extractAudioTags } from '../utils/audioTags';
import { extractFilenameMeta } from '../utils/formatters';

const STORAGE_KEYS = {
  tracks: 'streambridge_tracks_v2',
  playlists: 'streambridge_playlists_v2',
  favorites: 'streambridge_favorites_v2',
  eqBands: 'streambridge_eq_bands_v2',
  eqEnabled: 'streambridge_eq_enabled_v2',
  volume: 'streambridge_volume_v2',
  recent: 'streambridge_recent_v2',
  servers: 'streambridge_servers_v2',
  qualityFormat: 'streambridge_quality_format_v2',
  qualityBitrate: 'streambridge_quality_bitrate_v2',
  cacheOptions: 'streambridge_cache_options_v2',
  homeSettings: 'streambridge_home_settings_v2',
  lyricsScrollEnabled: 'streambridge_lyrics_scroll_v2',
  lyricsScrollSpeed: 'streambridge_lyrics_speed_v2',
  shuffle: 'streambridge_shuffle_v2',
  repeatMode: 'streambridge_repeat_v2',
  githubRepo: 'streambridge_github_repo_v1',
  otaAutoCheck: 'streambridge_ota_autocheck_v1',
  otaState: 'streambridge_ota_state_v1',
  currentTrackId: 'streambridge_current_track_v2',
  currentTime: 'streambridge_current_time_v2',
  queueIds: 'streambridge_queue_v2',
  playbackContextIds: 'streambridge_playback_context_v2',
  genreLookupCache: 'streambridge_genre_lookup_v1',
  plexGenreSyncCache: 'streambridge_plex_genre_sync_v1',
};

const PLACEHOLDER_GENRE_SET = new Set([
  '',
  'fichier local',
  'web stream',
  'radio live',
  'plex',
  'plex server',
  'kodi',
  'subsonic',
  'playon',
  'amazon music',
  'm3u playlist',
  'playlist importée',
  'pls playlist',
  'unknown',
  'genre inconnu',
]);

function isPlaceholderGenre(genre?: string): boolean {
  if (!genre || typeof genre !== 'string') return true;
  return PLACEHOLDER_GENRE_SET.has(genre.trim().toLowerCase());
}

function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

const DEFAULT_CACHE_OPTIONS: CacheOptions = {
  cacheAudio: true,
  cacheLyrics: true,
  cacheArtwork: true,
  enforce320Kbps: true,
};

const DEFAULT_HOME_SETTINGS: HomeDisplaySettings = {
  showQuickTiles: true,
  showGenres: true,
  showPlaylists: true,
  showRecentlyPlayed: true,
  showRecentlyAdded: true,
  showDiscoverArtists: true,
  showServers: false,
  showLibrary: true,
};

const LEGACY_DEFAULT_TRACK_IDS = new Set([
  'lib-analog-drift',
  'lib-nordic-echo',
  'lib-studio-session',
  'lib-midnight-pulse',
  'radio-somafm-groove',
  'radio-somafm-drone',
  'radio-radioparadise-mellow',
  'radio-nightride-chillsynth',
  'radio-dir-somafm-groovesalad',
  'radio-dir-somafm-defcon',
  'radio-dir-somafm-lush',
  'radio-dir-somafm-deepspace',
  'radio-dir-radioparadise-main',
  'radio-dir-fip-paris',
  'radio-dir-kexp',
  'radio-dir-nightride-fm',
]);

const LEGACY_DEFAULT_PLAYLIST_IDS = new Set(['pl-late-night', 'pl-studio-mix']);
const PURGE_FLAG_KEY = 'streambridge_defaults_purged_v2';

function purgeLegacyDefaultsOnce(): void {
  try {
    if (localStorage.getItem(PURGE_FLAG_KEY) === '1') return;

    const rawTracks = localStorage.getItem(STORAGE_KEYS.tracks);
    if (rawTracks) {
      const parsed = JSON.parse(rawTracks);
      if (Array.isArray(parsed)) {
        const cleaned = parsed.filter(
          (t: Track) => t && !LEGACY_DEFAULT_TRACK_IDS.has(t.id)
        );
        localStorage.setItem(STORAGE_KEYS.tracks, JSON.stringify(cleaned));
      }
    }

    const rawPlaylists = localStorage.getItem(STORAGE_KEYS.playlists);
    if (rawPlaylists) {
      const parsed = JSON.parse(rawPlaylists);
      if (Array.isArray(parsed)) {
        const cleaned = parsed
          .filter((p: Playlist) => p && !LEGACY_DEFAULT_PLAYLIST_IDS.has(p.id))
          .map((p: Playlist) => ({
            ...p,
            trackIds: Array.isArray(p.trackIds)
              ? p.trackIds.filter((id) => !LEGACY_DEFAULT_TRACK_IDS.has(id))
              : [],
          }));
        localStorage.setItem(STORAGE_KEYS.playlists, JSON.stringify(cleaned));
      }
    }

    for (const key of [STORAGE_KEYS.favorites, STORAGE_KEYS.recent]) {
      const rawIds = localStorage.getItem(key);
      if (rawIds) {
        const parsed = JSON.parse(rawIds);
        if (Array.isArray(parsed)) {
          localStorage.setItem(
            key,
            JSON.stringify(parsed.filter((id: string) => !LEGACY_DEFAULT_TRACK_IDS.has(id)))
          );
        }
      }
    }

    localStorage.setItem(PURGE_FLAG_KEY, '1');
  } catch {
    // Ignore storage errors
  }
}

const VALID_SOURCE_TYPES = new Set<string>([
  'library',
  'local',
  'url',
  'radio',
  'plex',
  'kodi',
  'amazon',
  'subsonic',
  'playon',
]);

function sanitizeTrack(raw: unknown): Track | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const t = raw as Partial<Track>;
  if (typeof t.id !== 'string' || !t.id || LEGACY_DEFAULT_TRACK_IDS.has(t.id)) {
    return null;
  }
  const sourceType =
    typeof t.sourceType === 'string' && VALID_SOURCE_TYPES.has(t.sourceType)
      ? (t.sourceType as AudioSourceType)
      : 'url';
  const isOffline = Boolean(t.isOffline);
  return {
    ...(t as Track),
    id: t.id,
    title: typeof t.title === 'string' && t.title ? t.title : 'Titre sans nom',
    artist: typeof t.artist === 'string' && t.artist ? t.artist : 'Artiste inconnu',
    album: typeof t.album === 'string' ? t.album : '',
    duration: typeof t.duration === 'number' && Number.isFinite(t.duration) ? t.duration : 0,
    sourceType,
    streamUrl:
      sourceType === 'local' && !isOffline
        ? ''
        : typeof t.streamUrl === 'string'
        ? t.streamUrl
        : '',
    needsRelink: sourceType === 'local' && !isOffline ? true : Boolean(t.needsRelink),
    isLive: Boolean(t.isLive),
    isOffline,
    artworkUrl: typeof t.artworkUrl === 'string' ? t.artworkUrl : undefined,
  };
}

function loadInitialTracks(): Track[] {
  purgeLegacyDefaultsOnce();
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.tracks);
    if (!raw) return DEFAULT_TRACKS;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0) return [];

    return parsed.map(sanitizeTrack).filter((t): t is Track => Boolean(t));
  } catch {
    return [];
  }
}

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as unknown;
    if (parsed === null || parsed === undefined) return fallback;
    if (Array.isArray(fallback)) {
      return (Array.isArray(parsed) ? parsed : fallback) as T;
    }
    if (typeof fallback === 'object' && fallback !== null) {
      if (typeof parsed !== 'object' || Array.isArray(parsed)) return fallback;
      return { ...fallback, ...(parsed as Record<string, unknown>) } as T;
    }
    if (typeof fallback === 'boolean') {
      return (typeof parsed === 'boolean' ? parsed : fallback) as T;
    }
    if (typeof fallback === 'number') {
      return (typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : fallback) as T;
    }
    if (typeof fallback === 'string') {
      return (typeof parsed === 'string' ? parsed : fallback) as T;
    }
    return parsed as T;
  } catch {
    return fallback;
  }
}

function sanitizePlaylistList(rawList: unknown[]): Playlist[] {
  return rawList
    .filter(
      (item): item is Record<string, unknown> =>
        Boolean(item && typeof item === 'object' && !Array.isArray(item))
    )
    .map((p) => {
      const id = typeof p.id === 'string' && p.id ? p.id : null;
      if (!id || LEGACY_DEFAULT_PLAYLIST_IDS.has(id)) return null;
      const trackIds = Array.isArray(p.trackIds)
        ? p.trackIds.filter(
            (tid): tid is string =>
              typeof tid === 'string' && tid.length > 0 && !LEGACY_DEFAULT_TRACK_IDS.has(tid)
          )
        : [];
      const sourceProvider =
        typeof p.sourceProvider === 'string' && VALID_SOURCE_TYPES.has(p.sourceProvider)
          ? (p.sourceProvider as AudioSourceType)
          : undefined;
      return {
        ...(p as unknown as Playlist),
        id,
        name: typeof p.name === 'string' && p.name ? p.name : 'Playlist',
        description: typeof p.description === 'string' ? p.description : undefined,
        artworkUrl: typeof p.artworkUrl === 'string' ? p.artworkUrl : undefined,
        sourceProvider,
        trackIds,
        createdAt:
          typeof p.createdAt === 'number' && Number.isFinite(p.createdAt)
            ? p.createdAt
            : Date.now(),
        updatedAt:
          typeof p.updatedAt === 'number' && Number.isFinite(p.updatedAt)
            ? p.updatedAt
            : Date.now(),
      } as Playlist;
    })
    .filter((p): p is Playlist => Boolean(p));
}

function loadSanitizedPlaylists(): Playlist[] {
  const rawList = loadJson<unknown[]>(STORAGE_KEYS.playlists, DEFAULT_PLAYLISTS);
  return sanitizePlaylistList(rawList);
}

function sanitizeServerList(rawList: unknown[]): ServerConnection[] {
  const now = Date.now();
  return rawList
    .filter(
      (item): item is Record<string, unknown> =>
        Boolean(item && typeof item === 'object' && !Array.isArray(item))
    )
    .map((s): ServerConnection | null => {
      const id = typeof s.id === 'string' && s.id ? s.id : null;
      if (!id) return null;
      const provider: ServerConnection['provider'] =
        s.provider === 'plex' ||
        s.provider === 'kodi' ||
        s.provider === 'amazon' ||
        s.provider === 'subsonic' ||
        s.provider === 'playon'
          ? s.provider
          : 'plex';
      const preferredFormat: AudioQualityFormat =
        s.preferredFormat === 'mp3' || s.preferredFormat === 'wav' || s.preferredFormat === 'mp4'
          ? s.preferredFormat
          : 'mp3';
      const preferredBitrate: AudioBitrate =
        s.preferredBitrate === 320 ||
        s.preferredBitrate === 256 ||
        s.preferredBitrate === 192 ||
        s.preferredBitrate === 128
          ? s.preferredBitrate
          : 320;
      const serverUrl =
        typeof s.serverUrl === 'string'
          ? s.serverUrl
          : typeof s.baseUrl === 'string'
            ? s.baseUrl
            : '';
      return {
        ...(s as unknown as ServerConnection),
        id,
        name: typeof s.name === 'string' && s.name ? s.name : 'Serveur',
        provider,
        serverUrl,
        connectedAt:
          typeof s.connectedAt === 'number' && Number.isFinite(s.connectedAt)
            ? s.connectedAt
            : now,
        lastSyncedAt:
          typeof s.lastSyncedAt === 'number' && Number.isFinite(s.lastSyncedAt)
            ? s.lastSyncedAt
            : now,
        trackCount:
          typeof s.trackCount === 'number' && Number.isFinite(s.trackCount)
            ? s.trackCount
            : 0,
        playlistCount:
          typeof s.playlistCount === 'number' && Number.isFinite(s.playlistCount)
            ? s.playlistCount
            : 0,
        status: s.status === 'error' ? 'error' : 'connected',
        connectionMode: s.connectionMode === 'browser' ? 'browser' : 'proxy',
        preferredFormat,
        preferredBitrate,
      };
    })
    .filter((s): s is ServerConnection => s !== null);
}

function loadSanitizedServers(): ServerConnection[] {
  const rawList = loadJson<unknown[]>(STORAGE_KEYS.servers, []);
  return sanitizeServerList(rawList);
}

function loadSanitizedStringArray(key: string): string[] {
  const raw = loadJson<unknown[]>(key, []);
  return raw.filter((item): item is string => typeof item === 'string' && item.length > 0);
}

function loadSanitizedEqBands(): EqBand[] {
  const raw = loadJson<unknown[]>(STORAGE_KEYS.eqBands, DEFAULT_EQ_BANDS);
  const valid = raw.filter(
    (b): b is EqBand =>
      Boolean(
        b &&
          typeof b === 'object' &&
          !Array.isArray(b) &&
          typeof (b as EqBand).frequency === 'number' &&
          Number.isFinite((b as EqBand).frequency) &&
          typeof (b as EqBand).gain === 'number' &&
          Number.isFinite((b as EqBand).gain) &&
          typeof (b as EqBand).label === 'string' &&
          typeof (b as EqBand).type === 'string'
      )
  );
  return valid.length === DEFAULT_EQ_BANDS.length ? valid : DEFAULT_EQ_BANDS;
}

function probeAudioDuration(url: string): Promise<number> {
  return new Promise((resolve) => {
    const audio = new Audio();
    audio.preload = 'metadata';
    const cleanup = () => {
      audio.removeAttribute('src');
      audio.load();
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve(0);
    }, 3000);
    audio.addEventListener('loadedmetadata', () => {
      clearTimeout(timer);
      const dur = Number.isFinite(audio.duration) ? Math.round(audio.duration) : 0;
      cleanup();
      resolve(dur);
    });
    audio.addEventListener('error', () => {
      clearTimeout(timer);
      cleanup();
      resolve(0);
    });
    audio.src = url;
  });
}

export function useStreamBridge() {
  const [tracks, setTracks] = useState<Track[]>(loadInitialTracks);
  const [playlists, setPlaylists] = useState<Playlist[]>(loadSanitizedPlaylists);
  const [servers, setServers] = useState<ServerConnection[]>(loadSanitizedServers);
  const [favoriteIds, setFavoriteIds] = useState<string[]>(() =>
    loadSanitizedStringArray(STORAGE_KEYS.favorites)
  );
  const [recentIds, setRecentIds] = useState<string[]>(() =>
    loadSanitizedStringArray(STORAGE_KEYS.recent)
  );

  const [preferredFormat, setPreferredFormat] = useState<AudioQualityFormat>(() => {
    const fmt = loadJson<string>(STORAGE_KEYS.qualityFormat, 'mp3');
    return fmt === 'mp3' || fmt === 'wav' || fmt === 'mp4' ? fmt : 'mp3';
  });
  const [preferredBitrate, setPreferredBitrate] = useState<AudioBitrate>(() => {
    const rate = loadJson<number>(STORAGE_KEYS.qualityBitrate, 320);
    return rate === 320 || rate === 256 || rate === 192 ? rate : 320;
  });
  const [cacheOptions, setCacheOptions] = useState<CacheOptions>(() =>
    loadJson(STORAGE_KEYS.cacheOptions, DEFAULT_CACHE_OPTIONS)
  );
  const [homeSettings, setHomeSettings] = useState<HomeDisplaySettings>(() => {
    const saved = loadJson<Partial<HomeDisplaySettings>>(STORAGE_KEYS.homeSettings, {});
    const merged: HomeDisplaySettings = {
      ...DEFAULT_HOME_SETTINGS,
      ...saved,
    };
    try {
      const migrateKey = 'streambridge_hide_sources_migrated_v1';
      if (localStorage.getItem(migrateKey) !== '1') {
        merged.showServers = false;
        localStorage.setItem(migrateKey, '1');
      }
    } catch {
      // ignore storage errors
    }
    return merged;
  });
  const [lyricsAutoScroll, setLyricsAutoScroll] = useState<boolean>(() =>
    loadJson(STORAGE_KEYS.lyricsScrollEnabled, true)
  );
  const [lyricsScrollSpeed, setLyricsScrollSpeed] = useState<number>(() =>
    loadJson(STORAGE_KEYS.lyricsScrollSpeed, 1)
  );

  const [downloadingIds, setDownloadingIds] = useState<Record<string, boolean>>({});
  const [syncingServerIds, setSyncingServerIds] = useState<Record<string, boolean>>({});
  const [offlineTransferProgress, setOfflineTransferProgress] =
    useState<OfflineTransferProgress>({
      active: false,
      completed: 0,
      total: 0,
      ok: 0,
      failed: 0,
      retrying: false,
      currentTitle: '',
      bytesPerSec: 0,
      etaSeconds: null,
      startedAt: 0,
    });

  const initialSessionRef = useRef<{
    trackId: string | null;
    time: number;
    duration: number;
    queueIds: string[];
    contextIds: string[];
  } | null>(null);

  if (initialSessionRef.current === null) {
    const validIds = new Set(tracks.map((t) => t.id));
    const savedTrackId = loadJson<string>(STORAGE_KEYS.currentTrackId, '');
    let resolvedTrackId: string | null =
      savedTrackId && validIds.has(savedTrackId) ? savedTrackId : null;

    if (!resolvedTrackId) {
      const recentMatch = recentIds.find((id) => validIds.has(id));
      if (recentMatch) {
        resolvedTrackId = recentMatch;
      } else {
        const firstPlayable = tracks.find((t) => !t.needsRelink || t.isOffline);
        resolvedTrackId = firstPlayable?.id ?? tracks[0]?.id ?? null;
      }
    }

    const restoredTrack = resolvedTrackId
      ? tracks.find((t) => t.id === resolvedTrackId) ?? null
      : null;

    let resolvedTime = 0;
    if (restoredTrack && !restoredTrack.isLive) {
      const savedPos = loadJson<{ trackId?: string; time?: number }>(
        STORAGE_KEYS.currentTime,
        {}
      );
      if (
        savedPos.trackId === restoredTrack.id &&
        typeof savedPos.time === 'number' &&
        Number.isFinite(savedPos.time) &&
        savedPos.time > 0
      ) {
        resolvedTime =
          restoredTrack.duration > 0 &&
          savedPos.time >= Math.max(0, restoredTrack.duration - 1.5)
            ? 0
            : savedPos.time;
      }
    }

    const restoredQueue = loadSanitizedStringArray(STORAGE_KEYS.queueIds).filter((id) =>
      validIds.has(id)
    );
    const restoredContext = loadSanitizedStringArray(STORAGE_KEYS.playbackContextIds).filter(
      (id) => validIds.has(id)
    );

    initialSessionRef.current = {
      trackId: resolvedTrackId,
      time: resolvedTime,
      duration: restoredTrack && !restoredTrack.isLive ? restoredTrack.duration || 0 : 0,
      queueIds: restoredQueue,
      contextIds: restoredContext,
    };
  }

  const [currentTrackId, setCurrentTrackId] = useState<string | null>(
    () => initialSessionRef.current?.trackId ?? null
  );
  const [queueIds, setQueueIds] = useState<string[]>(
    () => initialSessionRef.current?.queueIds ?? []
  );
  const [historyIds, setHistoryIds] = useState<string[]>([]);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(
    () => initialSessionRef.current?.time ?? 0
  );
  const [duration, setDuration] = useState(
    () => initialSessionRef.current?.duration ?? 0
  );
  const [volume, setVolumeState] = useState<number>(() =>
    loadJson(STORAGE_KEYS.volume, 0.8)
  );
  const [isMuted, setIsMuted] = useState(false);
  const [shuffle, setShuffle] = useState<boolean>(() =>
    loadJson(STORAGE_KEYS.shuffle, false)
  );
  const [repeatMode, setRepeatMode] = useState<RepeatMode>(() => {
    const mode = loadJson<string>(STORAGE_KEYS.repeatMode, 'all');
    return mode === 'off' || mode === 'all' || mode === 'one' ? mode : 'all';
  });
  const [playbackRate, setPlaybackRateState] = useState(1);
  const [eqActive, setEqActive] = useState(true);

  const [eqBands, setEqBandsState] = useState<EqBand[]>(loadSanitizedEqBands);
  const [eqEnabled, setEqEnabledState] = useState<boolean>(() =>
    loadJson(STORAGE_KEYS.eqEnabled, true)
  );

  const [sleepTimerMinutes, setSleepTimerMinutes] = useState<number | null>(null);
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number>(0);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const [githubRepo, setGithubRepo] = useState<string>(() =>
    loadJson(STORAGE_KEYS.githubRepo, 'Gavosta/StreamBridge')
  );
  const [otaAutoCheck, setOtaAutoCheck] = useState<boolean>(() =>
    loadJson(STORAGE_KEYS.otaAutoCheck, true)
  );
  const [otaState, setOtaState] = useState<GitHubOtaState>(() =>
    loadJson(STORAGE_KEYS.otaState, {
      syncedVersion: '1.2.0',
      syncedSha: null,
      lastSyncedAt: null,
    })
  );
  const [githubUpdateInfo, setGithubUpdateInfo] = useState<GitHubUpdateInfo | null>(null);
  const [checkingOta, setCheckingOta] = useState(false);
  const [applyingOta, setApplyingOta] = useState(false);
  const [otaFeedback, setOtaFeedback] = useState<{
    text: string;
    tone: 'info' | 'success' | 'error';
  } | null>(null);

  // Hydrate offline IndexedDB status (audio, artwork, lyrics) on mount
  useEffect(() => {
    let active = true;
    void getAllOfflineSnapshot().then(async ({ audioBytes, artworkIds, lyricsMap }) => {
      if (!active) return;

      setTracks((prev) =>
        prev.map((t) => {
          const cachedBytes = audioBytes[t.id];
          const cachedLyric = lyricsMap[t.id];
          const hasArt = artworkIds.has(t.id);
          const syncArt = hasArt ? getCachedOfflineArtworkUrlSync(t.id) : null;
          return {
            ...t,
            isOffline: cachedBytes !== undefined,
            offlineSizeBytes:
              cachedBytes !== undefined
                ? cachedBytes > 0
                  ? cachedBytes
                  : t.offlineSizeBytes
                : undefined,
            needsRelink: cachedBytes !== undefined ? false : t.needsRelink,
            hasCachedArtwork: hasArt,
            artworkUrl: syncArt || t.artworkUrl,
            hasCachedLyrics: Boolean(cachedLyric),
            lyrics: cachedLyric || t.lyrics,
          };
        })
      );

      // Immediately prewarm active track + next 2 queued tracks artwork
      const currId = stateRef.current.currentTrackId;
      const trackById = new Map(stateRef.current.tracks.map((t) => [t.id, t]));
      const warmIds = [currId, ...stateRef.current.queueIds.slice(0, 2)].filter(
        (id): id is string => Boolean(id)
      );
      for (const wid of warmIds) {
        const wt = trackById.get(wid);
        if (wt) {
          void prewarmTrackArtwork({
            id: wt.id,
            artworkUrl: wt.artworkUrl,
            hasCachedArtwork: artworkIds.has(wt.id),
          });
        }
      }

      const localTargets = stateRef.current.tracks.filter(
        (t) =>
          t.sourceType === 'local' &&
          audioBytes[t.id] !== undefined &&
          (!artworkIds.has(t.id) ||
            t.artist === 'Appareil local' ||
            t.album === 'Appareil local' ||
            t.genre === 'Fichier local')
      );

      if (localTargets.length > 0) {
        await new Promise((r) => setTimeout(r, 600));
      }

      for (const target of localTargets) {
        if (!active) break;
        const blob = await getOfflineAudioBlob(target.id);
        const tags = blob ? await extractAudioTags(blob) : {};
        if (!active) break;

        let nextTitle = tags.title || target.title;
        let nextArtist =
          tags.artist && (target.artist === 'Appareil local' || target.artist === 'Artiste local')
            ? tags.artist
            : target.artist;
        let nextAlbum =
          tags.album && target.album === 'Appareil local' ? tags.album : target.album;
        let nextGenre =
          tags.genre && target.genre === 'Fichier local' ? tags.genre : target.genre;
        let nextYear = tags.year || target.year;

        let artUrl: string | undefined;
        if (tags.artworkBlob && !artworkIds.has(target.id)) {
          try {
            artUrl = await saveOfflineArtwork(target.id, tags.artworkBlob);
          } catch {
            // Best-effort artwork cache
          }
        }

        const missingArtwork = !artworkIds.has(target.id) && !artUrl && !target.artworkUrl;
        const missingFields =
          nextArtist === 'Appareil local' ||
          nextArtist === 'Artiste local' ||
          nextAlbum === 'Appareil local' ||
          nextGenre === 'Fichier local';

        if (missingArtwork || missingFields) {
          const online = await lookupOnlineTrackMetadata(nextTitle, nextArtist);
          if (!active) break;
          if (online) {
            if (nextArtist === 'Appareil local' || nextArtist === 'Artiste local') {
              nextArtist = online.artist || nextArtist;
            }
            if (nextAlbum === 'Appareil local') {
              nextAlbum = online.album || nextAlbum;
            }
            if (nextGenre === 'Fichier local') {
              nextGenre = online.genre || nextGenre;
            }
            if (!tags.year && online.year) {
              nextYear = online.year;
            }
            if (missingArtwork && online.artworkUrl) {
              try {
                const imgRes = await fetch(online.artworkUrl);
                if (imgRes.ok) {
                  const imgBlob = await imgRes.blob();
                  artUrl = await saveOfflineArtwork(target.id, imgBlob);
                } else {
                  artUrl = online.artworkUrl;
                }
              } catch {
                artUrl = online.artworkUrl;
              }
            }
          }
        }

        if (tags.lyrics && !lyricsMap[target.id]) {
          try {
            await saveOfflineLyrics(target.id, tags.lyrics);
          } catch {
            // Best-effort lyrics cache
          }
        }
        if (!active) break;

        if (
          nextTitle !== target.title ||
          nextArtist !== target.artist ||
          nextAlbum !== target.album ||
          nextGenre !== target.genre ||
          nextYear !== target.year ||
          tags.duration ||
          tags.bitrate ||
          tags.lyrics ||
          artUrl
        ) {
          setTracks((prev) =>
            prev.map((t) => {
              if (t.id !== target.id) return t;
              return {
                ...t,
                title: nextTitle,
                artist: nextArtist,
                album: nextAlbum,
                genre: nextGenre,
                year: nextYear,
                duration: tags.duration || t.duration,
                bitrate: tags.bitrate || t.bitrate,
                artworkUrl: artUrl || t.artworkUrl,
                hasCachedArtwork: Boolean(artUrl) || t.hasCachedArtwork,
                lyrics: tags.lyrics || t.lyrics,
                hasCachedLyrics: Boolean(tags.lyrics) || t.hasCachedLyrics,
              };
            })
          );
        }
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Background genre enrichment for existing tracks (Plex/Subsonic/Kodi/Local without musical genre)
  const genreMountedRef = useRef(true);
  const recentIdsRef = useRef(recentIds);
  recentIdsRef.current = recentIds;
  const genreEnrichRunningRef = useRef(false);
  const genreAttemptedRef = useRef<Record<string, number> | null>(null);
  if (genreAttemptedRef.current === null) {
    genreAttemptedRef.current = loadJson<Record<string, number>>(
      STORAGE_KEYS.genreLookupCache,
      {}
    );
  }

  useEffect(() => {
    genreMountedRef.current = true;
    return () => {
      genreMountedRef.current = false;
    };
  }, []);

  const unresolvedGenreCount = useMemo(
    () =>
      tracks.filter(
        (t) =>
          !t.isLive &&
          (t.sourceType === 'local' || t.sourceType === 'url') &&
          isPlaceholderGenre(t.genre)
      ).length,
    [tracks]
  );

  // Sync exact Plex server genres once automatically for connected Plex servers
  const plexGenreSyncRunningRef = useRef<Set<string>>(new Set());
  const plexGenreSyncedRef = useRef<Record<string, number> | null>(null);
  if (plexGenreSyncedRef.current === null) {
    plexGenreSyncedRef.current = loadJson<Record<string, number>>(
      STORAGE_KEYS.plexGenreSyncCache,
      {}
    );
  }

  useEffect(() => {
    const plexServers = servers.filter(
      (s) => s.provider === 'plex' && s.serverUrl && s.syncConfig?.authToken
    );
    if (plexServers.length === 0) return;

    const syncedMap = plexGenreSyncedRef.current || {};
    const pendingServers = plexServers.filter(
      (s) => !syncedMap[s.id] && !plexGenreSyncRunningRef.current.has(s.id)
    );
    if (pendingServers.length === 0) return;

    const otherPlexExists = plexServers.length > 1;
    for (const srv of pendingServers) {
      plexGenreSyncRunningRef.current.add(srv.id);
      void fetchPlexTrackGenres(srv)
        .then((genresByExternalId) => {
          if (!genreMountedRef.current) return;
          const totalMapped = Object.keys(genresByExternalId).length;
          if (totalMapped === 0) return;

          setTracks((prev) =>
            prev.map((t) => {
              const belongsToSrv =
                t.serverId === srv.id ||
                (!otherPlexExists && !t.serverId && t.sourceType === 'plex');
              if (!belongsToSrv) return t;
              const rk =
                t.externalId || t.id.replace(/^plex-(?:lan-)?/, '');
              const plexGenres = rk ? genresByExternalId[rk] : undefined;
              if (plexGenres && plexGenres.length > 0) {
                return {
                  ...t,
                  genre: plexGenres[0],
                  genres: plexGenres,
                };
              }
              return {
                ...t,
                genre: srv.connectionMode === 'browser' ? 'Plex' : 'Plex Server',
                genres: undefined,
              };
            })
          );

          syncedMap[srv.id] = Date.now();
          try {
            localStorage.setItem(
              STORAGE_KEYS.plexGenreSyncCache,
              JSON.stringify(syncedMap)
            );
          } catch {
            // Ignore quota errors
          }
        })
        .catch(() => {
          // Retry on next launch if Plex server unreachable
        })
        .finally(() => {
          plexGenreSyncRunningRef.current.delete(srv.id);
        });
    }
  }, [servers]);

  useEffect(() => {
    if (genreEnrichRunningRef.current || unresolvedGenreCount === 0) return;

    const now = Date.now();
    const retryMs = 7 * 24 * 60 * 60 * 1000;
    const attempted = genreAttemptedRef.current || {};
    const snapshotTracks = stateRef.current.tracks;
    const snapshotRecentIds = recentIdsRef.current;

    const recentPlayOnOrder = getRecentServerTracks(snapshotTracks, 150)
      .filter((t) => t.sourceType === 'playon' && !t.artworkUrl && !t.hasCachedArtwork);
    const recentPlayOnRank = new Map(recentPlayOnOrder.map((t, idx) => [t.id, idx]));

    const candidates = snapshotTracks.filter((t) => {
      if (t.isLive) return false;
      const isLocalOrUrlNeedingGenre =
        (t.sourceType === 'local' || t.sourceType === 'url') && isPlaceholderGenre(t.genre);
      const isRecentPlayOnNeedingArt = recentPlayOnRank.has(t.id);
      if (!isLocalOrUrlNeedingGenre && !isRecentPlayOnNeedingArt) return false;
      const lastAttempt = attempted[t.id];
      if (lastAttempt && now - lastAttempt < retryMs) return false;
      return Boolean(t.title && t.title.trim());
    });

    if (candidates.length === 0) return;

    genreEnrichRunningRef.current = true;

    const runEnrichment = async () => {
      await new Promise((r) => setTimeout(r, 350));
      if (!genreMountedRef.current) return;

      const recentRank = new Map(snapshotRecentIds.map((id, idx) => [id, idx]));
      const sorted = [...candidates].sort((a, b) => {
        const pa = recentPlayOnRank.has(a.id) ? recentPlayOnRank.get(a.id)! : 999999;
        const pb = recentPlayOnRank.has(b.id) ? recentPlayOnRank.get(b.id)! : 999999;
        if (pa !== pb) return pa - pb;
        const ra = recentRank.has(a.id) ? recentRank.get(a.id)! : 999999;
        const rb = recentRank.has(b.id) ? recentRank.get(b.id)! : 999999;
        return ra - rb;
      });

      const artistGenreCache = new Map<string, string>();
      for (const tr of stateRef.current.tracks) {
        if (!tr.isLive && !isPlaceholderGenre(tr.genre) && tr.artist) {
          const k = tr.artist.trim().toLowerCase();
          if (k && !artistGenreCache.has(k)) {
            artistGenreCache.set(k, tr.genre!.trim());
          }
        }
      }

      // Apply already-known artist genres immediately to any untagged tracks of those artists
      const immediateUpdates = new Map<string, { genre: string }>();
      const remainingForLookup: Track[] = [];
      for (const tr of sorted) {
        const artKey = (tr.artist || '').trim().toLowerCase();
        const needsArt = tr.sourceType === 'playon' && !tr.artworkUrl && !tr.hasCachedArtwork;
        const known = !needsArt && artKey ? artistGenreCache.get(artKey) : undefined;
        if (known) {
          immediateUpdates.set(tr.id, { genre: known });
        } else {
          remainingForLookup.push(tr);
        }
      }

      if (immediateUpdates.size > 0 && genreMountedRef.current) {
        setTracks((prev) =>
          prev.map((t) => {
            const u = immediateUpdates.get(t.id);
            return u ? { ...t, genre: u.genre } : t;
          })
        );
      }

      // Prioritize recent PlayOn tracks missing artwork, then 1 track per unique artist
      const seenArtists = new Set<string>();
      const playOnArtPass: Track[] = [];
      const primaryPass: Track[] = [];
      const secondaryPass: Track[] = [];
      for (const tr of remainingForLookup) {
        if (recentPlayOnRank.has(tr.id)) {
          playOnArtPass.push(tr);
          continue;
        }
        const artKey = (tr.artist || '').trim().toLowerCase();
        if (artKey && !seenArtists.has(artKey)) {
          seenArtists.add(artKey);
          primaryPass.push(tr);
        } else {
          secondaryPass.push(tr);
        }
      }

      const queue = [...playOnArtPass, ...primaryPass, ...secondaryPass].slice(0, 60);
      const pendingUpdates = new Map<
        string,
        { genre?: string; year?: number; artworkUrl?: string }
      >();

      const flushUpdates = () => {
        if (!genreMountedRef.current) return;
        // Propagate any newly learned artist genres to all matching placeholder tracks
        if (artistGenreCache.size > 0) {
          for (const tr of stateRef.current.tracks) {
            if (!tr.isLive && isPlaceholderGenre(tr.genre) && tr.artist) {
              const k = tr.artist.trim().toLowerCase();
              const g = artistGenreCache.get(k);
              if (g && !pendingUpdates.has(tr.id)) {
                pendingUpdates.set(tr.id, { genre: g });
              }
            }
          }
        }
        if (pendingUpdates.size === 0) return;
        const batch = new Map(pendingUpdates);
        pendingUpdates.clear();
        setTracks((prev) =>
          prev.map((t) => {
            const u = batch.get(t.id);
            if (!u) return t;
            return {
              ...t,
              genre: u.genre && isPlaceholderGenre(t.genre) ? u.genre : t.genre,
              year: t.year || u.year,
              artworkUrl: t.artworkUrl || u.artworkUrl,
            };
          })
        );
      };

      for (let i = 0; i < queue.length; i++) {
        if (!genreMountedRef.current) break;
        const tr = queue[i];
        const artKey = (tr.artist || '').trim().toLowerCase();
        const needsArt = tr.sourceType === 'playon' && !tr.artworkUrl && !tr.hasCachedArtwork;
        const cachedArtistGenre = artKey ? artistGenreCache.get(artKey) : undefined;

        attempted[tr.id] = Date.now();

        if (!needsArt && cachedArtistGenre) {
          pendingUpdates.set(tr.id, { genre: cachedArtistGenre });
          if (pendingUpdates.size >= 6) flushUpdates();
          continue;
        }

        try {
          const meta = await lookupOnlineTrackMetadata(tr.title, tr.artist);
          if (!genreMountedRef.current) break;
          const resolvedGenre =
            meta?.genre && !isPlaceholderGenre(meta.genre) ? meta.genre.trim() : undefined;
          if (resolvedGenre && artKey) {
            artistGenreCache.set(artKey, resolvedGenre);
          }
          if (resolvedGenre || meta?.artworkUrl) {
            pendingUpdates.set(tr.id, {
              genre: resolvedGenre,
              year: meta?.year,
              artworkUrl: meta?.artworkUrl,
            });
          }
        } catch {
          // Ignore network lookup errors
        }

        if (pendingUpdates.size >= 3 || i === queue.length - 1) {
          flushUpdates();
        }
        await new Promise((r) => setTimeout(r, 120));
      }

      flushUpdates();
      try {
        localStorage.setItem(STORAGE_KEYS.genreLookupCache, JSON.stringify(attempted));
      } catch {
        // Ignore quota errors
      }
    };

    void runEnrichment().finally(() => {
      genreEnrichRunningRef.current = false;
    });
  }, [unresolvedGenreCount]);

  const tracksById = useMemo(
    () => new Map(tracks.map((t) => [t.id, t])),
    [tracks]
  );

  const currentTrack = useMemo(
    () => (currentTrackId ? tracksById.get(currentTrackId) ?? null : null),
    [tracksById, currentTrackId]
  );

  const pushToast = useCallback((_text: string, _tone: ToastMessage['tone'] = 'info') => {
    // Floating toast popups disabled globally
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const persistTracksSnapshot = useCallback((list: Track[]) => {
    try {
      const serializable = list.map((t) => ({
        ...t,
        streamUrl: t.sourceType === 'local' ? '' : t.streamUrl,
        artworkUrl: t.artworkUrl?.startsWith('blob:') ? undefined : t.artworkUrl,
        lyrics: t.hasCachedLyrics ? undefined : t.lyrics,
      }));
      localStorage.setItem(STORAGE_KEYS.tracks, JSON.stringify(serializable));
    } catch {
      // Ignore quota exceeded
    }
  }, []);

  // Debounced persistence for library & preferences so batch/slider updates never block UI
  useEffect(() => {
    const timer = setTimeout(() => {
      persistTracksSnapshot(tracks);
    }, tracks.length > 250 ? 900 : 250);
    return () => clearTimeout(timer);
  }, [tracks, persistTracksSnapshot]);

  useEffect(() => {
    try {
      if (currentTrackId) {
        localStorage.setItem(STORAGE_KEYS.currentTrackId, JSON.stringify(currentTrackId));
      } else {
        localStorage.removeItem(STORAGE_KEYS.currentTrackId);
        localStorage.removeItem(STORAGE_KEYS.currentTime);
      }
    } catch {
      // Ignore
    }
  }, [currentTrackId]);

  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEYS.queueIds, JSON.stringify(queueIds));
      } catch {
        // Ignore
      }
    }, 150);
    return () => clearTimeout(timer);
  }, [queueIds]);

  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEYS.playlists, JSON.stringify(playlists));
      } catch {
        // Ignore
      }
    }, 150);
    return () => clearTimeout(timer);
  }, [playlists]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.servers, JSON.stringify(servers));
    } catch {
      // Ignore
    }
  }, [servers]);

  const reregisteredProxyKeysRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (isNativeCapacitorApp()) return;
    const proxyServers = servers.filter(
      (srv) => srv.connectionMode !== 'browser' && Boolean(srv.serverUrl)
    );
    if (proxyServers.length === 0) return;

    const sameProviderCounts = new Map<string, number>();
    for (const s of servers) {
      sameProviderCounts.set(s.provider, (sameProviderCounts.get(s.provider) || 0) + 1);
    }

    for (const srv of proxyServers) {
      const isSingleProviderServer = (sameProviderCounts.get(srv.provider) || 0) === 1;
      const trackConnIds = new Set<string>();
      for (const tr of tracks) {
        if (
          tr.serverId === srv.id ||
          (!tr.serverId && isSingleProviderServer && tr.sourceType === srv.provider)
        ) {
          const artConn = extractProxyConnId(tr.artworkUrl);
          if (artConn) trackConnIds.add(artConn);
          const streamConn = extractProxyConnId(tr.streamUrl);
          if (streamConn) trackConnIds.add(streamConn);
        }
      }
      const extraConnIds = Array.from(trackConnIds);
      const sig = `${srv.id}:${srv.connectionId || ''}:${srv.serverUrl}:${extraConnIds.join(',')}`;
      if (reregisteredProxyKeysRef.current.has(sig)) continue;
      reregisteredProxyKeysRef.current.add(sig);
      void registerServerProxyConnection(srv, extraConnIds).catch(() => {
        // Allow retry if backend wasn't ready yet
        reregisteredProxyKeysRef.current.delete(sig);
      });
    }
  }, [servers, tracks]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.favorites, JSON.stringify(favoriteIds));
    } catch {
      // Ignore
    }
  }, [favoriteIds]);

  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEYS.recent, JSON.stringify(recentIds));
      } catch {
        // Ignore
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [recentIds]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.qualityFormat, JSON.stringify(preferredFormat));
      localStorage.setItem(STORAGE_KEYS.qualityBitrate, JSON.stringify(preferredBitrate));
      localStorage.setItem(STORAGE_KEYS.cacheOptions, JSON.stringify(cacheOptions));
      localStorage.setItem(STORAGE_KEYS.homeSettings, JSON.stringify(homeSettings));
      localStorage.setItem(STORAGE_KEYS.lyricsScrollEnabled, JSON.stringify(lyricsAutoScroll));
      localStorage.setItem(STORAGE_KEYS.lyricsScrollSpeed, JSON.stringify(lyricsScrollSpeed));
      localStorage.setItem(STORAGE_KEYS.shuffle, JSON.stringify(shuffle));
      localStorage.setItem(STORAGE_KEYS.repeatMode, JSON.stringify(repeatMode));
      localStorage.setItem(STORAGE_KEYS.githubRepo, JSON.stringify(githubRepo));
      localStorage.setItem(STORAGE_KEYS.otaAutoCheck, JSON.stringify(otaAutoCheck));
      localStorage.setItem(STORAGE_KEYS.otaState, JSON.stringify(otaState));
    } catch {
      // Ignore
    }
  }, [
    preferredFormat,
    preferredBitrate,
    cacheOptions,
    homeSettings,
    lyricsAutoScroll,
    lyricsScrollSpeed,
    shuffle,
    repeatMode,
    githubRepo,
    otaAutoCheck,
    otaState,
  ]);

  useEffect(() => {
    audioEngine.setRepeatOne(repeatMode === 'one');
  }, [repeatMode]);

  useEffect(() => {
    audioEngine.setEqBands(eqBands, eqEnabled);
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEYS.eqBands, JSON.stringify(eqBands));
        localStorage.setItem(STORAGE_KEYS.eqEnabled, JSON.stringify(eqEnabled));
      } catch {
        // Ignore
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [eqBands, eqEnabled]);

  const isMutedRef = useRef(isMuted);
  isMutedRef.current = isMuted;

  // Initialize hardware volume from Android STREAM_MUSIC on native mobile and listen to physical volume buttons.
  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | null = null;

    if (audioEngine.isHardwareVolumeAvailable()) {
      void audioEngine.getHardwareVolume().then((hw) => {
        if (!active || !hw) return;
        setVolumeState(hw.volume);
        setIsMuted(hw.muted);
        audioEngine.setVolume(hw.volume, false);
        audioEngine.setMuted(hw.muted, false);
      });
      void audioEngine.subscribeHardwareVolume((hw) => {
        if (!active) return;
        setVolumeState(hw.volume);
        setIsMuted(hw.muted);
        audioEngine.setVolume(hw.volume, false);
        audioEngine.setMuted(hw.muted, false);
      }).then((unsub) => {
        if (active) unsubscribe = unsub;
        else if (unsub) unsub();
      });
    } else {
      audioEngine.setVolume(volume, false);
    }

    return () => {
      active = false;
      if (unsubscribe) unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEYS.volume, JSON.stringify(volume));
      } catch {
        // Ignore
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [volume]);

  const stateRef = useRef({
    tracks,
    playlists,
    servers,
    favoriteIds,
    recentIds,
    eqBands,
    eqEnabled,
    volume,
    currentTrackId,
    queueIds,
    shuffle,
    repeatMode,
    cacheOptions,
    homeSettings,
    preferredFormat,
    preferredBitrate,
    lyricsAutoScroll,
    lyricsScrollSpeed,
    githubRepo,
    otaAutoCheck,
    otaState,
  });
  const playlistSyncQueueRef = useRef(new Map<string, Promise<void>>());
  stateRef.current = {
    tracks,
    playlists,
    servers,
    favoriteIds,
    recentIds,
    eqBands,
    eqEnabled,
    volume,
    currentTrackId,
    queueIds,
    shuffle,
    repeatMode,
    cacheOptions,
    homeSettings,
    preferredFormat,
    preferredBitrate,
    lyricsAutoScroll,
    lyricsScrollSpeed,
    githubRepo,
    otaAutoCheck,
    otaState,
  };

  const batchCacheQueueRef = useRef<{
    running: boolean;
    pendingIds: string[];
    pendingSet: Set<string>;
    activeIds: Set<string>;
    totalPlanned: number;
    processedCount: number;
  }>({
    running: false,
    pendingIds: [],
    pendingSet: new Set(),
    activeIds: new Set(),
    totalPlanned: 0,
    processedCount: 0,
  });
  const batchCancelControllerRef = useRef<AbortController | null>(null);

  const playbackContextIdsRef = useRef<string[]>(
    initialSessionRef.current?.contextIds ?? []
  );
  const currentTimeRef = useRef(currentTime);
  currentTimeRef.current = currentTime;
  const historyIdsRef = useRef(historyIds);
  historyIdsRef.current = historyIds;
  const lastSavedTimeAtRef = useRef(0);
  const vaultHydratedRef = useRef(false);
  const playbackIntentIdRef = useRef(0);
  const pendingProxyCheckRef = useRef(false);
  const ephemeralTracksRef = useRef<Map<string, Track>>(new Map());

  const registerDiscoveredTracks = useCallback((incoming: Track[]) => {
    if (!Array.isArray(incoming) || incoming.length === 0) return;
    const map = ephemeralTracksRef.current;
    for (const tr of incoming) {
      if (tr?.id) {
        map.set(tr.id, tr);
      }
    }
    if (map.size > 600) {
      const excess = map.size - 600;
      let removed = 0;
      for (const k of map.keys()) {
        if (removed >= excess) break;
        map.delete(k);
        removed++;
      }
    }
  }, []);

  const ensureTrackPersisted = useCallback((trackOrId: Track | string): Track | null => {
    const id = typeof trackOrId === 'string' ? trackOrId : trackOrId.id;
    const existing = stateRef.current.tracks.find((t) => t.id === id);
    if (existing) return existing;
    const candidate =
      typeof trackOrId === 'string' ? ephemeralTracksRef.current.get(id) ?? null : trackOrId;
    if (!candidate) return null;
    ephemeralTracksRef.current.set(id, candidate);
    stateRef.current.tracks = [candidate, ...stateRef.current.tracks];
    setTracks((prev) => (prev.some((t) => t.id === id) ? prev : [candidate, ...prev]));
    return candidate;
  }, []);

  const buildVaultSnapshot = useCallback((): StreamBridgeVaultPayload => {
    const s = stateRef.current;
    let plexCid: string | undefined;
    try {
      plexCid = localStorage.getItem(PLEX_CID_KEY) || undefined;
    } catch {
      // Ignore storage error
    }
    return {
      version: 1,
      updatedAt: Date.now(),
      servers: s.servers,
      playlists: s.playlists,
      tracks: s.tracks,
      favoriteIds: s.favoriteIds,
      recentIds: s.recentIds,
      eqBands: s.eqBands,
      eqEnabled: s.eqEnabled,
      volume: s.volume,
      preferredFormat: s.preferredFormat,
      preferredBitrate: s.preferredBitrate,
      cacheOptions: s.cacheOptions,
      homeSettings: s.homeSettings,
      lyricsAutoScroll: s.lyricsAutoScroll,
      lyricsScrollSpeed: s.lyricsScrollSpeed,
      shuffle: s.shuffle,
      repeatMode: s.repeatMode,
      githubRepo: s.githubRepo,
      otaAutoCheck: s.otaAutoCheck,
      otaState: s.otaState,
      plexClientId: plexCid,
      plexGenreSyncCache: plexGenreSyncedRef.current || undefined,
      genreLookupCache: genreAttemptedRef.current || undefined,
      currentTrackId: s.currentTrackId,
      currentTime: currentTimeRef.current || 0,
      queueIds: s.queueIds,
      playbackContextIds: playbackContextIdsRef.current,
    };
  }, []);

  const flushPersistentVault = useCallback(async () => {
    const snapshot = buildVaultSnapshot();
    await savePersistentVault(snapshot);
  }, [buildVaultSnapshot]);

  // Restore saved servers, cloud repo/OTA settings, and library from persistent vault if localStorage was cleared/quota-reset during update
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const localTs = getLocalVaultTimestamp();
        const vault = await loadPersistentVault();
        if (!active) return;

        if (vault) {
          const cur = stateRef.current;
          const needsServers = cur.servers.length === 0 && vault.servers.length > 0;
          const needsTracks = cur.tracks.length === 0 && vault.tracks.length > 0;
          const needsPlaylists = cur.playlists.length === 0 && vault.playlists.length > 0;
          const shouldRestoreAll = localTs === 0 || vault.updatedAt > localTs;

          if (shouldRestoreAll || needsServers || needsTracks || needsPlaylists) {
            if ((shouldRestoreAll || needsServers) && vault.servers.length > 0) {
              const restoredServers = sanitizeServerList(vault.servers);
              stateRef.current.servers = restoredServers;
              setServers(restoredServers);
              try {
                localStorage.setItem(STORAGE_KEYS.servers, JSON.stringify(restoredServers));
              } catch {
                // Ignore quota
              }
            }

            if ((shouldRestoreAll || needsPlaylists) && vault.playlists.length > 0) {
              const restoredPlaylists = sanitizePlaylistList(vault.playlists);
              stateRef.current.playlists = restoredPlaylists;
              setPlaylists(restoredPlaylists);
              try {
                localStorage.setItem(STORAGE_KEYS.playlists, JSON.stringify(restoredPlaylists));
              } catch {
                // Ignore quota
              }
            }

            if ((shouldRestoreAll || needsTracks) && vault.tracks.length > 0) {
              const sanitized = vault.tracks
                .map((item) => sanitizeTrack(item))
                .filter((t): t is Track => Boolean(t));
              let merged = sanitized;
              try {
                const { audioBytes, artworkIds, lyricsMap } = await getAllOfflineSnapshot();
                if (!active) return;
                merged = sanitized.map((t) => {
                  const cachedBytes = audioBytes[t.id];
                  const cachedLyric = lyricsMap[t.id];
                  const hasArt = artworkIds.has(t.id);
                  const syncArt = hasArt ? getCachedOfflineArtworkUrlSync(t.id) : null;
                  return {
                    ...t,
                    isOffline: cachedBytes !== undefined,
                    offlineSizeBytes:
                      cachedBytes !== undefined
                        ? cachedBytes > 0
                          ? cachedBytes
                          : t.offlineSizeBytes
                        : undefined,
                    needsRelink: cachedBytes !== undefined ? false : t.needsRelink,
                    hasCachedArtwork: hasArt,
                    artworkUrl: syncArt || t.artworkUrl,
                    hasCachedLyrics: Boolean(cachedLyric),
                    lyrics: cachedLyric || t.lyrics,
                  };
                });
              } catch {
                // Use sanitized tracks directly
              }
              stateRef.current.tracks = merged;
              setTracks(merged);
              persistTracksSnapshot(merged);
            }

            if (shouldRestoreAll) {
              if (vault.favoriteIds.length > 0) {
                setFavoriteIds(vault.favoriteIds);
              }
              if (vault.recentIds.length > 0) {
                setRecentIds(vault.recentIds);
              }
              if (vault.eqBands.length === DEFAULT_EQ_BANDS.length) {
                setEqBandsState(vault.eqBands);
              }
              setEqEnabledState(vault.eqEnabled);
              setPreferredFormat(vault.preferredFormat);
              setPreferredBitrate(vault.preferredBitrate);
              setCacheOptions(vault.cacheOptions);
              setHomeSettings({ ...DEFAULT_HOME_SETTINGS, ...vault.homeSettings });
              setLyricsAutoScroll(vault.lyricsAutoScroll);
              setLyricsScrollSpeed(vault.lyricsScrollSpeed);
              setShuffle(vault.shuffle);
              setRepeatMode(vault.repeatMode);
              if (vault.githubRepo) {
                setGithubRepo(vault.githubRepo);
                try {
                  localStorage.setItem(STORAGE_KEYS.githubRepo, JSON.stringify(vault.githubRepo));
                } catch {
                  // Ignore
                }
              }
              setOtaAutoCheck(vault.otaAutoCheck);
              if (vault.otaState) {
                setOtaState(vault.otaState);
              }
              if (vault.plexClientId) {
                try {
                  if (!localStorage.getItem(PLEX_CID_KEY)) {
                    localStorage.setItem(PLEX_CID_KEY, vault.plexClientId);
                  }
                } catch {
                  // Ignore
                }
              }
              if (vault.plexGenreSyncCache) {
                plexGenreSyncedRef.current = {
                  ...(plexGenreSyncedRef.current || {}),
                  ...vault.plexGenreSyncCache,
                };
                try {
                  localStorage.setItem(
                    STORAGE_KEYS.plexGenreSyncCache,
                    JSON.stringify(plexGenreSyncedRef.current)
                  );
                } catch {
                  // Ignore
                }
              }
              if (vault.genreLookupCache) {
                genreAttemptedRef.current = {
                  ...(genreAttemptedRef.current || {}),
                  ...vault.genreLookupCache,
                };
              }
              if (!cur.currentTrackId && vault.currentTrackId) {
                stateRef.current.currentTrackId = vault.currentTrackId;
                setCurrentTrackId(vault.currentTrackId);
                if (vault.currentTime > 0) {
                  currentTimeRef.current = vault.currentTime;
                  setCurrentTime(vault.currentTime);
                }
              }
              if (cur.queueIds.length === 0 && vault.queueIds.length > 0) {
                stateRef.current.queueIds = vault.queueIds;
                setQueueIds(vault.queueIds);
              }
              if (
                playbackContextIdsRef.current.length === 0 &&
                vault.playbackContextIds.length > 0
              ) {
                playbackContextIdsRef.current = vault.playbackContextIds;
              }
            }

            setLocalVaultTimestamp(vault.updatedAt);
          }
        }
      } finally {
        if (active) {
          vaultHydratedRef.current = true;
          const s = stateRef.current;
          if (s.servers.length > 0 || s.tracks.length > 0 || s.playlists.length > 0) {
            void flushPersistentVault();
          }
        }
      }
    })();

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep native/IndexedDB/Electron persistent vault synchronized across edits
  useEffect(() => {
    if (!vaultHydratedRef.current) return;
    const timer = setTimeout(() => {
      void flushPersistentVault();
    }, 900);
    return () => clearTimeout(timer);
  }, [
    servers,
    playlists,
    tracks,
    favoriteIds,
    recentIds,
    githubRepo,
    otaAutoCheck,
    otaState,
    cacheOptions,
    homeSettings,
    preferredFormat,
    preferredBitrate,
    eqBands,
    eqEnabled,
    shuffle,
    repeatMode,
    flushPersistentVault,
  ]);

  // Immediately persist critical server & cloud changes so OTA/APK restarts never drop them
  useEffect(() => {
    if (!vaultHydratedRef.current) return;
    void flushPersistentVault();
  }, [servers, githubRepo, flushPersistentVault]);

  const persistPlaybackContext = useCallback((ids: string[]) => {
    playbackContextIdsRef.current = ids;
    try {
      localStorage.setItem(STORAGE_KEYS.playbackContextIds, JSON.stringify(ids));
    } catch {
      // Ignore
    }
  }, []);

  const persistPlaybackPosition = useCallback((trackId: string | null, time: number) => {
    try {
      if (!trackId) {
        localStorage.removeItem(STORAGE_KEYS.currentTime);
        return;
      }
      const safeTime = Number.isFinite(time) && time > 0 ? time : 0;
      localStorage.setItem(
        STORAGE_KEYS.currentTime,
        JSON.stringify({ trackId, time: safeTime })
      );
      lastSavedTimeAtRef.current = Date.now();
    } catch {
      // Ignore
    }
  }, []);

  // Flush playback position, current track, queue, and tracks immediately when closing or backgrounding the app
  useEffect(() => {
    const flushSession = () => {
      const s = stateRef.current;
      persistTracksSnapshot(s.tracks);
      try {
        if (s.currentTrackId) {
          localStorage.setItem(STORAGE_KEYS.currentTrackId, JSON.stringify(s.currentTrackId));
        }
        localStorage.setItem(STORAGE_KEYS.queueIds, JSON.stringify(s.queueIds));
        localStorage.setItem(
          STORAGE_KEYS.playbackContextIds,
          JSON.stringify(playbackContextIdsRef.current)
        );
      } catch {
        // Ignore
      }
      persistPlaybackPosition(s.currentTrackId, currentTimeRef.current);
      if (vaultHydratedRef.current) {
        void flushPersistentVault();
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushSession();
      }
    };

    window.addEventListener('pagehide', flushSession);
    window.addEventListener('beforeunload', flushSession);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', flushSession);
      window.removeEventListener('beforeunload', flushSession);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [persistTracksSnapshot, persistPlaybackPosition, flushPersistentVault]);

  const getContextPlayableTracks = useCallback(
    (allTracks: Track[]) => {
      const playableById = new Map<string, Track>();
      for (const t of allTracks) {
        if (!t.needsRelink || t.isOffline) {
          playableById.set(t.id, t);
        }
      }
      if (playbackContextIdsRef.current.length > 0) {
        const ctxTracks = playbackContextIdsRef.current
          .map((id) => playableById.get(id) ?? ephemeralTracksRef.current.get(id))
          .filter((t): t is Track => Boolean(t && (!t.needsRelink || t.isOffline)));
        if (ctxTracks.length > 0) return ctxTracks;
      }
      return Array.from(playableById.values());
    },
    []
  );

  const getPlayOnCacheTarget = useCallback((tr: Track) => {
    if (tr.sourceType !== 'playon' || tr.isOffline) {
      return { targetTrack: tr, authHeaders: undefined as Record<string, string> | undefined };
    }
    const srv = findServerForTrack(tr, stateRef.current.servers);
    const shouldUseDirect =
      isNativeCapacitorApp() ||
      srv?.connectionMode === 'browser' ||
      !tr.streamUrl.startsWith('/api/proxy/stream?');
    if (!shouldUseDirect) {
      return { targetTrack: tr, authHeaders: undefined as Record<string, string> | undefined };
    }
    const { url, headers } = resolvePlayOnDirectStreamUrl(tr, stateRef.current.servers);
    return {
      targetTrack: url && url !== tr.streamUrl ? { ...tr, streamUrl: url } : tr,
      authHeaders: headers,
    };
  }, []);

  const startPlaybackWithProxyCheck = useCallback(
    (activeTrack: Track, startTimeSec = 0) => {
      const intentId = playbackIntentIdRef.current;

      if (activeTrack.sourceType === 'playon' && !activeTrack.isOffline) {
        const srv = findServerForTrack(activeTrack, stateRef.current.servers);
        const shouldUseDirectPlayOn =
          isNativeCapacitorApp() ||
          srv?.connectionMode === 'browser' ||
          !activeTrack.streamUrl.startsWith('/api/proxy/stream?');

        if (shouldUseDirectPlayOn) {
          pendingProxyCheckRef.current = true;
          void preparePlayOnDirectAudioUrl(activeTrack, stateRef.current.servers)
            .then((resolvedUrl) => {
              if (playbackIntentIdRef.current !== intentId) return;
              pendingProxyCheckRef.current = false;
              if (stateRef.current.currentTrackId === activeTrack.id) {
                const trackToPlay =
                  resolvedUrl && resolvedUrl !== activeTrack.streamUrl
                    ? { ...activeTrack, streamUrl: resolvedUrl }
                    : activeTrack;
                void audioEngine.loadAndPlay(trackToPlay, true, startTimeSec);
              }
            })
            .catch((err) => {
              if (playbackIntentIdRef.current !== intentId) return;
              pendingProxyCheckRef.current = false;
              setIsBuffering(false);
              setIsPlaying(false);
              pushToast(
                err instanceof Error ? err.message : `Impossible de lire "${activeTrack.title}".`,
                'error'
              );
            });
          return;
        }
      }

      const needsProxyPrecheck =
        !activeTrack.isOffline &&
        Boolean(activeTrack.streamUrl) &&
        activeTrack.streamUrl.startsWith('/api/proxy/stream?') &&
        !isProxyConnectionVerified(activeTrack.streamUrl);

      if (needsProxyPrecheck) {
        pendingProxyCheckRef.current = true;
        void ensureProxyConnection(activeTrack, stateRef.current.servers).finally(() => {
          if (playbackIntentIdRef.current === intentId) {
            pendingProxyCheckRef.current = false;
            if (stateRef.current.currentTrackId === activeTrack.id) {
              void audioEngine.loadAndPlay(activeTrack, true, startTimeSec);
            }
          }
        });
      } else {
        pendingProxyCheckRef.current = false;
        void audioEngine.loadAndPlay(activeTrack, true, startTimeSec);
      }
    },
    [pushToast]
  );

  const playTrackInternal = useCallback(
    (track: Track, pushToHistory = true, startTimeSec = 0) => {
      playbackIntentIdRef.current += 1;
      pendingProxyCheckRef.current = false;
      audioEngine.unlockFromUserGesture();

      const prevId = stateRef.current.currentTrackId;
      if (pushToHistory && prevId && prevId !== track.id) {
        setHistoryIds((prev) => {
          const next = [...prev.slice(-29), prevId];
          historyIdsRef.current = next;
          return next;
        });
      }
      const persistedTrack = ensureTrackPersisted(track) ?? track;
      const syncArt = getCachedOfflineArtworkUrlSync(persistedTrack.id);
      const activeTrack =
        syncArt && syncArt !== persistedTrack.artworkUrl
          ? { ...persistedTrack, artworkUrl: syncArt }
          : persistedTrack;

      const resumeAt = !activeTrack.isLive && startTimeSec > 0 ? startTimeSec : 0;

      stateRef.current.currentTrackId = activeTrack.id;
      setCurrentTrackId(activeTrack.id);
      setIsBuffering(true);
      currentTimeRef.current = resumeAt;
      setCurrentTime(resumeAt);
      setDuration(activeTrack.duration || 0);
      persistPlaybackPosition(activeTrack.id, resumeAt);
      setRecentIds((prev) =>
        [activeTrack.id, ...prev.filter((id) => id !== activeTrack.id)].slice(0, 20)
      );
      syncBackgroundMediaState({
        track: activeTrack,
        isPlaying: true,
        isBuffering: true,
        duration: activeTrack.duration || 0,
        currentTime: resumeAt,
      });

      startPlaybackWithProxyCheck(activeTrack, resumeAt);
      void prewarmTrackArtwork(activeTrack);

      const allTracks = stateRef.current.tracks;
      const nextIds = stateRef.current.queueIds.slice(0, 2);
      const nextCandidateId = nextIds[0];
      if (nextCandidateId) {
        const nextCandidate =
          allTracks.find((t) => t.id === nextCandidateId) ??
          ephemeralTracksRef.current.get(nextCandidateId) ??
          null;
        audioEngine.prewarmTrack(nextCandidate);
      }
      for (const qid of nextIds) {
        const qt = allTracks.find((t) => t.id === qid);
        if (qt) void prewarmTrackArtwork(qt);
      }
      if (nextIds.length === 0 && playbackContextIdsRef.current.length > 0) {
        const ctxIds = playbackContextIdsRef.current;
        const idx = ctxIds.indexOf(activeTrack.id);
        const fallbackNextId = idx >= 0 && idx + 1 < ctxIds.length ? ctxIds[idx + 1] : ctxIds[0];
        if (fallbackNextId && fallbackNextId !== activeTrack.id) {
          const nt = allTracks.find((t) => t.id === fallbackNextId);
          if (nt) void prewarmTrackArtwork(nt);
        }
      }
    },
    [persistPlaybackPosition, startPlaybackWithProxyCheck]
  );

  const playNext = useCallback(() => {
    audioEngine.unlockFromUserGesture();
    const {
      tracks: allTracks,
      currentTrackId: currId,
      queueIds: qIds,
      shuffle: isShuffle,
      repeatMode: repeat,
    } = stateRef.current;

    if (repeat === 'one' && currId) {
      const curr = allTracks.find((t) => t.id === currId);
      if (curr) {
        currentTimeRef.current = 0;
        setCurrentTime(0);
        persistPlaybackPosition(curr.id, 0);
        if (!audioEngine.hasLoadedTrack(curr.id)) {
          playbackIntentIdRef.current += 1;
          setIsBuffering(true);
          startPlaybackWithProxyCheck(curr, 0);
        } else {
          void audioEngine.replayCurrent();
        }
        return;
      }
    }

    if (qIds.length > 0) {
      const playableById = new Map<string, Track>();
      for (const t of allTracks) {
        if (!t.needsRelink || t.isOffline) {
          playableById.set(t.id, t);
        }
      }
      for (const t of ephemeralTracksRef.current.values()) {
        if (!playableById.has(t.id) && (!t.needsRelink || t.isOffline)) {
          playableById.set(t.id, t);
        }
      }

      let pickedTrack: Track | null = null;
      let remainingQueue: string[] = [];

      if (isShuffle) {
        // Check if queue matches random pool or already shuffled order; pick valid playable from queue
        for (let i = 0; i < qIds.length; i++) {
          const candidate = playableById.get(qIds[i]);
          if (candidate) {
            pickedTrack = candidate;
            remainingQueue = [...qIds.slice(0, i), ...qIds.slice(i + 1)];
            break;
          }
        }
      } else {
        for (let i = 0; i < qIds.length; i++) {
          const candidate = playableById.get(qIds[i]);
          if (candidate) {
            pickedTrack = candidate;
            remainingQueue = qIds.slice(i + 1);
            break;
          }
        }
      }

      stateRef.current.queueIds = remainingQueue;
      setQueueIds(remainingQueue);
      if (pickedTrack) {
        playTrackInternal(pickedTrack);
        return;
      }
    }

    const contextPool = getContextPlayableTracks(allTracks);
    if (contextPool.length === 0) return;

    if (repeat === 'all') {
      if (isShuffle) {
        const others = contextPool.filter((t) => t.id !== currId);
        const pool = others.length > 0 ? others : contextPool;
        const reshuffled = shuffleArray(pool);
        const nextTrack = reshuffled[0];
        const nextQueue = reshuffled.slice(1).map((t) => t.id);
        stateRef.current.queueIds = nextQueue;
        setQueueIds(nextQueue);
        playTrackInternal(nextTrack);
        return;
      }

      const currIdx = contextPool.findIndex((t) => t.id === currId);
      const nextIdx = currIdx >= 0 && currIdx + 1 < contextPool.length ? currIdx + 1 : 0;
      const nextQueue = contextPool.slice(nextIdx + 1).map((t) => t.id);
      stateRef.current.queueIds = nextQueue;
      setQueueIds(nextQueue);
      playTrackInternal(contextPool[nextIdx]);
      return;
    }

    // repeat === 'off': if no context was ever queued (e.g. initial load), play sequentially until last track
    if (playbackContextIdsRef.current.length === 0) {
      const currIdx = contextPool.findIndex((t) => t.id === currId);
      if (currIdx >= 0 && currIdx + 1 < contextPool.length) {
        if (isShuffle) {
          const others = contextPool.filter((t) => t.id !== currId);
          if (others.length > 0) {
            const reshuffled = shuffleArray(others);
            const nextQueue = reshuffled.slice(1).map((t) => t.id);
            stateRef.current.queueIds = nextQueue;
            setQueueIds(nextQueue);
            playTrackInternal(reshuffled[0]);
            return;
          }
        } else {
          const nextQueue = contextPool.slice(currIdx + 2).map((t) => t.id);
          stateRef.current.queueIds = nextQueue;
          setQueueIds(nextQueue);
          playTrackInternal(contextPool[currIdx + 1]);
          return;
        }
      }
    }

    playbackIntentIdRef.current += 1;
    pendingProxyCheckRef.current = false;
    audioEngine.pause();
    setIsPlaying(false);
    setIsBuffering(false);
  }, [getContextPlayableTracks, playTrackInternal]);

  const playPrevious = useCallback(() => {
    audioEngine.unlockFromUserGesture();
    const { tracks: allTracks, currentTrackId: currId } = stateRef.current;
    const curr = currId ? allTracks.find((t) => t.id === currId) : null;

    if (currentTimeRef.current > 3 && curr && !curr.isLive) {
      audioEngine.seek(0);
      setCurrentTime(0);
      return;
    }

    const hist = historyIdsRef.current;
    if (hist.length > 0) {
      const prevId = hist[hist.length - 1];
      const nextHist = hist.slice(0, -1);
      historyIdsRef.current = nextHist;
      setHistoryIds(nextHist);
      const prevTrack =
        allTracks.find((t) => t.id === prevId) ?? ephemeralTracksRef.current.get(prevId);
      if (prevTrack) {
        playTrackInternal(prevTrack, false);
        return;
      }
    }

    const contextPool = getContextPlayableTracks(allTracks);
    if (contextPool.length === 0) return;
    const currIdx = contextPool.findIndex((t) => t.id === currId);
    const prevIdx = currIdx > 0 ? currIdx - 1 : contextPool.length - 1;
    playTrackInternal(contextPool[prevIdx], false);
  }, [getContextPlayableTracks, playTrackInternal]);

  useEffect(() => {
    audioEngine.setCallbacks({
      onTimeUpdate: (time, dur) => {
        currentTimeRef.current = time;
        setCurrentTime(time);
        if (dur > 0) setDuration(dur);
        if (Date.now() - lastSavedTimeAtRef.current >= 2000) {
          persistPlaybackPosition(stateRef.current.currentTrackId, time);
        }
      },
      onPlayStateChange: (playing) => {
        setIsPlaying(playing);
        if (!playing) {
          persistPlaybackPosition(stateRef.current.currentTrackId, currentTimeRef.current);
        }
      },
      onBufferingChange: (buffering) => {
        setIsBuffering(buffering);
      },
      onEnded: () => {
        playNext();
      },
      onError: (msg) => {
        const currId = stateRef.current.currentTrackId;
        const curr = currId ? stateRef.current.tracks.find((t) => t.id === currId) : null;
        if (curr) invalidateProxyConnection(curr.streamUrl);
        pushToast(msg, 'error');
      },
      onWebAudioModeChange: (active) => {
        setEqActive(active);
      },
      onResumeRecoveryNeeded: (track, resumeSec) => {
        if (stateRef.current.currentTrackId === track.id) {
          invalidateProxyConnection(track.streamUrl);
          startPlaybackWithProxyCheck(track, resumeSec);
        }
      },
    });
  }, [playNext, pushToast, persistPlaybackPosition, startPlaybackWithProxyCheck]);

  useEffect(() => {
    if (sleepTimerMinutes === null) return;
    const interval = setInterval(() => {
      setSleepRemainingSec((prev) => {
        if (prev <= 1) {
          playbackIntentIdRef.current += 1;
          pendingProxyCheckRef.current = false;
          audioEngine.pause();
          setIsPlaying(false);
          setSleepTimerMinutes(null);
          pushToast('Minuterie terminée — lecture mise en pause.', 'info');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [sleepTimerMinutes, pushToast]);

  const setSleepTimer = useCallback(
    (minutes: number | null) => {
      setSleepTimerMinutes(minutes);
      setSleepRemainingSec(minutes ? minutes * 60 : 0);
      if (minutes) {
        pushToast(`Minuterie définie sur ${minutes} minutes.`, 'success');
      } else {
        pushToast('Minuterie annulée.', 'info');
      }
    },
    [pushToast]
  );

  const playTrack = useCallback(
    (track: Track, contextTracks?: Track[], options?: { respectShuffle?: boolean }) => {
      if (track.needsRelink && !track.isOffline) {
        pushToast(`Réimportez "${track.title}" depuis votre appareil pour lire.`, 'error');
        return;
      }

      audioEngine.unlockFromUserGesture();
      const isShuffle = stateRef.current.shuffle;
      let startTrack = track;

      if (contextTracks && contextTracks.length > 0) {
        const playableContext = contextTracks.filter((t) => !t.needsRelink || t.isOffline);
        const ctxIds = playableContext.map((t) => t.id);
        persistPlaybackContext(ctxIds);

        if (options?.respectShuffle && isShuffle && playableContext.length > 1) {
          startTrack = playableContext[Math.floor(Math.random() * playableContext.length)];
        }

        if (isShuffle) {
          const others = ctxIds.filter((id) => id !== startTrack.id);
          const nextQueue = shuffleArray(others);
          stateRef.current.queueIds = nextQueue;
          setQueueIds(nextQueue);
        } else {
          const idx = ctxIds.indexOf(startTrack.id);
          const nextQueue = idx > -1 ? ctxIds.slice(idx + 1) : [];
          stateRef.current.queueIds = nextQueue;
          setQueueIds(nextQueue);
        }
      } else if (playbackContextIdsRef.current.length === 0) {
        const allPlayableIds = stateRef.current.tracks
          .filter((t) => !t.needsRelink || t.isOffline)
          .map((t) => t.id);
        persistPlaybackContext(allPlayableIds);
        if (isShuffle) {
          const nextQueue = shuffleArray(allPlayableIds.filter((id) => id !== startTrack.id));
          stateRef.current.queueIds = nextQueue;
          setQueueIds(nextQueue);
        } else {
          const idx = allPlayableIds.indexOf(startTrack.id);
          const nextQueue = idx > -1 ? allPlayableIds.slice(idx + 1) : [];
          stateRef.current.queueIds = nextQueue;
          setQueueIds(nextQueue);
        }
      }

      playTrackInternal(startTrack);
    },
    [playTrackInternal, persistPlaybackContext, pushToast]
  );

  const shufflePlayTracks = useCallback(
    (contextTracks: Track[]) => {
      if (!contextTracks || contextTracks.length === 0) {
        pushToast('Aucun titre disponible pour la lecture aléatoire.', 'info');
        return;
      }

      const playableContext = contextTracks.filter((t) => !t.needsRelink || t.isOffline);
      if (playableContext.length === 0) {
        pushToast('Réimportez ces fichiers depuis votre appareil pour lire.', 'error');
        return;
      }

      audioEngine.unlockFromUserGesture();
      const ctxIds = playableContext.map((t) => t.id);
      persistPlaybackContext(ctxIds);

      stateRef.current.shuffle = true;
      setShuffle(true);

      const currId = stateRef.current.currentTrackId;
      const candidatePool =
        playableContext.length > 1 && currId
          ? playableContext.filter((t) => t.id !== currId)
          : playableContext;
      const startTrack = candidatePool[Math.floor(Math.random() * candidatePool.length)];
      const others = ctxIds.filter((id) => id !== startTrack.id);
      const nextQueue = shuffleArray(others);

      stateRef.current.queueIds = nextQueue;
      setQueueIds(nextQueue);
      playTrackInternal(startTrack);
    },
    [persistPlaybackContext, playTrackInternal, pushToast]
  );

  const resumeOrLoadTrack = useCallback(
    (track: Track, overrideTimeSec?: number) => {
      if (track.needsRelink && !track.isOffline && track.sourceType !== 'local') {
        pushToast(`Réimportez "${track.title}" depuis votre appareil pour lire.`, 'error');
        return;
      }

      audioEngine.unlockFromUserGesture();
      if (playbackContextIdsRef.current.length === 0) {
        const allPlayableIds = stateRef.current.tracks
          .filter((t) => !t.needsRelink || t.isOffline)
          .map((t) => t.id);
        persistPlaybackContext(allPlayableIds);
        if (stateRef.current.queueIds.length === 0 && allPlayableIds.length > 1) {
          const nextQueue = stateRef.current.shuffle
            ? shuffleArray(allPlayableIds.filter((id) => id !== track.id))
            : (() => {
                const idx = allPlayableIds.indexOf(track.id);
                return idx > -1 ? allPlayableIds.slice(idx + 1) : [];
              })();
          stateRef.current.queueIds = nextQueue;
          setQueueIds(nextQueue);
        }
      }

      const rawResume =
        typeof overrideTimeSec === 'number' && Number.isFinite(overrideTimeSec)
          ? overrideTimeSec
          : Math.max(currentTimeRef.current || 0, audioEngine.getResumePositionSec());
      const resumeAt = track.isLive ? 0 : Math.max(0, rawResume);
      playTrackInternal(track, false, resumeAt);
    },
    [persistPlaybackContext, playTrackInternal, pushToast]
  );

  const togglePlayPause = useCallback(async () => {
    const currId = stateRef.current.currentTrackId;
    const track = currId
      ? stateRef.current.tracks.find((t) => t.id === currId) ?? null
      : currentTrack;

    if (!track) {
      const first = stateRef.current.tracks.find((t) => !t.needsRelink || t.isOffline);
      if (first) {
        audioEngine.unlockFromUserGesture();
        playTrackInternal(first, false);
      }
      return;
    }

    if (!audioEngine.hasLoadedTrack(track.id)) {
      if (pendingProxyCheckRef.current || audioEngine.isActivelyStarting()) {
        playbackIntentIdRef.current += 1;
        pendingProxyCheckRef.current = false;
        audioEngine.pause();
        setIsBuffering(false);
        return;
      }
      audioEngine.unlockFromUserGesture();
      resumeOrLoadTrack(track);
      return;
    }

    if (audioEngine.isPaused()) {
      if (audioEngine.isActivelyStarting()) {
        playbackIntentIdRef.current += 1;
        pendingProxyCheckRef.current = false;
        audioEngine.pause();
        return;
      }
      audioEngine.unlockFromUserGesture();
      const resumed = await audioEngine.playIfPaused();
      if (!resumed) {
        resumeOrLoadTrack(
          track,
          Math.max(currentTimeRef.current || 0, audioEngine.getResumePositionSec())
        );
      }
    } else {
      playbackIntentIdRef.current += 1;
      pendingProxyCheckRef.current = false;
      audioEngine.pause();
    }
  }, [currentTrack, playTrackInternal, resumeOrLoadTrack]);

  const seekTo = useCallback(
    (seconds: number) => {
      audioEngine.seek(seconds);
      currentTimeRef.current = seconds;
      setCurrentTime(seconds);
      persistPlaybackPosition(stateRef.current.currentTrackId, seconds);
    },
    [persistPlaybackPosition]
  );

  const setVolume = useCallback((val: number) => {
    const clamped = Math.max(0, Math.min(1, val));
    setVolumeState(clamped);
    audioEngine.setVolume(clamped, true);
    if (clamped > 0 && isMutedRef.current) {
      setIsMuted(false);
      audioEngine.setMuted(false, true);
    }
  }, []);

  const toggleMute = useCallback(() => {
    const next = !isMutedRef.current;
    setIsMuted(next);
    audioEngine.setMuted(next, true);
  }, []);

  const toggleShuffle = useCallback(() => {
    const nextShuffle = !stateRef.current.shuffle;
    stateRef.current.shuffle = nextShuffle;
    setShuffle(nextShuffle);

    const { tracks: allTracks, currentTrackId: currId, queueIds: existingQ } = stateRef.current;
    const contextPool = getContextPlayableTracks(allTracks);
    const contextIds = contextPool.map((t) => t.id);
    if (playbackContextIdsRef.current.length === 0 && contextIds.length > 0) {
      persistPlaybackContext(contextIds);
    }

    if (nextShuffle) {
      const poolIds = contextIds.filter((id) => id !== currId);
      const merged = Array.from(new Set([...existingQ.filter((id) => id !== currId), ...poolIds]));
      const nextQueue = shuffleArray(merged);
      stateRef.current.queueIds = nextQueue;
      setQueueIds(nextQueue);
    } else {
      const idx = contextIds.indexOf(currId || '');
      const nextQueue = idx > -1 ? contextIds.slice(idx + 1) : contextIds.filter((id) => id !== currId);
      stateRef.current.queueIds = nextQueue;
      setQueueIds(nextQueue);
    }
  }, [getContextPlayableTracks, persistPlaybackContext]);

  const cycleRepeat = useCallback(() => {
    const current = stateRef.current.repeatMode;
    const next: RepeatMode = current === 'off' ? 'all' : current === 'all' ? 'one' : 'off';
    stateRef.current.repeatMode = next;
    setRepeatMode(next);
    audioEngine.setRepeatOne(next === 'one');
  }, []);

  const setPlaybackRate = useCallback((rate: number) => {
    setPlaybackRateState(rate);
    audioEngine.setPlaybackRate(rate);
  }, []);

  const toggleFavorite = useCallback(
    (trackId: string) => {
      ensureTrackPersisted(trackId);
      setFavoriteIds((prev) =>
        prev.includes(trackId) ? prev.filter((id) => id !== trackId) : [...prev, trackId]
      );
    },
    [ensureTrackPersisted]
  );

  const addToQueue = useCallback(
    (trackId: string, playNextPos = false) => {
      const target =
        tracks.find((t) => t.id === trackId) ?? ensureTrackPersisted(trackId);
      if (!target) return;
      setQueueIds((prev) => {
        const filtered = prev.filter((id) => id !== trackId);
        return playNextPos ? [trackId, ...filtered] : [...filtered, trackId];
      });
      pushToast(
        playNextPos
          ? `"${target.title}" sera lu ensuite.`
          : `"${target.title}" ajouté à la file.`,
        'success'
      );
    },
    [tracks, ensureTrackPersisted, pushToast]
  );

  const removeFromQueue = useCallback((trackId: string) => {
    setQueueIds((prev) => prev.filter((id) => id !== trackId));
  }, []);

  const clearQueue = useCallback(() => {
    setQueueIds([]);
    pushToast("File d'attente vidée.", 'info');
  }, [pushToast]);

  const importLocalFiles = useCallback(
    async (files: FileList | File[]) => {
      const fileArray = Array.from(files).filter(
        (f) =>
          f.type.startsWith('audio/') ||
          f.type === 'video/mp4' ||
          /\.(mp3|wav|mp4|m4a|ogg|flac|aac|opus|webm)$/i.test(f.name)
      );

      if (fileArray.length === 0) {
        pushToast('Aucun fichier supporté (.mp3, .wav, .mp4, .m4a, .flac, .ogg).', 'error');
        return;
      }

      const addedTracks: Track[] = [];
      let relinkedCount = 0;

      for (const file of fileArray) {
        const meta = extractFilenameMeta(file.name);
        const tags = await extractAudioTags(file);
        const tempUrl = URL.createObjectURL(file);
        const probedDuration = tags.duration || (await probeAudioDuration(tempUrl));
        URL.revokeObjectURL(tempUrl);

        let resolvedTitle = tags.title || meta.title;
        let resolvedArtist = tags.artist || meta.artist;
        let resolvedAlbum = tags.album || 'Appareil local';
        let resolvedGenre = tags.genre || 'Fichier local';
        let resolvedYear = tags.year || new Date().getFullYear();
        const fileModifiedAt =
          typeof file.lastModified === 'number' &&
          Number.isFinite(file.lastModified) &&
          file.lastModified > 0
            ? file.lastModified
            : undefined;
        const resolvedBitrate = tags.bitrate || (meta.format === 'WAV' ? '1411 kbps' : '320 kbps');

        const existingRelink = tracks.find(
          (t) =>
            t.sourceType === 'local' &&
            t.needsRelink &&
            (t.title.toLowerCase() === meta.title.toLowerCase() ||
              t.title.toLowerCase() === resolvedTitle.toLowerCase())
        );

        const trackId =
          existingRelink?.id || `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

        let offlineUrl = '';
        let offlineSize = file.size;
        let savedOffline = false;
        try {
          const saved = await saveOfflineBlob(trackId, file, meta.format, 320);
          offlineUrl = saved.objectUrl;
          offlineSize = saved.sizeBytes;
          savedOffline = true;
        } catch {
          offlineUrl = URL.createObjectURL(file);
        }

        let cachedArtUrl: string | undefined;
        if (tags.artworkBlob) {
          try {
            cachedArtUrl = await saveOfflineArtwork(trackId, tags.artworkBlob);
          } catch {
            cachedArtUrl = URL.createObjectURL(tags.artworkBlob);
          }
        }

        if (
          !cachedArtUrl ||
          resolvedArtist === 'Appareil local' ||
          resolvedArtist === 'Artiste local' ||
          resolvedAlbum === 'Appareil local' ||
          resolvedGenre === 'Fichier local'
        ) {
          const online = await lookupOnlineTrackMetadata(resolvedTitle, resolvedArtist);
          if (online) {
            if (resolvedArtist === 'Appareil local' || resolvedArtist === 'Artiste local') {
              resolvedArtist = online.artist || resolvedArtist;
            }
            if (resolvedAlbum === 'Appareil local') {
              resolvedAlbum = online.album || resolvedAlbum;
            }
            if (resolvedGenre === 'Fichier local') {
              resolvedGenre = online.genre || resolvedGenre;
            }
            if (!tags.year && online.year) {
              resolvedYear = online.year;
            }
            if (!cachedArtUrl && online.artworkUrl) {
              try {
                const imgRes = await fetch(online.artworkUrl);
                if (imgRes.ok) {
                  const imgBlob = await imgRes.blob();
                  cachedArtUrl = await saveOfflineArtwork(trackId, imgBlob);
                } else {
                  cachedArtUrl = online.artworkUrl;
                }
              } catch {
                cachedArtUrl = online.artworkUrl;
              }
            }
          }
        }

        if (tags.lyrics) {
          try {
            await saveOfflineLyrics(trackId, tags.lyrics);
          } catch {
            // Best-effort lyrics cache
          }
        }

        if (existingRelink) {
          relinkedCount++;
          setTracks((prev) =>
            prev.map((t) =>
              t.id === existingRelink.id
                ? {
                    ...t,
                    title: resolvedTitle || t.title,
                    artist:
                      tags.artist ||
                      (t.artist === 'Appareil local' ? resolvedArtist : t.artist),
                    album:
                      tags.album ||
                      (t.album === 'Appareil local' ? resolvedAlbum : t.album),
                    genre:
                      tags.genre ||
                      (t.genre === 'Fichier local' ? resolvedGenre : t.genre),
                    year: tags.year || t.year,
                    streamUrl: offlineUrl,
                    needsRelink: false,
                    isOffline: savedOffline,
                    offlineSizeBytes: offlineSize,
                    duration: probedDuration || t.duration,
                    bitrate: resolvedBitrate || t.bitrate,
                    fileSize: file.size,
                    artworkUrl: cachedArtUrl || t.artworkUrl,
                    hasCachedArtwork: Boolean(cachedArtUrl) || t.hasCachedArtwork,
                    lyrics: tags.lyrics || t.lyrics,
                    hasCachedLyrics: Boolean(tags.lyrics) || t.hasCachedLyrics,
                    addedAt: fileModifiedAt ?? t.addedAt,
                    addedAtFromServer: fileModifiedAt !== undefined ? true : t.addedAtFromServer,
                  }
                : t
            )
          );
        } else {
          const newTrack: Track = {
            id: trackId,
            title: resolvedTitle,
            artist: resolvedArtist,
            album: resolvedAlbum,
            duration: probedDuration,
            sourceType: 'local',
            streamUrl: offlineUrl,
            artworkUrl: cachedArtUrl,
            hasCachedArtwork: Boolean(cachedArtUrl),
            format: meta.format,
            bitrate: resolvedBitrate,
            fileSize: file.size,
            genre: resolvedGenre,
            year: resolvedYear,
            lyrics: tags.lyrics,
            hasCachedLyrics: Boolean(tags.lyrics),
            addedAt: fileModifiedAt ?? Date.now(),
            addedAtFromServer: fileModifiedAt !== undefined,
            isOffline: savedOffline,
            offlineSizeBytes: savedOffline ? offlineSize : undefined,
          };
          addedTracks.push(newTrack);
        }
      }

      if (addedTracks.length > 0) {
        setTracks((prev) => [...addedTracks, ...prev]);
      }

      const totalMsg =
        relinkedCount > 0
          ? `${addedTracks.length} importé(s), ${relinkedCount} reconnecté(s) hors ligne.`
          : `${addedTracks.length} fichier(s) enregistré(s) en hors ligne.`;

      pushToast(totalMsg, 'success');

      if (addedTracks.length > 0 && !isPlaying) {
        playTrackInternal(addedTracks[0]);
      }
    },
    [tracks, isPlaying, playTrackInternal, pushToast]
  );

  const downloadTrackOffline = useCallback(
    async (track: Track, customOptions?: CacheOptions) => {
      if (track.isLive) {
        pushToast('Les flux radio en direct ne peuvent pas être mis hors ligne.', 'error');
        return;
      }
      const opts = customOptions || cacheOptions;
      if (!opts.cacheAudio && !opts.cacheLyrics && !opts.cacheArtwork) {
        pushToast('Activez au moins un élément à mettre en cache (Audio, Paroles ou Image).', 'error');
        return;
      }
      const ownsBackgroundService = !batchCacheQueueRef.current.running;
      setDownloadingIds((prev) => ({ ...prev, [track.id]: true }));
      try {
        if (ownsBackgroundService) {
          await startBackgroundCacheService(1, track.title);
        }
        const persistedTrack = ensureTrackPersisted(track) ?? track;
        const { targetTrack, authHeaders } = getPlayOnCacheTarget(persistedTrack);
        if (!authHeaders) {
          await ensureProxyConnection(targetTrack, stateRef.current.servers);
        }
        const res = await runWithBackgroundCacheLock(() =>
          cacheTrackForOffline(targetTrack, preferredFormat, {
            ...opts,
            authHeaders,
            enforce320Kbps: true,
          })
        );
        setTracks((prev) =>
          prev.map((t) =>
            t.id === track.id
              ? {
                  ...t,
                  isOffline: opts.cacheAudio ? true : t.isOffline,
                  offlineSizeBytes: opts.cacheAudio ? res.sizeBytes : t.offlineSizeBytes,
                  bitrate: opts.cacheAudio ? '320 kbps' : t.bitrate,
                  needsRelink: false,
                  streamUrl: t.sourceType === 'local' && res.objectUrl ? res.objectUrl : t.streamUrl,
                  artworkUrl: res.cachedArtworkUrl || t.artworkUrl,
                  hasCachedArtwork: Boolean(res.cachedArtworkUrl) || t.hasCachedArtwork,
                  lyrics: res.cachedLyrics || t.lyrics,
                  hasCachedLyrics: Boolean(res.cachedLyrics) || t.hasCachedLyrics,
                }
              : t
          )
        );
        pushToast(`"${track.title}" mis en cache hors ligne (320 kbps).`, 'success');
      } catch (err) {
        pushToast(
          err instanceof Error ? err.message : `Échec mise hors ligne de "${track.title}".`,
          'error'
        );
      } finally {
        if (ownsBackgroundService && !batchCacheQueueRef.current.running) {
          await stopBackgroundCacheService();
        }
        setDownloadingIds((prev) => {
          const next = { ...prev };
          delete next[track.id];
          return next;
        });
      }
    },
    [cacheOptions, preferredFormat, pushToast]
  );

  const cancelBatchDownload = useCallback(() => {
    const queue = batchCacheQueueRef.current;
    queue.pendingIds.length = 0;
    queue.pendingSet.clear();
    if (batchCancelControllerRef.current) {
      batchCancelControllerRef.current.abort();
    }
    pushToast('Arrêt du transfert hors ligne demandé...', 'info');
  }, [pushToast]);

  const batchDownloadOffline = useCallback(
    async (trackIds: string[]) => {
      const queue = batchCacheQueueRef.current;
      const initialTrackMap = new Map(stateRef.current.tracks.map((t) => [t.id, t]));
      const uniqueTargets: Track[] = [];
      const seen = new Set<string>();

      for (const id of trackIds) {
        if (seen.has(id)) continue;
        seen.add(id);
        const tr = initialTrackMap.get(id) ?? ensureTrackPersisted(id);
        if (tr && !tr.isLive) uniqueTargets.push(tr);
      }

      if (uniqueTargets.length === 0) {
        pushToast('Aucun titre compatible sélectionné pour le cache hors ligne.', 'info');
        return;
      }

      let newlyQueued = 0;
      for (const tr of uniqueTargets) {
        if (queue.activeIds.has(tr.id) || queue.pendingSet.has(tr.id)) continue;
        queue.pendingSet.add(tr.id);
        queue.pendingIds.push(tr.id);
        newlyQueued++;
      }

      if (queue.running) {
        if (newlyQueued > 0) {
          queue.totalPlanned += newlyQueued;
          updateBackgroundCacheProgress(queue.processedCount, queue.totalPlanned, undefined, true);
          setOfflineTransferProgress((prev) => ({
            ...prev,
            total: queue.totalPlanned,
          }));
          pushToast(`${newlyQueued} titre(s) ajouté(s) à la file de mise en cache.`, 'info');
        }
        return;
      }

      const cancelController = new AbortController();
      batchCancelControllerRef.current = cancelController;
      const startedAt = Date.now();

      queue.running = true;
      queue.totalPlanned = queue.pendingIds.length;
      queue.processedCount = 0;
      pushToast(
        `Mise en cache hors ligne (${queue.pendingIds.length} titre(s) · ${MAX_CONCURRENT_OFFLINE_DOWNLOADS} en parallèle)...`,
        'info'
      );

      let okCount = 0;
      let skippedCount = 0;
      let failCount = 0;
      let lastErrorMsg = '';
      let abortRequested = false;
      let downloadedBytes = 0;
      let currentTitle = uniqueTargets[0]?.title || '';

      // Batched React state updates to avoid O(N²) re-renders & localStorage thrash
      const pendingTrackPatches = new Map<string, Partial<Track>>();
      const activeSnapshot = new Set<string>();
      const ensuredProxyServers = new Set<string>();
      let lastTracksFlushAt = Date.now();
      let lastUiFlushAt = 0;

      const flushTrackPatches = (force = false) => {
        if (pendingTrackPatches.size === 0) return;
        const now = Date.now();
        if (!force && pendingTrackPatches.size < 6 && now - lastTracksFlushAt < 450) return;
        const batch = new Map(pendingTrackPatches);
        pendingTrackPatches.clear();
        lastTracksFlushAt = now;
        setTracks((prev) =>
          prev.map((t) => {
            const patch = batch.get(t.id);
            return patch ? { ...t, ...patch } : t;
          })
        );
      };

      const flushProgressUi = (force = false, retrying = false) => {
        const now = Date.now();
        if (!force && now - lastUiFlushAt < 350) return;
        lastUiFlushAt = now;
        const elapsedSec = Math.max(0.5, (now - startedAt) / 1000);
        const bytesPerSec = downloadedBytes / elapsedSec;
        const remainingCount = Math.max(0, queue.totalPlanned - queue.processedCount);
        const avgItemsPerSec = (okCount + skippedCount) / elapsedSec;
        const etaSeconds =
          avgItemsPerSec > 0.01 && remainingCount > 0
            ? Math.round(remainingCount / avgItemsPerSec)
            : null;
        setOfflineTransferProgress({
          active: true,
          completed: queue.processedCount,
          total: queue.totalPlanned,
          ok: okCount,
          failed: failCount,
          retrying,
          currentTitle,
          bytesPerSec,
          etaSeconds,
          startedAt,
        });
        const activeObj: Record<string, boolean> = {};
        for (const id of activeSnapshot) activeObj[id] = true;
        setDownloadingIds(activeObj);
      };

      setOfflineTransferProgress({
        active: true,
        completed: 0,
        total: queue.totalPlanned,
        ok: 0,
        failed: 0,
        retrying: false,
        currentTitle,
        bytesPerSec: 0,
        etaSeconds: null,
        startedAt,
      });

      const failedRetryIds: string[] = [];

      try {
        await startBackgroundCacheService(queue.totalPlanned, currentTitle);

        await runWithBackgroundCacheLock(async () => {
          const cachedAudioKeys = await getOfflineAudioKeySet();
          let trackMapRef = new Map(stateRef.current.tracks.map((t) => [t.id, t]));
          let knownTrackCount = stateRef.current.tracks.length;

          const getTrackById = (id: string): Track | undefined => {
            if (stateRef.current.tracks.length !== knownTrackCount) {
              trackMapRef = new Map(stateRef.current.tracks.map((t) => [t.id, t]));
              knownTrackCount = stateRef.current.tracks.length;
            }
            return trackMapRef.get(id);
          };

          const runWorker = async (isRetryPass: boolean) => {
            while (!abortRequested && !cancelController.signal.aborted && queue.pendingIds.length > 0) {
              const nextId = queue.pendingIds.shift();
              if (!nextId) break;
              queue.pendingSet.delete(nextId);

              const tr = getTrackById(nextId);
              if (!tr || tr.isLive) {
                if (!isRetryPass) queue.processedCount++;
                continue;
              }

              const curCacheOptions = stateRef.current.cacheOptions;
              const curFormat = stateRef.current.preferredFormat;

              if (
                !curCacheOptions.cacheAudio &&
                !curCacheOptions.cacheArtwork &&
                !curCacheOptions.cacheLyrics
              ) {
                if (!abortRequested) {
                  abortRequested = true;
                  pushToast(
                    'Activez au moins un élément à mettre en cache (Audio, Paroles ou Image).',
                    'error'
                  );
                }
                queue.pendingIds.length = 0;
                queue.pendingSet.clear();
                break;
              }

              const hasAudioInDb = cachedAudioKeys.has(tr.id);
              const needsAudio = curCacheOptions.cacheAudio && !hasAudioInDb;
              const needsArtwork =
                curCacheOptions.cacheArtwork && Boolean(tr.artworkUrl) && !tr.hasCachedArtwork;
              const needsLyrics = curCacheOptions.cacheLyrics && !tr.hasCachedLyrics;

              if (!needsAudio && !needsArtwork && !needsLyrics) {
                if (hasAudioInDb && !tr.isOffline) {
                  pendingTrackPatches.set(tr.id, { isOffline: true, needsRelink: false });
                  flushTrackPatches(false);
                }
                skippedCount++;
                if (!isRetryPass) queue.processedCount++;
                updateBackgroundCacheProgress(queue.processedCount, queue.totalPlanned, tr.title);
                flushProgressUi(false, isRetryPass);
                continue;
              }

              currentTitle = tr.title;
              queue.activeIds.add(tr.id);
              activeSnapshot.add(tr.id);
              updateBackgroundCacheProgress(queue.processedCount, queue.totalPlanned, tr.title);
              flushProgressUi(false, isRetryPass);

              try {
                const { targetTrack, authHeaders } = getPlayOnCacheTarget(tr);
                const srvKey = targetTrack.serverId || targetTrack.sourceType;
                if (!authHeaders && srvKey && !ensuredProxyServers.has(srvKey)) {
                  await ensureProxyConnection(targetTrack, stateRef.current.servers);
                  ensuredProxyServers.add(srvKey);
                }
                const res = await cacheTrackForOffline(targetTrack, curFormat, {
                  ...curCacheOptions,
                  cacheAudio: needsAudio,
                  cacheArtwork: needsArtwork,
                  cacheLyrics: needsLyrics,
                  authHeaders,
                  enforce320Kbps: true,
                  skipObjectUrl: true,
                  signal: cancelController.signal,
                });
                if (needsAudio) {
                  cachedAudioKeys.add(tr.id);
                  downloadedBytes += res.sizeBytes || 0;
                }
                okCount++;

                pendingTrackPatches.set(tr.id, {
                  isOffline: needsAudio || hasAudioInDb ? true : tr.isOffline,
                  offlineSizeBytes: needsAudio ? res.sizeBytes : tr.offlineSizeBytes,
                  bitrate: needsAudio ? '320 kbps' : tr.bitrate,
                  needsRelink: false,
                  hasCachedArtwork: Boolean(res.hasSavedArtwork) || tr.hasCachedArtwork,
                  lyrics: res.cachedLyrics || tr.lyrics,
                  hasCachedLyrics: Boolean(res.cachedLyrics) || tr.hasCachedLyrics,
                });
                flushTrackPatches(false);
              } catch (err) {
                if (cancelController.signal.aborted) {
                  break;
                }
                const msg = err instanceof Error ? err.message : '';
                if (tr.serverId && /401|404|proxy|expir/i.test(msg)) {
                  ensuredProxyServers.delete(tr.serverId);
                }
                if (!isRetryPass && !/403|404|410|415|HTML|expiré/i.test(msg)) {
                  failedRetryIds.push(tr.id);
                } else {
                  failCount++;
                  if (msg) lastErrorMsg = msg;
                }
              } finally {
                queue.activeIds.delete(tr.id);
                activeSnapshot.delete(tr.id);
                if (!isRetryPass) {
                  queue.processedCount++;
                }
                updateBackgroundCacheProgress(
                  queue.processedCount,
                  queue.totalPlanned,
                  tr.title,
                  queue.processedCount >= queue.totalPlanned
                );
                flushProgressUi(false, isRetryPass);
              }
            }
          };

          // Pass 1: full parallelism
          while (!abortRequested && !cancelController.signal.aborted && queue.pendingIds.length > 0) {
            const concurrency = Math.min(
              MAX_CONCURRENT_OFFLINE_DOWNLOADS,
              queue.pendingIds.length
            );
            await Promise.all(Array.from({ length: concurrency }, () => runWorker(false)));
          }

          // Pass 2: automatic retry for transient failures with gentler concurrency
          if (!abortRequested && !cancelController.signal.aborted && failedRetryIds.length > 0) {
            flushTrackPatches(true);
            await new Promise((r) => setTimeout(r, 1800));
            if (!cancelController.signal.aborted) {
              const retryUnique = Array.from(new Set(failedRetryIds));
              for (const id of retryUnique) {
                if (!queue.pendingSet.has(id) && !cachedAudioKeys.has(id)) {
                  queue.pendingSet.add(id);
                  queue.pendingIds.push(id);
                }
              }
              if (queue.pendingIds.length > 0) {
                flushProgressUi(true, true);
                const retryConcurrency = Math.min(2, queue.pendingIds.length);
                await Promise.all(Array.from({ length: retryConcurrency }, () => runWorker(true)));
              }
            }
          }
        });
      } finally {
        flushTrackPatches(true);
        queue.running = false;
        queue.pendingIds.length = 0;
        queue.pendingSet.clear();
        queue.activeIds.clear();
        queue.totalPlanned = 0;
        queue.processedCount = 0;
        batchCancelControllerRef.current = null;
        setDownloadingIds({});
        setOfflineTransferProgress({
          active: false,
          completed: 0,
          total: 0,
          ok: 0,
          failed: 0,
          retrying: false,
          currentTitle: '',
          bytesPerSec: 0,
          etaSeconds: null,
          startedAt: 0,
        });
        await stopBackgroundCacheService();
      }

      if (cancelController.signal.aborted) {
        pushToast(
          `Transfert arrêté (${okCount} titre(s) sauvegardé(s) hors ligne).`,
          'info'
        );
      } else if (failCount > 0) {
        pushToast(
          `${okCount} mis en cache, ${failCount} échec(s)${lastErrorMsg ? ` (${lastErrorMsg})` : ''}.`,
          okCount > 0 ? 'info' : 'error'
        );
      } else if (okCount > 0) {
        pushToast(
          skippedCount > 0
            ? `${okCount} titre(s) mis en cache (${skippedCount} déjà en cache).`
            : `${okCount} titre(s) mis en cache hors ligne (320 kbps).`,
          'success'
        );
      } else if (skippedCount > 0) {
        pushToast(
          `Tous les titres sélectionnés (${skippedCount}) sont déjà en cache.`,
          'info'
        );
      }
    },
    [pushToast]
  );

  const batchRemoveOffline = useCallback(
    async (trackIds: string[]) => {
      for (const id of trackIds) {
        await deleteOfflineTrack(id);
      }
      setTracks((prev) =>
        prev.map((t) =>
          trackIds.includes(t.id)
            ? {
                ...t,
                isOffline: false,
                offlineSizeBytes: undefined,
                hasCachedArtwork: false,
                hasCachedLyrics: false,
              }
            : t
        )
      );
      pushToast(`${trackIds.length} titre(s) retiré(s) du cache hors ligne.`, 'info');
    },
    [pushToast]
  );

  const removeTrackOffline = useCallback(
    async (trackId: string) => {
      await deleteOfflineTrack(trackId);
      setTracks((prev) =>
        prev.map((t) =>
          t.id === trackId
            ? {
                ...t,
                isOffline: false,
                offlineSizeBytes: undefined,
                hasCachedArtwork: false,
                hasCachedLyrics: false,
              }
            : t
        )
      );
      pushToast('Supprimé du cache hors ligne.', 'info');
    },
    [pushToast]
  );

  const downloadPlaylistOffline = useCallback(
    async (playlistId: string) => {
      const targetIds =
        playlistId === 'favorites'
          ? tracks.filter((t) => favoriteIds.includes(t.id) && !t.isLive && !t.isOffline).map((t) => t.id)
          : playlistId === RECENT_SERVER_PLAYLIST_ID
          ? getRecentServerTracks(tracks)
              .filter((t) => !t.isLive && !t.isOffline)
              .map((t) => t.id)
          : (() => {
              const pl = playlists.find((p) => p.id === playlistId);
              if (!pl) return [];
              return pl.trackIds.filter((id) => {
                const tr = tracks.find((t) => t.id === id);
                return Boolean(tr && !tr.isLive && !tr.isOffline);
              });
            })();

      if (targetIds.length === 0) {
        pushToast('Tous les titres compatibles sont déjà hors ligne.', 'info');
        return;
      }
      await batchDownloadOffline(targetIds);
    },
    [tracks, playlists, favoriteIds, batchDownloadOffline, pushToast]
  );

  const downloadServerOffline = useCallback(
    async (serverId: string) => {
      const { tracks: allTracks, playlists: allPlaylists, servers: allServers } = stateRef.current;
      const targetServer = allServers.find((s) => s.id === serverId);
      if (!targetServer) {
        pushToast('Serveur introuvable.', 'error');
        return;
      }

      const otherSameProvider = allServers.some(
        (s) => s.id !== serverId && s.provider === targetServer.provider
      );
      const srvPlaylists = allPlaylists.filter(
        (p) =>
          p.serverId === serverId ||
          (!otherSameProvider &&
            p.sourceProvider === targetServer.provider &&
            (!p.serverId || !allServers.some((s) => s.id === p.serverId)))
      );
      const srvPlaylistTrackIds = new Set(srvPlaylists.flatMap((p) => p.trackIds));

      const srvTracks = allTracks.filter(
        (t) =>
          !t.isLive &&
          (t.serverId === serverId ||
            srvPlaylistTrackIds.has(t.id) ||
            (!otherSameProvider &&
              t.sourceType === targetServer.provider &&
              (!t.serverId || !allServers.some((s) => s.id === t.serverId))))
      );

      if (srvTracks.length === 0) {
        pushToast(`Aucun média synchronisé sur "${targetServer.name}".`, 'info');
        return;
      }

      const targetIds = srvTracks
        .filter((t) =>
          cacheOptions.cacheAudio
            ? !t.isOffline
            : (cacheOptions.cacheLyrics && !t.hasCachedLyrics) ||
              (cacheOptions.cacheArtwork && !t.hasCachedArtwork)
        )
        .map((t) => t.id);

      if (targetIds.length === 0) {
        pushToast(`Tous les médias de "${targetServer.name}" sont déjà en cache hors ligne.`, 'info');
        return;
      }

      await batchDownloadOffline(targetIds);
    },
    [cacheOptions, batchDownloadOffline, pushToast]
  );

  const clearOfflineCache = useCallback(async () => {
    await clearAllOfflineTracks();
    setTracks((prev) =>
      prev.map((t) => ({
        ...t,
        isOffline: false,
        offlineSizeBytes: undefined,
        hasCachedArtwork: false,
        hasCachedLyrics: false,
      }))
    );
    pushToast('Cache hors ligne vidé.', 'info');
  }, [pushToast]);

  const updateTrackLyrics = useCallback(
    async (trackId: string, lyrics: string) => {
      const clean = lyrics.trim();
      setTracks((prev) =>
        prev.map((t) =>
          t.id === trackId
            ? { ...t, lyrics: clean, hasCachedLyrics: Boolean(clean) }
            : t
        )
      );
      if (clean) {
        await saveOfflineLyrics(trackId, clean);
        pushToast('Paroles enregistrées et mises en cache.', 'success');
      }
    },
    [pushToast]
  );

  const fetchTrackLyrics = useCallback(
    async (track: Track) => {
      const found = await lookupOnlineLyrics(track.title, track.artist);
      if (!found) {
        pushToast('Aucune parole trouvée automatiquement. Vous pouvez les coller manuellement.', 'info');
        return null;
      }
      await updateTrackLyrics(track.id, found);
      return found;
    },
    [updateTrackLyrics, pushToast]
  );

  const reconcileServerSync = useCallback(
    (
      targetServerId: string,
      connection: ServerConnection,
      syncResult: ServerSyncResult,
      options?: { replaceExistingMedia?: boolean; forceMetadataRefresh?: boolean }
    ) => {
      const replaceExisting = options?.replaceExistingMedia !== false;
      const forceMetadataRefresh = Boolean(options?.forceMetadataRefresh);
      const {
        tracks: allTracks,
        servers: allServers,
        currentTrackId: currId,
      } = stateRef.current;

      const normalizedTracks = syncResult.tracks.map((tr) => ({
        ...tr,
        serverId: targetServerId,
        serverName: syncResult.serverName || tr.serverName,
      }));
      const normalizedPlaylists = syncResult.playlists.map((pl) => ({
        ...pl,
        serverId: targetServerId,
      }));
      const incomingTrackIds = new Set(normalizedTracks.map((t) => t.id));
      const incomingPlaylistIds = new Set(normalizedPlaylists.map((p) => p.id));

      const otherActiveSameProvider = allServers.some(
        (s) => s.id !== targetServerId && s.provider === connection.provider
      );

      const oldServerTracks = allTracks.filter(
        (t) =>
          t.serverId === targetServerId ||
          (!otherActiveSameProvider &&
            !t.serverId &&
            t.sourceType === connection.provider)
      );
      const removedTracks = replaceExisting
        ? oldServerTracks.filter((t) => !incomingTrackIds.has(t.id))
        : [];
      const removedTrackIds = removedTracks.map((t) => t.id);
      const removedTrackIdSet = new Set(removedTrackIds);

      const oldTrackIdSet = new Set(oldServerTracks.map((t) => t.id));
      const addedTracks = normalizedTracks.filter((t) => !oldTrackIdSet.has(t.id));
      const hadCachedTracks = oldServerTracks.some((t) => Boolean(t.isOffline));

      if (removedTrackIds.length > 0) {
        void deleteOfflineTracksBatch(removedTrackIds);
      }

      if (currId && removedTrackIdSet.has(currId)) {
        audioEngine.pause();
        setIsPlaying(false);
        setCurrentTrackId(null);
        setCurrentTime(0);
        setDuration(0);
      }

      const normalizedConnection: ServerConnection = {
        ...connection,
        id: targetServerId,
        connectionId: syncResult.connectionId || connection.connectionId,
        connectionMode: syncResult.connectionMode || connection.connectionMode,
        name: syncResult.serverName || connection.name,
        lastSyncedAt: Date.now(),
        status: 'connected',
        trackCount: normalizedTracks.length,
        playlistCount: normalizedPlaylists.length,
      };

      setServers((prev) => {
        const idx = prev.findIndex((s) => s.id === targetServerId);
        if (idx >= 0) {
          return prev.map((s) => (s.id === targetServerId ? normalizedConnection : s));
        }
        return [normalizedConnection, ...prev];
      });

      const serverAuthoritativePlex =
        connection.provider === 'plex' &&
        normalizedTracks.some((t) => Array.isArray(t.genres) && t.genres.length > 0);

      if (serverAuthoritativePlex && plexGenreSyncedRef.current) {
        plexGenreSyncedRef.current[targetServerId] = Date.now();
        try {
          localStorage.setItem(
            STORAGE_KEYS.plexGenreSyncCache,
            JSON.stringify(plexGenreSyncedRef.current)
          );
        } catch {
          // Ignore quota errors
        }
      }

      const changedArtworkIds: string[] = [];
      const lyricsToPurgeIds: string[] = [];
      const modifiedAudioIds: string[] = [];
      let updatedCount = 0;
      const hasExistingServerTracks = oldServerTracks.length > 0;
      const syncNow = Date.now();
      const appendCacheBust = (url?: string): string | undefined => {
        if (!url || !forceMetadataRefresh) return url;
        if (url.startsWith('/api/proxy/stream?')) {
          try {
            const qIndex = url.indexOf('?');
            const params = new URLSearchParams(url.slice(qIndex + 1));
            params.set('v', String(syncNow));
            return `${url.slice(0, qIndex)}?${params.toString()}`;
          } catch {
            return url;
          }
        }
        return url;
      };
      setTracks((prev) => {
        const existingMap = new Map(prev.map((t) => [t.id, t]));
        if (replaceExisting) {
          for (const remId of removedTrackIdSet) {
            existingMap.delete(remId);
          }
        }
        for (const tr of normalizedTracks) {
          const old = existingMap.get(tr.id);
          const nextGenres = forceMetadataRefresh || serverAuthoritativePlex
            ? tr.genres
            : tr.genres && tr.genres.length > 0
            ? tr.genres
            : !isPlaceholderGenre(tr.genre)
            ? undefined
            : old?.genres;
          const nextGenre = forceMetadataRefresh || serverAuthoritativePlex
            ? tr.genre
            : !isPlaceholderGenre(tr.genre)
            ? tr.genre
            : old && !isPlaceholderGenre(old.genre)
            ? old.genre
            : tr.genre;
          const oldArtSig = old ? extractArtworkSignature(old.artworkUrl) : '';
          const newArtSig = extractArtworkSignature(tr.artworkUrl);
          const artworkChanged = Boolean(old && newArtSig && oldArtSig && oldArtSig !== newArtSig);
          const shouldPurgeArtwork = Boolean(
            old && (artworkChanged || (forceMetadataRefresh && old.hasCachedArtwork))
          );
          if (shouldPurgeArtwork) {
            changedArtworkIds.push(tr.id);
          }
          if (forceMetadataRefresh && old?.hasCachedLyrics) {
            lyricsToPurgeIds.push(tr.id);
          }
          const metadataChanged = Boolean(
            old &&
              (old.title !== tr.title ||
                old.artist !== tr.artist ||
                old.album !== tr.album ||
                old.genre !== nextGenre ||
                old.year !== tr.year ||
                old.duration !== tr.duration ||
                old.fileSize !== tr.fileSize ||
                artworkChanged ||
                (tr.addedAtFromServer && old.addedAt !== tr.addedAt))
          );
          const audioFileChanged = Boolean(
            forceMetadataRefresh &&
              old?.isOffline &&
              ((tr.fileSize && old.fileSize && tr.fileSize !== old.fileSize) ||
                (tr.addedAtFromServer &&
                  old.addedAt &&
                  tr.addedAt > old.addedAt + 1000))
          );
          if (metadataChanged) {
            updatedCount++;
          }
          if (audioFileChanged) {
            modifiedAudioIds.push(tr.id);
          }
          if (forceMetadataRefresh && genreAttemptedRef.current) {
            delete genreAttemptedRef.current[tr.id];
          }
          const resolvedArtworkUrl = forceMetadataRefresh
            ? appendCacheBust(tr.artworkUrl) || (old?.artworkUrl?.startsWith('blob:') ? undefined : old?.artworkUrl)
            : artworkChanged
            ? tr.artworkUrl
            : old?.hasCachedArtwork && old.artworkUrl
            ? old.artworkUrl.startsWith('blob:')
              ? old.artworkUrl
              : tr.artworkUrl || old.artworkUrl
            : tr.artworkUrl || old?.artworkUrl;
          existingMap.set(
            tr.id,
            old
              ? {
                  ...tr,
                  addedAt: tr.addedAtFromServer ? tr.addedAt : old.addedAt || tr.addedAt,
                  addedAtFromServer: tr.addedAtFromServer
                    ? true
                    : Boolean(old.addedAtFromServer),
                  genre: nextGenre,
                  genres: nextGenres,
                  isOffline: audioFileChanged ? false : old.isOffline,
                  offlineSizeBytes: audioFileChanged ? undefined : old.offlineSizeBytes,
                  hasCachedArtwork: shouldPurgeArtwork ? false : old.hasCachedArtwork,
                  artworkUrl: resolvedArtworkUrl,
                  hasCachedLyrics: forceMetadataRefresh ? false : old.hasCachedLyrics,
                  lyrics: forceMetadataRefresh ? tr.lyrics : old.lyrics || tr.lyrics,
                }
              : hasExistingServerTracks && replaceExisting
              ? !tr.addedAtFromServer || !tr.addedAt || tr.addedAt <= 0
                ? {
                    ...tr,
                    addedAt: syncNow,
                    addedAtFromServer: true,
                  }
                : tr
              : tr
          );
        }
        return Array.from(existingMap.values());
      });

      if (changedArtworkIds.length > 0) {
        void deleteOfflineArtworksBatch(changedArtworkIds);
      }
      if (lyricsToPurgeIds.length > 0) {
        void deleteOfflineLyricsBatch(lyricsToPurgeIds);
      }
      if (forceMetadataRefresh && genreAttemptedRef.current) {
        try {
          localStorage.setItem(
            STORAGE_KEYS.genreLookupCache,
            JSON.stringify(genreAttemptedRef.current)
          );
        } catch {
          // Ignore quota errors
        }
      }

      if (removedTrackIdSet.size > 0) {
        setQueueIds((prev) => prev.filter((id) => !removedTrackIdSet.has(id)));
        setFavoriteIds((prev) => prev.filter((id) => !removedTrackIdSet.has(id)));
        setRecentIds((prev) => prev.filter((id) => !removedTrackIdSet.has(id)));
        setHistoryIds((prev) => prev.filter((id) => !removedTrackIdSet.has(id)));
      }

      setPlaylists((prev) => {
        const kept = prev
          .filter((p) => {
            if (p.serverId === targetServerId) {
              return !replaceExisting || incomingPlaylistIds.has(p.id);
            }
            return true;
          })
          .map((p) =>
            removedTrackIdSet.size > 0
              ? { ...p, trackIds: p.trackIds.filter((id) => !removedTrackIdSet.has(id)) }
              : p
          );

        const keptMap = new Map(kept.map((p) => [p.id, p]));
        for (const pl of normalizedPlaylists) {
          keptMap.set(pl.id, pl);
        }
        return Array.from(keptMap.values());
      });

      return {
        normalizedConnection,
        normalizedTracks,
        normalizedPlaylists,
        addedTracks,
        removedTrackIds,
        hadCachedTracks,
        updatedCount,
        artworkClearedCount: changedArtworkIds.length,
        modifiedAudioIds,
      };
    },
    []
  );

  const registerSyncedServer = useCallback(
    (connection: ServerConnection, syncResult: ServerSyncResult) => {
      const normUrl = connection.serverUrl.trim().replace(/\/$/, '').toLowerCase();
      const isGenericAmazonUrl = normUrl === 'https://music.amazon.com';
      const existing = stateRef.current.servers.find(
        (s) =>
          s.id === connection.id ||
          (!isGenericAmazonUrl &&
            s.provider === connection.provider &&
            s.serverUrl.trim().replace(/\/$/, '').toLowerCase() === normUrl)
      );
      const targetServerId = existing?.id || connection.id;

      const { normalizedConnection, normalizedPlaylists, normalizedTracks } =
        reconcileServerSync(targetServerId, connection, syncResult, {
          replaceExistingMedia: Boolean(existing),
        });

      pushToast(
        `${normalizedConnection.name} synchronisé : ${normalizedPlaylists.length} playlist(s), ${normalizedTracks.length} média(s).`,
        'success'
      );
    },
    [reconcileServerSync, pushToast]
  );

  const resyncServer = useCallback(
    async (
      serverId: string,
      options?: { forceMetadataRefresh?: boolean }
    ): Promise<{
      ok: boolean;
      needsReconnect?: boolean;
      serverName?: string;
      addedCount?: number;
      updatedCount?: number;
      artworkClearedCount?: number;
      modifiedAudioCount?: number;
      totalCount?: number;
      error?: string;
    }> => {
      const forceMetadataRefresh = Boolean(options?.forceMetadataRefresh);
      const srv = stateRef.current.servers.find((s) => s.id === serverId);
      if (!srv) {
        pushToast('Serveur introuvable.', 'error');
        return { ok: false };
      }

      const cfg = srv.syncConfig;
      const isAmazonM3u =
        srv.provider === 'amazon' &&
        srv.serverUrl.trim().replace(/\/$/, '').toLowerCase() === 'https://music.amazon.com';

      if (
        isAmazonM3u ||
        (srv.provider === 'plex' && !cfg?.authToken) ||
        (srv.provider === 'subsonic' && (!cfg?.username || !cfg?.password)) ||
        (srv.provider === 'playon' && !cfg?.token)
      ) {
        pushToast(
          `Reconnectez « ${srv.name} » une fois pour enregistrer ses paramètres de synchronisation.`,
          'info'
        );
        return { ok: false, needsReconnect: true };
      }

      setSyncingServerIds((prev) => ({ ...prev, [serverId]: true }));
      try {
        let result: ServerSyncResult;
        if (srv.provider === 'plex') {
          result = await syncPlexServer({
            serverUrl: srv.serverUrl,
            authToken: cfg!.authToken!,
            clientId: cfg?.clientId || 'streambridge-web',
            preferredFormat: srv.preferredFormat,
            preferredBitrate: srv.preferredBitrate,
            connectionMode: srv.connectionMode,
            selectedSectionKeys: cfg?.selectedSectionKeys,
            selectedFolders: cfg?.selectedFolders,
            selectedPlaylistKeys: cfg?.selectedPlaylistKeys,
            importPlaylists: cfg?.importPlaylists,
            explicitNoMusicLibrary: cfg?.explicitNoMusicLibrary,
            existingServerId: srv.id,
            existingConnectionId: srv.connectionId,
          });
        } else if (srv.provider === 'kodi') {
          result = await syncKodiServer({
            serverUrl: srv.serverUrl,
            username: cfg?.username,
            password: cfg?.password,
            preferredFormat: srv.preferredFormat,
            preferredBitrate: srv.preferredBitrate,
            connectionMode: srv.connectionMode,
          });
        } else if (srv.provider === 'subsonic') {
          result = await syncSubsonicServer({
            serverUrl: srv.serverUrl,
            username: cfg!.username!,
            password: cfg!.password!,
            preferredFormat: srv.preferredFormat,
            preferredBitrate: srv.preferredBitrate,
          });
        } else if (srv.provider === 'playon') {
          result = await syncPlayOnServer({
            serverUrl: srv.serverUrl,
            token: cfg!.token!,
            connectionId: srv.connectionId || srv.id,
            connectionMode: isNativeCapacitorApp() ? 'browser' : srv.connectionMode,
            forceRefresh: forceMetadataRefresh,
          });
        } else {
          result = await syncAmazonBridgeServer({
            serverUrl: srv.serverUrl,
            token: cfg?.token,
            preferredFormat: srv.preferredFormat,
            preferredBitrate: srv.preferredBitrate,
          });
        }

        const {
          addedTracks,
          removedTrackIds,
          hadCachedTracks,
          normalizedTracks,
          updatedCount,
          artworkClearedCount,
          modifiedAudioIds,
        } = reconcileServerSync(srv.id, srv, result, {
          replaceExistingMedia: true,
          forceMetadataRefresh,
        });

        const autoCacheTargets = addedTracks.filter((tr) => !tr.isLive);
        const recacheIds = Array.from(
          new Set([
            ...(hadCachedTracks ? autoCacheTargets.map((t) => t.id) : []),
            ...modifiedAudioIds,
          ])
        );
        const queuedForCache =
          recacheIds.length > 0 &&
          (cacheOptions.cacheAudio || cacheOptions.cacheLyrics || cacheOptions.cacheArtwork);
        if (queuedForCache) {
          void batchDownloadOffline(recacheIds);
        }

        if (forceMetadataRefresh) {
          const parts: string[] = [`${normalizedTracks.length} titre(s) vérifié(s)`];
          if (updatedCount > 0) parts.push(`${updatedCount} modifié(s)`);
          if (addedTracks.length > 0) parts.push(`+${addedTracks.length} ajouté(s)`);
          if (artworkClearedCount > 0) parts.push(`${artworkClearedCount} pochette(s) rechargée(s)`);
          if (modifiedAudioIds.length > 0) {
            parts.push(`${modifiedAudioIds.length} fichier(s) audio remis en file`);
          }
          pushToast(`${srv.name} — Métadonnées actualisées : ${parts.join(' · ')}.`, 'success');
        } else {
          const diffParts: string[] = [];
          if (addedTracks.length > 0) diffParts.push(`+${addedTracks.length} ajouté(s)`);
          if (removedTrackIds.length > 0) diffParts.push(`-${removedTrackIds.length} retiré(s)`);
          if (queuedForCache) diffParts.push(`${recacheIds.length} en file de cache`);
          const summary = diffParts.length > 0 ? ` (${diffParts.join(' · ')})` : ' (à jour)';
          pushToast(
            `${srv.name} : ${normalizedTracks.length} média(s) synchronisé(s)${summary}.`,
            'success'
          );
        }
        return {
          ok: true,
          serverName: srv.name,
          addedCount: addedTracks.length,
          updatedCount,
          artworkClearedCount,
          modifiedAudioCount: modifiedAudioIds.length,
          totalCount: normalizedTracks.length,
        };
      } catch (err) {
        const message =
          err instanceof Error ? err.message : `Échec mise à jour ${srv.name}.`;
        setServers((prev) =>
          prev.map((s) => (s.id === serverId ? { ...s, status: 'error' } : s))
        );
        pushToast(
          err instanceof Error
            ? `Échec mise à jour ${srv.name} : ${err.message}`
            : `Échec mise à jour ${srv.name}.`,
          'error'
        );
        return { ok: false, serverName: srv.name, error: message };
      } finally {
        setSyncingServerIds((prev) => {
          const next = { ...prev };
          delete next[serverId];
          return next;
        });
      }
    },
    [cacheOptions, batchDownloadOffline, reconcileServerSync, pushToast]
  );

  const removeServer = useCallback(
    (
      serverId: string,
      mode: 'purge_all' | 'clear_media_only' | 'disconnect_keep_offline' = 'purge_all'
    ) => {
      const {
        tracks: allTracks,
        playlists: allPlaylists,
        servers: allServers,
        currentTrackId: currId,
      } = stateRef.current;

      const targetServer = allServers.find((s) => s.id === serverId);
      const otherActiveSameProvider = allServers.some(
        (s) => s.id !== serverId && s.provider === targetServer?.provider
      );

      const srvPlaylists = allPlaylists.filter(
        (p) =>
          p.serverId === serverId ||
          (targetServer &&
            !otherActiveSameProvider &&
            p.sourceProvider === targetServer.provider &&
            (!p.serverId || !allServers.some((s) => s.id === p.serverId)))
      );
      const srvPlaylistIds = new Set(srvPlaylists.map((p) => p.id));
      const srvPlaylistTrackIds = new Set(srvPlaylists.flatMap((p) => p.trackIds));

      const targetTracks = allTracks.filter(
        (t) =>
          t.serverId === serverId ||
          srvPlaylistTrackIds.has(t.id) ||
          (targetServer &&
            !otherActiveSameProvider &&
            t.sourceType === targetServer.provider &&
            (!t.serverId || !allServers.some((s) => s.id === t.serverId)))
      );
      const targetTrackIds = new Set(targetTracks.map((t) => t.id));

      if (mode === 'disconnect_keep_offline') {
        const nonOfflineIds = new Set(
          targetTracks.filter((t) => !t.isOffline).map((t) => t.id)
        );
        setServers((prev) => prev.filter((s) => s.id !== serverId));
        setPlaylists((prev) => prev.filter((p) => !srvPlaylistIds.has(p.id)));
        setTracks((prev) => prev.filter((t) => !nonOfflineIds.has(t.id)));
        setQueueIds((prev) => prev.filter((id) => !nonOfflineIds.has(id)));
        setRecentIds((prev) => prev.filter((id) => !nonOfflineIds.has(id)));
        setFavoriteIds((prev) => prev.filter((id) => !nonOfflineIds.has(id)));
        if (currId && nonOfflineIds.has(currId)) {
          audioEngine.pause();
          setIsPlaying(false);
          setCurrentTrackId(null);
          setCurrentTime(0);
          setDuration(0);
        }
        pushToast('Serveur déconnecté (titres hors ligne conservés).', 'info');
        return;
      }

      // Purge all server media AND cached audio, lyrics, and cover art from IndexedDB
      if (targetTrackIds.size > 0) {
        void deleteOfflineTracksBatch(Array.from(targetTrackIds));
      }

      if (currId && targetTrackIds.has(currId)) {
        audioEngine.pause();
        setIsPlaying(false);
        setCurrentTrackId(null);
        setCurrentTime(0);
        setDuration(0);
      }

      setTracks((prev) => prev.filter((t) => !targetTrackIds.has(t.id)));
      setQueueIds((prev) => prev.filter((id) => !targetTrackIds.has(id)));
      setFavoriteIds((prev) => prev.filter((id) => !targetTrackIds.has(id)));
      setRecentIds((prev) => prev.filter((id) => !targetTrackIds.has(id)));
      setHistoryIds((prev) => prev.filter((id) => !targetTrackIds.has(id)));
      setPlaylists((prev) =>
        prev
          .filter((p) => !srvPlaylistIds.has(p.id))
          .map((p) => ({
            ...p,
            trackIds: p.trackIds.filter((id) => !targetTrackIds.has(id)),
          }))
      );

      if (mode === 'clear_media_only') {
        setServers((prev) =>
          prev.map((s) =>
            s.id === serverId ? { ...s, trackCount: 0, playlistCount: 0 } : s
          )
        );
        pushToast(
          `Cache et médias effacés de l’accueil et de la bibliothèque (${targetTrackIds.size} média(s)).`,
          'info'
        );
      } else {
        setServers((prev) => prev.filter((s) => s.id !== serverId));
        pushToast(
          `Serveur, médias et cache supprimés (${targetTrackIds.size} média(s)).`,
          'info'
        );
      }
    },
    [pushToast]
  );

  const importPlaylistContent = useCallback(
    async (content: string, filenameOrTitle: string) => {
      const result = parsePlaylistFile(
        content,
        filenameOrTitle,
        preferredFormat,
        preferredBitrate
      );
      if (result.tracks.length === 0) {
        pushToast(
          'Aucune piste audio valide détectée dans cette playlist (.m3u8, .pls, .json).',
          'error'
        );
        return false;
      }
      setTracks((prev) => {
        const map = new Map(prev.map((t) => [t.id, t]));
        for (const t of result.tracks) map.set(t.id, t);
        return Array.from(map.values());
      });
      setPlaylists((prev) => [...result.playlists, ...prev]);
      pushToast(
        `Playlist "${result.playlists[0]?.name}" importée (${result.tracks.length} titre(s)).`,
        'success'
      );
      return true;
    },
    [preferredFormat, preferredBitrate, pushToast]
  );

  const importPlaylistFile = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        return await importPlaylistContent(text, file.name);
      } catch {
        pushToast('Impossible de lire le fichier playlist.', 'error');
        return false;
      }
    },
    [importPlaylistContent, pushToast]
  );

  const exportPlaylistAsFile = useCallback(
    (playlistId: string, format: 'm3u8' | 'json') => {
      const targetPlaylist: Playlist | null =
        playlistId === 'favorites'
          ? {
              id: 'favorites',
              name: 'Titres likés',
              description: 'Favoris StreamBridge',
              trackIds: favoriteIds,
              createdAt: Date.now(),
              updatedAt: Date.now(),
            }
          : playlistId === RECENT_SERVER_PLAYLIST_ID
          ? {
              id: RECENT_SERVER_PLAYLIST_ID,
              name: 'Ajouts récents Serveur',
              description: 'Pistes audio récemment ajoutées aux serveurs connectés',
              trackIds: getRecentServerTracks(tracks).map((t) => t.id),
              createdAt: Date.now(),
              updatedAt: Date.now(),
            }
          : playlists.find((p) => p.id === playlistId) || null;

      if (!targetPlaylist) {
        pushToast('Playlist introuvable.', 'error');
        return;
      }

      const plTracks = targetPlaylist.trackIds
        .map((id) => tracks.find((t) => t.id === id))
        .filter((t): t is Track => Boolean(t));

      const safeSlug = targetPlaylist.name
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/gi, '_')
        .replace(/^_+|_+$/g, '') || 'playlist';

      if (format === 'm3u8') {
        const content = serializePlaylistToM3u8(targetPlaylist, plTracks);
        downloadTextFile(`${safeSlug}.m3u8`, content, 'application/vnd.apple.mpegurl');
      } else {
        const content = serializePlaylistToJson(targetPlaylist, plTracks);
        downloadTextFile(`${safeSlug}.json`, content, 'application/json');
      }
      pushToast(`Playlist "${targetPlaylist.name}" exportée en .${format}.`, 'success');
    },
    [playlists, favoriteIds, tracks, pushToast]
  );

  const pushPlaylistToConnectedServer = useCallback(
    async (playlistId: string, serverId: string) => {
      const srv = stateRef.current.servers.find((s) => s.id === serverId);
      if (!srv) {
        pushToast('Serveur cible introuvable.', 'error');
        return false;
      }
      const pl =
        playlistId === 'favorites'
          ? { name: 'Titres likés', trackIds: stateRef.current.favoriteIds }
          : playlistId === RECENT_SERVER_PLAYLIST_ID
          ? {
              name: 'Ajouts récents · Serveur',
              trackIds: getRecentServerTracks(stateRef.current.tracks).map((t) => t.id),
            }
          : stateRef.current.playlists.find((p) => p.id === playlistId);

      if (!pl) {
        pushToast('Playlist introuvable.', 'error');
        return false;
      }

      const plTracks = pl.trackIds
        .map((id) => stateRef.current.tracks.find((t) => t.id === id))
        .filter((t): t is Track => Boolean(t));

      if (srv.provider === 'playon') {
        await registerServerProxyConnection(srv);
      }
      const res = await pushPlaylistToServer({
        connectionId: srv.connectionId || srv.id,
        playlistId:
          playlistId === 'favorites'
            ? 'favorites'
            : playlistId === RECENT_SERVER_PLAYLIST_ID
            ? RECENT_SERVER_PLAYLIST_ID
            : 'id' in pl
              ? pl.id.startsWith('pl-playon-')
                ? pl.id.slice('pl-playon-'.length)
                : pl.id
              : playlistId,
        playlistName: pl.name,
        tracks: plTracks,
        server: srv,
      });
      pushToast(res.message, 'success');
      return true;
    },
    [pushToast]
  );

  const syncPlaylistToPlayOnServers = useCallback(
    async (playlist: Playlist, remove = false) => {
      const previous = playlistSyncQueueRef.current.get(playlist.id) || Promise.resolve();
      const syncJob = previous.catch(() => undefined).then(async () => {
        const playOnServers = stateRef.current.servers.filter(
          (server) =>
            server.provider === 'playon' &&
            (!playlist.serverId || playlist.serverId === server.id)
        );
        if (playOnServers.length === 0) return;

        let failed = 0;
        let lastError = '';
        for (const server of playOnServers) {
          const connectionId = server.connectionId || server.id;
          const playlistId = playlist.id.startsWith('pl-playon-')
            ? playlist.id.slice('pl-playon-'.length)
            : playlist.id;
          try {
            await registerServerProxyConnection(server);
            if (remove) {
              await deletePlayOnPlaylist({ connectionId, playlistId, server });
              continue;
            }

            const playlistTracks = playlist.trackIds
              .map((id) => stateRef.current.tracks.find((track) => track.id === id))
              .filter(
                (track): track is Track =>
                  track !== undefined &&
                  track.sourceType === 'playon' &&
                  track.serverId === server.id
              );
            await pushPlaylistToServer({
              connectionId,
              playlistId,
              playlistName: playlist.name,
              tracks: playlistTracks,
              server,
            });
          } catch (error) {
            failed += 1;
            lastError = error instanceof Error ? error.message : 'Erreur de synchronisation PlayOn.';
          }
        }

        if (failed > 0) {
          pushToast(
            `Playlist ${remove ? 'supprimée localement' : 'modifiée'} mais non synchronisée avec PlayOn : ${lastError}`,
            'error'
          );
        }
      });
      playlistSyncQueueRef.current.set(playlist.id, syncJob);
      try {
        await syncJob;
      } finally {
        if (playlistSyncQueueRef.current.get(playlist.id) === syncJob) {
          playlistSyncQueueRef.current.delete(playlist.id);
        }
      }
    },
    [pushToast]
  );

  const applyingOtaRef = useRef(false);

  const checkGitHubUpdates = useCallback(
    async (silent = false) => {
      setCheckingOta(true);
      try {
        const info = await fetchGitHubUpdates(githubRepo);
        setGithubUpdateInfo(info);
        if (!silent) {
          setOtaFeedback({
            text: info.updateAvailable
              ? `Mise à jour GitHub disponible (${info.latestRelease?.tagName}).`
              : info.apkUpdateAvailable
              ? `Nouvel APK Android disponible (${info.latestRelease?.tagName}).`
              : `Application à jour (${info.latestRelease?.tagName || `v${info.currentVersion}`}).`,
            tone: info.updateAvailable || info.apkUpdateAvailable ? 'success' : 'info',
          });
        }
        return info;
      } catch (err) {
        if (!silent) {
          setOtaFeedback({
            text: err instanceof Error ? err.message : 'Erreur vérification GitHub.',
            tone: 'error',
          });
        }
        return null;
      } finally {
        setCheckingOta(false);
      }
    },
    [githubRepo]
  );

  const applyGitHubOta = useCallback(async () => {
    if (applyingOtaRef.current) return;
    applyingOtaRef.current = true;
    setApplyingOta(true);
    setOtaFeedback(null);
    try {
      await flushPersistentVault();
      const info = await fetchGitHubUpdates(githubRepo);
      setGithubUpdateInfo(info);
      const result = await applyInAppOtaUpdate(info);
      setOtaState(result.nextState);
      setOtaFeedback({ text: result.message, tone: result.tone });
    } catch (err) {
      setOtaFeedback({
        text: err instanceof Error ? err.message : 'Échec de mise à jour de l’application.',
        tone: 'error',
      });
    } finally {
      applyingOtaRef.current = false;
      setApplyingOta(false);
    }
  }, [githubRepo, flushPersistentVault]);

  const installAndroidApk = useCallback(async () => {
    if (applyingOtaRef.current) return;
    applyingOtaRef.current = true;
    setApplyingOta(true);
    setOtaFeedback(null);
    try {
      await flushPersistentVault();
      const info = await fetchGitHubUpdates(githubRepo);
      setGithubUpdateInfo(info);
      const res = await triggerAndroidApkInstall(info);
      setOtaFeedback({ text: res.message, tone: 'success' });
    } catch (err) {
      setOtaFeedback({
        text: err instanceof Error ? err.message : 'Impossible de télécharger ou installer l’APK.',
        tone: 'error',
      });
    } finally {
      applyingOtaRef.current = false;
      setApplyingOta(false);
    }
  }, [githubRepo, flushPersistentVault]);

  useEffect(() => {
    if (!otaAutoCheck) return;
    const timer = setTimeout(() => {
      void (async () => {
        const info = await checkGitHubUpdates(true);
        if (!info) return;

        const capOta = (
          window as unknown as {
            Capacitor?: {
              isNativePlatform?: () => boolean;
              Plugins?: { MediaVolume?: { applyGitHubOta?: unknown } };
            };
          }
        ).Capacitor;
        const canNativeInAppOta = Boolean(
          (window.streamBridgeNative?.isDesktopExe && window.streamBridgeNative.applyGitHubOta) ||
            (capOta?.isNativePlatform?.() && capOta.Plugins?.MediaVolume?.applyGitHubOta)
        );

        if (canNativeInAppOta && info.updateAvailable && info.latestRelease?.otaBundleAsset?.url) {
          try {
            await flushPersistentVault();
            pushToast(
              `Téléchargement et installation interne de ${info.latestRelease.tagName}...`,
              'info'
            );
            const result = await applyInAppOtaUpdate(info);
            setOtaState(result.nextState);
          } catch {
            // Silent background sync retry next launch or manual tap in Settings
          }
          return;
        }

        // Keep syncedVersion honest to the actually running bundle version
        setOtaState((prev) => ({
          ...prev,
          syncedVersion: info.currentVersion || prev.syncedVersion,
        }));
      })();
    }, 1500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addRemoteUrlTrack = useCallback(
    async (input: {
      url: string;
      title: string;
      artist: string;
      album?: string;
      sourceType: AudioSourceType;
      isLive: boolean;
      genre?: string;
      year?: number;
    }) => {
      const cleanUrl = input.url.trim();
      if (!/^https?:\/\/.+/i.test(cleanUrl)) {
        pushToast('Veuillez entrer une URL HTTP ou HTTPS valide.', 'error');
        return null;
      }

      const guessedExt = cleanUrl.split('?')[0].split('.').pop()?.toUpperCase();
      const format =
        guessedExt && guessedExt.length <= 5 && /^[A-Z0-9]+$/.test(guessedExt)
          ? guessedExt
          : input.isLive
          ? 'STREAM'
          : preferredFormat.toUpperCase();

      const durationGuess = input.isLive ? 0 : await probeAudioDuration(cleanUrl);

      const track: Track = {
        id: `${input.sourceType}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: input.title.trim() || 'Flux audio distant',
        artist: input.artist.trim() || 'Source HTTP',
        album: input.album?.trim() || (input.isLive ? 'Radio Live' : 'Flux Web'),
        duration: durationGuess,
        sourceType: input.sourceType,
        streamUrl: cleanUrl,
        format,
        bitrate: input.isLive ? undefined : `${preferredBitrate} kbps`,
        genre: input.genre?.trim() || (input.isLive ? 'Radio Live' : 'Web Stream'),
        year: input.year || new Date().getFullYear(),
        isLive: input.isLive,
        addedAt: Date.now(),
      };

      setTracks((prev) => [track, ...prev]);
      pushToast(`"${track.title}" ajouté à la bibliothèque.`, 'success');
      return track;
    },
    [preferredFormat, preferredBitrate, pushToast]
  );

  const addRadioStation = useCallback(
    (station: RadioStation, autoPlay = false) => {
      const rawUrl = station.url_resolved.trim();
      const playableUrl = getPlayableRadioUrl(rawUrl);
      const existing = tracks.find(
        (t) =>
          t.sourceType === 'radio' &&
          (t.streamUrl === playableUrl ||
            t.streamUrl === rawUrl ||
            extractRawRadioUrl(t.streamUrl) === rawUrl)
      );
      if (existing) {
        if (autoPlay) playTrackInternal(existing);
        else pushToast(`"${station.name}" est déjà dans votre bibliothèque.`, 'info');
        return existing;
      }

      const newTrack: Track = {
        id: `radio-${station.stationuuid}`,
        title: station.name,
        artist: station.country || 'Radio Internet',
        album: station.tags ? station.tags.split(',').slice(0, 2).join(' / ') : 'Radio Internet',
        duration: 0,
        sourceType: 'radio',
        streamUrl: playableUrl,
        artworkUrl:
          station.favicon && station.favicon.startsWith('https://')
            ? station.favicon
            : undefined,
        format: station.codec || 'MP3',
        bitrate: station.bitrate ? `${station.bitrate} kbps` : '128 kbps',
        genre: station.tags ? station.tags.split(',')[0]?.trim() : 'Radio Internet',
        year: new Date().getFullYear(),
        isLive: true,
        addedAt: Date.now(),
      };

      setTracks((prev) =>
        prev.some((t) => t.id === newTrack.id || t.streamUrl === playableUrl)
          ? prev
          : [newTrack, ...prev]
      );
      if (autoPlay) {
        playTrackInternal(newTrack);
      } else {
        pushToast(`"${station.name}" ajouté à vos radios.`, 'success');
      }
      return newTrack;
    },
    [tracks, playTrackInternal, pushToast]
  );

  const removeTrack = useCallback(
    (trackId: string) => {
      void deleteOfflineTrack(trackId);
      setTracks((prev) => prev.filter((t) => t.id !== trackId));
      const changedPlaylists = stateRef.current.playlists
        .filter((playlist) => playlist.trackIds.includes(trackId))
        .map((playlist) => ({
          ...playlist,
          trackIds: playlist.trackIds.filter((id) => id !== trackId),
          updatedAt: Date.now(),
        }));
      const changedById = new Map(changedPlaylists.map((playlist) => [playlist.id, playlist]));
      if (changedById.size > 0) {
        setPlaylists((prev) => prev.map((playlist) => changedById.get(playlist.id) || playlist));
      }
      for (const playlist of changedPlaylists) {
        void syncPlaylistToPlayOnServers(playlist);
      }
      setQueueIds((prev) => prev.filter((id) => id !== trackId));
      setFavoriteIds((prev) => prev.filter((id) => id !== trackId));
      if (currentTrackId === trackId) {
        playbackIntentIdRef.current += 1;
        pendingProxyCheckRef.current = false;
        audioEngine.pause();
        setIsPlaying(false);
        setCurrentTrackId(null);
      }
      pushToast('Titre supprimé de la bibliothèque.', 'info');
    },
    [currentTrackId, pushToast, syncPlaylistToPlayOnServers]
  );

  const clearAllTracks = useCallback(async () => {
    await clearAllOfflineTracks();
    playbackIntentIdRef.current += 1;
    pendingProxyCheckRef.current = false;
    audioEngine.pause();
    setIsPlaying(false);
    setCurrentTrackId(null);
    setCurrentTime(0);
    setDuration(0);
    setTracks([]);
    setQueueIds([]);
    setHistoryIds([]);
    setFavoriteIds([]);
    setRecentIds([]);
    setPlaylists((prev) =>
      prev
        .filter((pl) => !pl.serverId && !pl.sourceProvider)
        .map((pl) => ({ ...pl, trackIds: [] }))
    );
    setServers((prev) =>
      prev.map((s) => ({ ...s, trackCount: 0, playlistCount: 0 }))
    );
    pushToast('Toutes les chansons ont été supprimées.', 'info');
  }, [pushToast]);

  const createPlaylist = useCallback(
    (name: string, description: string, initialTrackId?: string) => {
      const cleanName = name.trim();
      if (!cleanName) return null;
      const now = Date.now();
      const playlist: Playlist = {
        id: `pl-${now}-${Math.random().toString(36).slice(2, 6)}`,
        name: cleanName,
        description: description.trim() || 'Playlist multi-sources',
        trackIds: initialTrackId ? [initialTrackId] : [],
        createdAt: now,
        updatedAt: now,
      };
      setPlaylists((prev) => [playlist, ...prev]);
      void syncPlaylistToPlayOnServers(playlist);
      pushToast(`Playlist "${cleanName}" créée.`, 'success');
      return playlist;
    },
    [pushToast, syncPlaylistToPlayOnServers]
  );

  const deletePlaylist = useCallback(
    (playlistId: string) => {
      const playlist = stateRef.current.playlists.find((item) => item.id === playlistId);
      setPlaylists((prev) => prev.filter((p) => p.id !== playlistId));
      if (playlist) void syncPlaylistToPlayOnServers(playlist, true);
      pushToast('Playlist supprimée.', 'info');
    },
    [pushToast, syncPlaylistToPlayOnServers]
  );

  const reorderPlaylists = useCallback((fromId: string, toId: string) => {
    if (!fromId || !toId || fromId === toId) return;
    setPlaylists((prev) => {
      const fromIndex = prev.findIndex((p) => p.id === fromId);
      const toIndex = prev.findIndex((p) => p.id === toId);
      if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  }, []);

  const addTrackToPlaylist = useCallback(
    (playlistId: string, trackId: string) => {
      const pl = stateRef.current.playlists.find((p) => p.id === playlistId);
      if (!pl) return;
      ensureTrackPersisted(trackId);
      if (pl.trackIds.includes(trackId)) {
        pushToast(`Déjà présent dans "${pl.name}".`, 'info');
        return;
      }
      const updatedPlaylist = {
        ...pl,
        trackIds: [...pl.trackIds, trackId],
        updatedAt: Date.now(),
      };
      setPlaylists((prev) =>
        prev.map((p) =>
          p.id === playlistId
            ? updatedPlaylist
            : p
        )
      );
      void syncPlaylistToPlayOnServers(updatedPlaylist);
      pushToast(`Ajouté à "${pl.name}".`, 'success');
    },
    [ensureTrackPersisted, pushToast, syncPlaylistToPlayOnServers]
  );

  const removeTrackFromPlaylist = useCallback(
    (playlistId: string, trackId: string) => {
      const pl = stateRef.current.playlists.find((p) => p.id === playlistId);
      const tr = stateRef.current.tracks.find((t) => t.id === trackId);
      if (!pl || !pl.trackIds.includes(trackId)) return;
      const updatedPlaylist = {
        ...pl,
        trackIds: pl.trackIds.filter((id) => id !== trackId),
        updatedAt: Date.now(),
      };
      setPlaylists((prev) =>
        prev.map((p) =>
          p.id === playlistId
            ? updatedPlaylist
            : p
        )
      );
      void syncPlaylistToPlayOnServers(updatedPlaylist);
      pushToast(
        tr?.isOffline
          ? `Retiré de "${pl.name}" (cache hors ligne conservé).`
          : `Retiré de "${pl.name}".`,
        'info'
      );
    },
    [pushToast, syncPlaylistToPlayOnServers]
  );

  const updateEqBand = useCallback((index: number, gain: number) => {
    setEqBandsState((prev) =>
      prev.map((band, i) => (i === index ? { ...band, gain } : band))
    );
  }, []);

  const applyEqPreset = useCallback((presetId: string) => {
    const preset = EQ_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setEqBandsState((prev) =>
      prev.map((band, idx) => ({ ...band, gain: preset.gains[idx] ?? 0 }))
    );
    setEqEnabledState(true);
  }, []);

  const toggleEqEnabled = useCallback(() => {
    setEqEnabledState((prev) => !prev);
  }, []);

  const queueTracks = useMemo(
    () =>
      queueIds
        .map((id) => tracksById.get(id) ?? ephemeralTracksRef.current.get(id))
        .filter((t): t is Track => Boolean(t)),
    [queueIds, tracksById]
  );

  // Prewarm active track (after relaunch) and next upcoming track so URLs resolve synchronously
  useEffect(() => {
    if (currentTrack) {
      if (!audioEngine.hasLoadedTrack(currentTrack.id)) {
        audioEngine.prewarmTrack(currentTrack);
        if (
          !currentTrack.isOffline &&
          currentTrack.streamUrl.startsWith('/api/proxy/stream?')
        ) {
          void ensureProxyConnection(currentTrack, servers);
        }
      }
    }

    const nextUpcoming = queueTracks[0];
    if (nextUpcoming) {
      audioEngine.prewarmTrack(nextUpcoming);
      return;
    }
    const pool = getContextPlayableTracks(tracks);
    if (pool.length === 0) return;
    const currIdx = pool.findIndex((t) => t.id === currentTrackId);
    const fallbackNext =
      currIdx >= 0 && currIdx + 1 < pool.length ? pool[currIdx + 1] : pool[0];
    if (fallbackNext && fallbackNext.id !== currentTrackId) {
      audioEngine.prewarmTrack(fallbackNext);
    }
  }, [currentTrack, servers, queueTracks, tracks, currentTrackId, getContextPlayableTracks]);

  // Keep native Android MediaPlaybackService & Web MediaSession in sync
  useEffect(() => {
    syncBackgroundMediaState({
      track: currentTrack,
      isPlaying,
      isBuffering,
      duration,
      currentTime,
    });
  }, [currentTrack, isPlaying, isBuffering, duration, currentTime]);

  const mediaControlRef = useRef({
    playNext,
    playPrevious,
    seekTo,
    togglePlayPause,
    resumeOrLoadTrack,
  });
  mediaControlRef.current = {
    playNext,
    playPrevious,
    seekTo,
    togglePlayPause,
    resumeOrLoadTrack,
  };

  useEffect(() => {
    return registerMediaControlHandlers({
      onPlay: () => {
        audioEngine.unlockFromUserGesture();
        const currId = stateRef.current.currentTrackId;
        const curr = currId
          ? stateRef.current.tracks.find((t) => t.id === currId) ?? null
          : null;
        if (curr && audioEngine.hasLoadedTrack(curr.id)) {
          void audioEngine.playIfPaused().then((ok) => {
            if (!ok) {
              mediaControlRef.current.resumeOrLoadTrack(
                curr,
                Math.max(currentTimeRef.current || 0, audioEngine.getResumePositionSec())
              );
            }
          });
        } else {
          void mediaControlRef.current.togglePlayPause();
        }
      },
      onPause: () => {
        playbackIntentIdRef.current += 1;
        pendingProxyCheckRef.current = false;
        audioEngine.pause();
      },
      onNext: () => {
        mediaControlRef.current.playNext();
      },
      onPrevious: () => {
        mediaControlRef.current.playPrevious();
      },
      onSeekTo: (seconds) => {
        mediaControlRef.current.seekTo(seconds);
      },
    });
  }, []);

  const recentTracks = useMemo(
    () =>
      recentIds
        .map((id) => tracksById.get(id))
        .filter((t): t is Track => Boolean(t)),
    [recentIds, tracksById]
  );

  const offlineTracks = useMemo(
    () => tracks.filter((t) => t.isOffline),
    [tracks]
  );

  const offlineTotalBytes = useMemo(
    () =>
      offlineTracks.reduce(
        (acc, t) => acc + (t.offlineSizeBytes || t.fileSize || 0),
        0
      ),
    [offlineTracks]
  );

  return {
    tracks,
    playlists,
    servers,
    favoriteIds,
    recentTracks,
    queueTracks,
    offlineTracks,
    offlineTotalBytes,
    downloadingIds,
    syncingServerIds,
    preferredFormat,
    preferredBitrate,
    cacheOptions,
    homeSettings,
    lyricsAutoScroll,
    lyricsScrollSpeed,
    currentTrack,
    isPlaying,
    isBuffering,
    currentTime,
    duration,
    volume,
    isMuted,
    shuffle,
    repeatMode,
    playbackRate,
    eqActive,
    eqBands,
    eqEnabled,
    sleepTimerMinutes,
    sleepRemainingSec,
    toasts,
    githubRepo,
    otaAutoCheck,
    otaState,
    githubUpdateInfo,
    checkingOta,
    applyingOta,
    otaFeedback,
    setPreferredFormat,
    setPreferredBitrate,
    setCacheOptions,
    setHomeSettings,
    setLyricsAutoScroll,
    setLyricsScrollSpeed,
    setGithubRepo,
    setOtaAutoCheck,
    dismissToast,
    playTrack,
    registerDiscoveredTracks,
    shufflePlayTracks,
    togglePlayPause,
    playNext,
    playPrevious,
    seekTo,
    setVolume,
    toggleMute,
    setShuffle,
    toggleShuffle,
    cycleRepeat,
    setPlaybackRate,
    toggleFavorite,
    addToQueue,
    removeFromQueue,
    clearQueue,
    importLocalFiles,
    downloadTrackOffline,
    batchDownloadOffline,
    cancelBatchDownload,
    offlineTransferProgress,
    batchRemoveOffline,
    removeTrackOffline,
    downloadPlaylistOffline,
    downloadServerOffline,
    clearOfflineCache,
    updateTrackLyrics,
    fetchTrackLyrics,
    registerSyncedServer,
    resyncServer,
    refreshServerMetadata: useCallback(
      (serverId: string) => resyncServer(serverId, { forceMetadataRefresh: true }),
      [resyncServer]
    ),
    removeServer,
    importPlaylistContent,
    importPlaylistFile,
    exportPlaylistAsFile,
    pushPlaylistToConnectedServer,
    checkGitHubUpdates,
    applyGitHubOta,
    installAndroidApk,
    addRemoteUrlTrack,
    addRadioStation,
    removeTrack,
    clearAllTracks,
    createPlaylist,
    deletePlaylist,
    reorderPlaylists,
    addTrackToPlaylist,
    removeTrackFromPlaylist,
    updateEqBand,
    applyEqPreset,
    toggleEqEnabled,
    setSleepTimer,
  };
}
