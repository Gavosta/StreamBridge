import { memo, useEffect, useRef } from 'react';
import { audioEngine } from '../services/audioEngine';

interface SpectrumVisualizerProps {
  isPlaying: boolean;
  eqActive: boolean;
  height?: number;
  barCount?: number;
  className?: string;
}

export const SpectrumVisualizer = memo(function SpectrumVisualizer({
  isPlaying,
  eqActive,
  height = 56,
  barCount = 44,
  className = '',
}: SpectrumVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const bufferLength = audioEngine.getAnalyserBinCount();
    const dataArray = new Uint8Array(new ArrayBuffer(bufferLength));
    let rafId = 0;
    let phase = 0;

    const drawFrame = (animate: boolean) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const targetW = Math.max(100, Math.floor(rect.width * dpr));
      const targetH = Math.max(24, Math.floor(height * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.clearRect(0, 0, canvas.width, canvas.height);

      const hasRealSignal =
        isPlaying && eqActive && audioEngine.getFrequencyData(dataArray);
      const gap = 3 * dpr;
      const barWidth = Math.max(2 * dpr, (canvas.width - gap * (barCount - 1)) / barCount);

      if (animate) phase += 0.055;

      for (let i = 0; i < barCount; i++) {
        let magnitude = 0.06;

        if (hasRealSignal) {
          const binIndex = Math.min(
            bufferLength - 1,
            Math.floor((i / barCount) * (bufferLength * 0.72))
          );
          magnitude = Math.max(0.06, dataArray[binIndex] / 255);
        } else if (isPlaying && !prefersReducedMotion) {
          const wave1 = Math.sin(phase + i * 0.28) * 0.24;
          const wave2 = Math.cos(phase * 1.4 - i * 0.19) * 0.18;
          magnitude = Math.max(0.12, Math.min(0.85, 0.42 + wave1 + wave2));
        } else if (isPlaying) {
          magnitude = 0.32;
        }

        const barH = Math.max(3 * dpr, magnitude * (canvas.height - 4 * dpr));
        const x = i * (barWidth + gap);
        const y = canvas.height - barH;

        ctx.fillStyle = isPlaying
          ? `rgba(245, 158, 11, ${0.35 + magnitude * 0.65})`
          : 'rgba(161, 161, 170, 0.22)';

        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barH, 2 * dpr);
        ctx.fill();
      }
    };

    if (!isPlaying || prefersReducedMotion) {
      drawFrame(false);
      return;
    }

    const loop = () => {
      if (!document.hidden) {
        drawFrame(true);
      }
      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, eqActive, height, barCount]);

  return (
    <canvas
      ref={canvasRef}
      style={{ height: `${height}px` }}
      className={`w-full block ${className}`}
      aria-hidden="true"
    />
  );
});
