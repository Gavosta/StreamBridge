import { memo, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Disc3,
  Download,
  Heart,
  Play,
  Plus,
  Radio,
  Server,
  Settings,
  SlidersHorizontal,
} from 'lucide-react';
import {
  AudioBitrate,
  AudioQualityFormat,
  HomeDisplaySettings,
  NavSection,
  Playlist,
  ServerConnection,
  Track,
} from '../types/audio';
import { formatFileSize, formatSourceLabel } from '../utils/formatters';
import { BrandIcon } from './BrandIcon';
import { PWAInstallButton } from './PWAControls';
import { TrackArtwork } from './TrackArtwork';
import { TrackList } from './TrackList';

type HomeFilter = 'all' | 'music' | 'offline' | 'servers' | 'radio';

interface HomeViewProps {
  tracks: Track[];
  playlists: Playlist[];
  servers: ServerConnection[];
  favoriteIds: string[];
  recentTracks: Track[];
  offlineTracks: Track[];
  offlineTotalBytes: number;
  downloadingIds: Record<string, boolean>;
  currentTrack: Track | null;
  isPlaying: boolean;
  preferredFormat: AudioQualityFormat;
  preferredBitrate: AudioBitrate;
  homeSettings: HomeDisplaySettings;
  onChangeQuality: (format: AudioQualityFormat, bitrate: AudioBitrate) => void;
  onSelectSection: (section: NavSection, playlistId?: string | null) => void;
  onSelectGenre: (genre: string) => void;
  onPlayTrack: (track: Track, context?: Track[]) => void;
  onTogglePlayPause: () => void;
  onToggleFavorite: (trackId: string) => void;
  onAddToQueue: (trackId: string, playNext?: boolean) => void;
  onAddTrackToPlaylist: (playlistId: string, trackId: string) => void;
  onDeleteTrack: (trackId: string) => void;
  onDownloadOffline: (track: Track) => void;
  onRemoveOffline: (trackId: string) => void;
  onBatchDownloadOffline: (trackIds: string[]) => void;
  onBatchRemoveOffline: (trackIds: string[]) => void;
  onDownloadPlaylistOffline: (playlistId: string) => void;
  onOpenAddProvider: () => void;
  onRelinkFiles: () => void;
}

const HOME_FILTERS: { id: HomeFilter; label: string }[] = [
  { id: 'all', label: 'Tout' },
  { id: 'music', label: 'Musique' },
  { id: 'offline', label: 'Hors ligne' },
  { id: 'servers', label: 'Serveurs' },
  { id: 'radio', label: 'Radio' },
];

const GENRE_GRADIENTS = [
  'from-[#3E355E] via-[#6B3F5E] to-[#984947]',
  'from-[#1D4E68] via-[#136F63] to-[#119977]',
  'from-[#A94426] via-[#BD5B32] to-[#C87D49]',
  'from-[#4F46E5] via-[#6D28D9] to-[#9333EA]',
  'from-[#0E7490] via-[#0284C7] to-[#38BDF8]',
  'from-[#9A2D55] via-[#C23B58] to-[#E15B64]',
];

export const HomeView = memo(function HomeView({
  tracks,
  playlists,
  servers,
  favoriteIds,
  recentTracks,
  offlineTracks,
  offlineTotalBytes,
  downloadingIds,
  currentTrack,
  isPlaying,
  preferredFormat,
  preferredBitrate,
  homeSettings,
  onChangeQuality,
  onSelectSection,
  onSelectGenre,
  onPlayTrack,
  onTogglePlayPause,
  onToggleFavorite,
  onAddToQueue,
  onAddTrackToPlaylist,
  onDeleteTrack,
  onDownloadOffline,
  onRemoveOffline,
  onBatchDownloadOffline,
  onBatchRemoveOffline,
  onDownloadPlaylistOffline,
  onOpenAddProvider,
  onRelinkFiles,
}: HomeViewProps) {
  const [filter, setFilter] = useState<HomeFilter>('all');
  const [showQualityMenu, setShowQualityMenu] = useState(false);

  const tracksById = useMemo(
    () => new Map(tracks.map((t) => [t.id, t])),
    [tracks]
  );

  const filteredTracks = useMemo(
    () =>
      tracks.filter((t) => {
        if (filter === 'music') return !t.isLive;
        if (filter === 'offline') return Boolean(t.isOffline);
        if (filter === 'servers')
          return ['plex', 'kodi', 'amazon', 'subsonic'].includes(t.sourceType);
        if (filter === 'radio') return t.sourceType === 'radio';
        return true;
      }),
    [tracks, filter]
  );

  const genreSummaries = useMemo(() => {
    const map = new Map<string, number>();
    for (const tr of tracks) {
      const g = tr.genre?.trim();
      if (!g) continue;
      map.set(g, (map.get(g) || 0) + 1);
    }
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([name, count], idx) => ({
        name,
        count,
        gradient: GENRE_GRADIENTS[idx % GENRE_GRADIENTS.length],
      }));
  }, [tracks]);

  const nothingVisible =
    !homeSettings.showQuickTiles &&
    !homeSettings.showRecentlyPlayed &&
    !homeSettings.showGenres &&
    !homeSettings.showPlaylists &&
    !homeSettings.showServers &&
    !homeSettings.showLibrary;

  return (
    <div className="space-y-7">
      {/* Streamlined Top Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <BrandIcon className="lg:hidden w-10 h-10 rounded-xl shadow-lg" />
          <div className="min-w-0">
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
              StreamBridge
            </h1>
            <p className="text-xs text-zinc-400 mt-0.5 truncate">
              {servers.length > 0
                ? `${servers.length} serveur${servers.length > 1 ? 's' : ''} · `
                : ''}
              {tracks.length} titre{tracks.length > 1 ? 's' : ''} ·{' '}
              {offlineTracks.length} hors ligne
              {offlineTotalBytes > 0 ? ` (${formatFileSize(offlineTotalBytes)})` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 relative">
          <PWAInstallButton />

          <button
            onClick={() => setShowQualityMenu((v) => !v)}
            className="hidden sm:flex min-h-[38px] px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/8 text-zinc-100 text-xs font-medium items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400" />
            <span className="font-mono-tabular">
              {preferredFormat.toUpperCase()} · {preferredBitrate}k
            </span>
          </button>

          {/* Mobile-only quick controls (desktop already has Sidebar + Header CTA) */}
          <button
            onClick={() => onSelectSection('equalizer')}
            aria-label="Ouvrir l'égaliseur"
            title="Égaliseur"
            className="lg:hidden min-h-[38px] min-w-[38px] rounded-xl bg-white/[0.07] hover:bg-white/[0.12] text-zinc-200 flex items-center justify-center transition-colors"
          >
            <SlidersHorizontal className="w-4 h-4 text-amber-400" />
          </button>

          <button
            onClick={() => onSelectSection('settings')}
            aria-label="Paramètres"
            title="Paramètres"
            className="lg:hidden min-h-[38px] min-w-[38px] rounded-xl bg-white/[0.07] hover:bg-white/[0.12] text-zinc-200 flex items-center justify-center transition-colors"
          >
            <Settings className="w-4 h-4" />
          </button>

          <button
            onClick={onOpenAddProvider}
            aria-label="Ajouter un fournisseur"
            className="lg:hidden min-h-[38px] min-w-[38px] sm:px-3.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
            <span className="hidden sm:inline">Connecter</span>
          </button>

          {showQualityMenu && (
            <>
              <div
                className="fixed inset-0 z-30"
                onClick={() => setShowQualityMenu(false)}
              />
              <div className="absolute right-0 top-12 z-40 w-64 rounded-2xl bg-[#181B24] border border-white/12 p-4 shadow-2xl space-y-3">
                <div className="text-xs font-semibold text-zinc-200">
                  Format & débit audio préféré
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['mp3', 'wav', 'mp4'] as AudioQualityFormat[]).map((fmt) => (
                    <button
                      key={fmt}
                      onClick={() => onChangeQuality(fmt, preferredBitrate)}
                      className={`py-2 rounded-lg text-xs font-semibold transition-colors ${
                        preferredFormat === fmt
                          ? 'bg-amber-500 text-zinc-950'
                          : 'bg-white/[0.06] text-zinc-300 hover:bg-white/10'
                      }`}
                    >
                      {fmt.toUpperCase()}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {([320, 256, 192] as AudioBitrate[]).map((rate) => (
                    <button
                      key={rate}
                      onClick={() => onChangeQuality(preferredFormat, rate)}
                      className={`py-1.5 rounded-lg font-mono-tabular text-xs font-medium transition-colors ${
                        preferredBitrate === rate
                          ? 'bg-white text-zinc-950'
                          : 'bg-white/[0.06] text-zinc-300 hover:bg-white/10'
                      }`}
                    >
                      {rate} kbps
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Segmented Filter Bar */}
      <div className="inline-flex max-w-full items-center gap-1 p-1 rounded-xl bg-white/[0.04] border border-white/8 overflow-x-auto">
        {HOME_FILTERS.map((item) => {
          const active = filter === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setFilter(item.id)}
              className={`min-h-[34px] px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-white text-zinc-950 font-semibold shadow-sm'
                  : 'text-zinc-300 hover:text-white hover:bg-white/[0.06]'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {nothingVisible && (
        <div className="rounded-2xl border border-white/10 bg-[#12151C] p-8 text-center space-y-3">
          <p className="text-sm text-zinc-300">
            Toutes les sections de l’écran d’accueil sont masquées dans vos paramètres.
          </p>
          <button
            onClick={() => onSelectSection('settings')}
            className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold"
          >
            Configurer l’affichage dans Paramètres
          </button>
        </div>
      )}

      {/* 4 Unified Quick-Access Shortcuts (no playlist duplication) */}
      {filter === 'all' && homeSettings.showQuickTiles && (
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <button
            onClick={() => onSelectSection('playlists', 'favorites')}
            className="h-14 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/6 overflow-hidden flex items-center gap-3 text-left transition-colors"
          >
            <div className="w-14 h-14 shrink-0 bg-gradient-to-br from-indigo-600 via-violet-500 to-sky-400 flex items-center justify-center">
              <Heart className="w-5 h-5 text-white fill-white" />
            </div>
            <div className="min-w-0 pr-2.5">
              <div className="text-xs sm:text-sm font-semibold text-white truncate">
                Titres likés
              </div>
              <div className="text-[11px] text-zinc-400 font-mono-tabular">
                {favoriteIds.length} titre{favoriteIds.length > 1 ? 's' : ''}
              </div>
            </div>
          </button>

          <button
            onClick={() => setFilter('offline')}
            className="h-14 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/6 overflow-hidden flex items-center gap-3 text-left transition-colors"
          >
            <div className="w-14 h-14 shrink-0 bg-gradient-to-br from-emerald-600 to-teal-400 flex items-center justify-center">
              <CheckCircle2 className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0 pr-2.5">
              <div className="text-xs sm:text-sm font-semibold text-white truncate">
                Hors ligne
              </div>
              <div className="text-[11px] text-zinc-400 font-mono-tabular">
                {offlineTracks.length} en cache
              </div>
            </div>
          </button>

          <button
            onClick={() => onSelectSection('radio')}
            className="h-14 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/6 overflow-hidden flex items-center gap-3 text-left transition-colors"
          >
            <div className="w-14 h-14 shrink-0 bg-gradient-to-br from-amber-500 to-orange-600 flex items-center justify-center">
              <Radio className="w-5 h-5 text-zinc-950" />
            </div>
            <div className="min-w-0 pr-2.5">
              <div className="text-xs sm:text-sm font-semibold text-white truncate">
                Radio Live
              </div>
              <div className="text-[11px] text-zinc-400 truncate">
                Flux en direct
              </div>
            </div>
          </button>

          <button
            onClick={() => onSelectSection('equalizer')}
            className="h-14 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/6 overflow-hidden flex items-center gap-3 text-left transition-colors"
          >
            <div className="w-14 h-14 shrink-0 bg-gradient-to-br from-zinc-700 to-zinc-800 flex items-center justify-center">
              <SlidersHorizontal className="w-5 h-5 text-amber-400" />
            </div>
            <div className="min-w-0 pr-2.5">
              <div className="text-xs sm:text-sm font-semibold text-white truncate">
                Égaliseur
              </div>
              <div className="text-[11px] text-zinc-400 font-mono-tabular">
                5 bandes · {preferredBitrate}k
              </div>
            </div>
          </button>
        </section>
      )}

      {/* Recently Played Section */}
      {filter === 'all' && homeSettings.showRecentlyPlayed && recentTracks.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
            <Clock className="w-4 h-4 text-amber-400" />
            <span>Écoutés récemment</span>
          </h2>

          <div className="flex gap-3 overflow-x-auto pb-1">
            {recentTracks.slice(0, 10).map((tr) => {
              const isCurr = tr.id === currentTrack?.id;
              return (
                <button
                  key={tr.id}
                  onClick={() =>
                    isCurr ? onTogglePlayPause() : onPlayTrack(tr, recentTracks)
                  }
                  className="w-32 sm:w-36 shrink-0 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/6 p-2.5 text-left transition-colors group"
                >
                  <div className="relative aspect-square w-full rounded-lg overflow-hidden mb-2">
                    <TrackArtwork
                      artworkUrl={tr.artworkUrl}
                      title={tr.title}
                      sourceType={tr.sourceType}
                      size="lg"
                      isPlaying={isCurr && isPlaying}
                      className="!w-full !h-full !rounded-lg !border-0"
                    />
                    <span className="absolute bottom-1.5 right-1.5 w-8 h-8 rounded-full bg-amber-500 text-zinc-950 flex items-center justify-center shadow-lg lg:opacity-0 lg:translate-y-1 lg:group-hover:opacity-100 lg:group-hover:translate-y-0 transition-all">
                      <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                    </span>
                  </div>
                  <div
                    className={`text-xs font-semibold truncate ${
                      isCurr ? 'text-amber-400' : 'text-white'
                    }`}
                  >
                    {tr.title}
                  </div>
                  <div className="text-[11px] text-zinc-400 truncate mt-0.5">
                    {tr.artist}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Playlists & Servers Section */}
      {((filter === 'all' && (homeSettings.showPlaylists || homeSettings.showServers)) ||
        filter === 'servers') && (
        <section className="space-y-3.5">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-bold text-white">
              {filter === 'servers' ? 'Serveurs & Playlists synchronisées' : 'Playlists & Sources'}
            </h2>
            {homeSettings.showServers && (
              <button
                onClick={() => onSelectSection('servers')}
                className="text-xs font-medium text-amber-400 hover:text-amber-300 whitespace-nowrap"
              >
                Gérer les serveurs →
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
            {homeSettings.showPlaylists &&
              playlists.map((pl) => {
                const plTracks = pl.trackIds
                  .map((id) => tracksById.get(id))
                  .filter((t): t is Track => Boolean(t));
                const cover =
                  pl.artworkUrl || plTracks.find((t) => Boolean(t.artworkUrl))?.artworkUrl;
                const allOffline =
                  plTracks.length > 0 && plTracks.every((t) => t.isLive || t.isOffline);

                return (
                  <div
                    key={pl.id}
                    className="group rounded-2xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/6 p-3 transition-colors flex flex-col gap-2.5"
                  >
                    <div
                      onClick={() => onSelectSection('playlists', pl.id)}
                      className="relative aspect-square w-full rounded-xl overflow-hidden cursor-pointer bg-zinc-900"
                    >
                      <TrackArtwork
                        artworkUrl={cover}
                        title={pl.name}
                        sourceType={pl.sourceProvider || 'library'}
                        size="xl"
                        className="!w-full !h-full !rounded-xl !border-0"
                      />
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          if (plTracks[0]) onPlayTrack(plTracks[0], plTracks);
                        }}
                        aria-label={`Lire ${pl.name}`}
                        className="absolute bottom-2.5 right-2.5 w-10 h-10 rounded-full bg-amber-500 hover:bg-amber-400 text-zinc-950 shadow-xl flex items-center justify-center lg:opacity-0 lg:translate-y-1 lg:group-hover:opacity-100 lg:group-hover:translate-y-0 transition-all active:scale-95"
                      >
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      </button>
                    </div>

                    <div className="min-w-0 flex items-center justify-between gap-2">
                      <div
                        onClick={() => onSelectSection('playlists', pl.id)}
                        className="min-w-0 cursor-pointer"
                      >
                        <div className="text-sm font-semibold text-white truncate">
                          {pl.name}
                        </div>
                        <div className="text-xs text-zinc-400 truncate mt-0.5">
                          {pl.sourceProvider
                            ? formatSourceLabel(pl.sourceProvider)
                            : 'Playlist'}{' '}
                          · {plTracks.length} titre{plTracks.length > 1 ? 's' : ''}
                        </div>
                      </div>

                      <button
                        onClick={() => void onDownloadPlaylistOffline(pl.id)}
                        title={
                          allOffline
                            ? 'Playlist disponible hors ligne'
                            : 'Mettre toute la playlist en cache (320 kbps)'
                        }
                        aria-label={`Mettre ${pl.name} hors ligne`}
                        className={`min-w-[34px] min-h-[34px] rounded-full flex items-center justify-center shrink-0 transition-colors ${
                          allOffline
                            ? 'text-emerald-400 bg-emerald-500/12'
                            : 'text-zinc-400 hover:text-white hover:bg-white/10'
                        }`}
                      >
                        {allOffline ? (
                          <CheckCircle2 className="w-4 h-4" />
                        ) : (
                          <Download className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}

            {homeSettings.showServers && (
              <button
                onClick={onOpenAddProvider}
                className="rounded-2xl border border-dashed border-white/15 hover:border-amber-500/50 bg-white/[0.02] hover:bg-amber-500/[0.04] p-4 flex flex-col items-center justify-center text-center gap-2 min-h-[176px] transition-colors"
              >
                <div className="w-11 h-11 rounded-full bg-amber-500/15 text-amber-400 flex items-center justify-center">
                  <Server className="w-5 h-5" />
                </div>
                <div className="text-sm font-semibold text-zinc-100">
                  Connecter un serveur
                </div>
                <div className="text-xs text-zinc-400">
                  Plex, Kodi, Amazon Music, Appareil local
                </div>
              </button>
            )}
          </div>
        </section>
      )}

      {/* Genres Section */}
      {filter === 'all' && homeSettings.showGenres && genreSummaries.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
              <Disc3 className="w-4 h-4 text-amber-400" />
              <span>Genres</span>
            </h2>
            <button
              onClick={() => onSelectSection('search')}
              className="text-xs font-medium text-amber-400 hover:text-amber-300"
            >
              Tout explorer →
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {genreSummaries.map((g) => (
              <button
                key={g.name}
                onClick={() => onSelectGenre(g.name)}
                className={`h-16 rounded-xl bg-gradient-to-br ${g.gradient} px-3.5 py-2.5 text-left flex flex-col justify-between shadow-md hover:brightness-110 active:scale-[0.98] transition-all`}
              >
                <span className="font-display text-sm font-bold text-white line-clamp-1">
                  {g.name}
                </span>
                <span className="text-[11px] text-white/80 font-mono-tabular">
                  {g.count} titre{g.count > 1 ? 's' : ''}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Filtered Tracks List */}
      {(homeSettings.showLibrary || filter !== 'all') && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
              <span>
                {filter === 'offline'
                  ? 'Titres enregistrés hors ligne'
                  : filter === 'radio'
                  ? 'Stations Radio Live'
                  : filter === 'servers'
                  ? 'Titres synchronisés (Plex / Kodi / Amazon)'
                  : 'Bibliothèque unifiée'}
              </span>
              <span className="font-mono-tabular text-xs font-normal text-zinc-500">
                · {filteredTracks.length}
              </span>
            </h2>
            {filter === 'radio' && (
              <button
                onClick={() => onSelectSection('radio')}
                className="text-xs font-medium text-amber-400 hover:text-amber-300 flex items-center gap-1"
              >
                <Radio className="w-3.5 h-3.5" />
                <span>Annuaire Radio</span>
              </button>
            )}
          </div>

          <TrackList
            tracks={filteredTracks}
            currentTrackId={currentTrack?.id ?? null}
            isPlaying={isPlaying}
            favoriteIds={favoriteIds}
            playlists={playlists}
            downloadingIds={downloadingIds}
            emptyTitle="Aucun titre dans cette catégorie"
            emptySubtitle="Connectez Plex, Kodi ou Amazon Music, ou importez des fichiers MP3 / WAV / MP4."
            onPlayTrack={onPlayTrack}
            onTogglePlayPause={onTogglePlayPause}
            onToggleFavorite={onToggleFavorite}
            onAddToQueue={onAddToQueue}
            onAddTrackToPlaylist={onAddTrackToPlaylist}
            onDeleteTrack={onDeleteTrack}
            onDownloadOffline={onDownloadOffline}
            onRemoveOffline={onRemoveOffline}
            onBatchDownloadOffline={onBatchDownloadOffline}
            onBatchRemoveOffline={onBatchRemoveOffline}
            onRelinkFiles={onRelinkFiles}
            onOpenAddSource={onOpenAddProvider}
          />
        </section>
      )}
    </div>
  );
});
