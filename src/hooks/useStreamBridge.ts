import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_EQ_BANDS,
  DEFAULT_PLAYLISTS,
  DEFAULT_TRACKS,
  EQ_PRESETS,
} from '../data/defaultCatalog';
import { audioEngine } from '../services/audioEngine';
import {
  AudioSourceType,
  EqBand,
  Playlist,
  RadioStation,
  RepeatMode,
  ToastMessage,
  Track,
} from '../types/audio';
import { extractFilenameMeta } from '../utils/formatters';

const STORAGE_KEYS = {
  tracks: 'streambridge_tracks_v1',
  playlists: 'streambridge_playlists_v1',
  favorites: 'streambridge_favorites_v1',
  eqBands: 'streambridge_eq_bands_v1',
  eqEnabled: 'streambridge_eq_enabled_v1',
  volume: 'streambridge_volume_v1',
  recent: 'streambridge_recent_v1',
};

function loadInitialTracks(): Track[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.tracks);
    if (!raw) return DEFAULT_TRACKS;
    const parsed = JSON.parse(raw) as Track[];
    if (!Array.isArray(parsed) || parsed.length === 0) return DEFAULT_TRACKS;

    // Merge default artwork references for built-in tracks and mark session-only blob URLs for relink
    const defaultMap = new Map(DEFAULT_TRACKS.map((t) => [t.id, t]));
    return parsed.map((t) => {
      const def = defaultMap.get(t.id);
      if (def) {
        return { ...def };
      }
      if (t.sourceType === 'local') {
        return { ...t, streamUrl: '', needsRelink: true };
      }
      return t;
    });
  } catch {
    return DEFAULT_TRACKS;
  }
}

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function probeAudioDuration(url: string): Promise<number> {
  return new Promise((resolve) => {
    const audio = new Audio();
    audio.preload = 'metadata';
    const cleanup = () => {
      audio.removeAttribute('src');
      audio.load();
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve(0);
    }, 3000);
    audio.addEventListener('loadedmetadata', () => {
      clearTimeout(timer);
      const dur = Number.isFinite(audio.duration) ? Math.round(audio.duration) : 0;
      cleanup();
      resolve(dur);
    });
    audio.addEventListener('error', () => {
      clearTimeout(timer);
      cleanup();
      resolve(0);
    });
    audio.src = url;
  });
}

export function useStreamBridge() {
  const [tracks, setTracks] = useState<Track[]>(loadInitialTracks);
  const [playlists, setPlaylists] = useState<Playlist[]>(() =>
    loadJson(STORAGE_KEYS.playlists, DEFAULT_PLAYLISTS)
  );
  const [favoriteIds, setFavoriteIds] = useState<string[]>(() =>
    loadJson(STORAGE_KEYS.favorites, ['lib-analog-drift', 'radio-somafm-groove'])
  );
  const [recentIds, setRecentIds] = useState<string[]>(() =>
    loadJson(STORAGE_KEYS.recent, [])
  );

  const [currentTrackId, setCurrentTrackId] = useState<string | null>(
    () => loadInitialTracks()[0]?.id ?? null
  );
  const [queueIds, setQueueIds] = useState<string[]>(() =>
    loadInitialTracks()
      .slice(1, 5)
      .map((t) => t.id)
  );
  const [historyIds, setHistoryIds] = useState<string[]>([]);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState<number>(() =>
    loadJson(STORAGE_KEYS.volume, 0.8)
  );
  const [isMuted, setIsMuted] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('all');
  const [playbackRate, setPlaybackRateState] = useState(1);
  const [eqActive, setEqActive] = useState(true);

  const [eqBands, setEqBandsState] = useState<EqBand[]>(() =>
    loadJson(STORAGE_KEYS.eqBands, DEFAULT_EQ_BANDS)
  );
  const [eqEnabled, setEqEnabledState] = useState<boolean>(() =>
    loadJson(STORAGE_KEYS.eqEnabled, true)
  );

  const [sleepTimerMinutes, setSleepTimerMinutes] = useState<number | null>(null);
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number>(0);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const currentTrack = useMemo(
    () => tracks.find((t) => t.id === currentTrackId) ?? null,
    [tracks, currentTrackId]
  );

  const pushToast = useCallback((text: string, tone: ToastMessage['tone'] = 'info') => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-2), { id, text, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 3600);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  // Persist library & preferences
  useEffect(() => {
    try {
      const serializable = tracks.map((t) =>
        t.sourceType === 'local' ? { ...t, streamUrl: '' } : t
      );
      localStorage.setItem(STORAGE_KEYS.tracks, JSON.stringify(serializable));
    } catch {
      // Ignore quota exceeded
    }
  }, [tracks]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.playlists, JSON.stringify(playlists));
    } catch {
      // Ignore
    }
  }, [playlists]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.favorites, JSON.stringify(favoriteIds));
    } catch {
      // Ignore
    }
  }, [favoriteIds]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.recent, JSON.stringify(recentIds));
    } catch {
      // Ignore
    }
  }, [recentIds]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.eqBands, JSON.stringify(eqBands));
      localStorage.setItem(STORAGE_KEYS.eqEnabled, JSON.stringify(eqEnabled));
    } catch {
      // Ignore
    }
    audioEngine.setEqBands(eqBands, eqEnabled);
  }, [eqBands, eqEnabled]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.volume, JSON.stringify(volume));
    } catch {
      // Ignore
    }
    audioEngine.setVolume(volume);
  }, [volume]);

  // Ref for latest state in engine callbacks
  const stateRef = useRef({
    tracks,
    currentTrackId,
    queueIds,
    shuffle,
    repeatMode,
  });
  stateRef.current = { tracks, currentTrackId, queueIds, shuffle, repeatMode };

  const playTrackInternal = useCallback(
    (track: Track, pushToHistory = true) => {
      const prevId = stateRef.current.currentTrackId;
      if (pushToHistory && prevId && prevId !== track.id) {
        setHistoryIds((prev) => [...prev.slice(-29), prevId]);
      }
      setCurrentTrackId(track.id);
      setCurrentTime(0);
      setDuration(track.duration || 0);
      setRecentIds((prev) => [track.id, ...prev.filter((id) => id !== track.id)].slice(0, 20));
      void audioEngine.loadAndPlay(track, true);
    },
    []
  );

  const playNext = useCallback(() => {
    const { tracks: allTracks, currentTrackId: currId, queueIds: qIds, shuffle: isShuffle, repeatMode: repeat } =
      stateRef.current;

    if (repeat === 'one' && currId) {
      const curr = allTracks.find((t) => t.id === currId);
      if (curr) {
        audioEngine.seek(0);
        void audioEngine.loadAndPlay(curr, true);
        return;
      }
    }

    // Play from Up Next queue first
    if (qIds.length > 0) {
      const nextId = isShuffle
        ? qIds[Math.floor(Math.random() * qIds.length)]
        : qIds[0];
      const nextTrack = allTracks.find((t) => t.id === nextId && !t.needsRelink);
      setQueueIds((prev) => prev.filter((id) => id !== nextId));
      if (nextTrack) {
        playTrackInternal(nextTrack);
        return;
      }
    }

    // Fallback to sequential / shuffled library wrap
    const playable = allTracks.filter((t) => !t.needsRelink);
    if (playable.length === 0) return;

    if (isShuffle) {
      const candidates = playable.filter((t) => t.id !== currId);
      const pick = candidates[Math.floor(Math.random() * candidates.length)] || playable[0];
      playTrackInternal(pick);
      return;
    }

    const currIdx = playable.findIndex((t) => t.id === currId);
    const nextIdx = currIdx + 1;
    if (nextIdx < playable.length) {
      playTrackInternal(playable[nextIdx]);
    } else if (repeat === 'all') {
      playTrackInternal(playable[0]);
    } else {
      audioEngine.pause();
      setIsPlaying(false);
    }
  }, [playTrackInternal]);

  const playPrevious = useCallback(() => {
    if (currentTime > 3 && currentTrack && !currentTrack.isLive) {
      audioEngine.seek(0);
      setCurrentTime(0);
      return;
    }

    if (historyIds.length > 0) {
      const prevId = historyIds[historyIds.length - 1];
      setHistoryIds((prev) => prev.slice(0, -1));
      const prevTrack = tracks.find((t) => t.id === prevId);
      if (prevTrack) {
        playTrackInternal(prevTrack, false);
        return;
      }
    }

    const playable = tracks.filter((t) => !t.needsRelink);
    if (playable.length === 0) return;
    const currIdx = playable.findIndex((t) => t.id === currentTrackId);
    const prevIdx = currIdx > 0 ? currIdx - 1 : playable.length - 1;
    playTrackInternal(playable[prevIdx], false);
  }, [currentTime, currentTrack, historyIds, tracks, currentTrackId, playTrackInternal]);

  // Bind engine callbacks once
  useEffect(() => {
    audioEngine.setCallbacks({
      onTimeUpdate: (time, dur) => {
        setCurrentTime(time);
        if (dur > 0) setDuration(dur);
      },
      onPlayStateChange: (playing) => {
        setIsPlaying(playing);
      },
      onBufferingChange: (buffering) => {
        setIsBuffering(buffering);
      },
      onEnded: () => {
        playNext();
      },
      onError: (msg) => {
        pushToast(msg, 'error');
      },
      onWebAudioModeChange: (active) => {
        setEqActive(active);
      },
    });
  }, [playNext, pushToast]);

  // Sleep timer countdown
  useEffect(() => {
    if (sleepTimerMinutes === null) return;
    const interval = setInterval(() => {
      setSleepRemainingSec((prev) => {
        if (prev <= 1) {
          audioEngine.pause();
          setIsPlaying(false);
          setSleepTimerMinutes(null);
          pushToast('Sleep timer ended — playback paused.', 'info');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [sleepTimerMinutes, pushToast]);

  const setSleepTimer = useCallback(
    (minutes: number | null) => {
      setSleepTimerMinutes(minutes);
      setSleepRemainingSec(minutes ? minutes * 60 : 0);
      if (minutes) {
        pushToast(`Sleep timer set for ${minutes} minutes.`, 'success');
      } else {
        pushToast('Sleep timer cancelled.', 'info');
      }
    },
    [pushToast]
  );

  const playTrack = useCallback(
    (track: Track, contextTracks?: Track[]) => {
      if (track.needsRelink) {
        pushToast(`Re-import "${track.title}" from your device to resume playback.`, 'error');
        return;
      }
      if (contextTracks && contextTracks.length > 1) {
        const idx = contextTracks.findIndex((t) => t.id === track.id);
        if (idx > -1) {
          const upcoming = contextTracks
            .slice(idx + 1)
            .filter((t) => !t.needsRelink)
            .map((t) => t.id);
          setQueueIds(upcoming);
        }
      }
      playTrackInternal(track);
    },
    [playTrackInternal, pushToast]
  );

  const togglePlayPause = useCallback(async () => {
    if (!currentTrack) {
      const first = tracks.find((t) => !t.needsRelink);
      if (first) playTrackInternal(first, false);
      return;
    }
    if (currentTime === 0 && !isPlaying && currentTrack.sourceType === 'library') {
      await audioEngine.loadAndPlay(currentTrack, true);
      return;
    }
    await audioEngine.togglePlay();
  }, [currentTrack, tracks, currentTime, isPlaying, playTrackInternal]);

  const seekTo = useCallback((seconds: number) => {
    audioEngine.seek(seconds);
    setCurrentTime(seconds);
  }, []);

  const setVolume = useCallback((val: number) => {
    setVolumeState(val);
    if (val > 0 && isMuted) {
      setIsMuted(false);
      audioEngine.setMuted(false);
    }
  }, [isMuted]);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      audioEngine.setMuted(next);
      return next;
    });
  }, []);

  const cycleRepeat = useCallback(() => {
    setRepeatMode((prev) => (prev === 'off' ? 'all' : prev === 'all' ? 'one' : 'off'));
  }, []);

  const setPlaybackRate = useCallback((rate: number) => {
    setPlaybackRateState(rate);
    audioEngine.setPlaybackRate(rate);
  }, []);

  const toggleFavorite = useCallback((trackId: string) => {
    setFavoriteIds((prev) =>
      prev.includes(trackId) ? prev.filter((id) => id !== trackId) : [...prev, trackId]
    );
  }, []);

  const addToQueue = useCallback(
    (trackId: string, playNextPos = false) => {
      const target = tracks.find((t) => t.id === trackId);
      if (!target) return;
      setQueueIds((prev) => {
        const filtered = prev.filter((id) => id !== trackId);
        return playNextPos ? [trackId, ...filtered] : [...filtered, trackId];
      });
      pushToast(
        playNextPos
          ? `"${target.title}" will play next.`
          : `Added "${target.title}" to queue.`,
        'success'
      );
    },
    [tracks, pushToast]
  );

  const removeFromQueue = useCallback((trackId: string) => {
    setQueueIds((prev) => prev.filter((id) => id !== trackId));
  }, []);

  const clearQueue = useCallback(() => {
    setQueueIds([]);
    pushToast('Playback queue cleared.', 'info');
  }, [pushToast]);

  const importLocalFiles = useCallback(
    async (files: FileList | File[]) => {
      const fileArray = Array.from(files).filter(
        (f) =>
          f.type.startsWith('audio/') ||
          /\.(mp3|wav|ogg|flac|m4a|aac|opus|webm)$/i.test(f.name)
      );

      if (fileArray.length === 0) {
        pushToast('No supported audio files found (.mp3, .wav, .flac, .m4a, .ogg).', 'error');
        return;
      }

      const addedTracks: Track[] = [];
      let relinkedCount = 0;

      for (const file of fileArray) {
        const objectUrl = URL.createObjectURL(file);
        const meta = extractFilenameMeta(file.name);
        const probedDuration = await probeAudioDuration(objectUrl);

        // Check if an offline/relink-pending local track matches by title & size
        const existingRelink = tracks.find(
          (t) =>
            t.sourceType === 'local' &&
            t.needsRelink &&
            t.title.toLowerCase() === meta.title.toLowerCase()
        );

        if (existingRelink) {
          relinkedCount++;
          setTracks((prev) =>
            prev.map((t) =>
              t.id === existingRelink.id
                ? {
                    ...t,
                    streamUrl: objectUrl,
                    needsRelink: false,
                    duration: probedDuration || t.duration,
                    fileSize: file.size,
                  }
                : t
            )
          );
        } else {
          const newTrack: Track = {
            id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            title: meta.title,
            artist: meta.artist,
            album: 'Local Device Storage',
            duration: probedDuration,
            sourceType: 'local',
            streamUrl: objectUrl,
            format: meta.format,
            fileSize: file.size,
            genre: 'Local File',
            addedAt: Date.now(),
          };
          addedTracks.push(newTrack);
        }
      }

      if (addedTracks.length > 0) {
        setTracks((prev) => [...addedTracks, ...prev]);
      }

      const totalMsg =
        addedTracks.length > 0 && relinkedCount > 0
          ? `Imported ${addedTracks.length} track(s) and relinked ${relinkedCount}.`
          : relinkedCount > 0
          ? `Relinked ${relinkedCount} local track(s).`
          : `Imported ${addedTracks.length} local audio file${addedTracks.length === 1 ? '' : 's'}.`;

      pushToast(totalMsg, 'success');

      if (addedTracks.length > 0 && !isPlaying) {
        playTrackInternal(addedTracks[0]);
      }
    },
    [tracks, isPlaying, playTrackInternal, pushToast]
  );

  const addRemoteUrlTrack = useCallback(
    async (input: {
      url: string;
      title: string;
      artist: string;
      album?: string;
      sourceType: AudioSourceType;
      isLive: boolean;
      genre?: string;
    }) => {
      const cleanUrl = input.url.trim();
      if (!/^https?:\/\/.+/i.test(cleanUrl)) {
        pushToast('Please enter a valid HTTP or HTTPS audio stream URL.', 'error');
        return null;
      }

      const guessedExt = cleanUrl.split('?')[0].split('.').pop()?.toUpperCase();
      const format =
        guessedExt && guessedExt.length <= 5 && /^[A-Z0-9]+$/.test(guessedExt)
          ? guessedExt
          : input.isLive
          ? 'STREAM'
          : 'MP3';

      const durationGuess = input.isLive ? 0 : await probeAudioDuration(cleanUrl);

      const track: Track = {
        id: `${input.sourceType}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: input.title.trim() || 'Remote Audio Stream',
        artist: input.artist.trim() || 'HTTP Source',
        album: input.album?.trim() || (input.isLive ? 'Live Broadcast' : 'Remote Stream'),
        duration: durationGuess,
        sourceType: input.sourceType,
        streamUrl: cleanUrl,
        format,
        genre: input.genre?.trim() || (input.isLive ? 'Live Radio' : 'Web Stream'),
        isLive: input.isLive,
        addedAt: Date.now(),
      };

      setTracks((prev) => [track, ...prev]);
      pushToast(`Added "${track.title}" to library.`, 'success');
      return track;
    },
    [pushToast]
  );

  const addRadioStation = useCallback(
    (station: RadioStation, autoPlay = false) => {
      const existing = tracks.find(
        (t) => t.sourceType === 'radio' && t.streamUrl === station.url_resolved
      );
      if (existing) {
        if (autoPlay) playTrackInternal(existing);
        else pushToast(`"${station.name}" is already in your library.`, 'info');
        return existing;
      }

      const newTrack: Track = {
        id: `radio-${station.stationuuid}`,
        title: station.name,
        artist: station.country || 'Internet Radio',
        album: station.tags ? station.tags.split(',').slice(0, 2).join(' / ') : 'Live Radio',
        duration: 0,
        sourceType: 'radio',
        streamUrl: station.url_resolved,
        artworkUrl: station.favicon && station.favicon.startsWith('https://') ? station.favicon : undefined,
        format: station.codec || 'MP3',
        bitrate: station.bitrate ? `${station.bitrate} kbps` : undefined,
        genre: station.tags ? station.tags.split(',')[0]?.trim() : 'Live Radio',
        isLive: true,
        addedAt: Date.now(),
      };

      setTracks((prev) => [newTrack, ...prev]);
      if (autoPlay) {
        playTrackInternal(newTrack);
      } else {
        pushToast(`Saved "${station.name}" to Live Radio.`, 'success');
      }
      return newTrack;
    },
    [tracks, playTrackInternal, pushToast]
  );

  const removeTrack = useCallback(
    (trackId: string) => {
      setTracks((prev) => prev.filter((t) => t.id !== trackId));
      setPlaylists((prev) =>
        prev.map((pl) => ({
          ...pl,
          trackIds: pl.trackIds.filter((id) => id !== trackId),
        }))
      );
      setQueueIds((prev) => prev.filter((id) => id !== trackId));
      setFavoriteIds((prev) => prev.filter((id) => id !== trackId));
      if (currentTrackId === trackId) {
        audioEngine.pause();
        setIsPlaying(false);
        setCurrentTrackId(null);
      }
      pushToast('Removed track from library.', 'info');
    },
    [currentTrackId, pushToast]
  );

  const createPlaylist = useCallback(
    (name: string, description: string, initialTrackId?: string) => {
      const cleanName = name.trim();
      if (!cleanName) return null;
      const now = Date.now();
      const playlist: Playlist = {
        id: `pl-${now}-${Math.random().toString(36).slice(2, 6)}`,
        name: cleanName,
        description: description.trim() || 'Multi-source custom playlist',
        trackIds: initialTrackId ? [initialTrackId] : [],
        createdAt: now,
        updatedAt: now,
      };
      setPlaylists((prev) => [playlist, ...prev]);
      pushToast(`Created playlist "${cleanName}".`, 'success');
      return playlist;
    },
    [pushToast]
  );

  const deletePlaylist = useCallback(
    (playlistId: string) => {
      setPlaylists((prev) => prev.filter((p) => p.id !== playlistId));
      pushToast('Playlist deleted.', 'info');
    },
    [pushToast]
  );

  const addTrackToPlaylist = useCallback(
    (playlistId: string, trackId: string) => {
      const pl = playlists.find((p) => p.id === playlistId);
      if (!pl) return;
      if (pl.trackIds.includes(trackId)) {
        pushToast(`Track is already in "${pl.name}".`, 'info');
        return;
      }
      setPlaylists((prev) =>
        prev.map((p) =>
          p.id === playlistId
            ? { ...p, trackIds: [...p.trackIds, trackId], updatedAt: Date.now() }
            : p
        )
      );
      pushToast(`Added to "${pl.name}".`, 'success');
    },
    [playlists, pushToast]
  );

  const removeTrackFromPlaylist = useCallback((playlistId: string, trackId: string) => {
    setPlaylists((prev) =>
      prev.map((p) =>
        p.id === playlistId
          ? {
              ...p,
              trackIds: p.trackIds.filter((id) => id !== trackId),
              updatedAt: Date.now(),
            }
          : p
      )
    );
  }, []);

  const updateEqBand = useCallback((index: number, gain: number) => {
    setEqBandsState((prev) =>
      prev.map((band, i) => (i === index ? { ...band, gain } : band))
    );
  }, []);

  const applyEqPreset = useCallback((presetId: string) => {
    const preset = EQ_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setEqBandsState((prev) =>
      prev.map((band, idx) => ({ ...band, gain: preset.gains[idx] ?? 0 }))
    );
    setEqEnabledState(true);
  }, []);

  const toggleEqEnabled = useCallback(() => {
    setEqEnabledState((prev) => !prev);
  }, []);

  const queueTracks = useMemo(
    () =>
      queueIds
        .map((id) => tracks.find((t) => t.id === id))
        .filter((t): t is Track => Boolean(t)),
    [queueIds, tracks]
  );

  const recentTracks = useMemo(
    () =>
      recentIds
        .map((id) => tracks.find((t) => t.id === id))
        .filter((t): t is Track => Boolean(t)),
    [recentIds, tracks]
  );

  return {
    tracks,
    playlists,
    favoriteIds,
    recentTracks,
    queueTracks,
    currentTrack,
    isPlaying,
    isBuffering,
    currentTime,
    duration,
    volume,
    isMuted,
    shuffle,
    repeatMode,
    playbackRate,
    eqActive,
    eqBands,
    eqEnabled,
    sleepTimerMinutes,
    sleepRemainingSec,
    toasts,
    dismissToast,
    playTrack,
    togglePlayPause,
    playNext,
    playPrevious,
    seekTo,
    setVolume,
    toggleMute,
    setShuffle,
    cycleRepeat,
    setPlaybackRate,
    toggleFavorite,
    addToQueue,
    removeFromQueue,
    clearQueue,
    importLocalFiles,
    addRemoteUrlTrack,
    addRadioStation,
    removeTrack,
    createPlaylist,
    deletePlaylist,
    addTrackToPlaylist,
    removeTrackFromPlaylist,
    updateEqBand,
    applyEqPreset,
    toggleEqEnabled,
    setSleepTimer,
  };
}
