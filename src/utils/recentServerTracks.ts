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

  // Track which servers provide explicit server timestamps, and detect tracks
  // synced in a later batch than a dateless server's initial bulk import.
  const serverHasExplicitDate = new Set<string>();
  const serverMinTs = new Map<string, number>();
  const serverMaxTs = new Map<string, number>();
  for (const tr of serverTracks) {
    const serverKey = tr.serverId || tr.sourceType;
    const ts = tr.addedAt || 0;
    if (tr.addedAtFromServer === true && ts > 0) {
      serverHasExplicitDate.add(serverKey);
    }
    if (ts > 0) {
      const prevMin = serverMinTs.get(serverKey);
      const prevMax = serverMaxTs.get(serverKey);
      if (prevMin === undefined || ts < prevMin) serverMinTs.set(serverKey, ts);
      if (prevMax === undefined || ts > prevMax) serverMaxTs.set(serverKey, ts);
    }
  }

  const NEW_BATCH_THRESHOLD_MS = 60_000;
  const isEffectivelyDated = (tr: Track): boolean => {
    if (tr.addedAtFromServer === true && (tr.addedAt || 0) > 0) return true;
    const serverKey = tr.serverId || tr.sourceType;
    if (serverHasExplicitDate.has(serverKey)) return false;
    const minTs = serverMinTs.get(serverKey);
    const maxTs = serverMaxTs.get(serverKey);
    const ts = tr.addedAt || 0;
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
    const diff = (b.addedAt || 0) - (a.addedAt || 0);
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
