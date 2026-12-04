import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines,
  ListMusic,
  Pause,
  Play,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { AddSourceModal } from './components/AddSourceModal';
import { EqualizerView } from './components/EqualizerView';
import { PlayerBar } from './components/PlayerBar';
import { PlaylistModal } from './components/PlaylistModal';
import { QueueDrawer } from './components/QueueDrawer';
import { RadioBrowserView } from './components/RadioBrowserView';
import { Sidebar } from './components/Sidebar';
import { SourcesOverview } from './components/SourcesOverview';
import { SpectrumVisualizer } from './components/SpectrumVisualizer';
import { TrackArtwork } from './components/TrackArtwork';
import { TrackList } from './components/TrackList';
import { useStreamBridge } from './hooks/useStreamBridge';
import { AudioSourceType, NavSection } from './types/audio';
import { formatDuration, formatSourceLabel } from './utils/formatters';

type SourceFilter = 'all' | AudioSourceType;

const SOURCE_FILTERS: { id: SourceFilter; label: string }[] = [
  { id: 'all', label: 'All Sources' },
  { id: 'library', label: 'Studio Audio' },
  { id: 'local', label: 'Local Files' },
  { id: 'url', label: 'Stream URLs' },
  { id: 'radio', label: 'Live Radio' },
];

export function App() {
  const player = useStreamBridge();

  const [activeSection, setActiveSection] = useState<NavSection>('library');
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [isAddSourceOpen, setIsAddSourceOpen] = useState(false);
  const [isPlaylistModalOpen, setIsPlaylistModalOpen] = useState(false);
  const [isQueueOpen, setIsQueueOpen] = useState(false);
  const [windowDragActive, setWindowDragActive] = useState(false);

  const relinkInputRef = useRef<HTMLInputElement | null>(null);

  // Keyboard shortcuts for transport control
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
      const matchesSource = sourceFilter === 'all' || track.sourceType === sourceFilter;
      const matchesQuery =
        !q ||
        track.title.toLowerCase().includes(q) ||
        track.artist.toLowerCase().includes(q) ||
        track.album.toLowerCase().includes(q) ||
        (track.genre && track.genre.toLowerCase().includes(q));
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
    if (!activePlaylist) return [];
    return activePlaylist.trackIds
      .map((id) => player.tracks.find((t) => t.id === id))
      .filter((t): t is NonNullable<typeof t> => Boolean(t));
  }, [selectedPlaylistId, activePlaylist, player.tracks, player.favoriteIds]);

  const handleSelectSection = (section: NavSection, playlistId?: string | null) => {
    setActiveSection(section);
    setSelectedPlaylistId(playlistId ?? null);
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
      className="min-h-screen h-screen flex flex-col lg:flex-row bg-[#0B0D10] text-zinc-100 overflow-hidden"
    >
      {/* Hidden input for relinking expired local files */}
      <input
        ref={relinkInputRef}
        type="file"
        multiple
        accept="audio/*,.mp3,.wav,.flac,.m4a,.ogg,.aac"
        onChange={(e) => {
          if (e.target.files?.length) {
            void player.importLocalFiles(e.target.files);
            e.target.value = '';
          }
        }}
        className="hidden"
      />

      {/* Global Drag & Drop Overlay */}
      {windowDragActive && (
        <div
          onDragLeave={() => setWindowDragActive(false)}
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-6 pointer-events-none"
        >
          <div className="border-2 border-dashed border-amber-400 rounded-3xl px-12 py-10 text-center bg-[#12151C]/90">
            <Upload className="w-10 h-10 text-amber-400 mx-auto mb-3" />
            <p className="font-display text-lg font-semibold text-zinc-100">
              Drop Audio Files to Import
            </p>
            <p className="text-sm text-zinc-400 mt-1">
              MP3, WAV, FLAC, M4A, and OGG will be added directly to your StreamBridge library.
            </p>
          </div>
        </div>
      )}

      {/* Left Sidebar + Mobile Bottom Tabs */}
      <Sidebar
        activeSection={activeSection}
        selectedPlaylistId={selectedPlaylistId}
        playlists={player.playlists}
        favoriteCount={player.favoriteIds.length}
        totalTracks={player.tracks.length}
        onSelectSection={handleSelectSection}
        onOpenAddSource={() => setIsAddSourceOpen(true)}
        onOpenCreatePlaylist={() => setIsPlaylistModalOpen(true)}
      />

      {/* Main Workspace */}
      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        {/* Top Header Bar */}
        <header className="h-16 shrink-0 px-4 sm:px-8 border-b border-white/8 bg-[#0B0D10]/90 backdrop-blur-md flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 lg:hidden">
            <div className="w-7 h-7 rounded-lg bg-amber-500 flex items-center justify-center text-zinc-950 shrink-0">
              <AudioLines className="w-4 h-4 stroke-[2.4]" />
            </div>
            <span className="font-display text-base font-semibold tracking-tight text-zinc-100 whitespace-nowrap">
              StreamBridge
            </span>
          </div>

          <div className="hidden lg:flex items-center flex-1 max-w-md relative">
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
              placeholder="Search tracks, artists, albums, or sources..."
              className="w-full pl-10 pr-8 py-2 rounded-lg bg-[#13161D] border border-white/10 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => setIsQueueOpen(true)}
              className="lg:hidden min-h-[38px] px-3 rounded-lg border border-white/10 text-xs font-medium text-zinc-300 flex items-center gap-1.5 whitespace-nowrap"
            >
              <ListMusic className="w-4 h-4" />
              <span className="font-mono-tabular">{player.queueTracks.length}</span>
            </button>
            <button
              onClick={() => setIsAddSourceOpen(true)}
              className="min-h-[38px] px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-medium text-xs sm:text-sm flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Add Source</span>
            </button>
          </div>
        </header>

        {/* Scrollable Content Viewport */}
        <main className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 pb-36 lg:pb-28">
          <div className="max-w-6xl mx-auto space-y-8">
            {activeSection === 'library' && (
              <>
                {/* Focal Anchor: Active Studio Spotlight */}
                {player.currentTrack && (
                  <section className="rounded-2xl border border-white/10 bg-[#12161E] p-5 sm:p-6 grid grid-cols-1 md:grid-cols-[auto_1fr] items-center gap-6">
                    <TrackArtwork
                      artworkUrl={player.currentTrack.artworkUrl}
                      title={player.currentTrack.title}
                      sourceType={player.currentTrack.sourceType}
                      size="xl"
                      isPlaying={player.isPlaying}
                      className="mx-auto md:mx-0 shadow-xl"
                    />

                    <div className="min-w-0 flex flex-col justify-between gap-4">
                      <div className="space-y-1.5">
                        <div className="text-xs font-medium text-amber-400">
                          {player.isPlaying ? 'Now Playing' : 'Ready to Play'}
                          <span className="text-zinc-500">
                            {' '}
                            · {formatSourceLabel(player.currentTrack.sourceType)}
                            {player.currentTrack.format ? ` · ${player.currentTrack.format}` : ''}
                            {player.currentTrack.bitrate
                              ? ` · ${player.currentTrack.bitrate}`
                              : ''}
                          </span>
                        </div>
                        <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-100 truncate">
                          {player.currentTrack.title}
                        </h1>
                        <p className="text-sm text-zinc-400 truncate">
                          {player.currentTrack.artist}
                          {player.currentTrack.album
                            ? ` · ${player.currentTrack.album}`
                            : ''}
                        </p>
                      </div>

                      <SpectrumVisualizer
                        isPlaying={player.isPlaying}
                        eqActive={player.eqActive}
                        height={48}
                        barCount={48}
                      />

                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          onClick={() => void player.togglePlayPause()}
                          className="px-5 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-medium text-sm flex items-center gap-2 transition-colors whitespace-nowrap"
                        >
                          {player.isPlaying ? (
                            <>
                              <Pause className="w-4 h-4 fill-current" />
                              <span>Pause</span>
                            </>
                          ) : (
                            <>
                              <Play className="w-4 h-4 fill-current" />
                              <span>Play Now</span>
                            </>
                          )}
                        </button>

                        <button
                          onClick={() => handleSelectSection('equalizer')}
                          className="px-4 py-2.5 rounded-lg border border-white/12 text-zinc-200 hover:bg-white/6 text-sm font-medium transition-colors whitespace-nowrap"
                        >
                          Open Equalizer
                        </button>

                        <span className="font-mono-tabular text-xs text-zinc-500 ml-auto">
                          {player.currentTrack.isLive
                            ? 'Continuous Live Stream'
                            : `${formatDuration(player.currentTime)} / ${formatDuration(
                                player.duration || player.currentTrack.duration
                              )}`}
                        </span>
                      </div>
                    </div>
                  </section>
                )}

                {/* Unified Library Controls & Filter Bar */}
                <section className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                      {SOURCE_FILTERS.map((f) => {
                        const active = sourceFilter === f.id;
                        return (
                          <button
                            key={f.id}
                            onClick={() => setSourceFilter(f.id)}
                            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                              active
                                ? 'bg-zinc-100 text-zinc-950'
                                : 'bg-[#131720] text-zinc-400 hover:text-zinc-100 border border-white/8'
                            }`}
                          >
                            {f.label}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex items-center gap-3 text-xs text-zinc-400">
                      <span className="font-mono-tabular">
                        {filteredLibraryTracks.length}{' '}
                        {filteredLibraryTracks.length === 1 ? 'track' : 'tracks'}
                      </span>
                    </div>
                  </div>

                  {/* Mobile search bar */}
                  <div className="lg:hidden relative">
                    <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search tracks or artists..."
                      className="w-full pl-10 pr-4 py-2 rounded-lg bg-[#13161D] border border-white/10 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
                    />
                  </div>

                  <TrackList
                    tracks={filteredLibraryTracks}
                    currentTrackId={player.currentTrack?.id ?? null}
                    isPlaying={player.isPlaying}
                    favoriteIds={player.favoriteIds}
                    playlists={player.playlists}
                    emptyTitle="No audio sources match this filter"
                    emptySubtitle="Import local audio files, add a stream URL, or switch back to All Sources."
                    onPlayTrack={player.playTrack}
                    onTogglePlayPause={() => void player.togglePlayPause()}
                    onToggleFavorite={player.toggleFavorite}
                    onAddToQueue={player.addToQueue}
                    onAddTrackToPlaylist={player.addTrackToPlaylist}
                    onDeleteTrack={player.removeTrack}
                    onRelinkFiles={() => relinkInputRef.current?.click()}
                    onOpenAddSource={() => setIsAddSourceOpen(true)}
                  />
                </section>
              </>
            )}

            {activeSection === 'sources' && (
              <SourcesOverview
                tracks={player.tracks}
                onImportFiles={player.importLocalFiles}
                onOpenUrlModal={() => setIsAddSourceOpen(true)}
                onJumpToSourceFilter={(src) => {
                  setSourceFilter(src);
                  handleSelectSection('library');
                }}
                onJumpToRadio={() => handleSelectSection('radio')}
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

            {activeSection === 'playlists' && (
              <div className="space-y-6">
                {/* Mobile playlist switcher */}
                <div className="flex lg:hidden items-center gap-2 overflow-x-auto pb-1">
                  <button
                    onClick={() => setSelectedPlaylistId('favorites')}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 ${
                      selectedPlaylistId === 'favorites'
                        ? 'bg-amber-500 text-zinc-950'
                        : 'bg-[#131720] text-zinc-400 border border-white/8'
                    }`}
                  >
                    Favorites ({player.favoriteIds.length})
                  </button>
                  {player.playlists.map((pl) => (
                    <button
                      key={pl.id}
                      onClick={() => setSelectedPlaylistId(pl.id)}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 ${
                        selectedPlaylistId === pl.id
                          ? 'bg-amber-500 text-zinc-950'
                          : 'bg-[#131720] text-zinc-400 border border-white/8'
                      }`}
                    >
                      {pl.name} ({pl.trackIds.length})
                    </button>
                  ))}
                  <button
                    onClick={() => setIsPlaylistModalOpen(true)}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium border border-white/12 text-zinc-300 whitespace-nowrap shrink-0"
                  >
                    + New
                  </button>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                  <div>
                    <h1 className="font-display text-2xl font-semibold tracking-tight text-zinc-100">
                      {selectedPlaylistId === 'favorites'
                        ? 'Favorite Tracks'
                        : activePlaylist?.name ?? 'Playlists'}
                    </h1>
                    <p className="text-sm text-zinc-400 mt-1">
                      {selectedPlaylistId === 'favorites'
                        ? 'Saved tracks and radio stations across all audio sources.'
                        : activePlaylist?.description ??
                          'Combine local files, stream URLs, and radio into unified playlists.'}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    {playlistTracks.length > 0 && (
                      <button
                        onClick={() => player.playTrack(playlistTracks[0], playlistTracks)}
                        className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-medium text-sm flex items-center gap-2 transition-colors whitespace-nowrap"
                      >
                        <Play className="w-4 h-4 fill-current" />
                        <span>Play All</span>
                      </button>
                    )}

                    {activePlaylist && (
                      <button
                        onClick={() => {
                          player.deletePlaylist(activePlaylist.id);
                          handleSelectSection('library', null);
                        }}
                        className="px-3.5 py-2 rounded-lg border border-white/10 text-xs font-medium text-zinc-400 hover:text-red-400 hover:bg-red-500/10 flex items-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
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
                  activePlaylistId={selectedPlaylistId}
                  emptyTitle={
                    selectedPlaylistId === 'favorites'
                      ? 'No favorites yet'
                      : 'This playlist is empty'
                  }
                  emptySubtitle="Use the heart button or track menu in your Library to add tracks from any source."
                  onPlayTrack={player.playTrack}
                  onTogglePlayPause={() => void player.togglePlayPause()}
                  onToggleFavorite={player.toggleFavorite}
                  onAddToQueue={player.addToQueue}
                  onAddTrackToPlaylist={player.addTrackToPlaylist}
                  onRemoveFromPlaylist={player.removeTrackFromPlaylist}
                  onDeleteTrack={player.removeTrack}
                  onRelinkFiles={() => relinkInputRef.current?.click()}
                  onOpenAddSource={() => handleSelectSection('library', null)}
                />
              </div>
            )}
          </div>
        </main>
      </div>

      {/* Fixed Bottom Transport Bar */}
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

      {/* Modals & Drawers */}
      <AddSourceModal
        isOpen={isAddSourceOpen}
        onClose={() => setIsAddSourceOpen(false)}
        onImportFiles={player.importLocalFiles}
        onAddRemoteUrl={player.addRemoteUrlTrack}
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

      {/* Toast Notifications */}
      {player.toasts.length > 0 && (
        <div className="fixed top-20 right-4 z-50 flex flex-col gap-2 max-w-sm">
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
                aria-label="Dismiss message"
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
