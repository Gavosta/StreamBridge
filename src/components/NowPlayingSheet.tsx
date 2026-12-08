import { useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  Download,
  Edit3,
  FileText,
  Gauge,
  ListMusic,
  Loader2,
  MoreHorizontal,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { EqBand, Playlist, RepeatMode, Track } from '../types/audio';
import { formatDuration } from '../utils/formatters';
import { isMobilePlatform } from '../utils/platform';
import { EqualizerView } from './EqualizerView';
import { TrackArtwork } from './TrackArtwork';

type SheetTab = 'player' | 'lyrics' | 'equalizer';

interface ParsedLyricLine {
  timeSec: number | null;
  text: string;
}

function parseLyrics(raw?: string): { synced: boolean; lines: ParsedLyricLine[] } {
  if (!raw || !raw.trim()) return { synced: false, lines: [] };
  const rawLines = raw.split(/\r?\n/);
  const parsed: ParsedLyricLine[] = [];
  let hasTimestamps = false;

  const lrcRegex = /^\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)$/;
  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = trimmed.match(lrcRegex);
    if (match) {
      hasTimestamps = true;
      const mins = Number(match[1]);
      const secs = Number(match[2]);
      const msStr = match[3] || '0';
      const ms = Number(msStr.padEnd(3, '0')) / 1000;
      const text = match[4].trim();
      if (text) {
        parsed.push({ timeSec: mins * 60 + secs + ms, text });
      }
    } else if (!/^\[(ar|ti|al|by|offset):/i.test(trimmed)) {
      parsed.push({ timeSec: null, text: trimmed });
    }
  }

  return { synced: hasTimestamps, lines: parsed };
}

const LYRICS_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

interface NowPlayingSheetProps {
  isOpen: boolean;
  track: Track | null;
  isPlaying: boolean;
  isBuffering: boolean;
  currentTime: number;
  duration: number;
  volume?: number;
  isMuted?: boolean;
  shuffle: boolean;
  repeatMode: RepeatMode;
  isDownloading: boolean;
  playlists: Playlist[];
  activePlaylistId?: string | null;
  eqBands: EqBand[];
  eqEnabled: boolean;
  eqActive: boolean;
  playbackRate: number;
  sleepTimerMinutes: number | null;
  sleepRemainingSec: number;
  lyricsAutoScroll: boolean;
  lyricsScrollSpeed: number;
  onClose: () => void;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onSeek: (sec: number) => void;
  onVolumeChange?: (volume: number) => void;
  onToggleMute?: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onDownloadOffline: (track: Track) => void;
  onRemoveOffline: (trackId: string) => void;
  onAddTrackToPlaylist: (playlistId: string, trackId: string) => void;
  onRemoveFromPlaylist?: (playlistId: string, trackId: string) => void;
  onAddToQueue: (trackId: string) => void;
  onOpenQueue: () => void;
  onUpdateEqBand: (index: number, gain: number) => void;
  onApplyEqPreset: (presetId: string) => void;
  onToggleEq: () => void;
  onChangePlaybackRate: (rate: number) => void;
  onSetSleepTimer: (minutes: number | null) => void;
  onToggleLyricsAutoScroll: () => void;
  onChangeLyricsSpeed: (speed: number) => void;
  onFetchLyrics: (track: Track) => Promise<string | null>;
  onSaveLyrics: (trackId: string, lyrics: string) => Promise<void>;
}

export function NowPlayingSheet({
  isOpen,
  track,
  isPlaying,
  isBuffering,
  currentTime,
  duration,
  volume = 1,
  isMuted = false,
  shuffle,
  repeatMode,
  isDownloading,
  playlists,
  activePlaylistId,
  eqBands,
  eqEnabled,
  eqActive,
  playbackRate,
  sleepTimerMinutes,
  sleepRemainingSec,
  lyricsAutoScroll,
  lyricsScrollSpeed,
  onClose,
  onTogglePlay,
  onNext,
  onPrevious,
  onSeek,
  onVolumeChange,
  onToggleMute,
  onToggleShuffle,
  onCycleRepeat,
  onDownloadOffline,
  onRemoveOffline,
  onAddTrackToPlaylist,
  onRemoveFromPlaylist,
  onAddToQueue,
  onOpenQueue,
  onUpdateEqBand,
  onApplyEqPreset,
  onToggleEq,
  onChangePlaybackRate,
  onSetSleepTimer,
  onToggleLyricsAutoScroll,
  onChangeLyricsSpeed,
  onFetchLyrics,
  onSaveLyrics,
}: NowPlayingSheetProps) {
  const [activeTab, setActiveTab] = useState<SheetTab>('player');
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [isEditingLyrics, setIsEditingLyrics] = useState(false);
  const [lyricsDraft, setLyricsDraft] = useState('');
  const [fetchingLyrics, setFetchingLyrics] = useState(false);
  const [dragOffsetY, setDragOffsetY] = useState(0);
  const [isDraggingSheet, setIsDraggingSheet] = useState(false);
  const showVolumeControl = !isMobilePlatform();

  const sheetRootRef = useRef<HTMLDivElement | null>(null);
  const lyricsContainerRef = useRef<HTMLDivElement | null>(null);
  const activeLineRef = useRef<HTMLButtonElement | null>(null);
  const topDragRef = useRef<{ active: boolean; startY: number; startAt: number; moved: boolean }>({
    active: false,
    startY: 0,
    startAt: 0,
    moved: false,
  });
  const suppressClickUntilRef = useRef(0);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const sheetTouchRef = useRef<{
    active: boolean;
    mode: 'pending' | 'drag' | 'scroll' | 'horizontal';
    startX: number;
    startY: number;
    startAt: number;
    lastOffsetY: number;
    initialScrollTop: number;
    scrollableEl: HTMLElement | null;
  }>({
    active: false,
    mode: 'pending',
    startX: 0,
    startY: 0,
    startAt: 0,
    lastOffsetY: 0,
    initialScrollTop: 0,
    scrollableEl: null,
  });

  useEffect(() => {
    if (!isOpen) {
      setDragOffsetY(0);
      setIsDraggingSheet(false);
    }
  }, [isOpen]);

  useEffect(() => {
    const sheetEl = sheetRootRef.current;
    if (!isOpen || !sheetEl) return;

    const findScrollableAncestor = (startEl: HTMLElement | null): HTMLElement | null => {
      let node = startEl;
      while (node && node !== sheetEl) {
        const style = window.getComputedStyle(node);
        const canScrollY =
          (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
          node.scrollHeight > node.clientHeight + 2;
        if (canScrollY) return node;
        node = node.parentElement;
      }
      return null;
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const target = e.target as HTMLElement | null;
      if (
        target?.closest(
          'input, textarea, select, [contenteditable="true"], [data-no-sheet-drag="true"]'
        )
      ) {
        sheetTouchRef.current.active = false;
        return;
      }
      const touch = e.touches[0];
      const scrollableEl = findScrollableAncestor(target);
      sheetTouchRef.current = {
        active: true,
        mode: 'pending',
        startX: touch.clientX,
        startY: touch.clientY,
        startAt: performance.now(),
        lastOffsetY: 0,
        initialScrollTop: scrollableEl ? scrollableEl.scrollTop : 0,
        scrollableEl,
      };
    };

    const onTouchMove = (e: TouchEvent) => {
      const state = sheetTouchRef.current;
      if (!state.active || e.touches.length !== 1) return;
      const touch = e.touches[0];
      const dx = touch.clientX - state.startX;
      const dy = touch.clientY - state.startY;

      if (state.mode === 'pending') {
        if (Math.hypot(dx, dy) < 8) return;
        if (Math.abs(dx) > Math.abs(dy) * 1.2) {
          state.mode = 'horizontal';
          return;
        }
        const nestedTop = state.scrollableEl ? state.scrollableEl.scrollTop : 0;
        if (
          dy > 0 &&
          state.initialScrollTop <= 2 &&
          nestedTop <= 2 &&
          sheetEl.scrollTop <= 2
        ) {
          state.mode = 'drag';
          setIsDraggingSheet(true);
        } else {
          state.mode = 'scroll';
          return;
        }
      }

      if (state.mode === 'drag') {
        if (e.cancelable) e.preventDefault();
        const offset = Math.max(0, Math.min(dy, window.innerHeight || 640));
        state.lastOffsetY = offset;
        setDragOffsetY(offset);
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      const state = sheetTouchRef.current;
      if (!state.active) return;
      state.active = false;

      if (state.mode === 'drag') {
        setIsDraggingSheet(false);
        const offset = state.lastOffsetY;
        const dt = Math.max(1, performance.now() - state.startAt);
        const velocity = offset / dt;
        if (offset > 14) {
          suppressClickUntilRef.current = performance.now() + 260;
        }
        if (offset >= 90 || velocity > 0.45) {
          setDragOffsetY(0);
          onCloseRef.current();
          return;
        }
        setDragOffsetY(0);
        return;
      }

      if (state.mode === 'horizontal' && e.changedTouches.length > 0) {
        const touch = e.changedTouches[0];
        const dx = touch.clientX - state.startX;
        const dy = touch.clientY - state.startY;
        if (state.startX <= 64 && dx > 65 && dx > Math.abs(dy) * 1.35) {
          onCloseRef.current();
        }
      }
    };

    sheetEl.addEventListener('touchstart', onTouchStart, { passive: true });
    sheetEl.addEventListener('touchmove', onTouchMove, { passive: false });
    sheetEl.addEventListener('touchend', onTouchEnd, { passive: true });
    sheetEl.addEventListener('touchcancel', onTouchEnd, { passive: true });

    return () => {
      sheetEl.removeEventListener('touchstart', onTouchStart);
      sheetEl.removeEventListener('touchmove', onTouchMove);
      sheetEl.removeEventListener('touchend', onTouchEnd);
      sheetEl.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [isOpen, track?.id]);

  useEffect(() => {
    setIsEditingLyrics(false);
    setLyricsDraft(track?.lyrics || '');
  }, [track?.id, track?.lyrics]);

  const parsedLyrics = useMemo(() => parseLyrics(track?.lyrics), [track?.lyrics]);

  const activeLyricIndex = useMemo(() => {
    if (!parsedLyrics.synced || parsedLyrics.lines.length === 0) return -1;
    let idx = -1;
    for (let i = 0; i < parsedLyrics.lines.length; i++) {
      const t = parsedLyrics.lines[i].timeSec;
      if (t !== null && currentTime >= t) {
        idx = i;
      }
    }
    return idx;
  }, [parsedLyrics, currentTime]);

  // Auto-scroll synced LRC line into center
  useEffect(() => {
    if (
      !isOpen ||
      activeTab !== 'lyrics' ||
      !lyricsAutoScroll ||
      !parsedLyrics.synced ||
      activeLyricIndex < 0
    ) {
      return;
    }
    activeLineRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'center',
    });
  }, [isOpen, activeTab, lyricsAutoScroll, parsedLyrics.synced, activeLyricIndex]);

  // Auto-scroll plain-text lyrics at user-selected speed (lyricsScrollSpeed)
  useEffect(() => {
    if (
      !isOpen ||
      activeTab !== 'lyrics' ||
      !lyricsAutoScroll ||
      parsedLyrics.synced ||
      !isPlaying ||
      parsedLyrics.lines.length === 0
    ) {
      return;
    }

    let rafId = 0;
    let lastTime = performance.now();

    const step = (now: number) => {
      const dt = (now - lastTime) / 1000;
      lastTime = now;
      const el = lyricsContainerRef.current;
      if (el) {
        el.scrollTop += dt * 22 * lyricsScrollSpeed;
      }
      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [
    isOpen,
    activeTab,
    lyricsAutoScroll,
    parsedLyrics.synced,
    parsedLyrics.lines.length,
    isPlaying,
    lyricsScrollSpeed,
  ]);

  if (!isOpen || !track) return null;

  const playlistsContainingTrack = playlists
    .filter((pl) => Array.isArray(pl.trackIds) && pl.trackIds.includes(track.id))
    .sort((a, b) => {
      if (a.id === activePlaylistId) return -1;
      if (b.id === activePlaylistId) return 1;
      return 0;
    });
  const activePlaylistMatch =
    activePlaylistId &&
    activePlaylistId !== 'favorites' &&
    activePlaylistId !== 'offline'
      ? playlistsContainingTrack.find((pl) => pl.id === activePlaylistId) ?? null
      : null;
  const otherPlaylistsContainingTrack = activePlaylistMatch
    ? playlistsContainingTrack.filter((pl) => pl.id !== activePlaylistMatch.id)
    : playlistsContainingTrack;
  const playlistsWithoutTrack = playlists.filter(
    (pl) => !Array.isArray(pl.trackIds) || !pl.trackIds.includes(track.id)
  );

  const effectiveDuration = duration || track.duration || 0;
  const remaining = Math.max(0, effectiveDuration - currentTime);
  const progressPct =
    effectiveDuration > 0
      ? Math.min(100, Math.max(0, (currentTime / effectiveDuration) * 100))
      : 0;

  const handleFetchLyrics = async () => {
    setFetchingLyrics(true);
    try {
      const found = await onFetchLyrics(track);
      if (found) setLyricsDraft(found);
    } finally {
      setFetchingLyrics(false);
    }
  };

  const handleHandlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button[data-no-drag="true"]')) return;
    topDragRef.current = {
      active: true,
      startY: e.clientY,
      startAt: performance.now(),
      moved: false,
    };
    setIsDraggingSheet(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors
    }
  };

  const handleHandlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!topDragRef.current.active) return;
    const dy = e.clientY - topDragRef.current.startY;
    if (Math.abs(dy) > 6) {
      topDragRef.current.moved = true;
    }
    if (dy > 0) {
      setDragOffsetY(Math.min(dy, 480));
    } else {
      setDragOffsetY(0);
    }
  };

  const handleHandlePointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!topDragRef.current.active) return;
    topDragRef.current.active = false;
    setIsDraggingSheet(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
    const dy = Math.max(0, e.clientY - topDragRef.current.startY);
    const dt = Math.max(1, performance.now() - topDragRef.current.startAt);
    const velocity = dy / dt;
    if (dy >= 65 || velocity > 0.55) {
      setDragOffsetY(0);
      onClose();
      return;
    }
    setDragOffsetY(0);
  };

  return (
    <div
      ref={sheetRootRef}
      style={{
        transform: dragOffsetY > 0 ? `translateY(${dragOffsetY}px)` : undefined,
        opacity: dragOffsetY > 0 ? Math.max(0.4, 1 - dragOffsetY / 420) : 1,
        transition: isDraggingSheet ? 'none' : 'transform 200ms ease-out, opacity 200ms ease-out',
      }}
      onClickCapture={(e) => {
        if (performance.now() < suppressClickUntilRef.current) {
          e.stopPropagation();
          e.preventDefault();
        }
      }}
      className="fixed inset-0 z-50 flex flex-col bg-gradient-to-b from-[#3A3B3D] via-[#1C1D21] to-[#0B0C0F] text-white overflow-y-auto overscroll-contain"
      role="dialog"
      aria-modal="true"
      aria-label="Lecteur immersif"
    >
      {/* Top Swipe Handle & Header */}
      <div
        style={{ paddingTop: 'calc(var(--safe-top) + 0.65rem)' }}
        onPointerDown={handleHandlePointerDown}
        onPointerMove={handleHandlePointerMove}
        onPointerUp={handleHandlePointerEnd}
        onPointerCancel={handleHandlePointerEnd}
        className="w-full max-w-lg mx-auto px-6 pb-2 flex flex-col items-center shrink-0 select-none"
      >
        <div className="w-full relative flex items-center justify-center min-h-[42px] mb-1">
          <button
            type="button"
            data-no-drag="true"
            onClick={onClose}
            aria-label="Réduire le lecteur"
            title="Réduire le lecteur (Échap)"
            className="absolute left-0 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] -ml-2 rounded-full flex items-center justify-center text-white/75 hover:text-white hover:bg-white/10 transition-colors"
          >
            <ChevronDown className="w-5 h-5" />
          </button>

          <div
            role="button"
            tabIndex={0}
            onClick={() => {
              if (!topDragRef.current.moved) onClose();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') onClose();
            }}
            aria-label="Glisser vers le bas pour réduire le lecteur"
            className="px-10 py-3 -my-2 flex items-center justify-center cursor-grab active:cursor-grabbing"
          >
            <div className="w-12 h-1.5 rounded-full bg-white/35 hover:bg-white/55 transition-colors" />
          </div>

          {!track.isLive && (
            <button
              type="button"
              data-no-drag="true"
              onClick={() =>
                track.isOffline ? onRemoveOffline(track.id) : onDownloadOffline(track)
              }
              aria-label={
                track.isOffline
                  ? 'Retirer du mode hors ligne'
                  : 'Télécharger hors ligne (320 kbps)'
              }
              className={`absolute right-0 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] -mr-2 rounded-full flex items-center justify-center transition-colors ${
                track.isOffline
                  ? 'text-emerald-400'
                  : 'text-white/75 hover:text-white'
              }`}
            >
              {isDownloading ? (
                <Loader2 className="w-5 h-5 animate-spin text-amber-400" />
              ) : track.isOffline ? (
                <CheckCircle2 className="w-5 h-5" />
              ) : (
                <Download className="w-5 h-5" />
              )}
            </button>
          )}
        </div>

        {/* Integrated Mode Switcher: Lecteur / Paroles / Égaliseur */}
        <div className="w-full grid grid-cols-3 gap-1.5 mt-2 p-1 rounded-xl bg-black/25 border border-white/10">
          <button
            onClick={() => setActiveTab('player')}
            className={`py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              activeTab === 'player'
                ? 'bg-amber-500 text-zinc-950'
                : 'text-white/70 hover:text-white'
            }`}
          >
            Lecteur
          </button>
          <button
            onClick={() => setActiveTab('lyrics')}
            className={`py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
              activeTab === 'lyrics'
                ? 'bg-amber-500 text-zinc-950'
                : 'text-white/70 hover:text-white'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Paroles</span>
          </button>
          <button
            onClick={() => setActiveTab('equalizer')}
            className={`py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
              activeTab === 'equalizer'
                ? 'bg-amber-500 text-zinc-950'
                : 'text-white/70 hover:text-white'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Égaliseur</span>
          </button>
        </div>
      </div>

      {/* Main Content Container */}
      <div className="flex-1 w-full max-w-lg mx-auto px-6 pb-8 pt-2 flex flex-col justify-between gap-5">
        {activeTab === 'player' && (
          <>
            {/* Artwork */}
            <div className="flex items-center justify-center py-2">
              <TrackArtwork
                trackId={track.id}
                artworkUrl={track.artworkUrl}
                hasCachedArtwork={track.hasCachedArtwork}
                priority
                title={track.title}
                sourceType={track.sourceType}
                size="xl"
                isPlaying={isPlaying}
                className="!w-full !max-w-[300px] !aspect-square !h-auto !rounded-2xl shadow-[0_24px_60px_rgba(0,0,0,0.55)] !border-white/10"
              />
            </div>

            {/* Title, Artist, Technical Format + Star & More */}
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <h2 className="font-display text-2xl font-bold tracking-tight text-white truncate">
                    {track.title}
                  </h2>
                  <p className="text-base text-white/80 truncate mt-0.5">
                    {track.artist || 'Artiste inconnu'}
                  </p>
                  <p className="text-sm text-white/65 truncate mt-0.5">
                    {track.album || 'Album inconnu'}
                    {track.genre ? ` · ${track.genre}` : ''}
                  </p>
                  <p className="text-xs text-white/50 font-mono-tabular truncate mt-1">
                    {track.format || 'MP3'}
                    {track.bitrate ? ` · ${track.bitrate}` : ''}
                    {track.sampleRate ? ` · ${track.sampleRate} Hz` : ''}
                    {track.year ? ` · ${track.year}` : ''}
                    {track.isOffline ? ' · Hors ligne' : ''}
                  </p>
                </div>

                <div className="flex items-center gap-1.5 shrink-0 relative">
                  <button
                    onClick={() => setShowMoreMenu((v) => !v)}
                    aria-label="Plus d'options"
                    className="min-w-[44px] min-h-[44px] rounded-full bg-white/10 hover:bg-white/15 flex items-center justify-center transition-colors"
                  >
                    <MoreHorizontal className="w-5 h-5 text-white/85" />
                  </button>

                  {showMoreMenu && (
                    <>
                      <div
                        className="fixed inset-0 z-20"
                        onClick={() => setShowMoreMenu(false)}
                      />
                      <div
                        data-no-sheet-drag="true"
                        className="absolute right-0 bottom-12 z-30 w-64 max-h-[60vh] overflow-y-auto rounded-2xl bg-[#1C1F28] border border-white/15 shadow-2xl py-2 text-sm"
                      >
                        <button
                          onClick={() => {
                            onAddToQueue(track.id);
                            setShowMoreMenu(false);
                          }}
                          className="w-full px-4 py-2.5 text-left text-zinc-100 hover:bg-white/10"
                        >
                          Ajouter à la file d’attente
                        </button>
                        {!track.isLive && (
                          <button
                            onClick={() => {
                              if (track.isOffline) onRemoveOffline(track.id);
                              else onDownloadOffline(track);
                              setShowMoreMenu(false);
                            }}
                            className="w-full px-4 py-2.5 text-left text-zinc-100 hover:bg-white/10"
                          >
                            {track.isOffline
                              ? 'Supprimer du cache hors ligne'
                              : 'Mettre en cache (320 kbps · 48 kHz)'}
                          </button>
                        )}
                        {onRemoveFromPlaylist && activePlaylistMatch && (
                          <div className="border-t border-white/10 mt-1 pt-1">
                            <button
                              onClick={() => {
                                onRemoveFromPlaylist(activePlaylistMatch.id, track.id);
                                setShowMoreMenu(false);
                              }}
                              className="w-full px-4 py-2.5 text-left text-red-300 hover:bg-red-500/10"
                            >
                              <div className="truncate font-medium">
                                Retirer de « {activePlaylistMatch.name} »
                              </div>
                              {track.isOffline && (
                                <div className="text-[11px] text-emerald-400/90 mt-0.5">
                                  Cache hors ligne conservé
                                </div>
                              )}
                            </button>
                          </div>
                        )}
                        {onRemoveFromPlaylist && otherPlaylistsContainingTrack.length > 0 && (
                          <div className="border-t border-white/10 mt-1 pt-1">
                            <div className="px-4 py-1 text-[11px] text-zinc-400 flex items-center justify-between gap-2">
                              <span>Retirer de la playlist</span>
                              {track.isOffline && (
                                <span className="text-[10px] text-emerald-400">
                                  Cache conservé
                                </span>
                              )}
                            </div>
                            {otherPlaylistsContainingTrack.slice(0, 5).map((pl) => (
                              <button
                                key={`remove-${pl.id}`}
                                onClick={() => {
                                  onRemoveFromPlaylist(pl.id, track.id);
                                  setShowMoreMenu(false);
                                }}
                                className="w-full px-4 py-2 text-left text-red-300 hover:bg-red-500/10 truncate"
                              >
                                {pl.name}
                              </button>
                            ))}
                          </div>
                        )}
                        {playlistsWithoutTrack.length > 0 && (
                          <div className="border-t border-white/10 mt-1 pt-1">
                            <div className="px-4 py-1 text-[11px] text-zinc-400">
                              Ajouter à la playlist
                            </div>
                            {playlistsWithoutTrack.slice(0, 5).map((pl) => (
                              <button
                                key={pl.id}
                                onClick={() => {
                                  onAddTrackToPlaylist(pl.id, track.id);
                                  setShowMoreMenu(false);
                                }}
                                className="w-full px-4 py-2 text-left text-zinc-200 hover:bg-white/10 truncate"
                              >
                                {pl.name}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </div>

              {track.lyrics && (
                <button
                  onClick={() => setActiveTab('lyrics')}
                  className="w-full py-2 px-3.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-left text-xs text-white/85 flex items-center justify-between transition-colors"
                >
                  <span className="truncate flex items-center gap-2">
                    <FileText className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span className="truncate">
                      {parsedLyrics.lines[Math.max(0, activeLyricIndex)]?.text ||
                        'Afficher les paroles'}
                    </span>
                  </span>
                  <span className="text-[11px] text-amber-300 font-semibold shrink-0 ml-2">
                    Paroles →
                  </span>
                </button>
              )}
            </div>
          </>
        )}

        {activeTab === 'lyrics' && (
          <div className="flex-1 flex flex-col gap-3 min-h-[260px]">
            {/* Lyrics Controls: Auto-scroll + Speed + Fetch/Edit */}
            <div className="rounded-2xl bg-black/30 border border-white/10 p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  onClick={onToggleLyricsAutoScroll}
                  className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                    lyricsAutoScroll
                      ? 'bg-amber-500 text-zinc-950'
                      : 'bg-white/10 text-zinc-200 hover:bg-white/15 border border-white/10'
                  }`}
                >
                  {lyricsAutoScroll
                    ? 'Désactiver le défilement'
                    : 'Défilement désactivé (Activer)'}
                </button>

                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => void handleFetchLyrics()}
                    disabled={fetchingLyrics}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-zinc-200 flex items-center gap-1.5"
                  >
                    {fetchingLyrics ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Search className="w-3.5 h-3.5" />
                    )}
                    <span>Chercher</span>
                  </button>

                  <button
                    onClick={() => setIsEditingLyrics((v) => !v)}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-zinc-200 flex items-center gap-1.5"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>{isEditingLyrics ? 'Annuler' : 'Éditer'}</span>
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-white/60 flex items-center gap-1">
                  <Gauge className="w-3.5 h-3.5 text-amber-400" />
                  <span>Vitesse défilement</span>
                </span>
                <div className="flex items-center gap-1 flex-wrap justify-end">
                  <button
                    onClick={() => {
                      if (lyricsAutoScroll) onToggleLyricsAutoScroll();
                    }}
                    className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                      !lyricsAutoScroll
                        ? 'bg-amber-500 text-zinc-950'
                        : 'bg-white/10 text-white/75 hover:bg-white/15'
                    }`}
                  >
                    Off
                  </button>
                  {LYRICS_SPEEDS.map((spd) => (
                    <button
                      key={spd}
                      onClick={() => {
                        if (!lyricsAutoScroll) onToggleLyricsAutoScroll();
                        onChangeLyricsSpeed(spd);
                      }}
                      className={`px-2 py-1 rounded-md font-mono-tabular text-[11px] font-semibold transition-colors ${
                        lyricsAutoScroll && lyricsScrollSpeed === spd
                          ? 'bg-amber-500 text-zinc-950'
                          : 'bg-white/10 text-white/75 hover:bg-white/15'
                      }`}
                    >
                      {spd}x
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {isEditingLyrics ? (
              <div className="flex-1 flex flex-col gap-2">
                <textarea
                  value={lyricsDraft}
                  onChange={(e) => setLyricsDraft(e.target.value)}
                  placeholder="Collez les paroles ici (format .lrc [00:12.00] ou texte simple)..."
                  className="flex-1 min-h-[200px] w-full p-3.5 rounded-2xl bg-black/40 border border-white/15 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
                />
                <button
                  onClick={() => {
                    void onSaveLyrics(track.id, lyricsDraft).then(() =>
                      setIsEditingLyrics(false)
                    );
                  }}
                  className="py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-xs"
                >
                  Enregistrer et mettre en cache
                </button>
              </div>
            ) : parsedLyrics.lines.length === 0 ? (
              <div className="flex-1 rounded-2xl bg-black/25 border border-white/8 p-6 flex flex-col items-center justify-center text-center gap-3">
                <FileText className="w-8 h-8 text-white/30" />
                <p className="text-sm text-white/70">
                  Aucune parole enregistrée pour « {track.title} ».
                </p>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => void handleFetchLyrics()}
                    disabled={fetchingLyrics}
                    className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-xs flex items-center gap-1.5"
                  >
                    {fetchingLyrics && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>Rechercher automatiquement</span>
                  </button>
                  <button
                    onClick={() => setIsEditingLyrics(true)}
                    className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-medium"
                  >
                    Coller des paroles
                  </button>
                </div>
              </div>
            ) : (
              <div
                ref={lyricsContainerRef}
                className="flex-1 max-h-[300px] overflow-y-auto rounded-2xl bg-black/25 border border-white/8 p-4 space-y-3"
              >
                {parsedLyrics.lines.map((line, i) => {
                  const isActive = parsedLyrics.synced && i === activeLyricIndex;
                  return (
                    <button
                      key={`${i}-${line.text.slice(0, 12)}`}
                      ref={isActive ? activeLineRef : undefined}
                      onClick={() => {
                        if (line.timeSec !== null && !track.isLive) {
                          onSeek(line.timeSec);
                        }
                      }}
                      className={`block w-full text-left transition-all duration-300 leading-relaxed ${
                        isActive
                          ? 'text-lg font-bold text-amber-300 scale-[1.01] origin-left'
                          : parsedLyrics.synced
                          ? 'text-sm text-white/55 hover:text-white/85'
                          : 'text-base font-medium text-white/90'
                      }`}
                    >
                      {line.text}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {activeTab === 'equalizer' && (
          <div className="flex-1 overflow-y-auto">
            <EqualizerView
              compact
              bands={eqBands}
              eqEnabled={eqEnabled}
              eqActive={eqActive}
              isPlaying={isPlaying}
              currentTrack={track}
              playbackRate={playbackRate}
              sleepTimerMinutes={sleepTimerMinutes}
              sleepRemainingSec={sleepRemainingSec}
              onUpdateBand={onUpdateEqBand}
              onApplyPreset={onApplyEqPreset}
              onToggleEq={onToggleEq}
              onChangePlaybackRate={onChangePlaybackRate}
              onSetSleepTimer={onSetSleepTimer}
            />
          </div>
        )}

        {/* Persistent Transport Controls & Dock inside NowPlayingSheet */}
        <div className="space-y-4 pt-1 shrink-0">
          {/* Scrubber Bar */}
          <div className="space-y-1.5">
            {track.isLive ? (
              <div className="w-full h-1.5 rounded-full bg-white/15 overflow-hidden">
                <div className="h-full bg-amber-400 w-full opacity-80" />
              </div>
            ) : (
              <input
                type="range"
                min={0}
                max={effectiveDuration || 100}
                step={0.5}
                value={Math.min(currentTime, effectiveDuration || 100)}
                onChange={(e) => onSeek(Number(e.target.value))}
                aria-label="Position de lecture"
                style={{
                  background: `linear-gradient(to right, #92d813 ${progressPct}%, rgba(255,255,255,0.22) ${progressPct}%)`,
                }}
                className="studio-slider w-full h-1 rounded-full"
              />
            )}

            <div className="flex items-center justify-between font-mono-tabular text-xs text-white/60">
              <span>{track.isLive ? 'LIVE' : formatDuration(currentTime)}</span>
              <span>{track.isLive ? 'STREAM' : `-${formatDuration(remaining)}`}</span>
            </div>
          </div>

          {/* Primary Transport Controls */}
          <div className="flex items-center justify-between px-2">
            <button
              onClick={onToggleShuffle}
              aria-label="Lecture aléatoire"
              aria-pressed={shuffle}
              title={shuffle ? 'Lecture aléatoire activée' : 'Activer la lecture aléatoire'}
              className={`relative min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center transition-all active:scale-95 ${
                shuffle
                  ? 'bg-[#92d813]/18 text-[#92d813] ring-1 ring-[#92d813]/45'
                  : 'text-white/60 hover:text-white hover:bg-white/10'
              }`}
            >
              <Shuffle className="w-5 h-5" />
              {shuffle && (
                <span className="absolute bottom-1.5 w-1 h-1 rounded-full bg-[#92d813]" />
              )}
            </button>

            <button
              onClick={onPrevious}
              aria-label="Titre précédent"
              className="min-w-[48px] min-h-[48px] rounded-full flex items-center justify-center text-white hover:bg-white/10 transition-colors"
            >
              <SkipBack className="w-8 h-8 fill-current" />
            </button>

            <button
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause' : 'Lecture'}
              className="w-16 h-16 rounded-full bg-amber-500 hover:bg-amber-400 text-zinc-950 flex items-center justify-center shadow-xl active:scale-95 transition-transform"
            >
              {isBuffering ? (
                <Loader2 className="w-7 h-7 animate-spin" />
              ) : isPlaying ? (
                <Pause className="w-8 h-8 fill-current" />
              ) : (
                <Play className="w-8 h-8 fill-current ml-1" />
              )}
            </button>

            <button
              onClick={onNext}
              aria-label="Titre suivant"
              className="min-w-[48px] min-h-[48px] rounded-full flex items-center justify-center text-white hover:bg-white/10 transition-colors"
            >
              <SkipForward className="w-8 h-8 fill-current" />
            </button>

            <button
              onClick={onCycleRepeat}
              aria-label={`Répétition : ${repeatMode}`}
              aria-pressed={repeatMode !== 'off'}
              title={
                repeatMode === 'one'
                  ? 'Répéter ce titre'
                  : repeatMode === 'all'
                  ? 'Répéter toute la liste'
                  : 'Répétition désactivée'
              }
              className={`relative min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center transition-all active:scale-95 ${
                repeatMode !== 'off'
                  ? 'bg-[#92d813]/18 text-[#92d813] ring-1 ring-[#92d813]/45'
                  : 'text-white/60 hover:text-white hover:bg-white/10'
              }`}
            >
              {repeatMode === 'one' ? (
                <Repeat1 className="w-5 h-5" />
              ) : (
                <Repeat className="w-5 h-5" />
              )}
              {repeatMode !== 'off' && (
                <span className="absolute bottom-1.5 w-1 h-1 rounded-full bg-[#92d813]" />
              )}
            </button>
          </div>

          {/* Bottom Utility Dock */}
          <div className="flex items-center justify-between gap-4 pt-1">
            {showVolumeControl && onVolumeChange && onToggleMute ? (
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={onToggleMute}
                  aria-label={isMuted || volume === 0 ? 'Activer le son' : 'Couper le son'}
                  className="min-w-[38px] min-h-[38px] rounded-xl flex items-center justify-center text-white/70 hover:text-white hover:bg-white/10 transition-colors shrink-0"
                >
                  {isMuted || volume === 0 ? (
                    <VolumeX className="w-4 h-4" />
                  ) : volume < 0.5 ? (
                    <Volume1 className="w-4 h-4" />
                  ) : (
                    <Volume2 className="w-4 h-4" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={isMuted ? 0 : volume}
                  onChange={(e) => onVolumeChange(Number(e.target.value))}
                  aria-label="Volume"
                  style={{
                    background: `linear-gradient(to right, #92d813 ${Math.round(
                      (isMuted ? 0 : volume) * 100
                    )}%, rgba(255,255,255,0.22) ${Math.round((isMuted ? 0 : volume) * 100)}%)`,
                  }}
                  className="studio-slider w-28 sm:w-36 h-1 rounded-full"
                />
              </div>
            ) : (
              <div />
            )}

            <button
              onClick={() => {
                onClose();
                onOpenQueue();
              }}
              aria-label="File d'attente"
              className="min-w-[48px] min-h-[44px] rounded-xl flex items-center justify-center text-white/70 hover:text-white hover:bg-white/10 transition-colors shrink-0"
            >
              <ListMusic className="w-5 h-5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
