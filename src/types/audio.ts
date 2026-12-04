export type AudioSourceType = 'library' | 'local' | 'url' | 'radio';

export type RepeatMode = 'off' | 'all' | 'one';

export type NavSection = 'library' | 'sources' | 'playlists' | 'radio' | 'equalizer';

export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number; // seconds, 0 for live streams
  sourceType: AudioSourceType;
  streamUrl: string;
  artworkUrl?: string;
  format?: string;
  bitrate?: string;
  genre?: string;
  addedAt: number;
  isLive?: boolean;
  fileSize?: number;
  synthPreset?: 'drift' | 'nordic' | 'session' | 'pulse';
  needsRelink?: boolean;
}

export interface Playlist {
  id: string;
  name: string;
  description: string;
  trackIds: string[];
  createdAt: number;
  updatedAt: number;
}

export interface EqBand {
  frequency: number;
  label: string;
  type: BiquadFilterType;
  gain: number; // -12 to +12 dB
}

export interface EqPreset {
  id: string;
  name: string;
  gains: [number, number, number, number, number];
}

export interface RadioStation {
  stationuuid: string;
  name: string;
  url_resolved: string;
  country: string;
  tags: string;
  codec: string;
  bitrate: number;
  favicon?: string;
}

export interface ToastMessage {
  id: string;
  text: string;
  tone: 'info' | 'success' | 'error';
}
