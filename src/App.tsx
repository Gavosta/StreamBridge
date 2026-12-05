import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TouchEvent as ReactTouchEvent } from 'react';
import {
  ChevronLeft,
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
  Track,
} from './types/audio';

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
  const [edgeBackOffset, setEdgeBackOffset] = useState(0);

  const mainScrollRef = useRef<HTMLElement | null>(null);
  const relinkInputRef = useRef<HTMLInputElement | null>(null);
  const navHistoryRef = useRef<Array<{ section: NavSection; playlistId: string | null }>>([]);
  const navStateRef = useRef({ activeSection, selectedPlaylistId });
  navStateRef.current = { activeSection, selectedPlaylistId };
  const lateralSwipeRef = useRef<{
    active: boolean;
    fromEdge: boolean;
    startX: number;
    startY: number;
  }>({
    active: false,
    fromEdge: false,
    startX: 0,
    startY: 0,
  });
  const playerRef = useRef(player);
  playerRef.current = player;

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

  const handleSelectSection = useCallback(
    (section: NavSection, playlistId?: string | null) => {
      const nextPlaylistId = playlistId ?? null;
      const cur = navStateRef.current;
      if (cur.activeSection !== section || cur.selectedPlaylistId !== nextPlaylistId) {
        navHistoryRef.current = [
          ...navHistoryRef.current.slice(-24),
          { section: cur.activeSection, playlistId: cur.selectedPlaylistId },
        ];
      }
      setActiveSection(section);
      setSelectedPlaylistId(nextPlaylistId);
    },
    []
  );

  const handleGoBack = useCallback(() => {
    if (isPlaylistModalOpen) {
      setIsPlaylistModalOpen(false);
      return true;
    }
    if (transferModalOpen) {
      setTransferModalOpen(false);
      return true;
    }
    if (isProviderSheetOpen) {
      setIsProviderSheetOpen(false);
      return true;
    }
    if (isQueueOpen) {
      setIsQueueOpen(false);
      return true;
    }
    if (isNowPlayingOpen) {
      setIsNowPlayingOpen(false);
      return true;
    }
    const prev = navHistoryRef.current.pop();
    if (prev) {
      setActiveSection(prev.section);
      setSelectedPlaylistId(prev.playlistId);
      return true;
    }
    if (navStateRef.current.activeSection !== 'home' || navStateRef.current.selectedPlaylistId !== null) {
      setActiveSection('home');
      setSelectedPlaylistId(null);
      return true;
    }
    return false;
  }, [isPlaylistModalOpen, transferModalOpen, isProviderSheetOpen, isQueueOpen, isNowPlayingOpen]);

  const canGoBack =
    isPlaylistModalOpen ||
    transferModalOpen ||
    isProviderSheetOpen ||
    isQueueOpen ||
    isNowPlayingOpen ||
    navHistoryRef.current.length > 0 ||
    activeSection !== 'home' ||
    selectedPlaylistId !== null;

  const isInsideHorizontalScroller = (target: HTMLElement | null): boolean => {
    let node: HTMLElement | null = target;
    while (node && node !== document.body) {
      if (
        node.tagName === 'INPUT' ||
        node.tagName === 'TEXTAREA' ||
        node.tagName === 'SELECT'
      ) {
        return true;
      }
      if (node.getAttribute('role') === 'navigation') {
        return true;
      }
      const style = window.getComputedStyle(node);
      if (
        (style.overflowX === 'auto' || style.overflowX === 'scroll') &&
        node.scrollWidth > node.clientWidth + 4
      ) {
        return true;
      }
      node = node.parentElement;
    }
    return false;
  };

  const handleRootTouchStart = useCallback(
    (e: ReactTouchEvent<HTMLDivElement>) => {
      if (e.touches.length !== 1 || !canGoBack) {
        lateralSwipeRef.current.active = false;
        return;
      }
      const t = e.touches[0];
      const fromEdge = t.clientX <= 64;
      const target = e.target as HTMLElement | null;
      if (!fromEdge && isInsideHorizontalScroller(target)) {
        lateralSwipeRef.current.active = false;
        return;
      }
      if (fromEdge && target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        lateralSwipeRef.current.active = false;
        return;
      }
      lateralSwipeRef.current = {
        active: true,
        fromEdge,
        startX: t.clientX,
        startY: t.clientY,
      };
    },
    [canGoBack]
  );

  const handleRootTouchMove = useCallback((e: ReactTouchEvent<HTMLDivElement>) => {
    const sw = lateralSwipeRef.current;
    if (!sw.active || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - sw.startX;
    const dy = t.clientY - sw.startY;
    if (Math.abs(dy) > 36 && Math.abs(dy) > Math.abs(dx)) {
      sw.active = false;
      setEdgeBackOffset(0);
      return;
    }
    if (sw.fromEdge && dx > 12 && dx > Math.abs(dy) * 1.2) {
      setEdgeBackOffset(Math.min(72, dx * 0.7));
    }
  }, []);

  const handleRootTouchEnd = useCallback(
    (e: ReactTouchEvent<HTMLDivElement>) => {
      const sw = lateralSwipeRef.current;
      if (!sw.active || e.changedTouches.length === 0) {
        setEdgeBackOffset(0);
        return;
      }
      const t = e.changedTouches[0];
      const dx = t.clientX - sw.startX;
      const dy = t.clientY - sw.startY;
      sw.active = false;
      setEdgeBackOffset(0);
      const minDx = sw.fromEdge ? 60 : 95;
      const ratio = sw.fromEdge ? 1.25 : 1.6;
      if (dx > minDx && dx > Math.abs(dy) * ratio) {
        handleGoBack();
      }
    },
    [handleGoBack]
  );

  const handleRootTouchCancel = useCallback(() => {
    lateralSwipeRef.current.active = false;
    setEdgeBackOffset(0);
  }, []);

  const openProviderSheet = useCallback((provider?: ServerProviderId) => {
    setInitialProvider(provider ?? null);
    setIsProviderSheetOpen(true);
  }, []);

  const openTransferModal = useCallback((tab: 'push' | 'export' | 'import' = 'push') => {
    setTransferModalTab(tab);
    setTransferModalOpen(true);
  }, []);

  const handleOpenAddProviderDefault = useCallback(
    () => openProviderSheet(),
    [openProviderSheet]
  );

  const handleOpenCreatePlaylist = useCallback(() => setIsPlaylistModalOpen(true), []);
  const handleRelinkFiles = useCallback(() => relinkInputRef.current?.click(), []);
  const handleConsumeInitialGenre = useCallback(() => setPendingSearchGenre(null), []);
  const handleOpenNowPlaying = useCallback(() => setIsNowPlayingOpen(true), []);
  const handleCloseNowPlaying = useCallback(() => setIsNowPlayingOpen(false), []);
  const handleOpenQueue = useCallback(() => setIsQueueOpen(true), []);
  const handleCloseQueue = useCallback(() => setIsQueueOpen(false), []);
  const handleToggleQueue = useCallback(() => setIsQueueOpen((o) => !o), []);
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
      onTouchStart={handleRootTouchStart}
      onTouchMove={handleRootTouchMove}
      onTouchEnd={handleRootTouchEnd}
      onTouchCancel={handleRootTouchCancel}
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
      {edgeBackOffset > 10 && (
        <div
          style={{ transform: `translate3d(${edgeBackOffset - 44}px, -50%, 0)` }}
          className="fixed left-0 top-1/2 z-[60] pointer-events-none w-11 h-11 rounded-full bg-[#62ba00] text-[#090A0D] shadow-[0_6px_20px_rgba(98,186,0,0.5)] flex items-center justify-center"
        >
          <ChevronLeft className="w-6 h-6" />
        </div>
      )}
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
                  setActiveSection('library');
                  setSelectedPlaylistId(null);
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
                onOpenAddProvider={handleOpenAddProviderDefault}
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
                  onChangeHomeSettings={player.setHomeSettings}
                  onChangeCacheOptions={player.setCacheOptions}
                  onChangeQuality={handleChangeQuality}
                  onClearOfflineCache={handleClearOfflineCache}
                  onOpenEqualizer={handleOpenEqualizer}
                  onCheckUpdates={handleCheckUpdates}
                  onApplyUpdate={handleApplyUpdate}
                  onInstallApk={handleInstallApk}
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
            onClose={() => setIsProviderSheetOpen(false)}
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
            onClose={() => setIsPlaylistModalOpen(false)}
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
            onClose={() => setTransferModalOpen(false)}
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

      {player.toasts.length > 0 && (
        <div
          style={{ top: 'calc(var(--safe-top) + 0.75rem)' }}
          className="fixed right-4 left-4 sm:left-auto z-50 flex flex-col gap-2 sm:max-w-sm"
        >
          {player.toasts.map((toast) => (
            <div
              key={toast.id}
              className={`px-4 py-3 rounded-xl border shadow-xl text-xs font-medium flex items-center justify-between gap-3 ${
                toast.tone === 'error'
                  ? 'bg-red-950/95 border-red-500/40 text-red-100'
                  : toast.tone === 'success'
                  ? 'bg-[#151A22]/95 border-amber-500/40 text-zinc-100'
                  : 'bg-[#151A22]/95 border-white/15 text-zinc-200'
              }`}
            >
              <span>{toast.text}</span>
              <button
                onClick={() => player.dismissToast(toast.id)}
                aria-label="Fermer la notification"
                className="text-zinc-400 hover:text-white shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default App;
