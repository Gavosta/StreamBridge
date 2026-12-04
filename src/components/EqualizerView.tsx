import { Power, RotateCcw, Clock } from 'lucide-react';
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
  onUpdateBand: (index: number, gain: number) => void;
  onApplyPreset: (presetId: string) => void;
  onToggleEq: () => void;
  onChangePlaybackRate: (rate: number) => void;
  onSetSleepTimer: (minutes: number | null) => void;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5];
const SLEEP_OPTIONS = [15, 30, 45, 60];

export function EqualizerView({
  bands,
  eqEnabled,
  eqActive,
  isPlaying,
  currentTrack,
  playbackRate,
  sleepTimerMinutes,
  sleepRemainingSec,
  onUpdateBand,
  onApplyPreset,
  onToggleEq,
  onChangePlaybackRate,
  onSetSleepTimer,
}: EqualizerViewProps) {
  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-zinc-100">
            Audio Equalizer & Output
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            5-band Web Audio shelving and peaking filters with playback speed and sleep timer.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => onApplyPreset('flat')}
            className="px-3.5 py-2 rounded-lg border border-white/10 text-xs font-medium text-zinc-300 hover:bg-white/6 flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Flat</span>
          </button>

          <button
            onClick={onToggleEq}
            className={`px-4 py-2 rounded-lg text-xs font-medium flex items-center gap-2 transition-colors whitespace-nowrap ${
              eqEnabled
                ? 'bg-amber-500 text-zinc-950'
                : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
            }`}
          >
            <Power className="w-3.5 h-3.5" />
            <span>{eqEnabled ? 'EQ Active' : 'EQ Bypassed'}</span>
          </button>
        </div>
      </div>

      {/* Live Spectrum Readout */}
      <div className="rounded-2xl border border-white/8 bg-[#11141A] p-5 space-y-3">
        <div className="flex items-center justify-between text-xs text-zinc-400">
          <span>
            {currentTrack
              ? `Output Spectrum · ${currentTrack.title}`
              : 'Output Spectrum · Idle'}
          </span>
          <span className="font-mono-tabular text-zinc-500">
            {eqActive
              ? 'Web Audio DSP Engaged'
              : 'Direct Stream Pass-Through (Non-CORS)'}
          </span>
        </div>
        <SpectrumVisualizer isPlaying={isPlaying} eqActive={eqActive} height={76} barCount={56} />
      </div>

      {/* 5-Band EQ Console */}
      <div className="rounded-2xl border border-white/8 bg-[#11141A] p-6 space-y-6">
        <div className="flex flex-wrap items-center gap-2">
          {EQ_PRESETS.map((preset) => {
            const matches = bands.every(
              (b, i) => Math.abs(b.gain - (preset.gains[i] ?? 0)) < 0.05
            );
            return (
              <button
                key={preset.id}
                onClick={() => onApplyPreset(preset.id)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  matches && eqEnabled
                    ? 'bg-amber-500/18 text-amber-300 border border-amber-500/40'
                    : 'bg-white/[0.04] text-zinc-400 hover:text-zinc-100 border border-white/8'
                }`}
              >
                {preset.name}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-5 gap-3 sm:gap-6 pt-2">
          {bands.map((band, idx) => (
            <div
              key={band.frequency}
              className="flex flex-col items-center gap-3 py-3 rounded-xl bg-black/25 border border-white/6"
            >
              <span className="font-mono-tabular text-xs font-medium text-amber-400">
                {band.gain > 0 ? `+${band.gain.toFixed(1)}` : band.gain.toFixed(1)} dB
              </span>

              <div className="h-36 flex items-center justify-center">
                <input
                  type="range"
                  min={-12}
                  max={12}
                  step={0.5}
                  value={band.gain}
                  disabled={!eqEnabled}
                  onChange={(e) => onUpdateBand(idx, Number(e.target.value))}
                  aria-label={`${band.label} gain`}
                  style={{
                    writingMode: 'vertical-lr',
                    direction: 'rtl',
                  }}
                  className="h-32 accent-amber-500 cursor-pointer disabled:opacity-40"
                />
              </div>

              <span className="font-mono-tabular text-xs text-zinc-400">
                {band.label}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Speed & Sleep Timer Row */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-white/8 bg-[#11141A] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-zinc-100">
              Playback Speed
            </h2>
            <span className="font-mono-tabular text-xs text-zinc-400">
              {currentTrack?.isLive ? 'Locked (Live Stream)' : `${playbackRate}x`}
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
                    ? 'bg-amber-500 text-zinc-950'
                    : 'bg-white/[0.04] text-zinc-300 hover:bg-white/8 border border-white/8'
                }`}
              >
                {rate}x
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-white/8 bg-[#11141A] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-zinc-100 flex items-center gap-2">
              <Clock className="w-4 h-4 text-zinc-400" />
              <span>Sleep Timer</span>
            </h2>
            {sleepTimerMinutes !== null && (
              <span className="font-mono-tabular text-xs text-amber-400">
                {formatDuration(sleepRemainingSec)} remaining
              </span>
            )}
          </div>
          <div className="grid grid-cols-5 gap-2">
            <button
              onClick={() => onSetSleepTimer(null)}
              className={`py-2 rounded-lg text-xs font-medium transition-colors ${
                sleepTimerMinutes === null
                  ? 'bg-zinc-700 text-zinc-100'
                  : 'bg-white/[0.04] text-zinc-400 hover:bg-white/8 border border-white/8'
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
                    ? 'bg-amber-500 text-zinc-950'
                    : 'bg-white/[0.04] text-zinc-300 hover:bg-white/8 border border-white/8'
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
}
