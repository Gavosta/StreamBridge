import { AudioQualityFormat, CacheOptions, Track } from '../types/audio';
import { getSynthTrackBlobUrl } from '../utils/synthTracks';

const DB_NAME = 'streambridge_offline_v2';
const DB_VERSION = 3;
const AUDIO_STORE = 'audio_blobs';
const ARTWORK_STORE = 'artwork_blobs';
const LYRICS_STORE = 'lyrics_cache';
const META_STORE = 'offline_meta';
const VAULT_STORE = 'vault_store';
const MAX_ARTWORK_DIM = 600;
const ARTWORK_COMPRESS_THRESHOLD_BYTES = 90 * 1024;

interface StoredAudioRecord {
  trackId: string;
  blob: Blob;
  mimeType: string;
  sizeBytes: number;
  format: string;
  bitrate: number;
  cachedAt: number;
}

interface StoredAudioMetaRecord {
  trackId: string;
  sizeBytes: number;
  cachedAt: number;
}

interface StoredArtworkRecord {
  trackId: string;
  blob: Blob;
  sizeBytes: number;
  cachedAt: number;
}

interface StoredLyricsRecord {
  trackId: string;
  lyrics: string;
  cachedAt: number;
}

const memoryBlobUrlCache = new Map<string, string>();
const memoryArtworkUrlCache = new Map<string, string>();
const inFlightArtworkReads = new Map<string, Promise<string | null>>();
const predecodedArtworkUrls = new Set<string>();

let dbPromise: Promise<IDBDatabase> | null = null;
let lyricsBackendUnavailable = false;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      dbPromise = null;
      reject(new Error('IndexedDB non disponible dans ce navigateur.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(AUDIO_STORE)) {
        db.createObjectStore(AUDIO_STORE, { keyPath: 'trackId' });
      }
      if (!db.objectStoreNames.contains(ARTWORK_STORE)) {
        db.createObjectStore(ARTWORK_STORE, { keyPath: 'trackId' });
      }
      if (!db.objectStoreNames.contains(LYRICS_STORE)) {
        db.createObjectStore(LYRICS_STORE, { keyPath: 'trackId' });
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: 'trackId' });
      }
      if (!db.objectStoreNames.contains(VAULT_STORE)) {
        db.createObjectStore(VAULT_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error('Erreur ouverture IndexedDB'));
    };
  });
  return dbPromise;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 30000
): Promise<Response> {
  if (typeof AbortController === 'undefined') {
    return fetch(url, init);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

const IDB_WRITE_TIMEOUT_MS = 25000;
const STREAM_STALL_TIMEOUT_MS = 20000;
const STREAM_TOTAL_TIMEOUT_MS = 90000;
let lyricsFailureStreak = 0;
let lyricsCooldownUntil = 0;

function isPermanentHttpStatus(status: number): boolean {
  return status === 400 || status === 401 || status === 403 || status === 404 || status === 410 || status === 415;
}

function getHttpStatusFromError(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const status = (err as { httpStatus?: unknown }).httpStatus;
  return typeof status === 'number' ? status : null;
}

function makeHttpError(message: string, status: number): Error & { httpStatus: number } {
  const err = new Error(message) as Error & { httpStatus: number };
  err.httpStatus = status;
  return err;
}

async function readResponseBlobWithStallTimeout(
  response: Response,
  controller: AbortController | null,
  stallMs = STREAM_STALL_TIMEOUT_MS,
  totalMs = STREAM_TOTAL_TIMEOUT_MS
): Promise<Blob> {
  if (!response.body || typeof response.body.getReader !== 'function') {
    // Fallback when ReadableStream isn't exposed (e.g. opaque/legacy WebView)
    let totalTimer: ReturnType<typeof setTimeout> | null = null;
    try {
      const timeoutPromise = new Promise<never>((_, reject) => {
        totalTimer = setTimeout(() => {
          controller?.abort();
          reject(new Error('Délai de téléchargement dépassé (connexion figée).'));
        }, totalMs);
      });
      return await Promise.race([response.blob(), timeoutPromise]);
    } finally {
      if (totalTimer) clearTimeout(totalTimer);
    }
  }

  const reader = response.body.getReader();
  const chunks: BlobPart[] = [];
  const startedAt = Date.now();
  let stallTimer: ReturnType<typeof setTimeout> | null = null;
  let totalTimer: ReturnType<typeof setTimeout> | null = null;
  let timedOutReason: string | null = null;

  const armStallTimer = () => {
    if (stallTimer) clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      timedOutReason = 'Connexion bloquée (aucune donnée reçue).';
      try {
        void reader.cancel();
      } catch {
        // Ignore cancel errors
      }
      controller?.abort();
    }, stallMs);
  };

  totalTimer = setTimeout(() => {
    timedOutReason = 'Téléchargement trop long (délai maximal atteint).';
    try {
      void reader.cancel();
    } catch {
      // Ignore cancel errors
    }
    controller?.abort();
  }, totalMs);

  try {
    armStallTimer();
    while (true) {
      if (Date.now() - startedAt > totalMs) {
        timedOutReason = 'Téléchargement trop long (délai maximal atteint).';
        break;
      }
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        chunks.push(
          value.byteOffset === 0 && value.byteLength === value.buffer.byteLength
            ? (value.buffer as ArrayBuffer)
            : value.slice()
        );
        armStallTimer();
      }
    }
    if (timedOutReason) {
      throw new Error(timedOutReason);
    }
    const contentType = response.headers.get('content-type') || 'audio/mpeg';
    return new Blob(chunks, { type: contentType });
  } catch (err) {
    if (timedOutReason) {
      throw new Error(timedOutReason);
    }
    throw err;
  } finally {
    if (stallTimer) clearTimeout(stallTimer);
    if (totalTimer) clearTimeout(totalTimer);
    try {
      reader.releaseLock();
    } catch {
      // Ignore release errors
    }
  }
}

export async function saveOfflineBlob(
  trackId: string,
  blob: Blob,
  format = 'MP3',
  bitrate = 320,
  createObjectUrl = true
): Promise<{ sizeBytes: number; objectUrl: string }> {
  const now = Date.now();
  const record: StoredAudioRecord = {
    trackId,
    blob,
    mimeType: blob.type || 'audio/mpeg',
    sizeBytes: blob.size,
    format,
    bitrate,
    cachedAt: now,
  };
  const metaRecord: StoredAudioMetaRecord = {
    trackId,
    sizeBytes: blob.size,
    cachedAt: now,
  };

  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const db = await openDb();
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          try {
            tx.abort();
          } catch {
            // Ignore abort error
          }
          reject(new Error('Délai dépassé lors de la sauvegarde IndexedDB.'));
        }, IDB_WRITE_TIMEOUT_MS);
        const tx = db.transaction([AUDIO_STORE, META_STORE], 'readwrite');
        tx.objectStore(AUDIO_STORE).put(record);
        tx.objectStore(META_STORE).put(metaRecord);
        tx.oncomplete = () => {
          clearTimeout(timer);
          resolve();
        };
        tx.onerror = () => {
          clearTimeout(timer);
          reject(tx.error || new Error('Erreur sauvegarde hors ligne'));
        };
        tx.onabort = () => {
          clearTimeout(timer);
          reject(tx.error || new Error('Transaction IndexedDB interrompue'));
        };
      });
      lastErr = null;
      break;
    } catch (err) {
      lastErr = err;
      dbPromise = null;
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 350));
      }
    }
  }

  if (lastErr) {
    throw lastErr instanceof Error ? lastErr : new Error('Erreur sauvegarde hors ligne');
  }

  if (!createObjectUrl) {
    return { sizeBytes: blob.size, objectUrl: '' };
  }

  const existing = memoryBlobUrlCache.get(trackId);
  if (existing) URL.revokeObjectURL(existing);
  const objectUrl = URL.createObjectURL(blob);
  memoryBlobUrlCache.set(trackId, objectUrl);
  return { sizeBytes: blob.size, objectUrl };
}

async function optimizeArtworkBlob(blob: Blob): Promise<Blob> {
  if (!blob || blob.size <= ARTWORK_COMPRESS_THRESHOLD_BYTES) {
    return blob;
  }
  if (typeof window === 'undefined' || typeof createImageBitmap !== 'function') {
    return blob;
  }
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(blob);
    const { width, height } = bitmap;
    if (!width || !height) return blob;
    const scale = Math.min(1, MAX_ARTWORK_DIM / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(targetW, targetH);
      const ctx = canvas.getContext('2d');
      if (!ctx) return blob;
      ctx.drawImage(bitmap, 0, 0, targetW, targetH);
      const out = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
      return out && out.size > 0 && out.size < blob.size ? out : blob;
    }

    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return blob;
      ctx.drawImage(bitmap, 0, 0, targetW, targetH);
      const out = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((res) => resolve(res), 'image/jpeg', 0.85)
      );
      return out && out.size > 0 && out.size < blob.size ? out : blob;
    }
    return blob;
  } catch {
    return blob;
  } finally {
    try {
      bitmap?.close();
    } catch {
      // Ignore
    }
  }
}

export async function saveOfflineArtwork(
  trackId: string,
  blob: Blob,
  createObjectUrl = true
): Promise<string> {
  const optimizedBlob = await optimizeArtworkBlob(blob);
  const db = await openDb();
  const record: StoredArtworkRecord = {
    trackId,
    blob: optimizedBlob,
    sizeBytes: optimizedBlob.size,
    cachedAt: Date.now(),
  };
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(ARTWORK_STORE, 'readwrite');
    tx.objectStore(ARTWORK_STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  if (!createObjectUrl) {
    return '';
  }
  const existing = memoryArtworkUrlCache.get(trackId);
  if (existing) URL.revokeObjectURL(existing);
  const url = URL.createObjectURL(optimizedBlob);
  memoryArtworkUrlCache.set(trackId, url);
  return url;
}

export async function getOfflineAudioKeySet(): Promise<Set<string>> {
  try {
    const db = await openDb();
    const keys = await new Promise<IDBValidKey[]>((resolve) => {
      const tx = db.transaction(AUDIO_STORE, 'readonly');
      const req = tx.objectStore(AUDIO_STORE).getAllKeys();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => resolve([]);
    });
    return new Set(keys.map(String));
  } catch {
    return new Set();
  }
}

export async function saveOfflineLyrics(trackId: string, lyrics: string): Promise<void> {
  const clean = lyrics.trim();
  if (!clean) return;
  const db = await openDb();
  const record: StoredLyricsRecord = {
    trackId,
    lyrics: clean,
    cachedAt: Date.now(),
  };
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(LYRICS_STORE, 'readwrite');
    tx.objectStore(LYRICS_STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function getCachedOfflineBlobUrlSync(trackId: string): string | null {
  return memoryBlobUrlCache.get(trackId) ?? null;
}

export async function getOfflineBlobUrl(trackId: string): Promise<string | null> {
  const cached = memoryBlobUrlCache.get(trackId);
  if (cached) return cached;
  try {
    const db = await openDb();
    const record = await new Promise<StoredAudioRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(AUDIO_STORE, 'readonly');
      const req = tx.objectStore(AUDIO_STORE).get(trackId);
      req.onsuccess = () => resolve(req.result as StoredAudioRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    if (!record?.blob) return null;
    const url = URL.createObjectURL(record.blob);
    memoryBlobUrlCache.set(trackId, url);
    return url;
  } catch {
    return null;
  }
}

export async function getOfflineAudioBlob(trackId: string): Promise<Blob | null> {
  try {
    const db = await openDb();
    const record = await new Promise<StoredAudioRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(AUDIO_STORE, 'readonly');
      const req = tx.objectStore(AUDIO_STORE).get(trackId);
      req.onsuccess = () => resolve(req.result as StoredAudioRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    return record?.blob || null;
  } catch {
    return null;
  }
}

export function getCachedOfflineArtworkUrlSync(trackId?: string | null): string | null {
  if (!trackId) return null;
  return memoryArtworkUrlCache.get(trackId) ?? null;
}

export function preloadArtworkUrl(url?: string | null): void {
  if (!url || typeof window === 'undefined' || typeof Image === 'undefined') return;
  if (predecodedArtworkUrls.has(url)) return;
  if (predecodedArtworkUrls.size >= 80) {
    const first = predecodedArtworkUrls.values().next().value;
    if (first) predecodedArtworkUrls.delete(first);
  }
  predecodedArtworkUrls.add(url);
  try {
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.decoding = 'async';
    img.src = url;
    if (typeof img.decode === 'function') {
      void img.decode().catch(() => {});
    }
  } catch {
    // Ignore preload failures
  }
}

export async function getOfflineArtworkUrl(trackId: string): Promise<string | null> {
  const cached = memoryArtworkUrlCache.get(trackId);
  if (cached) return cached;
  const existingPending = inFlightArtworkReads.get(trackId);
  if (existingPending) return existingPending;

  const task = (async () => {
    try {
      const db = await openDb();
      const record = await new Promise<StoredArtworkRecord | undefined>((resolve, reject) => {
        const tx = db.transaction(ARTWORK_STORE, 'readonly');
        const req = tx.objectStore(ARTWORK_STORE).get(trackId);
        req.onsuccess = () => resolve(req.result as StoredArtworkRecord | undefined);
        req.onerror = () => reject(req.error);
      });
      if (!record?.blob) return null;
      const again = memoryArtworkUrlCache.get(trackId);
      if (again) return again;
      const url = URL.createObjectURL(record.blob);
      memoryArtworkUrlCache.set(trackId, url);
      return url;
    } catch {
      return null;
    } finally {
      inFlightArtworkReads.delete(trackId);
    }
  })();

  inFlightArtworkReads.set(trackId, task);
  return task;
}

export async function prewarmTrackArtwork(
  track?: { id: string; artworkUrl?: string; hasCachedArtwork?: boolean } | null
): Promise<string | null> {
  if (!track) return null;
  const syncUrl = memoryArtworkUrlCache.get(track.id);
  if (syncUrl) {
    preloadArtworkUrl(syncUrl);
    return syncUrl;
  }
  if (track.hasCachedArtwork) {
    const url = await getOfflineArtworkUrl(track.id);
    if (url) {
      preloadArtworkUrl(url);
      return url;
    }
  }
  if (track.artworkUrl) {
    preloadArtworkUrl(track.artworkUrl);
    return track.artworkUrl;
  }
  return null;
}

export async function getOfflineLyrics(trackId: string): Promise<string | null> {
  try {
    const db = await openDb();
    const record = await new Promise<StoredLyricsRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(LYRICS_STORE, 'readonly');
      const req = tx.objectStore(LYRICS_STORE).get(trackId);
      req.onsuccess = () => resolve(req.result as StoredLyricsRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    return record?.lyrics || null;
  } catch {
    return null;
  }
}

async function backfillAudioMetaSizes(db: IDBDatabase, missingIds: string[]): Promise<void> {
  for (const trackId of missingIds) {
    try {
      const rec = await new Promise<StoredAudioRecord | undefined>((resolve) => {
        const tx = db.transaction(AUDIO_STORE, 'readonly');
        const req = tx.objectStore(AUDIO_STORE).get(trackId);
        req.onsuccess = () => resolve(req.result as StoredAudioRecord | undefined);
        req.onerror = () => resolve(undefined);
      });
      if (!rec) continue;
      const meta: StoredAudioMetaRecord = {
        trackId,
        sizeBytes: typeof rec.sizeBytes === 'number' ? rec.sizeBytes : rec.blob?.size || 0,
        cachedAt: typeof rec.cachedAt === 'number' ? rec.cachedAt : Date.now(),
      };
      await new Promise<void>((resolve) => {
        const tx = db.transaction(META_STORE, 'readwrite');
        tx.objectStore(META_STORE).put(meta);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {
      // Ignore single-entry backfill errors
    }
  }
}

export async function getAllOfflineSnapshot(): Promise<{
  audioBytes: Record<string, number>;
  artworkIds: Set<string>;
  lyricsMap: Record<string, string>;
}> {
  try {
    const db = await openDb();
    const [audioKeys, metaList, artworkKeys, lyricsList] = await Promise.all([
      new Promise<IDBValidKey[]>((resolve) => {
        const tx = db.transaction(AUDIO_STORE, 'readonly');
        const req = tx.objectStore(AUDIO_STORE).getAllKeys();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => resolve([]);
      }),
      new Promise<StoredAudioMetaRecord[]>((resolve) => {
        if (!db.objectStoreNames.contains(META_STORE)) {
          resolve([]);
          return;
        }
        const tx = db.transaction(META_STORE, 'readonly');
        const req = tx.objectStore(META_STORE).getAll();
        req.onsuccess = () => resolve((req.result as StoredAudioMetaRecord[]) || []);
        req.onerror = () => resolve([]);
      }),
      new Promise<IDBValidKey[]>((resolve) => {
        const tx = db.transaction(ARTWORK_STORE, 'readonly');
        const req = tx.objectStore(ARTWORK_STORE).getAllKeys();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => resolve([]);
      }),
      new Promise<StoredLyricsRecord[]>((resolve) => {
        const tx = db.transaction(LYRICS_STORE, 'readonly');
        const req = tx.objectStore(LYRICS_STORE).getAll();
        req.onsuccess = () => resolve((req.result as StoredLyricsRecord[]) || []);
        req.onerror = () => resolve([]);
      }),
    ]);

    const metaSizeById = new Map<string, number>();
    for (const m of metaList) {
      if (m && typeof m.trackId === 'string') {
        metaSizeById.set(m.trackId, typeof m.sizeBytes === 'number' ? m.sizeBytes : 0);
      }
    }

    const audioBytes: Record<string, number> = {};
    const missingMetaIds: string[] = [];
    for (const rawKey of audioKeys) {
      const id = String(rawKey);
      if (metaSizeById.has(id)) {
        audioBytes[id] = metaSizeById.get(id) ?? 0;
      } else {
        audioBytes[id] = 0;
        missingMetaIds.push(id);
      }
    }

    if (missingMetaIds.length > 0 && db.objectStoreNames.contains(META_STORE)) {
      setTimeout(() => {
        void backfillAudioMetaSizes(db, missingMetaIds);
      }, 1500);
    }

    const artworkIds = new Set<string>(artworkKeys.map(String));
    const lyricsMap: Record<string, string> = {};
    for (const l of lyricsList) {
      if (l && typeof l.trackId === 'string' && typeof l.lyrics === 'string') {
        lyricsMap[l.trackId] = l.lyrics;
      }
    }

    return { audioBytes, artworkIds, lyricsMap };
  } catch {
    return { audioBytes: {}, artworkIds: new Set(), lyricsMap: {} };
  }
}

export async function deleteOfflineTrack(trackId: string): Promise<void> {
  const existingAudio = memoryBlobUrlCache.get(trackId);
  if (existingAudio) {
    URL.revokeObjectURL(existingAudio);
    memoryBlobUrlCache.delete(trackId);
  }
  const existingArt = memoryArtworkUrlCache.get(trackId);
  if (existingArt) {
    URL.revokeObjectURL(existingArt);
    memoryArtworkUrlCache.delete(trackId);
  }
  inFlightArtworkReads.delete(trackId);
  try {
    const db = await openDb();
    const stores = db.objectStoreNames.contains(META_STORE)
      ? [AUDIO_STORE, ARTWORK_STORE, LYRICS_STORE, META_STORE]
      : [AUDIO_STORE, ARTWORK_STORE, LYRICS_STORE];
    await new Promise<void>((resolve) => {
      const tx = db.transaction(stores, 'readwrite');
      tx.objectStore(AUDIO_STORE).delete(trackId);
      tx.objectStore(ARTWORK_STORE).delete(trackId);
      tx.objectStore(LYRICS_STORE).delete(trackId);
      if (db.objectStoreNames.contains(META_STORE)) {
        tx.objectStore(META_STORE).delete(trackId);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}

export async function deleteOfflineTracksBatch(trackIds: string[]): Promise<void> {
  const uniqueIds = Array.from(new Set(trackIds.filter(Boolean)));
  if (uniqueIds.length === 0) return;

  for (const trackId of uniqueIds) {
    const existingAudio = memoryBlobUrlCache.get(trackId);
    if (existingAudio) {
      URL.revokeObjectURL(existingAudio);
      memoryBlobUrlCache.delete(trackId);
    }
    const existingArt = memoryArtworkUrlCache.get(trackId);
    if (existingArt) {
      URL.revokeObjectURL(existingArt);
      memoryArtworkUrlCache.delete(trackId);
    }
    inFlightArtworkReads.delete(trackId);
  }

  try {
    const db = await openDb();
    const hasMeta = db.objectStoreNames.contains(META_STORE);
    const stores = hasMeta
      ? [AUDIO_STORE, ARTWORK_STORE, LYRICS_STORE, META_STORE]
      : [AUDIO_STORE, ARTWORK_STORE, LYRICS_STORE];
    await new Promise<void>((resolve) => {
      const tx = db.transaction(stores, 'readwrite');
      const audioStore = tx.objectStore(AUDIO_STORE);
      const artStore = tx.objectStore(ARTWORK_STORE);
      const lyricsStore = tx.objectStore(LYRICS_STORE);
      const metaStore = hasMeta ? tx.objectStore(META_STORE) : null;
      for (const trackId of uniqueIds) {
        audioStore.delete(trackId);
        artStore.delete(trackId);
        lyricsStore.delete(trackId);
        metaStore?.delete(trackId);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}

export async function deleteOfflineArtworksBatch(trackIds: string[]): Promise<void> {
  const uniqueIds = Array.from(new Set(trackIds.filter(Boolean)));
  if (uniqueIds.length === 0) return;

  for (const trackId of uniqueIds) {
    const existingArt = memoryArtworkUrlCache.get(trackId);
    if (existingArt) {
      URL.revokeObjectURL(existingArt);
      memoryArtworkUrlCache.delete(trackId);
    }
    inFlightArtworkReads.delete(trackId);
  }

  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction([ARTWORK_STORE], 'readwrite');
      const artStore = tx.objectStore(ARTWORK_STORE);
      for (const trackId of uniqueIds) {
        artStore.delete(trackId);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}

export async function deleteOfflineLyricsBatch(trackIds: string[]): Promise<void> {
  const uniqueIds = Array.from(new Set(trackIds.filter(Boolean)));
  if (uniqueIds.length === 0) return;

  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction([LYRICS_STORE], 'readwrite');
      const lyricsStore = tx.objectStore(LYRICS_STORE);
      for (const trackId of uniqueIds) {
        lyricsStore.delete(trackId);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}

export async function clearAllOfflineTracks(): Promise<void> {
  for (const url of memoryBlobUrlCache.values()) URL.revokeObjectURL(url);
  for (const url of memoryArtworkUrlCache.values()) URL.revokeObjectURL(url);
  memoryBlobUrlCache.clear();
  memoryArtworkUrlCache.clear();
  inFlightArtworkReads.clear();
  predecodedArtworkUrls.clear();
  try {
    const db = await openDb();
    const hasMeta = db.objectStoreNames.contains(META_STORE);
    const stores = hasMeta
      ? [AUDIO_STORE, ARTWORK_STORE, LYRICS_STORE, META_STORE]
      : [AUDIO_STORE, ARTWORK_STORE, LYRICS_STORE];
    await new Promise<void>((resolve) => {
      const tx = db.transaction(stores, 'readwrite');
      tx.objectStore(AUDIO_STORE).clear();
      tx.objectStore(ARTWORK_STORE).clear();
      tx.objectStore(LYRICS_STORE).clear();
      if (hasMeta) tx.objectStore(META_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}

export async function lookupOnlineLyrics(title: string, artist: string): Promise<string | null> {
  if (Date.now() < lyricsCooldownUntil) {
    return null;
  }

  if (!lyricsBackendUnavailable) {
    try {
      const res = await fetchWithTimeout(
        `/api/lyrics?title=${encodeURIComponent(title)}&artist=${encodeURIComponent(artist)}`,
        {},
        5000
      );
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (res.ok && ct.includes('application/json')) {
        const text = (await res.text()).trim();
        if (text && !text.startsWith('<')) {
          const data = JSON.parse(text) as { lyrics?: string | null };
          lyricsFailureStreak = 0;
          return data.lyrics || null;
        }
      } else if (!ct.includes('application/json')) {
        lyricsBackendUnavailable = true;
      }
    } catch {
      lyricsBackendUnavailable = true;
    }
  }

  try {
    const url = new URL('https://lrclib.net/api/get');
    url.searchParams.set('track_name', title);
    if (artist) url.searchParams.set('artist_name', artist);
    const directRes = await fetchWithTimeout(url.toString(), {}, 5000);
    if (directRes.status === 429 || directRes.status >= 500) {
      lyricsFailureStreak++;
      if (lyricsFailureStreak >= 3) {
        lyricsCooldownUntil = Date.now() + 30000;
      }
      return null;
    }
    if (!directRes.ok) return null;
    const text = (await directRes.text()).trim();
    if (!text || text.startsWith('<')) return null;
    const data = JSON.parse(text) as {
      syncedLyrics?: string | null;
      plainLyrics?: string | null;
    };
    lyricsFailureStreak = 0;
    return data.syncedLyrics || data.plainLyrics || null;
  } catch {
    lyricsFailureStreak++;
    if (lyricsFailureStreak >= 3) {
      lyricsCooldownUntil = Date.now() + 30000;
    }
    return null;
  }
}

export interface OnlineTrackMetadata {
  title?: string;
  artist?: string;
  album?: string;
  genre?: string;
  year?: number;
  artworkUrl?: string;
}

const PLACEHOLDER_META_VALUES = new Set([
  'appareil local',
  'artiste local',
  'artiste inconnu',
  'fichier local',
  'album inconnu',
  'audio sans titre',
]);

export async function lookupOnlineTrackMetadata(
  title: string,
  artist?: string
): Promise<OnlineTrackMetadata | null> {
  const cleanTitle = title.trim();
  if (!cleanTitle) return null;
  const cleanArtist =
    artist && !PLACEHOLDER_META_VALUES.has(artist.trim().toLowerCase())
      ? artist.trim()
      : '';

  try {
    const res = await fetch(
      `/api/metadata?title=${encodeURIComponent(cleanTitle)}&artist=${encodeURIComponent(cleanArtist)}`
    );
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (res.ok && ct.includes('application/json')) {
      const text = (await res.text()).trim();
      if (text && !text.startsWith('<')) {
        const data = JSON.parse(text) as { metadata?: OnlineTrackMetadata | null };
        if (data.metadata) return data.metadata;
      }
    }
  } catch {
    // Fall back to direct iTunes lookup (Android APK / static mode)
  }

  try {
    const url = new URL('https://itunes.apple.com/search');
    url.searchParams.set('term', cleanArtist ? `${cleanArtist} ${cleanTitle}` : cleanTitle);
    url.searchParams.set('entity', 'song');
    url.searchParams.set('limit', '5');
    const directRes = await fetch(url.toString());
    if (!directRes.ok) return null;
    const text = (await directRes.text()).trim();
    if (!text || text.startsWith('<')) return null;
    const data = JSON.parse(text) as {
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
    if (results.length === 0) return null;
    const normTitle = cleanTitle.toLowerCase();
    const best =
      results.find((r) => (r.trackName || '').toLowerCase() === normTitle) ||
      results.find((r) => (r.trackName || '').toLowerCase().includes(normTitle)) ||
      results[0];
    const yearMatch = best.releaseDate ? best.releaseDate.match(/^(\d{4})/) : null;
    return {
      title: best.trackName || undefined,
      artist: best.artistName || undefined,
      album: best.collectionName || undefined,
      genre: best.primaryGenreName || undefined,
      year: yearMatch ? Number(yearMatch[1]) : undefined,
      artworkUrl: best.artworkUrl100
        ? best.artworkUrl100.replace(/100x100bb/i, '600x600bb')
        : undefined,
    };
  } catch {
    return null;
  }
}

interface NativeDownloadPlugin {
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

function getNativeDownloadSupport(): {
  plugin: NativeDownloadPlugin;
  convertFileSrc: (path: string) => string;
} | null {
  if (typeof window === 'undefined') return null;
  const cap = (
    window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        convertFileSrc?: (path: string) => string;
        Plugins?: { MediaVolume?: NativeDownloadPlugin };
      };
    }
  ).Capacitor;
  if (!cap?.isNativePlatform?.() || !cap.Plugins?.MediaVolume?.downloadUrlToTempFile) {
    return null;
  }
  const convertFileSrc =
    typeof cap.convertFileSrc === 'function'
      ? cap.convertFileSrc.bind(cap)
      : (p: string) => `https://localhost/_capacitor_file_${p.startsWith('/') ? p : `/${p}`}`;
  return { plugin: cap.Plugins.MediaVolume, convertFileSrc };
}

async function fetchBlobViaNativeAndroid(
  url: string,
  headers?: Record<string, string>,
  timeoutMs = 75000
): Promise<Blob> {
  const native = getNativeDownloadSupport();
  if (!native?.plugin.downloadUrlToTempFile) {
    throw new Error('Téléchargement natif indisponible.');
  }
  let dlTimer: ReturnType<typeof setTimeout> | null = null;
  const downloaded = await Promise.race([
    native.plugin.downloadUrlToTempFile({ url, headers }),
    new Promise<never>((_, reject) => {
      dlTimer = setTimeout(() => reject(new Error('Délai téléchargement natif dépassé.')), timeoutMs);
    }),
  ]).finally(() => {
    if (dlTimer) clearTimeout(dlTimer);
  });

  if (!downloaded?.path) {
    throw new Error('Chemin temporaire natif manquant.');
  }
  try {
    const localUrl = native.convertFileSrc(downloaded.path);
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const headerTimer = setTimeout(() => controller?.abort(), 15000);
    let localRes: Response;
    try {
      localRes = await fetch(localUrl, controller ? { signal: controller.signal } : {});
    } finally {
      clearTimeout(headerTimer);
    }
    if (!localRes.ok) {
      throw makeHttpError(`Lecture locale temporaire impossible (${localRes.status})`, localRes.status);
    }
    const rawBlob = await readResponseBlobWithStallTimeout(localRes, controller, 15000, 45000);
    if (!rawBlob || rawBlob.size === 0) {
      throw new Error('Fichier audio vide reçu.');
    }
    if (downloaded.contentType && !rawBlob.type) {
      return new Blob([rawBlob], { type: downloaded.contentType });
    }
    return rawBlob;
  } finally {
    if (typeof native.plugin.deleteTempFile === 'function') {
      void Promise.resolve(native.plugin.deleteTempFile({ path: downloaded.path })).catch(() => {});
    }
  }
}

async function fetchRemoteBlobResilient(
  sourceUrl: string,
  headerTimeoutMs = 25000,
  maxAttempts = 3,
  headers?: Record<string, string>,
  stallTimeoutMs = STREAM_STALL_TIMEOUT_MS,
  totalTimeoutMs = STREAM_TOTAL_TIMEOUT_MS,
  externalSignal?: AbortSignal
): Promise<Blob> {
  if (externalSignal?.aborted) {
    throw new Error('Téléchargement annulé.');
  }

  if (sourceUrl.startsWith('blob:')) {
    try {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = setTimeout(() => controller?.abort(), headerTimeoutMs);
      let res: Response;
      try {
        res = await fetch(sourceUrl, controller ? { signal: controller.signal } : {});
      } finally {
        clearTimeout(timer);
      }
      if (!res.ok) throw makeHttpError(`Échec lecture locale (${res.status})`, res.status);
      const blob = await readResponseBlobWithStallTimeout(res, controller, stallTimeoutMs, totalTimeoutMs);
      if (!blob || blob.size === 0) throw new Error('Fichier local vide.');
      return blob;
    } catch {
      throw new Error("Fichier local expiré — réimportez le fichier depuis l'appareil.");
    }
  }

  const nativeCap = getNativeDownloadSupport();
  if (sourceUrl.startsWith('/api/') && nativeCap) {
    throw new Error('Lien proxy serveur inaccessible sur mobile — resynchronisez le serveur.');
  }

  const hasCustomHeaders = Boolean(headers && Object.keys(headers).length > 0);
  if (hasCustomHeaders && nativeCap && /^https?:\/\//i.test(sourceUrl)) {
    try {
      return await fetchBlobViaNativeAndroid(sourceUrl, headers);
    } catch {
      // Fall through to standard resilient fetch loop
    }
  }

  let lastError: unknown = null;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (externalSignal?.aborted) {
      throw new Error('Téléchargement annulé.');
    }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const onExternalAbort = () => controller?.abort();
    if (externalSignal && controller) {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
    const headerTimer = setTimeout(() => controller?.abort(), headerTimeoutMs);

    try {
      const fetchInit: RequestInit = {};
      if (hasCustomHeaders && headers) fetchInit.headers = headers;
      if (controller) fetchInit.signal = controller.signal;

      const response = await fetch(sourceUrl, fetchInit);
      clearTimeout(headerTimer);

      if (!response.ok) {
        throw makeHttpError(`Échec du téléchargement (${response.status})`, response.status);
      }
      const ct = (response.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html')) {
        throw makeHttpError('Réponse HTML reçue à la place du fichier média.', 415);
      }

      const fetched = await readResponseBlobWithStallTimeout(
        response,
        controller,
        stallTimeoutMs,
        totalTimeoutMs
      );
      if (!fetched || fetched.size === 0) {
        throw new Error('Fichier audio vide reçu.');
      }
      return fetched;
    } catch (err) {
      clearTimeout(headerTimer);
      lastError = err;

      if (externalSignal?.aborted) {
        throw new Error('Téléchargement annulé.');
      }

      const status = getHttpStatusFromError(err);
      if (status !== null && isPermanentHttpStatus(status)) {
        throw err;
      }

      const isHttpUrl = /^https?:\/\//i.test(sourceUrl);
      if (isHttpUrl && nativeCap) {
        try {
          return await fetchBlobViaNativeAndroid(sourceUrl, headers);
        } catch (nativeErr) {
          lastError = nativeErr;
        }
      }

      if (attempt < maxAttempts - 1) {
        const baseDelay = attempt === 0 ? 600 : attempt === 1 ? 1500 : 3000;
        const jitter = Math.floor(Math.random() * 250);
        await new Promise((r) => setTimeout(r, baseDelay + jitter));
      }
    } finally {
      clearTimeout(headerTimer);
      if (externalSignal && controller) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('Échec du téléchargement hors ligne.');
}

export async function cacheTrackForOffline(
  track: Track,
  preferredFormat: AudioQualityFormat = 'mp3',
  options: CacheOptions & {
    skipObjectUrl?: boolean;
    authHeaders?: Record<string, string>;
    signal?: AbortSignal;
  } = {
    cacheAudio: true,
    cacheLyrics: true,
    cacheArtwork: true,
    enforce320Kbps: true,
  }
): Promise<{
  sizeBytes: number;
  objectUrl: string;
  cachedArtworkUrl?: string;
  hasSavedArtwork?: boolean;
  cachedLyrics?: string;
}> {
  if (track.isLive) {
    throw new Error('Les radios en direct ne peuvent pas être enregistrées hors ligne.');
  }

  const targetBitrate = options.enforce320Kbps ? 320 : 320;
  const createObjUrl = !options.skipObjectUrl;

  const audioTask = async (): Promise<{ sizeBytes: number; objectUrl: string }> => {
    if (!options.cacheAudio) {
      return { sizeBytes: track.offlineSizeBytes || 0, objectUrl: '' };
    }
    let sourceUrl = track.streamUrl;
    if (track.sourceType === 'library' && track.synthPreset) {
      sourceUrl = getSynthTrackBlobUrl(track.synthPreset, track.duration || 28);
    }
    if (!sourceUrl) {
      throw new Error('Aucune URL source disponible pour le téléchargement hors ligne.');
    }

    let blob: Blob | null = null;
    if (sourceUrl.startsWith('blob:')) {
      const existingOffline = await getOfflineAudioBlob(track.id);
      if (existingOffline && existingOffline.size > 0) {
        blob = existingOffline;
      }
    }
    if (!blob) {
      blob = await fetchRemoteBlobResilient(
        sourceUrl,
        25000,
        3,
        options.authHeaders,
        STREAM_STALL_TIMEOUT_MS,
        STREAM_TOTAL_TIMEOUT_MS,
        options.signal
      );
    }

    const formatLabel = (track.format || preferredFormat).toUpperCase();
    return saveOfflineBlob(track.id, blob, formatLabel, targetBitrate, createObjUrl);
  };

  const artworkTask = async (): Promise<{
    cachedArtworkUrl?: string;
    hasSavedArtwork: boolean;
  }> => {
    if (!options.cacheArtwork || !track.artworkUrl || track.hasCachedArtwork) {
      return { hasSavedArtwork: Boolean(track.hasCachedArtwork) };
    }
    try {
      let artHeaders: Record<string, string> | undefined;
      if (
        options.authHeaders &&
        track.streamUrl &&
        /^https?:\/\//i.test(track.streamUrl) &&
        /^https?:\/\//i.test(track.artworkUrl)
      ) {
        try {
          if (new URL(track.artworkUrl).origin === new URL(track.streamUrl).origin) {
            artHeaders = options.authHeaders;
          }
        } catch {
          // Ignore URL parse
        }
      }
      const artBlob = await fetchRemoteBlobResilient(
        track.artworkUrl,
        8000,
        1,
        artHeaders,
        8000,
        12000,
        options.signal
      );
      if (artBlob && artBlob.size > 0) {
        const savedUrl = await saveOfflineArtwork(track.id, artBlob, createObjUrl);
        return { cachedArtworkUrl: savedUrl || undefined, hasSavedArtwork: true };
      }
    } catch {
      // Artwork caching is best-effort
    }
    return { hasSavedArtwork: Boolean(track.hasCachedArtwork) };
  };

  const lyricsTask = async (): Promise<string | undefined> => {
    if (!options.cacheLyrics || track.hasCachedLyrics) return undefined;
    try {
      let text = track.lyrics || (await getOfflineLyrics(track.id));
      if (!text) {
        text = await lookupOnlineLyrics(track.title, track.artist);
      }
      if (text) {
        await saveOfflineLyrics(track.id, text);
        return text;
      }
    } catch {
      // Lyrics caching is best-effort
    }
    return undefined;
  };

  // Download audio, artwork, and lyrics in parallel so slow artwork/lyrics never block audio
  const [audioResult, artworkResult, lyricsResult] = await Promise.all([
    audioTask(),
    artworkTask(),
    lyricsTask(),
  ]);

  return {
    sizeBytes: audioResult.sizeBytes,
    objectUrl: audioResult.objectUrl,
    cachedArtworkUrl: artworkResult.cachedArtworkUrl,
    hasSavedArtwork: artworkResult.hasSavedArtwork,
    cachedLyrics: lyricsResult,
  };
}

export async function saveVaultRecord<T extends object>(payload: T): Promise<void> {
  const db = await openDb();
  if (!db.objectStoreNames.contains(VAULT_STORE)) return;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(VAULT_STORE, 'readwrite');
    tx.objectStore(VAULT_STORE).put({ id: 'primary', payload });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Erreur sauvegarde coffre IndexedDB'));
  });
}

export async function loadVaultRecord<T>(): Promise<T | null> {
  try {
    const db = await openDb();
    if (!db.objectStoreNames.contains(VAULT_STORE)) return null;
    const record = await new Promise<{ id?: string; payload?: T } | undefined>((resolve, reject) => {
      const tx = db.transaction(VAULT_STORE, 'readonly');
      const req = tx.objectStore(VAULT_STORE).get('primary');
      req.onsuccess = () => resolve(req.result as { id?: string; payload?: T } | undefined);
      req.onerror = () => reject(req.error);
    });
    return record?.payload ?? null;
  } catch {
    return null;
  }
}
