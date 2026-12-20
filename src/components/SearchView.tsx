import { memo, useEffect, useMemo, useState } from 'react';
import { Calendar, Disc3, Play, Search, X } from 'lucide-react';
import { AudioSourceType, NavSection, Playlist, Track } from '../types/audio';
import { TrackArtwork } from './TrackArtwork';
import { TrackList } from './TrackList';

interface SearchViewProps {
  tracks: Track[];
  playlists: Playlist[];
  favoriteIds: string[];
  downloadingIds: Record<string, boolean>;
  currentTrack: Track | null;
  isPlaying: boolean;
  initialGenre?: string | null;
  onConsumeInitialGenre?: () => void;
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
];

export const SearchView = memo(function SearchView({
  tracks,
  playlists,
  favoriteIds,
  downloadingIds,
  currentTrack,
  isPlaying,
  initialGenre,
  onConsumeInitialGenre,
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
  const [selectedYear, setSelectedYear] = useState<string>('all');

  useEffect(() => {
    if (initialGenre) {
      setSelectedGenre(initialGenre);
      onConsumeInitialGenre?.();
    }
  }, [initialGenre, onConsumeInitialGenre]);

  const availableGenres = useMemo(() => {
    const set = new Set<string>();
    for (const t of tracks) {
      if (Array.isArray(t.genres) && t.genres.length > 0) {
        for (const g of t.genres) {
          if (g && g.trim()) set.add(g.trim());
        }
      } else if (t.genre && t.genre.trim()) {
        set.add(t.genre.trim());
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [tracks]);

  const availableYears = useMemo(() => {
    const set = new Set<number>();
    for (const t of tracks) {
      if (t.year && t.year > 1900) set.add(t.year);
    }
    return Array.from(set).sort((a, b) => b - a);
  }, [tracks]);

  const hasActiveFilter =
    Boolean(query.trim()) ||
    Boolean(selectedCategory) ||
    selectedGenre !== 'all' ||
    selectedYear !== 'all';

  const matchingTracks = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tracks.filter((t) => {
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
        const target = selectedGenre.toLowerCase();
        const tGenres =
          Array.isArray(t.genres) && t.genres.length > 0
            ? t.genres.map((g) => g.toLowerCase())
            : t.genre
            ? [t.genre.toLowerCase()]
            : [];
        if (!tGenres.includes(target)) return false;
      }

      if (selectedYear !== 'all') {
        if (String(t.year || '') !== selectedYear) return false;
      }

      if (!q) return hasActiveFilter;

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
    });
  }, [
    tracks,
    query,
    selectedCategory,
    selectedGenre,
    selectedYear,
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
    setSelectedYear('all');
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

        {/* Genre & Year Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <label className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-[#151820] border border-white/10">
            <Disc3 className="w-4 h-4 text-amber-400 shrink-0" />
            <span className="text-xs font-medium text-zinc-400 shrink-0">Genre</span>
            <select
              value={selectedGenre}
              onChange={(e) => setSelectedGenre(e.target.value)}
              aria-label="Filtrer par genre"
              className="flex-1 bg-transparent text-xs sm:text-sm font-medium text-white focus:outline-none cursor-pointer"
            >
              <option value="all" className="bg-[#151820] text-white">
                Tous les genres ({availableGenres.length})
              </option>
              {availableGenres.map((genre) => (
                <option key={genre} value={genre} className="bg-[#151820] text-white">
                  {genre}
                </option>
              ))}
            </select>
          </label>

          <label className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-[#151820] border border-white/10">
            <Calendar className="w-4 h-4 text-amber-400 shrink-0" />
            <span className="text-xs font-medium text-zinc-400 shrink-0">Année</span>
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(e.target.value)}
              aria-label="Filtrer par année"
              className="flex-1 bg-transparent text-xs sm:text-sm font-medium text-white focus:outline-none cursor-pointer"
            >
              <option value="all" className="bg-[#151820] text-white">
                Toutes les années ({availableYears.length})
              </option>
              {availableYears.map((yr) => (
                <option key={yr} value={String(yr)} className="bg-[#151820] text-white">
                  {yr}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {/* Category Grid */}
      {!hasActiveFilter ? (
        <section className="space-y-3">
          <h2 className="font-display text-base font-bold text-white">
            Parcourir par source et format
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
            {BROWSE_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                onClick={() => {
                  if (cat.jumpToSection) {
                    onSelectSection(cat.jumpToSection);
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
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs sm:text-sm text-zinc-300">
              <span className="font-display text-base sm:text-lg font-bold text-white">
                {selectedCategory ? selectedCategory.label : 'Résultats'}
              </span>
              {selectedGenre !== 'all' && <span>· {selectedGenre}</span>}
              {selectedYear !== 'all' && <span>· {selectedYear}</span>}
              <span className="text-zinc-400 font-mono-tabular">
                · {matchingTracks.length} titre{matchingTracks.length > 1 ? 's' : ''}
              </span>
            </div>
            <button
              onClick={clearAllFilters}
              className="text-xs font-medium text-amber-400 hover:text-amber-300"
            >
              Réinitialiser les filtres
            </button>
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
