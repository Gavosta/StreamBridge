import { memo } from 'react';
import { Play, Trash2, X } from 'lucide-react';
import { Track } from '../types/audio';
import { formatDuration, formatSourceLabel } from '../utils/formatters';
import { TrackArtwork } from './TrackArtwork';

interface QueueDrawerProps {
  isOpen: boolean;
  currentTrack: Track | null;
  queueTracks: Track[];
  recentTracks: Track[];
  onClose: () => void;
  onPlayTrack: (track: Track) => void;
  onRemoveFromQueue: (trackId: string) => void;
  onClearQueue: () => void;
}

export const QueueDrawer = memo(function QueueDrawer({
  isOpen,
  currentTrack,
  queueTracks,
  recentTracks,
  onClose,
  onPlayTrack,
  onRemoveFromQueue,
  onClearQueue,
}: QueueDrawerProps) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs">
      <div className="flex-1" onClick={onClose} />
      <aside
        aria-label="À suivre"
        className="w-full max-w-md bg-[#11141A] border-l border-white/10 h-full flex flex-col shadow-2xl"
      >
        <div
          style={{ paddingTop: 'calc(var(--safe-top) + 1rem)' }}
          className="px-5 pb-4 border-b border-white/8 flex items-center justify-between"
        >
          <h2 className="font-display text-base font-semibold text-zinc-100">
            À suivre
          </h2>
          <button
            onClick={onClose}
            aria-label="Fermer"
            className="p-2 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/6 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {currentTrack && (
            <section className="space-y-2.5">
              <h3 className="text-xs font-medium text-zinc-500">En lecture</h3>
              <div className="flex items-center gap-3 p-3 rounded-xl bg-amber-500/10 border border-amber-500/25">
                <TrackArtwork
                  trackId={currentTrack.id}
                  artworkUrl={currentTrack.artworkUrl}
                  hasCachedArtwork={currentTrack.hasCachedArtwork}
                  priority
                  title={currentTrack.title}
                  sourceType={currentTrack.sourceType}
                  size="sm"
                  isPlaying
                />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-amber-300 truncate">
                    {currentTrack.title}
                  </div>
                  <div className="text-xs text-zinc-400 truncate">
                    {currentTrack.artist} · {formatSourceLabel(currentTrack.sourceType)}
                  </div>
                </div>
              </div>
            </section>
          )}

          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-medium text-zinc-500">
                Prochains titres ({queueTracks.length})
              </h3>
              {queueTracks.length > 0 && (
                <button
                  onClick={onClearQueue}
                  className="text-xs text-zinc-400 hover:text-zinc-200 transition-colors"
                >
                  Tout effacer
                </button>
              )}
            </div>

            {queueTracks.length === 0 ? (
              <div className="rounded-xl border border-white/6 bg-black/20 p-5 text-center text-xs text-zinc-500">
                Aucun titre à suivre. Ajoutez des morceaux depuis votre bibliothèque.
              </div>
            ) : (
              <div className="space-y-1.5">
                {queueTracks.map((track) => (
                  <div
                    key={track.id}
                    className="group flex items-center gap-3 p-2 rounded-xl hover:bg-white/[0.04] transition-colors"
                  >
                    <button
                      onClick={() => onPlayTrack(track)}
                      aria-label={`Lire ${track.title}`}
                      className="relative shrink-0"
                    >
                      <TrackArtwork
                        trackId={track.id}
                        artworkUrl={track.artworkUrl}
                        hasCachedArtwork={track.hasCachedArtwork}
                        title={track.title}
                        sourceType={track.sourceType}
                        size="sm"
                      />
                      <span className="absolute inset-0 bg-black/55 rounded-lg opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                        <Play className="w-3.5 h-3.5 text-white fill-white" />
                      </span>
                    </button>

                    <div
                      onClick={() => onPlayTrack(track)}
                      className="min-w-0 flex-1 cursor-pointer"
                    >
                      <div className="text-sm font-medium text-zinc-200 truncate">
                        {track.title}
                      </div>
                      <div className="text-xs text-zinc-500 truncate">
                        {track.artist} · {formatDuration(track.duration, track.isLive)}
                      </div>
                    </div>

                    <button
                      onClick={() => onRemoveFromQueue(track.id)}
                      aria-label={`Retirer ${track.title}`}
                      className="p-2 rounded-lg text-zinc-500 hover:text-red-400 hover:bg-white/6 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {recentTracks.length > 0 && (
            <section className="space-y-2.5 pt-2 border-t border-white/6">
              <h3 className="text-xs font-medium text-zinc-500">Écoutés récemment</h3>
              <div className="space-y-1">
                {recentTracks.slice(0, 6).map((track) => (
                  <button
                    key={`recent-${track.id}`}
                    onClick={() => onPlayTrack(track)}
                    className="w-full flex items-center gap-3 p-2 rounded-xl hover:bg-white/[0.04] text-left transition-colors"
                  >
                    <TrackArtwork
                      trackId={track.id}
                      artworkUrl={track.artworkUrl}
                      hasCachedArtwork={track.hasCachedArtwork}
                      title={track.title}
                      sourceType={track.sourceType}
                      size="sm"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm text-zinc-300 truncate">
                        {track.title}
                      </div>
                      <div className="text-xs text-zinc-500 truncate">
                        {track.artist}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      </aside>
    </div>
  );
});
