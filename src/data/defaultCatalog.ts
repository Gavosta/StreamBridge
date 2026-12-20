import { EqBand, EqPreset, Playlist, Track } from '../types/audio';

export const DEFAULT_TRACKS: Track[] = [];

export const DEFAULT_PLAYLISTS: Playlist[] = [];

export const DEFAULT_EQ_BANDS: EqBand[] = [
  { frequency: 60, label: '60 Hz', type: 'lowshelf', gain: 0 },
  { frequency: 230, label: '230 Hz', type: 'peaking', gain: 0 },
  { frequency: 910, label: '910 Hz', type: 'peaking', gain: 0 },
  { frequency: 3600, label: '3.6 kHz', type: 'peaking', gain: 0 },
  { frequency: 14000, label: '14 kHz', type: 'highshelf', gain: 0 },
];

export const EQ_PRESETS: EqPreset[] = [
  { id: 'flat', name: 'Studio Neutre', gains: [0, 0, 0, 0, 0] },
  { id: 'warm', name: 'Analogique Chaud', gains: [3.5, 2.0, -0.5, -1.5, 1.0] },
  { id: 'bass', name: 'Basses Profondes', gains: [6.0, 3.5, 0, -1.0, 0.5] },
  { id: 'vocal', name: 'Présence Vocale', gains: [-2.0, 0, 3.5, 4.0, 1.5] },
  { id: 'electronic', name: 'Électronique', gains: [4.5, 1.5, -1.5, 2.5, 4.5] },
  { id: 'acoustic', name: 'Acoustique Claire', gains: [1.5, 1.0, 1.5, 2.5, 3.0] },
];
