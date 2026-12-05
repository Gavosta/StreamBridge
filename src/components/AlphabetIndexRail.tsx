import { memo, useCallback, useRef, useState } from 'react';

interface AlphabetIndexRailProps {
  letters: string[];
  activeLetter: string | null;
  contained?: boolean;
  onSelectLetter: (letter: string, smooth?: boolean) => void;
}

export const AlphabetIndexRail = memo(function AlphabetIndexRail({
  letters,
  activeLetter,
  contained = false,
  onSelectLetter,
}: AlphabetIndexRailProps) {
  const railRef = useRef<HTMLDivElement | null>(null);
  const [scrubbing, setScrubbing] = useState(false);

  const pickLetterFromPointer = useCallback(
    (clientY: number, smooth: boolean) => {
      const el = railRef.current;
      if (!el || letters.length === 0) return;
      const rect = el.getBoundingClientRect();
      if (rect.height <= 0) return;
      const rel = Math.max(0, Math.min(0.9999, (clientY - rect.top) / rect.height));
      const idx = Math.floor(rel * letters.length);
      const letter = letters[idx];
      if (letter) {
        onSelectLetter(letter, smooth);
      }
    },
    [letters, onSelectLetter]
  );

  if (letters.length === 0) return null;

  return (
    <div
      style={contained ? undefined : { top: 'calc(50% - 1.5rem)' }}
      className={
        contained
          ? 'absolute right-0 top-1/2 -translate-y-1/2 z-20 max-h-full flex items-center gap-2 pointer-events-none'
          : 'fixed right-2 sm:right-5 -translate-y-1/2 z-20 flex items-center gap-2.5 pointer-events-none'
      }
    >
      {scrubbing && activeLetter && (
        <div className="w-11 h-11 rounded-2xl bg-[#14181E]/95 border border-[#92d813]/75 shadow-[0_0_20px_rgba(146,216,19,0.45)] flex items-center justify-center font-display text-lg font-bold text-white">
          {activeLetter}
        </div>
      )}

      <div
        ref={railRef}
        role="navigation"
        aria-label="Index alphabétique"
        onPointerDown={(e) => {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          setScrubbing(true);
          pickLetterFromPointer(e.clientY, false);
        }}
        onPointerMove={(e) => {
          if (!scrubbing) return;
          e.preventDefault();
          pickLetterFromPointer(e.clientY, false);
        }}
        onPointerUp={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
          setScrubbing(false);
        }}
        onPointerCancel={() => setScrubbing(false)}
        className={`pointer-events-auto touch-none select-none ${
          contained ? 'max-h-full' : 'max-h-[calc(100vh-14rem)]'
        } overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden rounded-full px-1 py-2 bg-gradient-to-b from-[#2A2F36]/95 via-[#171A20]/95 to-[#101216]/95 border border-white/15 shadow-[0_14px_34px_rgba(0,0,0,0.72),inset_0_1px_0_rgba(255,255,255,0.18)] backdrop-blur-md flex flex-col items-center gap-0.5 cursor-ns-resize`}
      >
        {letters.map((letter) => {
          const isActive = activeLetter === letter;
          return (
            <button
              key={letter}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelectLetter(letter, true);
              }}
              aria-label={`Aller à la lettre ${letter}`}
              className={`min-w-[26px] h-[22px] sm:h-[24px] px-1.5 rounded-full flex items-center justify-center font-display text-[11px] sm:text-xs leading-none transition-all ${
                isActive
                  ? 'text-white font-bold bg-[#6db10c]/30 ring-2 ring-[#92d813] shadow-[0_0_12px_rgba(146,216,19,0.9),inset_0_0_6px_rgba(146,216,19,0.45)] scale-105'
                  : 'text-zinc-200/90 font-semibold hover:text-white'
              }`}
            >
              {letter}
            </button>
          );
        })}
      </div>
    </div>
  );
});
