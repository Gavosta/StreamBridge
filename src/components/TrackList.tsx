import { useState } from 'react';
import {
  Heart,
  ListPlus,
  MoreHorizontal,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Trash2,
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
  onRelinkFiles: () => void;
  onOpenAddSource: () => void;
}

export function TrackList({
  tracks,
  currentTrackId,
  isPlaying,
  favoriteIds,
  playlists,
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
  onRelinkFiles,
  onOpenAddSource,
}: TrackListProps) {
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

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
          className="mt-5 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-medium text-sm transition-colors whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>Add Audio Source</span>
        </button>
      </div>
    );
  }

  return (
    <div className="border border-white/8 bg-[#11141A] rounded-2xl overflow-visible">
      <div className="hidden sm:grid grid-cols-[44px_minmax(0,2fr)_minmax(0,1.2fr)_96px_112px] gap-4 px-4 py-3 border-b border-white/6 text-xs font-medium text-zinc-500">
        <span className="text-center">#</span>
        <span>Title & Artist</span>
        <span>Source & Format</span>
        <span className="text-right">Duration</span>
        <span className="text-right">Actions</span>
      </div>

      <div className="divide-y divide-white/5">
        {tracks.map((track, idx) => {
          const isCurrent = track.id === currentTrackId;
          const isFav = favoriteIds.includes(track.id);
          const isMenuOpen = openMenuId === track.id;

          return (
            <div
              key={track.id}
              className={`group grid grid-cols-[1fr_auto] sm:grid-cols-[44px_minmax(0,2fr)_minmax(0,1.2fr)_96px_112px] items-center gap-3 sm:gap-4 px-3 sm:px-4 py-2.5 transition-colors ${
                isCurrent ? 'bg-amber-500/8' : 'hover:bg-white/[0.03]'
              }`}
            >
              {/* Index / Play button (desktop) */}
              <div className="hidden sm:flex items-center justify-center">
                <button
                  onClick={() =>
                    isCurrent ? onTogglePlayPause() : onPlayTrack(track, tracks)
                  }
                  aria-label={
                    isCurrent && isPlaying
                      ? `Pause ${track.title}`
                      : `Play ${track.title}`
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
              </div>

              {/* Artwork + Title/Artist */}
              <div
                onClick={() =>
                  track.needsRelink
                    ? onRelinkFiles()
                    : isCurrent
                    ? onTogglePlayPause()
                    : onPlayTrack(track, tracks)
                }
                className="flex items-center gap-3 min-w-0 cursor-pointer"
              >
                <div className="relative shrink-0">
                  <TrackArtwork
                    artworkUrl={track.artworkUrl}
                    title={track.title}
                    sourceType={track.sourceType}
                    size="sm"
                    isPlaying={isCurrent && isPlaying}
                  />
                  {isCurrent && (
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
                    {track.album && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="truncate text-zinc-500 hidden md:inline">
                          {track.album}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Unboxed Source Metadata */}
              <div className="hidden sm:flex items-center gap-1.5 text-xs text-zinc-400 min-w-0">
                {track.needsRelink ? (
                  <button
                    onClick={onRelinkFiles}
                    className="inline-flex items-center gap-1.5 text-amber-400 hover:text-amber-300 font-medium whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Relink local file</span>
                  </button>
                ) : (
                  <span className="truncate">
                    {formatSourceLabel(track.sourceType)}
                    {track.format ? ` · ${track.format}` : ''}
                    {track.bitrate ? ` · ${track.bitrate}` : ''}
                    {track.fileSize ? ` · ${formatFileSize(track.fileSize)}` : ''}
                  </span>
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
              <div className="relative flex items-center justify-end gap-1">
                <button
                  onClick={() => onToggleFavorite(track.id)}
                  aria-label={isFav ? 'Remove from favorites' : 'Add to favorites'}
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
                  aria-label={`Add ${track.title} to queue`}
                  title="Add to queue"
                  className="hidden sm:flex min-w-[36px] min-h-[36px] rounded-lg items-center justify-center text-zinc-500 hover:text-zinc-200 hover:bg-white/6 transition-colors"
                >
                  <ListPlus className="w-4 h-4" />
                </button>

                <button
                  onClick={() =>
                    setOpenMenuId((prev) => (prev === track.id ? null : track.id))
                  }
                  aria-label="Track options"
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
                    <div className="absolute right-0 top-10 z-30 w-52 rounded-xl bg-[#181C24] border border-white/12 shadow-xl py-1.5 text-sm">
                      <button
                        onClick={() => {
                          onAddToQueue(track.id, true);
                          setOpenMenuId(null);
                        }}
                        className="w-full px-3.5 py-2 text-left text-zinc-200 hover:bg-white/6 transition-colors"
                      >
                        Play next
                      </button>
                      <button
                        onClick={() => {
                          onAddToQueue(track.id, false);
                          setOpenMenuId(null);
                        }}
                        className="w-full px-3.5 py-2 text-left text-zinc-200 hover:bg-white/6 transition-colors"
                      >
                        Add to queue
                      </button>

                      {playlists.length > 0 && (
                        <div className="border-t border-white/8 mt-1 pt-1">
                          <div className="px-3.5 py-1 text-[11px] font-medium text-zinc-500">
                            Add to playlist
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
                        onRemoveFromPlaylist && (
                          <button
                            onClick={() => {
                              onRemoveFromPlaylist(activePlaylistId, track.id);
                              setOpenMenuId(null);
                            }}
                            className="w-full px-3.5 py-2 text-left text-zinc-300 hover:bg-white/6 border-t border-white/8 mt-1 transition-colors"
                          >
                            Remove from playlist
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
                          <span>Remove from library</span>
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
  );
}
