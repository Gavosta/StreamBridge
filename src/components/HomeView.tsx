import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronRight,
  Clock,
  Disc3,
  Download,
  FolderClock,
  Heart,
  Play,
  Server,
  Settings,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import {
  AudioBitrate,
  AudioQualityFormat,
  HomeDisplaySettings,
  NavSection,
  Playlist,
  ServerConnection,
  Track,
} from '../types/audio';
import { formatAddedDateTime, formatSourceLabel } from '../utils/formatters';
import {
  getRecentServerAlbumGroups,
  getRecentServerTracks,
  RECENT_SERVER_PLAYLIST_ID,
} from '../utils/recentServerTracks';
import { BrandIcon } from './BrandIcon';
import { PWAInstallButton } from './PWAControls';
import { TrackArtwork } from './TrackArtwork';

interface HomeViewProps {
  tracks: Track[];
  playlists: Playlist[];
  servers: ServerConnection[];
  favoriteIds: string[];
  recentTracks: Track[];
  offlineTracks: Track[];
  offlineTotalBytes: number;
  currentTrack: Track | null;
  isPlaying: boolean;
  preferredFormat: AudioQualityFormat;
  preferredBitrate: AudioBitrate;
  homeSettings: HomeDisplaySettings;
  onChangeQuality: (format: AudioQualityFormat, bitrate: AudioBitrate) => void;
  onSelectSection: (section: NavSection, playlistId?: string | null) => void;
  onPlayTrack: (
    track: Track,
    context?: Track[],
    options?: { respectShuffle?: boolean; playlistId?: string }
  ) => void;
  onTogglePlayPause: () => void;
  onDownloadPlaylistOffline: (playlistId: string) => void;
  onShufflePlaylist?: (contextTracks: Track[], playlistId?: string) => void;
  onReorderPlaylists?: (fromPlaylistId: string, toPlaylistId: string) => void;
}

function isSourceCollectionPlaylist(pl: Playlist): boolean {
  if (!pl || typeof pl.id !== 'string') return false;
  return (
    pl.id.startsWith('pl-plex-lib-') ||
    pl.id.startsWith('pl-plex-dir-') ||
    pl.id.startsWith('pl-kodi-all-') ||
    pl.id.startsWith('pl-kodi-lan-') ||
    pl.id.startsWith('pl-kodi-alb-')
  );
}

const IGNORED_GENRE_LABELS = new Set([
  'fichier local',
  'web stream',
  'radio live',
  'plex',
  'plex server',
  'kodi',
  'subsonic',
  'playon',
  'amazon music',
  'm3u playlist',
  'playlist importée',
  'pls playlist',
  'unknown',
  'genre inconnu',
]);

export const HomeView = memo(function HomeView({
  tracks,
  playlists,
  servers,
  favoriteIds,
  recentTracks,
  offlineTracks,
  currentTrack,
  isPlaying,
  preferredFormat,
  preferredBitrate,
  homeSettings,
  onChangeQuality,
  onSelectSection,
  onPlayTrack,
  onTogglePlayPause,
  onDownloadPlaylistOffline,
  onShufflePlaylist,
  onReorderPlaylists,
}: HomeViewProps) {
  const [showQualityMenu, setShowQualityMenu] = useState(false);
  const [artistShuffleSeed, setArtistShuffleSeed] = useState(() => Date.now());
  const [draggingPlaylistId, setDraggingPlaylistId] = useState<string | null>(null);

  const onReorderPlaylistsRef = useRef(onReorderPlaylists);
  onReorderPlaylistsRef.current = onReorderPlaylists;

  const suppressPlaylistClickRef = useRef(false);
  const dragPressRef = useRef<{
    timerId: number | null;
    playlistId: string | null;
    pointerId: number | null;
    startX: number;
    startY: number;
    active: boolean;
    lastSwapAt: number;
  }>({
    timerId: null,
    playlistId: null,
    pointerId: null,
    startX: 0,
    startY: 0,
    active: false,
    lastSwapAt: 0,
  });

  useEffect(() => {
    const clearDragState = () => {
      const state = dragPressRef.current;
      if (state.timerId !== null) {
        window.clearTimeout(state.timerId);
        state.timerId = null;
      }
      if (state.active) {
        suppressPlaylistClickRef.current = true;
        window.setTimeout(() => {
          suppressPlaylistClickRef.current = false;
        }, 260);
      }
      state.active = false;
      state.playlistId = null;
      state.pointerId = null;
      setDraggingPlaylistId(null);
    };

    const handlePointerMove = (e: PointerEvent) => {
      const state = dragPressRef.current;
      if (!state.playlistId) return;
      if (state.pointerId !== null && e.pointerId !== state.pointerId) return;

      if (!state.active) {
        const dist = Math.hypot(e.clientX - state.startX, e.clientY - state.startY);
        if (dist > 8) {
          clearDragState();
        }
        return;
      }

      const targetEl = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      const targetCard = targetEl?.closest('[data-playlist-card-id]') as HTMLElement | null;
      const targetId = targetCard?.dataset.playlistCardId;
      const now = performance.now();

      if (targetId && targetId !== state.playlistId && now - state.lastSwapAt > 130) {
        state.lastSwapAt = now;
        onReorderPlaylistsRef.current?.(state.playlistId, targetId);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', clearDragState);
    window.addEventListener('pointercancel', clearDragState);
    return () => {
      clearDragState();
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', clearDragState);
      window.removeEventListener('pointercancel', clearDragState);
    };
  }, []);

  useEffect(() => {
    if (!draggingPlaylistId) return;
    const preventScroll = (e: TouchEvent) => {
      if (dragPressRef.current.active && e.cancelable) {
        e.preventDefault();
      }
    };
    window.addEventListener('touchmove', preventScroll, { passive: false });
    return () => {
      window.removeEventListener('touchmove', preventScroll);
    };
  }, [draggingPlaylistId]);

  const tracksById = useMemo(
    () => new Map(tracks.map((t) => [t.id, t])),
    [tracks]
  );

  const randomArtists = useMemo(() => {
    const artistMap = new Map<
      string,
      {
        name: string;
        tracks: Track[];
        coverTrackId?: string;
        artworkUrl?: string;
        hasCachedArtwork?: boolean;
        sourceType: Track['sourceType'];
      }
    >();

    for (const tr of tracks) {
      if (tr.isLive) continue;
      const rawArtist = tr.artist?.trim();
      if (!rawArtist || rawArtist.toLowerCase() === 'source http') continue;
      const key = rawArtist.toLowerCase();
      const existing = artistMap.get(key);
      if (existing) {
        existing.tracks.push(tr);
        if (!existing.artworkUrl && (tr.artworkUrl || tr.hasCachedArtwork)) {
          existing.coverTrackId = tr.id;
          existing.artworkUrl = tr.artworkUrl;
          existing.hasCachedArtwork = tr.hasCachedArtwork;
        }
      } else {
        artistMap.set(key, {
          name: rawArtist,
          tracks: [tr],
          coverTrackId: tr.id,
          artworkUrl: tr.artworkUrl,
          hasCachedArtwork: tr.hasCachedArtwork,
          sourceType: tr.sourceType,
        });
      }
    }

    const list = Array.from(artistMap.values());
    if (list.length <= 1) return list;

    let seed = (artistShuffleSeed ^ (list.length * 2654435761)) >>> 0;
    const nextRand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(nextRand() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }

    return list.slice(0, 10);
  }, [tracks, artistShuffleSeed]);

  const genreGroups = useMemo(() => {
    const genreMap = new Map<
      string,
      {
        name: string;
        tracks: Track[];
        coverTrackId?: string;
        artworkUrl?: string;
        hasCachedArtwork?: boolean;
        sourceType: Track['sourceType'];
      }
    >();

    for (const tr of tracks) {
      if (tr.isLive) continue;
      const trackGenres =
        Array.isArray(tr.genres) && tr.genres.length > 0
          ? tr.genres
          : tr.genre?.trim()
          ? [tr.genre.trim()]
          : [];
      for (const rawGenre of trackGenres) {
        const trimmed = rawGenre.trim();
        if (!trimmed) continue;
        const lower = trimmed.toLowerCase();
        const cleanGenre =
          lower === 'hip-hop' || lower === 'hip hop' || lower === 'hiphop'
            ? 'Hip Hop'
            : trimmed;
        const key = cleanGenre.toLowerCase();
        if (IGNORED_GENRE_LABELS.has(key)) continue;

        const existing = genreMap.get(key);
        if (existing) {
          existing.tracks.push(tr);
          if (!existing.artworkUrl && (tr.artworkUrl || tr.hasCachedArtwork)) {
            existing.coverTrackId = tr.id;
            existing.artworkUrl = tr.artworkUrl;
            existing.hasCachedArtwork = tr.hasCachedArtwork;
          }
        } else {
          genreMap.set(key, {
            name: cleanGenre,
            tracks: [tr],
            coverTrackId: tr.id,
            artworkUrl: tr.artworkUrl,
            hasCachedArtwork: tr.hasCachedArtwork,
            sourceType: tr.sourceType,
          });
        }
      }
    }

    return Array.from(genreMap.values()).sort(
      (a, b) => b.tracks.length - a.tracks.length || a.name.localeCompare(b.name)
    );
  }, [tracks]);

  const { userAndSyncedPlaylists, sourceCollections, serversWithoutCollection } = useMemo(() => {
    const regularPlaylists: Playlist[] = [];
    const sourceCards: Playlist[] = [];

    for (const pl of playlists) {
      if (!pl || typeof pl.id !== 'string') continue;
      if (isSourceCollectionPlaylist(pl)) {
        sourceCards.push(pl);
      } else {
        regularPlaylists.push(pl);
      }
    }

    const representedServerIds = new Set(
      sourceCards.map((pl) => pl.serverId).filter((id): id is string => Boolean(id))
    );
    const extraServers = servers.filter(
      (srv) => srv && typeof srv.id === 'string' && !representedServerIds.has(srv.id)
    );

    return {
      userAndSyncedPlaylists: regularPlaylists,
      sourceCollections: sourceCards,
      serversWithoutCollection: extraServers,
    };
  }, [playlists, servers]);

  const recentServerTracks = useMemo(() => getRecentServerTracks(tracks), [tracks]);
  const recentServerAlbumGroups = useMemo(
    () => getRecentServerAlbumGroups(tracks, 20),
    [tracks]
  );

  const nothingVisible =
    !homeSettings.showQuickTiles &&
    homeSettings.showRecentlyAdded === false &&
    !homeSettings.showRecentlyPlayed &&
    homeSettings.showDiscoverArtists === false &&
    homeSettings.showGenres === false &&
    !homeSettings.showPlaylists &&
    !homeSettings.showServers;

  const startPlaylistHoldTimer = (e: React.PointerEvent<HTMLDivElement>, playlistId: string) => {
    if (!onReorderPlaylists || userAndSyncedPlaylists.length <= 1) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button')) return;

    const state = dragPressRef.current;
    if (state.timerId !== null) {
      window.clearTimeout(state.timerId);
    }

    state.playlistId = playlistId;
    state.pointerId = e.pointerId;
    state.startX = e.clientX;
    state.startY = e.clientY;
    state.active = false;
    state.timerId = window.setTimeout(() => {
      if (dragPressRef.current.playlistId !== playlistId) return;
      dragPressRef.current.active = true;
      dragPressRef.current.timerId = null;
      suppressPlaylistClickRef.current = true;
      setDraggingPlaylistId(playlistId);
      try {
        navigator.vibrate?.(18);
      } catch {
        // Ignore haptics unsupported
      }
    }, 360);
  };

  const renderCollectionCard = (
    pl: Playlist,
    fallbackLabel: string,
    reorderable = false
  ) => {
    const safeTrackIds = Array.isArray(pl.trackIds) ? pl.trackIds : [];
    const safeName = typeof pl.name === 'string' && pl.name ? pl.name : fallbackLabel;
    const plTracks = safeTrackIds
      .map((id) => tracksById.get(id))
      .filter((t): t is Track => Boolean(t));
    const coverTrack =
      plTracks.find((t) => Boolean(t.artworkUrl || t.hasCachedArtwork)) ?? plTracks[0];
    const cover = pl.artworkUrl || coverTrack?.artworkUrl;
    const allOffline =
      plTracks.length > 0 && plTracks.every((t) => t.isLive || t.isOffline);
    const isDraggingThis = reorderable && draggingPlaylistId === pl.id;
    const isOtherDragging = reorderable && draggingPlaylistId !== null && !isDraggingThis;

    const openPlaylist = () => {
      if (suppressPlaylistClickRef.current || draggingPlaylistId) return;
      onSelectSection('playlists', pl.id);
    };

    return (
      <div
        key={pl.id}
        data-playlist-card-id={reorderable ? pl.id : undefined}
        onPointerDown={reorderable ? (e) => startPlaylistHoldTimer(e, pl.id) : undefined}
        onContextMenu={reorderable ? (e) => e.preventDefault() : undefined}
        style={
          reorderable
            ? {
                WebkitTouchCallout: 'none',
                touchAction: isDraggingThis ? 'none' : undefined,
              }
            : undefined
        }
        className={`group rounded-2xl border p-3 transition-all flex flex-col gap-2.5 ${
          reorderable ? 'select-none' : ''
        } ${
          isDraggingThis
            ? 'bg-amber-500/12 border-amber-400 ring-2 ring-amber-400/70 scale-[1.03] shadow-2xl z-20 relative cursor-grabbing'
            : isOtherDragging
            ? 'bg-white/[0.04] border-white/6 opacity-80'
            : 'bg-white/[0.04] hover:bg-white/[0.08] border-white/6'
        }`}
      >
        <div
          onClick={openPlaylist}
          className="relative aspect-square w-full rounded-xl overflow-hidden cursor-pointer bg-zinc-900"
        >
          <TrackArtwork
            trackId={!pl.artworkUrl ? coverTrack?.id : undefined}
            artworkUrl={cover}
            hasCachedArtwork={!pl.artworkUrl ? coverTrack?.hasCachedArtwork : false}
            title={safeName}
            sourceType={pl.sourceProvider || 'library'}
            size="xl"
            className="!w-full !h-full !rounded-xl !border-0 pointer-events-none"
          />
          {reorderable && onShufflePlaylist && plTracks.length > 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (suppressPlaylistClickRef.current || draggingPlaylistId) return;
                onShufflePlaylist(plTracks, pl.id);
              }}
              title={`Lecture aléatoire · ${safeName}`}
              aria-label={`Lecture aléatoire ${safeName}`}
              className="absolute bottom-2.5 left-2.5 w-10 h-10 rounded-full bg-zinc-950/80 hover:bg-zinc-900 border border-white/15 text-amber-400 backdrop-blur-md shadow-xl flex items-center justify-center lg:opacity-0 lg:translate-y-1 lg:group-hover:opacity-100 lg:group-hover:translate-y-0 transition-all active:scale-95"
            >
              <Shuffle className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (suppressPlaylistClickRef.current || draggingPlaylistId) return;
              if (plTracks[0]) {
                onPlayTrack(plTracks[0], plTracks, {
                  respectShuffle: true,
                  playlistId: pl.id,
                });
              }
            }}
            aria-label={`Lire ${safeName}`}
            className="absolute bottom-2.5 right-2.5 w-10 h-10 rounded-full bg-amber-500 hover:bg-amber-400 text-zinc-950 shadow-xl flex items-center justify-center lg:opacity-0 lg:translate-y-1 lg:group-hover:opacity-100 lg:group-hover:translate-y-0 transition-all active:scale-95"
          >
            <Play className="w-4 h-4 fill-current ml-0.5" />
          </button>
        </div>

        <div className="min-w-0 flex items-center justify-between gap-2">
          <div onClick={openPlaylist} className="min-w-0 cursor-pointer">
            <div className="text-sm font-semibold text-white truncate">
              {safeName}
            </div>
            <div className="text-xs text-zinc-400 truncate mt-0.5">
              {pl.sourceProvider
                ? formatSourceLabel(pl.sourceProvider)
                : fallbackLabel}{' '}
              · {plTracks.length} titre{plTracks.length > 1 ? 's' : ''}
            </div>
          </div>

          <button
            onClick={() => {
              if (suppressPlaylistClickRef.current || draggingPlaylistId) return;
              void onDownloadPlaylistOffline(pl.id);
            }}
            title={
              allOffline
                ? 'Disponible hors ligne'
                : 'Mettre toute la liste en cache (320 kbps)'
            }
            aria-label={`Mettre ${pl.name} hors ligne`}
            className={`min-w-[34px] min-h-[34px] rounded-full flex items-center justify-center shrink-0 transition-colors ${
              allOffline
                ? 'text-emerald-400 bg-emerald-500/12'
                : 'text-zinc-400 hover:text-white hover:bg-white/10'
            }`}
          >
            {allOffline ? (
              <CheckCircle2 className="w-4 h-4" />
            ) : (
              <Download className="w-4 h-4" />
            )}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-7">
      {/* Streamlined Top Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <BrandIcon className="lg:hidden w-10 h-10 rounded-xl shadow-lg" />
          <div className="min-w-0">
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
              StreamBridge
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 relative">
          <PWAInstallButton />

          <button
            onClick={() => setShowQualityMenu((v) => !v)}
            className="hidden sm:flex min-h-[38px] px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/8 text-zinc-100 text-xs font-medium items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400" />
            <span className="font-mono-tabular">
              {(preferredFormat || 'mp3').toUpperCase()} · {preferredBitrate || 320}k
            </span>
          </button>

          {/* Mobile-only quick controls */}
          <button
            onClick={() => onSelectSection('settings')}
            aria-label="Paramètres"
            title="Paramètres"
            className="lg:hidden min-h-[38px] min-w-[38px] rounded-xl bg-white/[0.07] hover:bg-white/[0.12] text-zinc-200 flex items-center justify-center transition-colors"
          >
            <Settings className="w-4 h-4" />
          </button>

          {showQualityMenu && (
            <>
              <div
                className="fixed inset-0 z-30"
                onClick={() => setShowQualityMenu(false)}
              />
              <div className="absolute right-0 top-12 z-40 w-64 rounded-2xl bg-[#181B24] border border-white/12 p-4 shadow-2xl space-y-3">
                <div className="text-xs font-semibold text-zinc-200">
                  Format & débit audio préféré
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['mp3', 'wav', 'mp4'] as AudioQualityFormat[]).map((fmt) => (
                    <button
                      key={fmt}
                      onClick={() => onChangeQuality(fmt, preferredBitrate)}
                      className={`py-2 rounded-lg text-xs font-semibold transition-colors ${
                        preferredFormat === fmt
                          ? 'bg-amber-500 text-zinc-950'
                          : 'bg-white/[0.06] text-zinc-300 hover:bg-white/10'
                      }`}
                    >
                      {fmt.toUpperCase()}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {([320, 256, 192] as AudioBitrate[]).map((rate) => (
                    <button
                      key={rate}
                      onClick={() => onChangeQuality(preferredFormat, rate)}
                      className={`py-1.5 rounded-lg font-mono-tabular text-xs font-medium transition-colors ${
                        preferredBitrate === rate
                          ? 'bg-amber-500 text-zinc-950 font-semibold'
                          : 'bg-white/[0.06] text-zinc-300 hover:bg-white/10'
                      }`}
                    >
                      {rate} kbps
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {nothingVisible && (
        <div className="rounded-2xl border border-white/10 bg-[#12151C] p-8 text-center space-y-3">
          <p className="text-sm text-zinc-300">
            Toutes les sections de l’écran d’accueil sont masquées dans vos paramètres.
          </p>
          <button
            onClick={() => onSelectSection('settings')}
            className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold"
          >
            Configurer l’affichage dans Paramètres
          </button>
        </div>
      )}

      {/* 4 Unified Quick-Access Shortcuts */}
      {homeSettings.showQuickTiles && (
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <button
            onClick={() => onSelectSection('playlists', 'favorites')}
            className="h-14 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/6 overflow-hidden flex items-center gap-3 text-left transition-colors"
          >
            <div className="w-14 h-14 shrink-0 bg-gradient-to-br from-indigo-600 via-violet-500 to-sky-400 flex items-center justify-center">
              <Heart className="w-5 h-5 text-white fill-white" />
            </div>
            <div className="min-w-0 pr-2.5">
              <div className="text-xs sm:text-sm font-semibold text-white truncate">
                Titres likés
              </div>
              <div className="text-[11px] text-zinc-400 font-mono-tabular">
                {favoriteIds.length} titre{favoriteIds.length > 1 ? 's' : ''}
              </div>
            </div>
          </button>

          <button
            onClick={() => onSelectSection('playlists', 'offline')}
            className="h-14 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/6 overflow-hidden flex items-center gap-3 text-left transition-colors"
          >
            <div className="w-14 h-14 shrink-0 bg-gradient-to-br from-emerald-600 to-teal-400 flex items-center justify-center">
              <CheckCircle2 className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0 pr-2.5">
              <div className="text-xs sm:text-sm font-semibold text-white truncate">
                Hors ligne
              </div>
              <div className="text-[11px] text-zinc-400 font-mono-tabular">
                {offlineTracks.length} en cache
              </div>
            </div>
          </button>

          <button
            onClick={() => onSelectSection('servers')}
            className="h-14 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/6 overflow-hidden flex items-center gap-3 text-left transition-colors"
          >
            <div className="w-14 h-14 shrink-0 bg-gradient-to-br from-[#92D813] to-[#5EA00A] flex items-center justify-center">
              <Server className="w-5 h-5 text-zinc-950" />
            </div>
            <div className="min-w-0 pr-2.5">
              <div className="text-xs sm:text-sm font-semibold text-white truncate">
                Serveurs
              </div>
              <div className="text-[11px] text-zinc-400 font-mono-tabular truncate">
                {servers.length} connecté{servers.length > 1 ? 's' : ''}
              </div>
            </div>
          </button>

          <button
            onClick={() => onSelectSection('equalizer')}
            className="h-14 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/6 overflow-hidden flex items-center gap-3 text-left transition-colors"
          >
            <div className="w-14 h-14 shrink-0 bg-gradient-to-br from-zinc-700 to-zinc-800 flex items-center justify-center">
              <SlidersHorizontal className="w-5 h-5 text-amber-400" />
            </div>
            <div className="min-w-0 pr-2.5">
              <div className="text-xs sm:text-sm font-semibold text-white truncate">
                Égaliseur
              </div>
              <div className="text-[11px] text-zinc-400 font-mono-tabular">
                5 bandes · {preferredBitrate}k
              </div>
            </div>
          </button>
        </section>
      )}

      {/* Server Recently Added Section */}
      {homeSettings.showRecentlyAdded !== false && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
              <FolderClock className="w-4 h-4 text-amber-400" />
              <span>Ajouts récents</span>
            </h2>
            {recentServerTracks.length > 0 && (
              <button
                type="button"
                onClick={() => onSelectSection('playlists', RECENT_SERVER_PLAYLIST_ID)}
                className="text-xs font-medium text-amber-400 hover:text-amber-300 flex items-center gap-0.5 whitespace-nowrap"
              >
                <span>Tout voir</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {recentServerTracks.length === 0 ? (
            <div className="rounded-2xl border border-white/8 bg-white/[0.02] px-4 py-5 text-center text-xs text-zinc-400">
              Synchronisez votre serveur PlayOn (ou autre serveur) pour afficher automatiquement les ajouts récents.
            </div>
          ) : (
            <div className="flex gap-3 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {recentServerAlbumGroups.map((group) => {
                const tr = group.coverTrack;
                const isCurr = group.tracks.some((t) => t.id === currentTrack?.id);
                return (
                  <button
                    key={group.key}
                    onClick={() =>
                      isCurr
                        ? onTogglePlayPause()
                        : onPlayTrack(group.playTrack, recentServerTracks, {
                            playlistId: RECENT_SERVER_PLAYLIST_ID,
                          })
                    }
                    className="w-32 sm:w-36 shrink-0 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/6 p-2.5 text-left transition-colors group"
                  >
                    <div className="relative aspect-square w-full rounded-lg overflow-hidden mb-2">
                      <TrackArtwork
                        trackId={tr.id}
                        artworkUrl={tr.artworkUrl}
                        hasCachedArtwork={tr.hasCachedArtwork}
                        title={group.title}
                        sourceType={tr.sourceType}
                        size="lg"
                        isPlaying={isCurr && isPlaying}
                        className="!w-full !h-full !rounded-lg !border-0"
                      />
                      <span className="absolute bottom-1.5 right-1.5 w-8 h-8 rounded-full bg-amber-500 text-zinc-950 flex items-center justify-center shadow-lg transition-transform group-hover:scale-105">
                        <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                      </span>
                    </div>
                    <div
                      className={`text-xs font-semibold truncate ${
                        isCurr ? 'text-amber-400' : 'text-white'
                      }`}
                    >
                      {group.title}
                    </div>
                    <div className="text-[11px] text-zinc-400 truncate mt-0.5">
                      {group.subtitle}
                    </div>
                    {group.latestAddedAt > 0 && (
                      <div className="text-[10px] text-amber-400/90 font-mono-tabular truncate mt-0.5">
                        {formatAddedDateTime(group.latestAddedAt)}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Recently Played Section */}
      {homeSettings.showRecentlyPlayed && recentTracks.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
            <Clock className="w-4 h-4 text-amber-400" />
            <span>Écoutés récemment</span>
          </h2>

          <div className="flex gap-3 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {recentTracks.slice(0, 10).map((tr) => {
              const isCurr = tr.id === currentTrack?.id;
              return (
                <button
                  key={tr.id}
                  onClick={() =>
                    isCurr ? onTogglePlayPause() : onPlayTrack(tr, recentTracks)
                  }
                  className="w-32 sm:w-36 shrink-0 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/6 p-2.5 text-left transition-colors group"
                >
                  <div className="relative aspect-square w-full rounded-lg overflow-hidden mb-2">
                    <TrackArtwork
                      trackId={tr.id}
                      artworkUrl={tr.artworkUrl}
                      hasCachedArtwork={tr.hasCachedArtwork}
                      title={tr.title}
                      sourceType={tr.sourceType}
                      size="lg"
                      isPlaying={isCurr && isPlaying}
                      className="!w-full !h-full !rounded-lg !border-0"
                    />
                    <span className="absolute bottom-1.5 right-1.5 w-8 h-8 rounded-full bg-amber-500 text-zinc-950 flex items-center justify-center shadow-lg lg:opacity-0 lg:translate-y-1 lg:group-hover:opacity-100 lg:group-hover:translate-y-0 transition-all">
                      <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                    </span>
                  </div>
                  <div
                    className={`text-xs font-semibold truncate ${
                      isCurr ? 'text-amber-400' : 'text-white'
                    }`}
                  >
                    {tr.title}
                  </div>
                  <div className="text-[11px] text-zinc-400 truncate mt-0.5">
                    {tr.artist}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Random Artists Rediscovery Section */}
      {homeSettings.showDiscoverArtists !== false && randomArtists.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-amber-400" />
              <span>Artistes à redécouvrir</span>
            </h2>
            <button
              type="button"
              onClick={() => setArtistShuffleSeed(Date.now() + Math.floor(Math.random() * 10000))}
              className="text-xs font-medium text-amber-400 hover:text-amber-300 flex items-center gap-1 whitespace-nowrap"
            >
              <Shuffle className="w-3.5 h-3.5" />
              <span>Mélanger</span>
            </button>
          </div>

          <div className="flex gap-3 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {randomArtists.map((artist) => {
              const isCurrArtist = Boolean(
                currentTrack &&
                  currentTrack.artist?.trim().toLowerCase() === artist.name.toLowerCase()
              );
              return (
                <button
                  key={artist.name}
                  onClick={() =>
                    isCurrArtist
                      ? onTogglePlayPause()
                      : onPlayTrack(artist.tracks[0], artist.tracks, {
                          respectShuffle: true,
                        })
                  }
                  className="w-32 sm:w-36 shrink-0 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/6 p-2.5 text-left transition-colors group"
                >
                  <div className="relative aspect-square w-full rounded-lg overflow-hidden mb-2">
                    <TrackArtwork
                      trackId={artist.coverTrackId}
                      artworkUrl={artist.artworkUrl}
                      hasCachedArtwork={artist.hasCachedArtwork}
                      title={artist.name}
                      sourceType={artist.sourceType}
                      size="lg"
                      isPlaying={isCurrArtist && isPlaying}
                      className="!w-full !h-full !rounded-lg !border-0"
                    />
                    <span className="absolute bottom-1.5 right-1.5 w-8 h-8 rounded-full bg-amber-500 text-zinc-950 flex items-center justify-center shadow-lg lg:opacity-0 lg:translate-y-1 lg:group-hover:opacity-100 lg:group-hover:translate-y-0 transition-all">
                      <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                    </span>
                  </div>
                  <div
                    className={`text-xs font-semibold truncate ${
                      isCurrArtist ? 'text-amber-400' : 'text-white'
                    }`}
                  >
                    {artist.name}
                  </div>
                  <div className="text-[11px] text-zinc-400 truncate mt-0.5">
                    {artist.tracks.length} titre{artist.tracks.length > 1 ? 's' : ''}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Genres Section (Horizontal Carousel Matching Screenshot Style) */}
      {homeSettings.showGenres !== false && tracks.some((t) => !t.isLive) && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
              <Disc3 className="w-4 h-4 text-amber-400" />
              <span>Genres</span>
            </h2>
            {genreGroups.length > 0 && (
              <span className="font-mono-tabular text-xs text-zinc-500">
                {genreGroups.length}
              </span>
            )}
          </div>

          {genreGroups.length === 0 ? (
            <div className="rounded-2xl border border-white/8 bg-white/[0.02] px-4 py-5 text-center text-xs text-zinc-400">
              Détection des genres musicaux en cours…
            </div>
          ) : (
            <div className="flex gap-3 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {genreGroups.map((genre) => {
                const currGenres = currentTrack
                  ? (Array.isArray(currentTrack.genres) && currentTrack.genres.length > 0
                      ? currentTrack.genres
                      : currentTrack.genre?.trim()
                      ? [currentTrack.genre.trim()]
                      : []
                    ).map((g) => g.trim().toLowerCase())
                  : [];
                const isCurrGenre = currGenres.includes(genre.name.toLowerCase());
                return (
                  <div
                    key={genre.name}
                    role="button"
                    tabIndex={0}
                    onClick={() =>
                      isCurrGenre
                        ? onTogglePlayPause()
                        : onPlayTrack(genre.tracks[0], genre.tracks, {
                            respectShuffle: true,
                          })
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        if (isCurrGenre) {
                          onTogglePlayPause();
                        } else {
                          onPlayTrack(genre.tracks[0], genre.tracks, {
                            respectShuffle: true,
                          });
                        }
                      }
                    }}
                    className="w-32 sm:w-36 shrink-0 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/6 p-2.5 text-left transition-colors group cursor-pointer"
                  >
                    <div className="relative aspect-square w-full rounded-lg overflow-hidden mb-2">
                      <TrackArtwork
                        trackId={genre.coverTrackId}
                        artworkUrl={genre.artworkUrl}
                        hasCachedArtwork={genre.hasCachedArtwork}
                        title={genre.name}
                        sourceType={genre.sourceType}
                        size="lg"
                        isPlaying={isCurrGenre && isPlaying}
                        className="!w-full !h-full !rounded-lg !border-0 pointer-events-none"
                      />
                      {onShufflePlaylist && genre.tracks.length > 0 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onShufflePlaylist(genre.tracks);
                          }}
                          title={`Lecture aléatoire · ${genre.name}`}
                          aria-label={`Lecture aléatoire ${genre.name}`}
                          className="absolute bottom-1.5 left-1.5 w-8 h-8 rounded-full bg-zinc-950/80 hover:bg-zinc-900 border border-white/15 text-amber-400 backdrop-blur-md shadow-lg flex items-center justify-center lg:opacity-0 lg:translate-y-1 lg:group-hover:opacity-100 lg:group-hover:translate-y-0 transition-all active:scale-95"
                        >
                          <Shuffle className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (isCurrGenre) {
                            onTogglePlayPause();
                          } else {
                            onPlayTrack(genre.tracks[0], genre.tracks, {
                              respectShuffle: true,
                            });
                          }
                        }}
                        aria-label={`Lire ${genre.name}`}
                        className="absolute bottom-1.5 right-1.5 w-8 h-8 rounded-full bg-amber-500 hover:bg-amber-400 text-zinc-950 flex items-center justify-center shadow-lg lg:opacity-0 lg:translate-y-1 lg:group-hover:opacity-100 lg:group-hover:translate-y-0 transition-all active:scale-95"
                      >
                        <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                      </button>
                    </div>
                    <div
                      className={`text-xs font-semibold truncate ${
                        isCurrGenre ? 'text-amber-400' : 'text-white'
                      }`}
                    >
                      {genre.name}
                    </div>
                    <div className="text-[11px] text-zinc-400 truncate mt-0.5">
                      {genre.tracks.length} titre{genre.tracks.length > 1 ? 's' : ''}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Separated Playlists Section */}
      {homeSettings.showPlaylists && (
        <section className="space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-lg font-bold text-white">
              Playlists
            </h2>
            {draggingPlaylistId ? (
              <span className="text-xs font-medium text-amber-400">
                Glisser pour déplacer
              </span>
            ) : (
              <span className="font-mono-tabular text-xs text-zinc-500">
                {userAndSyncedPlaylists.length}
              </span>
            )}
          </div>

          {userAndSyncedPlaylists.length === 0 ? (
            <div className="rounded-2xl border border-white/8 bg-white/[0.02] px-4 py-6 text-center text-xs text-zinc-400">
              Aucune playlist synchronisée ou créée pour le moment.
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
              {userAndSyncedPlaylists.map((pl) =>
                renderCollectionCard(pl, 'Playlist', true)
              )}
            </div>
          )}
        </section>
      )}

      {/* Separated Sources Section (no "Connecter un serveur" card) */}
      {homeSettings.showServers && (
        <section className="space-y-3.5">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-bold text-white">
              Sources
            </h2>
            <button
              onClick={() => onSelectSection('servers')}
              className="text-xs font-medium text-amber-400 hover:text-amber-300 whitespace-nowrap"
            >
              Gérer les serveurs →
            </button>
          </div>

          {sourceCollections.length === 0 && serversWithoutCollection.length === 0 ? (
            <div className="rounded-2xl border border-white/8 bg-white/[0.02] px-4 py-6 text-center text-xs text-zinc-400">
              Aucune source connectée pour le moment.
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
              {sourceCollections.map((pl) => renderCollectionCard(pl, 'Source'))}

              {serversWithoutCollection.map((srv) => {
                const srvTracks = tracks.filter((t) => t.serverId === srv.id);
                const cover = srvTracks.find((t) => Boolean(t.artworkUrl))?.artworkUrl;
                return (
                  <div
                    key={srv.id}
                    onClick={() =>
                      srvTracks[0]
                        ? onPlayTrack(srvTracks[0], srvTracks, {
                            respectShuffle: true,
                          })
                        : onSelectSection('servers')
                    }
                    className="group rounded-2xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/6 p-3 transition-colors flex flex-col gap-2.5 cursor-pointer"
                  >
                    <div className="relative aspect-square w-full rounded-xl overflow-hidden bg-zinc-900">
                      <TrackArtwork
                        artworkUrl={cover}
                        title={srv.name}
                        sourceType={srv.provider}
                        size="xl"
                        className="!w-full !h-full !rounded-xl !border-0"
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-white truncate">
                        {srv.name}
                      </div>
                      <div className="text-xs text-zinc-400 truncate mt-0.5">
                        {formatSourceLabel(srv.provider)} · {srvTracks.length} titre
                        {srvTracks.length > 1 ? 's' : ''}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
});
