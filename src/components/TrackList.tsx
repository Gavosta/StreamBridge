import { memo, RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  Download,
  FileText,
  Heart,
  Image as ImageIcon,
  ListPlus,
  Loader2,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Shuffle,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { AudioSourceType, Playlist, Track } from '../types/audio';
import {
  formatDuration,
  formatFileSize,
  formatSourceLabel,
} from '../utils/formatters';
import { AlphabetIndexRail } from './AlphabetIndexRail';
import { TrackArtwork } from './TrackArtwork';

function getAlphaBucket(value: string): string {
  const normalized = value
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  const ch = normalized.charAt(0);
  return ch >= 'A' && ch <= 'Z' ? ch : '#';
}

interface TrackListProps {
  tracks: Track[];
  currentTrackId: string | null;
  isPlaying: boolean;
  favoriteIds: string[];
  playlists: Playlist[];
  downloadingIds?: Record<string, boolean>;
  activePlaylistId?: string | null;
  emptyTitle: string;
  emptySubtitle: string;
  onPlayTrack: (track: Track, contextTracks: Track[]) => void;
  onShufflePlay?: (contextTracks: Track[]) => void;
  onTogglePlayPause: () => void;
  onToggleFavorite: (trackId: string) => void;
  onAddToQueue: (trackId: string, playNext?: boolean) => void;
  onAddTrackToPlaylist: (playlistId: string, trackId: string) => void;
  onRemoveFromPlaylist?: (playlistId: string, trackId: string) => void;
  onDeleteTrack: (trackId: string) => void;
  onDownloadOffline?: (track: Track) => void;
  onRemoveOffline?: (trackId: string) => void;
  onBatchDownloadOffline?: (trackIds: string[]) => void;
  onBatchRemoveOffline?: (trackIds: string[]) => void;
  onRelinkFiles: () => void;
  onOpenAddSource: () => void;
  groupByAlphabet?: 'title' | 'artist' | null;
  onChangeAlphabetSort?: (mode: 'title' | 'artist') => void;
  scrollContainerRef?: RefObject<HTMLElement | null>;
  constrainedScroll?: boolean;
}

const VIRTUAL_ROW_HEIGHT = 61;

interface TrackRowProps {
  track: Track;
  index: number;
  rowRef?: (el: HTMLDivElement | null) => void;
  menuAbove?: boolean;
  fixedHeight?: boolean;
  isCurrent: boolean;
  isPlaying: boolean;
  isFav: boolean;
  isMenuOpen: boolean;
  isDownloading: boolean;
  isSelected: boolean;
  selectionMode: boolean;
  playlists: Playlist[];
  activePlaylistId?: string | null;
  allTracks: Track[];
  onToggleSelect: (id: string) => void;
  onSetOpenMenuId: (id: string | null) => void;
  onPlayTrack: (track: Track, contextTracks: Track[]) => void;
  onTogglePlayPause: () => void;
  onToggleFavorite: (trackId: string) => void;
  onAddToQueue: (trackId: string, playNext?: boolean) => void;
  onAddTrackToPlaylist: (playlistId: string, trackId: string) => void;
  onRemoveFromPlaylist?: (playlistId: string, trackId: string) => void;
  onDeleteTrack: (trackId: string) => void;
  onDownloadOffline?: (track: Track) => void;
  onRemoveOffline?: (trackId: string) => void;
  onRelinkFiles: () => void;
}

const TrackRow = memo(function TrackRow({
  track,
  index,
  rowRef,
  menuAbove = false,
  fixedHeight = false,
  isCurrent,
  isPlaying,
  isFav,
  isMenuOpen,
  isDownloading,
  isSelected,
  selectionMode,
  playlists,
  activePlaylistId,
  allTracks,
  onToggleSelect,
  onSetOpenMenuId,
  onPlayTrack,
  onTogglePlayPause,
  onToggleFavorite,
  onAddToQueue,
  onAddTrackToPlaylist,
  onRemoveFromPlaylist,
  onDeleteTrack,
  onDownloadOffline,
  onRemoveOffline,
  onRelinkFiles,
}: TrackRowProps) {
  return (
    <div
      ref={rowRef}
      className={`group grid grid-cols-[1fr_auto] sm:grid-cols-[40px_minmax(0,2.2fr)_minmax(0,1.2fr)_72px_156px] items-center gap-3 sm:gap-4 px-3 sm:px-4 transition-colors ${
        fixedHeight
          ? 'h-[61px] border-b border-white/5 box-border'
          : 'py-2.5'
      } ${
        isSelected
          ? 'bg-emerald-500/10'
          : isCurrent
          ? 'bg-amber-500/8'
          : 'hover:bg-white/[0.03]'
      }`}
    >
      {/* Index / Checkbox (desktop) */}
      <div className="hidden sm:flex items-center justify-center">
        {selectionMode ? (
          track.isLive ? (
            <span className="text-[11px] text-zinc-600">—</span>
          ) : (
            <button
              onClick={() => onToggleSelect(track.id)}
              aria-label={
                isSelected
                  ? `Désélectionner ${track.title}`
                  : `Sélectionner ${track.title}`
              }
              className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors ${
                isSelected ? 'text-emerald-400' : 'text-zinc-500 hover:text-zinc-200'
              }`}
            >
              {isSelected ? (
                <div className="w-5 h-5 rounded-md bg-emerald-500 text-zinc-950 flex items-center justify-center">
                  <Check className="w-3.5 h-3.5 stroke-[3]" />
                </div>
              ) : (
                <Square className="w-5 h-5" />
              )}
            </button>
          )
        ) : (
          <button
            onClick={() =>
              isCurrent ? onTogglePlayPause() : onPlayTrack(track, allTracks)
            }
            aria-label={
              isCurrent && isPlaying
                ? `Mettre en pause ${track.title}`
                : `Lire ${track.title}`
            }
            className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-100 transition-colors"
          >
            {isCurrent && isPlaying ? (
              <Pause className="w-4 h-4 text-amber-400 fill-amber-400" />
            ) : isCurrent ? (
              <Play className="w-4 h-4 text-amber-400 fill-amber-400" />
            ) : (
              <>
                <span className="font-mono-tabular text-xs text-zinc-500 group-hover:hidden">
                  {String(index + 1).padStart(2, '0')}
                </span>
                <Play className="w-4 h-4 hidden group-hover:block text-zinc-100 fill-zinc-100" />
              </>
            )}
          </button>
        )}
      </div>

      {/* Artwork + Title/Artist */}
      <div
        onClick={() => {
          if (selectionMode && !track.isLive) {
            onToggleSelect(track.id);
            return;
          }
          if (track.needsRelink && !track.isOffline) {
            onRelinkFiles();
          } else if (isCurrent) {
            onTogglePlayPause();
          } else {
            onPlayTrack(track, allTracks);
          }
        }}
        className="flex items-center gap-3 min-w-0 cursor-pointer"
      >
        {selectionMode && !track.isLive && (
          <span className="sm:hidden shrink-0">
            {isSelected ? (
              <span className="w-5 h-5 rounded-md bg-emerald-500 text-zinc-950 flex items-center justify-center">
                <Check className="w-3.5 h-3.5 stroke-[3]" />
              </span>
            ) : (
              <Square className="w-5 h-5 text-zinc-500" />
            )}
          </span>
        )}

        <div className="relative shrink-0">
          <TrackArtwork
            trackId={track.id}
            artworkUrl={track.artworkUrl}
            hasCachedArtwork={track.hasCachedArtwork}
            title={track.title}
            sourceType={track.sourceType}
            size="sm"
            isPlaying={isCurrent && isPlaying}
          />
          {isCurrent && !selectionMode && (
            <span className="sm:hidden absolute inset-0 bg-black/50 rounded-lg flex items-center justify-center">
              {isPlaying ? (
                <Pause className="w-4 h-4 text-amber-400 fill-amber-400" />
              ) : (
                <Play className="w-4 h-4 text-amber-400 fill-amber-400" />
              )}
            </span>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div
            className={`text-sm font-medium truncate ${
              isCurrent ? 'text-amber-400' : 'text-zinc-100'
            }`}
          >
            {track.title}
          </div>
          <div className="text-xs text-zinc-400 truncate flex items-center gap-1.5">
            <span className="truncate">{track.artist}</span>
            {track.genre && (
              <>
                <span aria-hidden="true" className="hidden md:inline">
                  ·
                </span>
                <span className="truncate text-zinc-500 hidden md:inline">
                  {track.genre}
                </span>
              </>
            )}
            {track.year && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono-tabular text-zinc-500 shrink-0">
                  {track.year}
                </span>
              </>
            )}
            {track.isOffline && (
              <>
                <span aria-hidden="true" className="sm:hidden">
                  ·
                </span>
                <span className="text-emerald-400 whitespace-nowrap sm:hidden">
                  Hors ligne
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Unboxed Source & Cache Metadata */}
      <div className="hidden sm:flex items-center gap-1.5 text-xs text-zinc-400 min-w-0">
        {track.needsRelink && !track.isOffline ? (
          <button
            onClick={onRelinkFiles}
            className="inline-flex items-center gap-1.5 text-amber-400 hover:text-amber-300 font-medium whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Réimporter le fichier</span>
          </button>
        ) : (
          <div className="flex items-center gap-1.5 truncate">
            <span className="truncate">
              {formatSourceLabel(track.sourceType)}
              {track.format ? ` · ${track.format}` : ''}
              {track.bitrate ? ` · ${track.bitrate}` : ''}
              {track.sampleRate ? ` · ${(track.sampleRate / 1000).toFixed(track.sampleRate % 1000 === 0 ? 0 : 1)} kHz` : ''}
              {track.offlineSizeBytes || track.fileSize
                ? ` · ${formatFileSize(track.offlineSizeBytes || track.fileSize)}`
                : ''}
            </span>
            {(track.lyrics || track.hasCachedLyrics) && (
              <span
                title={
                  track.hasCachedLyrics
                    ? 'Paroles en cache hors ligne'
                    : 'Paroles disponibles'
                }
                className={`shrink-0 inline-flex items-center ${
                  track.hasCachedLyrics ? 'text-emerald-400' : 'text-zinc-500'
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
              </span>
            )}
            {track.hasCachedArtwork && (
              <span
                title="Pochette en cache hors ligne"
                className="shrink-0 inline-flex items-center text-emerald-400"
              >
                <ImageIcon className="w-3.5 h-3.5" />
              </span>
            )}
          </div>
        )}
      </div>

      {/* Duration */}
      <div className="hidden sm:block text-right font-mono-tabular text-xs text-zinc-400">
        {track.isLive ? (
          <span className="text-amber-400 font-medium">LIVE</span>
        ) : (
          formatDuration(track.duration)
        )}
      </div>

      {/* Actions */}
      <div className="relative flex items-center justify-end gap-0.5">
        {!track.isLive && onDownloadOffline && onRemoveOffline && (
          <button
            onClick={() =>
              track.isOffline ? onRemoveOffline(track.id) : onDownloadOffline(track)
            }
            aria-label={
              track.isOffline
                ? 'Disponible hors ligne (cliquer pour retirer)'
                : 'Mettre en cache hors ligne (320 kbps)'
            }
            title={
              track.isOffline
                ? 'En cache hors ligne (320 kbps)'
                : 'Mettre en cache (320 kbps + paroles/image)'
            }
            className={`min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center transition-colors ${
              track.isOffline
                ? 'text-emerald-400 hover:bg-emerald-500/10'
                : 'text-zinc-500 hover:text-zinc-200 hover:bg-white/6'
            }`}
          >
            {isDownloading ? (
              <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
            ) : track.isOffline ? (
              <CheckCircle2 className="w-4 h-4" />
            ) : (
              <Download className="w-4 h-4" />
            )}
          </button>
        )}

        <button
          onClick={() => onToggleFavorite(track.id)}
          aria-label={isFav ? 'Retirer des favoris' : 'Ajouter aux favoris'}
          className={`min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center transition-colors ${
            isFav
              ? 'text-amber-400 hover:bg-amber-500/10'
              : 'text-zinc-500 hover:text-zinc-200 hover:bg-white/6'
          }`}
        >
          <Heart className={`w-4 h-4 ${isFav ? 'fill-amber-400' : ''}`} />
        </button>

        <button
          onClick={() => onAddToQueue(track.id, false)}
          aria-label={`Lire ${track.title} ensuite`}
          title="Ajouter à suivre"
          className="hidden md:flex min-w-[36px] min-h-[36px] rounded-lg items-center justify-center text-zinc-500 hover:text-zinc-200 hover:bg-white/6 transition-colors"
        >
          <ListPlus className="w-4 h-4" />
        </button>

        <button
          onClick={() => onSetOpenMenuId(isMenuOpen ? null : track.id)}
          aria-label="Options du titre"
          className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center text-zinc-500 hover:text-zinc-200 hover:bg-white/6 transition-colors"
        >
          <MoreHorizontal className="w-4 h-4" />
        </button>

        {isMenuOpen && (
          <>
            <div
              className="fixed inset-0 z-20"
              onClick={() => onSetOpenMenuId(null)}
            />
            <div
              className={`absolute right-0 ${
                menuAbove ? 'bottom-10' : 'top-10'
              } z-30 w-60 rounded-xl bg-[#181C24] border border-white/12 shadow-xl py-1.5 text-sm`}
            >
              <button
                onClick={() => {
                  onAddToQueue(track.id, true);
                  onSetOpenMenuId(null);
                }}
                className="w-full px-3.5 py-2 text-left text-zinc-200 hover:bg-white/6 transition-colors"
              >
                Lire ensuite
              </button>
              <button
                onClick={() => {
                  onAddToQueue(track.id, false);
                  onSetOpenMenuId(null);
                }}
                className="w-full px-3.5 py-2 text-left text-zinc-200 hover:bg-white/6 transition-colors"
              >
                Ajouter à suivre
              </button>

              {!track.isLive && onDownloadOffline && onRemoveOffline && (
                <button
                  onClick={() => {
                    if (track.isOffline) onRemoveOffline(track.id);
                    else onDownloadOffline(track);
                    onSetOpenMenuId(null);
                  }}
                  className="w-full px-3.5 py-2 text-left text-emerald-300 hover:bg-white/6 transition-colors"
                >
                  {track.isOffline
                    ? 'Retirer du cache hors ligne'
                    : 'Mettre en cache (320 kbps)'}
                </button>
              )}

              {playlists.length > 0 && (
                <div className="border-t border-white/8 mt-1 pt-1">
                  <div className="px-3.5 py-1 text-[11px] font-medium text-zinc-500">
                    Ajouter à la playlist
                  </div>
                  {playlists.map((pl) => (
                    <button
                      key={pl.id}
                      onClick={() => {
                        onAddTrackToPlaylist(pl.id, track.id);
                        onSetOpenMenuId(null);
                      }}
                      className="w-full px-3.5 py-1.5 text-left text-zinc-300 hover:bg-white/6 truncate transition-colors"
                    >
                      {pl.name}
                    </button>
                  ))}
                </div>
              )}

              {activePlaylistId &&
                activePlaylistId !== 'favorites' &&
                activePlaylistId !== 'offline' &&
                onRemoveFromPlaylist && (
                  <button
                    onClick={() => {
                      onRemoveFromPlaylist(activePlaylistId, track.id);
                      onSetOpenMenuId(null);
                    }}
                    className="w-full px-3.5 py-2 text-left text-zinc-300 hover:bg-white/6 border-t border-white/8 mt-1 transition-colors"
                  >
                    Retirer de la playlist
                  </button>
                )}

              {track.sourceType !== 'library' && (
                <button
                  onClick={() => {
                    onDeleteTrack(track.id);
                    onSetOpenMenuId(null);
                  }}
                  className="w-full px-3.5 py-2 text-left text-red-400 hover:bg-red-500/10 border-t border-white/8 mt-1 flex items-center gap-2 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Supprimer</span>
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
});

export const TrackList = memo(function TrackList({
  tracks,
  currentTrackId,
  isPlaying,
  favoriteIds,
  playlists,
  downloadingIds = {},
  activePlaylistId,
  emptyTitle,
  emptySubtitle,
  onPlayTrack,
  onShufflePlay,
  onTogglePlayPause,
  onToggleFavorite,
  onAddToQueue,
  onAddTrackToPlaylist,
  onRemoveFromPlaylist,
  onDeleteTrack,
  onDownloadOffline,
  onRemoveOffline,
  onBatchDownloadOffline,
  onBatchRemoveOffline,
  onRelinkFiles,
  onOpenAddSource,
  groupByAlphabet = null,
  onChangeAlphabetSort,
  scrollContainerRef,
  constrainedScroll = false,
}: TrackListProps) {
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedSource, setSelectedSource] = useState<'all' | AudioSourceType>('all');
  const [activeLetter, setActiveLetter] = useState<string | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(560);
  const letterAnchorRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const internalListScrollRef = useRef<HTMLDivElement | null>(null);

  const favoriteSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);

  const provenanceOptions = useMemo(() => {
    const counts = new Map<AudioSourceType, number>();
    for (const tr of tracks) {
      counts.set(tr.sourceType, (counts.get(tr.sourceType) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([sourceType, count]) => ({
        key: sourceType,
        label: formatSourceLabel(sourceType),
        count,
      }))
      .sort((a, b) => a.label.localeCompare(b.label, 'fr', { sensitivity: 'base' }));
  }, [tracks]);

  const effectiveSelectedSource: 'all' | AudioSourceType = useMemo(() => {
    if (selectedSource === 'all') return 'all';
    return provenanceOptions.some((opt) => opt.key === selectedSource)
      ? selectedSource
      : 'all';
  }, [selectedSource, provenanceOptions]);

  const filteredTracks = useMemo(() => {
    if (effectiveSelectedSource === 'all') return tracks;
    return tracks.filter((tr) => tr.sourceType === effectiveSelectedSource);
  }, [tracks, effectiveSelectedSource]);

  const alphaData = useMemo(() => {
    if (!groupByAlphabet) {
      return {
        sortedTracks: filteredTracks,
        letters: [] as string[],
        firstLetterByTrackId: new Map<string, string>(),
        firstIndexByLetter: new Map<string, number>(),
      };
    }

    const bucketMap = new Map<string, Track[]>();
    const sortField = (tr: Track) =>
      (groupByAlphabet === 'artist' ? tr.artist : tr.title) || tr.title || '';

    const sorted = [...filteredTracks].sort((a, b) => {
      const ba = getAlphaBucket(sortField(a));
      const bb = getAlphaBucket(sortField(b));
      if (ba !== bb) {
        if (ba === '#') return -1;
        if (bb === '#') return 1;
        return ba.localeCompare(bb);
      }
      return sortField(a).localeCompare(sortField(b), 'fr', { sensitivity: 'base' });
    });

    for (const tr of sorted) {
      const b = getAlphaBucket(sortField(tr));
      const arr = bucketMap.get(b);
      if (arr) arr.push(tr);
      else bucketMap.set(b, [tr]);
    }

    const letters = Array.from(bucketMap.keys()).sort((a, b) => {
      if (a === '#') return -1;
      if (b === '#') return 1;
      return a.localeCompare(b);
    });

    const firstLetterByTrackId = new Map<string, string>();
    const firstIndexByLetter = new Map<string, number>();
    let idx = 0;
    for (const letter of letters) {
      const items = bucketMap.get(letter) || [];
      if (items[0]) {
        firstLetterByTrackId.set(items[0].id, letter);
        firstIndexByLetter.set(letter, idx);
      }
      idx += items.length;
    }

    return { sortedTracks: sorted, letters, firstLetterByTrackId, firstIndexByLetter };
  }, [filteredTracks, groupByAlphabet]);

  const orderedTracks = groupByAlphabet ? alphaData.sortedTracks : filteredTracks;
  const totalOrdered = orderedTracks.length;
  const playableOrderedCount = useMemo(
    () => orderedTracks.filter((t) => !t.needsRelink || t.isOffline).length,
    [orderedTracks]
  );
  const selectedProvenanceLabel =
    effectiveSelectedSource === 'all'
      ? 'Toutes'
      : formatSourceLabel(effectiveSelectedSource);
  const isVirtualized = Boolean(constrainedScroll && totalOrdered > 80);

  const letterRefCallbacks = useMemo(() => {
    const callbacks: Record<string, (el: HTMLDivElement | null) => void> = {};
    for (const letter of alphaData.letters) {
      callbacks[letter] = (el) => {
        letterAnchorRefs.current[letter] = el;
      };
    }
    return callbacks;
  }, [alphaData.letters]);

  useEffect(() => {
    if (!groupByAlphabet || alphaData.letters.length === 0) {
      setActiveLetter(null);
      return;
    }
    setActiveLetter((prev) =>
      prev && alphaData.letters.includes(prev) ? prev : alphaData.letters[0]
    );
  }, [groupByAlphabet, alphaData.letters]);

  useEffect(() => {
    if (!constrainedScroll) return;
    const el = internalListScrollRef.current;
    if (!el) return;

    const measure = () => {
      if (el.clientHeight > 0) {
        setViewportHeight(el.clientHeight);
      }
    };
    measure();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', measure, { passive: true });
    return () => window.removeEventListener('resize', measure);
  }, [constrainedScroll, totalOrdered]);

  useEffect(() => {
    const container = constrainedScroll
      ? internalListScrollRef.current
      : (scrollContainerRef?.current ?? null);
    if (!constrainedScroll && (!groupByAlphabet || alphaData.letters.length === 0)) return;
    let rafId = 0;

    const updateFromScroll = () => {
      rafId = 0;
      if (constrainedScroll && container) {
        const nextTop = container.scrollTop;
        if (isVirtualized) {
          setScrollTop(nextTop);
        }
        if (groupByAlphabet && alphaData.letters.length > 0) {
          if (isVirtualized) {
            const topIdx = Math.min(
              Math.max(0, totalOrdered - 1),
              Math.floor((nextTop + 12) / VIRTUAL_ROW_HEIGHT)
            );
            const tr = orderedTracks[topIdx];
            if (tr) {
              const field =
                (groupByAlphabet === 'artist' ? tr.artist : tr.title) || tr.title || '';
              setActiveLetter(getAlphaBucket(field));
            }
            return;
          }
        }
      }

      if (!groupByAlphabet || alphaData.letters.length === 0) return;
      const topThreshold = container
        ? container.getBoundingClientRect().top + (constrainedScroll ? 28 : 96)
        : 96;
      let current = alphaData.letters[0];
      for (const letter of alphaData.letters) {
        const el = letterAnchorRefs.current[letter];
        if (!el) continue;
        if (el.getBoundingClientRect().top <= topThreshold) {
          current = letter;
        } else {
          break;
        }
      }
      setActiveLetter(current);
    };

    const onScroll = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(updateFromScroll);
      }
    };

    const target: EventTarget = container || window;
    target.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      target.removeEventListener('scroll', onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [
    groupByAlphabet,
    alphaData.letters,
    scrollContainerRef,
    constrainedScroll,
    isVirtualized,
    orderedTracks,
    totalOrdered,
  ]);

  const handleSelectLetter = useCallback(
    (letter: string, smooth = true) => {
      setActiveLetter(letter);
      const container = constrainedScroll
        ? internalListScrollRef.current
        : (scrollContainerRef?.current ?? null);

      if (isVirtualized && container) {
        const idx = alphaData.firstIndexByLetter.get(letter);
        if (typeof idx === 'number') {
          const targetTop = idx * VIRTUAL_ROW_HEIGHT;
          container.scrollTo({
            top: targetTop,
            behavior: smooth ? 'smooth' : 'auto',
          });
          setScrollTop(targetTop);
        }
        return;
      }

      const el = letterAnchorRefs.current[letter];
      if (!el) return;
      if (container) {
        const containerRect = container.getBoundingClientRect();
        const elRect = el.getBoundingClientRect();
        const targetTop = container.scrollTop + (elRect.top - containerRect.top);
        container.scrollTo({
          top: Math.max(0, targetTop),
          behavior: smooth ? 'smooth' : 'auto',
        });
      } else {
        el.scrollIntoView({
          behavior: smooth ? 'smooth' : 'auto',
          block: 'start',
        });
      }
    },
    [constrainedScroll, scrollContainerRef, isVirtualized, alphaData.firstIndexByLetter]
  );

  const selectableIds = useMemo(
    () => filteredTracks.filter((t) => !t.isLive).map((t) => t.id),
    [filteredTracks]
  );

  const selectableSet = useMemo(() => new Set(selectableIds), [selectableIds]);

  const visibleSelectedIds = useMemo(
    () => selectedIds.filter((id) => selectableSet.has(id)),
    [selectedIds, selectableSet]
  );

  const selectedSet = useMemo(() => new Set(visibleSelectedIds), [visibleSelectedIds]);

  const allSelected =
    selectableIds.length > 0 && visibleSelectedIds.length === selectableIds.length;

  const toggleSelectTrack = useCallback((id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }, []);

  const toggleSelectAll = useCallback(() => {
    setSelectedIds((prev) =>
      prev.length === selectableIds.length ? [] : selectableIds
    );
  }, [selectableIds]);

  const exitSelectionMode = useCallback(() => {
    setSelectionMode(false);
    setSelectedIds([]);
  }, []);

  if (tracks.length === 0) {
    return (
      <div className="border border-white/8 bg-[#12151B] rounded-2xl p-10 text-center">
        <h3 className="font-display text-base font-semibold text-zinc-100">
          {emptyTitle}
        </h3>
        <p className="text-sm text-zinc-400 mt-1.5 max-w-md mx-auto">
          {emptySubtitle}
        </p>
        <button
          onClick={onOpenAddSource}
          className="mt-5 inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-sm transition-colors whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>Ajouter un fournisseur</span>
        </button>
      </div>
    );
  }

  const showAlphabetRail = Boolean(groupByAlphabet && alphaData.letters.length > 0);

  const startIdx = isVirtualized
    ? Math.max(0, Math.floor(scrollTop / VIRTUAL_ROW_HEIGHT) - 6)
    : 0;
  const endIdx = isVirtualized
    ? Math.min(totalOrdered, Math.ceil((scrollTop + viewportHeight) / VIRTUAL_ROW_HEIGHT) + 8)
    : totalOrdered;
  const visibleSlice = isVirtualized
    ? orderedTracks.slice(startIdx, endIdx)
    : orderedTracks;

  const listCard = (
    <div
      className={
        constrainedScroll
          ? 'flex-1 min-w-0 min-h-0 flex flex-col border border-white/8 bg-[#11141A] rounded-2xl overflow-hidden'
          : 'border border-white/8 bg-[#11141A] rounded-2xl overflow-visible'
      }
    >
      <div className="hidden sm:grid shrink-0 grid-cols-[40px_minmax(0,2.2fr)_minmax(0,1.2fr)_72px_156px] gap-4 px-4 py-3 border-b border-white/6 text-xs font-medium text-zinc-500">
        <span className="text-center">{selectionMode ? 'Choix' : '#'}</span>
        <span>Titre & Artiste</span>
        <span>Source · Qualité</span>
        <span className="text-right">Durée</span>
        <span className="text-right">Actions</span>
      </div>

      <div
        ref={constrainedScroll ? internalListScrollRef : undefined}
        className={
          constrainedScroll
            ? `flex-1 min-h-0 overflow-y-auto overscroll-contain ${
                isVirtualized ? '' : 'divide-y divide-white/5'
              }`
            : 'divide-y divide-white/5'
        }
      >
        {isVirtualized ? (
          <div style={{ height: totalOrdered * VIRTUAL_ROW_HEIGHT, position: 'relative' }}>
            <div style={{ transform: `translateY(${startIdx * VIRTUAL_ROW_HEIGHT}px)` }}>
              {visibleSlice.map((track, offset) => {
                const idx = startIdx + offset;
                return (
                  <TrackRow
                    key={track.id}
                    track={track}
                    index={idx}
                    fixedHeight
                    menuAbove={totalOrdered > 4 && (idx >= endIdx - 4 || idx >= totalOrdered - 3)}
                    isCurrent={track.id === currentTrackId}
                    isPlaying={isPlaying}
                    isFav={favoriteSet.has(track.id)}
                    isMenuOpen={openMenuId === track.id}
                    isDownloading={Boolean(downloadingIds[track.id])}
                    isSelected={selectedSet.has(track.id)}
                    selectionMode={selectionMode}
                    playlists={playlists}
                    activePlaylistId={activePlaylistId}
                    allTracks={orderedTracks}
                    onToggleSelect={toggleSelectTrack}
                    onSetOpenMenuId={setOpenMenuId}
                    onPlayTrack={onPlayTrack}
                    onTogglePlayPause={onTogglePlayPause}
                    onToggleFavorite={onToggleFavorite}
                    onAddToQueue={onAddToQueue}
                    onAddTrackToPlaylist={onAddTrackToPlaylist}
                    onRemoveFromPlaylist={onRemoveFromPlaylist}
                    onDeleteTrack={onDeleteTrack}
                    onDownloadOffline={onDownloadOffline}
                    onRemoveOffline={onRemoveOffline}
                    onRelinkFiles={onRelinkFiles}
                  />
                );
              })}
            </div>
          </div>
        ) : (
          visibleSlice.map((track, idx) => {
            const anchorLetter = groupByAlphabet
              ? alphaData.firstLetterByTrackId.get(track.id)
              : undefined;
            return (
              <TrackRow
                key={track.id}
                track={track}
                index={idx}
                rowRef={anchorLetter ? letterRefCallbacks[anchorLetter] : undefined}
                menuAbove={totalOrdered > 4 && idx >= totalOrdered - 3}
                isCurrent={track.id === currentTrackId}
                isPlaying={isPlaying}
                isFav={favoriteSet.has(track.id)}
                isMenuOpen={openMenuId === track.id}
                isDownloading={Boolean(downloadingIds[track.id])}
                isSelected={selectedSet.has(track.id)}
                selectionMode={selectionMode}
                playlists={playlists}
                activePlaylistId={activePlaylistId}
                allTracks={orderedTracks}
                onToggleSelect={toggleSelectTrack}
                onSetOpenMenuId={setOpenMenuId}
                onPlayTrack={onPlayTrack}
                onTogglePlayPause={onTogglePlayPause}
                onToggleFavorite={onToggleFavorite}
                onAddToQueue={onAddToQueue}
                onAddTrackToPlaylist={onAddTrackToPlaylist}
                onRemoveFromPlaylist={onRemoveFromPlaylist}
                onDeleteTrack={onDeleteTrack}
                onDownloadOffline={onDownloadOffline}
                onRemoveOffline={onRemoveOffline}
                onRelinkFiles={onRelinkFiles}
              />
            );
          })
        )}
      </div>
    </div>
  );

  return (
    <div
      className={
        constrainedScroll
          ? 'flex-1 min-h-0 flex flex-col gap-2.5'
          : `space-y-2.5 relative ${showAlphabetRail ? 'pr-10 sm:pr-12' : ''}`
      }
    >
      {/* Clean Single-Row Sort & Selection Toolbar */}
      {(onShufflePlay || onBatchDownloadOffline || onBatchRemoveOffline || (groupByAlphabet && onChangeAlphabetSort)) && (
        <div
          className={`flex flex-col gap-2 ${
            constrainedScroll ? 'shrink-0' : ''
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {groupByAlphabet && onChangeAlphabetSort && (
                <div className="inline-flex items-center p-0.5 rounded-xl bg-white/[0.05] border border-white/8">
                  <button
                    type="button"
                    onClick={() => onChangeAlphabetSort('title')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                      groupByAlphabet === 'title'
                        ? 'bg-amber-500 text-zinc-950 font-semibold'
                        : 'text-zinc-300 hover:text-white'
                    }`}
                  >
                    A–Z Titre
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeAlphabetSort('artist')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                      groupByAlphabet === 'artist'
                        ? 'bg-amber-500 text-zinc-950 font-semibold'
                        : 'text-zinc-300 hover:text-white'
                    }`}
                  >
                    A–Z Artiste
                  </button>
                </div>
              )}

              {provenanceOptions.length > 0 && (
                <div className="relative inline-flex items-center">
                  <select
                    value={effectiveSelectedSource}
                    onChange={(e) =>
                      setSelectedSource(e.target.value as 'all' | AudioSourceType)
                    }
                    aria-label="Sélectionner la provenance"
                    className="appearance-none min-h-[34px] pl-2.5 pr-7 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/8 text-xs font-medium text-zinc-200 focus:outline-none focus:border-amber-500/60 transition-colors cursor-pointer"
                  >
                    <option value="all" className="bg-[#12151B] text-zinc-100">
                      Toutes ({tracks.length})
                    </option>
                    {provenanceOptions.map((opt) => (
                      <option
                        key={opt.key}
                        value={opt.key}
                        className="bg-[#12151B] text-zinc-100"
                      >
                        {opt.label} ({opt.count})
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="w-3.5 h-3.5 text-zinc-400 pointer-events-none absolute right-2" />
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {onShufflePlay && (
                <button
                  type="button"
                  onClick={() => onShufflePlay(orderedTracks)}
                  disabled={playableOrderedCount === 0}
                  title={`Lecture aléatoire · ${selectedProvenanceLabel}`}
                  aria-label={`Lecture aléatoire (${selectedProvenanceLabel})`}
                  className="min-h-[34px] px-3 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-40 disabled:pointer-events-none border border-amber-500/35 text-xs font-semibold text-amber-300 flex items-center gap-1.5 transition-colors whitespace-nowrap max-w-[220px]"
                >
                  <Shuffle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span className="truncate">
                    {effectiveSelectedSource === 'all'
                      ? 'Aléatoire'
                      : `Aléatoire · ${selectedProvenanceLabel}`}
                  </span>
                </button>
              )}

              {selectionMode && selectableIds.length > 0 && (
                <button
                  onClick={toggleSelectAll}
                  className="min-h-[34px] px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] text-xs font-medium text-zinc-200 transition-colors whitespace-nowrap"
                >
                  {allSelected ? 'Aucun' : `Tout (${selectableIds.length})`}
                </button>
              )}

              {(onBatchDownloadOffline || onBatchRemoveOffline) && (
                <button
                  onClick={() =>
                    selectionMode ? exitSelectionMode() : setSelectionMode(true)
                  }
                  className={`min-h-[34px] px-3 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                    selectionMode
                      ? 'bg-amber-500 text-zinc-950 font-semibold'
                      : 'bg-white/[0.06] hover:bg-white/[0.11] text-zinc-300'
                  }`}
                >
                  <CheckSquare className="w-3.5 h-3.5" />
                  <span>{selectionMode ? 'Terminer' : 'Sélectionner'}</span>
                </button>
              )}
            </div>
          </div>

          {selectionMode && visibleSelectedIds.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white/[0.04] border border-white/8">
              <span className="text-xs text-zinc-300 font-mono-tabular">
                {visibleSelectedIds.length} sélectionné{visibleSelectedIds.length > 1 ? 's' : ''}
              </span>

              <div className="flex flex-wrap items-center gap-2">
                {onBatchDownloadOffline && (
                  <button
                    onClick={() => {
                      onBatchDownloadOffline(visibleSelectedIds);
                      exitSelectionMode();
                    }}
                    className="min-h-[32px] px-3 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Hors ligne (320k)</span>
                  </button>
                )}

                {onBatchRemoveOffline && (
                  <button
                    onClick={() => {
                      onBatchRemoveOffline(visibleSelectedIds);
                      exitSelectionMode();
                    }}
                    className="min-h-[32px] px-3 py-1 rounded-lg bg-white/[0.08] hover:bg-red-500/20 text-zinc-200 hover:text-red-300 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Retirer cache</span>
                  </button>
                )}

                <button
                  onClick={exitSelectionMode}
                  aria-label="Annuler la sélection"
                  className="min-h-[32px] min-w-[32px] rounded-lg bg-white/[0.05] text-zinc-400 hover:text-white flex items-center justify-center"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {constrainedScroll ? (
        <div className="flex-1 min-h-0 flex items-stretch gap-1.5 sm:gap-2">
          {listCard}

          {showAlphabetRail && (
            <AlphabetIndexRail
              letters={alphaData.letters}
              activeLetter={activeLetter}
              contained
              onSelectLetter={handleSelectLetter}
            />
          )}
        </div>
      ) : (
        <>
          {listCard}

          {showAlphabetRail && (
            <AlphabetIndexRail
              letters={alphaData.letters}
              activeLetter={activeLetter}
              onSelectLetter={handleSelectLetter}
            />
          )}
        </>
      )}
    </div>
  );
});
