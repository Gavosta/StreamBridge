import { AudioBitrate, AudioQualityFormat, Playlist, ServerConnection, Track } from '../types/audio';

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
  connectionMode?: 'proxy' | 'browser';
}

function parseServerTimestampMs(raw: unknown): number | undefined {
  const toMs = (num: number): number | undefined => {
    if (!Number.isFinite(num) || num <= 0) return undefined;
    if (num > 1e14) {
      let scaled = num;
      while (scaled > 1e14) scaled /= 1000;
      return scaled;
    }
    return num > 1e12 ? num : num * 1000;
  };
  if (typeof raw === 'number') {
    return toMs(raw);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      return toMs(Number(trimmed));
    }
    const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(trimmed)
      ? trimmed.replace(' ', 'T')
      : trimmed;
    const parsed = Date.parse(normalized);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return undefined;
}

function extractPlayOnTrackTimestamp(track: Record<string, unknown>): number | undefined {
  const candidates = [
    track.folderAddedAt,
    track.folder_added_at,
    track.sourceAddedAt,
    track.source_added_at,
    track.addedAt,
    track.added_at,
    track.dateAdded,
    track.dateadded,
    track.date_added,
    track.addedDate,
    track.added_date,
    track.added,
    track.fileModifiedAt,
    track.file_modified_at,
    track.fileMtime,
    track.file_mtime,
    track.mtimeMs,
    track.mtime_ms,
    track.mtime,
    track.birthtimeMs,
    track.birthtime_ms,
    track.birthtime,
    track.fileCreatedAt,
    track.file_created_at,
    track.ctimeMs,
    track.ctime_ms,
    track.ctime,
    track.lastModifiedAt,
    track.last_modified_at,
    track.lastModified,
    track.last_modified,
    track.modifiedAt,
    track.modified_at,
    track.modifiedDate,
    track.modified_date,
    track.modified,
    track.createdAt,
    track.created_at,
    track.uploadedAt,
    track.uploaded_at,
    track.importedAt,
    track.imported_at,
    track.insertedAt,
    track.inserted_at,
    track.scannedAt,
    track.scanned_at,
    track.updatedAt,
    track.updated_at,
  ];
  for (const raw of candidates) {
    const parsed = parseServerTimestampMs(raw);
    if (parsed !== undefined) return parsed;
  }
  return undefined;
}

function extractPlayOnArtworkField(item: Record<string, unknown>): string | undefined {
  const candidates = [
    item.artworkUrl,
    item.artwork_url,
    item.artworkPath,
    item.artwork_path,
    item.artwork,
    item.coverUrl,
    item.cover_url,
    item.coverPath,
    item.cover_path,
    item.cover,
    item.thumbnailUrl,
    item.thumbnail_url,
    item.thumbnail,
    item.thumbUrl,
    item.thumb_url,
    item.thumb,
    item.imageUrl,
    item.image_url,
    item.image,
  ];
  for (const raw of candidates) {
    if (typeof raw === 'string' && raw.trim()) {
      return raw.trim();
    }
  }
  return undefined;
}

interface NativeMediaVolumeHttpPlugin {
  httpRequest?: (opts: {
    url: string;
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
  }) => Promise<{
    status: number;
    ok: boolean;
    contentType?: string;
    body?: string;
  }>;
  downloadUrlToTempFile?: (opts: {
    url: string;
    headers?: Record<string, string>;
  }) => Promise<{
    path: string;
    size: number;
    contentType?: string;
  }>;
  deleteTempFile?: (opts: { path: string }) => Promise<{ ok?: boolean }>;
}

function getNativeMediaVolumePlugin(): {
  plugin: NativeMediaVolumeHttpPlugin;
  convertFileSrc: (path: string) => string;
} | null {
  if (typeof window === 'undefined') return null;
  const cap = (
    window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        convertFileSrc?: (path: string) => string;
        Plugins?: { MediaVolume?: NativeMediaVolumeHttpPlugin };
      };
    }
  ).Capacitor;
  if (!cap?.isNativePlatform?.() || !cap.Plugins?.MediaVolume) {
    return null;
  }
  const convertFileSrc =
    typeof cap.convertFileSrc === 'function'
      ? cap.convertFileSrc.bind(cap)
      : (p: string) => `https://localhost/_capacitor_file_${p.startsWith('/') ? p : `/${p}`}`;
  return { plugin: cap.Plugins.MediaVolume, convertFileSrc };
}

async function directRequestJson<T = Record<string, unknown>>(
  url: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
  } = {}
): Promise<T> {
  const method = options.method || 'GET';
  const headers = options.headers || {};
  const timeoutMs = options.timeoutMs || 15000;

  const native = getNativeMediaVolumePlugin();
  if (native?.plugin.httpRequest) {
    const res = await native.plugin.httpRequest({
      url,
      method,
      headers,
      body: options.body,
      timeoutMs,
    });
    const rawBody = (res.body || '').trim();
    if (!res.ok) {
      let errMessage = `HTTP ${res.status}`;
      if (rawBody && !rawBody.startsWith('<')) {
        try {
          const parsedErr = JSON.parse(rawBody) as { error?: string; message?: string };
          if (parsedErr.error) errMessage = parsedErr.error;
          else if (parsedErr.message) errMessage = parsedErr.message;
        } catch {
          errMessage = `${errMessage} — ${rawBody.slice(0, 140)}`;
        }
      }
      throw new Error(errMessage);
    }
    if (!rawBody) return {} as T;
    if (rawBody.startsWith('<')) {
      throw new Error('Le serveur a renvoyé une page HTML au lieu de données JSON.');
    }
    return JSON.parse(rawBody) as T;
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, {
      method,
      headers,
      body: options.body,
      cache: method.toUpperCase() === 'GET' ? 'no-store' : undefined,
      signal: controller?.signal,
    });
    const rawBody = (await res.text()).trim();
    if (!res.ok) {
      let errMessage = `HTTP ${res.status}`;
      if (rawBody && !rawBody.startsWith('<')) {
        try {
          const parsedErr = JSON.parse(rawBody) as { error?: string; message?: string };
          if (parsedErr.error) errMessage = parsedErr.error;
          else if (parsedErr.message) errMessage = parsedErr.message;
        } catch {
          errMessage = `${errMessage} — ${rawBody.slice(0, 140)}`;
        }
      }
      throw new Error(errMessage);
    }
    if (!rawBody) return {} as T;
    if (rawBody.startsWith('<')) {
      throw new Error('Le serveur a renvoyé une page HTML au lieu de données JSON.');
    }
    return JSON.parse(rawBody) as T;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Délai dépassé : impossible de joindre le serveur PlayOn.');
    }
    if (err instanceof TypeError) {
      throw new Error(
        'Impossible de joindre PlayOn directement (réseau, Tailscale ou CORS bloqué par le navigateur).'
      );
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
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

export interface PlexBrowseSection {
  key: string;
  title: string;
  locations: string[];
}

export interface PlexFolderEntry {
  key: string;
  title: string;
  isFolder: boolean;
  leafCount?: number;
}

export interface PlexPlaylistSummary {
  ratingKey: string;
  title: string;
  leafCount?: number;
}

export interface PlexBrowseOverview {
  serverName: string;
  sections: PlexBrowseSection[];
  playlists: {
    count: number;
    names: string[];
    items: PlexPlaylistSummary[];
  };
}

function resolvePlexKey(rawKey: string, parentKey: string): string {
  if (!rawKey) return '';
  if (rawKey.startsWith('/library/')) return rawKey;
  if (rawKey.startsWith('/')) return rawKey;
  const cleanParent = parentKey.split('?')[0].replace(/\/$/, '');
  return `${cleanParent}/${rawKey}`;
}

function stableFolderIdSlug(key: string): string {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

export async function probeBestPlexConnection(params: {
  connections: PlexResource['connections'];
  authToken: string;
  clientId: string;
}): Promise<{ uri: string; mode: 'proxy' | 'browser'; overview: PlexBrowseOverview } | null> {
  const sorted = [...params.connections].sort((a, b) => {
    const score = (c: PlexResource['connections'][number]) =>
      (c.protocol === 'https' ? 4 : 0) + (!c.relay ? 2 : 0) + (!c.local ? 1 : 0);
    return score(b) - score(a);
  });

  for (const conn of sorted) {
    const mode: 'proxy' | 'browser' = conn.local ? 'browser' : 'proxy';
    try {
      const overview = await browsePlexOverview({
        serverUrl: conn.uri,
        authToken: params.authToken,
        clientId: params.clientId,
        connectionMode: mode,
      });
      return { uri: conn.uri, mode, overview };
    } catch {
      if (mode === 'proxy') {
        try {
          const overview = await browsePlexOverview({
            serverUrl: conn.uri,
            authToken: params.authToken,
            clientId: params.clientId,
            connectionMode: 'browser',
          });
          return { uri: conn.uri, mode: 'browser', overview };
        } catch {
          // Try next connection URI
        }
      }
    }
  }
  return null;
}

export async function browsePlexOverview(params: {
  serverUrl: string;
  authToken: string;
  clientId: string;
  connectionMode: 'proxy' | 'browser';
}): Promise<PlexBrowseOverview> {
  if (params.connectionMode === 'proxy') {
    const backend = await tryBackendJson<PlexBrowseOverview>('/api/plex/browse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    if (backend.available) {
      if (!backend.ok || !backend.data) {
        throw new Error(backend.error || 'Impossible de lister les dossiers Plex.');
      }
      return {
        ...backend.data,
        playlists: {
          count: backend.data.playlists?.count || 0,
          names: backend.data.playlists?.names || [],
          items:
            backend.data.playlists?.items ||
            (backend.data.playlists?.names || []).map((t, idx) => ({
              ratingKey: String(idx),
              title: t,
            })),
        },
      };
    }
  }

  const cleanBase = params.serverUrl.trim().replace(/\/$/, '');
  const headers = {
    Accept: 'application/json',
    'X-Plex-Token': params.authToken,
    'X-Plex-Client-Identifier': params.clientId,
  };
  const [sectionsRes, playlistsRes] = await Promise.all([
    fetch(`${cleanBase}/library/sections`, { headers }),
    fetch(`${cleanBase}/playlists?playlistType=audio`, { headers }).catch(() => null),
  ]);
  if (!sectionsRes.ok) throw new Error(`Plex HTTP ${sectionsRes.status}`);
  const sectionsJson = (await sectionsRes.json()) as {
    MediaContainer?: {
      friendlyName?: string;
      Directory?: Array<{
        key: string;
        type: string;
        title: string;
        Location?: Array<{ path: string }>;
      }>;
    };
  };
  let rawPlaylists: Array<{ ratingKey?: string; title: string; leafCount?: number }> = [];
  if (playlistsRes?.ok) {
    const plJson = (await playlistsRes.json()) as {
      MediaContainer?: {
        friendlyName?: string;
        Metadata?: Array<{ ratingKey?: string; title: string; leafCount?: number }>;
      };
    };
    const seenKeys = new Set<string>();
    const seenTitleCount = new Set<string>();
    for (const pl of plJson.MediaContainer?.Metadata || []) {
      const key = String(pl.ratingKey || '');
      const sig = `${String(pl.title || '').trim().toLowerCase()}::${
        typeof pl.leafCount === 'number' ? pl.leafCount : ''
      }`;
      if ((key && seenKeys.has(key)) || seenTitleCount.has(sig)) continue;
      if (key) seenKeys.add(key);
      seenTitleCount.add(sig);
      rawPlaylists.push(pl);
    }
  }

  return {
    serverName: sectionsJson.MediaContainer?.friendlyName || 'Serveur Plex',
    sections: (sectionsJson.MediaContainer?.Directory || [])
      .filter((d) => d.type === 'artist')
      .map((d) => ({
        key: String(d.key),
        title: d.title,
        locations: (d.Location || []).map((l) => l.path),
      })),
    playlists: {
      count: rawPlaylists.length,
      names: rawPlaylists.slice(0, 8).map((p) => p.title),
      items: rawPlaylists.map((p, idx) => ({
        ratingKey: String(p.ratingKey || idx),
        title: p.title,
        leafCount: typeof p.leafCount === 'number' ? p.leafCount : undefined,
      })),
    },
  };
}

export async function browsePlexFolder(params: {
  serverUrl: string;
  authToken: string;
  clientId: string;
  folderKey: string;
  connectionMode: 'proxy' | 'browser';
}): Promise<PlexFolderEntry[]> {
  if (params.connectionMode === 'proxy') {
    const backend = await tryBackendJson<{ items: PlexFolderEntry[] }>('/api/plex/browse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    if (backend.available) {
      if (!backend.ok || !backend.data) {
        throw new Error(backend.error || 'Impossible d’ouvrir le dossier Plex.');
      }
      return backend.data.items || [];
    }
  }

  const cleanBase = params.serverUrl.trim().replace(/\/$/, '');
  const res = await fetch(`${cleanBase}${params.folderKey}`, {
    headers: {
      Accept: 'application/json',
      'X-Plex-Token': params.authToken,
      'X-Plex-Client-Identifier': params.clientId,
    },
  });
  if (!res.ok) throw new Error(`Plex HTTP ${res.status}`);
  const data = (await res.json()) as {
    MediaContainer?: {
      Directory?: Array<{
        key?: string;
        ratingKey?: string;
        title?: string;
        type?: string;
        leafCount?: number;
      }>;
      Metadata?: Array<{
        key?: string;
        ratingKey?: string;
        title?: string;
        type?: string;
        leafCount?: number;
        Media?: unknown[];
      }>;
    };
  };

  const rawDirs = (data.MediaContainer?.Directory || []).map((d) => ({
    ...d,
    _fromDirectory: true,
  }));
  const rawMeta = (data.MediaContainer?.Metadata || []).map((m) => ({
    ...m,
    _fromDirectory: false,
  }));

  const seen = new Set<string>();
  const entries: PlexFolderEntry[] = [];
  for (const item of [...rawDirs, ...rawMeta]) {
    const resolvedKey = resolvePlexKey(String(item.key || ''), params.folderKey);
    if (!resolvedKey || seen.has(resolvedKey)) continue;
    seen.add(resolvedKey);

    const hasMedia = 'Media' in item && Array.isArray(item.Media) && item.Media.length > 0;
    const isFolder =
      !hasMedia &&
      (item._fromDirectory ||
        item.type === 'folder' ||
        item.type === 'artist' ||
        item.type === 'album' ||
        item.type === 'collection' ||
        resolvedKey.includes('/folder') ||
        resolvedKey.endsWith('/children') ||
        !item.ratingKey);

    entries.push({
      key: resolvedKey,
      title: item.title || 'Dossier',
      isFolder,
      leafCount: typeof item.leafCount === 'number' ? item.leafCount : undefined,
    });
  }
  return entries;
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
  selectedSectionKeys?: string[];
  selectedFolders?: Array<{ key: string; title: string }>;
  selectedPlaylistKeys?: string[];
  importPlaylists?: boolean;
  explicitNoMusicLibrary?: boolean;
  existingServerId?: string;
}): Promise<ServerSyncResult> {
  const cleanBase = params.serverUrl.trim().replace(/\/$/, '');
  const headers = {
    Accept: 'application/json',
    'X-Plex-Token': params.authToken,
    'X-Plex-Client-Identifier': params.clientId,
  };
  const importPlaylists = params.importPlaylists !== false;
  const selectedSectionKeys = params.selectedSectionKeys || [];
  const selectedFolders = params.selectedFolders || [];
  const selectedPlaylistKeys = Array.isArray(params.selectedPlaylistKeys)
    ? params.selectedPlaylistKeys
    : null;

  const plRes = await fetch(`${cleanBase}/playlists?playlistType=audio`, { headers }).catch(
    () => null
  );
  const plJson = plRes?.ok ? await plRes.json() : { MediaContainer: { Metadata: [] } };
  const rawPlAll: Array<{ ratingKey: string; title: string; leafCount?: number }> =
    plJson.MediaContainer?.Metadata || [];
  const rawPl: Array<{ ratingKey: string; title: string; leafCount?: number }> = [];
  const seenPlKeys = new Set<string>();
  const seenPlSig = new Set<string>();
  for (const pl of rawPlAll) {
    const key = String(pl.ratingKey || '');
    const sig = `${String(pl.title || '').trim().toLowerCase()}::${
      typeof pl.leafCount === 'number' ? pl.leafCount : ''
    }`;
    if ((key && seenPlKeys.has(key)) || seenPlSig.has(sig)) continue;
    if (key) seenPlKeys.add(key);
    seenPlSig.add(sig);
    rawPl.push(pl);
  }
  const trackMap = new Map<string, Track>();
  const playlists: Playlist[] = [];
  const serverId = params.existingServerId || `plex-direct-${Date.now()}`;
  let resolvedServerName = plJson.MediaContainer?.friendlyName || '';

  const albumGenreMap = new Map<string, string[]>();
  const artistGenreMap = new Map<string, string[]>();
  const trackGenreMap = new Map<string, string[]>();
  const albumThumbMap = new Map<string, string>();
  const albumAddedAtMap = new Map<string, number>();
  const trackRatingKeysMap = new Map<
    string,
    {
      externalId: string;
      parent?: string;
      grandparent?: string;
      rawThumb?: string;
      rawParentThumb?: string;
    }
  >();

  const addUniqueGenre = (target: Map<string, string[]>, key: string, genreTitle: string) => {
    const clean = genreTitle.trim();
    if (!key || !clean) return;
    const arr = target.get(key);
    if (arr) {
      if (!arr.some((x) => x.toLowerCase() === clean.toLowerCase())) {
        arr.push(clean);
      }
    } else {
      target.set(key, [clean]);
    }
  };

  const mapItem = (item: {
    ratingKey?: string;
    parentRatingKey?: string;
    grandparentRatingKey?: string;
    title?: string;
    grandparentTitle?: string;
    originalTitle?: string;
    parentTitle?: string;
    parentGenre?: string;
    Genre?: Array<{ tag?: string }>;
    duration?: number;
    addedAt?: number;
    thumb?: string;
    parentThumb?: string;
    grandparentThumb?: string;
    Media?: Array<{ Part?: Array<{ key?: string }> }>;
  }) => {
    const part = item.Media?.[0]?.Part?.[0];
    if (!part?.key || !item.ratingKey) return null;
    const rk = String(item.ratingKey);
    const pKey = item.parentRatingKey ? String(item.parentRatingKey) : undefined;
    const tid = `plex-lan-${rk}`;
    trackRatingKeysMap.set(tid, {
      externalId: rk,
      parent: pKey,
      grandparent: item.grandparentRatingKey ? String(item.grandparentRatingKey) : undefined,
      rawThumb: item.thumb || undefined,
      rawParentThumb: item.parentThumb || undefined,
    });
    if (!trackMap.has(tid)) {
      const itemGenres = (item.Genre || [])
        .map((g) => g.tag?.trim())
        .filter((g): g is string => Boolean(g));
      const resolvedGenres =
        trackGenreMap.get(rk) ||
        (itemGenres.length > 0 ? itemGenres : undefined) ||
        (item.parentGenre?.trim() ? [item.parentGenre.trim()] : undefined) ||
        (pKey ? albumGenreMap.get(pKey) : undefined) ||
        (item.grandparentRatingKey
          ? artistGenreMap.get(String(item.grandparentRatingKey))
          : undefined);
      const serverAddedAt = parseServerTimestampMs(item.addedAt);
      const initialThumb =
        (pKey ? albumThumbMap.get(pKey) : undefined) || item.parentThumb || item.thumb;
      trackMap.set(tid, {
        id: tid,
        externalId: rk,
        title: item.title || 'Piste Plex',
        artist: item.grandparentTitle || item.originalTitle || 'Artiste Plex',
        album: item.parentTitle || 'Plex Music',
        duration: item.duration ? Math.round(item.duration / 1000) : 0,
        sourceType: 'plex',
        streamUrl: `${cleanBase}${part.key}?X-Plex-Token=${encodeURIComponent(params.authToken)}`,
        artworkUrl: initialThumb
          ? `${cleanBase}${initialThumb}?X-Plex-Token=${encodeURIComponent(params.authToken)}`
          : undefined,
        format: params.preferredFormat.toUpperCase(),
        bitrate: `${params.preferredBitrate} kbps`,
        genre: resolvedGenres?.[0] || 'Plex',
        genres: resolvedGenres,
        addedAt: serverAddedAt ?? Date.now(),
        addedAtFromServer: serverAddedAt !== undefined,
        serverName: resolvedServerName || 'Plex (Direct)',
        serverId,
      });
    }
    return tid;
  };

  if (importPlaylists) {
    const targetPlaylists =
      selectedPlaylistKeys !== null
        ? rawPl.filter((pl: { ratingKey: string }) =>
            selectedPlaylistKeys.includes(String(pl.ratingKey))
          )
        : rawPl.slice(0, 50);

    for (const pl of targetPlaylists) {
      try {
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
      } catch {
        // Ignore unreadable playlist
      }
    }
  }

  // Import explicitly selected Plex subfolders
  for (const folder of selectedFolders) {
    const queue: string[] = [folder.key];
    const visited = new Set<string>();
    const folderIds: string[] = [];
    let visits = 0;

    while (queue.length > 0 && visits < 1500 && folderIds.length < 10000) {
      const currentKey = queue.shift()!;
      if (visited.has(currentKey)) continue;
      visited.add(currentKey);
      visits++;
      try {
        const res = await fetch(`${cleanBase}${currentKey}`, { headers });
        if (!res.ok) continue;
        const json = await res.json();
        for (const dir of json.MediaContainer?.Directory || []) {
          const resolved = resolvePlexKey(String(dir.key || ''), currentKey);
          if (resolved && resolved.startsWith('/library/') && !visited.has(resolved)) {
            queue.push(resolved);
          }
        }
        for (const item of json.MediaContainer?.Metadata || []) {
          if (item.Media?.[0]?.Part?.[0]?.key) {
            const tid = mapItem(item);
            if (tid && !folderIds.includes(tid)) folderIds.push(tid);
          } else if (item.key) {
            const resolved = resolvePlexKey(String(item.key), currentKey);
            if (resolved.startsWith('/library/') && !visited.has(resolved)) {
              queue.push(resolved);
            }
          }
        }
      } catch {
        // Ignore unreadable subfolder
      }
    }

    if (folderIds.length > 0) {
      playlists.push({
        id: `pl-plex-dir-${stableFolderIdSlug(folder.key)}`,
        name: `Plex · ${folder.title}`,
        description: `Dossier musical synchronisé (${folderIds.length} titres)`,
        trackIds: folderIds,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        sourceProvider: 'plex',
        serverId,
      });
    }
  }

  // Import selected music library sections (or ALL music sections alongside playlists when none specifically chosen)
  const shouldImportSections =
    selectedSectionKeys.length > 0 ||
    (selectedFolders.length === 0 && !params.explicitNoMusicLibrary);

  if (shouldImportSections) {
    const sectionsRes = await fetch(`${cleanBase}/library/sections`, { headers });
    if (!sectionsRes.ok && !plRes?.ok) {
      throw new Error(`Plex HTTP ${sectionsRes.status}`);
    }
    if (sectionsRes.ok) {
      const sectionsJson = await sectionsRes.json();
      if (!resolvedServerName) {
        resolvedServerName = sectionsJson.MediaContainer?.friendlyName || '';
      }
      const musicSections = (sectionsJson.MediaContainer?.Directory || []).filter(
        (d: { type?: string }) => d.type === 'artist'
      );
      const targets =
        selectedSectionKeys.length > 0
          ? musicSections.filter((s: { key: string }) =>
              selectedSectionKeys.includes(String(s.key))
            )
          : musicSections;

      const extractPlexGenreKey = (rawKey: string, fastKey?: string): string => {
        if (fastKey) {
          const m = fastKey.match(/[?&](?:album\.)?genre=([^&]+)/i);
          if (m?.[1]) return decodeURIComponent(m[1]);
        }
        const rm = rawKey.match(/[?&](?:album\.)?genre=([^&]+)/i);
        if (rm?.[1]) return decodeURIComponent(rm[1]);
        if (rawKey.startsWith('/')) {
          return rawKey.split('/').filter(Boolean).pop() || '';
        }
        return rawKey.trim();
      };

      for (const sec of targets) {
        try {
          let genreDirs: Array<{ key?: string; fastKey?: string; title?: string }> = [];
          const gTypeRes = await fetch(
            `${cleanBase}/library/sections/${encodeURIComponent(sec.key)}/genre?type=10`,
            { headers }
          )
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null);
          genreDirs = gTypeRes?.MediaContainer?.Directory || [];
          if (genreDirs.length === 0) {
            const gSecRes = await fetch(
              `${cleanBase}/library/sections/${encodeURIComponent(sec.key)}/genre`,
              { headers }
            )
              .then((r) => (r.ok ? r.json() : null))
              .catch(() => null);
            genreDirs = gSecRes?.MediaContainer?.Directory || [];
          }

          for (let idx = 0; idx < genreDirs.length; idx += 4) {
            const chunk = genreDirs.slice(idx, idx + 4);
            await Promise.all(
              chunk.map(async (dir) => {
                const genreTitle = String(dir.title || '').trim();
                const genreKey = extractPlexGenreKey(String(dir.key || ''), dir.fastKey);
                if (!genreTitle || !genreKey) return;

                let matchedCount = 0;
                const gPageSize = 1000;
                for (let start = 0; start < 5000; start += gPageSize) {
                  const gTracksRes = await fetch(
                    `${cleanBase}/library/sections/${encodeURIComponent(sec.key)}/all?type=10&genre=${encodeURIComponent(genreKey)}&X-Plex-Container-Start=${start}&X-Plex-Container-Size=${gPageSize}`,
                    { headers }
                  )
                    .then((r) => (r.ok ? r.json() : null))
                    .catch(() => null);
                  const items = gTracksRes?.MediaContainer?.Metadata || [];
                  for (const item of items) {
                    if (item.ratingKey) {
                      matchedCount++;
                      addUniqueGenre(trackGenreMap, String(item.ratingKey), genreTitle);
                    }
                  }
                  const totalSize = Number(gTracksRes?.MediaContainer?.totalSize || 0);
                  if (items.length < gPageSize || (totalSize > 0 && start + items.length >= totalSize)) {
                    break;
                  }
                }

                if (matchedCount === 0 && dir.fastKey) {
                  const sep = dir.fastKey.includes('?') ? '&' : '?';
                  const fallbackRes = await fetch(
                    `${cleanBase}${dir.fastKey}${sep}type=10&X-Plex-Container-Start=0&X-Plex-Container-Size=2000`,
                    { headers }
                  )
                    .then((r) => (r.ok ? r.json() : null))
                    .catch(() => null);
                  for (const item of fallbackRes?.MediaContainer?.Metadata || []) {
                    if (item.ratingKey) {
                      addUniqueGenre(trackGenreMap, String(item.ratingKey), genreTitle);
                    }
                  }
                }
              })
            );
          }
        } catch {
          // Best-effort /genre query
        }

        try {
          const [albumsRes, recentlyAddedRes, artistsRes] = await Promise.all([
            fetch(
              `${cleanBase}/library/sections/${encodeURIComponent(sec.key)}/all?type=9&sort=addedAt:desc&X-Plex-Container-Start=0&X-Plex-Container-Size=2000`,
              { headers }
            )
              .then((r) => (r.ok ? r.json() : null))
              .catch(() => null),
            fetch(
              `${cleanBase}/library/sections/${encodeURIComponent(sec.key)}/recentlyAdded?X-Plex-Container-Start=0&X-Plex-Container-Size=200`,
              { headers }
            )
              .then((r) => (r.ok ? r.json() : null))
              .catch(() => null),
            fetch(
              `${cleanBase}/library/sections/${encodeURIComponent(sec.key)}/all?type=8&X-Plex-Container-Start=0&X-Plex-Container-Size=1000`,
              { headers }
            )
              .then((r) => (r.ok ? r.json() : null))
              .catch(() => null),
          ]);
          for (const item of recentlyAddedRes?.MediaContainer?.Metadata || []) {
            if (!item.ratingKey) continue;
            const rk = String(item.ratingKey);
            if (item.type === 'album' || !item.type) {
              if (item.thumb) albumThumbMap.set(rk, String(item.thumb));
              const ts = parseServerTimestampMs(item.addedAt);
              if (ts) albumAddedAtMap.set(rk, ts);
            }
          }
          for (const alb of albumsRes?.MediaContainer?.Metadata || []) {
            if (!alb.ratingKey) continue;
            const rk = String(alb.ratingKey);
            if (alb.thumb && !albumThumbMap.has(rk)) {
              albumThumbMap.set(rk, String(alb.thumb));
            }
            const ts = parseServerTimestampMs(alb.addedAt);
            if (ts && !albumAddedAtMap.has(rk)) {
              albumAddedAtMap.set(rk, ts);
            }
            for (const g of (alb.Genre as Array<{ tag?: string }> | undefined) || []) {
              if (g.tag?.trim()) addUniqueGenre(albumGenreMap, rk, g.tag);
            }
          }
          for (const art of artistsRes?.MediaContainer?.Metadata || []) {
            if (!art.ratingKey) continue;
            for (const g of (art.Genre as Array<{ tag?: string }> | undefined) || []) {
              if (g.tag?.trim()) addUniqueGenre(artistGenreMap, String(art.ratingKey), g.tag);
            }
          }
        } catch {
          // Optional album/artist genre & artwork lookup
        }

        const ids: string[] = [];
        const pageSize = 250;
        for (let start = 0; start < 25000; start += pageSize) {
          const tracksRes = await fetch(
            `${cleanBase}/library/sections/${encodeURIComponent(sec.key)}/all?type=10&sort=addedAt:desc&X-Plex-Container-Start=${start}&X-Plex-Container-Size=${pageSize}`,
            { headers }
          );
          if (!tracksRes.ok) break;
          const tracksJson = await tracksRes.json();
          const items = tracksJson.MediaContainer?.Metadata || [];
          for (const item of items) {
            const tid = mapItem(item);
            if (tid) ids.push(tid);
          }
          const totalSize = Number(tracksJson.MediaContainer?.totalSize || 0);
          if (items.length < pageSize || (totalSize > 0 && start + items.length >= totalSize)) {
            break;
          }
        }
        if (ids.length > 0) {
          playlists.push({
            id: `pl-plex-lib-${sec.key}`,
            name: `Plex · ${sec.title}`,
            description: `Dossier musical synchronisé (${ids.length} titres)`,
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

  for (const [tid, tr] of trackMap.entries()) {
    const keys = trackRatingKeysMap.get(tid);
    const resolved =
      (keys?.externalId ? trackGenreMap.get(keys.externalId) : undefined) ||
      (Array.isArray(tr.genres) && tr.genres.length > 0 ? tr.genres : undefined) ||
      (keys?.parent ? albumGenreMap.get(keys.parent) : undefined) ||
      (keys?.grandparent ? artistGenreMap.get(keys.grandparent) : undefined);
    if (resolved && resolved.length > 0) {
      tr.genre = resolved[0];
      tr.genres = resolved;
    }
    const resolvedThumb =
      (keys?.parent ? albumThumbMap.get(keys.parent) : undefined) ||
      keys?.rawParentThumb ||
      keys?.rawThumb;
    if (resolvedThumb) {
      tr.artworkUrl = `${cleanBase}${resolvedThumb}?X-Plex-Token=${encodeURIComponent(params.authToken)}`;
    }
    if (tr.addedAtFromServer !== true && keys?.parent) {
      const albAddedAt = albumAddedAtMap.get(keys.parent);
      if (albAddedAt) {
        tr.addedAt = albAddedAt;
        tr.addedAtFromServer = true;
      }
    }
  }

  return {
    connectionId: serverId,
    serverName: resolvedServerName || 'Plex Direct',
    playlists,
    tracks: Array.from(trackMap.values()),
  };
}

export async function syncPlexServer(params: {
  serverUrl: string;
  authToken: string;
  clientId: string;
  preferredFormat: AudioQualityFormat;
  preferredBitrate: AudioBitrate;
  connectionMode: 'proxy' | 'browser';
  selectedSectionKeys?: string[];
  selectedFolders?: Array<{ key: string; title: string }>;
  selectedPlaylistKeys?: string[];
  importPlaylists?: boolean;
  explicitNoMusicLibrary?: boolean;
  existingServerId?: string;
  existingConnectionId?: string;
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
    body: JSON.stringify({
      ...params,
      connectionId: params.existingConnectionId,
    }),
  });
  if (!backend.available) {
    return await syncPlexDirect(params);
  }
  if (!backend.ok || !backend.data) {
    throw new Error(backend.error || 'Erreur synchronisation Plex');
  }
  const serverId = params.existingServerId || backend.data.connectionId || `plex-${Date.now()}`;
  return {
    connectionId: backend.data.connectionId || serverId,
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
        properties: ['title', 'artist', 'album', 'duration', 'file', 'genre', 'dateadded'],
        sort: { method: 'dateadded', order: 'descending' },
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
        dateadded?: string;
      }) => {
        const serverAddedAt = parseServerTimestampMs(s.dateadded);
        return {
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
          addedAt: serverAddedAt ?? Date.now(),
          addedAtFromServer: serverAddedAt !== undefined,
          serverName: 'Kodi (Direct)',
          serverId,
        };
      }
    );

  return {
    connectionId: serverId,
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
      const serverAddedAt = parseServerTimestampMs(entry.created);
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
        genre: entry.genre?.trim() || 'Subsonic',
        addedAt: serverAddedAt ?? Date.now(),
        addedAtFromServer: serverAddedAt !== undefined,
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
  return {
    connectionId: serverId,
    serverName: `Subsonic (${new URL(baseUrl).hostname})`,
    playlists,
    tracks,
  };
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

async function syncPlayOnDirect(params: {
  serverUrl: string;
  token: string;
  connectionId?: string;
  forceRefresh?: boolean;
}): Promise<ServerSyncResult> {
  const stripInvisible = (s: string) =>
    s.replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '').trim();
  const cleanedUrl = stripInvisible(params.serverUrl)
    .replace(/\/api\/integrations\/streambridge(?:\/.*)?$/i, '')
    .replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(cleanedUrl);
  } catch {
    throw new Error('URL PlayOn invalide.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('La connexion PlayOn doit utiliser HTTPS.');
  }
  const token = stripInvisible(params.token);
  if (!token) {
    throw new Error('Clé privée StreamBridge requise.');
  }

  const baseUrl = parsed
    .toString()
    .replace(/\/api\/integrations\/streambridge(?:\/.*)?$/i, '')
    .replace(/\/+$/, '');
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  };

  if (params.forceRefresh) {
    await directRequestJson(`${baseUrl}/api/integrations/streambridge/rescan`, {
      method: 'POST',
      headers,
      timeoutMs: 3000,
    }).catch(() => null);
  }

  const [catalogPayload, playlistPayload] = await Promise.all([
    directRequestJson<{
      serverName?: string;
      tracks?: Array<{
        id?: string;
        title?: string;
        artist?: string;
        album?: string;
        duration?: number;
        genre?: string;
        year?: number;
        artworkUrl?: string;
        streamPath?: string;
        addedAt?: number | string;
        createdAt?: number | string;
      }>;
    }>(`${baseUrl}/api/integrations/streambridge/catalog`, { headers }),
    directRequestJson<{
      playlists?: Array<{
        id?: string;
        name?: string;
        description?: string;
        trackIds?: string[];
        createdAt?: number;
        updatedAt?: number;
        artworkUrl?: string;
      }>;
    }>(`${baseUrl}/api/integrations/streambridge/playlists`, { headers }),
  ]);

  if (!Array.isArray(catalogPayload.tracks) || !Array.isArray(playlistPayload.playlists)) {
    throw new Error('PlayOn a retourné un catalogue ou des playlists invalides.');
  }

  const serverId = params.connectionId?.trim() || `playon-direct-${Date.now()}`;
  const resolveAssetUrl = (raw?: string): string | undefined => {
    if (!raw || typeof raw !== 'string') return undefined;
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (trimmed.startsWith('/')) return `${baseUrl}${trimmed}`;
    return `${baseUrl}/${trimmed}`;
  };

  const normalizeTrackId = (raw: unknown): string =>
    typeof raw === 'string'
      ? raw.trim()
      : typeof raw === 'number' && Number.isFinite(raw)
      ? String(raw)
      : '';

  const catalogIds = new Set(
    catalogPayload.tracks
      .map((track) => normalizeTrackId(track.id))
      .filter((id) => id.length > 0)
  );

  const tracks: Track[] = catalogPayload.tracks.flatMap((track) => {
    const trackId = normalizeTrackId(track.id);
    if (
      !trackId ||
      typeof track.title !== 'string' ||
      typeof track.streamPath !== 'string' ||
      !track.streamPath.startsWith('/api/integrations/streambridge/stream/')
    ) {
      return [];
    }
    const trackRec = track as Record<string, unknown>;
    const serverAddedAt = extractPlayOnTrackTimestamp(trackRec);
    const rawArt = extractPlayOnArtworkField(trackRec);
    return [
      {
        id: `playon-${trackId}`,
        title: track.title,
        artist: track.artist || 'Artiste inconnu',
        album: track.album || '',
        duration: Number(track.duration) || 0,
        sourceType: 'playon' as const,
        streamUrl: `${baseUrl}${track.streamPath}`,
        artworkUrl: resolveAssetUrl(rawArt),
        format: 'ORIGINAL',
        genre: track.genre || 'Musique',
        year: Number(track.year) || undefined,
        addedAt: serverAddedAt ?? Date.now(),
        addedAtFromServer: serverAddedAt !== undefined,
        serverName: catalogPayload.serverName || parsed.hostname,
        serverId,
        externalId: trackId,
      },
    ];
  });

  const playlists: Playlist[] = playlistPayload.playlists.flatMap((playlist) => {
    const playlistId = normalizeTrackId(playlist.id);
    if (
      !playlistId ||
      typeof playlist.name !== 'string' ||
      !Array.isArray(playlist.trackIds)
    ) {
      return [];
    }
    return [
      {
        id: `pl-playon-${playlistId}`,
        name: playlist.name,
        description: playlist.description || '',
        trackIds: playlist.trackIds.map((rawId) => {
          const id = normalizeTrackId(rawId);
          return catalogIds.has(id) ? `playon-${id}` : id;
        }),
        createdAt: Number(playlist.createdAt) || Date.now(),
        updatedAt: Number(playlist.updatedAt) || Date.now(),
        sourceProvider: 'playon' as const,
        serverId,
        artworkUrl: resolveAssetUrl(
          extractPlayOnArtworkField(playlist as Record<string, unknown>)
        ),
      },
    ];
  });

  return {
    connectionId: serverId,
    serverName: catalogPayload.serverName || parsed.hostname,
    playlists,
    tracks,
    connectionMode: 'browser',
  };
}

export async function syncPlayOnServer(params: {
  serverUrl: string;
  token: string;
  connectionId?: string;
  connectionMode?: 'proxy' | 'browser';
  forceRefresh?: boolean;
}): Promise<ServerSyncResult> {
  if (params.connectionMode === 'browser') {
    return await syncPlayOnDirect(params);
  }

  const backend = await tryBackendJson<ServerSyncResult>('/api/playon/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      serverUrl: params.serverUrl.trim(),
      token: params.token.trim(),
      connectionId: params.connectionId,
      forceRefresh: Boolean(params.forceRefresh),
    }),
  });

  if (!backend.available) {
    return await syncPlayOnDirect(params);
  }
  if (!backend.ok || !backend.data) {
    throw new Error(backend.error || 'Synchronisation PlayOn refusée.');
  }

  const serverId = backend.data.connectionId || params.connectionId || `playon-${Date.now()}`;
  const now = Date.now();
  return {
    ...backend.data,
    connectionId: serverId,
    connectionMode: 'proxy',
    playlists: (backend.data.playlists || []).map((pl) => ({
      ...pl,
      createdAt: pl.createdAt || now,
      updatedAt: pl.updatedAt || now,
      sourceProvider: 'playon' as const,
      serverId: pl.serverId || serverId,
    })),
    tracks: (backend.data.tracks || []).map((t: Track) => ({
      ...t,
      serverId: t.serverId || serverId,
    })),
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
  return {
    connectionId: serverId,
    serverName: `Amazon Music (${new URL(baseUrl).hostname})`,
    playlists,
    tracks,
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

async function pushPlaylistDirect(params: {
  server: ServerConnection;
  playlistId?: string;
  playlistName: string;
  tracks: Track[];
}): Promise<{ ok: boolean; pushedCount: number; message: string }> {
  const { server, playlistName } = params;
  const tracks = params.tracks.slice(0, server.provider === 'playon' ? 10000 : 250);
  const cleanBase = server.serverUrl.trim().replace(/\/$/, '');
  const cfg = server.syncConfig || {};

  if (server.provider === 'playon') {
    const token = cfg.token?.trim();
    if (!cleanBase || !token) {
      throw new Error('Clé privée PlayOn manquante pour la synchronisation directe.');
    }
    const playlistId = (params.playlistId || '').trim();
    if (!/^[a-zA-Z0-9_-]{1,120}$/.test(playlistId)) {
      throw new Error('Identifiant de playlist PlayOn invalide.');
    }
    const syncResponse = await directRequestJson<{
      playlists?: Array<{ id?: string; trackIds?: string[] }>;
    }>(`${cleanBase}/api/integrations/streambridge/playlists`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        playlists: [
          {
            id: playlistId,
            name: playlistName,
            description: 'Playlist synchronisée depuis StreamBridge.',
            trackIds: tracks.map((track) => track.externalId || track.id || '').filter(Boolean),
          },
        ],
      }),
    });
    const pushedCount =
      syncResponse.playlists?.find((playlist) => playlist.id === playlistId)?.trackIds?.length || 0;
    return {
      ok: true,
      pushedCount,
      message: `Playlist "${playlistName}" synchronisée avec PlayOn (${pushedCount} référence(s)).`,
    };
  }

  if (server.provider === 'plex') {
    if (!cleanBase || !cfg.authToken) {
      throw new Error(
        'Jeton Plex manquant. Reconnectez ce serveur Plex pour envoyer des playlists depuis mobile.'
      );
    }
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'X-Plex-Token': cfg.authToken,
      'X-Plex-Client-Identifier': cfg.clientId || 'streambridge-mobile',
    };
    const rootRes = await fetch(`${cleanBase}/`, { headers });
    if (!rootRes.ok) {
      throw new Error(`Impossible de joindre le serveur Plex (HTTP ${rootRes.status}).`);
    }
    const rootInfo = (await rootRes.json()) as {
      MediaContainer?: { machineIdentifier?: string };
    };
    const machineId = rootInfo.MediaContainer?.machineIdentifier;
    if (!machineId) {
      throw new Error('Identifiant machine Plex introuvable.');
    }

    const ratingKeys: string[] = [];
    for (const tr of tracks) {
      if (tr.externalId && /^\d+$/.test(String(tr.externalId))) {
        ratingKeys.push(String(tr.externalId));
        continue;
      }
      if (tr.title) {
        try {
          const searchRes = await fetch(
            `${cleanBase}/search?query=${encodeURIComponent(tr.title)}&type=10`,
            { headers }
          );
          if (searchRes.ok) {
            const searchJson = (await searchRes.json()) as {
              MediaContainer?: { Metadata?: Array<{ ratingKey?: string }> };
            };
            const candidate = searchJson.MediaContainer?.Metadata?.[0];
            if (candidate?.ratingKey) {
              ratingKeys.push(String(candidate.ratingKey));
            }
          }
        } catch {
          // Skip unsearchable item
        }
      }
    }

    if (ratingKeys.length === 0) {
      throw new Error(
        'Aucun titre correspondant trouvé dans la bibliothèque Plex. Exportez en .m3u8 ou synchronisez d’abord les titres Plex.'
      );
    }

    const normalizedName = playlistName.trim().toLowerCase();
    let existingMatches: Array<{ ratingKey: string; title?: string; smart?: boolean | number }> = [];
    try {
      const existingRes = await fetch(`${cleanBase}/playlists?playlistType=audio`, { headers });
      if (existingRes.ok) {
        const existingJson = (await existingRes.json()) as {
          MediaContainer?: {
            Metadata?: Array<{ ratingKey?: string; title?: string; smart?: boolean | number }>;
          };
        };
        existingMatches = (existingJson.MediaContainer?.Metadata || []).filter(
          (pl): pl is { ratingKey: string; title?: string; smart?: boolean | number } =>
            Boolean(pl.ratingKey) &&
            !pl.smart &&
            String(pl.title || '').trim().toLowerCase() === normalizedName
        );
      }
    } catch {
      // Fallback to creating if listing fails
    }

    const addChunksToPlaylist = async (targetRatingKey: string, startIndex: number) => {
      for (let i = startIndex; i < ratingKeys.length; i += 80) {
        const chunk = ratingKeys.slice(i, i + 80);
        const chunkUri = `server://${machineId}/com.plexapp.plugins.library/library/metadata/${chunk.join(',')}`;
        const itemsRes = await fetch(
          `${cleanBase}/playlists/${encodeURIComponent(targetRatingKey)}/items?uri=${encodeURIComponent(chunkUri)}`,
          { method: 'PUT', headers }
        );
        if (!itemsRes.ok) {
          const fallbackRes = await fetch(
            `${cleanBase}/playlists/${encodeURIComponent(targetRatingKey)}?uri=${encodeURIComponent(chunkUri)}`,
            { method: 'PUT', headers }
          );
          if (!fallbackRes.ok) {
            throw new Error(`Mise à jour de playlist Plex refusée (HTTP ${fallbackRes.status}).`);
          }
        }
      }
    };

    if (existingMatches.length > 0) {
      const primaryKey = String(existingMatches[0].ratingKey);
      const clearRes = await fetch(
        `${cleanBase}/playlists/${encodeURIComponent(primaryKey)}/items`,
        { method: 'DELETE', headers }
      );
      if (!clearRes.ok && clearRes.status !== 404) {
        throw new Error(`Vidage de la playlist Plex refusé (HTTP ${clearRes.status}).`);
      }
      await addChunksToPlaylist(primaryKey, 0);

      for (const dup of existingMatches.slice(1)) {
        await fetch(`${cleanBase}/playlists/${encodeURIComponent(String(dup.ratingKey))}`, {
          method: 'DELETE',
          headers,
        }).catch(() => null);
      }

      return {
        ok: true,
        pushedCount: ratingKeys.length,
        message: `Playlist "${playlistName}" mise à jour sur Plex (${ratingKeys.length} titre(s)).`,
      };
    }

    const firstChunk = ratingKeys.slice(0, 80);
    const firstUri = `server://${machineId}/com.plexapp.plugins.library/library/metadata/${firstChunk.join(',')}`;
    const createUrl = `${cleanBase}/playlists?type=audio&title=${encodeURIComponent(
      playlistName
    )}&smart=0&uri=${encodeURIComponent(firstUri)}`;
    const createRes = await fetch(createUrl, { method: 'POST', headers });
    if (!createRes.ok) {
      throw new Error(`Création de playlist Plex refusée (HTTP ${createRes.status}).`);
    }
    if (ratingKeys.length > 80) {
      const createdJson = (await createRes.json().catch(() => null)) as {
        MediaContainer?: { Metadata?: Array<{ ratingKey?: string }> };
      } | null;
      const createdKey = createdJson?.MediaContainer?.Metadata?.[0]?.ratingKey;
      if (createdKey) {
        await addChunksToPlaylist(String(createdKey), 80);
      }
    }
    return {
      ok: true,
      pushedCount: ratingKeys.length,
      message: `Playlist "${playlistName}" créée sur Plex (${ratingKeys.length} titre(s)).`,
    };
  }

  if (server.provider === 'kodi') {
    const rpcUrl = cleanBase.endsWith('/jsonrpc') ? cleanBase : `${cleanBase}/jsonrpc`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (cfg.username || cfg.password) {
      headers.Authorization = `Basic ${btoa(`${cfg.username || ''}:${cfg.password || ''}`)}`;
    }
    const clearRes = await fetch(rpcUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        jsonrpc: '2.0',
        method: 'Playlist.Clear',
        params: { playlistid: 0 },
        id: 11,
      }),
    });
    if (!clearRes.ok) {
      throw new Error(`Kodi HTTP ${clearRes.status}`);
    }
    let pushedCount = 0;
    for (const tr of tracks) {
      let item: Record<string, unknown> | null = null;
      if (tr.externalId && /^\d+$/.test(String(tr.externalId))) {
        item = { songid: Number(tr.externalId) };
      } else if (tr.streamUrl && /^https?:\/\//i.test(tr.streamUrl)) {
        item = { file: tr.streamUrl };
      }
      if (item) {
        const addRes = await fetch(rpcUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            jsonrpc: '2.0',
            method: 'Playlist.Add',
            params: { playlistid: 0, item },
            id: 12 + pushedCount,
          }),
        });
        if (addRes.ok) pushedCount++;
      }
    }
    return {
      ok: true,
      pushedCount,
      message: `Playlist "${playlistName}" envoyée vers Kodi (${pushedCount} titre(s)).`,
    };
  }

  if (server.provider === 'subsonic') {
    if (!cleanBase || !cfg.username || !cfg.password) {
      throw new Error('Identifiants Subsonic manquants pour l’envoi direct.');
    }
    const buildSubUrl = (endpoint: string, pairs: Array<[string, string]>) => {
      const u = new URL(`${cleanBase}/rest/${endpoint}`);
      u.searchParams.set('u', cfg.username!);
      u.searchParams.set('p', cfg.password!);
      u.searchParams.set('v', '1.16.1');
      u.searchParams.set('c', 'StreamBridge');
      u.searchParams.set('f', 'json');
      for (const [k, v] of pairs) u.searchParams.append(k, v);
      return u.toString();
    };

    const songIds: string[] = [];
    for (const tr of tracks) {
      if (tr.externalId) {
        songIds.push(String(tr.externalId));
      } else if (tr.title) {
        try {
          const sRes = await fetch(
            buildSubUrl('search3.view', [['query', tr.title], ['songCount', '1']])
          );
          if (sRes.ok) {
            const sJson = (await sRes.json()) as {
              'subsonic-response'?: { searchResult3?: { song?: Array<{ id: string }> } };
            };
            const sid = sJson['subsonic-response']?.searchResult3?.song?.[0]?.id;
            if (sid) songIds.push(sid);
          }
        } catch {
          // Skip
        }
      }
    }
    if (songIds.length === 0) {
      throw new Error('Aucun morceau correspondant trouvé sur Subsonic.');
    }
    const pairs: Array<[string, string]> = [['name', playlistName]];
    for (const id of songIds) pairs.push(['songId', id]);
    const createRes = await fetch(buildSubUrl('createPlaylist.view', pairs));
    if (!createRes.ok) throw new Error(`Subsonic HTTP ${createRes.status}`);
    return {
      ok: true,
      pushedCount: songIds.length,
      message: `Playlist "${playlistName}" créée sur Subsonic (${songIds.length} titre(s)).`,
    };
  }

  if (server.provider === 'amazon' && cleanBase) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (cfg.token) headers.Authorization = `Bearer ${cfg.token}`;
    const res = await fetch(`${cleanBase}/playlists`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: playlistName,
        tracks: tracks.map((t) => ({
          title: t.title,
          artist: t.artist,
          album: t.album,
          streamUrl: t.streamUrl,
        })),
      }),
    });
    if (!res.ok) throw new Error(`Amazon Bridge HTTP ${res.status}`);
    return {
      ok: true,
      pushedCount: tracks.length,
      message: `Playlist "${playlistName}" exportée vers le serveur Bridge Amazon Music.`,
    };
  }

  throw new Error(
    'L’export direct vers serveur nécessite le proxy Web/Windows. Utilisez l’export .m3u8 ou .json sur mobile.'
  );
}

export async function pushPlaylistToServer(params: {
  connectionId: string;
  playlistId?: string;
  playlistName: string;
  tracks: Track[];
  server?: ServerConnection;
}): Promise<{ ok: boolean; pushedCount: number; message: string }> {
  if (params.server?.connectionMode === 'browser') {
    return await pushPlaylistDirect({
      server: params.server,
      playlistId: params.playlistId,
      playlistName: params.playlistName,
      tracks: params.tracks,
    });
  }

  const backend = await tryBackendJson<{ ok: boolean; pushedCount: number; message: string }>(
    '/api/servers/export-playlist',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        connectionId: params.connectionId,
        playlistId: params.playlistId,
        playlistName: params.playlistName,
        tracks: params.tracks.map((t) => ({
          id: t.id,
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
    if (params.server) {
      return await pushPlaylistDirect({
        server: params.server,
        playlistId: params.playlistId,
        playlistName: params.playlistName,
        tracks: params.tracks,
      });
    }
    throw new Error(
      'L’export direct vers serveur nécessite le proxy Web/Windows. Utilisez l’export .m3u8 ou .json sur mobile.'
    );
  }
  if (!backend.ok || !backend.data) {
    if (params.server && backend.error?.includes('expirée')) {
      return await pushPlaylistDirect({
        server: params.server,
        playlistId: params.playlistId,
        playlistName: params.playlistName,
        tracks: params.tracks,
      });
    }
    throw new Error(backend.error || 'Échec de l’export vers le serveur.');
  }
  return backend.data;
}

function notifyProxyConnectionReady(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('streambridge-proxy-ready'));
  }
}

export async function registerServerProxyConnection(
  server: ServerConnection,
  extraConnectionIds: string[] = []
): Promise<void> {
  if (server.connectionMode === 'browser' || !server.serverUrl) {
    return;
  }
  const candidateIds = Array.from(
    new Set(
      [server.connectionId || server.id, ...extraConnectionIds].filter((id) =>
        /^[a-f0-9]{16,32}$/i.test(id)
      )
    )
  );
  if (candidateIds.length === 0) return;

  let registeredAny = false;
  for (const connId of candidateIds) {
    if (verifiedProxyConnections.has(connId)) continue;
    const backend = await tryBackendJson<{ ok?: boolean }>('/api/proxy/reregister', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        connId,
        provider: server.provider,
        serverUrl: server.serverUrl,
        syncConfig: server.syncConfig,
      }),
    });
    if (!backend.available) {
      // Running without Express backend (Android APK / static mode): direct calls are used instead.
      proxyBackendUnavailable = true;
      return;
    }
    if (!backend.ok) {
      throw new Error(backend.error || 'Impossible de rétablir la connexion proxy.');
    }
    verifiedProxyConnections.add(connId);
    registeredAny = true;
  }
  if (registeredAny) {
    notifyProxyConnectionReady();
  }
}

export async function deletePlayOnPlaylist(params: {
  connectionId: string;
  playlistId: string;
  server?: ServerConnection;
}): Promise<void> {
  const deleteDirect = async () => {
    const cleanBase = params.server?.serverUrl?.trim().replace(/\/$/, '') || '';
    const token = params.server?.syncConfig?.token?.trim() || '';
    if (!cleanBase || !token) {
      throw new Error('Impossible de supprimer la playlist sur PlayOn (connexion directe incomplète).');
    }
    await directRequestJson(
      `${cleanBase}/api/integrations/streambridge/playlists/${encodeURIComponent(params.playlistId)}`,
      {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      }
    );
  };

  if (params.server?.connectionMode === 'browser') {
    await deleteDirect();
    return;
  }

  const query = new URLSearchParams({
    connectionId: params.connectionId,
    playlistId: params.playlistId,
  });
  const backend = await tryBackendJson<{ deleted?: boolean }>(
    `/api/servers/export-playlist?${query.toString()}`,
    { method: 'DELETE' }
  );
  if (!backend.available && params.server) {
    await deleteDirect();
    return;
  }
  if (!backend.available || !backend.ok) {
    throw new Error(backend.error || 'Impossible de supprimer la playlist sur PlayOn.');
  }
}

const verifiedProxyConnections = new Set<string>();
let proxyBackendUnavailable = false;

export function findServerForTrack(
  track: Track,
  servers: ServerConnection[]
): ServerConnection | undefined {
  let connId = '';
  if (track.streamUrl && track.streamUrl.startsWith('/api/proxy/stream?')) {
    try {
      const q = new URLSearchParams(track.streamUrl.split('?')[1] || '');
      connId = q.get('conn') || '';
    } catch {
      // Ignore parse error
    }
  }
  const sameProviderServers = servers.filter((s) => s.provider === track.sourceType);
  return (
    (track.serverId ? servers.find((s) => s.id === track.serverId) : undefined) ||
    (connId ? servers.find((s) => s.connectionId === connId) : undefined) ||
    (sameProviderServers.length === 1 ? sameProviderServers[0] : undefined)
  );
}

export function resolvePlayOnDirectStreamUrl(
  track: Track,
  servers: ServerConnection[]
): { url: string; headers?: Record<string, string> } {
  const srv = findServerForTrack(track, servers);
  const token = srv?.syncConfig?.token?.trim();
  const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
  let url = track.streamUrl || '';

  if (url.startsWith('/api/proxy/stream?') && srv?.serverUrl) {
    try {
      const q = new URLSearchParams(url.split('?')[1] || '');
      const relPath = q.get('path') || '';
      if (relPath.startsWith('/')) {
        url = `${srv.serverUrl.trim().replace(/\/$/, '')}${relPath}`;
      }
    } catch {
      // Keep original URL
    }
  } else if (url.startsWith('/') && !url.startsWith('/api/') && srv?.serverUrl) {
    url = `${srv.serverUrl.trim().replace(/\/$/, '')}${url}`;
  }

  return { url, headers };
}

let activePlayOnTempFilePath: string | null = null;
let activePlayOnBlobUrl: string | null = null;

export function releaseActivePlayOnPlaybackTemp(): void {
  if (activePlayOnBlobUrl) {
    try {
      URL.revokeObjectURL(activePlayOnBlobUrl);
    } catch {
      // Ignore
    }
    activePlayOnBlobUrl = null;
  }
  if (activePlayOnTempFilePath) {
    const pathToDelete = activePlayOnTempFilePath;
    activePlayOnTempFilePath = null;
    const native = getNativeMediaVolumePlugin();
    if (native?.plugin.deleteTempFile) {
      void Promise.resolve(native.plugin.deleteTempFile({ path: pathToDelete })).catch(() => {});
    }
  }
}

export async function preparePlayOnDirectAudioUrl(
  track: Track,
  servers: ServerConnection[]
): Promise<string> {
  const { url, headers } = resolvePlayOnDirectStreamUrl(track, servers);
  if (!url || url.startsWith('blob:')) return url;
  if (url.startsWith('/api/proxy/stream?')) return url;

  const native = getNativeMediaVolumePlugin();
  if (native?.plugin.downloadUrlToTempFile && /^https?:\/\//i.test(url)) {
    const downloaded = await native.plugin.downloadUrlToTempFile({ url, headers });
    if (downloaded?.path) {
      releaseActivePlayOnPlaybackTemp();
      activePlayOnTempFilePath = downloaded.path;
      return native.convertFileSrc(downloaded.path);
    }
  }

  if (headers && /^https?:\/\//i.test(url)) {
    const res = await fetch(url, { headers });
    if (!res.ok) {
      throw new Error(`Lecture PlayOn refusée (HTTP ${res.status}).`);
    }
    const blob = await res.blob();
    if (!blob || blob.size === 0) {
      throw new Error('Fichier audio PlayOn vide reçu.');
    }
    releaseActivePlayOnPlaybackTemp();
    activePlayOnBlobUrl = URL.createObjectURL(blob);
    return activePlayOnBlobUrl;
  }

  return url;
}

export function invalidateProxyConnection(streamUrl?: string): void {
  if (!streamUrl || !streamUrl.startsWith('/api/proxy/stream?')) return;
  try {
    const q = new URLSearchParams(streamUrl.split('?')[1] || '');
    const connId = q.get('conn');
    if (connId) verifiedProxyConnections.delete(connId);
  } catch {
    // Ignore parse error
  }
}

export function isProxyConnectionVerified(streamUrl?: string): boolean {
  if (!streamUrl || !streamUrl.startsWith('/api/proxy/stream?')) return false;
  try {
    const q = new URLSearchParams(streamUrl.split('?')[1] || '');
    const connId = q.get('conn');
    return Boolean(connId && verifiedProxyConnections.has(connId));
  } catch {
    return false;
  }
}

export async function ensureProxyConnection(
  track: Track,
  servers: ServerConnection[]
): Promise<void> {
  if (
    proxyBackendUnavailable ||
    track.isOffline ||
    !track.streamUrl ||
    !track.streamUrl.startsWith('/api/proxy/stream?')
  ) {
    return;
  }
  let connId = '';
  try {
    const q = new URLSearchParams(track.streamUrl.split('?')[1] || '');
    connId = q.get('conn') || '';
  } catch {
    return;
  }
  if (!connId || verifiedProxyConnections.has(connId)) return;

  const srv = findServerForTrack(track, servers);
  if (!srv || !srv.serverUrl) return;

  const backend = await tryBackendJson<{ ok?: boolean }>('/api/proxy/reregister', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      connId,
      provider: srv.provider,
      serverUrl: srv.serverUrl,
      syncConfig: srv.syncConfig,
    }),
  });
  if (!backend.available) {
    proxyBackendUnavailable = true;
    return;
  }
  if (backend.ok) {
    verifiedProxyConnections.add(connId);
    notifyProxyConnectionReady();
  }
}

export async function fetchPlexTrackGenres(
  server: ServerConnection
): Promise<Record<string, string[]>> {
  if (server.provider !== 'plex' || !server.serverUrl || !server.syncConfig?.authToken) {
    return {};
  }

  const authToken = server.syncConfig.authToken;
  const clientId = server.syncConfig.clientId || 'streambridge-web';
  const selectedSectionKeys = server.syncConfig.selectedSectionKeys || [];

  if (server.connectionMode !== 'browser') {
    const backend = await tryBackendJson<{ genresByExternalId?: Record<string, string[]> }>(
      '/api/plex/genres',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serverUrl: server.serverUrl,
          authToken,
          clientId,
          selectedSectionKeys,
        }),
      }
    );
    if (backend.available && backend.ok && backend.data?.genresByExternalId) {
      return backend.data.genresByExternalId;
    }
    if (backend.available) {
      return {};
    }
  }

  const cleanBase = server.serverUrl.trim().replace(/\/$/, '');
  const headers = {
    Accept: 'application/json',
    'X-Plex-Token': authToken,
    'X-Plex-Client-Identifier': clientId,
  };

  try {
    const sectionsRes = await fetch(`${cleanBase}/library/sections`, { headers });
    if (!sectionsRes.ok) return {};
    const sectionsJson = await sectionsRes.json();
    const musicSections = (sectionsJson.MediaContainer?.Directory || []).filter(
      (d: { type?: string }) => d.type === 'artist'
    );
    const targets =
      selectedSectionKeys.length > 0
        ? musicSections.filter((s: { key: string }) =>
            selectedSectionKeys.includes(String(s.key))
          )
        : musicSections;

    const genresByExternalId: Record<string, string[]> = {};
    const addGenre = (rk: string, title: string) => {
      const clean = title.trim();
      if (!rk || !clean) return;
      const arr = genresByExternalId[rk] || (genresByExternalId[rk] = []);
      if (!arr.some((x) => x.toLowerCase() === clean.toLowerCase())) {
        arr.push(clean);
      }
    };

    const extractPlexGenreKey = (rawKey: string, fastKey?: string): string => {
      if (fastKey) {
        const m = fastKey.match(/[?&](?:album\.)?genre=([^&]+)/i);
        if (m?.[1]) return decodeURIComponent(m[1]);
      }
      const rm = rawKey.match(/[?&](?:album\.)?genre=([^&]+)/i);
      if (rm?.[1]) return decodeURIComponent(rm[1]);
      if (rawKey.startsWith('/')) {
        return rawKey.split('/').filter(Boolean).pop() || '';
      }
      return rawKey.trim();
    };

    for (const sec of targets) {
      let genreDirs: Array<{ key?: string; fastKey?: string; title?: string }> = [];
      const gTypeRes = await fetch(
        `${cleanBase}/library/sections/${encodeURIComponent(sec.key)}/genre?type=10`,
        { headers }
      )
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null);
      genreDirs = gTypeRes?.MediaContainer?.Directory || [];
      if (genreDirs.length === 0) {
        const gSecRes = await fetch(
          `${cleanBase}/library/sections/${encodeURIComponent(sec.key)}/genre`,
          { headers }
        )
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null);
        genreDirs = gSecRes?.MediaContainer?.Directory || [];
      }

      for (let idx = 0; idx < genreDirs.length; idx += 4) {
        const chunk = genreDirs.slice(idx, idx + 4);
        await Promise.all(
          chunk.map(async (dir) => {
            const genreTitle = String(dir.title || '').trim();
            const genreKey = extractPlexGenreKey(String(dir.key || ''), dir.fastKey);
            if (!genreTitle || !genreKey) return;

            let matchedCount = 0;
            const gPageSize = 1000;
            for (let start = 0; start < 5000; start += gPageSize) {
              const gTracksRes = await fetch(
                `${cleanBase}/library/sections/${encodeURIComponent(sec.key)}/all?type=10&genre=${encodeURIComponent(genreKey)}&X-Plex-Container-Start=${start}&X-Plex-Container-Size=${gPageSize}`,
                { headers }
              )
                .then((r) => (r.ok ? r.json() : null))
                .catch(() => null);
              const items = gTracksRes?.MediaContainer?.Metadata || [];
              for (const item of items) {
                if (item.ratingKey) {
                  matchedCount++;
                  addGenre(String(item.ratingKey), genreTitle);
                }
              }
              const totalSize = Number(gTracksRes?.MediaContainer?.totalSize || 0);
              if (items.length < gPageSize || (totalSize > 0 && start + items.length >= totalSize)) {
                break;
              }
            }

            if (matchedCount === 0 && dir.fastKey) {
              const sep = dir.fastKey.includes('?') ? '&' : '?';
              const fallbackRes = await fetch(
                `${cleanBase}${dir.fastKey}${sep}type=10&X-Plex-Container-Start=0&X-Plex-Container-Size=2000`,
                { headers }
              )
                .then((r) => (r.ok ? r.json() : null))
                .catch(() => null);
              for (const item of fallbackRes?.MediaContainer?.Metadata || []) {
                if (item.ratingKey) {
                  addGenre(String(item.ratingKey), genreTitle);
                }
              }
            }
          })
        );
      }
    }

    return genresByExternalId;
  } catch {
    return {};
  }
}

export interface ServerSearchResult {
  serverId: string;
  serverName: string;
  provider: ServerConnection['provider'];
  tracks: Track[];
  error?: string;
}

const directPlayOnCatalogCache = new Map<
  string,
  { fetchedAt: number; serverName: string; tracks: Track[] }
>();
const DIRECT_PLAYON_CACHE_TTL_MS = 45_000;

function matchesSearchQuery(queryLower: string, fields: Array<unknown>): boolean {
  return fields.some((f) =>
    typeof f === 'string'
      ? f.toLowerCase().includes(queryLower)
      : typeof f === 'number'
      ? String(f).includes(queryLower)
      : false
  );
}

async function searchServerDirect(
  server: ServerConnection,
  query: string,
  options: {
    limit: number;
    preferredFormat: AudioQualityFormat;
    preferredBitrate: AudioBitrate;
    signal?: AbortSignal;
  }
): Promise<Track[]> {
  const { limit, preferredFormat, preferredBitrate, signal } = options;
  const cleanBase = server.serverUrl.trim().replace(/\/$/, '');
  const cfg = server.syncConfig || {};
  const qLower = query.toLowerCase();

  if (server.provider === 'plex') {
    const authToken = (cfg.authToken || '').trim();
    const clientId = (cfg.clientId || 'streambridge-web').trim();
    if (!authToken) throw new Error('Jeton Plex manquant.');
    const headers = {
      Accept: 'application/json',
      'X-Plex-Token': authToken,
      'X-Plex-Client-Identifier': clientId,
      'X-Plex-Product': 'StreamBridge',
    };
    const enc = encodeURIComponent(query);
    type PlexItem = {
      ratingKey?: string;
      title?: string;
      grandparentTitle?: string;
      originalTitle?: string;
      parentTitle?: string;
      parentGenre?: string;
      Genre?: Array<{ tag?: string }>;
      year?: number;
      parentYear?: number;
      duration?: number;
      addedAt?: number;
      thumb?: string;
      parentThumb?: string;
      grandparentThumb?: string;
      Media?: Array<{
        audioCodec?: string;
        bitrate?: number;
        Part?: Array<{ key?: string; size?: number; container?: string }>;
      }>;
    };
    const [directRes, hubsRes] = await Promise.all([
      fetch(
        `${cleanBase}/search?query=${enc}&type=10&X-Plex-Container-Start=0&X-Plex-Container-Size=${limit}`,
        { headers, signal }
      )
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null) as Promise<{
        MediaContainer?: { Metadata?: PlexItem[] };
      } | null>,
      fetch(
        `${cleanBase}/hubs/search?query=${enc}&limit=${Math.min(limit, 40)}&includeCollections=0`,
        { headers, signal }
      )
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null) as Promise<{
        MediaContainer?: { Hub?: Array<{ type?: string; Metadata?: PlexItem[] }> };
      } | null>,
    ]);

    const seen = new Map<string, Track>();
    const pushItem = (item: PlexItem) => {
      if (seen.size >= limit) return;
      const part = item.Media?.[0]?.Part?.[0];
      if (!part?.key || !item.ratingKey) return;
      const rk = String(item.ratingKey);
      const id = `plex-${rk}`;
      if (seen.has(id)) return;
      const thumb = item.parentThumb || item.thumb || item.grandparentThumb;
      const rawFormat = (item.Media?.[0]?.audioCodec || part.container || preferredFormat).toUpperCase();
      const format = rawFormat === 'M4A' || rawFormat === 'AAC' ? 'MP4' : rawFormat;
      const genres = (item.Genre || [])
        .map((g) => g.tag?.trim())
        .filter((g): g is string => Boolean(g));
      const serverAddedAt = parseServerTimestampMs(item.addedAt);
      seen.set(id, {
        id,
        externalId: rk,
        title: item.title || 'Piste Plex',
        artist: item.grandparentTitle || item.originalTitle || 'Artiste Plex',
        album: item.parentTitle || 'Plex Music',
        duration: item.duration ? Math.round(item.duration / 1000) : 0,
        sourceType: 'plex',
        streamUrl: `${cleanBase}${part.key}${part.key.includes('?') ? '&' : '?'}X-Plex-Token=${encodeURIComponent(authToken)}`,
        artworkUrl: thumb
          ? `${cleanBase}${thumb}${thumb.includes('?') ? '&' : '?'}X-Plex-Token=${encodeURIComponent(authToken)}`
          : undefined,
        format,
        bitrate: item.Media?.[0]?.bitrate
          ? `${Math.max(item.Media[0].bitrate, preferredBitrate)} kbps`
          : `${preferredBitrate} kbps`,
        fileSize: part.size,
        genre: genres[0] || item.parentGenre?.trim() || 'Plex Server',
        genres: genres.length > 0 ? genres : undefined,
        year: item.parentYear || item.year,
        addedAt: serverAddedAt ?? Date.now(),
        addedAtFromServer: serverAddedAt !== undefined,
        serverId: server.id,
        serverName: server.name,
      });
    };

    for (const item of directRes?.MediaContainer?.Metadata || []) pushItem(item);
    const albumKeys: string[] = [];
    for (const hub of hubsRes?.MediaContainer?.Hub || []) {
      if (hub.type === 'track') {
        for (const item of hub.Metadata || []) pushItem(item);
      } else if (hub.type === 'album') {
        for (const item of hub.Metadata || []) {
          if (item.ratingKey && albumKeys.length < 3) albumKeys.push(String(item.ratingKey));
        }
      }
    }
    if (seen.size < limit && albumKeys.length > 0) {
      const albRes = await Promise.all(
        albumKeys.map((k) =>
          fetch(`${cleanBase}/library/metadata/${encodeURIComponent(k)}/children`, {
            headers,
            signal,
          })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null) as Promise<{
            MediaContainer?: { Metadata?: PlexItem[] };
          } | null>
        )
      );
      for (const alb of albRes) {
        for (const item of alb?.MediaContainer?.Metadata || []) pushItem(item);
      }
    }
    return Array.from(seen.values());
  }

  if (server.provider === 'kodi') {
    const rpcUrl = cleanBase.endsWith('/jsonrpc') ? cleanBase : `${cleanBase}/jsonrpc`;
    const rootBase = cleanBase.replace(/\/jsonrpc$/, '');
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    const username = (cfg.username || '').trim();
    const password = (cfg.password || '').trim();
    if (username || password) {
      headers.Authorization = `Basic ${btoa(`${username}:${password}`)}`;
    }
    const resp = await directRequestJson<{
      result?: {
        songs?: Array<{
          songid: number;
          title?: string;
          label?: string;
          artist?: string[];
          album?: string;
          duration?: number;
          file?: string;
          thumbnail?: string;
          genre?: string[];
          year?: number;
          dateadded?: string;
        }>;
      };
      error?: { message?: string };
    }>(rpcUrl, {
      method: 'POST',
      headers,
      timeoutMs: 10000,
      body: JSON.stringify({
        jsonrpc: '2.0',
        method: 'AudioLibrary.GetSongs',
        params: {
          filter: {
            or: [
              { field: 'title', operator: 'contains', value: query },
              { field: 'artist', operator: 'contains', value: query },
              { field: 'album', operator: 'contains', value: query },
              { field: 'genre', operator: 'contains', value: query },
            ],
          },
          properties: ['title', 'artist', 'album', 'duration', 'file', 'thumbnail', 'genre', 'year', 'dateadded'],
          limits: { start: 0, end: limit },
        },
        id: 1,
      }),
    });
    if (resp.error) throw new Error(resp.error.message || 'Erreur Kodi.');
    return (resp.result?.songs || [])
      .filter((s) => Boolean(s.file))
      .slice(0, limit)
      .map((s) => {
        const ext = s.file!.split('.').pop()?.toUpperCase();
        const serverAddedAt = parseServerTimestampMs(s.dateadded);
        return {
          id: `kodi-${server.id.slice(0, 6)}-${s.songid}`,
          externalId: String(s.songid),
          title: s.title || s.label || 'Piste Kodi',
          artist: Array.isArray(s.artist) && s.artist.length > 0 ? s.artist.join(', ') : 'Artiste Kodi',
          album: s.album || 'Kodi AudioLibrary',
          duration: s.duration || 0,
          sourceType: 'kodi',
          streamUrl: `${rootBase}/vfs/${encodeURIComponent(s.file!)}`,
          artworkUrl: s.thumbnail ? `${rootBase}/image/${encodeURIComponent(s.thumbnail)}` : undefined,
          format: ext && ext.length <= 5 ? ext : 'FLAC',
          genre: Array.isArray(s.genre) && s.genre[0] ? s.genre[0] : 'Kodi',
          genres: Array.isArray(s.genre) && s.genre.length > 0 ? s.genre : undefined,
          year: s.year && s.year > 0 ? s.year : undefined,
          addedAt: serverAddedAt ?? Date.now(),
          addedAtFromServer: serverAddedAt !== undefined,
          serverId: server.id,
          serverName: server.name,
        };
      });
  }

  if (server.provider === 'subsonic') {
    const username = (cfg.username || '').trim();
    const password = (cfg.password || '').trim();
    if (!username || !password) throw new Error('Identifiants Subsonic manquants.');
    const u = new URL(`${cleanBase}/rest/search3.view`);
    u.searchParams.set('u', username);
    u.searchParams.set('p', password);
    u.searchParams.set('v', '1.16.1');
    u.searchParams.set('c', 'StreamBridge');
    u.searchParams.set('f', 'json');
    u.searchParams.set('query', query);
    u.searchParams.set('songCount', String(limit));
    u.searchParams.set('albumCount', '10');
    u.searchParams.set('artistCount', '10');

    const resp = await directRequestJson<{
      'subsonic-response'?: {
        status?: string;
        error?: { message?: string };
        searchResult3?: {
          song?: Array<{
            id: string;
            title: string;
            artist?: string;
            album?: string;
            duration?: number;
            suffix?: string;
            bitRate?: number;
            size?: number;
            coverArt?: string;
            genre?: string;
            year?: number;
            created?: string;
          }>;
        };
      };
    }>(u.toString(), { timeoutMs: 10000 });
    if (resp['subsonic-response']?.status === 'failed') {
      throw new Error(resp['subsonic-response'].error?.message || 'Recherche Subsonic refusée.');
    }
    const buildSubAuth = (endpoint: string, id: string) => {
      const su = new URL(`${cleanBase}/rest/${endpoint}`);
      su.searchParams.set('u', username);
      su.searchParams.set('p', password);
      su.searchParams.set('v', '1.16.1');
      su.searchParams.set('c', 'StreamBridge');
      su.searchParams.set('id', id);
      return su.toString();
    };
    return (resp['subsonic-response']?.searchResult3?.song || [])
      .slice(0, limit)
      .map((entry) => {
        const serverAddedAt = parseServerTimestampMs(entry.created);
        return {
          id: `sub-${server.id.slice(0, 6)}-${entry.id}`,
          externalId: entry.id,
          title: entry.title,
          artist: entry.artist || 'Artiste Subsonic',
          album: entry.album || 'Subsonic',
          duration: entry.duration || 0,
          sourceType: 'subsonic',
          streamUrl: buildSubAuth('stream.view', entry.id),
          artworkUrl: entry.coverArt ? buildSubAuth('getCoverArt.view', entry.coverArt) : undefined,
          format: (entry.suffix || 'MP3').toUpperCase(),
          bitrate: entry.bitRate ? `${entry.bitRate} kbps` : undefined,
          fileSize: entry.size,
          genre: entry.genre?.trim() || 'Subsonic',
          year: entry.year && entry.year > 0 ? entry.year : undefined,
          addedAt: serverAddedAt ?? Date.now(),
          addedAtFromServer: serverAddedAt !== undefined,
          serverId: server.id,
          serverName: server.name,
        };
      });
  }

  if (server.provider === 'playon') {
    const token = (cfg.token || '').trim();
    if (!token) throw new Error('Clé privée PlayOn manquante.');
    let cached = directPlayOnCatalogCache.get(cleanBase);
    if (!cached || Date.now() - cached.fetchedAt > DIRECT_PLAYON_CACHE_TTL_MS) {
      const payload = await directRequestJson<{
        serverName?: string;
        tracks?: Array<Record<string, unknown>>;
      }>(`${cleanBase}/api/integrations/streambridge/catalog`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        timeoutMs: 12000,
      });
      const parsedTracks: Track[] = (Array.isArray(payload.tracks) ? payload.tracks : []).flatMap(
        (tr) => {
          const trackId =
            typeof tr.id === 'string'
              ? tr.id.trim()
              : typeof tr.id === 'number' && Number.isFinite(tr.id)
              ? String(tr.id)
              : '';
          const streamPath = typeof tr.streamPath === 'string' ? tr.streamPath : '';
          if (
            !trackId ||
            typeof tr.title !== 'string' ||
            !streamPath.startsWith('/api/integrations/streambridge/stream/')
          ) {
            return [];
          }
          const rawArt = extractPlayOnArtworkField(tr);
          const resolvedArt = rawArt
            ? /^https?:\/\//i.test(rawArt)
              ? rawArt
              : `${cleanBase}${rawArt.startsWith('/') ? rawArt : `/${rawArt}`}`
            : undefined;
          const serverAddedAt = extractPlayOnTrackTimestamp(tr);
          return [
            {
              id: `playon-${trackId}`,
              externalId: trackId,
              title: tr.title,
              artist: typeof tr.artist === 'string' ? tr.artist : 'Artiste inconnu',
              album: typeof tr.album === 'string' ? tr.album : '',
              duration: Number(tr.duration) || 0,
              sourceType: 'playon',
              streamUrl: `${cleanBase}${streamPath}`,
              artworkUrl: resolvedArt,
              format: 'ORIGINAL',
              genre: typeof tr.genre === 'string' ? tr.genre : 'Musique',
              year: Number(tr.year) || undefined,
              addedAt: serverAddedAt ?? Date.now(),
              addedAtFromServer: serverAddedAt !== undefined,
              serverId: server.id,
              serverName: payload.serverName || server.name,
            },
          ];
        }
      );
      cached = {
        fetchedAt: Date.now(),
        serverName: payload.serverName || server.name,
        tracks: parsedTracks,
      };
      directPlayOnCatalogCache.set(cleanBase, cached);
      if (directPlayOnCatalogCache.size > 10) {
        const oldestKey = directPlayOnCatalogCache.keys().next().value;
        if (oldestKey) directPlayOnCatalogCache.delete(oldestKey);
      }
    }
    return cached.tracks
      .filter((t) => matchesSearchQuery(qLower, [t.title, t.artist, t.album, t.genre, t.year]))
      .slice(0, limit);
  }

  if (server.provider === 'amazon') {
    const token = (cfg.token || '').trim();
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const payload = await directRequestJson<{
      playlists?: Array<{
        name: string;
        tracks?: Array<{
          id?: string;
          title: string;
          artist?: string;
          album?: string;
          duration?: number;
          streamUrl: string;
          artworkUrl?: string;
          format?: string;
        }>;
      }>;
    }>(`${cleanBase}/playlists`, { headers, timeoutMs: 10000 });
    const results: Track[] = [];
    for (const pl of payload.playlists || []) {
      for (const tr of pl.tracks || []) {
        if (results.length >= limit) break;
        if (!matchesSearchQuery(qLower, [tr.title, tr.artist, tr.album, pl.name])) continue;
        results.push({
          id: `amz-${server.id.slice(0, 6)}-${tr.id || `${tr.title}-${tr.artist || ''}`}`,
          externalId: tr.id,
          title: tr.title,
          artist: tr.artist || 'Amazon Music',
          album: tr.album || pl.name,
          duration: tr.duration || 0,
          sourceType: 'amazon',
          streamUrl: tr.streamUrl.startsWith('/') ? `${cleanBase}${tr.streamUrl}` : tr.streamUrl,
          artworkUrl: tr.artworkUrl,
          format: tr.format || 'AAC',
          genre: 'Amazon Music',
          addedAt: Date.now(),
          serverId: server.id,
          serverName: server.name,
        });
      }
    }
    return results;
  }

  return [];
}

export async function searchConnectedServer(
  server: ServerConnection,
  query: string,
  options: {
    limit?: number;
    preferredFormat?: AudioQualityFormat;
    preferredBitrate?: AudioBitrate;
    signal?: AbortSignal;
  } = {}
): Promise<ServerSearchResult> {
  const cleanQuery = query.trim();
  const limit = options.limit ?? 60;
  const preferredFormat = options.preferredFormat ?? server.preferredFormat ?? 'mp3';
  const preferredBitrate = options.preferredBitrate ?? server.preferredBitrate ?? 320;

  if (cleanQuery.length < 2 || !server.serverUrl) {
    return {
      serverId: server.id,
      serverName: server.name,
      provider: server.provider,
      tracks: [],
    };
  }

  try {
    let tracks: Track[] = [];
    const preferDirect =
      server.connectionMode === 'browser' ||
      proxyBackendUnavailable ||
      Boolean(getNativeMediaVolumePlugin());

    if (!preferDirect) {
      const backend = await tryBackendJson<{ connectionId?: string; tracks?: Track[] }>(
        '/api/servers/search',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: options.signal,
          body: JSON.stringify({
            provider: server.provider,
            serverUrl: server.serverUrl,
            connectionId: server.connectionId,
            query: cleanQuery,
            limit,
            preferredFormat,
            preferredBitrate,
            syncConfig: server.syncConfig || {},
          }),
        }
      );

      if (backend.available && backend.ok && backend.data) {
        tracks = (backend.data.tracks || []).map((tr) => ({
          ...tr,
          serverId: server.id,
          serverName: tr.serverName || server.name,
        }));
        return {
          serverId: server.id,
          serverName: server.name,
          provider: server.provider,
          tracks,
        };
      }

      if (!backend.available) {
        proxyBackendUnavailable = true;
      }
      // If proxy rejected (e.g. private LAN/Tailscale IP) or is unavailable, try direct request
    }

    if (options.signal?.aborted) {
      return {
        serverId: server.id,
        serverName: server.name,
        provider: server.provider,
        tracks: [],
      };
    }

    tracks = await searchServerDirect(server, cleanQuery, {
      limit,
      preferredFormat,
      preferredBitrate,
      signal: options.signal,
    });

    return {
      serverId: server.id,
      serverName: server.name,
      provider: server.provider,
      tracks,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {
        serverId: server.id,
        serverName: server.name,
        provider: server.provider,
        tracks: [],
      };
    }
    return {
      serverId: server.id,
      serverName: server.name,
      provider: server.provider,
      tracks: [],
      error: err instanceof Error ? err.message : 'Serveur inaccessible.',
    };
  }
}

export async function searchAllConnectedServers(
  servers: ServerConnection[],
  query: string,
  options: {
    limitPerServer?: number;
    preferredFormat?: AudioQualityFormat;
    preferredBitrate?: AudioBitrate;
    signal?: AbortSignal;
  } = {}
): Promise<ServerSearchResult[]> {
  const cleanQuery = query.trim();
  if (cleanQuery.length < 2 || servers.length === 0) return [];

  const eligible = servers.filter(
    (s) => Boolean(s.serverUrl?.trim()) && ['plex', 'kodi', 'subsonic', 'playon', 'amazon'].includes(s.provider)
  );
  if (eligible.length === 0) return [];

  const settled = await Promise.allSettled(
    eligible.map((srv) =>
      searchConnectedServer(srv, cleanQuery, {
        limit: options.limitPerServer ?? 60,
        preferredFormat: options.preferredFormat,
        preferredBitrate: options.preferredBitrate,
        signal: options.signal,
      })
    )
  );

  return settled.map((res, idx) => {
    const srv = eligible[idx];
    if (res.status === 'fulfilled') return res.value;
    return {
      serverId: srv.id,
      serverName: srv.name,
      provider: srv.provider,
      tracks: [],
      error: res.reason instanceof Error ? res.reason.message : 'Erreur de recherche.',
    };
  });
}


