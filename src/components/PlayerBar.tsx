import { memo } from 'react';
import {
  CheckCircle2,
  Heart,
  ListMusic,
  Loader2,
  Maximize2,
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
  onOpenNowPlaying: () => void;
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

export const PlayerBar = memo(function PlayerBar({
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
  onOpenNowPlaying,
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
    <>
      {/* Mobile Floating Translucent Mini-Player */}
      <div
        style={{ bottom: 'calc(60px + var(--safe-bottom))' }}
        className="lg:hidden fixed left-2.5 right-2.5 z-30"
      >
        <div className="relative rounded-2xl bg-[#1C2029]/92 backdrop-blur-xl border border-white/12 shadow-[0_12px_32px_rgba(0,0,0,0.55)] overflow-hidden">
          <div className="h-14 px-2.5 flex items-center justify-between gap-2.5">
            <button
              onClick={onOpenNowPlaying}
              className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
            >
              {track ? (
                <>
                  <TrackArtwork
                    artworkUrl={track.artworkUrl}
                    title={track.title}
                    sourceType={track.sourceType}
                    size="sm"
                    isPlaying={isPlaying}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-white truncate flex items-center gap-1.5">
                      <span className="truncate">{track.title}</span>
                      {track.isOffline && (
                        <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
                      )}
                    </div>
                    <div className="text-[11px] text-zinc-400 truncate">
                      {track.artist} · {track.serverName || formatSourceLabel(track.sourceType)}
                    </div>
                  </div>
                </>
              ) : (
                <div className="text-xs text-zinc-400 px-1">
                  Choisissez un titre à écouter
                </div>
              )}
            </button>

            <div className="flex items-center gap-0.5 shrink-0">
              <button
                onClick={onTogglePlay}
                aria-label={isPlaying ? 'Pause' : 'Lecture'}
                className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-white active:scale-95 transition-transform"
              >
                {isBuffering ? (
                  <Loader2 className="w-5 h-5 animate-spin text-amber-400" />
                ) : isPlaying ? (
                  <Pause className="w-5 h-5 fill-current" />
                ) : (
                  <Play className="w-5 h-5 fill-current ml-0.5" />
                )}
              </button>
              <button
                onClick={onNext}
                aria-label="Titre suivant"
                className="min-w-[38px] min-h-[40px] rounded-xl flex items-center justify-center text-zinc-200 active:scale-95 transition-transform"
              >
                <SkipForward className="w-4 h-4 fill-current" />
              </button>
            </div>
          </div>

          {track && !track.isLive && (
            <div className="h-[2px] w-full bg-white/10">
              <div
                className="h-full bg-amber-400 transition-[width] duration-150"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          )}
        </div>
      </div>

      {/* Desktop Studio Bottom Transport Bar */}
      <footer className="hidden lg:block fixed bottom-0 left-0 right-0 z-30 bg-[#101319]/95 backdrop-blur-lg border-t border-white/10">
        <div className="max-w-[1600px] mx-auto px-6 h-20 grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1fr)] items-center gap-6">
          {/* Track Identity */}
          <div className="flex items-center gap-3 min-w-0">
            {track ? (
              <>
                <button
                  onClick={onOpenNowPlaying}
                  className="group relative shrink-0"
                  title="Ouvrir le lecteur immersif"
                >
                  <TrackArtwork
                    artworkUrl={track.artworkUrl}
                    title={track.title}
                    sourceType={track.sourceType}
                    size="md"
                    isPlaying={isPlaying}
                  />
                  <span className="absolute inset-0 rounded-xl bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                    <Maximize2 className="w-4 h-4 text-white" />
                  </span>
                </button>
                <div
                  onClick={onOpenNowPlaying}
                  className="min-w-0 flex-1 cursor-pointer"
                >
                  <div className="text-sm font-medium text-zinc-100 truncate">
                    {track.title}
                  </div>
                  <div className="text-xs text-zinc-400 truncate flex items-center gap-1.5">
                    <span className="truncate">{track.artist}</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-zinc-500 whitespace-nowrap">
                      {track.serverName || formatSourceLabel(track.sourceType)}
                    </span>
                  </div>
                </div>
                <button
                  onClick={onToggleFavorite}
                  aria-label={isFavorite ? 'Retirer des favoris' : 'Favori'}
                  className={`flex min-w-[36px] min-h-[36px] rounded-lg items-center justify-center transition-colors shrink-0 ${
                    isFavorite
                      ? 'text-amber-400 hover:bg-amber-500/10'
                      : 'text-zinc-500 hover:text-zinc-200 hover:bg-white/6'
                  }`}
                >
                  <Heart className={`w-4 h-4 ${isFavorite ? 'fill-amber-400' : ''}`} />
                </button>
              </>
            ) : (
              <div className="text-sm text-zinc-500">Sélectionnez un titre</div>
            )}
          </div>

          {/* Transport & Scrubber */}
          <div className="flex flex-col items-center justify-center gap-1.5">
            <div className="flex items-center gap-3">
              <button
                onClick={onToggleShuffle}
                aria-label="Aléatoire"
                className={`flex min-w-[36px] min-h-[36px] rounded-lg items-center justify-center transition-colors ${
                  shuffle
                    ? 'text-amber-400 bg-amber-500/10'
                    : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/6'
                }`}
              >
                <Shuffle className="w-4 h-4" />
              </button>

              <button
                onClick={onPrevious}
                aria-label="Précédent"
                className="min-w-[40px] min-h-[40px] rounded-lg flex items-center justify-center text-zinc-300 hover:text-white hover:bg-white/6 transition-colors"
              >
                <SkipBack className="w-4 h-4 fill-current" />
              </button>

              <button
                onClick={onTogglePlay}
                aria-label={isPlaying ? 'Pause' : 'Lecture'}
                className="w-11 h-11 rounded-full bg-amber-500 hover:bg-amber-400 text-zinc-950 flex items-center justify-center transition-transform active:scale-95 shrink-0"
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
                aria-label="Suivant"
                className="min-w-[40px] min-h-[40px] rounded-lg flex items-center justify-center text-zinc-300 hover:text-white hover:bg-white/6 transition-colors"
              >
                <SkipForward className="w-4 h-4 fill-current" />
              </button>

              <button
                onClick={onCycleRepeat}
                aria-label={`Répéter : ${repeatMode}`}
                className={`flex min-w-[36px] min-h-[36px] rounded-lg items-center justify-center transition-colors ${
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

            <div className="flex items-center gap-2.5 w-full max-w-md">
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
                  aria-label="Position de lecture"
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
          <div className="flex items-center justify-end gap-2.5 min-w-0">
            {sleepRemainingSec > 0 && (
              <span className="font-mono-tabular text-xs text-amber-400 whitespace-nowrap shrink-0">
                {formatDuration(sleepRemainingSec)}
              </span>
            )}

            <div className="flex items-center gap-2 w-32 shrink-0 min-w-0">
              <button
                onClick={onToggleMute}
                aria-label={isMuted ? 'Activer le son' : 'Couper le son'}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 transition-colors shrink-0"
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
                aria-label="Volume principal"
                style={{
                  background: `linear-gradient(to right, #f59e0b ${volumePct}%, rgba(255,255,255,0.14) ${volumePct}%)`,
                }}
                className="studio-slider flex-1 min-w-0 w-full h-1 rounded-full"
              />
            </div>

            <button
              onClick={onToggleQueue}
              aria-label="À suivre"
              title="À suivre"
              className={`relative min-w-[38px] min-h-[38px] rounded-lg flex items-center justify-center transition-colors shrink-0 ${
                isQueueOpen
                  ? 'text-amber-400 bg-amber-500/12'
                  : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/6'
              }`}
            >
              <ListMusic className="w-4 h-4" />
              {queueCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-amber-500 text-zinc-950 font-mono-tabular text-[10px] font-bold flex items-center justify-center leading-none">
                  {queueCount > 99 ? '99+' : queueCount}
                </span>
              )}
            </button>
          </div>
        </div>
      </footer>
    </>
  );
});
