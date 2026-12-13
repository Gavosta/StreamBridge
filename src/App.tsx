import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Play,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { HomeView } from './components/HomeView';
import { OfflineBanner } from './components/PWAControls';
import { PlayerBar } from './components/PlayerBar';
import { Sidebar } from './components/Sidebar';
import { TrackList } from './components/TrackList';
import { useStreamBridge } from './hooks/useStreamBridge';
import {
  AudioBitrate,
  AudioQualityFormat,
  NavSection,
  RadioStation,
  ServerProviderId,
  StreamBridgeUsageMetrics,
  SysNestUsageConfig,
  Track,
} from './types/audio';

const SYSNEST_USAGE_CONFIG_KEY = 'streambridge_sysnest_usage_v1';

function readSysNestUsageConfig(): SysNestUsageConfig | null {
  try {
    const raw = localStorage.getItem(SYSNEST_USAGE_CONFIG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SysNestUsageConfig>;
    if (typeof parsed.baseUrl !== 'string' || typeof parsed.token !== 'string') return null;
    return { baseUrl: parsed.baseUrl, token: parsed.token };
  } catch {
    return null;
  }
}

const SearchView = lazy(() =>
  import('./components/SearchView').then((m) => ({ default: m.SearchView }))
);
const ServersView = lazy(() =>
  import('./components/ServersView').then((m) => ({ default: m.ServersView }))
);
const RadioBrowserView = lazy(() =>
  import('./components/RadioBrowserView').then((m) => ({ default: m.RadioBrowserView }))
);
const EqualizerView = lazy(() =>
  import('./components/EqualizerView').then((m) => ({ default: m.EqualizerView }))
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const AddProviderSheet = lazy(() =>
  import('./components/AddProviderSheet').then((m) => ({ default: m.AddProviderSheet }))
);
const NowPlayingSheet = lazy(() =>
  import('./components/NowPlayingSheet').then((m) => ({ default: m.NowPlayingSheet }))
);
const PlaylistModal = lazy(() =>
  import('./components/PlaylistModal').then((m) => ({ default: m.PlaylistModal }))
);
const PlaylistTransferModal = lazy(() =>
  import('./components/PlaylistTransferModal').then((m) => ({
    default: m.PlaylistTransferModal,
  }))
);
const QueueDrawer = lazy(() =>
  import('./components/QueueDrawer').then((m) => ({ default: m.QueueDrawer }))
);

function ViewFallback() {
  return (
    <div className="py-16 flex items-center justify-center">
      <div className="w-6 h-6 rounded-full border-2 border-amber-500/30 border-t-amber-400 animate-spin" />
    </div>
  );
}

export function App() {
  const player = useStreamBridge();
  const [sysNestUsageConfig, setSysNestUsageConfig] = useState<SysNestUsageConfig | null>(
    readSysNestUsageConfig
  );
  const [sysNestUsageStatus, setSysNestUsageStatus] = useState('Non connecté à SysNest.');
  const appStartedAt = useRef(Date.now());

  const [activeSection, setActiveSection] = useState<NavSection>('home');
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [pendingSearchGenre, setPendingSearchGenre] = useState<string | null>(null);

  const [isProviderSheetOpen, setIsProviderSheetOpen] = useState(false);
  const [initialProvider, setInitialProvider] = useState<ServerProviderId | null>(null);
  const [isPlaylistModalOpen, setIsPlaylistModalOpen] = useState(false);
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [transferModalTab, setTransferModalTab] = useState<'push' | 'export' | 'import'>('push');
  const [isQueueOpen, setIsQueueOpen] = useState(false);
  const [isNowPlayingOpen, setIsNowPlayingOpen] = useState(false);
  const [windowDragActive, setWindowDragActive] = useState(false);
  const [libraryAlphabetSort, setLibraryAlphabetSort] = useState<'title' | 'artist'>('title');
  const [playingPlaylistId, setPlayingPlaylistId] = useState<string | null>(null);

  const mainScrollRef = useRef<HTMLElement | null>(null);
  const relinkInputRef = useRef<HTMLInputElement | null>(null);
  const navHistoryRef = useRef<Array<{ section: NavSection; playlistId: string | null }>>([]);
  const navStateRef = useRef({ activeSection, selectedPlaylistId });
  navStateRef.current = { activeSection, selectedPlaylistId };
  const ignorePopStateCountRef = useRef(0);
  const playerRef = useRef(player);
  playerRef.current = player;

  const providerCount = new Set(player.servers.map((server) => server.provider)).size;
  const sysNestUsageMetrics: StreamBridgeUsageMetrics = {
    trackCount: player.tracks.length,
    playlistCount: player.playlists.length,
    providerCount,
    isPlaying: player.isPlaying,
    uptimeSec: Math.max(0, Math.floor((Date.now() - appStartedAt.current) / 1000)),
  };

  const saveSysNestUsageConfig = (config: SysNestUsageConfig | null) => {
    try {
      if (config) {
        localStorage.setItem(SYSNEST_USAGE_CONFIG_KEY, JSON.stringify(config));
        setSysNestUsageConfig(config);
        setSysNestUsageStatus('Connexion enregistrée; envoi des métriques en cours.');
      } else {
        localStorage.removeItem(SYSNEST_USAGE_CONFIG_KEY);
        setSysNestUsageConfig(null);
        setSysNestUsageStatus('Connexion SysNest supprimée.');
      }
    } catch (error) {
      setSysNestUsageStatus(error instanceof Error ? error.message : 'Impossible d’enregistrer la connexion SysNest.');
    }
  };

  useEffect(() => {
    if (!sysNestUsageConfig) return;
    let cancelled = false;
    const reportUsage = async () => {
      try {
        const response = await fetch(
          `${sysNestUsageConfig.baseUrl.replace(/\/+$/, '')}/api/integrations/streambridge/usage`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${sysNestUsageConfig.token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              ...sysNestUsageMetrics,
              uptimeSec: Math.max(0, Math.floor((Date.now() - appStartedAt.current) / 1000)),
            }),
          }
        );
        const result = await response.json() as { error?: string };
        if (!response.ok) throw new Error(result.error || `Erreur HTTP ${response.status}`);
        if (!cancelled) setSysNestUsageStatus(`Métriques envoyées à ${new Date().toLocaleTimeString()}.`);
      } catch (error) {
        if (!cancelled) {
          setSysNestUsageStatus(error instanceof Error ? `Échec de l’envoi : ${error.message}` : 'Échec de l’envoi des métriques.');
        }
      }
    };
    void reportUsage();
    const timer = window.setInterval(() => void reportUsage(), 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [
    sysNestUsageConfig,
    player.tracks.length,
    player.playlists.length,
    providerCount,
    player.isPlaying,
    player.currentTrack?.id,
  ]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }

      const p = playerRef.current;
      if (e.code === 'Space') {
        e.preventDefault();
        void p.togglePlayPause();
      } else if (e.code === 'KeyM') {
        p.toggleMute();
      } else if (e.code === 'ArrowRight' && p.currentTrack && !p.currentTrack.isLive) {
        p.seekTo(Math.min(p.duration, p.currentTime + 5));
      } else if (e.code === 'ArrowLeft' && p.currentTrack && !p.currentTrack.isLive) {
        p.seekTo(Math.max(0, p.currentTime - 5));
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const tracksById = useMemo(
    () => new Map(player.tracks.map((t) => [t.id, t])),
    [player.tracks]
  );

  const favoriteIdSet = useMemo(
    () => new Set(player.favoriteIds),
    [player.favoriteIds]
  );

  const filteredLibraryTracks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return player.tracks;
    return player.tracks.filter(
      (track) =>
        (track.title || '').toLowerCase().includes(q) ||
        (track.artist || '').toLowerCase().includes(q) ||
        (track.album || '').toLowerCase().includes(q) ||
        (track.genre && track.genre.toLowerCase().includes(q)) ||
        (track.year && String(track.year).includes(q))
    );
  }, [player.tracks, searchQuery]);

  const activePlaylist = useMemo(
    () => player.playlists.find((p) => p.id === selectedPlaylistId) ?? null,
    [player.playlists, selectedPlaylistId]
  );

  const playlistTracks = useMemo(() => {
    if (selectedPlaylistId === 'favorites') {
      return player.tracks.filter((t) => favoriteIdSet.has(t.id));
    }
    if (selectedPlaylistId === 'offline') {
      return player.offlineTracks;
    }
    if (!activePlaylist || !Array.isArray(activePlaylist.trackIds)) return [];
    return activePlaylist.trackIds
      .map((id) => tracksById.get(id))
      .filter((t): t is Track => Boolean(t));
  }, [selectedPlaylistId, activePlaylist, player.tracks, favoriteIdSet, player.offlineTracks, tracksById]);

  const syncPopHistoryIfState = useCallback((stateKey: 'sbNav' | 'sbOverlay') => {
    if (typeof window === 'undefined' || !window.history) return;
    const st = window.history.state as Record<string, unknown> | null;
    if (st && st[stateKey]) {
      ignorePopStateCountRef.current += 1;
      window.history.back();
    }
  }, []);

  const handleSelectSection = useCallback(
    (section: NavSection, playlistId?: string | null) => {
      const nextPlaylistId = playlistId ?? null;
      const cur = navStateRef.current;
      if (cur.activeSection !== section || cur.selectedPlaylistId !== nextPlaylistId) {
        navHistoryRef.current = [
          ...navHistoryRef.current.slice(-24),
          { section: cur.activeSection, playlistId: cur.selectedPlaylistId },
        ];
        if (typeof window !== 'undefined' && window.history?.pushState) {
          window.history.pushState({ sbNav: true }, '');
        }
      }
      setActiveSection(section);
      setSelectedPlaylistId(nextPlaylistId);
    },
    []
  );

  const handleGoBack = useCallback(
    (fromPopState = false) => {
      if (isPlaylistModalOpen) {
        setIsPlaylistModalOpen(false);
        if (!fromPopState) syncPopHistoryIfState('sbOverlay');
        return true;
      }
      if (transferModalOpen) {
        setTransferModalOpen(false);
        if (!fromPopState) syncPopHistoryIfState('sbOverlay');
        return true;
      }
      if (isProviderSheetOpen) {
        setIsProviderSheetOpen(false);
        if (!fromPopState) syncPopHistoryIfState('sbOverlay');
        return true;
      }
      if (isQueueOpen) {
        setIsQueueOpen(false);
        if (!fromPopState) syncPopHistoryIfState('sbOverlay');
        return true;
      }
      if (isNowPlayingOpen) {
        setIsNowPlayingOpen(false);
        if (!fromPopState) syncPopHistoryIfState('sbOverlay');
        return true;
      }
      const prev = navHistoryRef.current.pop();
      if (prev) {
        setActiveSection(prev.section);
        setSelectedPlaylistId(prev.playlistId);
        if (!fromPopState) syncPopHistoryIfState('sbNav');
        return true;
      }
      if (
        navStateRef.current.activeSection !== 'home' ||
        navStateRef.current.selectedPlaylistId !== null
      ) {
        setActiveSection('home');
        setSelectedPlaylistId(null);
        return true;
      }
      return false;
    },
    [
      isPlaylistModalOpen,
      transferModalOpen,
      isProviderSheetOpen,
      isQueueOpen,
      isNowPlayingOpen,
      syncPopHistoryIfState,
    ]
  );

  const handleGoBackRef = useRef(handleGoBack);
  handleGoBackRef.current = handleGoBack;

  useEffect(() => {
    const win = window as unknown as {
      __streamBridgeHandleBack?: () => boolean;
    };
    win.__streamBridgeHandleBack = () => handleGoBackRef.current(false);

    const onPopState = () => {
      if (ignorePopStateCountRef.current > 0) {
        ignorePopStateCountRef.current -= 1;
        return;
      }
      handleGoBackRef.current(true);
    };

    window.addEventListener('popstate', onPopState);
    return () => {
      if (win.__streamBridgeHandleBack) {
        delete win.__streamBridgeHandleBack;
      }
      window.removeEventListener('popstate', onPopState);
    };
  }, []);

  const pushOverlayHistory = useCallback(() => {
    if (typeof window !== 'undefined' && window.history?.pushState) {
      window.history.pushState({ sbOverlay: true }, '');
    }
  }, []);

  const openProviderSheet = useCallback(
    (provider?: ServerProviderId) => {
      setInitialProvider(provider ?? null);
      if (!isProviderSheetOpen) pushOverlayHistory();
      setIsProviderSheetOpen(true);
    },
    [isProviderSheetOpen, pushOverlayHistory]
  );

  const openTransferModal = useCallback(
    (tab: 'push' | 'export' | 'import' = 'push') => {
      setTransferModalTab(tab);
      if (!transferModalOpen) pushOverlayHistory();
      setTransferModalOpen(true);
    },
    [transferModalOpen, pushOverlayHistory]
  );

  const handleOpenAddProviderDefault = useCallback(
    () => openProviderSheet(),
    [openProviderSheet]
  );

  const handleOpenCreatePlaylist = useCallback(() => {
    if (!isPlaylistModalOpen) pushOverlayHistory();
    setIsPlaylistModalOpen(true);
  }, [isPlaylistModalOpen, pushOverlayHistory]);
  const handleRelinkFiles = useCallback(() => relinkInputRef.current?.click(), []);
  const handleConsumeInitialGenre = useCallback(() => setPendingSearchGenre(null), []);
  const handleOpenNowPlaying = useCallback(() => {
    if (!isNowPlayingOpen) pushOverlayHistory();
    setIsNowPlayingOpen(true);
  }, [isNowPlayingOpen, pushOverlayHistory]);
  const handleCloseNowPlaying = useCallback(() => {
    setIsNowPlayingOpen(false);
    syncPopHistoryIfState('sbOverlay');
  }, [syncPopHistoryIfState]);
  const handleOpenQueue = useCallback(() => {
    if (!isQueueOpen) pushOverlayHistory();
    setIsQueueOpen(true);
  }, [isQueueOpen, pushOverlayHistory]);
  const handleCloseQueue = useCallback(() => {
    setIsQueueOpen(false);
    syncPopHistoryIfState('sbOverlay');
  }, [syncPopHistoryIfState]);
  const handleToggleQueue = useCallback(() => {
    setIsQueueOpen((o) => {
      if (!o) {
        pushOverlayHistory();
        return true;
      }
      syncPopHistoryIfState('sbOverlay');
      return false;
    });
  }, [pushOverlayHistory, syncPopHistoryIfState]);
  const handleOpenEqualizer = useCallback(() => handleSelectSection('equalizer'), [handleSelectSection]);

  const handleChangeQuality = useCallback(
    (fmt: AudioQualityFormat, rate: AudioBitrate) => {
      playerRef.current.setPreferredFormat(fmt);
      playerRef.current.setPreferredBitrate(rate);
    },
    []
  );

  const handleTogglePlayPause = useCallback(() => {
    void playerRef.current.togglePlayPause();
  }, []);

  const handleDownloadOffline = useCallback((tr: Track) => {
    void playerRef.current.downloadTrackOffline(tr);
  }, []);

  const handleRemoveOffline = useCallback((id: string) => {
    void playerRef.current.removeTrackOffline(id);
  }, []);

  const handleBatchDownloadOffline = useCallback((ids: string[]) => {
    void playerRef.current.batchDownloadOffline(ids);
  }, []);

  const handleBatchRemoveOffline = useCallback((ids: string[]) => {
    void playerRef.current.batchRemoveOffline(ids);
  }, []);

  const handleDownloadPlaylistOffline = useCallback((id: string) => {
    void playerRef.current.downloadPlaylistOffline(id);
  }, []);

  const handleDownloadServerOffline = useCallback((id: string) => {
    void playerRef.current.downloadServerOffline(id);
  }, []);

  const handleClearOfflineCache = useCallback(() => {
    void playerRef.current.clearOfflineCache();
  }, []);

  const handleToggleFavoriteCurrent = useCallback(() => {
    const curr = playerRef.current.currentTrack;
    if (curr) playerRef.current.toggleFavorite(curr.id);
  }, []);

  const handleToggleShuffle = useCallback(() => {
    playerRef.current.toggleShuffle();
  }, []);

  const handleCheckUpdates = useCallback(() => {
    void playerRef.current.checkGitHubUpdates(true);
  }, []);

  const handleApplyUpdate = useCallback(() => {
    void playerRef.current.applyGitHubOta();
  }, []);

  const handleInstallApk = useCallback(() => {
    void playerRef.current.installAndroidApk();
  }, []);

  const handlePlayStation = useCallback((station: RadioStation) => {
    playerRef.current.addRadioStation(station, true);
  }, []);

  const handleSaveStation = useCallback((station: RadioStation) => {
    playerRef.current.addRadioStation(station, false);
  }, []);

  const isCurrentFavorite = player.currentTrack
    ? favoriteIdSet.has(player.currentTrack.id)
    : false;

  const handlePlayFromNonPlaylist = useCallback(
    (
      track: Track,
      contextTracks?: Track[],
      options?: { respectShuffle?: boolean; playlistId?: string }
    ) => {
      setPlayingPlaylistId(options?.playlistId ?? null);
      playerRef.current.playTrack(track, contextTracks, options);
    },
    []
  );

  const handleShuffleFromNonPlaylist = useCallback((contextTracks: Track[]) => {
    setPlayingPlaylistId(null);
    playerRef.current.shufflePlayTracks(contextTracks);
  }, []);

  const handleShufflePlaylistFromHome = useCallback(
    (contextTracks: Track[], playlistId?: string) => {
      setPlayingPlaylistId(playlistId ?? null);
      playerRef.current.shufflePlayTracks(contextTracks);
    },
    []
  );

  const handleShuffleFromPlaylist = useCallback(
    (contextTracks: Track[]) => {
      const pid =
        selectedPlaylistId &&
        selectedPlaylistId !== 'favorites' &&
        selectedPlaylistId !== 'offline'
          ? selectedPlaylistId
          : null;
      setPlayingPlaylistId(pid);
      playerRef.current.shufflePlayTracks(contextTracks);
    },
    [selectedPlaylistId]
  );

  const handlePlayFromPlaylist = useCallback(
    (track: Track, contextTracks?: Track[], options?: { respectShuffle?: boolean }) => {
      const pid =
        selectedPlaylistId &&
        selectedPlaylistId !== 'favorites' &&
        selectedPlaylistId !== 'offline'
          ? selectedPlaylistId
          : null;
      setPlayingPlaylistId(pid);
      playerRef.current.playTrack(track, contextTracks, options);
    },
    [selectedPlaylistId]
  );

  const activePlaylistForNowPlaying =
    playingPlaylistId ||
    (activeSection === 'playlists' &&
    selectedPlaylistId &&
    selectedPlaylistId !== 'favorites' &&
    selectedPlaylistId !== 'offline'
      ? selectedPlaylistId
      : null);

  return (
    <div
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setWindowDragActive(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) {
          setWindowDragActive(false);
        }
      }}
      onDrop={(e) => {
        if (e.dataTransfer.files?.length) {
          e.preventDefault();
          setWindowDragActive(false);
          void player.importLocalFiles(e.dataTransfer.files);
        }
      }}
      className="min-h-screen h-screen flex flex-col lg:flex-row bg-[#090A0D] text-zinc-100 overflow-hidden"
    >
      <input
        ref={relinkInputRef}
        type="file"
        multiple
        accept="audio/*,video/mp4,.mp3,.wav,.mp4,.m4a,.flac,.ogg,.aac"
        onChange={(e) => {
          if (e.target.files?.length) {
            void player.importLocalFiles(e.target.files);
            e.target.value = '';
          }
        }}
        className="hidden"
      />

      {windowDragActive && (
        <div
          onDragLeave={() => setWindowDragActive(false)}
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-6 pointer-events-none"
        >
          <div className="border-2 border-dashed border-amber-400 rounded-3xl px-12 py-10 text-center bg-[#12151C]/90">
            <Upload className="w-10 h-10 text-amber-400 mx-auto mb-3" />
            <p className="font-display text-lg font-semibold text-zinc-100">
              Déposez vos fichiers audio
            </p>
            <p className="text-sm text-zinc-400 mt-1">
              MP3, WAV, MP4, M4A, FLAC et OGG seront enregistrés hors ligne dans StreamBridge.
            </p>
          </div>
        </div>
      )}

      <Sidebar
        activeSection={activeSection}
        selectedPlaylistId={selectedPlaylistId}
        playlists={player.playlists}
        favoriteCount={player.favoriteIds.length}
        offlineCount={player.offlineTracks.length}
        totalTracks={player.tracks.length}
        onSelectSection={handleSelectSection}
        onOpenCreatePlaylist={handleOpenCreatePlaylist}
      />

      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden pt-[var(--safe-top)] lg:pt-0">
        <OfflineBanner offlineCount={player.offlineTracks.length} />

        {/* Streamlined Desktop Header Bar (no File tab, single focal CTA) */}
        <header className="hidden lg:flex h-16 shrink-0 px-8 border-b border-white/8 bg-[#090A0D]/90 backdrop-blur-md items-center justify-between gap-4">
          <div className="flex items-center flex-1 max-w-md relative">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (activeSection !== 'library') {
                  handleSelectSection('library', null);
                }
              }}
              placeholder="Rechercher titres, artistes, genres, année..."
              className="w-full pl-10 pr-8 py-2 rounded-xl bg-[#13161D] border border-white/10 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                aria-label="Effacer la recherche"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <button
            onClick={handleOpenAddProviderDefault}
            className="min-h-[38px] px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-sm flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Ajouter un fournisseur</span>
          </button>
        </header>

        {/* Scrollable Content Viewport */}
        <main
          ref={mainScrollRef}
          className={
            activeSection === 'library'
              ? 'flex-1 overflow-hidden flex flex-col px-3.5 sm:px-8 pt-3.5 sm:pt-5 pb-[calc(114px+var(--safe-bottom))] lg:pb-24'
              : 'flex-1 overflow-y-auto px-4 sm:px-8 pt-4 sm:pt-6 pb-[calc(8.5rem+var(--safe-bottom))] lg:pb-28'
          }
        >
          <div
            className={
              activeSection === 'library'
                ? 'w-full max-w-6xl mx-auto flex-1 min-h-0 flex flex-col'
                : 'max-w-6xl mx-auto'
            }
          >
            {activeSection === 'home' && (
              <HomeView
                tracks={player.tracks}
                playlists={player.playlists}
                servers={player.servers}
                favoriteIds={player.favoriteIds}
                recentTracks={player.recentTracks}
                offlineTracks={player.offlineTracks}
                offlineTotalBytes={player.offlineTotalBytes}
                currentTrack={player.currentTrack}
                isPlaying={player.isPlaying}
                preferredFormat={player.preferredFormat}
                preferredBitrate={player.preferredBitrate}
                homeSettings={player.homeSettings}
                onChangeQuality={handleChangeQuality}
                onSelectSection={handleSelectSection}
                onPlayTrack={handlePlayFromNonPlaylist}
                onTogglePlayPause={handleTogglePlayPause}
                onDownloadPlaylistOffline={handleDownloadPlaylistOffline}
                onShufflePlaylist={handleShufflePlaylistFromHome}
                onReorderPlaylists={player.reorderPlaylists}
              />
            )}

            {activeSection === 'search' && (
              <Suspense fallback={<ViewFallback />}>
                <SearchView
                  tracks={player.tracks}
                  playlists={player.playlists}
                  favoriteIds={player.favoriteIds}
                  downloadingIds={player.downloadingIds}
                  currentTrack={player.currentTrack}
                  isPlaying={player.isPlaying}
                  initialGenre={pendingSearchGenre}
                  onConsumeInitialGenre={handleConsumeInitialGenre}
                  onPlayTrack={handlePlayFromNonPlaylist}
                  onShufflePlay={handleShuffleFromNonPlaylist}
                  onTogglePlayPause={handleTogglePlayPause}
                  onToggleFavorite={player.toggleFavorite}
                  onAddToQueue={player.addToQueue}
                  onAddTrackToPlaylist={player.addTrackToPlaylist}
                  onDeleteTrack={player.removeTrack}
                  onDownloadOffline={handleDownloadOffline}
                  onRemoveOffline={handleRemoveOffline}
                  onBatchDownloadOffline={handleBatchDownloadOffline}
                  onBatchRemoveOffline={handleBatchRemoveOffline}
                  onSelectSection={handleSelectSection}
                  onOpenAddProvider={handleOpenAddProviderDefault}
                  onRelinkFiles={handleRelinkFiles}
                />
              </Suspense>
            )}

            {activeSection === 'library' && (
              <div className="flex-1 min-h-0 flex flex-col gap-3">
                <div className="shrink-0 flex flex-wrap items-center justify-between gap-2.5">
                  <div>
                    <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white leading-tight">
                      Bibliothèque
                    </h1>
                    <p className="text-xs sm:text-sm text-zinc-400 mt-0.5">
                      {player.tracks.length} titres · {player.offlineTracks.length} hors ligne
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={handleOpenCreatePlaylist}
                      className="px-3 py-2 rounded-xl bg-white/8 hover:bg-white/14 text-xs font-semibold text-white whitespace-nowrap transition-colors"
                    >
                      + Playlist
                    </button>
                    <button
                      onClick={handleOpenAddProviderDefault}
                      className="lg:hidden px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold whitespace-nowrap transition-colors"
                    >
                      + Fournisseur
                    </button>
                  </div>
                </div>

                <TrackList
                  tracks={filteredLibraryTracks}
                  currentTrackId={player.currentTrack?.id ?? null}
                  isPlaying={player.isPlaying}
                  favoriteIds={player.favoriteIds}
                  playlists={player.playlists}
                  downloadingIds={player.downloadingIds}
                  emptyTitle="Aucune source audio correspondante"
                  emptySubtitle="Importez des fichiers locaux MP3 / WAV / MP4 ou connectez Plex, Kodi ou Amazon Music."
                  groupByAlphabet={libraryAlphabetSort}
                  onChangeAlphabetSort={setLibraryAlphabetSort}
                  scrollContainerRef={mainScrollRef}
                  constrainedScroll
                  onPlayTrack={handlePlayFromNonPlaylist}
                  onShufflePlay={handleShuffleFromNonPlaylist}
                  onTogglePlayPause={handleTogglePlayPause}
                  onToggleFavorite={player.toggleFavorite}
                  onAddToQueue={player.addToQueue}
                  onAddTrackToPlaylist={player.addTrackToPlaylist}
                  onDeleteTrack={player.removeTrack}
                  onDownloadOffline={handleDownloadOffline}
                  onRemoveOffline={handleRemoveOffline}
                  onBatchDownloadOffline={handleBatchDownloadOffline}
                  onBatchRemoveOffline={handleBatchRemoveOffline}
                  onRelinkFiles={handleRelinkFiles}
                  onOpenAddSource={handleOpenAddProviderDefault}
                />
              </div>
            )}

            {activeSection === 'servers' && (
              <Suspense fallback={<ViewFallback />}>
                <ServersView
                  servers={player.servers}
                  tracks={player.tracks}
                  playlists={player.playlists}
                  offlineTracks={player.offlineTracks}
                  offlineTotalBytes={player.offlineTotalBytes}
                  preferredFormat={player.preferredFormat}
                  preferredBitrate={player.preferredBitrate}
                  syncingServerIds={player.syncingServerIds}
                  onChangeQuality={handleChangeQuality}
                  onOpenAddProvider={openProviderSheet}
                  onOpenPlaylistTransfer={openTransferModal}
                  onResyncServer={player.resyncServer}
                  onRemoveServer={player.removeServer}
                  onBatchDownloadOffline={handleBatchDownloadOffline}
                  onDownloadServerOffline={handleDownloadServerOffline}
                  onClearOfflineCache={handleClearOfflineCache}
                />
              </Suspense>
            )}

            {activeSection === 'radio' && (
              <Suspense fallback={<ViewFallback />}>
                <RadioBrowserView
                  savedTracks={player.tracks}
                  currentTrack={player.currentTrack}
                  isPlaying={player.isPlaying}
                  onPlayStation={handlePlayStation}
                  onSaveStation={handleSaveStation}
                />
              </Suspense>
            )}

            {activeSection === 'equalizer' && (
              <Suspense fallback={<ViewFallback />}>
                <EqualizerView
                  bands={player.eqBands}
                  eqEnabled={player.eqEnabled}
                  eqActive={player.eqActive}
                  isPlaying={player.isPlaying}
                  currentTrack={player.currentTrack}
                  playbackRate={player.playbackRate}
                  sleepTimerMinutes={player.sleepTimerMinutes}
                  sleepRemainingSec={player.sleepRemainingSec}
                  onUpdateBand={player.updateEqBand}
                  onApplyPreset={player.applyEqPreset}
                  onToggleEq={player.toggleEqEnabled}
                  onChangePlaybackRate={player.setPlaybackRate}
                  onSetSleepTimer={player.setSleepTimer}
                />
              </Suspense>
            )}

            {activeSection === 'settings' && (
              <Suspense fallback={<ViewFallback />}>
                <SettingsView
                  homeSettings={player.homeSettings}
                  cacheOptions={player.cacheOptions}
                  preferredFormat={player.preferredFormat}
                  preferredBitrate={player.preferredBitrate}
                  offlineCount={player.offlineTracks.length}
                  offlineTotalBytes={player.offlineTotalBytes}
                  otaState={player.otaState}
                  githubUpdateInfo={player.githubUpdateInfo}
                  checkingOta={player.checkingOta}
                  applyingOta={player.applyingOta}
                  otaFeedback={player.otaFeedback}
                  onChangeHomeSettings={player.setHomeSettings}
                  onChangeCacheOptions={player.setCacheOptions}
                  onChangeQuality={handleChangeQuality}
                  onClearOfflineCache={handleClearOfflineCache}
                  onOpenEqualizer={handleOpenEqualizer}
                  onCheckUpdates={handleCheckUpdates}
                  onApplyUpdate={handleApplyUpdate}
                  onInstallApk={handleInstallApk}
                  sysNestUsageConfig={sysNestUsageConfig}
                  sysNestUsageMetrics={sysNestUsageMetrics}
                  sysNestUsageStatus={sysNestUsageStatus}
                  onSaveSysNestUsage={saveSysNestUsageConfig}
                />
              </Suspense>
            )}

            {activeSection === 'playlists' && (
              <div className="space-y-6">

                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                  <div>
                    <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
                      {selectedPlaylistId === 'favorites'
                        ? 'Titres likés'
                        : selectedPlaylistId === 'offline'
                        ? 'Titres hors ligne'
                        : activePlaylist?.name ?? 'Playlists'}
                    </h1>
                    <p className="text-sm text-zinc-400 mt-1">
                      {selectedPlaylistId === 'favorites'
                        ? 'Vos morceaux favoris sur toutes vos sources.'
                        : selectedPlaylistId === 'offline'
                        ? 'Chansons enregistrées localement pour écoute sans connexion.'
                        : activePlaylist?.description ??
                          'Playlists synchronisées et personnalisées.'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {playlistTracks.length > 0 && (
                      <button
                        onClick={() =>
                          handlePlayFromPlaylist(playlistTracks[0], playlistTracks, {
                            respectShuffle: true,
                          })
                        }
                        className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-sm flex items-center gap-2 transition-colors whitespace-nowrap"
                      >
                        <Play className="w-4 h-4 fill-current" />
                        <span>Tout lire</span>
                      </button>
                    )}

                    {selectedPlaylistId && selectedPlaylistId !== 'offline' && playlistTracks.length > 0 && (
                      <>
                        <button
                          onClick={() => handleDownloadPlaylistOffline(selectedPlaylistId)}
                          className="px-3.5 py-2 rounded-xl bg-white/8 hover:bg-white/14 text-xs font-semibold text-white flex items-center gap-1.5 transition-colors whitespace-nowrap"
                        >
                          <Download className="w-3.5 h-3.5 text-emerald-400" />
                          <span>Mettre hors ligne (320k)</span>
                        </button>
                        <button
                          onClick={() => openTransferModal('push')}
                          className="px-3.5 py-2 rounded-xl bg-white/8 hover:bg-white/14 text-xs font-semibold text-white flex items-center gap-1.5 transition-colors whitespace-nowrap"
                        >
                          <Upload className="w-3.5 h-3.5 text-amber-400" />
                          <span>Sync Serveur / Exporter</span>
                        </button>
                      </>
                    )}

                    <button
                      onClick={() => openTransferModal('import')}
                      className="px-3.5 py-2 rounded-xl bg-white/8 hover:bg-white/14 text-xs font-semibold text-white flex items-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5 text-amber-400" />
                      <span>Importer (.m3u8/.pls/.json)</span>
                    </button>

                    {activePlaylist && (
                      <button
                        onClick={() => {
                          player.deletePlaylist(activePlaylist.id);
                          handleSelectSection('home', null);
                        }}
                        className="px-3.5 py-2 rounded-xl border border-white/10 text-xs font-medium text-zinc-400 hover:text-red-400 hover:bg-red-500/10 flex items-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Supprimer</span>
                      </button>
                    )}
                  </div>
                </div>

                <TrackList
                  tracks={playlistTracks}
                  currentTrackId={player.currentTrack?.id ?? null}
                  isPlaying={player.isPlaying}
                  favoriteIds={player.favoriteIds}
                  playlists={player.playlists}
                  downloadingIds={player.downloadingIds}
                  activePlaylistId={selectedPlaylistId}
                  emptyTitle={
                    selectedPlaylistId === 'favorites'
                      ? 'Aucun titre liké'
                      : selectedPlaylistId === 'offline'
                      ? 'Aucun titre hors ligne'
                      : 'Cette playlist est vide'
                  }
                  emptySubtitle="Ajoutez des morceaux ou synchronisez vos playlists Plex, Kodi ou Amazon Music."
                  onPlayTrack={handlePlayFromPlaylist}
                  onShufflePlay={handleShuffleFromPlaylist}
                  onTogglePlayPause={handleTogglePlayPause}
                  onToggleFavorite={player.toggleFavorite}
                  onAddToQueue={player.addToQueue}
                  onAddTrackToPlaylist={player.addTrackToPlaylist}
                  onRemoveFromPlaylist={player.removeTrackFromPlaylist}
                  onDeleteTrack={player.removeTrack}
                  onDownloadOffline={handleDownloadOffline}
                  onRemoveOffline={handleRemoveOffline}
                  onBatchDownloadOffline={handleBatchDownloadOffline}
                  onBatchRemoveOffline={handleBatchRemoveOffline}
                  onRelinkFiles={handleRelinkFiles}
                  onOpenAddSource={handleOpenAddProviderDefault}
                />
              </div>
            )}
          </div>
        </main>
      </div>

      <PlayerBar
        track={player.currentTrack}
        isPlaying={player.isPlaying}
        isBuffering={player.isBuffering}
        currentTime={player.currentTime}
        duration={player.duration}
        shuffle={player.shuffle}
        repeatMode={player.repeatMode}
        isFavorite={isCurrentFavorite}
        queueCount={player.queueTracks.length}
        sleepRemainingSec={player.sleepRemainingSec}
        isQueueOpen={isQueueOpen}
        onOpenNowPlaying={handleOpenNowPlaying}
        onTogglePlay={handleTogglePlayPause}
        onNext={player.playNext}
        onPrevious={player.playPrevious}
        onSeek={player.seekTo}
        onToggleShuffle={handleToggleShuffle}
        onCycleRepeat={player.cycleRepeat}
        onToggleFavorite={handleToggleFavoriteCurrent}
        onToggleQueue={handleToggleQueue}
      />

      {isNowPlayingOpen && (
        <Suspense fallback={null}>
          <NowPlayingSheet
            isOpen={isNowPlayingOpen}
            track={player.currentTrack}
            isPlaying={player.isPlaying}
            isBuffering={player.isBuffering}
            currentTime={player.currentTime}
            duration={player.duration}
            shuffle={player.shuffle}
            repeatMode={player.repeatMode}
            isDownloading={
              player.currentTrack ? Boolean(player.downloadingIds[player.currentTrack.id]) : false
            }
            playlists={player.playlists}
            activePlaylistId={activePlaylistForNowPlaying}
            eqBands={player.eqBands}
            eqEnabled={player.eqEnabled}
            eqActive={player.eqActive}
            playbackRate={player.playbackRate}
            sleepTimerMinutes={player.sleepTimerMinutes}
            sleepRemainingSec={player.sleepRemainingSec}
            lyricsAutoScroll={player.lyricsAutoScroll}
            lyricsScrollSpeed={player.lyricsScrollSpeed}
            onClose={handleCloseNowPlaying}
            onTogglePlay={handleTogglePlayPause}
            onNext={player.playNext}
            onPrevious={player.playPrevious}
            onSeek={player.seekTo}
            onToggleShuffle={handleToggleShuffle}
            onCycleRepeat={player.cycleRepeat}
            onDownloadOffline={handleDownloadOffline}
            onRemoveOffline={handleRemoveOffline}
            onAddTrackToPlaylist={player.addTrackToPlaylist}
            onRemoveFromPlaylist={player.removeTrackFromPlaylist}
            onAddToQueue={(id) => player.addToQueue(id, false)}
            onOpenQueue={handleOpenQueue}
            onUpdateEqBand={player.updateEqBand}
            onApplyEqPreset={player.applyEqPreset}
            onToggleEq={player.toggleEqEnabled}
            onChangePlaybackRate={player.setPlaybackRate}
            onSetSleepTimer={player.setSleepTimer}
            onToggleLyricsAutoScroll={() => player.setLyricsAutoScroll((v) => !v)}
            onChangeLyricsSpeed={player.setLyricsScrollSpeed}
            onFetchLyrics={player.fetchTrackLyrics}
            onSaveLyrics={player.updateTrackLyrics}
          />
        </Suspense>
      )}

      {isProviderSheetOpen && (
        <Suspense fallback={null}>
          <AddProviderSheet
            isOpen={isProviderSheetOpen}
            initialProvider={initialProvider}
            preferredFormat={player.preferredFormat}
            preferredBitrate={player.preferredBitrate}
            onClose={() => {
              setIsProviderSheetOpen(false);
              syncPopHistoryIfState('sbOverlay');
            }}
            onImportFiles={player.importLocalFiles}
            onAddRemoteUrl={player.addRemoteUrlTrack}
            onServerSynced={player.registerSyncedServer}
            onJumpToRadio={() => handleSelectSection('radio')}
          />
        </Suspense>
      )}

      {isPlaylistModalOpen && (
        <Suspense fallback={null}>
          <PlaylistModal
            isOpen={isPlaylistModalOpen}
            onClose={() => {
              setIsPlaylistModalOpen(false);
              syncPopHistoryIfState('sbOverlay');
            }}
            onCreate={(name, desc) => {
              const created = player.createPlaylist(name, desc);
              if (created) {
                handleSelectSection('playlists', created.id);
              }
            }}
          />
        </Suspense>
      )}

      {transferModalOpen && (
        <Suspense fallback={null}>
          <PlaylistTransferModal
            isOpen={transferModalOpen}
            initialTab={transferModalTab}
            playlists={player.playlists}
            selectedPlaylistId={selectedPlaylistId}
            tracks={player.tracks}
            favoriteIds={player.favoriteIds}
            servers={player.servers}
            onClose={() => {
              setTransferModalOpen(false);
              syncPopHistoryIfState('sbOverlay');
            }}
            onPushToServer={player.pushPlaylistToConnectedServer}
            onDownloadExport={player.exportPlaylistAsFile}
            onImportPlaylistFile={player.importPlaylistFile}
            onImportPlaylistText={player.importPlaylistContent}
            onOpenConnectServer={handleOpenAddProviderDefault}
          />
        </Suspense>
      )}

      {isQueueOpen && (
        <Suspense fallback={null}>
          <QueueDrawer
            isOpen={isQueueOpen}
            currentTrack={player.currentTrack}
            queueTracks={player.queueTracks}
            recentTracks={player.recentTracks}
            onClose={handleCloseQueue}
            onPlayTrack={(track) => player.playTrack(track)}
            onRemoveFromQueue={player.removeFromQueue}
            onClearQueue={player.clearQueue}
          />
        </Suspense>
      )}
    </div>
  );
}

export default App;
