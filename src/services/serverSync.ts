import { AudioBitrate, AudioQualityFormat, Playlist, Track } from '../types/audio';

export interface PlexPinSession {
  id: number;
  code: string;
  clientId: string;
  authUrl: string;
}

export interface PlexResource {
  name: string;
  machineId: string;
  accessToken: string;
  connections: Array<{
    uri: string;
    local: boolean;
    relay: boolean;
    protocol: string;
  }>;
}

export interface ServerSyncResult {
  connectionId?: string;
  serverName: string;
  playlists: Playlist[];
  tracks: Track[];
}

export async function createPlexPin(clientId?: string): Promise<PlexPinSession> {
  const res = await fetch('/api/plex/pin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Erreur PIN Plex');
  return data as PlexPinSession;
}

export async function pollPlexPin(
  id: number,
  clientId: string,
  code: string
): Promise<{ authorized: boolean; authToken: string | null }> {
  const res = await fetch(
    `/api/plex/pin/${id}?clientId=${encodeURIComponent(clientId)}&code=${encodeURIComponent(code)}`
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Erreur vérification Plex');
  return data;
}

export async function fetchPlexResources(
  authToken: string,
  clientId: string
): Promise<PlexResource[]> {
  const res = await fetch('/api/plex/resources', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ authToken, clientId }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Erreur serveurs Plex');
  return (data.servers || []) as PlexResource[];
}

function hydratePlaylists(
  rawPlaylists: Array<{ id: string; name: string; description: string; trackIds: string[] }>,
  provider: Track['sourceType'],
  serverId: string
): Playlist[] {
  const now = Date.now();
  return rawPlaylists.map((p) => ({
    id: p.id,
    name: p.name,
    description: p.description,
    trackIds: p.trackIds,
    createdAt: now,
    updatedAt: now,
    sourceProvider: provider,
    serverId,
  }));
}

export async function syncPlexServer(params: {
  serverUrl: string;
  authToken: string;
  clientId: string;
  preferredFormat: AudioQualityFormat;
  preferredBitrate: AudioBitrate;
  connectionMode: 'proxy' | 'browser';
}): Promise<ServerSyncResult> {
  if (params.connectionMode === 'browser') {
    const cleanBase = params.serverUrl.trim().replace(/\/$/, '');
    const headers = {
      Accept: 'application/json',
      'X-Plex-Token': params.authToken,
      'X-Plex-Client-Identifier': params.clientId,
    };
    const plRes = await fetch(`${cleanBase}/playlists?playlistType=audio`, { headers });
    if (!plRes.ok) throw new Error(`Plex LAN HTTP ${plRes.status}`);
    const plJson = await plRes.json();
    const rawPl = plJson.MediaContainer?.Metadata || [];
    const tracks: Track[] = [];
    const playlists: Playlist[] = [];
    const serverId = `plex-direct-${Date.now()}`;

    for (const pl of rawPl.slice(0, 10)) {
      const itemsRes = await fetch(`${cleanBase}/playlists/${pl.ratingKey}/items`, { headers });
      if (!itemsRes.ok) continue;
      const itemsJson = await itemsRes.json();
      const ids: string[] = [];
      for (const item of itemsJson.MediaContainer?.Metadata || []) {
        const part = item.Media?.[0]?.Part?.[0];
        if (!part?.key) continue;
        const tid = `plex-lan-${item.ratingKey}`;
        tracks.push({
          id: tid,
          title: item.title || 'Piste Plex',
          artist: item.grandparentTitle || item.originalTitle || 'Artiste Plex',
          album: item.parentTitle || 'Plex Music',
          duration: item.duration ? Math.round(item.duration / 1000) : 0,
          sourceType: 'plex',
          streamUrl: `${cleanBase}${part.key}?X-Plex-Token=${encodeURIComponent(params.authToken)}`,
          artworkUrl: item.thumb
            ? `${cleanBase}${item.thumb}?X-Plex-Token=${encodeURIComponent(params.authToken)}`
            : undefined,
          format: params.preferredFormat.toUpperCase(),
          bitrate: `${params.preferredBitrate} kbps`,
          genre: 'Plex LAN',
          addedAt: Date.now(),
          serverName: 'Plex (Navigateur)',
          serverId,
        });
        ids.push(tid);
      }
      playlists.push({
        id: `pl-plex-lan-${pl.ratingKey}`,
        name: pl.title,
        description: `Playlist Plex (${ids.length} titres)`,
        trackIds: ids,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        sourceProvider: 'plex',
        serverId,
      });
    }

    return {
      serverName: plJson.MediaContainer?.friendlyName || 'Plex LAN',
      playlists,
      tracks,
    };
  }

  const res = await fetch('/api/plex/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Erreur synchronisation Plex');
  const serverId = data.connectionId || `plex-${Date.now()}`;
  return {
    connectionId: data.connectionId,
    serverName: data.serverName,
    playlists: hydratePlaylists(data.playlists || [], 'plex', serverId),
    tracks: (data.tracks || []).map((t: Track) => ({ ...t, serverId })),
  };
}

export async function syncKodiServer(params: {
  serverUrl: string;
  username?: string;
  password?: string;
  preferredFormat: AudioQualityFormat;
  preferredBitrate: AudioBitrate;
  connectionMode: 'proxy' | 'browser';
}): Promise<ServerSyncResult> {
  if (params.connectionMode === 'browser') {
    const cleanBase = params.serverUrl.trim().replace(/\/$/, '');
    const rpcUrl = cleanBase.endsWith('/jsonrpc') ? cleanBase : `${cleanBase}/jsonrpc`;
    const rootBase = cleanBase.replace(/\/jsonrpc$/, '');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (params.username || params.password) {
      headers.Authorization = `Basic ${btoa(`${params.username || ''}:${params.password || ''}`)}`;
    }
    const res = await fetch(rpcUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        jsonrpc: '2.0',
        method: 'AudioLibrary.GetSongs',
        params: {
          properties: ['title', 'artist', 'album', 'duration', 'file', 'genre'],
          limits: { start: 0, end: 100 },
        },
        id: 1,
      }),
    });
    if (!res.ok) throw new Error(`Kodi HTTP ${res.status}`);
    const data = await res.json();
    const serverId = `kodi-lan-${Date.now()}`;
    const tracks: Track[] = (data.result?.songs || [])
      .filter((s: { file?: string }) => Boolean(s.file))
      .map((s: { songid: number; title?: string; label?: string; artist?: string[]; album?: string; duration?: number; file: string; genre?: string[] }) => ({
        id: `kodi-lan-${s.songid}`,
        title: s.title || s.label || 'Piste Kodi',
        artist: s.artist?.join(', ') || 'Artiste Kodi',
        album: s.album || 'Kodi AudioLibrary',
        duration: s.duration || 0,
        sourceType: 'kodi',
        streamUrl: `${rootBase}/vfs/${encodeURIComponent(s.file)}`,
        format: params.preferredFormat.toUpperCase(),
        bitrate: `${params.preferredBitrate} kbps`,
        genre: s.genre?.[0] || 'Kodi',
        addedAt: Date.now(),
        serverName: 'Kodi (Navigateur)',
        serverId,
      }));

    return {
      serverName: 'Kodi (Navigateur)',
      playlists:
        tracks.length > 0
          ? [
              {
                id: `pl-kodi-lan-${Date.now()}`,
                name: `Kodi · Bibliothèque (${tracks.length})`,
                description: 'Synchronisé directement via navigateur',
                trackIds: tracks.map((t) => t.id),
                createdAt: Date.now(),
                updatedAt: Date.now(),
                sourceProvider: 'kodi',
                serverId,
              },
            ]
          : [],
      tracks,
    };
  }

  const res = await fetch('/api/kodi/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Erreur synchronisation Kodi');
  const serverId = data.connectionId || `kodi-${Date.now()}`;
  return {
    connectionId: data.connectionId,
    serverName: data.serverName,
    playlists: hydratePlaylists(data.playlists || [], 'kodi', serverId),
    tracks: (data.tracks || []).map((t: Track) => ({
      ...t,
      bitrate: t.bitrate || `${params.preferredBitrate} kbps`,
      serverId,
    })),
  };
}

export async function syncSubsonicServer(params: {
  serverUrl: string;
  username: string;
  password: string;
  preferredFormat: AudioQualityFormat;
  preferredBitrate: AudioBitrate;
}): Promise<ServerSyncResult> {
  const res = await fetch('/api/subsonic/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Erreur synchronisation Subsonic');
  const serverId = data.connectionId || `sub-${Date.now()}`;
  return {
    connectionId: data.connectionId,
    serverName: data.serverName,
    playlists: hydratePlaylists(data.playlists || [], 'subsonic', serverId),
    tracks: (data.tracks || []).map((t: Track) => ({
      ...t,
      bitrate: t.bitrate || `${params.preferredBitrate} kbps`,
      serverId,
    })),
  };
}

export async function getAmazonAuthConfig(): Promise<{
  configured: boolean;
  authUrl: string | null;
  webPlayerUrl: string;
  callbackUrl: string;
}> {
  const res = await fetch('/api/amazon/auth-url');
  return res.json();
}

export async function syncAmazonBridgeServer(params: {
  serverUrl: string;
  token?: string;
  preferredFormat: AudioQualityFormat;
  preferredBitrate: AudioBitrate;
}): Promise<ServerSyncResult> {
  const res = await fetch('/api/amazon/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Erreur synchronisation Amazon Music');
  const serverId = data.connectionId || `amz-${Date.now()}`;
  return {
    connectionId: data.connectionId,
    serverName: data.serverName,
    playlists: hydratePlaylists(data.playlists || [], 'amazon', serverId),
    tracks: (data.tracks || []).map((t: Track) => ({
      ...t,
      format: (t.format || params.preferredFormat).toUpperCase(),
      bitrate: t.bitrate || `${params.preferredBitrate} kbps`,
      serverId,
    })),
  };
}

export function parseM3uPlaylistText(
  content: string,
  playlistName: string,
  provider: Track['sourceType'] = 'amazon',
  preferredFormat: AudioQualityFormat = 'mp3',
  preferredBitrate: AudioBitrate = 320
): ServerSyncResult {
  const lines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const tracks: Track[] = [];
  let pendingTitle = '';
  let pendingArtist = '';
  let pendingDuration = 0;

  for (const line of lines) {
    if (line.startsWith('#EXTINF:')) {
      const rest = line.slice(8);
      const commaIdx = rest.indexOf(',');
      if (commaIdx > -1) {
        const dur = Number(rest.slice(0, commaIdx).split(' ')[0]);
        pendingDuration = Number.isFinite(dur) && dur > 0 ? Math.round(dur) : 0;
        const label = rest.slice(commaIdx + 1).trim();
        const split = label.split(' - ');
        if (split.length >= 2) {
          pendingArtist = split[0].trim();
          pendingTitle = split.slice(1).join(' - ').trim();
        } else {
          pendingTitle = label;
          pendingArtist = provider === 'amazon' ? 'Amazon Music' : 'Playlist Import';
        }
      }
    } else if (/^https?:\/\//i.test(line)) {
      const id = `${provider}-m3u-${Date.now()}-${tracks.length}`;
      tracks.push({
        id,
        title: pendingTitle || `Piste ${tracks.length + 1}`,
        artist: pendingArtist || 'Amazon Music',
        album: playlistName || 'Playlist Importée',
        duration: pendingDuration,
        sourceType: provider,
        streamUrl: line,
        format: preferredFormat.toUpperCase(),
        bitrate: `${preferredBitrate} kbps`,
        genre: provider === 'amazon' ? 'Amazon Music' : 'M3U Playlist',
        addedAt: Date.now(),
        serverName: provider === 'amazon' ? 'Amazon Music' : 'Playlist M3U',
      });
      pendingTitle = '';
      pendingArtist = '';
      pendingDuration = 0;
    }
  }

  const serverId = `${provider}-import-${Date.now()}`;
  return {
    serverName: provider === 'amazon' ? 'Amazon Music (Playlist)' : 'Import M3U',
    playlists: [
      {
        id: `pl-${serverId}`,
        name: playlistName || 'Playlist Amazon Music',
        description: `Synchronisée (${tracks.length} titres · ${preferredFormat.toUpperCase()} ${preferredBitrate} kbps)`,
        trackIds: tracks.map((t) => t.id),
        createdAt: Date.now(),
        updatedAt: Date.now(),
        sourceProvider: provider,
        serverId,
      },
    ],
    tracks: tracks.map((t) => ({ ...t, serverId })),
  };
}

export function parsePlaylistFile(
  content: string,
  filename: string,
  preferredFormat: AudioQualityFormat = 'mp3',
  preferredBitrate: AudioBitrate = 320
): ServerSyncResult {
  const cleanName = filename.replace(/\.(m3u8?|pls|json)$/i, '').trim() || 'Playlist Importée';
  const ext = filename.split('.').pop()?.toLowerCase() || '';

  // 1. StreamBridge JSON export format
  if (ext === 'json' || content.trim().startsWith('{') || content.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(content) as
        | { name?: string; description?: string; tracks?: Partial<Track>[] }
        | Partial<Track>[];
      const list = Array.isArray(parsed) ? parsed : parsed.tracks || [];
      const plName = (!Array.isArray(parsed) && parsed.name) || cleanName;
      const tracks: Track[] = list
        .filter((t) => Boolean(t.title || t.streamUrl))
        .map((t, idx) => ({
          id: `imp-${Date.now()}-${idx}`,
          title: t.title || `Titre ${idx + 1}`,
          artist: t.artist || 'Artiste inconnu',
          album: t.album || plName,
          duration: Number(t.duration) || 0,
          sourceType: t.sourceType || 'url',
          streamUrl: t.streamUrl || '',
          artworkUrl: t.artworkUrl,
          format: (t.format || preferredFormat).toUpperCase(),
          bitrate: t.bitrate || `${preferredBitrate} kbps`,
          genre: t.genre || 'Playlist Importée',
          year: t.year,
          lyrics: t.lyrics,
          addedAt: Date.now(),
          externalId: t.externalId,
          serverName: t.serverName || 'Import JSON',
        }));

      const serverId = `import-json-${Date.now()}`;
      return {
        serverName: 'Import JSON',
        playlists: [
          {
            id: `pl-${serverId}`,
            name: plName,
            description:
              (!Array.isArray(parsed) && parsed.description) ||
              `Importée (${tracks.length} titres)`,
            trackIds: tracks.map((t) => t.id),
            createdAt: Date.now(),
            updatedAt: Date.now(),
          },
        ],
        tracks,
      };
    } catch {
      // Fall through to PLS / M3U
    }
  }

  // 2. PLS playlist format
  if (ext === 'pls' || /\[playlist\]/i.test(content)) {
    const lines = content.split(/\r?\n/);
    const files = new Map<string, string>();
    const titles = new Map<string, string>();
    const lengths = new Map<string, number>();

    for (const line of lines) {
      const fileM = line.match(/^File(\d+)=(.+)$/i);
      if (fileM) files.set(fileM[1], fileM[2].trim());
      const titleM = line.match(/^Title(\d+)=(.+)$/i);
      if (titleM) titles.set(titleM[1], titleM[2].trim());
      const lenM = line.match(/^Length(\d+)=(-?\d+)$/i);
      if (lenM) lengths.set(lenM[1], Math.max(0, Number(lenM[2]) || 0));
    }

    const tracks: Track[] = [];
    for (const [idx, url] of files.entries()) {
      if (!/^https?:\/\//i.test(url)) continue;
      const rawTitle = titles.get(idx) || `Piste ${idx}`;
      const parts = rawTitle.split(' - ');
      tracks.push({
        id: `pls-${Date.now()}-${idx}`,
        title: parts.length >= 2 ? parts.slice(1).join(' - ').trim() : rawTitle,
        artist: parts.length >= 2 ? parts[0].trim() : 'Playlist PLS',
        album: cleanName,
        duration: lengths.get(idx) || 0,
        sourceType: 'url',
        streamUrl: url,
        format: preferredFormat.toUpperCase(),
        bitrate: `${preferredBitrate} kbps`,
        genre: 'PLS Playlist',
        addedAt: Date.now(),
      });
    }

    return {
      serverName: 'Import PLS',
      playlists: [
        {
          id: `pl-pls-${Date.now()}`,
          name: cleanName,
          description: `Playlist PLS (${tracks.length} titres)`,
          trackIds: tracks.map((t) => t.id),
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
      ],
      tracks,
    };
  }

  // 3. M3U / M3U8 playlist format
  return parseM3uPlaylistText(content, cleanName, 'url', preferredFormat, preferredBitrate);
}

export function serializePlaylistToM3u8(playlist: Playlist, tracks: Track[]): string {
  const lines = ['#EXTM3U', `#PLAYLIST:${playlist.name}`];
  for (const tr of tracks) {
    const dur = tr.duration > 0 ? Math.round(tr.duration) : -1;
    lines.push(`#EXTINF:${dur},${tr.artist} - ${tr.title}`);
    if (tr.streamUrl) {
      lines.push(tr.streamUrl);
    }
  }
  return lines.join('\n');
}

export function serializePlaylistToJson(playlist: Playlist, tracks: Track[]): string {
  return JSON.stringify(
    {
      name: playlist.name,
      description: playlist.description,
      exportedAt: new Date().toISOString(),
      tracks: tracks.map((t) => ({
        title: t.title,
        artist: t.artist,
        album: t.album,
        duration: t.duration,
        sourceType: t.sourceType,
        streamUrl: t.streamUrl,
        artworkUrl: t.artworkUrl,
        format: t.format,
        bitrate: t.bitrate,
        genre: t.genre,
        year: t.year,
        lyrics: t.lyrics,
        externalId: t.externalId,
      })),
    },
    null,
    2
  );
}

export function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function pushPlaylistToServer(params: {
  connectionId: string;
  playlistName: string;
  tracks: Track[];
}): Promise<{ ok: boolean; pushedCount: number; message: string }> {
  const res = await fetch('/api/servers/export-playlist', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      connectionId: params.connectionId,
      playlistName: params.playlistName,
      tracks: params.tracks.map((t) => ({
        title: t.title,
        artist: t.artist,
        album: t.album,
        externalId: t.externalId,
        streamUrl: t.streamUrl,
      })),
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Échec de l’export vers le serveur.');
  }
  return data as { ok: boolean; pushedCount: number; message: string };
}
