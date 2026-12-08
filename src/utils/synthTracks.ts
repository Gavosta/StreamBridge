// Synthesizes genuine playable stereo WAV Blob URLs in-browser for built-in studio tracks.
// This ensures instant zero-latency playback, full seek scrubbing, and live Web Audio FFT visualization
// even without external network connectivity.

const synthBlobCache = new Map<string, string>();

type SynthPreset = 'drift' | 'nordic' | 'session' | 'pulse';

function writeWavString(view: DataView, offset: number, str: string) {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

export function getSynthTrackBlobUrl(preset: SynthPreset, durationSec = 28): string {
  const cacheKey = `${preset}-${durationSec}`;
  const cached = synthBlobCache.get(cacheKey);
  if (cached) return cached;

  const sampleRate = 48000;
  const numChannels = 2;
  const totalSamples = Math.floor(sampleRate * durationSec);
  const dataBytes = totalSamples * numChannels * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  // RIFF WAVE header
  writeWavString(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeWavString(view, 8, 'WAVE');
  writeWavString(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * 2, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true); // 16-bit
  writeWavString(view, 36, 'data');
  view.setUint32(40, dataBytes, true);

  // Harmonic progression frequencies per preset
  const progressions: Record<SynthPreset, number[][]> = {
    drift: [
      [130.81, 196.0, 246.94, 329.63], // Cmaj7
      [110.0, 164.81, 220.0, 261.63],  // Am7
      [87.31, 174.61, 220.0, 293.66],  // Fmaj9
      [98.0, 146.83, 196.0, 246.94],   // G6
    ],
    nordic: [
      [146.83, 220.0, 261.63, 349.23], // Dm7
      [116.54, 174.61, 233.08, 293.66], // Bbmaj7
      [98.0, 146.83, 220.0, 293.66],    // Gsus2
      [110.0, 164.81, 207.65, 329.63],  // Am(maj7)
    ],
    session: [
      [164.81, 246.94, 293.66, 392.0], // Em7
      [130.81, 196.0, 246.94, 329.63], // Cmaj7
      [110.0, 164.81, 196.0, 293.66],  // Am11
      [123.47, 185.0, 246.94, 329.63], // Bm7add11
    ],
    pulse: [
      [98.0, 196.0, 233.08, 293.66],   // Gm
      [77.78, 155.56, 233.08, 293.66], // EbMaj7
      [87.31, 174.61, 207.65, 261.63], // Fm7
      [73.42, 146.83, 220.0, 261.63],  // Dm7
    ],
  };

  const chords = progressions[preset];
  const barDuration = durationSec / chords.length;
  let writeOffset = 44;

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const chordIdx = Math.min(chords.length - 1, Math.floor(t / barDuration));
    const barT = t - chordIdx * barDuration;
    const chord = chords[chordIdx];

    // Smooth bar envelope + subtle global fade in/out for seamless looping
    const barEnv =
      Math.min(1, barT / 0.45) * Math.min(1, (barDuration - barT) / 0.65);
    const masterEnv =
      Math.min(1, t / 0.8) * Math.min(1, (durationSec - t) / 1.2);

    let left = 0;
    let right = 0;

    // Warm electric piano / analog pad voices
    for (let v = 0; v < chord.length; v++) {
      const freq = chord[v];
      const detune = preset === 'nordic' ? 0.4 : 0.22;
      const pan = (v / (chord.length - 1)) * 0.6 - 0.3;

      const osc1 = Math.sin(2 * Math.PI * freq * t);
      const osc2 = Math.sin(2 * Math.PI * (freq + detune) * t) * 0.5;
      const overtone = Math.sin(2 * Math.PI * (freq * 2) * t) * 0.14 * Math.exp(-barT * 0.55);

      const voice = (osc1 + osc2 + overtone) * 0.14 * barEnv;
      left += voice * (1 - pan);
      right += voice * (1 + pan);
    }

    // Gentle rhythmic pulse / sub-bass motif
    const beatPeriod = preset === 'pulse' ? 0.5 : 0.75;
    const beatPhase = (t % beatPeriod) / beatPeriod;
    const kickEnv = Math.exp(-beatPhase * 9);
    const subFreq = chord[0] * 0.5;
    const sub =
      Math.sin(2 * Math.PI * subFreq * t) *
      (preset === 'pulse' ? 0.24 : 0.16) *
      (0.45 + 0.55 * kickEnv);

    // Subtle arpeggiated bell motif
    const stepTime = preset === 'session' ? 0.375 : 0.5;
    const stepIdx = Math.floor(t / stepTime) % chord.length;
    const stepLocal = t % stepTime;
    const bellEnv = Math.exp(-stepLocal * 6.5) * 0.12;
    const bellFreq = chord[stepIdx] * 2;
    const bell = Math.sin(2 * Math.PI * bellFreq * t) * bellEnv;

    const lSample = Math.max(-0.92, Math.min(0.92, (left + sub + bell * 0.7) * masterEnv));
    const rSample = Math.max(-0.92, Math.min(0.92, (right + sub + bell * 1.1) * masterEnv));

    view.setInt16(writeOffset, Math.round(lSample * 32767), true);
    view.setInt16(writeOffset + 2, Math.round(rSample * 32767), true);
    writeOffset += 4;
  }

  const blob = new Blob([buffer], { type: 'audio/wav' });
  const url = URL.createObjectURL(blob);
  synthBlobCache.set(cacheKey, url);
  return url;
}
