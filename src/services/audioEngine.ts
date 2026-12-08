import { DEFAULT_EQ_BANDS } from '../data/defaultCatalog';
import { EqBand, Track } from '../types/audio';
import { getSynthTrackBlobUrl } from '../utils/synthTracks';
import { getCachedOfflineBlobUrlSync, getOfflineBlobUrl } from './offlineStore';

export interface AudioEngineCallbacks {
  onTimeUpdate: (currentTime: number, duration: number) => void;
  onPlayStateChange: (isPlaying: boolean) => void;
  onBufferingChange: (isBuffering: boolean) => void;
  onEnded: () => void;
  onError: (message: string) => void;
  onWebAudioModeChange: (eqActive: boolean) => void;
  onResumeRecoveryNeeded?: (
    track: Track,
    resumeSec: number,
    fromExternalControl?: boolean
  ) => void;
}

const SILENT_UNLOCK_WAV =
  'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA==';

class StreamBridgeAudioEngine {
  private corsAudio: HTMLAudioElement;
  private fallbackAudio: HTMLAudioElement;
  private activeElement: HTMLAudioElement;
  private unlockedElements = new WeakSet<HTMLAudioElement>();

  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaElementAudioSourceNode | null = null;
  private filterNodes: BiquadFilterNode[] = [];
  private gainNode: GainNode | null = null;
  private analyserNode: AnalyserNode | null = null;

  private currentTrack: Track | null = null;
  private loadedSourceTrackId: string | null = null;
  private eqBands: EqBand[] = DEFAULT_EQ_BANDS.map((b) => ({ ...b }));
  private eqEnabled = true;
  private volume = 1.0;
  private muted = false;
  private playbackRate = 1;
  private repeatOne = false;
  private webAudioActive = false;
  private triedFallbackForCurrent = false;
  private callbacks: AudioEngineCallbacks | null = null;

  private loadId = 0;
  private pendingPlayLoadId = -1;
  private hasPlayingStartedForLoadId = -1;
  private endedDispatchedForLoadId = -1;
  private transitioning = false;
  private userPaused = false;
  private pendingSeekSec: number | null = null;
  private lastKnownPositionSec = 0;
  private lastPausedAt = 0;
  private lastResumeAt = 0;
  private triedResumeReload = false;
  private externalControlActive = false;
  private retriedExternalLoadId = -1;
  private audioDeviceChangedWhilePaused = false;
  private endWatchdogTimer: ReturnType<typeof setInterval> | null = null;
  private audioCtxFallbackTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.corsAudio = new Audio();
    this.corsAudio.crossOrigin = 'anonymous';
    this.corsAudio.preload = 'auto';

    this.fallbackAudio = new Audio();
    this.fallbackAudio.preload = 'auto';

    this.activeElement = this.corsAudio;
    this.bindEvents(this.corsAudio, true);
    this.bindEvents(this.fallbackAudio, false);
    this.bindVisibilityRecovery();
  }

  public setCallbacks(callbacks: AudioEngineCallbacks) {
    this.callbacks = callbacks;
  }

  private clearAudioCtxFallbackTimer() {
    if (this.audioCtxFallbackTimer) {
      clearTimeout(this.audioCtxFallbackTimer);
      this.audioCtxFallbackTimer = null;
    }
  }

  private unlockElementSync(el: HTMLAudioElement, allowReplaceActive: boolean) {
    if (this.unlockedElements.has(el)) return;
    if (el === this.activeElement && !allowReplaceActive) return;
    if (!el.paused) {
      this.unlockedElements.add(el);
      return;
    }
    const existingSrc = el.getAttribute('src');
    if (existingSrc && existingSrc !== SILENT_UNLOCK_WAV && this.loadedSourceTrackId) {
      return;
    }
    if (existingSrc === SILENT_UNLOCK_WAV) {
      return;
    }

    const wasTransitioning = this.transitioning;
    this.transitioning = true;
    try {
      el.src = SILENT_UNLOCK_WAV;
      const p = el.play();
      this.unlockedElements.add(el);
      if (p && typeof p.then === 'function') {
        void p
          .then(() => {
            if (
              el.getAttribute('src') === SILENT_UNLOCK_WAV &&
              (el !== this.activeElement || !this.loadedSourceTrackId)
            ) {
              const t = this.transitioning;
              this.transitioning = true;
              try {
                if (!el.paused) el.pause();
              } finally {
                this.transitioning = t;
              }
            }
          })
          .catch(() => {
            if (el.getAttribute('src') === SILENT_UNLOCK_WAV) {
              this.unlockedElements.delete(el);
              const t = this.transitioning;
              this.transitioning = true;
              try {
                el.removeAttribute('src');
                el.load();
              } finally {
                this.transitioning = t;
              }
            }
          });
      }
    } catch {
      this.unlockedElements.delete(el);
    } finally {
      this.transitioning = wasTransitioning;
    }
  }

  public primeForUserGesture() {
    try {
      this.initWebAudioIfNeeded();
      if (this.audioCtx && this.audioCtx.state !== 'running') {
        void this.audioCtx.resume().catch(() => {});
      }
    } catch {
      // Ignore AudioContext gesture prime errors
    }
    // Always unlock whichever audio element is currently idle while inside the user click
    const idleEl =
      this.activeElement === this.corsAudio ? this.fallbackAudio : this.corsAudio;
    this.unlockElementSync(idleEl, false);
  }

  public prepareForAsyncPlayback(allowUnlockActive = true) {
    this.primeForUserGesture();
    if (allowUnlockActive && !this.unlockedElements.has(this.activeElement)) {
      this.unlockElementSync(this.activeElement, true);
    }
    const idleEl =
      this.activeElement === this.corsAudio ? this.fallbackAudio : this.corsAudio;
    this.unlockElementSync(idleEl, false);
  }

  public hasLoadedTrack(trackId?: string): boolean {
    if (!this.currentTrack || !this.loadedSourceTrackId || !this.activeElement.getAttribute('src')) {
      return false;
    }
    return trackId
      ? this.currentTrack.id === trackId && this.loadedSourceTrackId === trackId
      : true;
  }

  public isPaused(): boolean {
    return this.activeElement.paused;
  }

  public isStartingPlayback(trackId?: string): boolean {
    if (this.userPaused || this.pendingPlayLoadId !== this.loadId) return false;
    return trackId ? this.currentTrack?.id === trackId : true;
  }

  public getResumePositionSec(): number {
    if (!this.currentTrack || this.currentTrack.isLive) return 0;
    const elPos = Number.isFinite(this.activeElement.currentTime)
      ? this.activeElement.currentTime
      : 0;
    return Math.max(this.pendingSeekSec ?? 0, elPos, this.lastKnownPositionSec || 0);
  }

  private dispatchEnded(expectedLoadId: number) {
    if (expectedLoadId !== this.loadId) return;
    if (this.endedDispatchedForLoadId === expectedLoadId) return;
    this.endedDispatchedForLoadId = expectedLoadId;
    this.stopEndWatchdog();
    this.callbacks?.onPlayStateChange(false);
    this.callbacks?.onEnded();
  }

  private startEndWatchdog() {
    if (this.endWatchdogTimer) return;
    this.endWatchdogTimer = setInterval(() => {
      const el = this.activeElement;
      const track = this.currentTrack;
      if (
        !track ||
        track.isLive ||
        this.repeatOne ||
        this.transitioning ||
        this.hasPlayingStartedForLoadId !== this.loadId ||
        el.readyState < 1 ||
        el.seeking
      ) {
        return;
      }

      const dur = Number.isFinite(el.duration) ? el.duration : 0;
      const pos = Number.isFinite(el.currentTime) ? el.currentTime : 0;

      if (el.ended || (el.paused && !this.userPaused && dur > 1 && pos >= dur - 0.35)) {
        this.dispatchEnded(this.loadId);
      }
    }, 800);
  }

  private stopEndWatchdog() {
    if (this.endWatchdogTimer) {
      clearInterval(this.endWatchdogTimer);
      this.endWatchdogTimer = null;
    }
  }

  private bindVisibilityRecovery() {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return;
        const el = this.activeElement;
        const track = this.currentTrack;
        if (!track) return;

        if (
          this.activeElement === this.corsAudio &&
          this.audioCtx &&
          this.audioCtx.state !== 'running' &&
          !el.paused
        ) {
          void this.audioCtx.resume().catch(() => {});
          this.scheduleAudioCtxFallbackCheck(this.loadId);
        }

        if (track.isLive) return;
        const dur = Number.isFinite(el.duration) ? el.duration : 0;
        const pos = Number.isFinite(el.currentTime) ? el.currentTime : 0;
        if (
          !this.repeatOne &&
          this.hasPlayingStartedForLoadId === this.loadId &&
          el.readyState >= 1 &&
          !el.seeking &&
          (el.ended || (el.paused && !this.userPaused && dur > 1 && pos >= dur - 0.35))
        ) {
          this.dispatchEnded(this.loadId);
        }
      });
    }

    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.addEventListener) {
      try {
        navigator.mediaDevices.addEventListener('devicechange', () => {
          if (this.activeElement.paused) {
            this.audioDeviceChangedWhilePaused = true;
          }
          if (
            !this.userPaused &&
            this.currentTrack &&
            this.activeElement === this.corsAudio &&
            !this.corsAudio.paused &&
            this.audioCtx &&
            this.audioCtx.state !== 'running'
          ) {
            void this.audioCtx.resume().catch(() => {});
            this.scheduleAudioCtxFallbackCheck(this.loadId);
          }
        });
      } catch {
        // Ignore devicechange listener error in restricted contexts
      }
    }
  }

  private isDummyOrUnloaded(el: HTMLAudioElement): boolean {
    const src = el.getAttribute('src');
    return !src || src === SILENT_UNLOCK_WAV || !this.loadedSourceTrackId;
  }

  private bindEvents(el: HTMLAudioElement, isCorsEl: boolean) {
    el.addEventListener('timeupdate', () => {
      if (el !== this.activeElement || this.isDummyOrUnloaded(el)) return;
      const dur = Number.isFinite(el.duration) ? el.duration : 0;
      const pos = el.currentTime || 0;
      if (this.pendingSeekSec !== null && this.pendingSeekSec > 1 && pos < 1) {
        return;
      }
      if (pos > 0) {
        this.lastKnownPositionSec = pos;
      }
      this.callbacks?.onTimeUpdate(pos, dur);
      if (
        !this.repeatOne &&
        !this.currentTrack?.isLive &&
        !this.transitioning &&
        this.hasPlayingStartedForLoadId === this.loadId &&
        el.readyState >= 1 &&
        !el.seeking &&
        (el.ended || (dur > 1 && pos >= dur - 0.08 && el.paused && !this.userPaused))
      ) {
        this.dispatchEnded(this.loadId);
      }
    });

    el.addEventListener('loadedmetadata', () => {
      if (el !== this.activeElement || this.isDummyOrUnloaded(el)) return;
      const dur = Number.isFinite(el.duration) ? el.duration : 0;
      if (this.pendingSeekSec !== null && !this.currentTrack?.isLive) {
        const targetSeek =
          dur > 0
            ? Math.min(this.pendingSeekSec, Math.max(0, dur - 0.5))
            : this.pendingSeekSec;
        if (targetSeek > 0) {
          try {
            el.currentTime = targetSeek;
            this.lastKnownPositionSec = targetSeek;
            this.pendingSeekSec = null;
          } catch {
            // Retry on canplay if seek isn't ready yet
          }
        } else {
          this.pendingSeekSec = null;
        }
      }
      const reportedPos =
        this.pendingSeekSec !== null && this.pendingSeekSec > 0 && (el.currentTime || 0) < 1
          ? this.pendingSeekSec
          : el.currentTime || 0;
      this.callbacks?.onTimeUpdate(reportedPos, dur);
    });

    el.addEventListener('playing', () => {
      if (el !== this.activeElement || this.isDummyOrUnloaded(el)) return;
      this.unlockedElements.add(el);
      this.userPaused = false;
      this.hasPlayingStartedForLoadId = this.loadId;
      this.pendingPlayLoadId = -1;
      this.startEndWatchdog();
      this.callbacks?.onBufferingChange(false);
      this.callbacks?.onPlayStateChange(true);
    });

    el.addEventListener('pause', () => {
      if (el !== this.activeElement || this.transitioning || this.isDummyOrUnloaded(el)) return;
      if (!el.paused) return;
      if (
        !this.userPaused &&
        this.pendingPlayLoadId === this.loadId &&
        this.hasPlayingStartedForLoadId !== this.loadId
      ) {
        return;
      }
      const dur = Number.isFinite(el.duration) ? el.duration : 0;
      const pos = Number.isFinite(el.currentTime) ? el.currentTime : 0;
      if (pos > 0) {
        this.lastKnownPositionSec = pos;
      }
      this.lastPausedAt = Date.now();
      if (
        !this.repeatOne &&
        !this.currentTrack?.isLive &&
        this.hasPlayingStartedForLoadId === this.loadId &&
        el.readyState >= 1 &&
        !el.seeking &&
        (el.ended || (!this.userPaused && dur > 1 && pos >= dur - 0.35))
      ) {
        this.dispatchEnded(this.loadId);
        return;
      }
      this.callbacks?.onBufferingChange(false);
      this.callbacks?.onPlayStateChange(false);
    });

    el.addEventListener('waiting', () => {
      if (el !== this.activeElement || this.transitioning || this.isDummyOrUnloaded(el)) return;
      this.callbacks?.onBufferingChange(true);
    });

    el.addEventListener('canplay', () => {
      if (el !== this.activeElement || this.isDummyOrUnloaded(el)) return;
      if (this.pendingSeekSec !== null && !this.currentTrack?.isLive) {
        const dur = Number.isFinite(el.duration) ? el.duration : 0;
        const targetSeek =
          dur > 0
            ? Math.min(this.pendingSeekSec, Math.max(0, dur - 0.5))
            : this.pendingSeekSec;
        this.pendingSeekSec = null;
        if (targetSeek > 0 && Math.abs((el.currentTime || 0) - targetSeek) > 1) {
          try {
            el.currentTime = targetSeek;
            this.lastKnownPositionSec = targetSeek;
            this.callbacks?.onTimeUpdate(el.currentTime || targetSeek, dur);
          } catch {
            // Ignore seek failure
          }
        }
      }
      if (
        this.hasPlayingStartedForLoadId === this.loadId ||
        this.userPaused ||
        this.pendingPlayLoadId !== this.loadId
      ) {
        this.callbacks?.onBufferingChange(false);
      }
    });

    el.addEventListener('ended', () => {
      if (el !== this.activeElement || this.isDummyOrUnloaded(el)) return;
      const dur = Number.isFinite(el.duration) ? el.duration : 0;
      const pos = Number.isFinite(el.currentTime) ? el.currentTime : 0;
      if (
        !this.userPaused &&
        !this.triedResumeReload &&
        this.currentTrack &&
        !this.currentTrack.isLive &&
        dur > 10 &&
        pos > 0 &&
        pos < dur - 5 &&
        this.lastResumeAt > 0 &&
        Date.now() - this.lastResumeAt < 20_000 &&
        this.callbacks?.onResumeRecoveryNeeded
      ) {
        this.triedResumeReload = true;
        this.callbacks.onResumeRecoveryNeeded(this.currentTrack, Math.max(pos, this.lastKnownPositionSec));
        return;
      }
      this.dispatchEnded(this.loadId);
    });

    el.addEventListener('error', () => {
      if (el !== this.activeElement || this.transitioning || this.isDummyOrUnloaded(el)) return;
      const resumePos = this.getResumePositionSec();
      // If CORS-enabled audio fails on a remote stream, retry seamlessly via non-CORS fallback element
      if (
        isCorsEl &&
        !this.triedFallbackForCurrent &&
        this.currentTrack &&
        ['url', 'radio', 'plex', 'kodi', 'amazon', 'subsonic'].includes(
          this.currentTrack.sourceType
        )
      ) {
        this.triedFallbackForCurrent = true;
        if (resumePos > 0) this.pendingSeekSec = resumePos;
        void this.switchToFallbackAndPlay(this.loadId);
        return;
      }

      if (
        !this.userPaused &&
        this.currentTrack &&
        !this.currentTrack.isLive &&
        this.callbacks?.onResumeRecoveryNeeded &&
        ((!this.triedResumeReload &&
          this.lastResumeAt > 0 &&
          Date.now() - this.lastResumeAt < 20_000) ||
          (this.externalControlActive && this.retriedExternalLoadId !== this.loadId))
      ) {
        const wasExternal = this.externalControlActive;
        if (wasExternal) {
          this.retriedExternalLoadId = this.loadId;
        }
        this.triedResumeReload = true;
        this.callbacks.onResumeRecoveryNeeded(this.currentTrack, resumePos, wasExternal);
        return;
      }

      this.pendingPlayLoadId = -1;
      this.stopEndWatchdog();
      this.callbacks?.onBufferingChange(false);
      this.callbacks?.onPlayStateChange(false);
      this.callbacks?.onError(
        this.currentTrack
          ? `Unable to play "${this.currentTrack.title}". Check the stream URL or audio format.`
          : 'Audio playback error.'
      );
    });
  }

  private initWebAudioIfNeeded() {
    if (this.audioCtx) return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    let ctx: AudioContext;
    try {
      ctx = new AudioCtx({ sampleRate: 48000, latencyHint: 'playback' });
    } catch {
      ctx = new AudioCtx();
    }
    const source = ctx.createMediaElementSource(this.corsAudio);
    const filters = this.eqBands.map((band) => {
      const filter = ctx.createBiquadFilter();
      filter.type = band.type;
      filter.frequency.value = band.frequency;
      filter.Q.value = 1.0;
      filter.gain.value = this.eqEnabled ? band.gain : 0;
      return filter;
    });

    const gain = ctx.createGain();
    gain.gain.value = this.muted ? 0 : this.volume;

    // Soft-knee output limiter prevents digital clipping when EQ bands are boosted (+6 to +12 dB)
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -1.5;
    compressor.knee.value = 6;
    compressor.ratio.value = 12;
    compressor.attack.value = 0.002;
    compressor.release.value = 0.12;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.82;

    // Chain: source -> filters -> gain -> compressor -> analyser -> destination
    let prev: AudioNode = source;
    for (const f of filters) {
      prev.connect(f);
      prev = f;
    }
    prev.connect(gain);
    gain.connect(compressor);
    compressor.connect(analyser);
    analyser.connect(ctx.destination);

    this.audioCtx = ctx;
    this.sourceNode = source;
    this.filterNodes = filters;
    this.gainNode = gain;
    this.analyserNode = analyser;

    ctx.addEventListener('statechange', () => {
      if (
        ctx.state !== 'running' &&
        !this.userPaused &&
        this.currentTrack &&
        this.activeElement === this.corsAudio &&
        !this.corsAudio.paused
      ) {
        void ctx.resume().catch(() => {});
        this.scheduleAudioCtxFallbackCheck(this.loadId);
      }
    });
  }

  private resolvePlayableUrlSync(track: Track): string | null {
    if (track.isOffline || track.sourceType === 'local') {
      const cached = getCachedOfflineBlobUrlSync(track.id);
      if (cached) return cached;
      return null;
    }
    if (track.sourceType === 'library' && track.synthPreset) {
      return getSynthTrackBlobUrl(track.synthPreset, track.duration || 28);
    }
    return track.streamUrl;
  }

  private async resolvePlayableUrlAsync(track: Track): Promise<string> {
    if (track.isOffline || track.sourceType === 'local') {
      const offlineUrl = await getOfflineBlobUrl(track.id);
      if (offlineUrl) return offlineUrl;
    }
    if (track.sourceType === 'library' && track.synthPreset) {
      return getSynthTrackBlobUrl(track.synthPreset, track.duration || 28);
    }
    return track.streamUrl;
  }

  public prewarmTrack(track: Track | null) {
    if (!track) return;
    if (track.isOffline || track.sourceType === 'local') {
      void getOfflineBlobUrl(track.id).catch(() => {});
    } else if (track.sourceType === 'library' && track.synthPreset) {
      try {
        getSynthTrackBlobUrl(track.synthPreset, track.duration || 28);
      } catch {
        // Ignore synth prewarm error
      }
    }
  }

  private scheduleAudioCtxFallbackCheck(
    expectedLoadId: number,
    preResolvedUrl?: string,
    delayMs = 1200
  ) {
    this.clearAudioCtxFallbackTimer();
    if (!this.audioCtx || this.audioCtx.state === 'running') return;
    this.audioCtxFallbackTimer = setTimeout(() => {
      this.audioCtxFallbackTimer = null;
      if (
        expectedLoadId !== this.loadId ||
        this.userPaused ||
        this.activeElement !== this.corsAudio ||
        !this.audioCtx ||
        this.audioCtx.state === 'running'
      ) {
        return;
      }
      if (this.triedFallbackForCurrent) return;
      void this.audioCtx
        .resume()
        .then(() => {
          if (
            expectedLoadId !== this.loadId ||
            this.userPaused ||
            this.activeElement !== this.corsAudio ||
            !this.audioCtx ||
            this.audioCtx.state === 'running' ||
            this.triedFallbackForCurrent
          ) {
            return;
          }
          const resumePos = this.getResumePositionSec();
          if (resumePos > 0) this.pendingSeekSec = resumePos;
          this.triedFallbackForCurrent = true;
          void this.switchToFallbackAndPlay(expectedLoadId, preResolvedUrl);
        })
        .catch(() => {
          if (
            expectedLoadId !== this.loadId ||
            this.userPaused ||
            this.activeElement !== this.corsAudio ||
            !this.audioCtx ||
            this.audioCtx.state === 'running' ||
            this.triedFallbackForCurrent
          ) {
            return;
          }
          const resumePos = this.getResumePositionSec();
          if (resumePos > 0) this.pendingSeekSec = resumePos;
          this.triedFallbackForCurrent = true;
          void this.switchToFallbackAndPlay(expectedLoadId, preResolvedUrl);
        });
    }, delayMs);
  }

  private async switchToFallbackAndPlay(
    expectedLoadId?: number,
    preResolvedUrl?: string
  ): Promise<boolean> {
    if (!this.currentTrack) return false;
    if (expectedLoadId !== undefined && expectedLoadId !== this.loadId) return false;

    this.clearAudioCtxFallbackTimer();
    const targetLoadId = expectedLoadId ?? this.loadId;
    const track = this.currentTrack;
    const url =
      preResolvedUrl ??
      (this.resolvePlayableUrlSync(track) || (await this.resolvePlayableUrlAsync(track)));
    if (targetLoadId !== this.loadId || this.userPaused || !url) return false;

    this.stopEndWatchdog();
    this.userPaused = false;
    this.pendingPlayLoadId = targetLoadId;
    this.hasPlayingStartedForLoadId = -1;

    this.transitioning = true;
    try {
      if (!this.corsAudio.paused) this.corsAudio.pause();
      this.corsAudio.removeAttribute('src');
      this.corsAudio.load();
      if (!this.fallbackAudio.paused) this.fallbackAudio.pause();
      this.activeElement = this.fallbackAudio;
      this.webAudioActive = false;
      this.callbacks?.onWebAudioModeChange(false);

      this.fallbackAudio.src = url;
      this.loadedSourceTrackId = track.id;
      this.fallbackAudio.playbackRate = track.isLive ? 1 : this.playbackRate;
      this.fallbackAudio.loop = this.repeatOne && !track.isLive;
      this.applyVolume();
    } finally {
      this.transitioning = false;
    }

    try {
      await this.fallbackAudio.play();
      if (
        targetLoadId === this.loadId &&
        this.activeElement === this.fallbackAudio &&
        !this.userPaused &&
        !this.fallbackAudio.paused
      ) {
        this.unlockedElements.add(this.fallbackAudio);
        this.hasPlayingStartedForLoadId = targetLoadId;
        this.pendingPlayLoadId = -1;
        this.startEndWatchdog();
        this.callbacks?.onBufferingChange(false);
        this.callbacks?.onPlayStateChange(true);
        return true;
      }
      return targetLoadId === this.loadId && !this.fallbackAudio.paused;
    } catch (err) {
      if (
        targetLoadId !== this.loadId ||
        this.activeElement !== this.fallbackAudio ||
        this.userPaused
      ) {
        return false;
      }
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      if (isAbort && !this.fallbackAudio.paused) {
        return true;
      }
      if (
        this.externalControlActive &&
        this.retriedExternalLoadId !== targetLoadId &&
        !track.isLive &&
        this.callbacks?.onResumeRecoveryNeeded
      ) {
        this.retriedExternalLoadId = targetLoadId;
        const retryPos = this.getResumePositionSec();
        setTimeout(() => {
          if (targetLoadId === this.loadId && !this.userPaused) {
            this.callbacks?.onResumeRecoveryNeeded?.(track, retryPos, true);
          }
        }, 900);
        return false;
      }
      this.pendingPlayLoadId = -1;
      this.stopEndWatchdog();
      this.callbacks?.onBufferingChange(false);
      this.callbacks?.onPlayStateChange(false);
      this.callbacks?.onError(
        `Le flux "${track.title}" est inaccessible ou bloqué par le serveur.`
      );
      return false;
    }
  }

  private startPlaybackOnElement(
    targetEl: HTMLAudioElement,
    otherEl: HTMLAudioElement,
    url: string,
    track: Track,
    autoPlay: boolean,
    myLoadId: number,
    usingWebAudio: boolean
  ) {
    this.stopEndWatchdog();
    this.clearAudioCtxFallbackTimer();
    this.hasPlayingStartedForLoadId = -1;
    this.pendingPlayLoadId = autoPlay ? myLoadId : -1;

    this.transitioning = true;
    try {
      if (!otherEl.paused && otherEl.getAttribute('src') !== SILENT_UNLOCK_WAV) {
        otherEl.pause();
      }
      if (!targetEl.paused) targetEl.pause();
      this.activeElement = targetEl;
      this.webAudioActive = usingWebAudio;
      this.callbacks?.onWebAudioModeChange(usingWebAudio);

      targetEl.src = url;
      this.loadedSourceTrackId = track.id;
      targetEl.playbackRate = track.isLive ? 1 : this.playbackRate;
      this.corsAudio.loop = this.repeatOne && !track.isLive;
      this.fallbackAudio.loop = this.repeatOne && !track.isLive;
      this.applyVolume();
    } finally {
      this.transitioning = false;
    }

    if (!autoPlay) return;

    this.userPaused = false;
    this.callbacks?.onBufferingChange(true);

    const playPromise = targetEl.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(() => {
          this.unlockedElements.add(targetEl);
          if (myLoadId !== this.loadId || targetEl !== this.activeElement || this.userPaused) {
            return;
          }
          if (!targetEl.paused) {
            this.hasPlayingStartedForLoadId = myLoadId;
            this.pendingPlayLoadId = -1;
            this.startEndWatchdog();
            this.callbacks?.onBufferingChange(false);
            this.callbacks?.onPlayStateChange(true);
          }
        })
        .catch((err) => {
          if (myLoadId !== this.loadId || targetEl !== this.activeElement || this.userPaused) {
            return;
          }
          const isAbort = err instanceof DOMException && err.name === 'AbortError';
          if (isAbort && !targetEl.paused) return;

          if (targetEl === this.corsAudio && !this.triedFallbackForCurrent) {
            this.triedFallbackForCurrent = true;
            void this.switchToFallbackAndPlay(myLoadId, url);
            return;
          }

          this.pendingPlayLoadId = -1;
          this.stopEndWatchdog();
          this.callbacks?.onBufferingChange(false);
          this.callbacks?.onPlayStateChange(false);
        });
    }
  }

  public async loadAndPlay(
    track: Track,
    autoPlay = true,
    startTimeSec = 0,
    preferDirectFallback = false
  ) {
    const myLoadId = ++this.loadId;
    this.stopEndWatchdog();
    this.clearAudioCtxFallbackTimer();
    this.endedDispatchedForLoadId = -1;
    this.hasPlayingStartedForLoadId = -1;
    this.pendingPlayLoadId = autoPlay ? myLoadId : -1;
    this.currentTrack = track;
    this.triedFallbackForCurrent = false;
    this.triedResumeReload = false;
    this.externalControlActive = Boolean(preferDirectFallback);
    this.retriedExternalLoadId = -1;
    this.lastPausedAt = 0;
    this.lastResumeAt = autoPlay ? Date.now() : 0;
    this.userPaused = !autoPlay;
    const safeStart =
      !track.isLive && Number.isFinite(startTimeSec) && startTimeSec > 0 ? startTimeSec : 0;
    this.lastKnownPositionSec = safeStart;
    this.pendingSeekSec = safeStart > 0 ? safeStart : null;

    let url = this.resolvePlayableUrlSync(track);
    if (autoPlay) {
      if (url === null) {
        this.prepareForAsyncPlayback(true);
      } else {
        this.primeForUserGesture();
      }
    } else {
      this.initWebAudioIfNeeded();
    }

    if (url === null) {
      this.loadedSourceTrackId = null;
      this.transitioning = true;
      try {
        if (!this.corsAudio.paused && this.corsAudio.getAttribute('src') !== SILENT_UNLOCK_WAV) {
          this.corsAudio.pause();
        }
        if (
          !this.fallbackAudio.paused &&
          this.fallbackAudio.getAttribute('src') !== SILENT_UNLOCK_WAV
        ) {
          this.fallbackAudio.pause();
        }
      } finally {
        this.transitioning = false;
      }
      url = await this.resolvePlayableUrlAsync(track);
      if (myLoadId !== this.loadId || this.userPaused) return;
    }

    if ((!url && track.sourceType !== 'library') || (track.needsRelink && !url)) {
      this.pendingPlayLoadId = -1;
      this.stopEndWatchdog();
      this.callbacks?.onBufferingChange(false);
      this.callbacks?.onPlayStateChange(false);
      this.callbacks?.onError(
        `"${track.title}" n'est pas en cache hors ligne. Réimportez le fichier ou resynchronisez.`
      );
      return;
    }

    this.initWebAudioIfNeeded();
    const isHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    const shouldBypassSuspendedWebAudio = Boolean(
      (preferDirectFallback || isHidden) &&
        (!this.audioCtx || this.audioCtx.state !== 'running' || isHidden)
    );
    const canUseWebAudio = Boolean(
      this.audioCtx && this.sourceNode && !shouldBypassSuspendedWebAudio
    );

    if (canUseWebAudio) {
      // Never await AudioContext.resume() before play(), as awaiting breaks user activation.
      // Start corsAudio synchronously inside the gesture and fall back only if AudioContext stays suspended.
      if (autoPlay && this.audioCtx && this.audioCtx.state !== 'running') {
        void this.audioCtx.resume().catch(() => {});
      }
      this.startPlaybackOnElement(
        this.corsAudio,
        this.fallbackAudio,
        url,
        track,
        autoPlay,
        myLoadId,
        true
      );
      if (autoPlay && this.audioCtx && this.audioCtx.state !== 'running') {
        this.scheduleAudioCtxFallbackCheck(myLoadId, url);
      }
    } else {
      this.triedFallbackForCurrent = true;
      this.startPlaybackOnElement(
        this.fallbackAudio,
        this.corsAudio,
        url,
        track,
        autoPlay,
        myLoadId,
        false
      );
    }
  }

  public async togglePlay(): Promise<boolean> {
    if (!this.currentTrack) return false;
    if (this.activeElement.paused) {
      return await this.playIfPaused();
    } else {
      this.pause();
      return false;
    }
  }

  public async playIfPaused(fromExternalControl = false): Promise<boolean> {
    if (!this.currentTrack) return false;
    this.externalControlActive = fromExternalControl;
    this.primeForUserGesture();
    if (!this.activeElement.paused) {
      this.userPaused = false;
      this.hasPlayingStartedForLoadId = this.loadId;
      this.pendingPlayLoadId = -1;
      this.startEndWatchdog();
      this.callbacks?.onBufferingChange(false);
      this.callbacks?.onPlayStateChange(true);
      return true;
    }

    const track = this.currentTrack;
    const pausedDurationMs = this.lastPausedAt > 0 ? Date.now() - this.lastPausedAt : 0;
    const isRemoteStream =
      !track.isOffline &&
      ['url', 'radio', 'plex', 'kodi', 'amazon', 'subsonic'].includes(track.sourceType);

    if (
      this.activeElement.error ||
      !this.activeElement.getAttribute('src') ||
      this.activeElement.networkState === HTMLMediaElement.NETWORK_NO_SOURCE ||
      this.activeElement.readyState === 0 ||
      (track.isLive && pausedDurationMs > 10_000) ||
      (isRemoteStream &&
        !track.isLive &&
        ((pausedDurationMs > 25_000 && this.activeElement.readyState < 3) ||
          (pausedDurationMs > 60_000 && this.activeElement.readyState < 4)))
    ) {
      return false;
    }

    const deviceChangedWhilePaused = this.audioDeviceChangedWhilePaused;
    this.audioDeviceChangedWhilePaused = false;

    const expectedLoadId = this.loadId;
    const targetEl = this.activeElement;
    this.clearAudioCtxFallbackTimer();
    this.userPaused = false;
    this.hasPlayingStartedForLoadId = -1;
    this.pendingPlayLoadId = expectedLoadId;
    this.lastResumeAt = Date.now();
    this.triedResumeReload = false;
    this.callbacks?.onBufferingChange(true);

    const isHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    if (
      targetEl === this.corsAudio &&
      (fromExternalControl || deviceChangedWhilePaused || isHidden) &&
      (!this.audioCtx || this.audioCtx.state !== 'running' || isHidden)
    ) {
      const resumePos = this.getResumePositionSec();
      if (resumePos > 0) this.pendingSeekSec = resumePos;
      this.triedFallbackForCurrent = true;
      return await this.switchToFallbackAndPlay(expectedLoadId);
    }

    if (targetEl === this.corsAudio && this.audioCtx && this.audioCtx.state !== 'running') {
      void this.audioCtx.resume().catch(() => {});
      const fallbackDelayMs = fromExternalControl || deviceChangedWhilePaused ? 350 : 850;
      this.scheduleAudioCtxFallbackCheck(expectedLoadId, undefined, fallbackDelayMs);
    }

    try {
      await targetEl.play();
      this.unlockedElements.add(targetEl);
      if (
        expectedLoadId === this.loadId &&
        targetEl === this.activeElement &&
        !this.userPaused &&
        !targetEl.paused
      ) {
        this.hasPlayingStartedForLoadId = expectedLoadId;
        this.pendingPlayLoadId = -1;
        this.startEndWatchdog();
        this.callbacks?.onBufferingChange(false);
        this.callbacks?.onPlayStateChange(true);
      }
      return targetEl === this.activeElement && !targetEl.paused;
    } catch {
      if (expectedLoadId !== this.loadId || targetEl !== this.activeElement || this.userPaused) {
        return !this.activeElement.paused;
      }
      if (targetEl === this.corsAudio && !this.triedFallbackForCurrent) {
        const resumePos = this.getResumePositionSec();
        if (resumePos > 0) this.pendingSeekSec = resumePos;
        this.triedFallbackForCurrent = true;
        return await this.switchToFallbackAndPlay(expectedLoadId);
      }
      this.pendingPlayLoadId = -1;
      this.callbacks?.onBufferingChange(false);
      this.callbacks?.onPlayStateChange(false);
      return false;
    }
  }

  public pause() {
    this.clearAudioCtxFallbackTimer();
    this.pendingPlayLoadId = -1;
    this.userPaused = true;
    this.lastPausedAt = Date.now();
    this.stopEndWatchdog();
    if (this.activeElement.currentTime > 0) {
      this.lastKnownPositionSec = this.activeElement.currentTime;
    }
    this.activeElement.pause();
    this.callbacks?.onBufferingChange(false);
    this.callbacks?.onPlayStateChange(false);
  }

  public setRepeatOne(enabled: boolean) {
    this.repeatOne = enabled;
    const isLive = Boolean(this.currentTrack?.isLive);
    this.corsAudio.loop = enabled && !isLive;
    this.fallbackAudio.loop = enabled && !isLive;
  }

  public async replayCurrent() {
    if (!this.currentTrack) return;
    this.primeForUserGesture();
    this.clearAudioCtxFallbackTimer();
    const expectedLoadId = this.loadId;
    const targetEl = this.activeElement;
    this.endedDispatchedForLoadId = -1;
    this.hasPlayingStartedForLoadId = -1;
    this.pendingPlayLoadId = expectedLoadId;
    this.userPaused = false;
    this.pendingSeekSec = null;
    this.lastKnownPositionSec = 0;
    this.lastResumeAt = Date.now();
    if (targetEl && targetEl.getAttribute('src')) {
      if (targetEl === this.corsAudio && this.audioCtx && this.audioCtx.state !== 'running') {
        void this.audioCtx.resume().catch(() => {});
        this.scheduleAudioCtxFallbackCheck(expectedLoadId);
      }
      try {
        targetEl.currentTime = 0;
        await targetEl.play();
        this.unlockedElements.add(targetEl);
        if (
          expectedLoadId === this.loadId &&
          targetEl === this.activeElement &&
          !this.userPaused &&
          !targetEl.paused
        ) {
          this.hasPlayingStartedForLoadId = expectedLoadId;
          this.pendingPlayLoadId = -1;
          this.startEndWatchdog();
          this.callbacks?.onBufferingChange(false);
          this.callbacks?.onPlayStateChange(true);
        }
        return;
      } catch {
        // Fallback to full reload if direct replay fails
      }
    }
    await this.loadAndPlay(this.currentTrack, true, 0);
  }

  public seek(seconds: number) {
    if (!this.currentTrack || this.currentTrack.isLive) return;
    if (Number.isFinite(seconds) && seconds >= 0) {
      this.pendingSeekSec = null;
      this.lastKnownPositionSec = seconds;
      this.activeElement.currentTime = seconds;
    }
  }

  public isHardwareVolumeAvailable(): boolean {
    const cap = (window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        Plugins?: { MediaVolume?: { setVolume?: unknown } };
      };
    }).Capacitor;
    return Boolean(cap?.isNativePlatform?.() && cap?.Plugins?.MediaVolume?.setVolume);
  }

  private getMediaVolumePlugin(): {
    getVolume: () => Promise<{ volume: number; muted: boolean }>;
    setVolume: (opts: { volume: number; muted?: boolean }) => Promise<{ volume: number; muted: boolean }>;
    addListener?: (
      eventName: 'volumeChanged',
      cb: (data: { volume: number; muted: boolean }) => void
    ) =>
      | Promise<{ remove: () => Promise<void> | void }>
      | { remove: () => Promise<void> | void };
  } | null {
    const cap = (window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        Plugins?: {
          MediaVolume?: {
            getVolume: () => Promise<{ volume: number; muted: boolean }>;
            setVolume: (opts: { volume: number; muted?: boolean }) => Promise<{ volume: number; muted: boolean }>;
            addListener?: (
              eventName: 'volumeChanged',
              cb: (data: { volume: number; muted: boolean }) => void
            ) =>
              | Promise<{ remove: () => Promise<void> | void }>
              | { remove: () => Promise<void> | void };
          };
        };
      };
    }).Capacitor;
    if (!cap?.isNativePlatform?.() || !cap?.Plugins?.MediaVolume) return null;
    return cap.Plugins.MediaVolume;
  }

  public async getHardwareVolume(): Promise<{ volume: number; muted: boolean } | null> {
    const plugin = this.getMediaVolumePlugin();
    if (!plugin) return null;
    try {
      return await plugin.getVolume();
    } catch {
      return null;
    }
  }

  public async subscribeHardwareVolume(
    listener: (data: { volume: number; muted: boolean }) => void
  ): Promise<(() => void) | null> {
    const plugin = this.getMediaVolumePlugin();
    if (typeof plugin?.addListener !== 'function') return null;
    try {
      const handle = await Promise.resolve(plugin.addListener('volumeChanged', listener));
      if (!handle || typeof handle.remove !== 'function') return null;
      return () => {
        try {
          void Promise.resolve(handle.remove()).catch(() => {});
        } catch {
          // Ignore remove errors
        }
      };
    } catch {
      return null;
    }
  }

  public setVolume(vol: number, syncHardware = true) {
    this.volume = Math.max(0, Math.min(1, vol));
    this.applyVolume();
    if (syncHardware) {
      const plugin = this.getMediaVolumePlugin();
      if (typeof plugin?.setVolume === 'function') {
        try {
          void Promise.resolve(plugin.setVolume({ volume: this.volume, muted: this.muted })).catch(
            () => {}
          );
        } catch {
          // Ignore native setVolume error
        }
      }
    }
  }

  public setMuted(muted: boolean, syncHardware = true) {
    this.muted = muted;
    this.applyVolume();
    if (syncHardware) {
      const plugin = this.getMediaVolumePlugin();
      if (typeof plugin?.setVolume === 'function') {
        try {
          void Promise.resolve(plugin.setVolume({ volume: this.volume, muted: this.muted })).catch(
            () => {}
          );
        } catch {
          // Ignore native setVolume error
        }
      }
    }
  }

  private applyVolume() {
    // On native Android with hardware STREAM_MUSIC control, keep internal WebView audio at unity gain (1.0)
    // when unmuted so hardware Media Volume directly sets the full output range.
    const effective = this.isHardwareVolumeAvailable()
      ? this.muted
        ? 0
        : 1
      : this.muted
      ? 0
      : this.volume;

    if (this.activeElement === this.corsAudio && this.gainNode) {
      this.corsAudio.volume = 1;
      if (this.audioCtx) {
        this.gainNode.gain.setTargetAtTime(effective, this.audioCtx.currentTime, 0.015);
      } else {
        this.gainNode.gain.value = effective;
      }
    } else {
      this.fallbackAudio.volume = effective;
      this.corsAudio.volume = effective;
    }
  }

  public setPlaybackRate(rate: number) {
    this.playbackRate = rate;
    if (this.currentTrack && !this.currentTrack.isLive) {
      this.activeElement.playbackRate = rate;
    }
  }

  public setEqBands(bands: EqBand[], enabled: boolean) {
    this.eqBands = bands.map((b) => ({ ...b }));
    this.eqEnabled = enabled;
    const now = this.audioCtx?.currentTime ?? 0;
    this.filterNodes.forEach((node, idx) => {
      if (this.eqBands[idx]) {
        const targetGain = enabled ? this.eqBands[idx].gain : 0;
        if (this.audioCtx) {
          node.gain.setTargetAtTime(targetGain, now, 0.015);
        } else {
          node.gain.value = targetGain;
        }
      }
    });
  }

  public getFrequencyData(target: Uint8Array<ArrayBuffer>): boolean {
    if (!this.analyserNode || !this.webAudioActive || this.activeElement.paused) {
      return false;
    }
    this.analyserNode.getByteFrequencyData(target);
    return true;
  }

  public getAnalyserBinCount(): number {
    return this.analyserNode?.frequencyBinCount ?? 64;
  }
}

export const audioEngine = new StreamBridgeAudioEngine();
