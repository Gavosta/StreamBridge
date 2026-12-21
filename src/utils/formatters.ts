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
      return 'Appareil local';
    case 'url':
      return 'Flux HTTP';
    case 'radio':
      return 'Radio Live';
    case 'plex':
      return 'Plex';
    case 'kodi':
      return 'Kodi';
    case 'amazon':
      return 'Amazon Music';
    case 'subsonic':
      return 'Subsonic';
    case 'playon':
      return 'PlayOn';
    default:
      return 'Audio';
  }
}

export function extractFilenameMeta(filename: string): {
  title: string;
  artist: string;
  format: string;
} {
  const safeName = typeof filename === 'string' ? filename : '';
  const lastDot = safeName.lastIndexOf('.');
  const ext = lastDot > -1 ? safeName.slice(lastDot + 1).toUpperCase() : 'MP3';
  const base = lastDot > -1 ? safeName.slice(0, lastDot) : safeName;
  const cleaned = base.replace(/_/g, ' ').trim();
  const dashSplit = cleaned.split(' - ');
  if (dashSplit.length >= 2) {
    return {
      artist: dashSplit[0].trim() || 'Artiste local',
      title: dashSplit.slice(1).join(' - ').trim() || cleaned,
      format: ext,
    };
  }
  return {
    artist: 'Appareil local',
    title: cleaned || 'Audio sans titre',
    format: ext,
  };
}

export function generateTrackGradient(seed: string): string {
  const safeSeed = typeof seed === 'string' ? seed : '';
  let hash = 0;
  for (let i = 0; i < safeSeed.length; i++) {
    hash = safeSeed.charCodeAt(i) + ((hash << 5) - hash);
  }
  const hue1 = Math.abs(hash % 24) + 84;
  const hue2 = Math.abs((hash >> 4) % 36) + 195;
  return `linear-gradient(135deg, hsl(${hue2}, 22%, 15%) 0%, hsl(${hue1}, 58%, 22%) 100%)`;
}

export function getTimeGreeting(): string {
  const hour = new Date().getHours();
  if (hour >= 18 || hour < 5) return 'Bonsoir';
  if (hour >= 12) return 'Bon après-midi';
  return 'Bonjour';
}

export function formatAddedDateTime(rawTimestamp?: number): string {
  if (typeof rawTimestamp !== 'number' || !Number.isFinite(rawTimestamp) || rawTimestamp <= 0) {
    return '';
  }
  let ms = rawTimestamp;
  if (ms > 1e14) {
    while (ms > 1e14) ms /= 1000;
  } else if (ms <= 1e12) {
    ms *= 1000;
  }
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return '';

  const now = new Date();
  const sameYear = date.getFullYear() === now.getFullYear();
  const datePart = date.toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
  const timePart = date.toLocaleTimeString('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return `${datePart} · ${timePart}`;
}

