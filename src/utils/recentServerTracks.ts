import { Track } from '../types/audio';

export const RECENT_SERVER_PLAYLIST_ID = 'recent-server';

const SERVER_SOURCE_TYPES = new Set<Track['sourceType']>([
  'plex',
  'kodi',
  'amazon',
  'subsonic',
  'playon',
]);

export function isServerAudioTrack(track: Track): boolean {
  if (!track || track.isLive) return false;
  return Boolean(track.serverId) || SERVER_SOURCE_TYPES.has(track.sourceType);
}

export function getRecentServerTracks(tracks: Track[], limit = 100): Track[] {
  const serverTracks = tracks.filter(isServerAudioTrack);
  const normalizeAddedAtMs = (raw?: number): number => {
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return 0;
    if (raw > 1e14) {
      let scaled = raw;
      while (scaled > 1e14) scaled /= 1000;
      return scaled;
    }
    return raw > 1e12 ? raw : raw * 1000;
  };

  // Compute min/max timestamps across undated tracks per server so that
  // tracks synced in a newer batch remain visible even if other tracks on the
  // same server have explicit server timestamps.
  const undatedMinTs = new Map<string, number>();
  const undatedMaxTs = new Map<string, number>();
  for (const tr of serverTracks) {
    const ts = normalizeAddedAtMs(tr.addedAt);
    if (tr.addedAtFromServer === true && ts > 0) continue;
    const serverKey = tr.serverId || tr.sourceType;
    if (ts > 0) {
      const prevMin = undatedMinTs.get(serverKey);
      const prevMax = undatedMaxTs.get(serverKey);
      if (prevMin === undefined || ts < prevMin) undatedMinTs.set(serverKey, ts);
      if (prevMax === undefined || ts > prevMax) undatedMaxTs.set(serverKey, ts);
    }
  }

  const NEW_BATCH_THRESHOLD_MS = 60_000;
  const isEffectivelyDated = (tr: Track): boolean => {
    const ts = normalizeAddedAtMs(tr.addedAt);
    if (tr.addedAtFromServer === true && ts > 0) return true;
    const serverKey = tr.serverId || tr.sourceType;
    const minTs = undatedMinTs.get(serverKey);
    const maxTs = undatedMaxTs.get(serverKey);
    return (
      minTs !== undefined &&
      maxTs !== undefined &&
      maxTs - minTs > NEW_BATCH_THRESHOLD_MS &&
      ts > minTs + NEW_BATCH_THRESHOLD_MS
    );
  };

  serverTracks.sort((a, b) => {
    const aHasServerDate = isEffectivelyDated(a) ? 1 : 0;
    const bHasServerDate = isEffectivelyDated(b) ? 1 : 0;
    if (bHasServerDate !== aHasServerDate) {
      return bHasServerDate - aHasServerDate;
    }
    const diff = normalizeAddedAtMs(b.addedAt) - normalizeAddedAtMs(a.addedAt);
    if (diff !== 0) return diff;
    return (a.title || '').localeCompare(b.title || '');
  });
  return limit > 0 ? serverTracks.slice(0, limit) : serverTracks;
}

const GENERIC_ALBUM_LABELS = new Set([
  '',
  'plex music',
  'kodi audiolibrary',
  'subsonic',
  'playon',
  'amazon music',
  'flux web',
  'appareil local',
  'radio live',
  'unknown album',
  'album inconnu',
]);

export interface RecentServerAlbumGroup {
  key: string;
  title: string;
  subtitle: string;
  coverTrack: Track;
  playTrack: Track;
  tracks: Track[];
}

export function getRecentServerAlbumGroups(
  tracks: Track[],
  limit = 20
): RecentServerAlbumGroup[] {
  const recentTracks = getRecentServerTracks(tracks, Math.max(limit * 30, 500));
  const groups: RecentServerAlbumGroup[] = [];
  const groupByKey = new Map<string, RecentServerAlbumGroup>();

  for (const tr of recentTracks) {
    const rawAlbum = tr.album?.trim() || '';
    const normAlbum = rawAlbum.toLowerCase();
    const hasRealAlbum = !GENERIC_ALBUM_LABELS.has(normAlbum);
    const rawArtist = tr.artist?.trim() || 'Artiste inconnu';
    const key = hasRealAlbum
      ? `${tr.serverId || tr.sourceType}::${normAlbum}::${rawArtist.toLowerCase()}`
      : `track::${tr.id}`;

    const existing = groupByKey.get(key);
    if (existing) {
      existing.tracks.push(tr);
      if (
        !existing.coverTrack.artworkUrl &&
        !existing.coverTrack.hasCachedArtwork &&
        (tr.artworkUrl || tr.hasCachedArtwork)
      ) {
        existing.coverTrack = tr;
      }
      if (existing.tracks.length === 2 && hasRealAlbum) {
        existing.title = rawAlbum;
      }
      if (existing.tracks.length >= 2) {
        existing.subtitle = `${rawArtist} · ${existing.tracks.length} titres`;
      }
      continue;
    }

    if (limit > 0 && groups.length >= limit) {
      continue;
    }

    const group: RecentServerAlbumGroup = {
      key,
      title: tr.title,
      subtitle:
        hasRealAlbum && normAlbum !== (tr.title || '').trim().toLowerCase()
          ? `${rawArtist} · ${rawAlbum}`
          : rawArtist,
      coverTrack: tr,
      playTrack: tr,
      tracks: [tr],
    };
    groupByKey.set(key, group);
    groups.push(group);
  }

  return groups;
}
