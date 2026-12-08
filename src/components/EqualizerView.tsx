import { memo } from 'react';
import { Clock, Power, RotateCcw } from 'lucide-react';
import { EQ_PRESETS } from '../data/defaultCatalog';
import { EqBand, Track } from '../types/audio';
import { formatDuration } from '../utils/formatters';
import { SpectrumVisualizer } from './SpectrumVisualizer';

interface EqualizerViewProps {
  bands: EqBand[];
  eqEnabled: boolean;
  eqActive: boolean;
  isPlaying: boolean;
  currentTrack: Track | null;
  playbackRate: number;
  sleepTimerMinutes: number | null;
  sleepRemainingSec: number;
  compact?: boolean;
  onUpdateBand: (index: number, gain: number) => void;
  onApplyPreset: (presetId: string) => void;
  onToggleEq: () => void;
  onChangePlaybackRate: (rate: number) => void;
  onSetSleepTimer: (minutes: number | null) => void;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5];
const SLEEP_OPTIONS = [15, 30, 45, 60];

export const EqualizerView = memo(function EqualizerView({
  bands,
  eqEnabled,
  eqActive,
  isPlaying,
  currentTrack,
  playbackRate,
  sleepTimerMinutes,
  sleepRemainingSec,
  compact = false,
  onUpdateBand,
  onApplyPreset,
  onToggleEq,
  onChangePlaybackRate,
  onSetSleepTimer,
}: EqualizerViewProps) {
  return (
    <div className={compact ? 'space-y-4' : 'space-y-6'}>
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        {!compact ? (
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-zinc-100">
              Égaliseur & Sortie Audio
            </h1>
            <p className="text-sm text-zinc-400 mt-1">
              Égaliseur Web Audio 5 bandes, préréglages acoustiques, vitesse de lecture et minuterie.
            </p>
          </div>
        ) : (
          <div className="text-sm font-semibold text-white">
            Égaliseur 5 bandes
          </div>
        )}

        <div className="flex items-center gap-2">
          <button
            onClick={() => onApplyPreset('flat')}
            className="min-h-[36px] px-3 py-1.5 rounded-lg border border-white/12 text-xs font-medium text-zinc-200 hover:bg-white/10 flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Réinitialiser</span>
          </button>

          <button
            onClick={onToggleEq}
            className={`min-h-[36px] px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              eqEnabled
                ? 'bg-amber-500 text-zinc-950'
                : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
            }`}
          >
            <Power className="w-3.5 h-3.5" />
            <span>{eqEnabled ? 'Égaliseur actif' : 'Contourné'}</span>
          </button>
        </div>
      </div>

      {/* Live Spectrum Readout */}
      {!compact && (
        <div className="rounded-2xl border border-white/8 bg-[#11141A] p-5 space-y-3">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>
              {currentTrack
                ? `Spectre de sortie · ${currentTrack.title}`
                : 'Spectre de sortie · En attente'}
            </span>
            <span className="font-mono-tabular text-zinc-500">
              {eqActive
                ? 'Traitement Web Audio actif'
                : 'Flux direct (sans filtrage CORS)'}
            </span>
          </div>
          <SpectrumVisualizer isPlaying={isPlaying} eqActive={eqActive} height={76} barCount={56} />
        </div>
      )}

      {/* 5-Band EQ Console */}
      <div
        className={`rounded-2xl border border-white/10 ${
          compact ? 'bg-black/25 p-4 space-y-4' : 'bg-[#11141A] p-6 space-y-6'
        }`}
      >
        <div className="flex flex-wrap items-center gap-2">
          {EQ_PRESETS.map((preset) => {
            const matches = bands.every(
              (b, i) => Math.abs(b.gain - (preset.gains[i] ?? 0)) < 0.05
            );
            return (
              <button
                key={preset.id}
                onClick={() => onApplyPreset(preset.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  matches && eqEnabled
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                    : 'bg-white/[0.06] text-zinc-300 hover:text-white border border-white/8'
                }`}
              >
                {preset.name}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-5 gap-2 sm:gap-5 pt-1">
          {bands.map((band, idx) => (
            <div
              key={band.frequency}
              data-no-sheet-drag="true"
              className="flex flex-col items-center gap-2.5 py-3 rounded-xl bg-black/30 border border-white/6 touch-none select-none"
            >
              <span className="font-mono-tabular text-[11px] font-medium text-amber-400">
                {band.gain > 0 ? `+${band.gain.toFixed(1)}` : band.gain.toFixed(1)} dB
              </span>

              <div
                data-no-sheet-drag="true"
                className={`${compact ? 'h-28' : 'h-36'} w-full flex items-center justify-center touch-none`}
              >
                <input
                  type="range"
                  min={-12}
                  max={12}
                  step={0.5}
                  value={band.gain}
                  disabled={!eqEnabled}
                  onChange={(e) => onUpdateBand(idx, Number(e.target.value))}
                  aria-label={`Gain ${band.label}`}
                  style={{
                    writingMode: 'vertical-lr',
                    direction: 'rtl',
                  }}
                  className={`${compact ? 'h-24' : 'h-32'} w-8 eq-vertical-slider disabled:opacity-40`}
                />
              </div>

              <span className="font-mono-tabular text-xs text-zinc-300">
                {band.label}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Speed & Sleep Timer Row */}
      <div className={`grid grid-cols-1 ${compact ? '' : 'md:grid-cols-2'} gap-3`}>
        <div className="rounded-2xl border border-white/8 bg-[#11141A]/90 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-zinc-100">
              Vitesse de lecture
            </h2>
            <span className="font-mono-tabular text-xs text-zinc-400">
              {currentTrack?.isLive ? 'Verrouillée (Direct)' : `${playbackRate}x`}
            </span>
          </div>
          <div className="grid grid-cols-4 gap-2">
            {SPEED_OPTIONS.map((rate) => (
              <button
                key={rate}
                disabled={Boolean(currentTrack?.isLive)}
                onClick={() => onChangePlaybackRate(rate)}
                className={`py-2 rounded-lg font-mono-tabular text-xs font-medium transition-colors disabled:opacity-40 ${
                  playbackRate === rate
                    ? 'bg-amber-500 text-zinc-950 font-semibold'
                    : 'bg-white/[0.06] text-zinc-300 hover:bg-white/10 border border-white/8'
                }`}
              >
                {rate}x
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-white/8 bg-[#11141A]/90 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-zinc-100 flex items-center gap-2">
              <Clock className="w-4 h-4 text-zinc-400" />
              <span>Minuterie de sommeil</span>
            </h2>
            {sleepTimerMinutes !== null && (
              <span className="font-mono-tabular text-xs text-amber-400">
                {formatDuration(sleepRemainingSec)} restant
              </span>
            )}
          </div>
          <div className="grid grid-cols-5 gap-2">
            <button
              onClick={() => onSetSleepTimer(null)}
              className={`py-2 rounded-lg text-xs font-medium transition-colors ${
                sleepTimerMinutes === null
                  ? 'bg-amber-500 text-zinc-950 font-semibold'
                  : 'bg-white/[0.06] text-zinc-400 hover:bg-white/10 border border-white/8'
              }`}
            >
              Off
            </button>
            {SLEEP_OPTIONS.map((mins) => (
              <button
                key={mins}
                onClick={() => onSetSleepTimer(mins)}
                className={`py-2 rounded-lg font-mono-tabular text-xs font-medium transition-colors ${
                  sleepTimerMinutes === mins
                    ? 'bg-amber-500 text-zinc-950 font-semibold'
                    : 'bg-white/[0.06] text-zinc-300 hover:bg-white/10 border border-white/8'
                }`}
              >
                {mins}m
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
});
