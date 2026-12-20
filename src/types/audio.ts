export type AudioSourceType =
  | 'library'
  | 'local'
  | 'url'
  | 'radio'
  | 'plex'
  | 'kodi'
  | 'amazon'
  | 'subsonic'
  | 'playon';

export type AudioQualityFormat = 'mp3' | 'wav' | 'mp4';

export type AudioBitrate = 320 | 256 | 192 | 128;

export type RepeatMode = 'off' | 'all' | 'one';

export type NavSection =
  | 'home'
  | 'search'
  | 'library'
  | 'servers'
  | 'radio'
  | 'playlists'
  | 'equalizer'
  | 'settings';

export type ServerProviderId =
  | 'local'
  | 'plex'
  | 'kodi'
  | 'amazon'
  | 'subsonic'
  | 'jellyfin'
  | 'emby'
  | 'playon'
  | 'url'
  | 'radio';

export interface ServerSyncConfig {
  authToken?: string;
  clientId?: string;
  username?: string;
  password?: string;
  token?: string;
  serverUrl?: string;
  selectedSectionKeys?: string[];
  selectedFolders?: Array<{ key: string; title: string }>;
  selectedPlaylistKeys?: string[];
  importPlaylists?: boolean;
  explicitNoMusicLibrary?: boolean;
}

export interface ServerConnection {
  id: string;
  connectionId?: string;
  provider: 'plex' | 'kodi' | 'amazon' | 'subsonic' | 'playon';
  name: string;
  serverUrl: string;
  connectedAt: number;
  lastSyncedAt: number;
  trackCount: number;
  playlistCount: number;
  status: 'connected' | 'error';
  connectionMode: 'proxy' | 'browser';
  preferredFormat: AudioQualityFormat;
  preferredBitrate: AudioBitrate;
  syncConfig?: ServerSyncConfig;
}

export interface CacheOptions {
  cacheAudio: boolean;
  cacheLyrics: boolean;
  cacheArtwork: boolean;
  enforce320Kbps: boolean;
}

export interface HomeDisplaySettings {
  showQuickTiles: boolean;
  showGenres: boolean;
  showPlaylists: boolean;
  showRecentlyPlayed: boolean;
  showRecentlyAdded?: boolean;
  showDiscoverArtists?: boolean;
  showServers: boolean;
  showLibrary: boolean;
}

export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number; // seconds, 0 for live streams
  sourceType: AudioSourceType;
  streamUrl: string;
  artworkUrl?: string;
  format?: string;
  bitrate?: string;
  genre?: string;
  genres?: string[];
  year?: number;
  lyrics?: string;
  addedAt: number;
  addedAtFromServer?: boolean;
  isLive?: boolean;
  fileSize?: number;
  synthPreset?: 'drift' | 'nordic' | 'session' | 'pulse';
  needsRelink?: boolean;
  isOffline?: boolean;
  offlineSizeBytes?: number;
  hasCachedLyrics?: boolean;
  hasCachedArtwork?: boolean;
  serverName?: string;
  serverId?: string;
  externalId?: string;
}

export interface Playlist {
  id: string;
  name: string;
  description: string;
  trackIds: string[];
  createdAt: number;
  updatedAt: number;
  sourceProvider?: AudioSourceType;
  serverId?: string;
  artworkUrl?: string;
}

export interface EqBand {
  frequency: number;
  label: string;
  type: BiquadFilterType;
  gain: number; // -12 to +12 dB
}

export interface EqPreset {
  id: string;
  name: string;
  gains: [number, number, number, number, number];
}

export interface RadioStation {
  stationuuid: string;
  name: string;
  url_resolved: string;
  country: string;
  countrycode?: string;
  state?: string;
  language?: string;
  tags: string;
  codec: string;
  bitrate: number;
  votes?: number;
  favicon?: string;
}

export interface RadioCountry {
  name: string;
  iso_3166_1: string;
  stationcount: number;
}

export interface ToastMessage {
  id: string;
  text: string;
  tone: 'info' | 'success' | 'error';
}

export interface GitHubReleaseAsset {
  name: string;
  url: string;
  size: number;
}

export interface GitHubUpdateInfo {
  repo: string;
  currentVersion: string;
  currentBuildId: string;
  checkedAt: number;
  updateAvailable: boolean;
  apkVersionCode?: number | null;
  remoteBuildNumber?: number | null;
  apkUpdateAvailable?: boolean;
  repoUrl: string;
  releasesUrl: string;
  latestRelease: {
    tagName: string;
    name: string;
    publishedAt: string;
    notes: string;
    htmlUrl: string;
    apkAsset: GitHubReleaseAsset | null;
    exeAsset: GitHubReleaseAsset | null;
    otaBundleAsset: GitHubReleaseAsset | null;
  } | null;
  latestCommit: {
    sha: string;
    shortSha: string;
    message: string;
    date: string;
    htmlUrl: string;
  } | null;
}

export interface GitHubOtaState {
  syncedVersion: string;
  syncedSha: string | null;
  lastSyncedAt: number | null;
}

export interface OfflineTransferProgress {
  active: boolean;
  completed: number;
  total: number;
  ok: number;
  failed: number;
  retrying: boolean;
  currentTitle: string;
  bytesPerSec: number;
  etaSeconds: number | null;
  startedAt: number;
}
