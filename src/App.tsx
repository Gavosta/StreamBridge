import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  ListMusic,
  Play,
  Plus,
  Search,
  Settings,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { AddProviderSheet } from './components/AddProviderSheet';
import { EqualizerView } from './components/EqualizerView';
import { HomeView } from './components/HomeView';
import { NowPlayingSheet } from './components/NowPlayingSheet';
import { OfflineBanner } from './components/PWAControls';
import { PlayerBar } from './components/PlayerBar';
import { PlaylistModal } from './components/PlaylistModal';
import { PlaylistTransferModal } from './components/PlaylistTransferModal';
import { QueueDrawer } from './components/QueueDrawer';
import { RadioBrowserView } from './components/RadioBrowserView';
import { SearchView } from './components/SearchView';
import { ServersView } from './components/ServersView';
import { SettingsView } from './components/SettingsView';
import { Sidebar } from './components/Sidebar';
import { TrackList } from './components/TrackList';
import { useStreamBridge } from './hooks/useStreamBridge';
import { AudioSourceType, NavSection, ServerProviderId } from './types/audio';

type SourceFilter = 'all' | 'offline' | AudioSourceType;

const SOURCE_FILTERS: { id: SourceFilter; label: string }[] = [
  { id: 'all', label: 'Tout' },
  { id: 'offline', label: 'Hors ligne' },
  { id: 'plex', label: 'Plex' },
  { id: 'kodi', label: 'Kodi' },
  { id: 'amazon', label: 'Amazon Music' },
  { id: 'local', label: 'Appareil local' },
  { id: 'library', label: 'Studio' },
  { id: 'radio', label: 'Radio' },
];

export function App() {
  const player = useStreamBridge();

  const [activeSection, setActiveSection] = useState<NavSection>('home');
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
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

  const relinkInputRef = useRef<HTMLInputElement | null>(null);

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

      if (e.code === 'Space') {
        e.preventDefault();
        void player.togglePlayPause();
      } else if (e.code === 'KeyM') {
        player.toggleMute();
      } else if (e.code === 'ArrowRight' && player.currentTrack && !player.currentTrack.isLive) {
        player.seekTo(Math.min(player.duration, player.currentTime + 5));
      } else if (e.code === 'ArrowLeft' && player.currentTrack && !player.currentTrack.isLive) {
        player.seekTo(Math.max(0, player.currentTime - 5));
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [player]);

  const filteredLibraryTracks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return player.tracks.filter((track) => {
      const matchesSource =
        sourceFilter === 'all'
          ? true
          : sourceFilter === 'offline'
          ? Boolean(track.isOffline)
          : track.sourceType === sourceFilter;
      const matchesQuery =
        !q ||
        track.title.toLowerCase().includes(q) ||
        track.artist.toLowerCase().includes(q) ||
        track.album.toLowerCase().includes(q) ||
        (track.genre && track.genre.toLowerCase().includes(q)) ||
        (track.year && String(track.year).includes(q));
      return matchesSource && matchesQuery;
    });
  }, [player.tracks, sourceFilter, searchQuery]);

  const activePlaylist = useMemo(
    () => player.playlists.find((p) => p.id === selectedPlaylistId) ?? null,
    [player.playlists, selectedPlaylistId]
  );

  const playlistTracks = useMemo(() => {
    if (selectedPlaylistId === 'favorites') {
      return player.tracks.filter((t) => player.favoriteIds.includes(t.id));
    }
    if (selectedPlaylistId === 'offline') {
      return player.offlineTracks;
    }
    if (!activePlaylist) return [];
    return activePlaylist.trackIds
      .map((id) => player.tracks.find((t) => t.id === id))
      .filter((t): t is NonNullable<typeof t> => Boolean(t));
  }, [selectedPlaylistId, activePlaylist, player.tracks, player.favoriteIds, player.offlineTracks]);

  const handleSelectSection = (section: NavSection, playlistId?: string | null) => {
    setActiveSection(section);
    setSelectedPlaylistId(playlistId ?? null);
  };

  const handleSelectGenre = (genre: string) => {
    setPendingSearchGenre(genre);
    setActiveSection('search');
    setSelectedPlaylistId(null);
  };

  const openProviderSheet = (provider?: ServerProviderId) => {
    setInitialProvider(provider ?? null);
    setIsProviderSheetOpen(true);
  };

  const openTransferModal = (tab: 'push' | 'export' | 'import' = 'push') => {
    setTransferModalTab(tab);
    setTransferModalOpen(true);
  };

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
        onOpenAddSource={() => openProviderSheet()}
        onOpenCreatePlaylist={() => setIsPlaylistModalOpen(true)}
      />

      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden pt-[var(--safe-top)] lg:pt-0">
        <OfflineBanner offlineCount={player.offlineTracks.length} />

        {/* Desktop Header Bar */}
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

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => handleSelectSection('settings')}
              className="min-h-[38px] px-3 rounded-xl border border-white/10 text-xs font-medium text-zinc-300 flex items-center gap-1.5 whitespace-nowrap hover:bg-white/5"
            >
              <Settings className="w-4 h-4" />
              <span>Paramètres</span>
            </button>
            <button
              onClick={() => setIsQueueOpen(true)}
              className="min-h-[38px] px-3 rounded-xl border border-white/10 text-xs font-medium text-zinc-300 flex items-center gap-1.5 whitespace-nowrap hover:bg-white/5"
            >
              <ListMusic className="w-4 h-4" />
              <span>File ({player.queueTracks.length})</span>
            </button>
            <button
              onClick={() => openProviderSheet()}
              className="min-h-[38px] px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-sm flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Ajouter un fournisseur</span>
            </button>
          </div>
        </header>

        {/* Scrollable Content Viewport */}
        <main className="flex-1 overflow-y-auto px-4 sm:px-8 pt-4 sm:pt-6 pb-[calc(9.5rem+var(--safe-bottom))] lg:pb-28">
          <div className="max-w-6xl mx-auto">
            {activeSection === 'home' && (
              <HomeView
                tracks={player.tracks}
                playlists={player.playlists}
                servers={player.servers}
                favoriteIds={player.favoriteIds}
                recentTracks={player.recentTracks}
                offlineTracks={player.offlineTracks}
                offlineTotalBytes={player.offlineTotalBytes}
                downloadingIds={player.downloadingIds}
                currentTrack={player.currentTrack}
                isPlaying={player.isPlaying}
                preferredFormat={player.preferredFormat}
                preferredBitrate={player.preferredBitrate}
                homeSettings={player.homeSettings}
                onChangeQuality={(fmt, rate) => {
                  player.setPreferredFormat(fmt);
                  player.setPreferredBitrate(rate);
                }}
                onSelectSection={handleSelectSection}
                onSelectGenre={handleSelectGenre}
                onPlayTrack={player.playTrack}
                onTogglePlayPause={() => void player.togglePlayPause()}
                onToggleFavorite={player.toggleFavorite}
                onAddToQueue={player.addToQueue}
                onAddTrackToPlaylist={player.addTrackToPlaylist}
                onDeleteTrack={player.removeTrack}
                onDownloadOffline={(tr) => void player.downloadTrackOffline(tr)}
                onRemoveOffline={(id) => void player.removeTrackOffline(id)}
                onBatchDownloadOffline={(ids) => void player.batchDownloadOffline(ids)}
                onBatchRemoveOffline={(ids) => void player.batchRemoveOffline(ids)}
                onDownloadPlaylistOffline={(id) => void player.downloadPlaylistOffline(id)}
                onOpenAddProvider={() => openProviderSheet()}
                onRelinkFiles={() => relinkInputRef.current?.click()}
              />
            )}

            {activeSection === 'search' && (
              <SearchView
                tracks={player.tracks}
                playlists={player.playlists}
                favoriteIds={player.favoriteIds}
                downloadingIds={player.downloadingIds}
                currentTrack={player.currentTrack}
                isPlaying={player.isPlaying}
                initialGenre={pendingSearchGenre}
                onConsumeInitialGenre={() => setPendingSearchGenre(null)}
                onPlayTrack={player.playTrack}
                onTogglePlayPause={() => void player.togglePlayPause()}
                onToggleFavorite={player.toggleFavorite}
                onAddToQueue={player.addToQueue}
                onAddTrackToPlaylist={player.addTrackToPlaylist}
                onDeleteTrack={player.removeTrack}
                onDownloadOffline={(tr) => void player.downloadTrackOffline(tr)}
                onRemoveOffline={(id) => void player.removeTrackOffline(id)}
                onBatchDownloadOffline={(ids) => void player.batchDownloadOffline(ids)}
                onBatchRemoveOffline={(ids) => void player.batchRemoveOffline(ids)}
                onSelectSection={handleSelectSection}
                onOpenAddProvider={() => openProviderSheet()}
                onRelinkFiles={() => relinkInputRef.current?.click()}
              />
            )}

            {activeSection === 'library' && (
              <div className="space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                  <div>
                    <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
                      Bibliothèque
                    </h1>
                    <p className="text-xs sm:text-sm text-zinc-400 mt-0.5">
                      {player.tracks.length} titres · {player.offlineTracks.length} hors ligne
                    </p>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    {player.tracks.length > 0 && (
                      <button
                        onClick={() => void player.clearAllTracks()}
                        className="px-3 py-2 rounded-xl border border-red-500/25 bg-red-500/10 hover:bg-red-500/20 text-xs font-semibold text-red-300 flex items-center gap-1.5 whitespace-nowrap transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Tout supprimer</span>
                      </button>
                    )}
                    <button
                      onClick={() => setIsPlaylistModalOpen(true)}
                      className="px-3.5 py-2 rounded-xl bg-white/8 hover:bg-white/14 text-xs font-semibold text-white whitespace-nowrap"
                    >
                      + Nouvelle playlist
                    </button>
                    <button
                      onClick={() => openProviderSheet()}
                      className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold whitespace-nowrap"
                    >
                      + Fournisseur
                    </button>
                  </div>
                </div>

                {/* Mobile playlist quick switcher */}
                <div className="flex lg:hidden items-center gap-2 overflow-x-auto pb-1">
                  <button
                    onClick={() => handleSelectSection('playlists', 'favorites')}
                    className="px-3.5 py-1.5 rounded-full bg-indigo-500/20 text-indigo-200 text-xs font-medium whitespace-nowrap shrink-0"
                  >
                    Titres likés ({player.favoriteIds.length})
                  </button>
                  {player.playlists.map((pl) => (
                    <button
                      key={pl.id}
                      onClick={() => handleSelectSection('playlists', pl.id)}
                      className="px-3.5 py-1.5 rounded-full bg-white/[0.08] text-zinc-200 text-xs font-medium whitespace-nowrap shrink-0"
                    >
                      {pl.name} ({pl.trackIds.length})
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  {SOURCE_FILTERS.map((f) => {
                    const active = sourceFilter === f.id;
                    return (
                      <button
                        key={f.id}
                        onClick={() => setSourceFilter(f.id)}
                        className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                          active
                            ? 'bg-white text-zinc-950 font-semibold'
                            : 'bg-white/[0.08] text-zinc-300 hover:text-white'
                        }`}
                      >
                        {f.label}
                      </button>
                    );
                  })}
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
                  onPlayTrack={player.playTrack}
                  onTogglePlayPause={() => void player.togglePlayPause()}
                  onToggleFavorite={player.toggleFavorite}
                  onAddToQueue={player.addToQueue}
                  onAddTrackToPlaylist={player.addTrackToPlaylist}
                  onDeleteTrack={player.removeTrack}
                  onDownloadOffline={(tr) => void player.downloadTrackOffline(tr)}
                  onRemoveOffline={(id) => void player.removeTrackOffline(id)}
                  onBatchDownloadOffline={(ids) => void player.batchDownloadOffline(ids)}
                  onBatchRemoveOffline={(ids) => void player.batchRemoveOffline(ids)}
                  onRelinkFiles={() => relinkInputRef.current?.click()}
                  onOpenAddSource={() => openProviderSheet()}
                />
              </div>
            )}

            {activeSection === 'servers' && (
              <ServersView
                servers={player.servers}
                tracks={player.tracks}
                playlists={player.playlists}
                offlineTracks={player.offlineTracks}
                offlineTotalBytes={player.offlineTotalBytes}
                preferredFormat={player.preferredFormat}
                preferredBitrate={player.preferredBitrate}
                onChangeQuality={(fmt, rate) => {
                  player.setPreferredFormat(fmt);
                  player.setPreferredBitrate(rate);
                }}
                onOpenAddProvider={(prov) => openProviderSheet(prov)}
                onOpenPlaylistTransfer={(tab) => openTransferModal(tab || 'push')}
                onRemoveServer={player.removeServer}
                onDownloadPlaylistOffline={(id) => void player.downloadPlaylistOffline(id)}
                onClearOfflineCache={() => void player.clearOfflineCache()}
                onImportFiles={player.importLocalFiles}
              />
            )}

            {activeSection === 'radio' && (
              <RadioBrowserView
                savedTracks={player.tracks}
                currentTrack={player.currentTrack}
                isPlaying={player.isPlaying}
                onPlayStation={(station) => player.addRadioStation(station, true)}
                onSaveStation={(station) => player.addRadioStation(station, false)}
              />
            )}

            {activeSection === 'equalizer' && (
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
            )}

            {activeSection === 'settings' && (
              <SettingsView
                homeSettings={player.homeSettings}
                cacheOptions={player.cacheOptions}
                preferredFormat={player.preferredFormat}
                preferredBitrate={player.preferredBitrate}
                offlineCount={player.offlineTracks.length}
                offlineTotalBytes={player.offlineTotalBytes}
                githubRepo={player.githubRepo}
                otaAutoCheck={player.otaAutoCheck}
                otaState={player.otaState}
                githubUpdateInfo={player.githubUpdateInfo}
                checkingOta={player.checkingOta}
                applyingOta={player.applyingOta}
                onChangeHomeSettings={player.setHomeSettings}
                onChangeCacheOptions={player.setCacheOptions}
                onChangeQuality={(fmt, rate) => {
                  player.setPreferredFormat(fmt);
                  player.setPreferredBitrate(rate);
                }}
                onClearOfflineCache={() => void player.clearOfflineCache()}
                onOpenEqualizer={() => handleSelectSection('equalizer')}
                onChangeGithubRepo={player.setGithubRepo}
                onToggleOtaAutoCheck={() => player.setOtaAutoCheck((v) => !v)}
                onCheckGitHubUpdates={() => void player.checkGitHubUpdates(false)}
                onApplyGitHubOta={() => void player.applyGitHubOta()}
              />
            )}

            {activeSection === 'playlists' && (
              <div className="space-y-6">
                <div className="flex lg:hidden items-center gap-2 overflow-x-auto pb-1">
                  <button
                    onClick={() => setSelectedPlaylistId('favorites')}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-medium whitespace-nowrap shrink-0 ${
                      selectedPlaylistId === 'favorites'
                        ? 'bg-white text-zinc-950 font-semibold'
                        : 'bg-white/[0.08] text-zinc-300'
                    }`}
                  >
                    Titres likés ({player.favoriteIds.length})
                  </button>
                  <button
                    onClick={() => setSelectedPlaylistId('offline')}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-medium whitespace-nowrap shrink-0 ${
                      selectedPlaylistId === 'offline'
                        ? 'bg-white text-zinc-950 font-semibold'
                        : 'bg-white/[0.08] text-zinc-300'
                    }`}
                  >
                    Hors ligne ({player.offlineTracks.length})
                  </button>
                  {player.playlists.map((pl) => (
                    <button
                      key={pl.id}
                      onClick={() => setSelectedPlaylistId(pl.id)}
                      className={`px-3.5 py-1.5 rounded-full text-xs font-medium whitespace-nowrap shrink-0 ${
                        selectedPlaylistId === pl.id
                          ? 'bg-white text-zinc-950 font-semibold'
                          : 'bg-white/[0.08] text-zinc-300'
                      }`}
                    >
                      {pl.name} ({pl.trackIds.length})
                    </button>
                  ))}
                </div>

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
                        onClick={() => player.playTrack(playlistTracks[0], playlistTracks)}
                        className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-sm flex items-center gap-2 transition-colors whitespace-nowrap"
                      >
                        <Play className="w-4 h-4 fill-current" />
                        <span>Tout lire</span>
                      </button>
                    )}

                    {selectedPlaylistId && selectedPlaylistId !== 'offline' && playlistTracks.length > 0 && (
                      <>
                        <button
                          onClick={() => void player.downloadPlaylistOffline(selectedPlaylistId)}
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
                  onPlayTrack={player.playTrack}
                  onTogglePlayPause={() => void player.togglePlayPause()}
                  onToggleFavorite={player.toggleFavorite}
                  onAddToQueue={player.addToQueue}
                  onAddTrackToPlaylist={player.addTrackToPlaylist}
                  onRemoveFromPlaylist={player.removeTrackFromPlaylist}
                  onDeleteTrack={player.removeTrack}
                  onDownloadOffline={(tr) => void player.downloadTrackOffline(tr)}
                  onRemoveOffline={(id) => void player.removeTrackOffline(id)}
                  onBatchDownloadOffline={(ids) => void player.batchDownloadOffline(ids)}
                  onBatchRemoveOffline={(ids) => void player.batchRemoveOffline(ids)}
                  onRelinkFiles={() => relinkInputRef.current?.click()}
                  onOpenAddSource={() => openProviderSheet()}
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
        volume={player.volume}
        isMuted={player.isMuted}
        shuffle={player.shuffle}
        repeatMode={player.repeatMode}
        isFavorite={
          player.currentTrack
            ? player.favoriteIds.includes(player.currentTrack.id)
            : false
        }
        queueCount={player.queueTracks.length}
        sleepRemainingSec={player.sleepRemainingSec}
        isQueueOpen={isQueueOpen}
        onOpenNowPlaying={() => setIsNowPlayingOpen(true)}
        onTogglePlay={() => void player.togglePlayPause()}
        onNext={player.playNext}
        onPrevious={player.playPrevious}
        onSeek={player.seekTo}
        onVolumeChange={player.setVolume}
        onToggleMute={player.toggleMute}
        onToggleShuffle={() => player.setShuffle((s) => !s)}
        onCycleRepeat={player.cycleRepeat}
        onToggleFavorite={() => {
          if (player.currentTrack) player.toggleFavorite(player.currentTrack.id);
        }}
        onToggleQueue={() => setIsQueueOpen((o) => !o)}
      />

      <NowPlayingSheet
        isOpen={isNowPlayingOpen}
        track={player.currentTrack}
        isPlaying={player.isPlaying}
        isBuffering={player.isBuffering}
        currentTime={player.currentTime}
        duration={player.duration}
        volume={player.volume}
        isMuted={player.isMuted}
        shuffle={player.shuffle}
        repeatMode={player.repeatMode}
        isFavorite={
          player.currentTrack
            ? player.favoriteIds.includes(player.currentTrack.id)
            : false
        }
        isDownloading={
          player.currentTrack ? Boolean(player.downloadingIds[player.currentTrack.id]) : false
        }
        playlists={player.playlists}
        eqBands={player.eqBands}
        eqEnabled={player.eqEnabled}
        eqActive={player.eqActive}
        playbackRate={player.playbackRate}
        sleepTimerMinutes={player.sleepTimerMinutes}
        sleepRemainingSec={player.sleepRemainingSec}
        lyricsAutoScroll={player.lyricsAutoScroll}
        lyricsScrollSpeed={player.lyricsScrollSpeed}
        onClose={() => setIsNowPlayingOpen(false)}
        onTogglePlay={() => void player.togglePlayPause()}
        onNext={player.playNext}
        onPrevious={player.playPrevious}
        onSeek={player.seekTo}
        onVolumeChange={player.setVolume}
        onToggleMute={player.toggleMute}
        onToggleShuffle={() => player.setShuffle((s) => !s)}
        onCycleRepeat={player.cycleRepeat}
        onToggleFavorite={() => {
          if (player.currentTrack) player.toggleFavorite(player.currentTrack.id);
        }}
        onDownloadOffline={(tr) => void player.downloadTrackOffline(tr)}
        onRemoveOffline={(id) => void player.removeTrackOffline(id)}
        onAddTrackToPlaylist={player.addTrackToPlaylist}
        onAddToQueue={(id) => player.addToQueue(id, false)}
        onOpenSection={(sec) => handleSelectSection(sec)}
        onOpenQueue={() => setIsQueueOpen(true)}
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
        onOpenConnectServer={() => openProviderSheet()}
      />

      <QueueDrawer
        isOpen={isQueueOpen}
        currentTrack={player.currentTrack}
        queueTracks={player.queueTracks}
        recentTracks={player.recentTracks}
        onClose={() => setIsQueueOpen(false)}
        onPlayTrack={(track) => player.playTrack(track)}
        onRemoveFromQueue={player.removeFromQueue}
        onClearQueue={player.clearQueue}
      />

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
