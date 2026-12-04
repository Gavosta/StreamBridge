import { AudioSourceType } from '../types/audio';

export function formatDuration(seconds: number, isLive?: boolean): string {
  if (isLive) return 'LIVE';
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024 * 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatSourceLabel(sourceType: AudioSourceType): string {
  switch (sourceType) {
    case 'library':
      return 'Studio Audio';
    case 'local':
      return 'Local File';
    case 'url':
      return 'Stream URL';
    case 'radio':
      return 'Live Radio';
  }
}

export function extractFilenameMeta(filename: string): {
  title: string;
  artist: string;
  format: string;
} {
  const lastDot = filename.lastIndexOf('.');
  const ext = lastDot > -1 ? filename.slice(lastDot + 1).toUpperCase() : 'AUDIO';
  const base = lastDot > -1 ? filename.slice(0, lastDot) : filename;
  const cleaned = base.replace(/_/g, ' ').trim();
  const dashSplit = cleaned.split(' - ');
  if (dashSplit.length >= 2) {
    return {
      artist: dashSplit[0].trim() || 'Local Artist',
      title: dashSplit.slice(1).join(' - ').trim() || cleaned,
      format: ext,
    };
  }
  return {
    artist: 'Local Library',
    title: cleaned || 'Untitled Audio',
    format: ext,
  };
}

export function generateTrackGradient(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = seed.charCodeAt(i) + ((hash << 5) - hash);
  }
  const hue1 = Math.abs(hash % 35) + 22; // warm amber/slate spectrum
  const hue2 = Math.abs((hash >> 4) % 40) + 205; // deep slate/cobalt
  return `linear-gradient(135deg, hsl(${hue2}, 22%, 16%) 0%, hsl(${hue1}, 45%, 24%) 100%)`;
}
