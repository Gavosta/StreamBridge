import {
  Heart,
  ListMusic,
  Loader2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { RepeatMode, Track } from '../types/audio';
import { formatDuration, formatSourceLabel } from '../utils/formatters';
import { TrackArtwork } from './TrackArtwork';

interface PlayerBarProps {
  track: Track | null;
  isPlaying: boolean;
  isBuffering: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  isMuted: boolean;
  shuffle: boolean;
  repeatMode: RepeatMode;
  isFavorite: boolean;
  queueCount: number;
  sleepRemainingSec: number;
  isQueueOpen: boolean;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onSeek: (seconds: number) => void;
  onVolumeChange: (val: number) => void;
  onToggleMute: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleFavorite: () => void;
  onToggleQueue: () => void;
}

export function PlayerBar({
  track,
  isPlaying,
  isBuffering,
  currentTime,
  duration,
  volume,
  isMuted,
  shuffle,
  repeatMode,
  isFavorite,
  queueCount,
  sleepRemainingSec,
  isQueueOpen,
  onTogglePlay,
  onNext,
  onPrevious,
  onSeek,
  onVolumeChange,
  onToggleMute,
  onToggleShuffle,
  onCycleRepeat,
  onToggleFavorite,
  onToggleQueue,
}: PlayerBarProps) {
  const effectiveDuration = duration || track?.duration || 0;
  const progressPct =
    effectiveDuration > 0
      ? Math.min(100, Math.max(0, (currentTime / effectiveDuration) * 100))
      : 0;
  const volumePct = isMuted ? 0 : Math.round(volume * 100);

  return (
    <footer className="fixed bottom-14 lg:bottom-0 left-0 right-0 z-30 bg-[#101319]/95 backdrop-blur-lg border-t border-white/10">
      {/* Compact Seek Bar along top edge on mobile */}
      {track && !track.isLive && (
        <div className="sm:hidden w-full h-1 bg-white/10">
          <div
            className="h-full bg-amber-500 transition-[width] duration-150"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      )}

      <div className="max-w-[1600px] mx-auto px-3 sm:px-6 h-16 sm:h-20 grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1fr)] items-center gap-3 sm:gap-6">
        {/* Track Identity */}
        <div className="flex items-center gap-3 min-w-0">
          {track ? (
            <>
              <TrackArtwork
                artworkUrl={track.artworkUrl}
                title={track.title}
                sourceType={track.sourceType}
                size="md"
                isPlaying={isPlaying}
              />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-zinc-100 truncate">
                  {track.title}
                </div>
                <div className="text-xs text-zinc-400 truncate flex items-center gap-1.5">
                  <span className="truncate">{track.artist}</span>
                  <span aria-hidden="true">·</span>
                  <span className="text-zinc-500 whitespace-nowrap">
                    {formatSourceLabel(track.sourceType)}
                  </span>
                </div>
              </div>
              <button
                onClick={onToggleFavorite}
                aria-label={isFavorite ? 'Remove favorite' : 'Favorite track'}
                className={`hidden md:flex min-w-[36px] min-h-[36px] rounded-lg items-center justify-center transition-colors shrink-0 ${
                  isFavorite
                    ? 'text-amber-400 hover:bg-amber-500/10'
                    : 'text-zinc-500 hover:text-zinc-200 hover:bg-white/6'
                }`}
              >
                <Heart className={`w-4 h-4 ${isFavorite ? 'fill-amber-400' : ''}`} />
              </button>
            </>
          ) : (
            <div className="text-sm text-zinc-500">Select a track to play</div>
          )}
        </div>

        {/* Transport & Scrubber */}
        <div className="flex flex-col items-center justify-center gap-1.5">
          <div className="flex items-center gap-1 sm:gap-3">
            <button
              onClick={onToggleShuffle}
              aria-label="Toggle shuffle"
              className={`hidden sm:flex min-w-[36px] min-h-[36px] rounded-lg items-center justify-center transition-colors ${
                shuffle
                  ? 'text-amber-400 bg-amber-500/10'
                  : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/6'
              }`}
            >
              <Shuffle className="w-4 h-4" />
            </button>

            <button
              onClick={onPrevious}
              aria-label="Previous track"
              className="min-w-[40px] min-h-[40px] rounded-lg flex items-center justify-center text-zinc-300 hover:text-white hover:bg-white/6 transition-colors"
            >
              <SkipBack className="w-4 h-4 fill-current" />
            </button>

            <button
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-amber-500 hover:bg-amber-400 text-zinc-950 flex items-center justify-center transition-transform active:scale-95 shrink-0"
            >
              {isBuffering ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : isPlaying ? (
                <Pause className="w-5 h-5 fill-current" />
              ) : (
                <Play className="w-5 h-5 fill-current ml-0.5" />
              )}
            </button>

            <button
              onClick={onNext}
              aria-label="Next track"
              className="min-w-[40px] min-h-[40px] rounded-lg flex items-center justify-center text-zinc-300 hover:text-white hover:bg-white/6 transition-colors"
            >
              <SkipForward className="w-4 h-4 fill-current" />
            </button>

            <button
              onClick={onCycleRepeat}
              aria-label={`Repeat mode: ${repeatMode}`}
              className={`hidden sm:flex min-w-[36px] min-h-[36px] rounded-lg items-center justify-center transition-colors ${
                repeatMode !== 'off'
                  ? 'text-amber-400 bg-amber-500/10'
                  : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/6'
              }`}
            >
              {repeatMode === 'one' ? (
                <Repeat1 className="w-4 h-4" />
              ) : (
                <Repeat className="w-4 h-4" />
              )}
            </button>
          </div>

          {/* Desktop Progress Scrubber */}
          <div className="hidden sm:flex items-center gap-2.5 w-full max-w-md">
            <span className="font-mono-tabular text-[11px] text-zinc-400 w-10 text-right shrink-0">
              {track?.isLive ? 'LIVE' : formatDuration(currentTime)}
            </span>

            {track?.isLive ? (
              <div className="flex-1 h-1 rounded-full bg-amber-500/25 overflow-hidden">
                <div
                  className={`h-full bg-amber-500 ${
                    isPlaying ? 'w-full opacity-80' : 'w-1/3 opacity-40'
                  } transition-all duration-300`}
                />
              </div>
            ) : (
              <input
                type="range"
                min={0}
                max={effectiveDuration || 100}
                step={0.5}
                value={Math.min(currentTime, effectiveDuration || 100)}
                disabled={!track || effectiveDuration <= 0}
                onChange={(e) => onSeek(Number(e.target.value))}
                aria-label="Seek playback position"
                style={{
                  background: `linear-gradient(to right, #f59e0b ${progressPct}%, rgba(255,255,255,0.14) ${progressPct}%)`,
                }}
                className="studio-slider flex-1 h-1 rounded-full"
              />
            )}

            <span className="font-mono-tabular text-[11px] text-zinc-500 w-10 shrink-0">
              {track?.isLive ? 'STREAM' : formatDuration(effectiveDuration)}
            </span>
          </div>
        </div>

        {/* Right Utility Controls */}
        <div className="hidden sm:flex items-center justify-end gap-3">
          {sleepRemainingSec > 0 && (
            <span className="font-mono-tabular text-xs text-amber-400 whitespace-nowrap">
              Sleep {formatDuration(sleepRemainingSec)}
            </span>
          )}

          <div className="hidden md:flex items-center gap-2 w-28">
            <button
              onClick={onToggleMute}
              aria-label={isMuted ? 'Unmute' : 'Mute'}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 transition-colors"
            >
              {isMuted || volume === 0 ? (
                <VolumeX className="w-4 h-4" />
              ) : (
                <Volume2 className="w-4 h-4" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={isMuted ? 0 : volume}
              onChange={(e) => onVolumeChange(Number(e.target.value))}
              aria-label="Master volume"
              style={{
                background: `linear-gradient(to right, #f59e0b ${volumePct}%, rgba(255,255,255,0.14) ${volumePct}%)`,
              }}
              className="studio-slider flex-1 h-1 rounded-full"
            />
          </div>

          <button
            onClick={onToggleQueue}
            aria-label="Toggle playback queue"
            className={`min-h-[38px] px-3 rounded-lg border text-xs font-medium flex items-center gap-2 transition-colors whitespace-nowrap ${
              isQueueOpen
                ? 'border-amber-500/40 bg-amber-500/12 text-amber-300'
                : 'border-white/10 bg-white/[0.03] text-zinc-300 hover:bg-white/6'
            }`}
          >
            <ListMusic className="w-4 h-4" />
            <span>Queue</span>
            <span className="font-mono-tabular text-zinc-400">{queueCount}</span>
          </button>
        </div>
      </div>
    </footer>
  );
}
