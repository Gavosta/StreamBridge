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
  serverTracks.sort((a, b) => {
    const aHasServerDate = a.addedAtFromServer === true ? 1 : 0;
    const bHasServerDate = b.addedAtFromServer === true ? 1 : 0;
    if (bHasServerDate !== aHasServerDate) {
      return bHasServerDate - aHasServerDate;
    }
    const diff = (b.addedAt || 0) - (a.addedAt || 0);
    if (diff !== 0) return diff;
    return (a.title || '').localeCompare(b.title || '');
  });
  return limit > 0 ? serverTracks.slice(0, limit) : serverTracks;
}
