import { Track } from '../types/audio';

export type NativeMediaControlAction =
  | 'play'
  | 'pause'
  | 'next'
  | 'previous'
  | 'stop'
  | 'seekTo';

export interface NativeMediaControlEvent {
  action: NativeMediaControlAction;
  positionSec?: number;
}

interface MediaPlaybackPlugin {
  updateMediaPlayback?: (opts: {
    active: boolean;
    isPlaying: boolean;
    isBuffering: boolean;
    title: string;
    artist: string;
    album: string;
    duration: number;
    position: number;
  }) => Promise<{ active?: boolean }>;
  stopMediaPlayback?: () => Promise<{ stopped?: boolean }>;
  consumePendingMediaControl?: () => Promise<{ ok?: boolean }>;
  addListener?: (
    eventName: 'mediaControl',
    cb: (data: NativeMediaControlEvent) => void
  ) =>
    | Promise<{ remove: () => Promise<void> | void }>
    | { remove: () => Promise<void> | void };
}

function getNativeMediaPlugin(): MediaPlaybackPlugin | null {
  if (typeof window === 'undefined') return null;
  const cap = (
    window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        Plugins?: { MediaVolume?: MediaPlaybackPlugin };
      };
    }
  ).Capacitor;
  if (!cap?.isNativePlatform?.() || !cap.Plugins?.MediaVolume) return null;
  return cap.Plugins.MediaVolume;
}

let lastNativePositionSyncAt = 0;
let lastNativeTrackId = '';
let lastNativePlaying = false;
let lastNativeBuffering = false;
let lastWebMetadataKey = '';
let lastWebPlaybackState: 'none' | 'paused' | 'playing' = 'none';
let lastWebIsPlaying = false;
let lastWebPositionSyncAt = 0;

export function syncBackgroundMediaState(params: {
  track: Track | null;
  isPlaying: boolean;
  isBuffering: boolean;
  duration: number;
  currentTime: number;
}): void {
  const { track, isPlaying, isBuffering, duration, currentTime } = params;
  const safeDuration =
    track && !track.isLive && Number.isFinite(duration) && duration > 0
      ? duration
      : track && !track.isLive && track.duration > 0
      ? track.duration
      : 0;
  const safePosition =
    Number.isFinite(currentTime) && currentTime >= 0 ? currentTime : 0;

  const plugin = getNativeMediaPlugin();

  // 1. Web / Chromium / Electron / iOS MediaSession API
  // When native Android MediaPlaybackService owns the system MediaSession, avoid publishing a competing
  // WebView MediaMetadata/playbackState so Bluetooth AVRCP commands always route to StreamBridge.
  if (!plugin?.updateMediaPlayback && typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
    try {
      const ms = navigator.mediaSession;
      if (!track) {
        if (lastWebMetadataKey) {
          ms.metadata = null;
          lastWebMetadataKey = '';
        }
        if (lastWebPlaybackState !== 'none') {
          ms.playbackState = 'none';
          lastWebPlaybackState = 'none';
        }
        lastWebIsPlaying = false;
      } else {
        const artworkUrl =
          track.artworkUrl && !track.artworkUrl.startsWith('blob:')
            ? track.artworkUrl
            : '/pwa-512x512.png';
        const metaKey = `${track.id}|${track.title || ''}|${track.artist || ''}|${track.album || ''}|${artworkUrl}`;
        if (typeof MediaMetadata !== 'undefined' && metaKey !== lastWebMetadataKey) {
          lastWebMetadataKey = metaKey;
          const artwork: MediaImage[] =
            artworkUrl === '/pwa-512x512.png'
              ? [{ src: artworkUrl, sizes: '512x512', type: 'image/png' }]
              : [{ src: artworkUrl, sizes: '512x512' }];
          ms.metadata = new MediaMetadata({
            title: track.title || 'StreamBridge',
            artist: track.artist || 'StreamBridge',
            album: track.album || '',
            artwork,
          });
        }
        const nextPlaybackState = isPlaying || isBuffering ? 'playing' : 'paused';
        const playbackStateChanged = nextPlaybackState !== lastWebPlaybackState;
        const playingFlagChanged = isPlaying !== lastWebIsPlaying;
        if (playbackStateChanged) {
          ms.playbackState = nextPlaybackState;
          lastWebPlaybackState = nextPlaybackState;
        }
        lastWebIsPlaying = isPlaying;
        const now = Date.now();
        if (
          typeof ms.setPositionState === 'function' &&
          !track.isLive &&
          safeDuration > 0 &&
          (playbackStateChanged || playingFlagChanged || now - lastWebPositionSyncAt >= 1500)
        ) {
          lastWebPositionSyncAt = now;
          try {
            ms.setPositionState({
              duration: safeDuration,
              playbackRate: isPlaying ? 1 : 0,
              position: Math.max(0, Math.min(safeDuration, safePosition)),
            });
          } catch {
            try {
              ms.setPositionState({
                duration: safeDuration,
                playbackRate: 1,
                position: Math.max(0, Math.min(safeDuration, safePosition)),
              });
            } catch {
              // Ignore unsupported MediaSession setPositionState errors
            }
          }
        }
      }
    } catch {
      // Ignore MediaSession errors
    }
  }

  // 2. Android Native Foreground MediaPlaybackService
  if (!plugin?.updateMediaPlayback) return;

  if (!track) {
    if (lastNativeTrackId) {
      lastNativeTrackId = '';
      lastNativePlaying = false;
      lastNativeBuffering = false;
      try {
        void Promise.resolve(plugin.stopMediaPlayback?.()).catch(() => {});
      } catch {
        // Ignore stop errors
      }
    }
    return;
  }

  if (!lastNativeTrackId && !isPlaying && !isBuffering) {
    return;
  }

  const stateChanged =
    track.id !== lastNativeTrackId ||
    isPlaying !== lastNativePlaying ||
    isBuffering !== lastNativeBuffering;

  const now = Date.now();
  if (!stateChanged && now - lastNativePositionSyncAt < 3000) {
    return;
  }

  lastNativePositionSyncAt = now;
  lastNativeTrackId = track.id;
  lastNativePlaying = isPlaying;
  lastNativeBuffering = isBuffering;

  try {
    void Promise.resolve(
      plugin.updateMediaPlayback({
        active: true,
        isPlaying,
        isBuffering,
        title: track.title || 'StreamBridge',
        artist: track.artist || '',
        album: track.album || '',
        duration: safeDuration,
        position: safePosition,
      })
    ).catch(() => {});
  } catch {
    // Ignore native media update errors
  }
}

export function registerMediaControlHandlers(handlers: {
  onPlay: () => void;
  onPause: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onSeekTo: (seconds: number) => void;
}): () => void {
  const cleanups: Array<() => void> = [];

  if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
    const ms = navigator.mediaSession;
    const trySet = (
      action: MediaSessionAction,
      fn: MediaSessionActionHandler | null
    ) => {
      try {
        ms.setActionHandler(action, fn);
      } catch {
        // Unsupported action in older WebViews
      }
    };

    trySet('play', () => handlers.onPlay());
    trySet('pause', () => handlers.onPause());
    trySet('nexttrack', () => handlers.onNext());
    trySet('previoustrack', () => handlers.onPrevious());
    trySet('stop', () => handlers.onPause());
    trySet('seekto', (details) => {
      if (typeof details.seekTime === 'number' && Number.isFinite(details.seekTime)) {
        handlers.onSeekTo(details.seekTime);
      }
    });

    cleanups.push(() => {
      trySet('play', null);
      trySet('pause', null);
      trySet('nexttrack', null);
      trySet('previoustrack', null);
      trySet('stop', null);
      trySet('seekto', null);
    });
  }

  let disposed = false;
  let nativeRemove: (() => Promise<void> | void) | null = null;
  const plugin = getNativeMediaPlugin();
  if (typeof plugin?.addListener === 'function') {
    try {
      const maybeHandleOrPromise = plugin.addListener('mediaControl', (ev) => {
        if (!ev?.action) return;
        switch (ev.action) {
          case 'play':
            handlers.onPlay();
            break;
          case 'pause':
          case 'stop':
            handlers.onPause();
            break;
          case 'next':
            handlers.onNext();
            break;
          case 'previous':
            handlers.onPrevious();
            break;
          case 'seekTo':
            if (typeof ev.positionSec === 'number' && Number.isFinite(ev.positionSec)) {
              handlers.onSeekTo(ev.positionSec);
            }
            break;
        }
      });

      void Promise.resolve(maybeHandleOrPromise)
        .then((handle) => {
          if (!handle || typeof handle.remove !== 'function') return;
          if (disposed) {
            try {
              void Promise.resolve(handle.remove()).catch(() => {});
            } catch {
              // Ignore remove errors
            }
          } else {
            nativeRemove = handle.remove;
            if (typeof plugin.consumePendingMediaControl === 'function') {
              void Promise.resolve(plugin.consumePendingMediaControl()).catch(() => {});
            }
          }
        })
        .catch(() => {});
    } catch {
      // Ignore native listener registration failure
    }
  }

  cleanups.push(() => {
    disposed = true;
    if (nativeRemove) {
      try {
        void Promise.resolve(nativeRemove()).catch(() => {});
      } catch {
        // Ignore remove errors
      }
    }
  });

  return () => {
    for (const fn of cleanups) fn();
  };
}
