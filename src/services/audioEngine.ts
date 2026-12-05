import { DEFAULT_EQ_BANDS } from '../data/defaultCatalog';
import { EqBand, Track } from '../types/audio';
import { getSynthTrackBlobUrl } from '../utils/synthTracks';
import { getOfflineBlobUrl } from './offlineStore';

export interface AudioEngineCallbacks {
  onTimeUpdate: (currentTime: number, duration: number) => void;
  onPlayStateChange: (isPlaying: boolean) => void;
  onBufferingChange: (isBuffering: boolean) => void;
  onEnded: () => void;
  onError: (message: string) => void;
  onWebAudioModeChange: (eqActive: boolean) => void;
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

  constructor() {
    this.corsAudio = new Audio();
    this.corsAudio.crossOrigin = 'anonymous';
    this.corsAudio.preload = 'metadata';

    this.fallbackAudio = new Audio();
    this.fallbackAudio.preload = 'metadata';

    this.activeElement = this.corsAudio;
    this.bindEvents(this.corsAudio, true);
    this.bindEvents(this.fallbackAudio, false);
  }

  public setCallbacks(callbacks: AudioEngineCallbacks) {
    this.callbacks = callbacks;
  }

  private bindEvents(el: HTMLAudioElement, isCorsEl: boolean) {
    el.addEventListener('timeupdate', () => {
      if (el !== this.activeElement) return;
      const dur = Number.isFinite(el.duration) ? el.duration : 0;
      this.callbacks?.onTimeUpdate(el.currentTime || 0, dur);
    });

    el.addEventListener('loadedmetadata', () => {
      if (el !== this.activeElement) return;
      const dur = Number.isFinite(el.duration) ? el.duration : 0;
      this.callbacks?.onTimeUpdate(el.currentTime || 0, dur);
    });

    el.addEventListener('playing', () => {
      if (el !== this.activeElement) return;
      this.callbacks?.onBufferingChange(false);
      this.callbacks?.onPlayStateChange(true);
    });

    el.addEventListener('pause', () => {
      if (el !== this.activeElement) return;
      this.callbacks?.onPlayStateChange(false);
    });

    el.addEventListener('waiting', () => {
      if (el !== this.activeElement) return;
      this.callbacks?.onBufferingChange(true);
    });

    el.addEventListener('canplay', () => {
      if (el !== this.activeElement) return;
      this.callbacks?.onBufferingChange(false);
    });

    el.addEventListener('ended', () => {
      if (el !== this.activeElement) return;
      this.callbacks?.onPlayStateChange(false);
      this.callbacks?.onEnded();
    });

    el.addEventListener('error', () => {
      if (el !== this.activeElement) return;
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
        void this.switchToFallbackAndPlay();
        return;
      }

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

  private async switchToFallbackAndPlay() {
    if (!this.currentTrack) return;
    const url = await this.resolvePlayableUrlAsync(this.currentTrack);
    this.corsAudio.pause();
    this.corsAudio.removeAttribute('src');

    this.activeElement = this.fallbackAudio;
    this.webAudioActive = false;
    this.callbacks?.onWebAudioModeChange(false);

    this.fallbackAudio.src = url;
    this.fallbackAudio.volume = this.muted ? 0 : this.volume;
    this.fallbackAudio.playbackRate = this.currentTrack.isLive ? 1 : this.playbackRate;
    try {
      await this.fallbackAudio.play();
    } catch {
      this.callbacks?.onBufferingChange(false);
      this.callbacks?.onPlayStateChange(false);
      this.callbacks?.onError(
        `Le flux "${this.currentTrack.title}" est inaccessible ou bloqué par le serveur.`
      );
    }
  }

  public async loadAndPlay(track: Track, autoPlay = true) {
    this.currentTrack = track;
    this.triedFallbackForCurrent = false;

    const url = await this.resolvePlayableUrlAsync(track);

    if ((!url && track.sourceType !== 'library') || (track.needsRelink && !url)) {
      this.callbacks?.onError(
        `"${track.title}" n'est pas en cache hors ligne. Réimportez le fichier ou resynchronisez.`
      );
      return;
    }

    // Stop both before loading new source
    this.corsAudio.pause();
    this.fallbackAudio.pause();

    // Use Web Audio graph on corsAudio first
    this.activeElement = this.corsAudio;
    this.initWebAudioIfNeeded();
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      try {
        await this.audioCtx.resume();
      } catch {
        // Ignore resume failure prior to gesture
      }
    }

    this.webAudioActive = Boolean(this.audioCtx && this.sourceNode);
    this.callbacks?.onWebAudioModeChange(this.webAudioActive);

    this.corsAudio.src = url;
    this.corsAudio.playbackRate = track.isLive ? 1 : this.playbackRate;
    this.corsAudio.loop = this.repeatOne && !track.isLive;
    this.fallbackAudio.loop = this.repeatOne && !track.isLive;
    this.applyVolume();

    if (autoPlay) {
      this.callbacks?.onBufferingChange(true);
      try {
        await this.corsAudio.play();
      } catch (err) {
        // If playback threw due to CORS or autoplay restriction, fallback element might be needed on network error
        if (err instanceof DOMException && err.name === 'NotAllowedError') {
          this.callbacks?.onBufferingChange(false);
          this.callbacks?.onPlayStateChange(false);
        }
      }
    }
  }

  public async togglePlay(): Promise<boolean> {
    if (!this.currentTrack) return false;
    if (this.activeElement.paused) {
      if (this.audioCtx && this.audioCtx.state === 'suspended') {
        await this.audioCtx.resume();
      }
      try {
        await this.activeElement.play();
        return true;
      } catch {
        return false;
      }
    } else {
      this.activeElement.pause();
      return false;
    }
  }

  public pause() {
    this.activeElement.pause();
  }

  public setRepeatOne(enabled: boolean) {
    this.repeatOne = enabled;
    this.corsAudio.loop = enabled;
    this.fallbackAudio.loop = enabled;
  }

  public async replayCurrent() {
    if (!this.currentTrack) return;
    if (this.activeElement && this.activeElement.src) {
      if (this.audioCtx && this.audioCtx.state === 'suspended') {
        try {
          await this.audioCtx.resume();
        } catch {
          // Ignore resume errors
        }
      }
      try {
        this.activeElement.currentTime = 0;
        await this.activeElement.play();
        return;
      } catch {
        // Fallback to full reload if direct replay fails
      }
    }
    await this.loadAndPlay(this.currentTrack, true);
  }

  public seek(seconds: number) {
    if (!this.currentTrack || this.currentTrack.isLive) return;
    if (Number.isFinite(seconds) && seconds >= 0) {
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
    ) => Promise<{ remove: () => Promise<void> }>;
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
            ) => Promise<{ remove: () => Promise<void> }>;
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
    if (!plugin?.addListener) return null;
    try {
      const handle = await plugin.addListener('volumeChanged', listener);
      return () => {
        void handle.remove();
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
      if (plugin) {
        void plugin.setVolume({ volume: this.volume, muted: this.muted }).catch(() => {});
      }
    }
  }

  public setMuted(muted: boolean, syncHardware = true) {
    this.muted = muted;
    this.applyVolume();
    if (syncHardware) {
      const plugin = this.getMediaVolumePlugin();
      if (plugin) {
        void plugin.setVolume({ volume: this.volume, muted: this.muted }).catch(() => {});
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
