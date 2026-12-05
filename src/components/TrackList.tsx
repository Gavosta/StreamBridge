import { useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  CheckSquare,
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
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { Playlist, Track } from '../types/audio';
import {
  formatDuration,
  formatFileSize,
  formatSourceLabel,
} from '../utils/formatters';
import { TrackArtwork } from './TrackArtwork';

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
}

export function TrackList({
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
}: TrackListProps) {
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const selectableIds = useMemo(
    () => tracks.filter((t) => !t.isLive).map((t) => t.id),
    [tracks]
  );

  const visibleSelectedIds = useMemo(
    () => selectedIds.filter((id) => selectableIds.includes(id)),
    [selectedIds, selectableIds]
  );

  const allSelected =
    selectableIds.length > 0 && visibleSelectedIds.length === selectableIds.length;

  const toggleSelectTrack = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(selectableIds);
    }
  };

  const exitSelectionMode = () => {
    setSelectionMode(false);
    setSelectedIds([]);
  };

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

  return (
    <div className="space-y-2.5">
      {/* Multi-Select & Cache Toolbar */}
      {(onBatchDownloadOffline || onBatchRemoveOffline) && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-2">
            <button
              onClick={() =>
                selectionMode ? exitSelectionMode() : setSelectionMode(true)
              }
              className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                selectionMode
                  ? 'bg-amber-500 text-zinc-950 font-semibold'
                  : 'bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200'
              }`}
            >
              <CheckSquare className="w-3.5 h-3.5" />
              <span>{selectionMode ? 'Terminer sélection' : 'Sélection multiple'}</span>
            </button>

            {selectionMode && selectableIds.length > 0 && (
              <button
                onClick={toggleSelectAll}
                className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-zinc-200 transition-colors whitespace-nowrap"
              >
                {allSelected ? 'Tout désélectionner' : `Tout sélectionner (${selectableIds.length})`}
              </button>
            )}
          </div>

          {selectionMode && visibleSelectedIds.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-zinc-400 font-mono-tabular">
                {visibleSelectedIds.length} sélectionné{visibleSelectedIds.length > 1 ? 's' : ''}
              </span>

              {onBatchDownloadOffline && (
                <button
                  onClick={() => {
                    onBatchDownloadOffline(visibleSelectedIds);
                    exitSelectionMode();
                  }}
                  className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Mettre en cache (320 kbps)</span>
                </button>
              )}

              {onBatchRemoveOffline && (
                <button
                  onClick={() => {
                    onBatchRemoveOffline(visibleSelectedIds);
                    exitSelectionMode();
                  }}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl bg-white/[0.08] hover:bg-red-500/20 text-zinc-200 hover:text-red-300 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Retirer du cache</span>
                </button>
              )}

              <button
                onClick={exitSelectionMode}
                aria-label="Annuler la sélection"
                className="min-h-[36px] min-w-[36px] rounded-xl bg-white/[0.05] text-zinc-400 hover:text-white flex items-center justify-center"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      <div className="border border-white/8 bg-[#11141A] rounded-2xl overflow-visible">
        <div className="hidden sm:grid grid-cols-[44px_minmax(0,2fr)_minmax(0,1.3fr)_80px_144px] gap-4 px-4 py-3 border-b border-white/6 text-xs font-medium text-zinc-500">
          <span className="text-center">{selectionMode ? 'Choix' : '#'}</span>
          <span>Titre & Artiste</span>
          <span>Source · Qualité · Cache</span>
          <span className="text-right">Durée</span>
          <span className="text-right">Actions</span>
        </div>

        <div className="divide-y divide-white/5">
          {tracks.map((track, idx) => {
            const isCurrent = track.id === currentTrackId;
            const isFav = favoriteIds.includes(track.id);
            const isMenuOpen = openMenuId === track.id;
            const isDownloading = Boolean(downloadingIds[track.id]);
            const isSelected = visibleSelectedIds.includes(track.id);

            return (
              <div
                key={track.id}
                className={`group grid grid-cols-[1fr_auto] sm:grid-cols-[44px_minmax(0,2fr)_minmax(0,1.3fr)_80px_144px] items-center gap-3 sm:gap-4 px-3 sm:px-4 py-2.5 transition-colors ${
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
                        onClick={() => toggleSelectTrack(track.id)}
                        aria-label={
                          isSelected
                            ? `Désélectionner ${track.title}`
                            : `Sélectionner ${track.title}`
                        }
                        className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors ${
                          isSelected
                            ? 'text-emerald-400'
                            : 'text-zinc-500 hover:text-zinc-200'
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
                        isCurrent ? onTogglePlayPause() : onPlayTrack(track, tracks)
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
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <Play className="w-4 h-4 hidden group-hover:block text-zinc-100 fill-zinc-100" />
                        </>
                      )}
                    </button>
                  )}
                </div>

                {/* Artwork + Title/Artist (Mobile selection tap or play tap) */}
                <div
                  onClick={() => {
                    if (selectionMode && !track.isLive) {
                      toggleSelectTrack(track.id);
                      return;
                    }
                    if (track.needsRelink && !track.isOffline) {
                      onRelinkFiles();
                    } else if (isCurrent) {
                      onTogglePlayPause();
                    } else {
                      onPlayTrack(track, tracks);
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
                      artworkUrl={track.artworkUrl}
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
                            320k Hors ligne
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
                        track.isOffline
                          ? onRemoveOffline(track.id)
                          : onDownloadOffline(track)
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
                    aria-label={`Ajouter ${track.title} à la file`}
                    title="Ajouter à la file"
                    className="hidden md:flex min-w-[36px] min-h-[36px] rounded-lg items-center justify-center text-zinc-500 hover:text-zinc-200 hover:bg-white/6 transition-colors"
                  >
                    <ListPlus className="w-4 h-4" />
                  </button>

                  <button
                    onClick={() =>
                      setOpenMenuId((prev) => (prev === track.id ? null : track.id))
                    }
                    aria-label="Options du titre"
                    className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center text-zinc-500 hover:text-zinc-200 hover:bg-white/6 transition-colors"
                  >
                    <MoreHorizontal className="w-4 h-4" />
                  </button>

                  {isMenuOpen && (
                    <>
                      <div
                        className="fixed inset-0 z-20"
                        onClick={() => setOpenMenuId(null)}
                      />
                      <div className="absolute right-0 top-10 z-30 w-60 rounded-xl bg-[#181C24] border border-white/12 shadow-xl py-1.5 text-sm">
                        <button
                          onClick={() => {
                            onAddToQueue(track.id, true);
                            setOpenMenuId(null);
                          }}
                          className="w-full px-3.5 py-2 text-left text-zinc-200 hover:bg-white/6 transition-colors"
                        >
                          Lire ensuite
                        </button>
                        <button
                          onClick={() => {
                            onAddToQueue(track.id, false);
                            setOpenMenuId(null);
                          }}
                          className="w-full px-3.5 py-2 text-left text-zinc-200 hover:bg-white/6 transition-colors"
                        >
                          Ajouter à la file
                        </button>

                        {!track.isLive && onDownloadOffline && onRemoveOffline && (
                          <button
                            onClick={() => {
                              if (track.isOffline) onRemoveOffline(track.id);
                              else onDownloadOffline(track);
                              setOpenMenuId(null);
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
                                  setOpenMenuId(null);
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
                                setOpenMenuId(null);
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
                              setOpenMenuId(null);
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
          })}
        </div>
      </div>
    </div>
  );
}
