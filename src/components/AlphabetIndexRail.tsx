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

  const railPill = (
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
      className={
        contained
          ? 'pointer-events-auto touch-none select-none w-full h-full max-h-full overflow-hidden rounded-full px-0.5 py-2 bg-[#141820]/94 border border-white/12 shadow-[0_8px_24px_rgba(0,0,0,0.5)] backdrop-blur-md flex flex-col items-center justify-between cursor-ns-resize'
          : 'pointer-events-auto touch-none select-none max-h-[calc(100vh-14rem)] overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden rounded-full px-1 py-2 bg-gradient-to-b from-[#2A2F36]/95 via-[#171A20]/95 to-[#101216]/95 border border-white/15 shadow-[0_14px_34px_rgba(0,0,0,0.72),inset_0_1px_0_rgba(255,255,255,0.18)] backdrop-blur-md flex flex-col items-center gap-0.5 cursor-ns-resize'
      }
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
            className={
              contained
                ? `flex-1 min-h-0 w-full min-w-[26px] rounded-full flex items-center justify-center font-display text-[11px] sm:text-xs leading-none transition-colors ${
                    isActive
                      ? 'bg-[#76c10e] text-[#0b0d10] font-bold shadow-[0_0_10px_rgba(146,216,19,0.65)]'
                      : 'text-zinc-300 font-semibold hover:text-white'
                  }`
                : `min-w-[26px] h-[22px] sm:h-[24px] px-1.5 rounded-full flex items-center justify-center font-display text-[11px] sm:text-xs leading-none transition-all ${
                    isActive
                      ? 'text-white font-bold bg-[#6db10c]/30 ring-2 ring-[#92d813] shadow-[0_0_12px_rgba(146,216,19,0.9),inset_0_0_6px_rgba(146,216,19,0.45)] scale-105'
                      : 'text-zinc-200/90 font-semibold hover:text-white'
                  }`
            }
          >
            {letter}
          </button>
        );
      })}
    </div>
  );

  if (contained) {
    return (
      <div className="relative shrink-0 w-8 sm:w-9 h-full py-0.5 flex items-stretch justify-center pointer-events-none">
        {scrubbing && activeLetter && (
          <div className="absolute right-10 sm:right-11 top-1/2 -translate-y-1/2 z-30 w-11 h-11 rounded-xl bg-[#141820]/95 border border-[#92d813]/75 shadow-[0_0_20px_rgba(146,216,19,0.45)] flex items-center justify-center font-display text-lg font-bold text-[#b5e55e]">
            {activeLetter}
          </div>
        )}
        {railPill}
      </div>
    );
  }

  return (
    <div
      style={{ top: 'calc(50% - 1.5rem)' }}
      className="fixed right-2 sm:right-5 -translate-y-1/2 z-20 flex items-center gap-2.5 pointer-events-none"
    >
      {scrubbing && activeLetter && (
        <div className="w-11 h-11 rounded-2xl bg-[#14181E]/95 border border-[#92d813]/75 shadow-[0_0_20px_rgba(146,216,19,0.45)] flex items-center justify-center font-display text-lg font-bold text-white">
          {activeLetter}
        </div>
      )}
      {railPill}
    </div>
  );
});
