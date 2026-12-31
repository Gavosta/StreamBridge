# StreamBridge

A multi-source music player built with React, TypeScript, Vite, Tailwind CSS, and the Web Audio API.

## Features

- **Unified Multi-Source Library**: Play built-in synthesized studio WAV tracks, local device audio files (MP3, WAV, FLAC, M4A, OGG), direct HTTP/HTTPS audio stream URLs, and live internet radio broadcasts in one interface.
- **Cross-Source Playlists & Queue**: Organize tracks from any audio source into custom playlists, favorite tracks, and an interactive Up Next playback queue with shuffle and repeat modes.
- **5-Band Web Audio Equalizer & Spectrum Visualizer**: Real-time FFT frequency spectrum display, shelving/peaking EQ bands (60 Hz, 230 Hz, 910 Hz, 3.6 kHz, 14 kHz) with presets, playback speed control, and a sleep timer.
- **Live Radio Directory**: Searchable HTTPS internet radio directory powered by Radio Browser with curated fallback stations.

## PlayOn integration

Open **Add source → PlayOn** and enter the public HTTPS address configured in PlayOn plus the
one-time integration key generated in PlayOn Admin → **StreamBridge**. Sync imports PlayOn's
server-hosted music catalog and shared playlists; playback is proxied through StreamBridge, so
the audio files stay on the PlayOn host. Playlists can be sent back to PlayOn from the playlist
transfer screen. Files imported only into a device-local StreamBridge library are not copied to
PlayOn and are not available to the PlayOn host.

## Development

```bash
npm install
npm run dev
```

The development server runs on `http://0.0.0.0:4178` (override with `PORT=<port>` or `--port <port>`).
