import { AudioQualityFormat, CacheOptions, Track } from '../types/audio';
import { getSynthTrackBlobUrl } from '../utils/synthTracks';

const DB_NAME = 'streambridge_offline_v2';
const DB_VERSION = 1;
const AUDIO_STORE = 'audio_blobs';
const ARTWORK_STORE = 'artwork_blobs';
const LYRICS_STORE = 'lyrics_cache';

interface StoredAudioRecord {
  trackId: string;
  blob: Blob;
  mimeType: string;
  sizeBytes: number;
  format: string;
  bitrate: number;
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

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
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
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Erreur ouverture IndexedDB'));
  });
}

export async function saveOfflineBlob(
  trackId: string,
  blob: Blob,
  format = 'MP3',
  bitrate = 320
): Promise<{ sizeBytes: number; objectUrl: string }> {
  const db = await openDb();
  const record: StoredAudioRecord = {
    trackId,
    blob,
    mimeType: blob.type || 'audio/mpeg',
    sizeBytes: blob.size,
    format,
    bitrate,
    cachedAt: Date.now(),
  };

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(AUDIO_STORE, 'readwrite');
    tx.objectStore(AUDIO_STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Erreur sauvegarde hors ligne'));
  });

  const existing = memoryBlobUrlCache.get(trackId);
  if (existing) URL.revokeObjectURL(existing);
  const objectUrl = URL.createObjectURL(blob);
  memoryBlobUrlCache.set(trackId, objectUrl);
  return { sizeBytes: blob.size, objectUrl };
}

export async function saveOfflineArtwork(trackId: string, blob: Blob): Promise<string> {
  const db = await openDb();
  const record: StoredArtworkRecord = {
    trackId,
    blob,
    sizeBytes: blob.size,
    cachedAt: Date.now(),
  };
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(ARTWORK_STORE, 'readwrite');
    tx.objectStore(ARTWORK_STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  const existing = memoryArtworkUrlCache.get(trackId);
  if (existing) URL.revokeObjectURL(existing);
  const url = URL.createObjectURL(blob);
  memoryArtworkUrlCache.set(trackId, url);
  return url;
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

export async function getOfflineArtworkUrl(trackId: string): Promise<string | null> {
  const cached = memoryArtworkUrlCache.get(trackId);
  if (cached) return cached;
  try {
    const db = await openDb();
    const record = await new Promise<StoredArtworkRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(ARTWORK_STORE, 'readonly');
      const req = tx.objectStore(ARTWORK_STORE).get(trackId);
      req.onsuccess = () => resolve(req.result as StoredArtworkRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    if (!record?.blob) return null;
    const url = URL.createObjectURL(record.blob);
    memoryArtworkUrlCache.set(trackId, url);
    return url;
  } catch {
    return null;
  }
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

export async function getAllOfflineSnapshot(): Promise<{
  audioBytes: Record<string, number>;
  artworkIds: Set<string>;
  lyricsMap: Record<string, string>;
}> {
  try {
    const db = await openDb();
    const [audios, artworks, lyricsList] = await Promise.all([
      new Promise<StoredAudioRecord[]>((resolve) => {
        const tx = db.transaction(AUDIO_STORE, 'readonly');
        const req = tx.objectStore(AUDIO_STORE).getAll();
        req.onsuccess = () => resolve((req.result as StoredAudioRecord[]) || []);
        req.onerror = () => resolve([]);
      }),
      new Promise<StoredArtworkRecord[]>((resolve) => {
        const tx = db.transaction(ARTWORK_STORE, 'readonly');
        const req = tx.objectStore(ARTWORK_STORE).getAll();
        req.onsuccess = () => resolve((req.result as StoredArtworkRecord[]) || []);
        req.onerror = () => resolve([]);
      }),
      new Promise<StoredLyricsRecord[]>((resolve) => {
        const tx = db.transaction(LYRICS_STORE, 'readonly');
        const req = tx.objectStore(LYRICS_STORE).getAll();
        req.onsuccess = () => resolve((req.result as StoredLyricsRecord[]) || []);
        req.onerror = () => resolve([]);
      }),
    ]);

    const audioBytes: Record<string, number> = {};
    for (const a of audios) audioBytes[a.trackId] = a.sizeBytes;

    const artworkIds = new Set<string>(artworks.map((a) => a.trackId));
    const lyricsMap: Record<string, string> = {};
    for (const l of lyricsList) lyricsMap[l.trackId] = l.lyrics;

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
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction([AUDIO_STORE, ARTWORK_STORE, LYRICS_STORE], 'readwrite');
      tx.objectStore(AUDIO_STORE).delete(trackId);
      tx.objectStore(ARTWORK_STORE).delete(trackId);
      tx.objectStore(LYRICS_STORE).delete(trackId);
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
  }

  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction([AUDIO_STORE, ARTWORK_STORE, LYRICS_STORE], 'readwrite');
      const audioStore = tx.objectStore(AUDIO_STORE);
      const artStore = tx.objectStore(ARTWORK_STORE);
      const lyricsStore = tx.objectStore(LYRICS_STORE);
      for (const trackId of uniqueIds) {
        audioStore.delete(trackId);
        artStore.delete(trackId);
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
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction([AUDIO_STORE, ARTWORK_STORE, LYRICS_STORE], 'readwrite');
      tx.objectStore(AUDIO_STORE).clear();
      tx.objectStore(ARTWORK_STORE).clear();
      tx.objectStore(LYRICS_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}

export async function lookupOnlineLyrics(title: string, artist: string): Promise<string | null> {
  try {
    const res = await fetch(
      `/api/lyrics?title=${encodeURIComponent(title)}&artist=${encodeURIComponent(artist)}`
    );
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (res.ok && ct.includes('application/json')) {
      const text = (await res.text()).trim();
      if (text && !text.startsWith('<')) {
        const data = JSON.parse(text) as { lyrics?: string | null };
        return data.lyrics || null;
      }
    }
  } catch {
    // Fall back to direct LRCLIB lookup (Android APK / static mode)
  }

  try {
    const url = new URL('https://lrclib.net/api/get');
    url.searchParams.set('track_name', title);
    if (artist) url.searchParams.set('artist_name', artist);
    const directRes = await fetch(url.toString());
    if (!directRes.ok) return null;
    const text = (await directRes.text()).trim();
    if (!text || text.startsWith('<')) return null;
    const data = JSON.parse(text) as {
      syncedLyrics?: string | null;
      plainLyrics?: string | null;
    };
    return data.syncedLyrics || data.plainLyrics || null;
  } catch {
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

export async function cacheTrackForOffline(
  track: Track,
  preferredFormat: AudioQualityFormat = 'mp3',
  options: CacheOptions = {
    cacheAudio: true,
    cacheLyrics: true,
    cacheArtwork: true,
    enforce320Kbps: true,
  }
): Promise<{
  sizeBytes: number;
  objectUrl: string;
  cachedArtworkUrl?: string;
  cachedLyrics?: string;
}> {
  if (track.isLive) {
    throw new Error('Les radios en direct ne peuvent pas être enregistrées hors ligne.');
  }

  const targetBitrate = options.enforce320Kbps ? 320 : 320;
  let sizeBytes = track.offlineSizeBytes || 0;
  let objectUrl = '';

  if (options.cacheAudio) {
    let sourceUrl = track.streamUrl;
    if (track.sourceType === 'library' && track.synthPreset) {
      sourceUrl = getSynthTrackBlobUrl(track.synthPreset, track.duration || 28);
    }
    if (!sourceUrl) {
      throw new Error('Aucune URL source disponible pour le téléchargement hors ligne.');
    }

    const response = await fetch(sourceUrl);
    if (!response.ok) {
      throw new Error(`Échec du téléchargement (${response.status})`);
    }
    const blob = await response.blob();
    const formatLabel = (track.format || preferredFormat).toUpperCase();
    const saved = await saveOfflineBlob(track.id, blob, formatLabel, targetBitrate);
    sizeBytes = saved.sizeBytes;
    objectUrl = saved.objectUrl;
  }

  let cachedArtworkUrl: string | undefined;
  if (options.cacheArtwork && track.artworkUrl) {
    try {
      const artRes = await fetch(track.artworkUrl);
      if (artRes.ok) {
        const artBlob = await artRes.blob();
        cachedArtworkUrl = await saveOfflineArtwork(track.id, artBlob);
      }
    } catch {
      // Artwork caching is best-effort
    }
  }

  let cachedLyrics: string | undefined;
  if (options.cacheLyrics) {
    let text = track.lyrics || (await getOfflineLyrics(track.id));
    if (!text) {
      text = await lookupOnlineLyrics(track.title, track.artist);
    }
    if (text) {
      await saveOfflineLyrics(track.id, text);
      cachedLyrics = text;
    }
  }

  return { sizeBytes, objectUrl, cachedArtworkUrl, cachedLyrics };
}
