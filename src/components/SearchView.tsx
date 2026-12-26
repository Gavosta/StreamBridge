import { memo, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Loader2, Play, Search, Server, X } from 'lucide-react';
import {
  AudioBitrate,
  AudioQualityFormat,
  AudioSourceType,
  NavSection,
  Playlist,
  ServerConnection,
  Track,
} from '../types/audio';
import { searchAllConnectedServers } from '../services/serverSync';
import { TrackArtwork } from './TrackArtwork';
import { TrackList } from './TrackList';

interface SearchViewProps {
  tracks: Track[];
  servers: ServerConnection[];
  preferredFormat: AudioQualityFormat;
  preferredBitrate: AudioBitrate;
  playlists: Playlist[];
  favoriteIds: string[];
  downloadingIds: Record<string, boolean>;
  currentTrack: Track | null;
  isPlaying: boolean;
  initialGenre?: string | null;
  onConsumeInitialGenre?: () => void;
  onRegisterDiscoveredTracks?: (tracks: Track[]) => void;
  onPlayTrack: (track: Track, context?: Track[]) => void;
  onShufflePlay?: (contextTracks: Track[]) => void;
  onTogglePlayPause: () => void;
  onToggleFavorite: (trackId: string) => void;
  onAddToQueue: (trackId: string, playNext?: boolean) => void;
  onAddTrackToPlaylist: (playlistId: string, trackId: string) => void;
  onDeleteTrack: (trackId: string) => void;
  onDownloadOffline: (track: Track) => void;
  onRemoveOffline: (trackId: string) => void;
  onBatchDownloadOffline: (trackIds: string[]) => void;
  onBatchRemoveOffline: (trackIds: string[]) => void;
  onSelectSection: (section: NavSection, playlistId?: string | null) => void;
  onOpenAddProvider: () => void;
  onRelinkFiles: () => void;
}

interface BrowseCategory {
  id: string;
  label: string;
  gradient: string;
  filterSource?: AudioSourceType | 'offline' | 'favorites';
  jumpToSection?: NavSection;
  openGenresFolder?: boolean;
}

const SERVER_SOURCE_TYPES = new Set<AudioSourceType>([
  'plex',
  'kodi',
  'amazon',
  'subsonic',
  'playon',
]);

const IGNORED_GENRE_LABELS = new Set([
  'radio live',
  'radio internet',
  'radio',
  'bibliothèque locale',
  'local',
  'flux',
  'flux url',
  'url',
  'plex',
  'kodi',
  'subsonic',
  'playon',
  'amazon music',
  'm3u playlist',
  'playlist importée',
  'pls playlist',
  'unknown',
  'genre inconnu',
  'public radio',
]);

function normalizeGenreName(raw: string): string {
  const clean = raw.trim();
  const lower = clean.toLowerCase();
  if (lower === 'hip-hop' || lower === 'hip hop' || lower === 'hiphop') {
    return 'Hip Hop';
  }
  return clean;
}

const BROWSE_CATEGORIES: BrowseCategory[] = [
  {
    id: 'new',
    label: 'Nouveautés & Studio',
    gradient: 'from-[#3E355E] via-[#6B3F5E] to-[#984947]',
    filterSource: 'library',
  },
  {
    id: 'offline',
    label: 'Hors ligne',
    gradient: 'from-[#1D4E68] via-[#136F63] to-[#119977]',
    filterSource: 'offline',
  },
  {
    id: 'plex',
    label: 'Plex Serveur',
    gradient: 'from-[#92D813] via-[#76C10E] to-[#497B0B]',
    filterSource: 'plex',
  },
  {
    id: 'kodi',
    label: 'Kodi (19+)',
    gradient: 'from-[#0E7490] via-[#0284C7] to-[#38BDF8]',
    filterSource: 'kodi',
  },
  {
    id: 'amazon',
    label: 'Amazon Music',
    gradient: 'from-[#9A2D55] via-[#C23B58] to-[#E15B64]',
    filterSource: 'amazon',
  },
  {
    id: 'local',
    label: 'MP3 · WAV · MP4',
    gradient: 'from-[#A94426] via-[#BD5B32] to-[#C87D49]',
    filterSource: 'local',
  },
  {
    id: 'radio',
    label: 'Radio Internet',
    gradient: 'from-[#D9388C] via-[#DC6E6D] to-[#E7AD67]',
    jumpToSection: 'radio',
  },
  {
    id: 'favorites',
    label: 'Titres likés',
    gradient: 'from-[#4F46E5] via-[#6D28D9] to-[#9333EA]',
    filterSource: 'favorites',
  },
  {
    id: 'genres',
    label: 'Genres',
    gradient: 'from-[#0F766E] via-[#0D9488] to-[#14B8A6]',
    openGenresFolder: true,
  },
];

const GENRE_GRADIENTS = [
  'from-[#0F766E] via-[#0D9488] to-[#14B8A6]',
  'from-[#9A3412] via-[#C2410C] to-[#EA580C]',
  'from-[#4338CA] via-[#4F46E5] to-[#6366F1]',
  'from-[#9D174D] via-[#BE185D] to-[#DB2777]',
  'from-[#1D4ED8] via-[#2563EB] to-[#3B82F6]',
  'from-[#3F6212] via-[#4D7C0F] to-[#65A30D]',
  'from-[#6B21A8] via-[#7E22CE] to-[#9333EA]',
  'from-[#92400E] via-[#B45309] to-[#D97706]',
];

export const SearchView = memo(function SearchView({
  tracks,
  servers,
  preferredFormat,
  preferredBitrate,
  playlists,
  favoriteIds,
  downloadingIds,
  currentTrack,
  isPlaying,
  initialGenre,
  onConsumeInitialGenre,
  onRegisterDiscoveredTracks,
  onPlayTrack,
  onShufflePlay,
  onTogglePlayPause,
  onToggleFavorite,
  onAddToQueue,
  onAddTrackToPlaylist,
  onDeleteTrack,
  onDownloadOffline,
  onRemoveOffline,
  onBatchDownloadOffline,
  onBatchRemoveOffline,
  onSelectSection,
  onOpenAddProvider,
  onRelinkFiles,
}: SearchViewProps) {
  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<BrowseCategory | null>(null);
  const [selectedGenre, setSelectedGenre] = useState<string>('all');
  const [showGenresFolder, setShowGenresFolder] = useState(false);

  const [remoteTracks, setRemoteTracks] = useState<Track[]>([]);
  const [isSearchingServers, setIsSearchingServers] = useState(false);
  const [serverErrors, setServerErrors] = useState<Array<{ serverName: string; error: string }>>([]);

  const targetServers = useMemo(() => {
    const eligible = servers.filter((s) => Boolean(s.serverUrl?.trim()));
    const filterSrc = selectedCategory?.filterSource;
    if (filterSrc && SERVER_SOURCE_TYPES.has(filterSrc as AudioSourceType)) {
      return eligible.filter((s) => s.provider === filterSrc);
    }
    if (filterSrc === 'library' || filterSrc === 'local' || filterSrc === 'offline' || filterSrc === 'favorites') {
      return [];
    }
    return eligible;
  }, [servers, selectedCategory]);

  useEffect(() => {
    if (initialGenre) {
      setSelectedGenre(initialGenre);
      onConsumeInitialGenre?.();
    }
  }, [initialGenre, onConsumeInitialGenre]);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2 || targetServers.length === 0) {
      setRemoteTracks([]);
      setServerErrors([]);
      setIsSearchingServers(false);
      return;
    }

    const controller = new AbortController();
    setIsSearchingServers(true);
    setServerErrors([]);

    const timer = window.setTimeout(() => {
      void searchAllConnectedServers(targetServers, trimmed, {
        limitPerServer: 60,
        preferredFormat,
        preferredBitrate,
        signal: controller.signal,
      }).then((results) => {
        if (controller.signal.aborted) return;
        const collected: Track[] = [];
        const errors: Array<{ serverName: string; error: string }> = [];
        for (const r of results) {
          if (r.tracks.length > 0) {
            collected.push(...r.tracks);
          }
          if (r.error) {
            errors.push({ serverName: r.serverName, error: r.error });
          }
        }
        if (collected.length > 0) {
          onRegisterDiscoveredTracks?.(collected);
        }
        setRemoteTracks(collected);
        setServerErrors(errors);
        setIsSearchingServers(false);
      });
    }, 300);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, targetServers, preferredFormat, preferredBitrate, onRegisterDiscoveredTracks]);

  const genreStats = useMemo(() => {
    const map = new Map<string, { name: string; count: number }>();
    for (const t of tracks) {
      if (t.isLive || t.sourceType === 'radio' || t.sourceType === 'url') continue;
      if (!SERVER_SOURCE_TYPES.has(t.sourceType) && !t.serverId) continue;

      const seenForTrack = new Set<string>();
      const rawGenres =
        Array.isArray(t.genres) && t.genres.length > 0
          ? t.genres
          : t.genre
          ? [t.genre]
          : [];
      for (const g of rawGenres) {
        const clean = normalizeGenreName(g || '');
        if (!clean) continue;
        const key = clean.toLowerCase();
        if (IGNORED_GENRE_LABELS.has(key) || /^\d{4}$/.test(clean)) continue;
        if (seenForTrack.has(key)) continue;
        seenForTrack.add(key);

        const existing = map.get(key);
        if (existing) {
          existing.count += 1;
        } else {
          map.set(key, { name: clean, count: 1 });
        }
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => b.count - a.count || a.name.localeCompare(b.name, 'fr')
    );
  }, [tracks]);

  const hasActiveFilter =
    Boolean(query.trim()) ||
    Boolean(selectedCategory) ||
    selectedGenre !== 'all';

  const { matchingTracks, remoteAddedCount } = useMemo(() => {
    const q = query.trim().toLowerCase();

    const passesFilters = (t: Track, fromRemote: boolean) => {
      if (selectedCategory?.filterSource) {
        if (selectedCategory.filterSource === 'offline' && !t.isOffline) return false;
        else if (
          selectedCategory.filterSource === 'favorites' &&
          !favoriteIds.includes(t.id)
        )
          return false;
        else if (
          selectedCategory.filterSource !== 'offline' &&
          selectedCategory.filterSource !== 'favorites' &&
          t.sourceType !== selectedCategory.filterSource
        )
          return false;
      }

      if (selectedGenre !== 'all') {
        if (t.isLive || t.sourceType === 'radio' || t.sourceType === 'url') return false;
        if (!SERVER_SOURCE_TYPES.has(t.sourceType) && !t.serverId) return false;
        const target = normalizeGenreName(selectedGenre).toLowerCase();
        const tGenres =
          Array.isArray(t.genres) && t.genres.length > 0
            ? t.genres.map((g) => normalizeGenreName(g).toLowerCase())
            : t.genre
            ? [normalizeGenreName(t.genre).toLowerCase()]
            : [];
        if (!tGenres.includes(target)) return false;
      }

      if (!q) return hasActiveFilter;
      if (fromRemote) return true;

      return (
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.album.toLowerCase().includes(q) ||
        (t.genre && t.genre.toLowerCase().includes(q)) ||
        (Array.isArray(t.genres) &&
          t.genres.some((g) => g.toLowerCase().includes(q))) ||
        (t.year && String(t.year).includes(q)) ||
        (t.format && t.format.toLowerCase().includes(q))
      );
    };

    const localMatches = tracks.filter((t) => passesFilters(t, false));
    if (!q || remoteTracks.length === 0) {
      return { matchingTracks: localMatches, remoteAddedCount: 0 };
    }

    const seenIds = new Set(tracks.map((t) => t.id));
    const seenExt = new Set<string>();
    const seenMeta = new Set<string>();
    for (const t of tracks) {
      if (t.externalId) seenExt.add(`${t.sourceType}:${t.serverId || ''}:${t.externalId}`);
      if (t.serverId) {
        seenMeta.add(
          `${t.serverId}:${t.title.trim().toLowerCase()}:${t.artist.trim().toLowerCase()}`
        );
      }
    }

    const extraRemote: Track[] = [];
    for (const rt of remoteTracks) {
      if (!passesFilters(rt, true)) continue;
      const extKey = rt.externalId
        ? `${rt.sourceType}:${rt.serverId || ''}:${rt.externalId}`
        : '';
      const metaKey = rt.serverId
        ? `${rt.serverId}:${rt.title.trim().toLowerCase()}:${rt.artist.trim().toLowerCase()}`
        : '';
      if (seenIds.has(rt.id)) continue;
      if (extKey && seenExt.has(extKey)) continue;
      if (metaKey && seenMeta.has(metaKey)) continue;
      seenIds.add(rt.id);
      if (extKey) seenExt.add(extKey);
      if (metaKey) seenMeta.add(metaKey);
      extraRemote.push(rt);
    }

    return {
      matchingTracks: [...localMatches, ...extraRemote],
      remoteAddedCount: extraRemote.length,
    };
  }, [
    tracks,
    remoteTracks,
    query,
    selectedCategory,
    selectedGenre,
    favoriteIds,
    hasActiveFilter,
  ]);

  const matchingPlaylists = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return playlists.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q)
    );
  }, [playlists, query]);

  const clearAllFilters = () => {
    setQuery('');
    setSelectedCategory(null);
    setSelectedGenre('all');
    setShowGenresFolder(false);
    setRemoteTracks([]);
    setServerErrors([]);
  };

  return (
    <div className="space-y-6">
      {/* Bold Header + White Search Input */}
      <div className="space-y-4 pt-1">
        <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-white">
          Rechercher
        </h1>

        <div className="relative">
          <Search className="w-5 h-5 text-zinc-600 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Artiste, titre, genre, année ou playlist"
            className="w-full h-12 pl-11 pr-10 rounded-xl bg-white text-zinc-950 placeholder:text-zinc-600 font-medium text-sm sm:text-base shadow-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
          />
          {hasActiveFilter && (
            <button
              onClick={clearAllFilters}
              aria-label="Effacer les filtres"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-zinc-600 hover:text-zinc-950"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Category Grid / Genres Folder / Results */}
      {!hasActiveFilter && !showGenresFolder ? (
        <section>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
            {BROWSE_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                onClick={() => {
                  if (cat.jumpToSection) {
                    onSelectSection(cat.jumpToSection);
                  } else if (cat.openGenresFolder) {
                    setShowGenresFolder(true);
                  } else {
                    setSelectedCategory(cat);
                  }
                }}
                className={`relative h-24 sm:h-28 rounded-xl bg-gradient-to-br ${cat.gradient} p-3.5 text-left overflow-hidden shadow-md active:scale-[0.98] transition-transform`}
              >
                <span className="font-display text-sm sm:text-base font-bold text-white leading-snug block max-w-[85%]">
                  {cat.label}
                </span>
              </button>
            ))}
          </div>
        </section>
      ) : !hasActiveFilter && showGenresFolder ? (
        <section className="space-y-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setShowGenresFolder(false)}
              aria-label="Retour"
              className="w-9 h-9 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 flex items-center justify-center text-zinc-200 transition-colors shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <h2 className="font-display text-lg font-bold text-white">Genres</h2>
              <p className="text-xs text-zinc-400">
                Genres issus de vos serveurs ({genreStats.length})
              </p>
            </div>
          </div>

          {genreStats.length === 0 ? (
            <div className="rounded-2xl border border-white/8 bg-[#12151C] p-8 text-center text-sm text-zinc-400">
              Aucun genre serveur disponible pour le moment. Synchronisez un serveur (Plex, Kodi, PlayOn, Subsonic ou Amazon Music) pour voir vos genres ici.
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
              {genreStats.map((g, idx) => (
                <button
                  key={g.name}
                  onClick={() => setSelectedGenre(g.name)}
                  className={`relative h-24 sm:h-28 rounded-xl bg-gradient-to-br ${
                    GENRE_GRADIENTS[idx % GENRE_GRADIENTS.length]
                  } p-3.5 text-left overflow-hidden shadow-md active:scale-[0.98] transition-transform flex flex-col justify-between`}
                >
                  <span className="font-display text-sm sm:text-base font-bold text-white leading-snug block max-w-[90%] truncate">
                    {g.name}
                  </span>
                  <span className="text-xs font-medium text-white/80 font-mono-tabular">
                    {g.count} titre{g.count > 1 ? 's' : ''}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>
      ) : (
        <div className="space-y-6">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm text-zinc-300">
                <span className="font-display text-base sm:text-lg font-bold text-white">
                  {selectedCategory
                    ? selectedCategory.label
                    : selectedGenre !== 'all'
                    ? selectedGenre
                    : 'Résultats'}
                </span>
                {selectedCategory && selectedGenre !== 'all' && <span>· {selectedGenre}</span>}
                <span className="text-zinc-400 font-mono-tabular">
                  · {matchingTracks.length} titre{matchingTracks.length > 1 ? 's' : ''}
                </span>
                {isSearchingServers && (
                  <span className="inline-flex items-center gap-1.5 text-xs text-amber-300">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Recherche sur {targetServers.length} serveur{targetServers.length > 1 ? 's' : ''}…
                  </span>
                )}
                {!isSearchingServers && remoteAddedCount > 0 && (
                  <span className="inline-flex items-center gap-1 text-xs text-zinc-400">
                    <Server className="w-3.5 h-3.5 text-amber-400" />
                    dont {remoteAddedCount} sur serveur{targetServers.length > 1 ? 's' : ''}
                  </span>
                )}
              </div>
              <button
                onClick={clearAllFilters}
                className="text-xs font-medium text-amber-400 hover:text-amber-300"
              >
                Réinitialiser les filtres
              </button>
            </div>

            {!isSearchingServers && serverErrors.length > 0 && (
              <p className="text-xs text-zinc-400">
                Serveur{serverErrors.length > 1 ? 's' : ''} non joignable{serverErrors.length > 1 ? 's' : ''} :{' '}
                {serverErrors.map((e) => e.serverName).join(', ')}
              </p>
            )}
          </div>

          {matchingPlaylists.length > 0 && (
            <section className="space-y-3">
              <h2 className="font-display text-base font-bold text-white">Playlists</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {matchingPlaylists.map((pl) => {
                  const firstTrack = tracks.find((t) => pl.trackIds.includes(t.id));
                  return (
                    <button
                      key={pl.id}
                      onClick={() => onSelectSection('playlists', pl.id)}
                      className="flex items-center gap-3 p-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] text-left transition-colors"
                    >
                      <TrackArtwork
                        artworkUrl={pl.artworkUrl || firstTrack?.artworkUrl}
                        title={pl.name}
                        sourceType={pl.sourceProvider || 'library'}
                        size="md"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold text-white truncate">
                          {pl.name}
                        </div>
                        <div className="text-xs text-zinc-400 truncate">
                          {pl.trackIds.length} titres
                        </div>
                      </div>
                      <Play className="w-4 h-4 text-amber-400 mr-2 shrink-0" />
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          <TrackList
            tracks={matchingTracks}
            currentTrackId={currentTrack?.id ?? null}
            isPlaying={isPlaying}
            favoriteIds={favoriteIds}
            playlists={playlists}
            downloadingIds={downloadingIds}
            emptyTitle="Aucun résultat trouvé"
            emptySubtitle="Modifiez le genre, l'année ou le mot-clé recherché."
            onPlayTrack={onPlayTrack}
            onShufflePlay={onShufflePlay}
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
        </div>
      )}
    </div>
  );
});
