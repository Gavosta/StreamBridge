import { AudioBitrate, AudioQualityFormat, Playlist, Track } from '../types/audio';

export interface PlexPinSession {
  id: number;
  code: string;
  clientId: string;
  authUrl: string;
  strong?: boolean;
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

async function tryBackendJson<T = Record<string, unknown>>(
  url: string,
  init?: RequestInit
): Promise<{ available: boolean; ok: boolean; data?: T; error?: string }> {
  try {
    const res = await fetch(url, init);
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('application/json')) {
      return { available: false, ok: false };
    }
    const text = await res.text();
    const trimmed = text.trim();
    if (!trimmed || trimmed.startsWith('<')) {
      return { available: false, ok: false };
    }
    const data = JSON.parse(trimmed) as T & { error?: string };
    return {
      available: true,
      ok: res.ok,
      data,
      error: !res.ok ? data?.error || `HTTP ${res.status}` : undefined,
    };
  } catch {
    return { available: false, ok: false };
  }
}

export async function createPlexPin(
  clientId?: string,
  options?: { strong?: boolean }
): Promise<PlexPinSession> {
  const cid = clientId?.trim() || `streambridge-${crypto.randomUUID()}`;
  const strong = options?.strong !== false;
  const backend = await tryBackendJson<PlexPinSession>('/api/plex/pin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId: cid, strong }),
  });
  if (backend.available) {
    if (!backend.ok || !backend.data) throw new Error(backend.error || 'Erreur PIN Plex');
    return backend.data;
  }

  // Direct client-side Plex PIN OAuth (Android APK / static mode)
  const pinEndpoint = strong
    ? 'https://plex.tv/api/v2/pins?strong=true'
    : 'https://plex.tv/api/v2/pins';
  const pinRes = await fetch(pinEndpoint, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'X-Plex-Product': 'StreamBridge',
      'X-Plex-Version': '2.0.0',
      'X-Plex-Client-Identifier': cid,
      'X-Plex-Platform': 'Web',
      'X-Plex-Device': 'Browser',
    },
  });
  if (!pinRes.ok) {
    throw new Error(`Erreur PIN Plex (HTTP ${pinRes.status})`);
  }
  const pinData = (await pinRes.json()) as { id: number; code: string };
  const authUrl = strong
    ? (() => {
        const params = new URLSearchParams({
          clientID: cid,
          code: pinData.code,
          'context[device][product]': 'StreamBridge',
          'context[device][platform]': 'Web',
        });
        return `https://app.plex.tv/auth#?${params.toString()}`;
      })()
    : 'https://plex.tv/link';

  return {
    id: pinData.id,
    code: pinData.code,
    clientId: cid,
    authUrl,
    strong,
  };
}

export async function signInPlexWithCredentials(params: {
  login: string;
  password: string;
  verificationCode?: string;
  clientId?: string;
}): Promise<{ authToken: string; clientId: string; username: string }> {
  const cid = params.clientId?.trim() || `streambridge-${crypto.randomUUID()}`;
  const backend = await tryBackendJson<{
    authToken: string;
    clientId: string;
    username: string;
    requires2fa?: boolean;
  }>('/api/plex/signin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...params, clientId: cid }),
  });
  if (backend.available) {
    if (!backend.ok || !backend.data) {
      const err = new Error(backend.error || 'Connexion Plex refusée.');
      if (backend.data?.requires2fa) {
        (err as Error & { requires2fa?: boolean }).requires2fa = true;
      }
      throw err;
    }
    return backend.data;
  }

  // Direct client-side sign-in (Android APK / static mode)
  const form = new URLSearchParams({
    login: params.login.trim(),
    password: params.password,
  });
  if (params.verificationCode?.trim()) {
    form.set('verificationCode', params.verificationCode.trim());
  }

  const res = await fetch('https://plex.tv/api/v2/users/signin', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
      'X-Plex-Product': 'StreamBridge',
      'X-Plex-Version': '2.0.0',
      'X-Plex-Client-Identifier': cid,
      'X-Plex-Platform': 'Web',
      'X-Plex-Device': 'Browser',
    },
    body: form.toString(),
  });

  const text = await res.text();
  let payload: {
    authToken?: string;
    username?: string;
    email?: string;
    errors?: Array<{ code?: number; message?: string }>;
  } = {};
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    // Ignore non-JSON error
  }

  if (!res.ok || !payload.authToken) {
    const firstErr = payload.errors?.[0];
    if (firstErr?.code === 1029) {
      const err = new Error('Code de vérification à 2 facteurs (2FA) requis par votre compte Plex.');
      (err as Error & { requires2fa?: boolean }).requires2fa = true;
      throw err;
    }
    throw new Error(
      firstErr?.message ||
        'Identifiants Plex invalides ou compte lié uniquement à Google sans mot de passe Plex.'
    );
  }

  return {
    authToken: payload.authToken,
    clientId: cid,
    username: payload.username || payload.email || params.login.trim(),
  };
}

export async function pollPlexPin(
  id: number,
  clientId: string,
  code: string
): Promise<{ authorized: boolean; authToken: string | null }> {
  const backend = await tryBackendJson<{ authorized: boolean; authToken: string | null }>(
    `/api/plex/pin/${id}?clientId=${encodeURIComponent(clientId)}&code=${encodeURIComponent(code)}`
  );
  if (backend.available) {
    if (!backend.ok || !backend.data) throw new Error(backend.error || 'Erreur vérification Plex');
    return backend.data;
  }

  const url = new URL(`https://plex.tv/api/v2/pins/${encodeURIComponent(String(id))}`);
  if (code) url.searchParams.set('code', code);
  const res = await fetch(url.toString(), {
    headers: {
      Accept: 'application/json',
      'X-Plex-Client-Identifier': clientId,
    },
  });
  if (!res.ok) throw new Error(`Échec vérification Plex (HTTP ${res.status})`);
  const data = (await res.json()) as { authToken?: string | null };
  return {
    authorized: Boolean(data.authToken),
    authToken: data.authToken || null,
  };
}

export async function fetchPlexResources(
  authToken: string,
  clientId: string
): Promise<PlexResource[]> {
  const backend = await tryBackendJson<{ servers?: PlexResource[] }>('/api/plex/resources', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ authToken, clientId }),
  });
  if (backend.available) {
    if (!backend.ok || !backend.data) throw new Error(backend.error || 'Erreur serveurs Plex');
    return (backend.data.servers || []) as PlexResource[];
  }

  const res = await fetch('https://plex.tv/api/v2/resources?includeHttps=1&includeRelay=1', {
    headers: {
      Accept: 'application/json',
      'X-Plex-Token': authToken,
      'X-Plex-Client-Identifier': clientId,
    },
  });
  if (!res.ok) throw new Error(`Erreur serveurs Plex (HTTP ${res.status})`);
  const resources = (await res.json()) as Array<{
    name: string;
    clientIdentifier: string;
    provides: string;
    accessToken?: string;
    connections?: Array<{ uri: string; local: boolean; relay: boolean; protocol: string }>;
  }>;
  return resources
    .filter((r) => r.provides?.includes('server'))
    .map((srv) => ({
      name: srv.name,
      machineId: srv.clientIdentifier,
      accessToken: srv.accessToken || authToken,
      connections: (srv.connections || []).map((c) => ({
        uri: c.uri,
        local: c.local,
        relay: c.relay,
        protocol: c.protocol,
      })),
    }));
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

async function syncPlexDirect(params: {
  serverUrl: string;
  authToken: string;
  clientId: string;
  preferredFormat: AudioQualityFormat;
  preferredBitrate: AudioBitrate;
}): Promise<ServerSyncResult> {
  const cleanBase = params.serverUrl.trim().replace(/\/$/, '');
  const headers = {
    Accept: 'application/json',
    'X-Plex-Token': params.authToken,
    'X-Plex-Client-Identifier': params.clientId,
  };
  const plRes = await fetch(`${cleanBase}/playlists?playlistType=audio`, { headers });
  if (!plRes.ok) throw new Error(`Plex HTTP ${plRes.status}`);
  const plJson = await plRes.json();
  const rawPl = plJson.MediaContainer?.Metadata || [];
  const tracks: Track[] = [];
  const playlists: Playlist[] = [];
  const serverId = `plex-direct-${Date.now()}`;

  const mapItem = (item: {
    ratingKey: string;
    title?: string;
    grandparentTitle?: string;
    originalTitle?: string;
    parentTitle?: string;
    duration?: number;
    thumb?: string;
    Media?: Array<{ Part?: Array<{ key?: string }> }>;
  }) => {
    const part = item.Media?.[0]?.Part?.[0];
    if (!part?.key) return null;
    const tid = `plex-lan-${item.ratingKey}`;
    tracks.push({
      id: tid,
      externalId: String(item.ratingKey),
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
      genre: 'Plex',
      addedAt: Date.now(),
      serverName: 'Plex (Direct)',
      serverId,
    });
    return tid;
  };

  for (const pl of rawPl.slice(0, 12)) {
    const itemsRes = await fetch(`${cleanBase}/playlists/${pl.ratingKey}/items`, { headers });
    if (!itemsRes.ok) continue;
    const itemsJson = await itemsRes.json();
    const ids: string[] = [];
    for (const item of itemsJson.MediaContainer?.Metadata || []) {
      const tid = mapItem(item);
      if (tid) ids.push(tid);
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

  if (tracks.length === 0) {
    const sectionsRes = await fetch(`${cleanBase}/library/sections`, { headers });
    if (sectionsRes.ok) {
      const sectionsJson = await sectionsRes.json();
      const musicSection = (sectionsJson.MediaContainer?.Directory || []).find(
        (d: { type?: string }) => d.type === 'artist'
      );
      if (musicSection) {
        const tracksRes = await fetch(
          `${cleanBase}/library/sections/${encodeURIComponent(musicSection.key)}/all?type=10&X-Plex-Container-Start=0&X-Plex-Container-Size=60`,
          { headers }
        );
        if (tracksRes.ok) {
          const tracksJson = await tracksRes.json();
          const ids: string[] = [];
          for (const item of tracksJson.MediaContainer?.Metadata || []) {
            const tid = mapItem(item);
            if (tid) ids.push(tid);
          }
          if (ids.length > 0) {
            playlists.push({
              id: `pl-plex-lib-${musicSection.key}`,
              name: `Plex · ${musicSection.title}`,
              description: 'Bibliothèque musicale synchronisée depuis Plex',
              trackIds: ids,
              createdAt: Date.now(),
              updatedAt: Date.now(),
              sourceProvider: 'plex',
              serverId,
            });
          }
        }
      }
    }
  }

  return {
    serverName: plJson.MediaContainer?.friendlyName || 'Plex Direct',
    playlists,
    tracks,
  };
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
    return await syncPlexDirect(params);
  }

  const backend = await tryBackendJson<{
    connectionId?: string;
    serverName: string;
    playlists?: Array<{ id: string; name: string; description: string; trackIds: string[] }>;
    tracks?: Track[];
  }>('/api/plex/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!backend.available) {
    return await syncPlexDirect(params);
  }
  if (!backend.ok || !backend.data) {
    throw new Error(backend.error || 'Erreur synchronisation Plex');
  }
  const serverId = backend.data.connectionId || `plex-${Date.now()}`;
  return {
    connectionId: backend.data.connectionId,
    serverName: backend.data.serverName,
    playlists: hydratePlaylists(backend.data.playlists || [], 'plex', serverId),
    tracks: (backend.data.tracks || []).map((t: Track) => ({ ...t, serverId })),
  };
}

async function syncKodiDirect(params: {
  serverUrl: string;
  username?: string;
  password?: string;
  preferredFormat: AudioQualityFormat;
  preferredBitrate: AudioBitrate;
}): Promise<ServerSyncResult> {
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
        limits: { start: 0, end: 120 },
      },
      id: 1,
    }),
  });
  if (!res.ok) throw new Error(`Kodi HTTP ${res.status}`);
  const data = await res.json();
  const serverId = `kodi-lan-${Date.now()}`;
  const tracks: Track[] = (data.result?.songs || [])
    .filter((s: { file?: string }) => Boolean(s.file))
    .map(
      (s: {
        songid: number;
        title?: string;
        label?: string;
        artist?: string[];
        album?: string;
        duration?: number;
        file: string;
        genre?: string[];
      }) => ({
        id: `kodi-lan-${s.songid}`,
        externalId: String(s.songid),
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
        serverName: 'Kodi (Direct)',
        serverId,
      })
    );

  return {
    serverName: 'Kodi (Direct)',
    playlists:
      tracks.length > 0
        ? [
            {
              id: `pl-kodi-lan-${Date.now()}`,
              name: `Kodi · Bibliothèque (${tracks.length})`,
              description: 'Synchronisé directement',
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

export async function syncKodiServer(params: {
  serverUrl: string;
  username?: string;
  password?: string;
  preferredFormat: AudioQualityFormat;
  preferredBitrate: AudioBitrate;
  connectionMode: 'proxy' | 'browser';
}): Promise<ServerSyncResult> {
  if (params.connectionMode === 'browser') {
    return await syncKodiDirect(params);
  }

  const backend = await tryBackendJson<{
    connectionId?: string;
    serverName: string;
    playlists?: Array<{ id: string; name: string; description: string; trackIds: string[] }>;
    tracks?: Track[];
  }>('/api/kodi/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (!backend.available) {
    return await syncKodiDirect(params);
  }
  if (!backend.ok || !backend.data) {
    throw new Error(backend.error || 'Erreur synchronisation Kodi');
  }
  const serverId = backend.data.connectionId || `kodi-${Date.now()}`;
  return {
    connectionId: backend.data.connectionId,
    serverName: backend.data.serverName,
    playlists: hydratePlaylists(backend.data.playlists || [], 'kodi', serverId),
    tracks: (backend.data.tracks || []).map((t: Track) => ({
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
  const backend = await tryBackendJson<{
    connectionId?: string;
    serverName: string;
    playlists?: Array<{ id: string; name: string; description: string; trackIds: string[] }>;
    tracks?: Track[];
  }>('/api/subsonic/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });

  if (backend.available) {
    if (!backend.ok || !backend.data) {
      throw new Error(backend.error || 'Erreur synchronisation Subsonic');
    }
    const serverId = backend.data.connectionId || `sub-${Date.now()}`;
    return {
      connectionId: backend.data.connectionId,
      serverName: backend.data.serverName,
      playlists: hydratePlaylists(backend.data.playlists || [], 'subsonic', serverId),
      tracks: (backend.data.tracks || []).map((t: Track) => ({
        ...t,
        bitrate: t.bitrate || `${params.preferredBitrate} kbps`,
        serverId,
      })),
    };
  }

  // Direct client-side Subsonic sync (Android APK / static mode)
  const baseUrl = params.serverUrl.trim().replace(/\/$/, '');
  const buildUrl = (ep: string, extra: Record<string, string> = {}) => {
    const u = new URL(`${baseUrl}/rest/${ep}`);
    u.searchParams.set('u', params.username);
    u.searchParams.set('p', params.password);
    u.searchParams.set('v', '1.16.1');
    u.searchParams.set('c', 'StreamBridge');
    u.searchParams.set('f', 'json');
    for (const [k, v] of Object.entries(extra)) u.searchParams.set(k, v);
    return u.toString();
  };

  const plRes = await fetch(buildUrl('getPlaylists.view'));
  if (!plRes.ok) throw new Error(`Subsonic HTTP ${plRes.status}`);
  const plData = await plRes.json();
  if (plData['subsonic-response']?.status === 'failed') {
    throw new Error(plData['subsonic-response']?.error?.message || 'Authentification Subsonic refusée.');
  }

  const serverId = `sub-direct-${Date.now()}`;
  const tracks: Track[] = [];
  const playlists: Playlist[] = [];
  for (const pl of (plData['subsonic-response']?.playlists?.playlist || []).slice(0, 10)) {
    const detailRes = await fetch(buildUrl('getPlaylist.view', { id: pl.id }));
    if (!detailRes.ok) continue;
    const detailData = await detailRes.json();
    const ids: string[] = [];
    for (const entry of detailData['subsonic-response']?.playlist?.entry || []) {
      const tid = `sub-${entry.id}`;
      tracks.push({
        id: tid,
        externalId: String(entry.id),
        title: entry.title,
        artist: entry.artist || 'Artiste Subsonic',
        album: entry.album || pl.name,
        duration: entry.duration || 0,
        sourceType: 'subsonic',
        streamUrl: buildUrl('stream.view', { id: entry.id }),
        artworkUrl: entry.coverArt ? buildUrl('getCoverArt.view', { id: entry.coverArt }) : undefined,
        format: (entry.suffix || params.preferredFormat).toUpperCase(),
        bitrate: entry.bitRate ? `${entry.bitRate} kbps` : `${params.preferredBitrate} kbps`,
        genre: 'Subsonic',
        addedAt: Date.now(),
        serverName: 'Subsonic (Direct)',
        serverId,
      });
      ids.push(tid);
    }
    playlists.push({
      id: `pl-sub-${pl.id}`,
      name: pl.name,
      description: `Playlist Subsonic (${ids.length} titres)`,
      trackIds: ids,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      sourceProvider: 'subsonic',
      serverId,
    });
  }
  return { serverName: `Subsonic (${new URL(baseUrl).hostname})`, playlists, tracks };
}

export async function getAmazonAuthConfig(): Promise<{
  configured: boolean;
  authUrl: string | null;
  webPlayerUrl: string;
  callbackUrl: string;
}> {
  const backend = await tryBackendJson<{
    configured: boolean;
    authUrl: string | null;
    webPlayerUrl: string;
    callbackUrl: string;
  }>('/api/amazon/auth-url');

  if (backend.available && backend.ok && backend.data) {
    return backend.data;
  }

  return {
    configured: false,
    authUrl: null,
    webPlayerUrl: 'https://music.amazon.com',
    callbackUrl: '',
  };
}

export async function syncAmazonBridgeServer(params: {
  serverUrl: string;
  token?: string;
  preferredFormat: AudioQualityFormat;
  preferredBitrate: AudioBitrate;
}): Promise<ServerSyncResult> {
  const backend = await tryBackendJson<{
    connectionId?: string;
    serverName: string;
    playlists?: Array<{ id: string; name: string; description: string; trackIds: string[] }>;
    tracks?: Track[];
  }>('/api/amazon/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });

  if (backend.available) {
    if (!backend.ok || !backend.data) {
      throw new Error(backend.error || 'Erreur synchronisation Amazon Music');
    }
    const serverId = backend.data.connectionId || `amz-${Date.now()}`;
    return {
      connectionId: backend.data.connectionId,
      serverName: backend.data.serverName,
      playlists: hydratePlaylists(backend.data.playlists || [], 'amazon', serverId),
      tracks: (backend.data.tracks || []).map((t: Track) => ({
        ...t,
        format: (t.format || params.preferredFormat).toUpperCase(),
        bitrate: t.bitrate || `${params.preferredBitrate} kbps`,
        serverId,
      })),
    };
  }

  // Direct client-side bridge call (Android APK / static mode)
  const baseUrl = params.serverUrl.trim().replace(/\/$/, '');
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (params.token) headers.Authorization = `Bearer ${params.token}`;
  const res = await fetch(`${baseUrl}/playlists`, { headers });
  if (!res.ok) throw new Error(`Amazon Bridge HTTP ${res.status}`);
  const payload = await res.json();
  const serverId = `amz-direct-${Date.now()}`;
  const tracks: Track[] = [];
  const playlists: Playlist[] = [];

  for (const pl of payload.playlists || []) {
    const ids: string[] = [];
    for (const tr of pl.tracks || []) {
      const tid = `amz-${tr.id || Math.random().toString(36).slice(2, 10)}`;
      const isRel = String(tr.streamUrl || '').startsWith('/');
      tracks.push({
        id: tid,
        title: tr.title,
        artist: tr.artist || 'Amazon Music',
        album: tr.album || pl.name,
        duration: tr.duration || 0,
        sourceType: 'amazon',
        streamUrl: isRel ? `${baseUrl}${tr.streamUrl}` : tr.streamUrl,
        artworkUrl: tr.artworkUrl,
        format: (tr.format || params.preferredFormat).toUpperCase(),
        bitrate: `${params.preferredBitrate} kbps`,
        genre: 'Amazon Music',
        addedAt: Date.now(),
        serverName: 'Amazon Music',
        serverId,
      });
      ids.push(tid);
    }
    playlists.push({
      id: `pl-amz-${pl.id || Math.random().toString(36).slice(2, 8)}`,
      name: pl.name,
      description: pl.description || `Synchronisé depuis Amazon Music (${ids.length} titres)`,
      trackIds: ids,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      sourceProvider: 'amazon',
      serverId,
    });
  }
  return { serverName: `Amazon Music (${new URL(baseUrl).hostname})`, playlists, tracks };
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
  const backend = await tryBackendJson<{ ok: boolean; pushedCount: number; message: string }>(
    '/api/servers/export-playlist',
    {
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
    }
  );
  if (!backend.available) {
    throw new Error(
      'L’export direct vers serveur nécessite le proxy Web/Windows. Utilisez l’export .m3u8 ou .json sur mobile.'
    );
  }
  if (!backend.ok || !backend.data) {
    throw new Error(backend.error || 'Échec de l’export vers le serveur.');
  }
  return backend.data;
}
