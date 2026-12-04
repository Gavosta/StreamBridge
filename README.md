# StreamBridge

A multi-source music player built with React, TypeScript, Vite, Tailwind CSS, and the Web Audio API.

## Features

- **Unified Multi-Source Library**: Play built-in synthesized studio WAV tracks, local device audio files (MP3, WAV, FLAC, M4A, OGG), direct HTTP/HTTPS audio stream URLs, and live internet radio broadcasts in one interface.
- **Cross-Source Playlists & Queue**: Organize tracks from any audio source into custom playlists, favorite tracks, and an interactive Up Next playback queue with shuffle and repeat modes.
- **5-Band Web Audio Equalizer & Spectrum Visualizer**: Real-time FFT frequency spectrum display, shelving/peaking EQ bands (60 Hz, 230 Hz, 910 Hz, 3.6 kHz, 14 kHz) with presets, playback speed control, and a sleep timer.
- **Live Radio Directory**: Searchable HTTPS internet radio directory powered by Radio Browser with curated fallback stations.

## Development

```bash
npm install
npm run dev
```

The development server runs on `http://0.0.0.0:3000`.
