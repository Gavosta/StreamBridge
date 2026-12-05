import { EqBand, EqPreset, Playlist, RadioStation, Track } from '../types/audio';

export const DEFAULT_TRACKS: Track[] = [];

export const DEFAULT_PLAYLISTS: Playlist[] = [];

export const FALLBACK_RADIO_DIRECTORY: RadioStation[] = [
  {
    stationuuid: 'dir-somafm-groovesalad',
    name: 'SomaFM Groove Salad',
    url_resolved: 'https://ice1.somafm.com/groovesalad-128-mp3',
    country: 'United States',
    tags: 'ambient, downtempo, chillout',
    codec: 'MP3',
    bitrate: 128,
  },
  {
    stationuuid: 'dir-somafm-defcon',
    name: 'SomaFM DEF CON Radio',
    url_resolved: 'https://ice1.somafm.com/defcon-128-mp3',
    country: 'United States',
    tags: 'electronic, ambient, techno',
    codec: 'MP3',
    bitrate: 128,
  },
  {
    stationuuid: 'dir-somafm-lush',
    name: 'SomaFM Lush',
    url_resolved: 'https://ice1.somafm.com/lush-128-mp3',
    country: 'United States',
    tags: 'electronic, vocal, mellow',
    codec: 'MP3',
    bitrate: 128,
  },
  {
    stationuuid: 'dir-somafm-deepspace',
    name: 'SomaFM Deep Space One',
    url_resolved: 'https://ice1.somafm.com/deepspaceone-128-mp3',
    country: 'United States',
    tags: 'space, ambient, drone',
    codec: 'MP3',
    bitrate: 128,
  },
  {
    stationuuid: 'dir-radioparadise-main',
    name: 'Radio Paradise Main Mix',
    url_resolved: 'https://stream.radioparadise.com/mp3-128',
    country: 'United States',
    tags: 'eclectic, indie, rock',
    codec: 'MP3',
    bitrate: 128,
  },
  {
    stationuuid: 'dir-fip-paris',
    name: 'FIP Radio France',
    url_resolved: 'https://icecast.radiofrance.fr/fip-midfi.mp3',
    country: 'France',
    tags: 'jazz, eclectic, world',
    codec: 'MP3',
    bitrate: 128,
  },
  {
    stationuuid: 'dir-kexp',
    name: 'KEXP 90.3 FM Seattle',
    url_resolved: 'https://kexp-mp3-128.streamguys1.com/kexp128.mp3',
    country: 'United States',
    tags: 'indie, alternative, live',
    codec: 'MP3',
    bitrate: 128,
  },
  {
    stationuuid: 'dir-nightride-fm',
    name: 'Nightride FM',
    url_resolved: 'https://stream.nightride.fm/nightride.mp3',
    country: 'International',
    tags: 'synthwave, retrowave, electronic',
    codec: 'MP3',
    bitrate: 192,
  },
];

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
