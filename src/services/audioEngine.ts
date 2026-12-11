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
  onResumeRecoveryNeeded?: (track: Track, resumeSec: number) => void;
}

class StreamBridgeAudioEngine {
  private corsAudio: HTMLAudioElement;
  private fallbackAudio: HTMLAudioElement;
  private activeElement: HTMLAudioElement;

  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaElementAudioSourceNode | null = null;
  private filterNodes: BiquadFilterNode[] = [];
  private gainNode: GainNode | null = null;
  private analyserNode: AnalyserNode | null = null;

  private currentTrack: Track | null = null;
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
  private endedDispatchedForLoadId = -1;
  private hasPlayedForLoadId = -1;
  private playAttemptInFlightForLoadId = -1;
  private transitioning = false;
  private userPaused = false;
  private pendingSeekSec: number | null = null;
  private lastKnownPositionSec = 0;
  private lastPausedAt = 0;
  private lastResumeAt = 0;
  private triedResumeReload = false;
  private endWatchdogTimer: ReturnType<typeof setInterval> | null = null;

  private silentWavUrl: string | null = null;
  private corsUnlocked = false;
  private fallbackUnlocked = false;
  private unlockingElements = new Set<HTMLAudioElement>();
  private unlockSeq = new WeakMap<HTMLAudioElement, number>();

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

  private getSilentWavUrl(): string {
    if (this.silentWavUrl) return this.silentWavUrl;
    const sampleRate = 44100;
    const numSamples = 441;
    const dataBytes = numSamples * 2;
    const buffer = new ArrayBuffer(44 + dataBytes);
    const view = new DataView(buffer);
    const writeStr = (offset: number, s: string) => {
      for (let i = 0; i < s.length; i++) {
        view.setUint8(offset + i, s.charCodeAt(i));
      }
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataBytes, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, dataBytes, true);
    this.silentWavUrl = URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
    return this.silentWavUrl;
  }

  private isSilentOrUnlocking(el: HTMLAudioElement): boolean {
    if (this.unlockingElements.has(el)) return true;
    const src = el.getAttribute('src');
    return Boolean(this.silentWavUrl && src === this.silentWavUrl);
  }

  public unlockFromUserGesture() {
    this.initWebAudioIfNeeded();
    if (this.audioCtx && this.audioCtx.state !== 'running') {
      void this.audioCtx.resume().catch(() => {});
    }

    const silentUrl = this.getSilentWavUrl();
    const tryUnlockElement = (
      el: HTMLAudioElement,
      alreadyUnlocked: boolean,
      markUnlocked: () => void
    ) => {
      if (alreadyUnlocked || this.unlockingElements.has(el)) return;
      const existingSrc = el.getAttribute('src');
      const hasRealSrc = Boolean(existingSrc && existingSrc !== silentUrl);
      if (hasRealSrc) return;
      if (this.currentTrack && el === this.activeElement && hasRealSrc) return;

      const token = (this.unlockSeq.get(el) ?? 0) + 1;
      this.unlockSeq.set(el, token);
      this.unlockingElements.add(el);
      el.muted = true;
      el.src = silentUrl;

      const cleanup = () => {
        if (this.unlockSeq.get(el) !== token) return;
        try {
          if (el.getAttribute('src') === silentUrl) {
            el.pause();
            el.removeAttribute('src');
            el.load();
          }
        } catch {
          // Ignore silent unlock cleanup errors
        } finally {
          if (this.unlockSeq.get(el) === token) {
            this.unlockingElements.delete(el);
            el.muted = this.muted;
            this.applyVolume();
          }
        }
      };

      try {
        const playPromise = el.play();
        if (playPromise && typeof playPromise.then === 'function') {
          playPromise
            .then(() => {
              markUnlocked();
              cleanup();
            })
            .catch(() => {
              cleanup();
            });
        } else {
          markUnlocked();
          cleanup();
        }
      } catch {
        cleanup();
      }
    };

    tryUnlockElement(this.fallbackAudio, this.fallbackUnlocked, () => {
      this.fallbackUnlocked = true;
    });
    tryUnlockElement(this.corsAudio, this.corsUnlocked, () => {
      this.corsUnlocked = true;
    });
  }

  public setCallbacks(callbacks: AudioEngineCallbacks) {
    this.callbacks = callbacks;
  }

  public hasLoadedTrack(trackId?: string): boolean {
    const src = this.activeElement.getAttribute('src');
    if (!this.currentTrack || !src || (this.silentWavUrl && src === this.silentWavUrl)) {
      return false;
    }
    return trackId ? this.currentTrack.id === trackId : true;
  }

  public isPaused(): boolean {
    return this.activeElement.paused;
  }

  public isActivelyStarting(): boolean {
    return !this.userPaused && this.playAttemptInFlightForLoadId === this.loadId;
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
      if (!track || track.isLive || this.repeatOne || this.transitioning) return;

      const dur = Number.isFinite(el.duration) ? el.duration : 0;
      const pos = Number.isFinite(el.currentTime) ? el.currentTime : 0;

      if (
        el.ended ||
        (el.paused &&
          !this.userPaused &&
          this.playAttemptInFlightForLoadId !== this.loadId &&
          this.hasPlayedForLoadId === this.loadId &&
          this.pendingSeekSec === null &&
          el.readyState >= 2 &&
          dur > 1 &&
          pos >= dur - 0.35)
      ) {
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
    if (typeof document === 'undefined') return;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      const el = this.activeElement;
      const track = this.currentTrack;
      if (!track || track.isLive || this.isSilentOrUnlocking(el)) return;

      if (
        this.activeElement === this.corsAudio &&
        this.audioCtx &&
        this.audioCtx.state !== 'running' &&
        !el.paused
      ) {
        void this.audioCtx.resume().catch(() => {});
      }

      const dur = Number.isFinite(el.duration) ? el.duration : 0;
      const pos = Number.isFinite(el.currentTime) ? el.currentTime : 0;
      if (
        !this.repeatOne &&
        (el.ended ||
          (el.paused &&
            !this.userPaused &&
            this.playAttemptInFlightForLoadId !== this.loadId &&
            this.hasPlayedForLoadId === this.loadId &&
            this.pendingSeekSec === null &&
            el.readyState >= 2 &&
            dur > 1 &&
            pos >= dur - 0.35))
      ) {
        this.dispatchEnded(this.loadId);
      }
    });
  }

  private bindEvents(el: HTMLAudioElement, isCorsEl: boolean) {
    el.addEventListener('timeupdate', () => {
      if (el !== this.activeElement || this.isSilentOrUnlocking(el)) return;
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
        (el.ended ||
          (dur > 1 &&
            pos >= dur - 0.08 &&
            el.paused &&
            !this.userPaused &&
            this.playAttemptInFlightForLoadId !== this.loadId &&
            this.hasPlayedForLoadId === this.loadId &&
            this.pendingSeekSec === null &&
            el.readyState >= 2))
      ) {
        this.dispatchEnded(this.loadId);
      }
    });

    el.addEventListener('loadedmetadata', () => {
      if (el !== this.activeElement || this.isSilentOrUnlocking(el)) return;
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
      if (el !== this.activeElement || this.isSilentOrUnlocking(el)) return;
      if (isCorsEl) {
        this.corsUnlocked = true;
      } else {
        this.fallbackUnlocked = true;
      }
      this.hasPlayedForLoadId = this.loadId;
      if (this.playAttemptInFlightForLoadId === this.loadId) {
        this.playAttemptInFlightForLoadId = -1;
      }
      this.userPaused = false;
      this.startEndWatchdog();
      this.callbacks?.onBufferingChange(false);
      this.callbacks?.onPlayStateChange(true);
    });

    el.addEventListener('pause', () => {
      if (el !== this.activeElement || this.transitioning || this.isSilentOrUnlocking(el)) return;
      if (!el.paused) return;
      if (!this.userPaused && this.playAttemptInFlightForLoadId === this.loadId && !el.ended) {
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
        (el.ended ||
          (!this.userPaused &&
            this.playAttemptInFlightForLoadId !== this.loadId &&
            this.hasPlayedForLoadId === this.loadId &&
            this.pendingSeekSec === null &&
            el.readyState >= 2 &&
            dur > 1 &&
            pos >= dur - 0.35))
      ) {
        this.dispatchEnded(this.loadId);
        return;
      }
      this.callbacks?.onBufferingChange(false);
      this.callbacks?.onPlayStateChange(false);
    });

    el.addEventListener('waiting', () => {
      if (el !== this.activeElement || this.transitioning || this.isSilentOrUnlocking(el)) return;
      this.callbacks?.onBufferingChange(true);
    });

    el.addEventListener('canplay', () => {
      if (el !== this.activeElement || this.isSilentOrUnlocking(el)) return;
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
      this.callbacks?.onBufferingChange(false);
    });

    el.addEventListener('ended', () => {
      if (el !== this.activeElement || this.isSilentOrUnlocking(el)) return;
      this.dispatchEnded(this.loadId);
    });

    el.addEventListener('error', () => {
      if (el !== this.activeElement || this.transitioning || this.isSilentOrUnlocking(el)) return;
      if (this.playAttemptInFlightForLoadId === this.loadId) {
        this.playAttemptInFlightForLoadId = -1;
      }
      const resumePos = this.getResumePositionSec();
      // If CORS-enabled audio fails on a remote stream, retry seamlessly via non-CORS fallback element
      if (
        isCorsEl &&
        !this.triedFallbackForCurrent &&
        this.currentTrack &&
        ['url', 'radio', 'plex', 'kodi', 'amazon', 'subsonic', 'playon'].includes(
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
        !this.triedResumeReload &&
        this.currentTrack &&
        !this.currentTrack.isLive &&
        this.lastResumeAt > 0 &&
        Date.now() - this.lastResumeAt < 20_000 &&
        this.callbacks?.onResumeRecoveryNeeded
      ) {
        this.triedResumeReload = true;
        this.callbacks.onResumeRecoveryNeeded(this.currentTrack, resumePos);
        return;
      }

      this.userPaused = true;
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

    const ctx = new AudioCtx();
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

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.82;

    // Chain: source -> filters -> gain -> analyser -> destination
    let prev: AudioNode = source;
    for (const f of filters) {
      prev.connect(f);
      prev = f;
    }
    prev.connect(gain);
    gain.connect(analyser);
    analyser.connect(ctx.destination);

    this.audioCtx = ctx;
    this.sourceNode = source;
    this.filterNodes = filters;
    this.gainNode = gain;
    this.analyserNode = analyser;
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

  private async switchToFallbackAndPlay(expectedLoadId?: number, preResolvedUrl?: string) {
    if (!this.currentTrack) return;
    if (expectedLoadId !== undefined && expectedLoadId !== this.loadId) return;

    const targetLoadId = expectedLoadId ?? this.loadId;
    const track = this.currentTrack;
    const url = preResolvedUrl ?? (this.resolvePlayableUrlSync(track) || (await this.resolvePlayableUrlAsync(track)));
    if (targetLoadId !== this.loadId || !url) return;

    this.unlockSeq.set(this.fallbackAudio, (this.unlockSeq.get(this.fallbackAudio) ?? 0) + 1);
    this.unlockingElements.delete(this.fallbackAudio);

    this.transitioning = true;
    try {
      this.corsAudio.pause();
      this.corsAudio.removeAttribute('src');
      this.corsAudio.load();
      this.activeElement = this.fallbackAudio;
      this.webAudioActive = false;
      this.callbacks?.onWebAudioModeChange(false);

      this.fallbackAudio.muted = this.muted;
      this.fallbackAudio.src = url;
      this.fallbackAudio.playbackRate = track.isLive ? 1 : this.playbackRate;
      this.fallbackAudio.loop = this.repeatOne && !track.isLive;
      this.applyVolume();
    } finally {
      this.transitioning = false;
    }

    this.userPaused = false;
    this.playAttemptInFlightForLoadId = targetLoadId;
    this.callbacks?.onBufferingChange(true);

    try {
      await this.fallbackAudio.play();
      if (this.playAttemptInFlightForLoadId === targetLoadId) {
        this.playAttemptInFlightForLoadId = -1;
      }
      this.fallbackUnlocked = true;
      if (targetLoadId === this.loadId) {
        this.startEndWatchdog();
      }
    } catch (err) {
      if (this.playAttemptInFlightForLoadId === targetLoadId) {
        this.playAttemptInFlightForLoadId = -1;
      }
      if (targetLoadId !== this.loadId) return;
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      if (isAbort) return;
      this.userPaused = true;
      this.stopEndWatchdog();
      this.callbacks?.onBufferingChange(false);
      this.callbacks?.onPlayStateChange(false);
      this.callbacks?.onError(
        `Le flux "${track.title}" est inaccessible ou bloqué par le serveur.`
      );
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
    this.unlockSeq.set(targetEl, (this.unlockSeq.get(targetEl) ?? 0) + 1);
    this.unlockingElements.delete(targetEl);

    this.transitioning = true;
    try {
      if (!this.unlockingElements.has(otherEl)) {
        otherEl.pause();
      }
      this.activeElement = targetEl;
      this.webAudioActive = usingWebAudio;
      this.callbacks?.onWebAudioModeChange(usingWebAudio);

      targetEl.muted = this.muted;
      targetEl.src = url;
      targetEl.playbackRate = track.isLive ? 1 : this.playbackRate;
      this.corsAudio.loop = this.repeatOne && !track.isLive;
      this.fallbackAudio.loop = this.repeatOne && !track.isLive;
      this.applyVolume();
    } finally {
      this.transitioning = false;
    }

    if (!autoPlay) {
      this.callbacks?.onBufferingChange(false);
      return;
    }

    this.userPaused = false;
    this.playAttemptInFlightForLoadId = myLoadId;
    this.callbacks?.onBufferingChange(true);
    this.startEndWatchdog();

    const playPromise = targetEl.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(() => {
          if (myLoadId !== this.loadId || targetEl !== this.activeElement) return;
          if (this.playAttemptInFlightForLoadId === myLoadId) {
            this.playAttemptInFlightForLoadId = -1;
          }
          if (targetEl === this.corsAudio) {
            this.corsUnlocked = true;
          } else {
            this.fallbackUnlocked = true;
          }
        })
        .catch((err) => {
          if (myLoadId !== this.loadId || targetEl !== this.activeElement) return;
          if (this.playAttemptInFlightForLoadId === myLoadId) {
            this.playAttemptInFlightForLoadId = -1;
          }
          const isAbort = err instanceof DOMException && err.name === 'AbortError';
          if (isAbort) return;

          if (targetEl === this.corsAudio && !this.triedFallbackForCurrent) {
            this.triedFallbackForCurrent = true;
            const resumePos = this.getResumePositionSec();
            if (resumePos > 0) this.pendingSeekSec = resumePos;
            void this.switchToFallbackAndPlay(myLoadId, url);
            return;
          }

          this.userPaused = true;
          this.stopEndWatchdog();
          this.callbacks?.onBufferingChange(false);
          this.callbacks?.onPlayStateChange(false);
        });
    }
  }

  private async resumeAudioContextWithTimeout(timeoutMs = 120): Promise<void> {
    if (!this.audioCtx || this.audioCtx.state === 'running') return;
    try {
      await Promise.race([
        this.audioCtx.resume(),
        new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
      ]);
    } catch {
      // Ignore AudioContext resume error/timeout
    }
  }

  public async loadAndPlay(track: Track, autoPlay = true, startTimeSec = 0) {
    const myLoadId = ++this.loadId;
    this.endedDispatchedForLoadId = -1;
    this.hasPlayedForLoadId = -1;
    this.playAttemptInFlightForLoadId = -1;
    this.currentTrack = track;
    this.triedFallbackForCurrent = false;
    this.triedResumeReload = false;
    this.lastPausedAt = 0;
    this.lastResumeAt = autoPlay ? Date.now() : 0;
    this.userPaused = !autoPlay;
    const safeStart =
      !track.isLive && Number.isFinite(startTimeSec) && startTimeSec > 0 ? startTimeSec : 0;
    this.lastKnownPositionSec = safeStart;
    this.pendingSeekSec = safeStart > 0 ? safeStart : null;

    let url = this.resolvePlayableUrlSync(track);
    if (url === null) {
      url = await this.resolvePlayableUrlAsync(track);
      if (myLoadId !== this.loadId) return;
    }

    if ((!url && track.sourceType !== 'library') || (track.needsRelink && !url)) {
      this.userPaused = true;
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
    const ctxSuspended = Boolean(this.audioCtx && this.audioCtx.state !== 'running');

    if (this.audioCtx && ctxSuspended) {
      if (isHidden) {
        await this.resumeAudioContextWithTimeout(120);
        if (myLoadId !== this.loadId) return;
      } else {
        void this.audioCtx.resume().catch(() => {});
      }
    }

    const canUseWebAudio =
      Boolean(this.audioCtx && this.sourceNode) &&
      (!isHidden || this.audioCtx?.state === 'running');

    if (canUseWebAudio) {
      this.startPlaybackOnElement(
        this.corsAudio,
        this.fallbackAudio,
        url,
        track,
        autoPlay,
        myLoadId,
        true
      );
    } else {
      // When screen is off and AudioContext is suspended, bypass WebAudio and use direct native <audio>
      // so audio output and subsequent track transitions keep playing reliably.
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

  public async playIfPaused(): Promise<boolean> {
    if (!this.currentTrack) return false;
    const track = this.currentTrack;
    if (!this.hasLoadedTrack(track.id)) return false;
    if (!this.activeElement.paused) return true;

    const pausedDurationMs = this.lastPausedAt > 0 ? Date.now() - this.lastPausedAt : 0;
    const isRemoteStream =
      !track.isOffline &&
      ['url', 'radio', 'plex', 'kodi', 'amazon', 'subsonic', 'playon'].includes(track.sourceType);

    if (
      this.activeElement.error ||
      this.activeElement.networkState === HTMLMediaElement.NETWORK_NO_SOURCE ||
      this.activeElement.readyState === 0 ||
      (isRemoteStream && !track.isLive && pausedDurationMs > 45_000 && this.activeElement.readyState < 2)
    ) {
      return false;
    }

    const attemptLoadId = this.loadId;
    const targetEl = this.activeElement;

    this.userPaused = false;
    this.lastResumeAt = Date.now();
    this.triedResumeReload = false;
    this.playAttemptInFlightForLoadId = attemptLoadId;
    this.callbacks?.onBufferingChange(true);

    const isHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    const ctxNeedsResume = Boolean(this.audioCtx && this.audioCtx.state !== 'running');
    if (targetEl === this.corsAudio && this.audioCtx && ctxNeedsResume) {
      void this.audioCtx.resume().catch(() => {});
      if (isHidden) {
        await this.resumeAudioContextWithTimeout(120);
        if (attemptLoadId !== this.loadId) return false;
        if (this.audioCtx.state !== 'running') {
          const resumePos = this.getResumePositionSec();
          if (resumePos > 0) this.pendingSeekSec = resumePos;
          this.triedFallbackForCurrent = true;
          await this.switchToFallbackAndPlay(attemptLoadId);
          return !this.activeElement.paused;
        }
      }
    }

    try {
      await targetEl.play();
      if (attemptLoadId !== this.loadId || targetEl !== this.activeElement) {
        return !this.activeElement.paused;
      }
      if (this.playAttemptInFlightForLoadId === attemptLoadId) {
        this.playAttemptInFlightForLoadId = -1;
      }
      if (targetEl === this.corsAudio) {
        this.corsUnlocked = true;
      } else {
        this.fallbackUnlocked = true;
      }
      this.startEndWatchdog();
      return true;
    } catch (err) {
      if (this.playAttemptInFlightForLoadId === attemptLoadId) {
        this.playAttemptInFlightForLoadId = -1;
      }
      if (attemptLoadId !== this.loadId || targetEl !== this.activeElement) {
        return !this.activeElement.paused;
      }
      const isAbort = err instanceof DOMException && err.name === 'AbortError';
      if (!isAbort && targetEl === this.corsAudio && !this.triedFallbackForCurrent && isRemoteStream) {
        this.triedFallbackForCurrent = true;
        const resumePos = this.getResumePositionSec();
        if (resumePos > 0) this.pendingSeekSec = resumePos;
        await this.switchToFallbackAndPlay(attemptLoadId);
        return !this.activeElement.paused;
      }
      this.userPaused = true;
      this.callbacks?.onBufferingChange(false);
      return false;
    }
  }

  public pause() {
    this.userPaused = true;
    this.lastPausedAt = Date.now();
    this.playAttemptInFlightForLoadId = -1;
    const loaded = this.hasLoadedTrack();
    if (!loaded) {
      this.loadId++;
    } else {
      if (this.activeElement.currentTime > 0) {
        this.lastKnownPositionSec = this.activeElement.currentTime;
      }
      this.activeElement.pause();
    }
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
    this.endedDispatchedForLoadId = -1;
    this.userPaused = false;
    this.pendingSeekSec = null;
    this.lastKnownPositionSec = 0;
    this.lastResumeAt = Date.now();
    if (this.activeElement && this.activeElement.src) {
      if (this.activeElement === this.corsAudio && this.audioCtx && this.audioCtx.state !== 'running') {
        await this.resumeAudioContextWithTimeout(120);
      }
      try {
        this.activeElement.currentTime = 0;
        await this.activeElement.play();
        this.startEndWatchdog();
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

    if (!this.unlockingElements.has(this.corsAudio)) {
      this.corsAudio.muted = this.muted;
    }
    if (!this.unlockingElements.has(this.fallbackAudio)) {
      this.fallbackAudio.muted = this.muted;
    }

    if (this.activeElement === this.corsAudio && this.gainNode) {
      this.corsAudio.volume = 1;
      this.gainNode.gain.value = effective;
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
    this.filterNodes.forEach((node, idx) => {
      if (this.eqBands[idx]) {
        node.gain.value = enabled ? this.eqBands[idx].gain : 0;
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
