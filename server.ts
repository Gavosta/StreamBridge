import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fsSync from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';
import express from 'express';
import type { Request, Response } from 'express';

function readCliArg(name: string): string | undefined {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === name && args[i + 1]) return args[i + 1];
    if (arg.startsWith(`${name}=`)) return arg.slice(name.length + 1);
  }
  return undefined;
}

const DEFAULT_PORT = 4178;
const cliPort = readCliArg('--port');
const cliHost = readCliArg('--host');
const hasExplicitPort = Boolean(cliPort || process.env.PORT);
const parsedPort = Number(cliPort || process.env.PORT);
const PORT =
  Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535
    ? parsedPort
    : DEFAULT_PORT;
const HOST = cliHost || process.env.HOST || '0.0.0.0';
const APP_ROOT = process.env.STREAMBRIDGE_ROOT
  ? path.resolve(process.env.STREAMBRIDGE_ROOT)
  : process.cwd();

interface RegisteredConnection {
  id: string;
  provider: 'plex' | 'kodi' | 'amazon' | 'jellyfin' | 'subsonic' | 'playon';
  baseUrl: string;
  headers: Record<string, string>;
  queryAuth?: Record<string, string>;
  createdAt: number;
}

const connectionRegistry = new Map<string, RegisteredConnection>();
const playOnCatalogCache = new Map<
  string,
  {
    fetchedAt: number;
    serverName: string;
    tracks: Array<Record<string, unknown>>;
  }
>();
const PLAYON_CATALOG_CACHE_TTL_MS = 45_000;

function isPrivateOrBlockedIp(ip: string): boolean {
  const clean = ip.replace(/^::ffff:/i, '');
  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map((n) => Number(n));
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (net.isIPv6(clean)) {
    const lower = clean.toLowerCase();
    if (
      lower === '::1' ||
      lower === '::' ||
      lower.startsWith('fe80:') ||
      lower.startsWith('fc') ||
      lower.startsWith('fd')
    ) {
      return true;
    }
    return false;
  }
  return true;
}

async function assertSafeExternalUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('URL de serveur invalide.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Seuls les protocoles HTTP et HTTPS sont autorisés.');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (hostname === 'metadata.google.internal' || hostname === '169.254.169.254') {
    throw new Error('Adresse interne non autorisée.');
  }

  const isLocalDesktop = process.env.STREAMBRIDGE_LOCAL_DESKTOP === '1';
  if (isLocalDesktop) {
    return parsed;
  }

  if (
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error(
      'Adresse locale ou privée détectée. Depuis le cloud, utilisez une URL HTTPS publique (Plex Relay, Cloudflare Tunnel, Tailscale Funnel) ou activez la connexion directe.'
    );
  }

  if (net.isIP(hostname)) {
    if (isPrivateOrBlockedIp(hostname)) {
      throw new Error(
        'Adresse IP privée/locale bloquée côté serveur cloud. Utilisez un tunnel HTTPS public ou la connexion directe sur votre réseau local.'
      );
    }
    return parsed;
  }

  try {
    const records = await dns.lookup(hostname, { all: true });
    for (const rec of records) {
      if (isPrivateOrBlockedIp(rec.address)) {
        if (hostname.endsWith('.ts.net')) {
          throw new Error(
            'Cette adresse Tailscale (*.ts.net) résout vers une adresse IP privée, inaccessible depuis le serveur cloud. Activez Tailscale Funnel sur PlayOn, utilisez la Connexion Directe sur un appareil connecté à Tailscale, ou utilisez une URL HTTPS publique.'
          );
        }
        throw new Error(
          'Ce nom de domaine pointe vers une adresse IP privée. Utilisez un accès HTTPS public ou la connexion directe.'
        );
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('adresse IP')) {
      throw err;
    }
    throw new Error(`Impossible de résoudre le domaine "${hostname}".`);
  }

  return parsed;
}

function registerConnection(
  conn: Omit<RegisteredConnection, 'id' | 'createdAt'>,
  preferredId?: string
): string {
  const id =
    preferredId && /^[a-f0-9]{16,32}$/i.test(preferredId)
      ? preferredId
      : crypto.randomBytes(12).toString('hex');
  connectionRegistry.set(id, {
    ...conn,
    id,
    createdAt: Date.now(),
  });
  return id;
}

function getAppBaseUrl(req: Request): string {
  if (process.env.APP_URL) {
    return process.env.APP_URL.replace(/\/$/, '');
  }
  const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
  const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

function buildStreamProxyUrl(connId: string, trackPath: string): string {
  return `/api/proxy/stream?conn=${encodeURIComponent(connId)}&path=${encodeURIComponent(trackPath)}`;
}

async function fetchJsonWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status} ${res.statusText}${txt ? ` — ${txt.slice(0, 140)}` : ''}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function dedupePlexPlaylists<T extends { ratingKey?: string; title?: string; leafCount?: number }>(
  items: T[]
): T[] {
  const result: T[] = [];
  const seenKeys = new Set<string>();
  const seenTitleCount = new Set<string>();
  for (const pl of items) {
    const key = String(pl.ratingKey || '');
    const sig = `${String(pl.title || '').trim().toLowerCase()}::${
      typeof pl.leafCount === 'number' ? pl.leafCount : ''
    }`;
    if ((key && seenKeys.has(key)) || seenTitleCount.has(sig)) continue;
    if (key) seenKeys.add(key);
    seenTitleCount.add(sig);
    result.push(pl);
  }
  return result;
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

function isAllowedPlayOnProxyPath(pathname: string): boolean {
  if (!pathname.startsWith('/') || pathname.includes('..')) return false;
  if (/^\/api\/integrations\/streambridge\/stream\/[a-zA-Z0-9_-]{1,160}$/.test(pathname)) {
    return true;
  }
  if (
    /^\/api\/integrations\/streambridge\/(?:artwork|cover|covers|thumb|thumbs|thumbnail|thumbnails|image|images|art)(?:\/|$)/i.test(
      pathname
    )
  ) {
    return true;
  }
  if (
    /^\/api\/(?:artwork|cover|covers|thumb|thumbs|thumbnail|thumbnails|image|images)(?:\/|$)/i.test(
      pathname
    )
  ) {
    return true;
  }
  if (
    /^\/api\/(?:tracks|playlists|albums|artists)\/[^/]+\/(?:artwork|cover|thumb|thumbnail|image)(?:\/|$)/i.test(
      pathname
    )
  ) {
    return true;
  }
  if (/\.(?:jpe?g|png|webp|gif|avif)$/i.test(pathname)) {
    return true;
  }
  return false;
}

async function createApp() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  function normalizePlayOnBaseUrl(rawUrl: string): string {
    return rawUrl
      .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
      .trim()
      .replace(/\/api\/integrations\/streambridge(?:\/.*)?$/i, '')
      .replace(/\/+$/, '');
  }

  function formatPlayOnUpstreamError(error: unknown): { status: number; message: string } {
    const raw = error instanceof Error ? error.message : String(error || '');
    const causeObj =
      error && typeof error === 'object' && 'cause' in error
        ? (error as { cause?: { code?: string; message?: string } }).cause
        : undefined;
    const causeCode = String(causeObj?.code || '');
    const causeMsg = String(causeObj?.message || '');
    const combined = `${raw} ${causeCode} ${causeMsg}`.trim();

    if (/abort|UND_ERR_CONNECT_TIMEOUT|ETIMEDOUT/i.test(combined)) {
      return {
        status: 504,
        message:
          'Délai dépassé : le serveur PlayOn ne répond pas via le tunnel Tailscale depuis le cloud. Vérifiez que « tailscale funnel » est actif (pas seulement « tailscale serve ») et que le PC hôte est allumé.',
      };
    }
    if (/HTTP 401|HTTP 403/i.test(combined)) {
      return {
        status: 401,
        message:
          'Clé privée StreamBridge refusée par PlayOn (HTTP 401/403). Générez une nouvelle clé dans Administration → StreamBridge.',
      };
    }
    if (/HTTP 404/i.test(combined)) {
      return {
        status: 404,
        message:
          'Point d’accès StreamBridge introuvable sur PlayOn (HTTP 404). Vérifiez l’URL racine HTTPS du tunnel Tailscale et que l’intégration StreamBridge est activée.',
      };
    }
    if (/HTTP 502|HTTP 503/i.test(combined)) {
      return {
        status: 502,
        message:
          'Le tunnel Tailscale répond, mais le serveur PlayOn derrière ne répond pas (HTTP 502/503). Vérifiez que PlayOn est lancé et que le port configuré dans Tailscale Funnel correspond au port de PlayOn.',
      };
    }
    if (/CERT_|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS|DEPTH_ZERO/i.test(combined)) {
      return {
        status: 502,
        message: `Certificat HTTPS invalide ou non approuvé pour ce tunnel (${causeCode || 'TLS'}). Vérifiez la configuration HTTPS de Tailscale Funnel.`,
      };
    }
    if (/Unexpected token|JSON/i.test(combined) || /page HTML/i.test(combined)) {
      return {
        status: 502,
        message:
          'PlayOn a renvoyé une page HTML au lieu de données JSON (vérifiez l’URL racine, une redirection d’authentification ou le proxy).',
      };
    }
    if (/ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|fetch failed/i.test(combined)) {
      const detail = causeCode ? ` (${causeCode})` : '';
      return {
        status: 502,
        message: `Impossible de joindre le tunnel Tailscale PlayOn depuis le cloud${detail}. Vérifiez que Tailscale Funnel est public (et non limité au tailnet avec Serve), le port éventuel (:443, :8443, :10000) et le statut du serveur.`,
      };
    }
    return {
      status: 502,
      message: raw || 'Impossible de synchroniser PlayOn.',
    };
  }

  app.post('/api/playon/sync', async (req: Request, res: Response) => {
    try {
      const serverUrl = normalizePlayOnBaseUrl(String(req.body?.serverUrl || ''));
      const token = String(req.body?.token || '')
        .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
        .trim();
      const preferredConnectionId = String(req.body?.connectionId || '').trim();
      if (!serverUrl || !token || token.length > 256) {
        return res.status(400).json({ error: 'Adresse PlayOn HTTPS et clé privée requises.' });
      }

      const validated = await assertSafeExternalUrl(serverUrl);
      if (validated.protocol !== 'https:') {
        return res.status(400).json({ error: 'La connexion PlayOn doit utiliser HTTPS.' });
      }
      const baseUrl = normalizePlayOnBaseUrl(validated.toString());
      const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
      const fetchHeaders = { ...headers, 'Cache-Control': 'no-cache', Pragma: 'no-cache' };
      const fetchPlayOnJson = async (endpointUrl: string) => {
        const response = await fetchWithTimeout(
          endpointUrl,
          { headers: fetchHeaders, cache: 'no-store' },
          15000
        );
        const text = await response.text().catch(() => '');
        const trimmed = text.trim();
        if (!response.ok) {
          throw new Error(
            `HTTP ${response.status} ${response.statusText}${trimmed && !trimmed.startsWith('<') ? ` — ${trimmed.slice(0, 140)}` : ''}`
          );
        }
        if (!trimmed || trimmed.startsWith('<')) {
          throw new Error('PlayOn a renvoyé une page HTML au lieu de données JSON.');
        }
        return JSON.parse(trimmed);
      };
      const forceRefresh = Boolean(req.body?.forceRefresh);
      if (forceRefresh) {
        await fetchWithTimeout(
          `${baseUrl}/api/integrations/streambridge/rescan`,
          { method: 'POST', headers: fetchHeaders, cache: 'no-store' },
          3000
        ).catch(() => null);
      }
      const [catalogResult, playlistResult] = await Promise.all([
        fetchPlayOnJson(`${baseUrl}/api/integrations/streambridge/catalog`),
        fetchPlayOnJson(`${baseUrl}/api/integrations/streambridge/playlists`),
      ]);
      const catalogPayload = catalogResult as {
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
      };
      const playlistPayload = playlistResult as {
        playlists?: Array<{
          id?: string;
          name?: string;
          description?: string;
          trackIds?: string[];
          createdAt?: number;
          updatedAt?: number;
          artworkUrl?: string;
        }>;
      };
      if (!Array.isArray(catalogPayload.tracks) || !Array.isArray(playlistPayload.playlists)) {
        throw new Error('PlayOn a retourné un catalogue ou des playlists invalides.');
      }

      const connectionId = registerConnection(
        { provider: 'playon', baseUrl, headers },
        preferredConnectionId
      );
      const baseOrigin = validated.origin;
      const resolvePlayOnArtwork = (raw?: string): string | undefined => {
        if (!raw || typeof raw !== 'string') return undefined;
        const trimmed = raw.trim();
        if (!trimmed) return undefined;
        if (/^https?:\/\//i.test(trimmed)) {
          try {
            const parsedArt = new URL(trimmed);
            if (parsedArt.origin === baseOrigin && isAllowedPlayOnProxyPath(parsedArt.pathname)) {
              return buildStreamProxyUrl(connectionId, `${parsedArt.pathname}${parsedArt.search}`);
            }
          } catch {
            return undefined;
          }
          return trimmed;
        }
        const rel = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
        if (isAllowedPlayOnProxyPath(rel.split('?')[0])) {
          return buildStreamProxyUrl(connectionId, rel);
        }
        return `${baseUrl}${rel}`;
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
      const tracks = catalogPayload.tracks.flatMap((track) => {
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
        return [{
          id: `playon-${trackId}`,
          title: track.title,
          artist: track.artist || 'Artiste inconnu',
          album: track.album || '',
          duration: Number(track.duration) || 0,
          sourceType: 'playon' as const,
          streamUrl: buildStreamProxyUrl(connectionId, track.streamPath),
          artworkUrl: resolvePlayOnArtwork(rawArt),
          format: 'ORIGINAL',
          genre: track.genre || 'Musique',
          year: Number(track.year) || undefined,
          addedAt: serverAddedAt ?? Date.now(),
          addedAtFromServer: serverAddedAt !== undefined,
          serverName: catalogPayload.serverName || validated.hostname,
          externalId: trackId,
        }];
      });
      const playlists = playlistPayload.playlists.flatMap((playlist) => {
        const playlistId = normalizeTrackId(playlist.id);
        if (
          !playlistId ||
          typeof playlist.name !== 'string' ||
          !Array.isArray(playlist.trackIds)
        ) {
          return [];
        }
        return [{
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
          serverId: connectionId,
          artworkUrl: resolvePlayOnArtwork(
            extractPlayOnArtworkField(playlist as Record<string, unknown>)
          ),
        }];
      });

      playOnCatalogCache.set(baseUrl, {
        fetchedAt: Date.now(),
        serverName: catalogPayload.serverName || validated.hostname,
        tracks: tracks as Array<Record<string, unknown>>,
      });
      if (playOnCatalogCache.size > 10) {
        const oldestKey = playOnCatalogCache.keys().next().value;
        if (oldestKey) playOnCatalogCache.delete(oldestKey);
      }

      return res.json({
        connectionId,
        serverName: catalogPayload.serverName || validated.hostname,
        playlists,
        tracks,
      });
    } catch (error) {
      const formatted = formatPlayOnUpstreamError(error);
      return res.status(formatted.status).json({
        error: formatted.message,
      });
    }
  });

  // ---------------------------------------------------------------------------
  // 1. PLEX BROWSER OAUTH (PIN FLOW) & SERVER SYNC
  // ---------------------------------------------------------------------------
  app.post('/api/plex/pin', async (req: Request, res: Response) => {
    try {
      const clientId =
        typeof req.body?.clientId === 'string' && req.body.clientId.trim()
          ? req.body.clientId.trim()
          : `streambridge-${crypto.randomUUID()}`;
      const strong = req.body?.strong !== false;

      const pinEndpoint = strong
        ? 'https://plex.tv/api/v2/pins?strong=true'
        : 'https://plex.tv/api/v2/pins';

      const pinData = (await fetchJsonWithTimeout(pinEndpoint, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'X-Plex-Product': 'StreamBridge',
          'X-Plex-Version': '2.0.0',
          'X-Plex-Client-Identifier': clientId,
          'X-Plex-Platform': 'Web',
          'X-Plex-Device': 'Browser',
        },
      })) as { id: number; code: string; expiresIn?: number };

      const authUrl = strong
        ? (() => {
            const params = new URLSearchParams({
              clientID: clientId,
              code: pinData.code,
              'context[device][product]': 'StreamBridge',
              'context[device][platform]': 'Web',
            });
            return `https://app.plex.tv/auth#?${params.toString()}`;
          })()
        : 'https://plex.tv/link';

      res.json({
        id: pinData.id,
        code: pinData.code,
        clientId,
        authUrl,
        strong,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Erreur lors de la création du PIN Plex.',
      });
    }
  });

  app.post('/api/plex/signin', async (req: Request, res: Response) => {
    try {
      const login = String(req.body?.login || '').trim();
      const password = String(req.body?.password || '');
      const verificationCode = String(req.body?.verificationCode || '').trim();
      const clientId =
        typeof req.body?.clientId === 'string' && req.body.clientId.trim()
          ? req.body.clientId.trim()
          : `streambridge-${crypto.randomUUID()}`;

      if (!login || !password) {
        return res.status(400).json({ error: 'Identifiant et mot de passe Plex requis.' });
      }

      const body = new URLSearchParams({ login, password });
      if (verificationCode) body.set('verificationCode', verificationCode);

      const signInRes = await fetch('https://plex.tv/api/v2/users/signin', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Plex-Product': 'StreamBridge',
          'X-Plex-Version': '2.0.0',
          'X-Plex-Client-Identifier': clientId,
          'X-Plex-Platform': 'Web',
          'X-Plex-Device': 'Browser',
        },
        body: body.toString(),
      });

      const rawText = await signInRes.text();
      let payload: {
        authToken?: string;
        username?: string;
        email?: string;
        errors?: Array<{ code?: number; message?: string }>;
      } = {};
      try {
        payload = rawText ? JSON.parse(rawText) : {};
      } catch {
        // Ignore non-JSON body
      }

      if (!signInRes.ok || !payload.authToken) {
        const firstErr = payload.errors?.[0];
        if (firstErr?.code === 1029) {
          return res.status(401).json({
            error: 'Code de vérification à 2 facteurs (2FA) requis par votre compte Plex.',
            requires2fa: true,
          });
        }
        return res.status(signInRes.status === 401 ? 401 : 502).json({
          error:
            firstErr?.message ||
            'Identifiants Plex invalides ou compte lié uniquement à Google sans mot de passe Plex.',
        });
      }

      res.json({
        authToken: payload.authToken,
        clientId,
        username: payload.username || payload.email || login,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Échec de connexion directe Plex.',
      });
    }
  });

  app.get('/api/plex/pin/:id', async (req: Request, res: Response) => {
    try {
      const pinId = String(req.params.id || '');
      const clientId = String(req.query.clientId || '');
      const code = String(req.query.code || '');
      if (!pinId || !clientId) {
        return res.status(400).json({ error: 'Paramètres Plex manquants.' });
      }

      const url = new URL(`https://plex.tv/api/v2/pins/${encodeURIComponent(pinId)}`);
      if (code) url.searchParams.set('code', code);

      const data = (await fetchJsonWithTimeout(url.toString(), {
        headers: {
          Accept: 'application/json',
          'X-Plex-Client-Identifier': clientId,
        },
      })) as { authToken?: string | null };

      res.json({
        authorized: Boolean(data.authToken),
        authToken: data.authToken || null,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Échec de vérification Plex.',
      });
    }
  });

  app.post('/api/plex/resources', async (req: Request, res: Response) => {
    try {
      const authToken = String(req.body?.authToken || '').trim();
      const clientId = String(req.body?.clientId || 'streambridge-web').trim();
      if (!authToken) {
        return res.status(400).json({ error: 'Jeton Plex requis.' });
      }

      const resources = (await fetchJsonWithTimeout(
        'https://plex.tv/api/v2/resources?includeHttps=1&includeRelay=1',
        {
          headers: {
            Accept: 'application/json',
            'X-Plex-Token': authToken,
            'X-Plex-Client-Identifier': clientId,
          },
        }
      )) as Array<{
        name: string;
        clientIdentifier: string;
        provides: string;
        accessToken?: string;
        connections?: Array<{
          uri: string;
          local: boolean;
          relay: boolean;
          protocol: string;
        }>;
      }>;

      const servers = resources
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

      res.json({ servers });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Impossible de lister les serveurs Plex.',
      });
    }
  });

  app.post('/api/plex/browse', async (req: Request, res: Response) => {
    try {
      const serverUrl = String(req.body?.serverUrl || '').trim();
      const authToken = String(req.body?.authToken || '').trim();
      const clientId = String(req.body?.clientId || 'streambridge-web').trim();
      const folderKey = typeof req.body?.folderKey === 'string' ? req.body.folderKey.trim() : '';

      if (!serverUrl || !authToken) {
        return res.status(400).json({ error: 'URL du serveur Plex et jeton requis.' });
      }

      const validated = await assertSafeExternalUrl(serverUrl);
      const baseUrl = validated.toString().replace(/\/$/, '');
      const headers = {
        Accept: 'application/json',
        'X-Plex-Token': authToken,
        'X-Plex-Client-Identifier': clientId,
        'X-Plex-Product': 'StreamBridge',
      };

      const resolvePlexKey = (rawKey: string, parentKey: string) => {
        if (!rawKey) return '';
        if (rawKey.startsWith('/library/')) return rawKey;
        if (rawKey.startsWith('/')) return rawKey;
        const cleanParent = parentKey.split('?')[0].replace(/\/$/, '');
        return `${cleanParent}/${rawKey}`;
      };

      if (folderKey) {
        if (!folderKey.startsWith('/library/')) {
          return res.status(400).json({ error: 'Chemin de dossier Plex invalide.' });
        }
        const folderRes = (await fetchJsonWithTimeout(`${baseUrl}${folderKey}`, { headers })) as {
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

        const rawDirs = (folderRes.MediaContainer?.Directory || []).map((d) => ({
          ...d,
          _fromDirectory: true,
        }));
        const rawMeta = (folderRes.MediaContainer?.Metadata || []).map((m) => ({
          ...m,
          _fromDirectory: false,
        }));

        const seenKeys = new Set<string>();
        const items: Array<{ key: string; title: string; isFolder: boolean; leafCount?: number }> = [];

        for (const item of [...rawDirs, ...rawMeta]) {
          const resolvedKey = resolvePlexKey(String(item.key || ''), folderKey);
          if (!resolvedKey || seenKeys.has(resolvedKey)) continue;
          seenKeys.add(resolvedKey);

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

          items.push({
            key: resolvedKey,
            title: item.title || 'Dossier',
            isFolder,
            leafCount: typeof item.leafCount === 'number' ? item.leafCount : undefined,
          });
        }
        return res.json({ items });
      }

      const [sectionsRes, playlistsRes] = await Promise.all([
        fetchJsonWithTimeout(`${baseUrl}/library/sections`, { headers }) as Promise<{
          MediaContainer?: {
            friendlyName?: string;
            Directory?: Array<{
              key: string;
              type: string;
              title: string;
              Location?: Array<{ id?: number; path: string }>;
            }>;
          };
        }>,
        fetchJsonWithTimeout(`${baseUrl}/playlists?playlistType=audio`, { headers }).catch(() => ({
          MediaContainer: { Metadata: [] },
        })) as Promise<{
          MediaContainer?: {
            friendlyName?: string;
            Metadata?: Array<{ ratingKey: string; title: string; leafCount?: number }>;
          };
        }>,
      ]);

      const sections = (sectionsRes.MediaContainer?.Directory || [])
        .filter((d) => d.type === 'artist')
        .map((d) => ({
          key: String(d.key),
          title: d.title,
          locations: (d.Location || []).map((loc) => loc.path),
        }));

      const rawPlaylists = dedupePlexPlaylists(playlistsRes.MediaContainer?.Metadata || []);
      res.json({
        serverName:
          sectionsRes.MediaContainer?.friendlyName ||
          playlistsRes.MediaContainer?.friendlyName ||
          validated.hostname,
        sections,
        playlists: {
          count: rawPlaylists.length,
          names: rawPlaylists.slice(0, 8).map((p) => p.title),
          items: rawPlaylists.map((p) => ({
            ratingKey: String(p.ratingKey),
            title: p.title,
            leafCount: typeof p.leafCount === 'number' ? p.leafCount : undefined,
          })),
        },
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Impossible de lister les dossiers Plex.',
      });
    }
  });

  app.post('/api/plex/sync', async (req: Request, res: Response) => {
    try {
      const serverUrl = String(req.body?.serverUrl || '').trim();
      const authToken = String(req.body?.authToken || '').trim();
      const clientId = String(req.body?.clientId || 'streambridge-web').trim();
      const preferredConnectionId = String(req.body?.connectionId || '').trim();
      const preferredFormat = String(req.body?.preferredFormat || 'mp3').toLowerCase();
      const preferredBitrate = Number(req.body?.preferredBitrate || 320);
      const importPlaylists = req.body?.importPlaylists !== false;
      const selectedSectionKeys = Array.isArray(req.body?.selectedSectionKeys)
        ? (req.body.selectedSectionKeys as string[]).map((k) => String(k).trim()).filter(Boolean)
        : [];
      const selectedFolders = Array.isArray(req.body?.selectedFolders)
        ? (req.body.selectedFolders as Array<{ key?: string; title?: string }>)
            .filter((f) => typeof f?.key === 'string' && f.key.startsWith('/library/'))
            .map((f) => ({ key: String(f.key), title: String(f.title || 'Dossier') }))
        : [];
      const selectedPlaylistKeys = Array.isArray(req.body?.selectedPlaylistKeys)
        ? (req.body.selectedPlaylistKeys as string[]).map((k) => String(k).trim()).filter(Boolean)
        : null;

      if (!serverUrl || !authToken) {
        return res.status(400).json({ error: 'URL du serveur Plex et jeton requis.' });
      }

      const validated = await assertSafeExternalUrl(serverUrl);
      const baseUrl = validated.toString().replace(/\/$/, '');

      const headers = {
        Accept: 'application/json',
        'X-Plex-Token': authToken,
        'X-Plex-Client-Identifier': clientId,
        'X-Plex-Product': 'StreamBridge',
      };

      const connId = registerConnection(
        {
          provider: 'plex',
          baseUrl,
          headers: {
            'X-Plex-Token': authToken,
            'X-Plex-Client-Identifier': clientId,
          },
        },
        preferredConnectionId
      );

      const playlistsRes = (await fetchJsonWithTimeout(
        `${baseUrl}/playlists?playlistType=audio`,
        { headers }
      ).catch(() => ({ MediaContainer: { Metadata: [] } }))) as {
        MediaContainer?: {
          friendlyName?: string;
          Metadata?: Array<{
            ratingKey: string;
            title: string;
            summary?: string;
            leafCount?: number;
            composite?: string;
          }>;
        };
      };

      const rawPlaylists = dedupePlexPlaylists(playlistsRes.MediaContainer?.Metadata || []);
      const tracksMap = new Map<string, Record<string, unknown>>();
      const syncedPlaylists: Array<{
        id: string;
        name: string;
        description: string;
        trackIds: string[];
      }> = [];

      const albumGenreMap = new Map<string, string[]>();
      const artistGenreMap = new Map<string, string[]>();
      const trackGenreMap = new Map<string, string[]>();
      const albumThumbMap = new Map<string, string>();
      const albumAddedAtMap = new Map<string, number>();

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

      const mapPlexTrack = (item: {
        ratingKey?: string;
        parentRatingKey?: string;
        grandparentRatingKey?: string;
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
      }) => {
        const part = item.Media?.[0]?.Part?.[0];
        if (!part?.key || !item.ratingKey) return null;
        const rk = String(item.ratingKey);
        const pKey = item.parentRatingKey ? String(item.parentRatingKey) : '';
        const id = `plex-${rk}`;
        const streamUrl = buildStreamProxyUrl(connId, part.key);
        const initialThumb =
          (pKey ? albumThumbMap.get(pKey) : undefined) || item.parentThumb || item.thumb;
        const artworkUrl = initialThumb ? buildStreamProxyUrl(connId, initialThumb) : undefined;
        const rawFormat = (item.Media?.[0]?.audioCodec || part.container || preferredFormat).toUpperCase();
        const normalizedFormat = rawFormat === 'M4A' || rawFormat === 'AAC' ? 'MP4' : rawFormat;
        const itemGenres = (item.Genre || [])
          .map((g) => g.tag?.trim())
          .filter((g): g is string => Boolean(g));
        const resolvedGenres =
          trackGenreMap.get(rk) ||
          (itemGenres.length > 0 ? itemGenres : undefined) ||
          (item.parentGenre?.trim() ? [item.parentGenre.trim()] : undefined) ||
          (item.parentRatingKey ? albumGenreMap.get(String(item.parentRatingKey)) : undefined) ||
          (item.grandparentRatingKey
            ? artistGenreMap.get(String(item.grandparentRatingKey))
            : undefined);
          const serverAddedAt = parseServerTimestampMs(item.addedAt);
          const trackObj = {
          id,
          externalId: rk,
          parentRatingKey: pKey || undefined,
          grandparentRatingKey: item.grandparentRatingKey
            ? String(item.grandparentRatingKey)
            : undefined,
          rawThumb: item.thumb || undefined,
          rawParentThumb: item.parentThumb || undefined,
          title: item.title || 'Piste Plex',
          artist: item.grandparentTitle || item.originalTitle || 'Artiste Plex',
          album: item.parentTitle || 'Plex Music',
          duration: item.duration ? Math.round(item.duration / 1000) : 0,
          sourceType: 'plex',
          streamUrl,
          artworkUrl,
          format: normalizedFormat,
          bitrate: item.Media?.[0]?.bitrate
            ? `${Math.max(item.Media[0].bitrate, preferredBitrate)} kbps`
            : `${preferredBitrate} kbps`,
          fileSize: part.size,
          genre: resolvedGenres?.[0] || 'Plex Server',
          genres: resolvedGenres,
          year: item.parentYear || item.year,
          addedAt: serverAddedAt ?? Date.now(),
          addedAtFromServer: serverAddedAt !== undefined,
          serverName: playlistsRes.MediaContainer?.friendlyName || 'Plex',
        };
        tracksMap.set(id, trackObj);
        return id;
      };

      if (importPlaylists) {
        const targetPlaylists =
          selectedPlaylistKeys !== null
            ? rawPlaylists.filter((pl) => selectedPlaylistKeys.includes(String(pl.ratingKey)))
            : rawPlaylists.slice(0, 50);

        for (const pl of targetPlaylists) {
          try {
            const itemsRes = (await fetchJsonWithTimeout(
              `${baseUrl}/playlists/${encodeURIComponent(pl.ratingKey)}/items`,
              { headers }
            )) as {
              MediaContainer?: { Metadata?: Array<Parameters<typeof mapPlexTrack>[0]> };
            };
            const trackIds: string[] = [];
            for (const item of itemsRes.MediaContainer?.Metadata || []) {
              const id = mapPlexTrack(item);
              if (id) trackIds.push(id);
            }
            syncedPlaylists.push({
              id: `pl-plex-${pl.ratingKey}`,
              name: pl.title,
              description: pl.summary || `Playlist Plex (${trackIds.length} titres)`,
              trackIds,
            });
          } catch {
            // Skip unreadable playlist
          }
        }
      }

      const resolvePlexKey = (rawKey: string, parentKey: string) => {
        if (!rawKey) return '';
        if (rawKey.startsWith('/library/')) return rawKey;
        if (rawKey.startsWith('/')) return rawKey;
        const cleanParent = parentKey.split('?')[0].replace(/\/$/, '');
        return `${cleanParent}/${rawKey}`;
      };

      // Import explicitly selected Plex subfolders
      for (const folder of selectedFolders) {
        const queue: string[] = [folder.key];
        const visited = new Set<string>();
        const folderTrackIds: string[] = [];
        let folderVisits = 0;

        while (queue.length > 0 && folderVisits < 1500 && folderTrackIds.length < 10000) {
          const currentKey = queue.shift()!;
          if (visited.has(currentKey)) continue;
          visited.add(currentKey);
          folderVisits++;

          try {
            const folderRes = (await fetchJsonWithTimeout(`${baseUrl}${currentKey}`, { headers })) as {
              MediaContainer?: {
                Directory?: Array<{ key?: string }>;
                Metadata?: Array<
                  Parameters<typeof mapPlexTrack>[0] & {
                    key?: string;
                    type?: string;
                  }
                >;
              };
            };
            for (const dir of folderRes.MediaContainer?.Directory || []) {
              const resolved = resolvePlexKey(String(dir.key || ''), currentKey);
              if (resolved && resolved.startsWith('/library/') && !visited.has(resolved)) {
                queue.push(resolved);
              }
            }
            for (const item of folderRes.MediaContainer?.Metadata || []) {
              if (item.Media?.[0]?.Part?.[0]?.key) {
                const id = mapPlexTrack(item);
                if (id && !folderTrackIds.includes(id)) folderTrackIds.push(id);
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

        if (folderTrackIds.length > 0) {
          const folderHash = crypto
            .createHash('sha1')
            .update(folder.key)
            .digest('hex')
            .slice(0, 10);
          syncedPlaylists.push({
            id: `pl-plex-dir-${folderHash}`,
            name: `Plex · ${folder.title}`,
            description: `Dossier musical synchronisé (${folderTrackIds.length} titres)`,
            trackIds: folderTrackIds,
          });
        }
      }

      // Import selected music library sections (or ALL music sections alongside playlists when none specifically chosen)
      const explicitEmptySelection = req.body?.explicitNoMusicLibrary === true;
      const shouldImportSections =
        selectedSectionKeys.length > 0 || (selectedFolders.length === 0 && !explicitEmptySelection);
      if (shouldImportSections) {
        const sectionsRes = (await fetchJsonWithTimeout(`${baseUrl}/library/sections`, {
          headers,
        })) as {
          MediaContainer?: {
            friendlyName?: string;
            Directory?: Array<{ key: string; type: string; title: string }>;
          };
        };
        const musicSections = (sectionsRes.MediaContainer?.Directory || []).filter(
          (d) => d.type === 'artist'
        );
        const targetSections =
          selectedSectionKeys.length > 0
            ? musicSections.filter((s) => selectedSectionKeys.includes(String(s.key)))
            : musicSections;

        const collectPlexSectionGenres = async (secKey: string) => {
          const extractGenreKey = (rawKey: string, fastKey?: string): string => {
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

          try {
            let genreDirs: Array<{ key?: string; fastKey?: string; title?: string }> = [];
            const gTypeRes = (await fetchJsonWithTimeout(
              `${baseUrl}/library/sections/${encodeURIComponent(secKey)}/genre?type=10`,
              { headers }
            ).catch(() => null)) as {
              MediaContainer?: {
                Directory?: Array<{ key?: string; fastKey?: string; title?: string }>;
              };
            } | null;
            genreDirs = gTypeRes?.MediaContainer?.Directory || [];
            if (genreDirs.length === 0) {
              const gSecRes = (await fetchJsonWithTimeout(
                `${baseUrl}/library/sections/${encodeURIComponent(secKey)}/genre`,
                { headers }
              ).catch(() => null)) as {
                MediaContainer?: {
                  Directory?: Array<{ key?: string; fastKey?: string; title?: string }>;
                };
              } | null;
              genreDirs = gSecRes?.MediaContainer?.Directory || [];
            }

            for (let idx = 0; idx < genreDirs.length; idx += 4) {
              const chunk = genreDirs.slice(idx, idx + 4);
              await Promise.all(
                chunk.map(async (dir) => {
                  const genreTitle = String(dir.title || '').trim();
                  const genreKey = extractGenreKey(String(dir.key || ''), dir.fastKey);
                  if (!genreTitle || !genreKey) return;

                  let matchedCount = 0;
                  const gPageSize = 1000;
                  for (let start = 0; start < 5000; start += gPageSize) {
                    const gTracksRes = (await fetchJsonWithTimeout(
                      `${baseUrl}/library/sections/${encodeURIComponent(secKey)}/all?type=10&genre=${encodeURIComponent(genreKey)}&X-Plex-Container-Start=${start}&X-Plex-Container-Size=${gPageSize}`,
                      { headers }
                    ).catch(() => null)) as {
                      MediaContainer?: {
                        totalSize?: number;
                        Metadata?: Array<{ ratingKey?: string }>;
                      };
                    } | null;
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
                    const fallbackRes = (await fetchJsonWithTimeout(
                      `${baseUrl}${dir.fastKey}${sep}type=10&X-Plex-Container-Start=0&X-Plex-Container-Size=2000`,
                      { headers }
                    ).catch(() => null)) as {
                      MediaContainer?: { Metadata?: Array<{ ratingKey?: string }> };
                    } | null;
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
              fetchJsonWithTimeout(
                `${baseUrl}/library/sections/${encodeURIComponent(secKey)}/all?type=9&sort=addedAt:desc&X-Plex-Container-Start=0&X-Plex-Container-Size=2000`,
                { headers }
              ).catch(() => null),
              fetchJsonWithTimeout(
                `${baseUrl}/library/sections/${encodeURIComponent(secKey)}/recentlyAdded?X-Plex-Container-Start=0&X-Plex-Container-Size=200`,
                { headers }
              ).catch(() => null),
              fetchJsonWithTimeout(
                `${baseUrl}/library/sections/${encodeURIComponent(secKey)}/all?type=8&X-Plex-Container-Start=0&X-Plex-Container-Size=1000`,
                { headers }
              ).catch(() => null),
            ]);
            const recentAlbums =
              (recentlyAddedRes as {
                MediaContainer?: {
                  Metadata?: Array<{
                    ratingKey?: string;
                    type?: string;
                    thumb?: string;
                    addedAt?: number;
                    Genre?: Array<{ tag?: string }>;
                  }>;
                };
              } | null)?.MediaContainer?.Metadata || [];
            for (const item of recentAlbums) {
              if (!item.ratingKey) continue;
              const rk = String(item.ratingKey);
              if (item.type === 'album' || !item.type) {
                if (item.thumb) albumThumbMap.set(rk, item.thumb);
                const ts = parseServerTimestampMs(item.addedAt);
                if (ts) albumAddedAtMap.set(rk, ts);
              }
            }
            const albums =
              (albumsRes as {
                MediaContainer?: {
                  Metadata?: Array<{
                    ratingKey?: string;
                    thumb?: string;
                    addedAt?: number;
                    Genre?: Array<{ tag?: string }>;
                  }>;
                };
              } | null)?.MediaContainer?.Metadata || [];
            for (const alb of albums) {
              if (!alb.ratingKey) continue;
              const rk = String(alb.ratingKey);
              if (alb.thumb && !albumThumbMap.has(rk)) {
                albumThumbMap.set(rk, alb.thumb);
              }
              const ts = parseServerTimestampMs(alb.addedAt);
              if (ts && !albumAddedAtMap.has(rk)) {
                albumAddedAtMap.set(rk, ts);
              }
              for (const g of alb.Genre || []) {
                if (g.tag?.trim()) addUniqueGenre(albumGenreMap, rk, g.tag);
              }
            }
            const artists =
              (artistsRes as {
                MediaContainer?: {
                  Metadata?: Array<{ ratingKey?: string; Genre?: Array<{ tag?: string }> }>;
                };
              } | null)?.MediaContainer?.Metadata || [];
            for (const art of artists) {
              if (!art.ratingKey) continue;
              for (const g of art.Genre || []) {
                if (g.tag?.trim()) addUniqueGenre(artistGenreMap, String(art.ratingKey), g.tag);
              }
            }
          } catch {
            // Optional album/artist genre & artwork lookup
          }
        };

        for (const sec of targetSections) {
          await collectPlexSectionGenres(String(sec.key));

          const trackIds: string[] = [];
          const pageSize = 250;
          for (let start = 0; start < 25000; start += pageSize) {
            const tracksRes = (await fetchJsonWithTimeout(
              `${baseUrl}/library/sections/${encodeURIComponent(sec.key)}/all?type=10&sort=addedAt:desc&X-Plex-Container-Start=${start}&X-Plex-Container-Size=${pageSize}`,
              { headers }
            )) as {
              MediaContainer?: {
                totalSize?: number;
                size?: number;
                Metadata?: Array<Parameters<typeof mapPlexTrack>[0]>;
              };
            };
            const items = tracksRes.MediaContainer?.Metadata || [];
            for (const item of items) {
              const id = mapPlexTrack(item);
              if (id) trackIds.push(id);
            }
            const totalSize = Number(tracksRes.MediaContainer?.totalSize || 0);
            if (items.length < pageSize || (totalSize > 0 && start + items.length >= totalSize)) {
              break;
            }
          }
          if (trackIds.length > 0) {
            syncedPlaylists.push({
              id: `pl-plex-lib-${sec.key}`,
              name: `Plex · ${sec.title}`,
              description: `Dossier musical synchronisé (${trackIds.length} titres)`,
              trackIds,
            });
          }
        }
      }

      for (const tr of tracksMap.values()) {
        const rk = typeof tr.externalId === 'string' ? tr.externalId : '';
        const pKey = typeof tr.parentRatingKey === 'string' ? tr.parentRatingKey : '';
        const gpKey = typeof tr.grandparentRatingKey === 'string' ? tr.grandparentRatingKey : '';
        const resolved =
          (rk ? trackGenreMap.get(rk) : undefined) ||
          (Array.isArray(tr.genres) && tr.genres.length > 0 ? (tr.genres as string[]) : undefined) ||
          (pKey ? albumGenreMap.get(pKey) : undefined) ||
          (gpKey ? artistGenreMap.get(gpKey) : undefined);
        if (resolved && resolved.length > 0) {
          tr.genre = resolved[0];
          tr.genres = resolved;
        }
        const resolvedThumb =
          (pKey ? albumThumbMap.get(pKey) : undefined) ||
          (typeof tr.rawParentThumb === 'string' ? tr.rawParentThumb : undefined) ||
          (typeof tr.rawThumb === 'string' ? tr.rawThumb : undefined);
        if (resolvedThumb) {
          tr.artworkUrl = buildStreamProxyUrl(connId, resolvedThumb);
        }
        if (tr.addedAtFromServer !== true && pKey) {
          const albAddedAt = albumAddedAtMap.get(pKey);
          if (albAddedAt) {
            tr.addedAt = albAddedAt;
            tr.addedAtFromServer = true;
          }
        }
        delete tr.parentRatingKey;
        delete tr.grandparentRatingKey;
        delete tr.rawThumb;
        delete tr.rawParentThumb;
      }

      res.json({
        connectionId: connId,
        serverName: playlistsRes.MediaContainer?.friendlyName || validated.hostname,
        playlists: syncedPlaylists,
        tracks: Array.from(tracksMap.values()),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erreur de synchronisation Plex.',
      });
    }
  });

  app.post('/api/plex/genres', async (req: Request, res: Response) => {
    try {
      const serverUrl = String(req.body?.serverUrl || '').trim();
      const authToken = String(req.body?.authToken || '').trim();
      const clientId = String(req.body?.clientId || 'streambridge-web').trim();
      const selectedSectionKeys = Array.isArray(req.body?.selectedSectionKeys)
        ? (req.body.selectedSectionKeys as string[]).map(String)
        : [];

      if (!serverUrl || !authToken) {
        return res.status(400).json({ error: 'URL du serveur Plex et X-Plex-Token requis.' });
      }

      const validated = await assertSafeExternalUrl(serverUrl);
      const baseUrl = validated.toString().replace(/\/$/, '');
      const headers = {
        Accept: 'application/json',
        'X-Plex-Token': authToken,
        'X-Plex-Client-Identifier': clientId,
      };

      const sectionsRes = (await fetchJsonWithTimeout(`${baseUrl}/library/sections`, {
        headers,
      })) as {
        MediaContainer?: {
          Directory?: Array<{ key: string; type: string; title: string }>;
        };
      };
      const musicSections = (sectionsRes.MediaContainer?.Directory || []).filter(
        (d) => d.type === 'artist'
      );
      const targetSections =
        selectedSectionKeys.length > 0
          ? musicSections.filter((s) => selectedSectionKeys.includes(String(s.key)))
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

      const extractGenreKey = (rawKey: string, fastKey?: string): string => {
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

      for (const sec of targetSections) {
        let genreDirs: Array<{ key?: string; fastKey?: string; title?: string }> = [];
        const gTypeRes = (await fetchJsonWithTimeout(
          `${baseUrl}/library/sections/${encodeURIComponent(sec.key)}/genre?type=10`,
          { headers }
        ).catch(() => null)) as {
          MediaContainer?: {
            Directory?: Array<{ key?: string; fastKey?: string; title?: string }>;
          };
        } | null;
        genreDirs = gTypeRes?.MediaContainer?.Directory || [];
        if (genreDirs.length === 0) {
          const gSecRes = (await fetchJsonWithTimeout(
            `${baseUrl}/library/sections/${encodeURIComponent(sec.key)}/genre`,
            { headers }
          ).catch(() => null)) as {
            MediaContainer?: {
              Directory?: Array<{ key?: string; fastKey?: string; title?: string }>;
            };
          } | null;
          genreDirs = gSecRes?.MediaContainer?.Directory || [];
        }

        for (let idx = 0; idx < genreDirs.length; idx += 4) {
          const chunk = genreDirs.slice(idx, idx + 4);
          await Promise.all(
            chunk.map(async (dir) => {
              const genreTitle = String(dir.title || '').trim();
              const genreKey = extractGenreKey(String(dir.key || ''), dir.fastKey);
              if (!genreTitle || !genreKey) return;

              let matchedCount = 0;
              const pageSize = 1000;
              for (let start = 0; start < 5000; start += pageSize) {
                const gTracksRes = (await fetchJsonWithTimeout(
                  `${baseUrl}/library/sections/${encodeURIComponent(sec.key)}/all?type=10&genre=${encodeURIComponent(genreKey)}&X-Plex-Container-Start=${start}&X-Plex-Container-Size=${pageSize}`,
                  { headers }
                ).catch(() => null)) as {
                  MediaContainer?: {
                    totalSize?: number;
                    Metadata?: Array<{ ratingKey?: string }>;
                  };
                } | null;
                const items = gTracksRes?.MediaContainer?.Metadata || [];
                for (const item of items) {
                  if (item.ratingKey) {
                    matchedCount++;
                    addGenre(String(item.ratingKey), genreTitle);
                  }
                }
                const totalSize = Number(gTracksRes?.MediaContainer?.totalSize || 0);
                if (items.length < pageSize || (totalSize > 0 && start + items.length >= totalSize)) {
                  break;
                }
              }

              if (matchedCount === 0 && dir.fastKey) {
                const sep = dir.fastKey.includes('?') ? '&' : '?';
                const fallbackRes = (await fetchJsonWithTimeout(
                  `${baseUrl}${dir.fastKey}${sep}type=10&X-Plex-Container-Start=0&X-Plex-Container-Size=2000`,
                  { headers }
                ).catch(() => null)) as {
                  MediaContainer?: { Metadata?: Array<{ ratingKey?: string }> };
                } | null;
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

      res.json({ genresByExternalId });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erreur de lecture des genres Plex.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // 2. KODI (19+) JSON-RPC SERVER SYNC
  // ---------------------------------------------------------------------------
  app.post('/api/kodi/sync', async (req: Request, res: Response) => {
    try {
      const serverUrl = String(req.body?.serverUrl || '').trim();
      const username = String(req.body?.username || '').trim();
      const password = String(req.body?.password || '').trim();

      if (!serverUrl) {
        return res.status(400).json({ error: 'URL du serveur Kodi requise.' });
      }

      const validated = await assertSafeExternalUrl(serverUrl);
      const baseUrl = validated.toString().replace(/\/$/, '');
      const rpcUrl = baseUrl.endsWith('/jsonrpc') ? baseUrl : `${baseUrl}/jsonrpc`;
      const rootBase = baseUrl.replace(/\/jsonrpc$/, '');

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      };
      const authHeaders: Record<string, string> = {};
      if (username || password) {
        const encoded = Buffer.from(`${username}:${password}`).toString('base64');
        headers.Authorization = `Basic ${encoded}`;
        authHeaders.Authorization = `Basic ${encoded}`;
      }

      const connId = registerConnection({
        provider: 'kodi',
        baseUrl: rootBase,
        headers: authHeaders,
      });

      // Verify Kodi JSON-RPC connectivity
      const versionResp = (await fetchJsonWithTimeout(rpcUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({ jsonrpc: '2.0', method: 'JSONRPC.Version', id: 1 }),
      })) as { result?: { version?: { major: number; minor: number } }; error?: { message: string } };

      if (versionResp.error) {
        throw new Error(versionResp.error.message || 'Erreur JSON-RPC Kodi');
      }

      const songsResp = (await fetchJsonWithTimeout(rpcUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          jsonrpc: '2.0',
          method: 'AudioLibrary.GetSongs',
          params: {
            properties: ['title', 'artist', 'album', 'duration', 'file', 'thumbnail', 'genre', 'year', 'dateadded'],
            sort: { method: 'dateadded', order: 'descending' },
            limits: { start: 0, end: 120 },
          },
          id: 2,
        }),
      })) as {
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
      };

      const songs = songsResp.result?.songs || [];
      const tracks = songs
        .filter((s) => Boolean(s.file))
        .map((s) => {
          const vfsPath = `/vfs/${encodeURIComponent(s.file!)}`;
          const thumbPath = s.thumbnail ? `/image/${encodeURIComponent(s.thumbnail)}` : undefined;
          const ext = s.file!.split('.').pop()?.toUpperCase();
          const serverAddedAt = parseServerTimestampMs(s.dateadded);
          return {
            id: `kodi-${connId.slice(0, 6)}-${s.songid}`,
            externalId: String(s.songid),
            title: s.title || s.label || 'Piste Kodi',
            artist: Array.isArray(s.artist) && s.artist.length > 0 ? s.artist.join(', ') : 'Artiste Kodi',
            album: s.album || 'Kodi AudioLibrary',
            duration: s.duration || 0,
            sourceType: 'kodi',
            streamUrl: buildStreamProxyUrl(connId, vfsPath),
            artworkUrl: thumbPath ? buildStreamProxyUrl(connId, thumbPath) : undefined,
            format: ext && ext.length <= 5 ? ext : 'FLAC',
            genre: Array.isArray(s.genre) && s.genre[0] ? s.genre[0] : 'Kodi',
            year: s.year && s.year > 0 ? s.year : undefined,
            addedAt: serverAddedAt ?? Date.now(),
            addedAtFromServer: serverAddedAt !== undefined,
            serverName: 'Kodi',
          };
        });

      // Group into album/library playlists + check music playlists dir
      const playlists: Array<{
        id: string;
        name: string;
        description: string;
        trackIds: string[];
      }> = [];

      if (tracks.length > 0) {
        playlists.push({
          id: `pl-kodi-all-${connId.slice(0, 6)}`,
          name: `Kodi · Bibliothèque (${tracks.length})`,
          description: `Synchronisé via Kodi JSON-RPC (${validated.hostname})`,
          trackIds: tracks.map((t) => t.id),
        });

        const byAlbum = new Map<string, string[]>();
        for (const t of tracks) {
          const list = byAlbum.get(t.album) || [];
          list.push(t.id);
          byAlbum.set(t.album, list);
        }
        let albumCount = 0;
        for (const [albumName, ids] of byAlbum.entries()) {
          if (ids.length >= 2 && albumCount < 6) {
            albumCount++;
            playlists.push({
              id: `pl-kodi-alb-${albumCount}-${connId.slice(0, 4)}`,
              name: albumName,
              description: `Album Kodi · ${ids.length} titres`,
              trackIds: ids,
            });
          }
        }
      }

      res.json({
        connectionId: connId,
        serverName: `Kodi (${validated.hostname})`,
        version: versionResp.result?.version,
        playlists,
        tracks,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erreur de connexion Kodi JSON-RPC.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // 3. OPEN SUBSONIC / NAVIDROME & JELLYFIN / EMBY SYNC
  // ---------------------------------------------------------------------------
  app.post('/api/subsonic/sync', async (req: Request, res: Response) => {
    try {
      const serverUrl = String(req.body?.serverUrl || '').trim();
      const username = String(req.body?.username || '').trim();
      const password = String(req.body?.password || '').trim();

      if (!serverUrl || !username || !password) {
        return res.status(400).json({ error: 'URL, identifiant et mot de passe requis.' });
      }

      const validated = await assertSafeExternalUrl(serverUrl);
      const baseUrl = validated.toString().replace(/\/$/, '');

      const salt = crypto.randomBytes(6).toString('hex');
      const token = crypto.createHash('md5').update(`${password}${salt}`).digest('hex');

      const queryAuth: Record<string, string> = {
        u: username,
        t: token,
        s: salt,
        v: '1.16.1',
        c: 'StreamBridge',
        f: 'json',
      };

      const connId = registerConnection({
        provider: 'subsonic',
        baseUrl,
        headers: {},
        queryAuth,
      });

      const buildSubUrl = (endpoint: string, extra: Record<string, string> = {}) => {
        const u = new URL(`${baseUrl}/rest/${endpoint}`);
        for (const [k, v] of Object.entries({ ...queryAuth, ...extra })) {
          u.searchParams.set(k, v);
        }
        return u.toString();
      };

      const plResp = (await fetchJsonWithTimeout(buildSubUrl('getPlaylists.view'))) as {
        'subsonic-response'?: {
          status: string;
          error?: { message: string };
          playlists?: { playlist?: Array<{ id: string; name: string; songCount?: number }> };
        };
      };

      if (plResp['subsonic-response']?.status === 'failed') {
        throw new Error(plResp['subsonic-response'].error?.message || 'Authentification Subsonic refusée.');
      }

      const tracksMap = new Map<string, Record<string, unknown>>();
      const playlists: Array<{ id: string; name: string; description: string; trackIds: string[] }> = [];

      const rawPlaylists = plResp['subsonic-response']?.playlists?.playlist || [];
      for (const pl of rawPlaylists.slice(0, 10)) {
        const detail = (await fetchJsonWithTimeout(buildSubUrl('getPlaylist.view', { id: pl.id }))) as {
          'subsonic-response'?: {
            playlist?: {
              entry?: Array<{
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
                created?: string;
              }>;
            };
          };
        };
        const trackIds: string[] = [];
        for (const entry of detail['subsonic-response']?.playlist?.entry || []) {
          const tid = `sub-${connId.slice(0, 6)}-${entry.id}`;
          const serverAddedAt = parseServerTimestampMs(entry.created);
          tracksMap.set(tid, {
            id: tid,
            title: entry.title,
            artist: entry.artist || 'Artiste Subsonic',
            album: entry.album || pl.name,
            duration: entry.duration || 0,
            sourceType: 'subsonic',
            streamUrl: buildStreamProxyUrl(connId, `/rest/stream.view?id=${encodeURIComponent(entry.id)}`),
            artworkUrl: entry.coverArt
              ? buildStreamProxyUrl(connId, `/rest/getCoverArt.view?id=${encodeURIComponent(entry.coverArt)}`)
              : undefined,
            format: (entry.suffix || 'MP3').toUpperCase(),
            bitrate: entry.bitRate ? `${entry.bitRate} kbps` : undefined,
            fileSize: entry.size,
            genre: entry.genre?.trim() || 'Subsonic',
            addedAt: serverAddedAt ?? Date.now(),
            addedAtFromServer: serverAddedAt !== undefined,
            serverName: 'Subsonic',
          });
          trackIds.push(tid);
        }
        playlists.push({
          id: `pl-sub-${pl.id}`,
          name: pl.name,
          description: `Playlist Subsonic (${trackIds.length} titres)`,
          trackIds,
        });
      }

      res.json({
        connectionId: connId,
        serverName: `Subsonic (${validated.hostname})`,
        playlists,
        tracks: Array.from(tracksMap.values()),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erreur de connexion Subsonic.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // 4. AMAZON MUSIC BROWSER OAUTH + SERVER BRIDGE / PLAYLIST SYNC
  // ---------------------------------------------------------------------------
  app.get('/api/amazon/auth-url', (req: Request, res: Response) => {
    const clientId = process.env.AMAZON_CLIENT_ID || '';
    const appBase = getAppBaseUrl(req);
    const redirectUri = `${appBase}/auth/amazon/callback`;

    if (!clientId) {
      return res.json({
        configured: false,
        authUrl: null,
        webPlayerUrl: 'https://music.amazon.com',
        callbackUrl: redirectUri,
      });
    }

    const params = new URLSearchParams({
      client_id: clientId,
      scope: 'profile',
      response_type: 'code',
      redirect_uri: redirectUri,
    });

    res.json({
      configured: true,
      authUrl: `https://www.amazon.com/ap/oa?${params.toString()}`,
      webPlayerUrl: 'https://music.amazon.com',
      callbackUrl: redirectUri,
    });
  });

  const amazonCallbackHandler = async (req: Request, res: Response) => {
    const code = String(req.query.code || '');
    const clientId = process.env.AMAZON_CLIENT_ID || '';
    const clientSecret = process.env.AMAZON_CLIENT_SECRET || '';
    const redirectUri = `${getAppBaseUrl(req)}/auth/amazon/callback`;

    let profileName = 'Amazon Music';
    let connected = false;

    if (code && clientId && clientSecret) {
      try {
        const tokenResp = (await fetchJsonWithTimeout('https://api.amazon.com/auth/o2/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            code,
            redirect_uri: redirectUri,
            client_id: clientId,
            client_secret: clientSecret,
          }),
        })) as { access_token?: string };

        if (tokenResp.access_token) {
          connected = true;
          const profile = (await fetchJsonWithTimeout('https://api.amazon.com/user/profile', {
            headers: { Authorization: `Bearer ${tokenResp.access_token}` },
          })) as { name?: string };
          if (profile.name) profileName = profile.name;
        }
      } catch {
        connected = false;
      }
    }

    res.send(`
      <!doctype html>
      <html>
        <body style="background:#0B0D10;color:#f4f4f5;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;">
          <div style="text-align:center;padding:24px;">
            <p>${connected ? 'Connexion Amazon réussie.' : 'Session Amazon terminée.'}</p>
            <script>
              if (window.opener) {
                window.opener.postMessage(${JSON.stringify({
                  type: 'AMAZON_OAUTH_SUCCESS',
                  connected,
                  profileName,
                })}, '*');
                window.close();
              } else {
                window.location.href = '/';
              }
            </script>
          </div>
        </body>
      </html>
    `);
  };

  app.get(['/auth/amazon/callback', '/auth/amazon/callback/'], amazonCallbackHandler);

  app.post('/api/amazon/sync', async (req: Request, res: Response) => {
    try {
      const bridgeUrl = String(req.body?.serverUrl || '').trim();
      const bearerToken = String(req.body?.token || '').trim();
      if (!bridgeUrl) {
        return res.status(400).json({ error: 'URL du serveur bridge Amazon Music requise.' });
      }

      const validated = await assertSafeExternalUrl(bridgeUrl);
      const baseUrl = validated.toString().replace(/\/$/, '');
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (bearerToken) headers.Authorization = `Bearer ${bearerToken}`;

      const connId = registerConnection({
        provider: 'amazon',
        baseUrl,
        headers: bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {},
      });

      const payload = (await fetchJsonWithTimeout(`${baseUrl}/playlists`, { headers })) as {
        playlists?: Array<{
          id?: string;
          name: string;
          description?: string;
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
      };

      const tracks: Array<Record<string, unknown>> = [];
      const playlists: Array<{ id: string; name: string; description: string; trackIds: string[] }> = [];

      for (const pl of payload.playlists || []) {
        const trackIds: string[] = [];
        for (const tr of pl.tracks || []) {
          const tid = `amz-${connId.slice(0, 6)}-${tr.id || crypto.randomBytes(4).toString('hex')}`;
          const isRelative = tr.streamUrl.startsWith('/');
          tracks.push({
            id: tid,
            title: tr.title,
            artist: tr.artist || 'Amazon Music',
            album: tr.album || pl.name,
            duration: tr.duration || 0,
            sourceType: 'amazon',
            streamUrl: isRelative ? buildStreamProxyUrl(connId, tr.streamUrl) : tr.streamUrl,
            artworkUrl: tr.artworkUrl,
            format: tr.format || 'AAC',
            genre: 'Amazon Music',
            addedAt: Date.now(),
            serverName: 'Amazon Music',
          });
          trackIds.push(tid);
        }
        playlists.push({
          id: `pl-amz-${pl.id || crypto.randomBytes(4).toString('hex')}`,
          name: pl.name,
          description: pl.description || `Synchronisé depuis Amazon Music (${trackIds.length} titres)`,
          trackIds,
        });
      }

      res.json({
        connectionId: connId,
        serverName: `Amazon Music (${validated.hostname})`,
        playlists,
        tracks,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erreur de synchronisation Amazon Music.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // 5. LYRICS LOOKUP (LRCLIB OPEN API)
  // ---------------------------------------------------------------------------
  app.get('/api/lyrics', async (req: Request, res: Response) => {
    try {
      const trackName = String(req.query.title || '').trim();
      const artistName = String(req.query.artist || '').trim();
      if (!trackName) {
        return res.status(400).json({ error: 'Titre requis.' });
      }
      const url = new URL('https://lrclib.net/api/get');
      url.searchParams.set('track_name', trackName);
      if (artistName) url.searchParams.set('artist_name', artistName);

      const upstream = await fetch(url.toString(), {
        headers: { 'User-Agent': 'StreamBridge/2.0' },
      });
      if (!upstream.ok) {
        return res.json({ lyrics: null });
      }
      const data = (await upstream.json()) as {
        syncedLyrics?: string | null;
        plainLyrics?: string | null;
      };
      res.json({
        lyrics: data.syncedLyrics || data.plainLyrics || null,
        synced: Boolean(data.syncedLyrics),
      });
    } catch {
      res.json({ lyrics: null });
    }
  });

  app.get('/api/metadata', async (req: Request, res: Response) => {
    try {
      const title = String(req.query.title || '').trim();
      const artist = String(req.query.artist || '').trim();
      if (!title) {
        return res.status(400).json({ error: 'Titre requis.' });
      }
      const query = artist ? `${artist} ${title}` : title;
      const url = new URL('https://itunes.apple.com/search');
      url.searchParams.set('term', query);
      url.searchParams.set('entity', 'song');
      url.searchParams.set('limit', '5');

      const upstream = await fetch(url.toString(), {
        headers: { 'User-Agent': 'StreamBridge/2.0' },
        signal: AbortSignal.timeout(6000),
      });
      if (!upstream.ok) {
        return res.json({ metadata: null });
      }
      const data = (await upstream.json()) as {
        results?: Array<{
          trackName?: string;
          artistName?: string;
          collectionName?: string;
          primaryGenreName?: string;
          releaseDate?: string;
          artworkUrl100?: string;
        }>;
      };
      const results = Array.isArray(data.results) ? data.results : [];
      if (results.length === 0) {
        return res.json({ metadata: null });
      }

      const normTitle = title.toLowerCase();
      const best =
        results.find((r) => (r.trackName || '').toLowerCase() === normTitle) ||
        results.find((r) => (r.trackName || '').toLowerCase().includes(normTitle)) ||
        results[0];

      const artworkUrl = best.artworkUrl100
        ? best.artworkUrl100.replace(/100x100bb/i, '600x600bb')
        : undefined;
      const yearMatch = best.releaseDate ? best.releaseDate.match(/^(\d{4})/) : null;
      const year = yearMatch ? Number(yearMatch[1]) : undefined;

      res.json({
        metadata: {
          title: best.trackName || undefined,
          artist: best.artistName || undefined,
          album: best.collectionName || undefined,
          genre: best.primaryGenreName || undefined,
          year,
          artworkUrl,
        },
      });
    } catch {
      res.json({ metadata: null });
    }
  });

  // ---------------------------------------------------------------------------
  // 5B. BIDIRECTIONAL PLAYLIST EXPORT / SYNC TO PLEX, KODI, SUBSONIC, AMAZON
  // ---------------------------------------------------------------------------
  app.delete('/api/servers/export-playlist', async (req: Request, res: Response) => {
    try {
      const connectionId = String(req.query.connectionId || '').trim();
      const playlistId = String(req.query.playlistId || '').trim();
      if (!connectionId || !/^[a-zA-Z0-9_-]{1,120}$/.test(playlistId)) {
        return res.status(400).json({ error: 'Connexion serveur et identifiant de playlist requis.' });
      }
      const conn = connectionRegistry.get(connectionId);
      if (!conn) {
        return res.status(404).json({
          error: 'Session serveur expirée côté proxy. Reconnectez le serveur puis réessayez.',
        });
      }
      if (conn.provider !== 'playon') {
        return res.status(400).json({ error: 'La suppression automatique est disponible pour PlayOn.' });
      }
      const response = await fetch(
        `${conn.baseUrl}/api/integrations/streambridge/playlists/${encodeURIComponent(playlistId)}`,
        { method: 'DELETE', headers: conn.headers }
      );
      const payload = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) {
        return res.status(response.status).json({
          error: payload?.error || `Suppression PlayOn refusée (HTTP ${response.status}).`,
        });
      }
      return res.json({ ok: true, deleted: true });
    } catch (error) {
      return res.status(502).json({
        error: error instanceof Error ? error.message : 'Impossible de supprimer la playlist PlayOn.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // 5B. UNIFIED LIVE SEARCH ACROSS ANY CONNECTED SERVER'S FULL MEDIA LIBRARY
  // ---------------------------------------------------------------------------
  app.post('/api/servers/search', async (req: Request, res: Response) => {
    try {
      const provider = String(req.body?.provider || '').trim().toLowerCase() as RegisteredConnection['provider'];
      const serverUrl = String(req.body?.serverUrl || '').trim();
      const preferredConnectionId = String(req.body?.connectionId || '').trim();
      const query = String(req.body?.query || '').trim().slice(0, 120);
      const rawLimit = Number(req.body?.limit);
      const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.round(rawLimit), 1), 150) : 60;
      const preferredFormat = String(req.body?.preferredFormat || 'mp3').toLowerCase();
      const preferredBitrate = Number(req.body?.preferredBitrate || 320);
      const syncConfig = (req.body?.syncConfig || {}) as {
        authToken?: string;
        clientId?: string;
        username?: string;
        password?: string;
        token?: string;
      };

      if (!['plex', 'kodi', 'subsonic', 'playon', 'amazon'].includes(provider)) {
        return res.status(400).json({ error: 'Fournisseur serveur non supporté.' });
      }
      if (!serverUrl) {
        return res.status(400).json({ error: 'URL du serveur requise.' });
      }
      if (query.length < 2) {
        return res.json({ tracks: [] });
      }

      const validated = await assertSafeExternalUrl(serverUrl);
      const qLower = query.toLowerCase();
      const matchesText = (fields: Array<unknown>) =>
        fields.some((f) =>
          typeof f === 'string'
            ? f.toLowerCase().includes(qLower)
            : typeof f === 'number'
            ? String(f).includes(qLower)
            : false
        );

      if (provider === 'plex') {
        const authToken = String(syncConfig.authToken || '').trim();
        const clientId = String(syncConfig.clientId || 'streambridge-web').trim();
        if (!authToken) {
          return res.status(400).json({ error: 'Jeton Plex manquant.' });
        }
        const baseUrl = validated.toString().replace(/\/$/, '');
        const headers = {
          Accept: 'application/json',
          'X-Plex-Token': authToken,
          'X-Plex-Client-Identifier': clientId,
          'X-Plex-Product': 'StreamBridge',
        };
        const connId = registerConnection(
          {
            provider: 'plex',
            baseUrl,
            headers: {
              'X-Plex-Token': authToken,
              'X-Plex-Client-Identifier': clientId,
            },
          },
          preferredConnectionId
        );

        type PlexTrackItem = {
          ratingKey?: string;
          type?: string;
          parentRatingKey?: string;
          grandparentRatingKey?: string;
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

        const encodedQuery = encodeURIComponent(query);
        const [directRes, hubsRes] = await Promise.all([
          fetchJsonWithTimeout(
            `${baseUrl}/search?query=${encodedQuery}&type=10&X-Plex-Container-Start=0&X-Plex-Container-Size=${limit}`,
            { headers },
            10000
          ).catch(() => null) as Promise<{
            MediaContainer?: { friendlyName?: string; Metadata?: PlexTrackItem[] };
          } | null>,
          fetchJsonWithTimeout(
            `${baseUrl}/hubs/search?query=${encodedQuery}&limit=${Math.min(limit, 40)}&includeCollections=0`,
            { headers },
            10000
          ).catch(() => null) as Promise<{
            MediaContainer?: {
              friendlyName?: string;
              Hub?: Array<{ type?: string; Metadata?: PlexTrackItem[] }>;
            };
          } | null>,
        ]);

        const seen = new Map<string, Record<string, unknown>>();
        const serverFriendlyName =
          directRes?.MediaContainer?.friendlyName ||
          hubsRes?.MediaContainer?.friendlyName ||
          validated.hostname;

        const pushPlexItem = (item: PlexTrackItem) => {
          if (seen.size >= limit) return;
          const part = item.Media?.[0]?.Part?.[0];
          if (!part?.key || !item.ratingKey) return;
          const rk = String(item.ratingKey);
          const id = `plex-${rk}`;
          if (seen.has(id)) return;
          const initialThumb = item.parentThumb || item.thumb || item.grandparentThumb;
          const rawFormat = (item.Media?.[0]?.audioCodec || part.container || preferredFormat).toUpperCase();
          const normalizedFormat = rawFormat === 'M4A' || rawFormat === 'AAC' ? 'MP4' : rawFormat;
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
            streamUrl: buildStreamProxyUrl(connId, part.key),
            artworkUrl: initialThumb ? buildStreamProxyUrl(connId, initialThumb) : undefined,
            format: normalizedFormat,
            bitrate: item.Media?.[0]?.bitrate
              ? `${Math.max(item.Media[0].bitrate, preferredBitrate)} kbps`
              : `${preferredBitrate} kbps`,
            fileSize: part.size,
            genre: genres[0] || item.parentGenre?.trim() || 'Plex Server',
            genres: genres.length > 0 ? genres : undefined,
            year: item.parentYear || item.year,
            addedAt: serverAddedAt ?? Date.now(),
            addedAtFromServer: serverAddedAt !== undefined,
            serverName: serverFriendlyName,
          });
        };

        for (const item of directRes?.MediaContainer?.Metadata || []) {
          pushPlexItem(item);
        }

        const matchedAlbumKeys: string[] = [];
        for (const hub of hubsRes?.MediaContainer?.Hub || []) {
          if (hub.type === 'track') {
            for (const item of hub.Metadata || []) {
              pushPlexItem(item);
            }
          } else if (hub.type === 'album') {
            for (const item of hub.Metadata || []) {
              if (item.ratingKey && matchedAlbumKeys.length < 3) {
                matchedAlbumKeys.push(String(item.ratingKey));
              }
            }
          }
        }

        // If the query matched albums (e.g. searching album/artist name), include their tracks too
        if (seen.size < limit && matchedAlbumKeys.length > 0) {
          const albumResults = await Promise.all(
            matchedAlbumKeys.map((albumKey) =>
              fetchJsonWithTimeout(
                `${baseUrl}/library/metadata/${encodeURIComponent(albumKey)}/children`,
                { headers },
                8000
              ).catch(() => null) as Promise<{
                MediaContainer?: { Metadata?: PlexTrackItem[] };
              } | null>
            )
          );
          for (const alb of albumResults) {
            for (const item of alb?.MediaContainer?.Metadata || []) {
              pushPlexItem(item);
            }
          }
        }

        return res.json({
          connectionId: connId,
          tracks: Array.from(seen.values()),
        });
      }

      if (provider === 'kodi') {
        const baseUrl = validated.toString().replace(/\/$/, '');
        const rpcUrl = baseUrl.endsWith('/jsonrpc') ? baseUrl : `${baseUrl}/jsonrpc`;
        const rootBase = baseUrl.replace(/\/jsonrpc$/, '');
        const username = String(syncConfig.username || '').trim();
        const password = String(syncConfig.password || '').trim();
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        };
        const authHeaders: Record<string, string> = {};
        if (username || password) {
          const encoded = Buffer.from(`${username}:${password}`).toString('base64');
          headers.Authorization = `Basic ${encoded}`;
          authHeaders.Authorization = `Basic ${encoded}`;
        }
        const connId = registerConnection(
          { provider: 'kodi', baseUrl: rootBase, headers: authHeaders },
          preferredConnectionId
        );

        const songsResp = (await fetchJsonWithTimeout(
          rpcUrl,
          {
            method: 'POST',
            headers,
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
                properties: [
                  'title',
                  'artist',
                  'album',
                  'duration',
                  'file',
                  'thumbnail',
                  'genre',
                  'year',
                  'dateadded',
                ],
                limits: { start: 0, end: limit },
              },
              id: 1,
            }),
          },
          10000
        )) as {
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
        };

        if (songsResp.error) {
          throw new Error(songsResp.error.message || 'Erreur recherche Kodi JSON-RPC.');
        }

        const tracks = (songsResp.result?.songs || [])
          .filter((s) => Boolean(s.file))
          .slice(0, limit)
          .map((s) => {
            const vfsPath = `/vfs/${encodeURIComponent(s.file!)}`;
            const thumbPath = s.thumbnail ? `/image/${encodeURIComponent(s.thumbnail)}` : undefined;
            const ext = s.file!.split('.').pop()?.toUpperCase();
            const serverAddedAt = parseServerTimestampMs(s.dateadded);
            return {
              id: `kodi-${connId.slice(0, 6)}-${s.songid}`,
              externalId: String(s.songid),
              title: s.title || s.label || 'Piste Kodi',
              artist:
                Array.isArray(s.artist) && s.artist.length > 0
                  ? s.artist.join(', ')
                  : 'Artiste Kodi',
              album: s.album || 'Kodi AudioLibrary',
              duration: s.duration || 0,
              sourceType: 'kodi',
              streamUrl: buildStreamProxyUrl(connId, vfsPath),
              artworkUrl: thumbPath ? buildStreamProxyUrl(connId, thumbPath) : undefined,
              format: ext && ext.length <= 5 ? ext : 'FLAC',
              genre: Array.isArray(s.genre) && s.genre[0] ? s.genre[0] : 'Kodi',
              genres: Array.isArray(s.genre) && s.genre.length > 0 ? s.genre : undefined,
              year: s.year && s.year > 0 ? s.year : undefined,
              addedAt: serverAddedAt ?? Date.now(),
              addedAtFromServer: serverAddedAt !== undefined,
              serverName: 'Kodi',
            };
          });

        return res.json({ connectionId: connId, tracks });
      }

      if (provider === 'subsonic') {
        const username = String(syncConfig.username || '').trim();
        const password = String(syncConfig.password || '').trim();
        if (!username || !password) {
          return res.status(400).json({ error: 'Identifiants Subsonic manquants.' });
        }
        const baseUrl = validated.toString().replace(/\/$/, '');
        const salt = crypto.randomBytes(6).toString('hex');
        const token = crypto.createHash('md5').update(`${password}${salt}`).digest('hex');
        const queryAuth: Record<string, string> = {
          u: username,
          t: token,
          s: salt,
          v: '1.16.1',
          c: 'StreamBridge',
          f: 'json',
        };
        const connId = registerConnection(
          { provider: 'subsonic', baseUrl, headers: {}, queryAuth },
          preferredConnectionId
        );

        const u = new URL(`${baseUrl}/rest/search3.view`);
        for (const [k, v] of Object.entries({
          ...queryAuth,
          query,
          songCount: String(limit),
          albumCount: '10',
          artistCount: '10',
        })) {
          u.searchParams.set(k, v);
        }

        const resp = (await fetchJsonWithTimeout(u.toString(), {}, 10000)) as {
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
        };

        if (resp['subsonic-response']?.status === 'failed') {
          throw new Error(
            resp['subsonic-response'].error?.message || 'Recherche Subsonic refusée.'
          );
        }

        const tracks = (resp['subsonic-response']?.searchResult3?.song || [])
          .slice(0, limit)
          .map((entry) => {
            const serverAddedAt = parseServerTimestampMs(entry.created);
            return {
              id: `sub-${connId.slice(0, 6)}-${entry.id}`,
              externalId: entry.id,
              title: entry.title,
              artist: entry.artist || 'Artiste Subsonic',
              album: entry.album || 'Subsonic',
              duration: entry.duration || 0,
              sourceType: 'subsonic',
              streamUrl: buildStreamProxyUrl(
                connId,
                `/rest/stream.view?id=${encodeURIComponent(entry.id)}`
              ),
              artworkUrl: entry.coverArt
                ? buildStreamProxyUrl(
                    connId,
                    `/rest/getCoverArt.view?id=${encodeURIComponent(entry.coverArt)}`
                  )
                : undefined,
              format: (entry.suffix || 'MP3').toUpperCase(),
              bitrate: entry.bitRate ? `${entry.bitRate} kbps` : undefined,
              fileSize: entry.size,
              genre: entry.genre?.trim() || 'Subsonic',
              year: entry.year && entry.year > 0 ? entry.year : undefined,
              addedAt: serverAddedAt ?? Date.now(),
              addedAtFromServer: serverAddedAt !== undefined,
              serverName: 'Subsonic',
            };
          });

        return res.json({ connectionId: connId, tracks });
      }

      if (provider === 'playon') {
        if (validated.protocol !== 'https:') {
          return res.status(400).json({ error: 'La connexion PlayOn doit utiliser HTTPS.' });
        }
        const token = String(syncConfig.token || '')
          .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
          .trim();
        if (!token) {
          return res.status(400).json({ error: 'Clé privée PlayOn manquante.' });
        }
        const baseUrl = normalizePlayOnBaseUrl(validated.toString());
        const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
        const connId = registerConnection(
          { provider: 'playon', baseUrl, headers },
          preferredConnectionId
        );

        let cached = playOnCatalogCache.get(baseUrl);
        if (!cached || Date.now() - cached.fetchedAt > PLAYON_CATALOG_CACHE_TTL_MS) {
          const response = await fetchWithTimeout(
            `${baseUrl}/api/integrations/streambridge/catalog`,
            { headers: { ...headers, 'Cache-Control': 'no-cache' }, cache: 'no-store' },
            12000
          );
          if (!response.ok) {
            throw new Error(`HTTP ${response.status} ${response.statusText}`);
          }
          const catalogPayload = (await response.json()) as {
            serverName?: string;
            tracks?: Array<Record<string, unknown>>;
          };
          const baseOrigin = validated.origin;
          const resolvePlayOnArtwork = (raw?: string): string | undefined => {
            if (!raw || typeof raw !== 'string') return undefined;
            const trimmed = raw.trim();
            if (!trimmed) return undefined;
            if (/^https?:\/\//i.test(trimmed)) {
              try {
                const parsedArt = new URL(trimmed);
                if (parsedArt.origin === baseOrigin && isAllowedPlayOnProxyPath(parsedArt.pathname)) {
                  return buildStreamProxyUrl(connId, `${parsedArt.pathname}${parsedArt.search}`);
                }
              } catch {
                return undefined;
              }
              return trimmed;
            }
            const rel = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
            if (isAllowedPlayOnProxyPath(rel.split('?')[0])) {
              return buildStreamProxyUrl(connId, rel);
            }
            return `${baseUrl}${rel}`;
          };

          const allTracks = (Array.isArray(catalogPayload.tracks) ? catalogPayload.tracks : []).flatMap(
            (track) => {
              const rawId = track.id;
              const trackId =
                typeof rawId === 'string'
                  ? rawId.trim()
                  : typeof rawId === 'number' && Number.isFinite(rawId)
                  ? String(rawId)
                  : '';
              const streamPath = typeof track.streamPath === 'string' ? track.streamPath : '';
              if (
                !trackId ||
                typeof track.title !== 'string' ||
                !streamPath.startsWith('/api/integrations/streambridge/stream/')
              ) {
                return [];
              }
              const serverAddedAt = extractPlayOnTrackTimestamp(track);
              const rawArt = extractPlayOnArtworkField(track);
              return [
                {
                  id: `playon-${trackId}`,
                  title: track.title,
                  artist: typeof track.artist === 'string' ? track.artist : 'Artiste inconnu',
                  album: typeof track.album === 'string' ? track.album : '',
                  duration: Number(track.duration) || 0,
                  sourceType: 'playon',
                  streamUrl: buildStreamProxyUrl(connId, streamPath),
                  artworkUrl: resolvePlayOnArtwork(rawArt),
                  format: 'ORIGINAL',
                  genre: typeof track.genre === 'string' ? track.genre : 'Musique',
                  year: Number(track.year) || undefined,
                  addedAt: serverAddedAt ?? Date.now(),
                  addedAtFromServer: serverAddedAt !== undefined,
                  serverName: catalogPayload.serverName || validated.hostname,
                  externalId: trackId,
                },
              ];
            }
          );

          cached = {
            fetchedAt: Date.now(),
            serverName: catalogPayload.serverName || validated.hostname,
            tracks: allTracks,
          };
          playOnCatalogCache.set(baseUrl, cached);
          if (playOnCatalogCache.size > 10) {
            const oldestKey = playOnCatalogCache.keys().next().value;
            if (oldestKey) playOnCatalogCache.delete(oldestKey);
          }
        }

        const matched = cached.tracks
          .filter((t) => matchesText([t.title, t.artist, t.album, t.genre, t.year]))
          .slice(0, limit);

        return res.json({ connectionId: connId, tracks: matched });
      }

      if (provider === 'amazon') {
        const bearerToken = String(syncConfig.token || '').trim();
        const baseUrl = validated.toString().replace(/\/$/, '');
        const headers: Record<string, string> = { Accept: 'application/json' };
        if (bearerToken) headers.Authorization = `Bearer ${bearerToken}`;
        const connId = registerConnection(
          {
            provider: 'amazon',
            baseUrl,
            headers: bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {},
          },
          preferredConnectionId
        );

        const payload = (await fetchJsonWithTimeout(`${baseUrl}/playlists`, { headers }, 10000)) as {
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
        };

        const tracks: Array<Record<string, unknown>> = [];
        for (const pl of payload.playlists || []) {
          for (const tr of pl.tracks || []) {
            if (tracks.length >= limit) break;
            if (!matchesText([tr.title, tr.artist, tr.album, pl.name])) continue;
            const tid = `amz-${connId.slice(0, 6)}-${tr.id || crypto.createHash('sha1').update(`${tr.title}:${tr.artist || ''}`).digest('hex').slice(0, 8)}`;
            const isRelative = tr.streamUrl.startsWith('/');
            tracks.push({
              id: tid,
              externalId: tr.id,
              title: tr.title,
              artist: tr.artist || 'Amazon Music',
              album: tr.album || pl.name,
              duration: tr.duration || 0,
              sourceType: 'amazon',
              streamUrl: isRelative ? buildStreamProxyUrl(connId, tr.streamUrl) : tr.streamUrl,
              artworkUrl: tr.artworkUrl,
              format: tr.format || 'AAC',
              genre: 'Amazon Music',
              addedAt: Date.now(),
              serverName: 'Amazon Music',
            });
          }
        }
        return res.json({ connectionId: connId, tracks });
      }

      return res.json({ tracks: [] });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Erreur lors de la recherche serveur.',
      });
    }
  });

  app.post('/api/servers/export-playlist', async (req: Request, res: Response) => {
    try {
      const connectionId = String(req.body?.connectionId || '').trim();
      const playlistName = String(req.body?.playlistName || '').trim().slice(0, 120);
      const rawTracks = Array.isArray(req.body?.tracks) ? req.body.tracks : [];

      if (!connectionId || !playlistName) {
        return res.status(400).json({ error: 'Connexion serveur et nom de playlist requis.' });
      }

      const conn = connectionRegistry.get(connectionId);
      if (!conn) {
        return res.status(404).json({
          error:
            'Session serveur expirée côté proxy. Reconnectez le serveur depuis l’onglet Serveurs puis réessayez.',
        });
      }

      interface IncomingTrack {
        id?: string;
        title?: string;
        artist?: string;
        album?: string;
        externalId?: string;
        streamUrl?: string;
      }
      if (conn.provider === 'playon' && rawTracks.length > 10000) {
        return res.status(413).json({ error: 'La playlist PlayOn dépasse 10 000 morceaux.' });
      }
      const tracks: IncomingTrack[] = rawTracks.slice(0, conn.provider === 'playon' ? 10000 : 250);

      if (conn.provider === 'playon') {
        const playlistId = String(req.body?.playlistId || '').trim();
        if (!/^[a-zA-Z0-9_-]{1,120}$/.test(playlistId)) {
          return res.status(400).json({ error: 'Identifiant de playlist PlayOn invalide.' });
        }
        const syncResponse = await fetchJsonWithTimeout(
          `${conn.baseUrl}/api/integrations/streambridge/playlists`,
          {
            method: 'PUT',
            headers: { ...conn.headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              playlists: [{
                id: playlistId,
                name: playlistName,
                description: 'Playlist synchronisée depuis StreamBridge.',
                trackIds: tracks.map((track) => track.externalId || track.id || '').filter(Boolean),
              }],
            }),
          }
        ) as { playlists?: Array<{ id?: string; trackIds?: string[] }> };
        const pushedCount =
          syncResponse.playlists?.find((playlist) => playlist.id === playlistId)?.trackIds
            ?.length || 0;
        return res.json({
          ok: true,
          pushedCount,
          message: `Playlist "${playlistName}" synchronisée avec PlayOn (${pushedCount} référence(s)).`,
        });
      }

      if (conn.provider === 'plex') {
        const headers = { Accept: 'application/json', ...conn.headers };
        const rootInfo = (await fetchJsonWithTimeout(`${conn.baseUrl}/`, { headers })) as {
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
              const searchRes = (await fetchJsonWithTimeout(
                `${conn.baseUrl}/search?query=${encodeURIComponent(tr.title)}&type=10`,
                { headers }
              )) as {
                MediaContainer?: {
                  Metadata?: Array<{ ratingKey?: string; grandparentTitle?: string }>;
                };
              };
              const candidate = searchRes.MediaContainer?.Metadata?.[0];
              if (candidate?.ratingKey) {
                ratingKeys.push(String(candidate.ratingKey));
              }
            } catch {
              // Skip unsearchable item
            }
          }
        }

        if (ratingKeys.length === 0) {
          return res.status(400).json({
            error:
              'Aucun titre correspondant trouvé dans la bibliothèque Plex. Exportez en .m3u8 ou synchronisez d’abord les titres Plex.',
          });
        }

        const normalizedName = playlistName.trim().toLowerCase();
        let existingMatches: Array<{ ratingKey: string; title?: string; smart?: boolean | number }> = [];
        try {
          const existingJson = (await fetchJsonWithTimeout(
            `${conn.baseUrl}/playlists?playlistType=audio`,
            { headers }
          )) as {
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
        } catch {
          // Fallback to creating if listing fails
        }

        const addChunksToPlaylist = async (targetRatingKey: string, startIndex: number) => {
          for (let i = startIndex; i < ratingKeys.length; i += 80) {
            const chunk = ratingKeys.slice(i, i + 80);
            const chunkUri = `server://${machineId}/com.plexapp.plugins.library/library/metadata/${chunk.join(',')}`;
            const itemsRes = await fetchWithTimeout(
              `${conn.baseUrl}/playlists/${encodeURIComponent(targetRatingKey)}/items?uri=${encodeURIComponent(chunkUri)}`,
              { method: 'PUT', headers }
            );
            if (!itemsRes.ok) {
              const fallbackRes = await fetchWithTimeout(
                `${conn.baseUrl}/playlists/${encodeURIComponent(targetRatingKey)}?uri=${encodeURIComponent(chunkUri)}`,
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
          const clearRes = await fetchWithTimeout(
            `${conn.baseUrl}/playlists/${encodeURIComponent(primaryKey)}/items`,
            { method: 'DELETE', headers }
          );
          if (!clearRes.ok && clearRes.status !== 404) {
            throw new Error(`Vidage de la playlist Plex refusé (HTTP ${clearRes.status}).`);
          }
          await addChunksToPlaylist(primaryKey, 0);

          for (const dup of existingMatches.slice(1)) {
            await fetchWithTimeout(
              `${conn.baseUrl}/playlists/${encodeURIComponent(String(dup.ratingKey))}`,
              { method: 'DELETE', headers }
            ).catch(() => null);
          }

          return res.json({
            ok: true,
            provider: 'plex',
            pushedCount: ratingKeys.length,
            message: `Playlist "${playlistName}" mise à jour sur Plex (${ratingKeys.length} titre(s)).`,
          });
        }

        const firstChunk = ratingKeys.slice(0, 80);
        const firstUri = `server://${machineId}/com.plexapp.plugins.library/library/metadata/${firstChunk.join(',')}`;
        const createUrl = `${conn.baseUrl}/playlists?type=audio&title=${encodeURIComponent(
          playlistName
        )}&smart=0&uri=${encodeURIComponent(firstUri)}`;

        const createRes = await fetchWithTimeout(createUrl, { method: 'POST', headers });
        if (!createRes.ok) {
          const txt = await createRes.text().catch(() => '');
          throw new Error(
            `HTTP ${createRes.status} ${createRes.statusText}${txt ? ` — ${txt.slice(0, 140)}` : ''}`
          );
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
        return res.json({
          ok: true,
          provider: 'plex',
          pushedCount: ratingKeys.length,
          message: `Playlist "${playlistName}" créée sur Plex (${ratingKeys.length} titre(s)).`,
        });
      }

      if (conn.provider === 'kodi') {
        const rpcUrl = `${conn.baseUrl}/jsonrpc`;
        const headers = {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...conn.headers,
        };

        let kodiSongs: Array<{ songid: number; title?: string; label?: string }> = [];
        const needsLookup = tracks.some((t) => !t.externalId || !/^\d+$/.test(String(t.externalId)));
        if (needsLookup) {
          const allResp = (await fetchJsonWithTimeout(rpcUrl, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              jsonrpc: '2.0',
              method: 'AudioLibrary.GetSongs',
              params: { properties: ['title'], limits: { start: 0, end: 500 } },
              id: 10,
            }),
          })) as { result?: { songs?: Array<{ songid: number; title?: string; label?: string }> } };
          kodiSongs = allResp.result?.songs || [];
        }

        await fetchJsonWithTimeout(rpcUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            jsonrpc: '2.0',
            method: 'Playlist.Clear',
            params: { playlistid: 0 },
            id: 11,
          }),
        });

        let pushedCount = 0;
        for (const tr of tracks) {
          let item: Record<string, unknown> | null = null;
          if (tr.externalId && /^\d+$/.test(String(tr.externalId))) {
            item = { songid: Number(tr.externalId) };
          } else if (tr.title) {
            const match = kodiSongs.find(
              (s) => (s.title || s.label || '').toLowerCase() === tr.title!.toLowerCase()
            );
            if (match) {
              item = { songid: match.songid };
            } else if (tr.streamUrl && /^https?:\/\//i.test(tr.streamUrl)) {
              item = { file: tr.streamUrl };
            }
          }
          if (item) {
            await fetchJsonWithTimeout(rpcUrl, {
              method: 'POST',
              headers,
              body: JSON.stringify({
                jsonrpc: '2.0',
                method: 'Playlist.Add',
                params: { playlistid: 0, item },
                id: 12 + pushedCount,
              }),
            });
            pushedCount++;
          }
        }

        return res.json({
          ok: true,
          provider: 'kodi',
          pushedCount,
          message: `Playlist "${playlistName}" envoyée vers Kodi (${pushedCount} titre(s)).`,
        });
      }

      if (conn.provider === 'subsonic') {
        const buildSubUrl = (endpoint: string, pairs: Array<[string, string]>) => {
          const u = new URL(`${conn.baseUrl}/rest/${endpoint}`);
          for (const [k, v] of Object.entries(conn.queryAuth || {})) {
            u.searchParams.set(k, v);
          }
          for (const [k, v] of pairs) {
            u.searchParams.append(k, v);
          }
          return u.toString();
        };

        const songIds: string[] = [];
        for (const tr of tracks) {
          if (tr.externalId) {
            songIds.push(String(tr.externalId));
          } else if (tr.title) {
            try {
              const sResp = (await fetchJsonWithTimeout(
                buildSubUrl('search3.view', [['query', tr.title], ['songCount', '1']])
              )) as {
                'subsonic-response'?: { searchResult3?: { song?: Array<{ id: string }> } };
              };
              const sid = sResp['subsonic-response']?.searchResult3?.song?.[0]?.id;
              if (sid) songIds.push(sid);
            } catch {
              // Skip
            }
          }
        }

        if (songIds.length === 0) {
          return res.status(400).json({
            error: 'Aucun morceau correspondant trouvé sur Subsonic.',
          });
        }

        const pairs: Array<[string, string]> = [['name', playlistName]];
        for (const id of songIds) pairs.push(['songId', id]);
        await fetchJsonWithTimeout(buildSubUrl('createPlaylist.view', pairs));

        return res.json({
          ok: true,
          provider: 'subsonic',
          pushedCount: songIds.length,
          message: `Playlist "${playlistName}" créée sur Subsonic (${songIds.length} titre(s)).`,
        });
      }

      if (conn.provider === 'amazon') {
        await fetchJsonWithTimeout(`${conn.baseUrl}/playlists`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...conn.headers },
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
        return res.json({
          ok: true,
          provider: 'amazon',
          pushedCount: tracks.length,
          message: `Playlist "${playlistName}" exportée vers le serveur Bridge Amazon Music.`,
        });
      }

      return res.status(400).json({ error: 'Fournisseur non pris en charge pour l’export.' });
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error ? err.message : 'Erreur lors de la synchronisation vers le serveur.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // 5C. GITHUB OTA UPDATES & RELEASE MANIFEST (APK / WINDOWS EXE / WEB BUNDLE)
  // ---------------------------------------------------------------------------
  function parseVersionParts(raw: string): [number, number, number, number] | null {
    const cleaned = raw.trim().replace(/^v/i, '');
    const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)(?:[-.+]b?(\d+))?/i);
    if (!match) return null;
    return [
      Number.parseInt(match[1], 10) || 0,
      Number.parseInt(match[2], 10) || 0,
      Number.parseInt(match[3], 10) || 0,
      match[4] ? Number.parseInt(match[4], 10) || 0 : 0,
    ];
  }

  function isRemoteVersionNewer(remoteTag: string, currentVersion: string): boolean {
    const cleanRemote = remoteTag.trim().replace(/^v/i, '');
    const cleanCurrent = currentVersion.trim().replace(/^v/i, '');
    if (!cleanRemote || cleanRemote === cleanCurrent) return false;
    const r = parseVersionParts(cleanRemote);
    const c = parseVersionParts(cleanCurrent);
    if (!r || !c) {
      return cleanRemote !== cleanCurrent;
    }
    for (let i = 0; i < 4; i++) {
      if (r[i] > c[i]) return true;
      if (r[i] < c[i]) return false;
    }
    return false;
  }

  app.get('/api/ota/manifest', async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const fs = await import('node:fs/promises');
      const otaManifestPath = process.env.OTA_DIST_DIR
        ? path.resolve(process.env.OTA_DIST_DIR, 'ota-manifest.json')
        : '';
      const manifestPath =
        otaManifestPath && fsSync.existsSync(otaManifestPath)
          ? otaManifestPath
          : path.resolve(APP_ROOT, 'public', 'ota-manifest.json');
      const raw = await fs.readFile(manifestPath, 'utf8');
      res.json(JSON.parse(raw));
    } catch {
      res.json({
        name: 'StreamBridge',
        version: '1.2.0',
        buildId: '2026.12.05-ota',
        githubRepo: 'Gavosta/StreamBridge',
        otaChannel: 'stable',
      });
    }
  });

  app.get('/api/github/updates', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const repoParam = String(req.query.repo || 'Gavosta/StreamBridge').trim();
      if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repoParam)) {
        return res.status(400).json({ error: 'Format du dépôt GitHub invalide (ex: Gavosta/StreamBridge).' });
      }

      const fs = await import('node:fs/promises');
      let currentVersion = '1.2.0';
      let currentBuildId = '2026.12.05-ota';
      try {
        const pkgRaw = await fs.readFile(path.resolve(APP_ROOT, 'package.json'), 'utf8');
        const pkg = JSON.parse(pkgRaw) as { version?: string };
        if (pkg.version) currentVersion = pkg.version;
        const otaManifestPath = process.env.OTA_DIST_DIR
          ? path.resolve(process.env.OTA_DIST_DIR, 'ota-manifest.json')
          : '';
        const manifestPath =
          otaManifestPath && fsSync.existsSync(otaManifestPath)
            ? otaManifestPath
            : path.resolve(APP_ROOT, 'public', 'ota-manifest.json');
        const manifestRaw = await fs.readFile(manifestPath, 'utf8');
        const m = JSON.parse(manifestRaw) as { version?: string; buildId?: string };
        if (m.version) currentVersion = m.version;
        if (m.buildId) currentBuildId = m.buildId;
      } catch {
        // Fallback defaults
      }

      const bust = Date.now();
      const ghHeaders: Record<string, string> = {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'StreamBridge-OTA/1.2',
      };
      if (process.env.GITHUB_TOKEN) {
        ghHeaders.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
      }

      const [releaseRes, listRes, commitRes] = await Promise.all([
        fetch(`https://api.github.com/repos/${repoParam}/releases/latest?_=${bust}`, {
          headers: ghHeaders,
          cache: 'no-store',
        }),
        fetch(`https://api.github.com/repos/${repoParam}/releases?per_page=5&_=${bust}`, {
          headers: ghHeaders,
          cache: 'no-store',
        }),
        fetch(`https://api.github.com/repos/${repoParam}/commits/main?_=${bust}`, {
          headers: ghHeaders,
          cache: 'no-store',
        }),
      ]);

      if (!releaseRes.ok && !listRes.ok) {
        const status = releaseRes.status || listRes.status;
        if (status === 403 || status === 429) {
          return res.status(502).json({
            error: 'Limite de requêtes GitHub atteinte. Réessayez dans quelques minutes.',
          });
        }
        return res.status(502).json({
          error: `Impossible de vérifier les mises à jour sur GitHub (HTTP ${status}).`,
        });
      }

      type GitHubReleasePayload = {
        tag_name: string;
        name?: string;
        published_at?: string;
        body?: string;
        html_url: string;
        draft?: boolean;
        prerelease?: boolean;
        assets?: Array<{ name: string; browser_download_url: string; size: number }>;
      };

      let relLatest: GitHubReleasePayload | null = null;
      if (releaseRes.ok) {
        relLatest = (await releaseRes.json()) as GitHubReleasePayload;
      }

      let relNewest: GitHubReleasePayload | null = null;
      if (listRes.ok) {
        const list = (await listRes.json()) as GitHubReleasePayload[];
        const stableList = (list || []).filter((r) => !r.draft && !r.prerelease);
        const candidates = stableList.length > 0 ? stableList : (list || []).filter((r) => !r.draft);
        for (const candidate of candidates) {
          if (
            !relNewest ||
            (candidate.tag_name &&
              relNewest.tag_name &&
              isRemoteVersionNewer(candidate.tag_name, relNewest.tag_name))
          ) {
            relNewest = candidate;
          }
        }
      }

      let rel: GitHubReleasePayload | null = relLatest || relNewest;
      if (
        relLatest &&
        relNewest &&
        relNewest.tag_name &&
        relLatest.tag_name &&
        isRemoteVersionNewer(relNewest.tag_name, relLatest.tag_name)
      ) {
        rel = relNewest;
      }

      let latestRelease: {
        tagName: string;
        name: string;
        publishedAt: string;
        notes: string;
        htmlUrl: string;
        apkAsset: { name: string; url: string; size: number } | null;
        exeAsset: { name: string; url: string; size: number } | null;
        otaBundleAsset: { name: string; url: string; size: number } | null;
      } | null = null;

      if (rel) {
        const assets = rel.assets || [];
        const apk = assets.find((a) => a.name.toLowerCase().endsWith('.apk')) || null;
        const exe =
          assets.find(
            (a) => a.name.toLowerCase().endsWith('.exe') && a.name.toLowerCase().includes('setup')
          ) ||
          assets.find((a) => a.name.toLowerCase().endsWith('.exe')) ||
          null;
        const otaZip =
          assets.find(
            (a) =>
              a.name.toLowerCase().includes('ota') ||
              a.name.toLowerCase().includes('web-bundle') ||
              a.name.toLowerCase().endsWith('.zip')
          ) || null;

        latestRelease = {
          tagName: rel.tag_name,
          name: rel.name || rel.tag_name,
          publishedAt: rel.published_at || '',
          notes: rel.body || '',
          htmlUrl: rel.html_url,
          apkAsset: apk
            ? { name: apk.name, url: apk.browser_download_url, size: apk.size }
            : null,
          exeAsset: exe
            ? { name: exe.name, url: exe.browser_download_url, size: exe.size }
            : null,
          otaBundleAsset: otaZip
            ? { name: otaZip.name, url: otaZip.browser_download_url, size: otaZip.size }
            : null,
        };
      }

      let latestCommit: {
        sha: string;
        shortSha: string;
        message: string;
        date: string;
        htmlUrl: string;
      } | null = null;

      let effectiveCommitRes = commitRes;
      if (!effectiveCommitRes.ok) {
        effectiveCommitRes = await fetch(`https://api.github.com/repos/${repoParam}/commits/master?_=${bust}`, {
          headers: ghHeaders,
          cache: 'no-store',
        });
      }

      if (effectiveCommitRes.ok) {
        const c = (await effectiveCommitRes.json()) as {
          sha: string;
          html_url: string;
          commit?: { message?: string; author?: { date?: string } };
        };
        latestCommit = {
          sha: c.sha,
          shortSha: c.sha.slice(0, 7),
          message: (c.commit?.message || '').split('\n')[0],
          date: c.commit?.author?.date || '',
          htmlUrl: c.html_url,
        };
      }

      const normalizedRemoteTag = latestRelease?.tagName?.replace(/^v/i, '') || '';
      const updateAvailable = Boolean(
        normalizedRemoteTag && isRemoteVersionNewer(normalizedRemoteTag, currentVersion)
      );
      const remoteParts = normalizedRemoteTag ? parseVersionParts(normalizedRemoteTag) : null;
      const remoteBuildNumber = remoteParts && remoteParts[3] > 0 ? remoteParts[3] : null;

      res.json({
        repo: repoParam,
        currentVersion,
        currentBuildId,
        checkedAt: Date.now(),
        updateAvailable,
        remoteBuildNumber,
        latestRelease,
        latestCommit,
        repoUrl: `https://github.com/${repoParam}`,
        releasesUrl: `https://github.com/${repoParam}/releases`,
      });
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error ? err.message : 'Impossible de contacter GitHub pour les mises à jour.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // 6. REGISTERED-CONNECTION STREAM & ARTWORK PROXY (NO SSRF / NO SECRET LEAK)
  // ---------------------------------------------------------------------------
  app.post('/api/proxy/reregister', async (req: Request, res: Response) => {
    try {
      const connId = String(req.body?.connId || '').trim();
      const provider = String(req.body?.provider || '').trim() as RegisteredConnection['provider'];
      const serverUrl = String(req.body?.serverUrl || '').trim();
      const syncConfig = (req.body?.syncConfig || {}) as {
        authToken?: string;
        clientId?: string;
        username?: string;
        password?: string;
        token?: string;
      };

      if (!/^[a-f0-9]{16,32}$/i.test(connId)) {
        return res.status(400).json({ error: 'Identifiant de connexion invalide.' });
      }
      if (connectionRegistry.has(connId)) {
        return res.json({ ok: true, alreadyActive: true });
      }
      if (!serverUrl || !['plex', 'kodi', 'amazon', 'subsonic', 'playon'].includes(provider)) {
        return res.status(400).json({ error: 'Paramètres serveur incomplets.' });
      }

      const validated = await assertSafeExternalUrl(serverUrl);
      if (provider === 'playon' && validated.protocol !== 'https:') {
        return res.status(400).json({ error: 'La connexion PlayOn doit utiliser HTTPS.' });
      }
      let baseUrl = validated.toString().replace(/\/$/, '');
      const headers: Record<string, string> = {};
      let queryAuth: Record<string, string> | undefined;

      if (provider === 'plex') {
        const authToken = String(syncConfig.authToken || '').trim();
        if (!authToken) {
          return res.status(400).json({ error: 'Jeton Plex manquant.' });
        }
        headers['X-Plex-Token'] = authToken;
        headers['X-Plex-Client-Identifier'] = String(syncConfig.clientId || 'streambridge-web').trim();
      } else if (provider === 'kodi') {
        baseUrl = baseUrl.replace(/\/jsonrpc$/, '');
        const username = String(syncConfig.username || '').trim();
        const password = String(syncConfig.password || '').trim();
        if (username || password) {
          headers.Authorization = `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;
        }
      } else if (provider === 'subsonic') {
        const username = String(syncConfig.username || '').trim();
        const password = String(syncConfig.password || '').trim();
        if (!username || !password) {
          return res.status(400).json({ error: 'Identifiants Subsonic manquants.' });
        }
        const salt = crypto.randomBytes(6).toString('hex');
        const token = crypto.createHash('md5').update(`${password}${salt}`).digest('hex');
        queryAuth = {
          u: username,
          t: token,
          s: salt,
          v: '1.16.1',
          c: 'StreamBridge',
          f: 'json',
        };
      } else if (provider === 'amazon') {
        const bearerToken = String(syncConfig.token || '').trim();
        if (bearerToken) {
          headers.Authorization = `Bearer ${bearerToken}`;
        }
      } else if (provider === 'playon') {
        const token = String(syncConfig.token || '').trim();
        if (!token) {
          return res.status(400).json({ error: 'Clé privée PlayOn manquante.' });
        }
        headers.Authorization = `Bearer ${token}`;
      }

      registerConnection({ provider, baseUrl, headers, queryAuth }, connId);
      res.json({ ok: true, reregistered: true });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Impossible de restaurer la connexion proxy.',
      });
    }
  });

  app.get('/api/proxy/stream', async (req: Request, res: Response) => {
    try {
      const connId = String(req.query.conn || '');
      const relPath = String(req.query.path || '');
      const conn = connectionRegistry.get(connId);
      if (!conn) {
        return res.status(404).json({ error: 'Connexion serveur expirée. Veuillez resynchroniser le serveur.' });
      }
      if (!relPath.startsWith('/') || relPath.startsWith('//')) {
        return res.status(400).json({ error: 'Chemin média invalide.' });
      }

      const baseOrigin = new URL(conn.baseUrl).origin;
      const target = new URL(`${conn.baseUrl}${relPath}`);
      if (target.origin !== baseOrigin) {
        return res.status(400).json({ error: 'Origine média non autorisée.' });
      }
      if (conn.provider === 'playon' && !isAllowedPlayOnProxyPath(target.pathname)) {
        return res.status(403).json({ error: 'Le pont PlayOn ne peut streamer que les morceaux et pochettes autorisés.' });
      }
      if (conn.queryAuth) {
        for (const [k, v] of Object.entries(conn.queryAuth)) {
          if (!target.searchParams.has(k)) {
            target.searchParams.set(k, v);
          }
        }
      }

      const bypassCache = typeof req.query.v === 'string' && req.query.v.length > 0;
      const forwardHeaders: Record<string, string> = { ...conn.headers };
      if (bypassCache) {
        forwardHeaders['Cache-Control'] = 'no-cache';
        forwardHeaders.Pragma = 'no-cache';
      }
      if (typeof req.headers.range === 'string') {
        forwardHeaders.Range = req.headers.range;
      }

      const upstream = await fetch(target.toString(), {
        headers: forwardHeaders,
        ...(bypassCache ? { cache: 'no-store' as RequestCache } : {}),
      });
      if (!upstream.ok && upstream.status !== 206) {
        return res.status(upstream.status).end();
      }

      res.status(upstream.status);
      const copyHeaders = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'cache-control'];
      for (const h of copyHeaders) {
        const val = upstream.headers.get(h);
        if (val) res.setHeader(h, val);
      }
      if (bypassCache) {
        res.setHeader('Cache-Control', 'no-store');
      }

      if (!upstream.body) {
        return res.end();
      }

      const nodeStream = Readable.fromWeb(upstream.body as unknown as import('node:stream/web').ReadableStream);
      nodeStream.pipe(res);
    } catch {
      if (!res.headersSent) {
        res.status(502).json({ error: 'Impossible de streamer le flux depuis le serveur.' });
      }
    }
  });

  app.get('/api/radio/stream', async (req: Request, res: Response) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl) {
      return res.status(400).json({ error: 'Paramètre url manquant.' });
    }

    const ac = new AbortController();
    const onClose = () => ac.abort();
    req.on('close', onClose);

    try {
      let currentUrl = (await assertSafeExternalUrl(rawUrl)).toString();
      let upstream: globalThis.Response | null = null;

      for (let hop = 0; hop < 4; hop += 1) {
        const resp = await fetch(currentUrl, {
          redirect: 'manual',
          signal: ac.signal,
          headers: {
            'User-Agent': 'StreamBridge/1.2',
            Accept: '*/*',
            'Icy-MetaData': '0',
          },
        });

        if (resp.status >= 300 && resp.status < 400) {
          const loc = resp.headers.get('location');
          if (!loc) {
            return res.status(502).json({ error: 'Redirection radio invalide.' });
          }
          const next = new URL(loc, currentUrl).toString();
          currentUrl = (await assertSafeExternalUrl(next)).toString();
          continue;
        }

        upstream = resp;
        break;
      }

      if (!upstream) {
        return res.status(502).json({ error: 'Trop de redirections pour ce flux radio.' });
      }

      if (!upstream.ok) {
        return res.status(upstream.status).end();
      }

      const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
      const allowedType =
        !contentType ||
        contentType.startsWith('audio/') ||
        contentType.includes('mpegurl') ||
        contentType.includes('ogg') ||
        contentType.includes('octet-stream') ||
        contentType.startsWith('video/mp4') ||
        contentType.startsWith('video/mpeg') ||
        contentType.includes('aac') ||
        contentType.includes('pls');

      if (!allowedType) {
        return res.status(415).json({ error: 'Ce lien ne correspond pas à un flux audio.' });
      }

      res.status(200);
      res.setHeader('Content-Type', upstream.headers.get('content-type') || 'audio/mpeg');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');

      if (!upstream.body) {
        return res.end();
      }

      const nodeStream = Readable.fromWeb(
        upstream.body as unknown as import('node:stream/web').ReadableStream
      );
      nodeStream.on('error', () => {
        if (!res.headersSent) res.status(502).end();
        else res.end();
      });
      nodeStream.pipe(res);
    } catch (err) {
      if (ac.signal.aborted) return;
      if (!res.headersSent) {
        const msg =
          err instanceof Error ? err.message : 'Impossible de lire ce flux radio.';
        res.status(502).json({ error: msg });
      }
    } finally {
      req.off('close', onClose);
    }
  });

  // ---------------------------------------------------------------------------
  // VITE DEV MIDDLEWARE OR PRODUCTION STATIC SERVING
  // ---------------------------------------------------------------------------
  if (process.env.NODE_ENV !== 'production') {
    app.get('/@vite/client', (_req: Request, res: Response) => {
      res.type('application/javascript; charset=utf-8').send(`
const sheetsMap = new Map();
if ("document" in globalThis) {
  document.querySelectorAll("style[data-vite-dev-id]").forEach((el) => {
    sheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
}
const cspNonce = "document" in globalThis
  ? document.querySelector("meta[property=csp-nonce]")?.nonce
  : undefined;
let lastInsertedStyle;

export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("type", "text/css");
    style.setAttribute("data-vite-dev-id", id);
    style.textContent = content;
    if (cspNonce) {
      style.setAttribute("nonce", cspNonce);
    }
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => {
        lastInsertedStyle = undefined;
      }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement("afterend", style);
    }
    lastInsertedStyle = style;
  } else {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}

export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}

export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    decline() {},
    on() {},
    off() {},
    send() {},
  };
}

export function injectQuery(url, queryToInject) {
  if (url[0] !== "." && url[0] !== "/") {
    return url;
  }
  const pathname = url.replace(/[?#].*$/, "");
  const { search, hash } = new URL(url, "http://vite.dev");
  return \`\${pathname}?\${queryToInject}\${search ? "&" + search.slice(1) : ""}\${hash || ""}\`;
}

export class ErrorOverlay {
  constructor() {}
}
`);
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const otaDir = process.env.OTA_DIST_DIR ? path.resolve(process.env.OTA_DIST_DIR) : '';
    const distDir =
      otaDir && fsSync.existsSync(path.join(otaDir, 'index.html'))
        ? otaDir
        : path.resolve(APP_ROOT, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const startListening = (targetPort: number, allowFallback: boolean) => {
    const server = app.listen(targetPort, HOST, () => {
      const addr = server.address();
      const boundPort = addr && typeof addr === 'object' ? addr.port : targetPort;
      console.log(`StreamBridge server listening on http://${HOST}:${boundPort}`);
    });
    server.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE' && allowFallback) {
        console.warn(`Port ${targetPort} déjà utilisé — sélection automatique d’un port libre...`);
        startListening(0, false);
        return;
      }
      console.error(`Impossible de démarrer StreamBridge sur ${HOST}:${targetPort}:`, err.message);
      process.exitCode = 1;
    });
  };

  startListening(PORT, !hasExplicitPort);
}

void createApp();
