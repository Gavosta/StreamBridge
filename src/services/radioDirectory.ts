import { RadioCountry, RadioStation } from '../types/audio';

const API_MIRRORS = [
  'https://de1.api.radio-browser.info',
  'https://fi1.api.radio-browser.info',
  'https://at1.api.radio-browser.info',
];

export type RadioSortOrder = 'votes' | 'clickcount' | 'name';

export interface RadioSearchParams {
  query?: string;
  tag?: string;
  countryCode?: string;
  order?: RadioSortOrder;
  limit?: number;
}

let cachedCountries: RadioCountry[] | null = null;

function stripAccents(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export function getPlayableRadioUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  if (
    typeof window !== 'undefined' &&
    window.location.protocol === 'https:' &&
    trimmed.startsWith('http://')
  ) {
    return `/api/radio/stream?url=${encodeURIComponent(trimmed)}`;
  }
  return trimmed;
}

export function extractRawRadioUrl(streamUrl?: string): string {
  const trimmed = (streamUrl || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/api/radio/stream?')) {
    try {
      const qs = new URLSearchParams(trimmed.split('?')[1] || '');
      return qs.get('url') || trimmed;
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

async function fetchFromMirrors(path: string, timeoutMs = 6000): Promise<Response> {
  let lastError: unknown = new Error('Radio Browser unreachable');

  for (const base of API_MIRRORS) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${base}${path}`, { signal: controller.signal });
      clearTimeout(timeout);
      if (res.ok) return res;
      lastError = new Error(`HTTP ${res.status}`);
    } catch (err) {
      clearTimeout(timeout);
      lastError = err;
    }
  }

  throw lastError;
}

export async function fetchRadioCountries(): Promise<RadioCountry[]> {
  if (cachedCountries && cachedCountries.length > 0) {
    return cachedCountries;
  }

  try {
    const res = await fetchFromMirrors(
      '/json/countries?order=stationcount&reverse=true&hidebroken=true',
      5000
    );
    const raw = (await res.json()) as RadioCountry[];
    const cleaned = raw
      .filter(
        (c) =>
          Boolean(c.iso_3166_1) &&
          c.iso_3166_1.length === 2 &&
          Boolean(c.name?.trim()) &&
          c.stationcount >= 5
      )
      .slice(0, 150);

    if (cleaned.length > 0) {
      cachedCountries = cleaned;
      return cleaned;
    }
  } catch {
    // No fallback mock list
  }

  return [];
}

function normalizeStation(s: RadioStation & { url?: string }): RadioStation | null {
  const rawUrl = (s.url_resolved || s.url || '').trim();
  if (!rawUrl || (!rawUrl.startsWith('https://') && !rawUrl.startsWith('http://'))) {
    return null;
  }
  if (!s.name || !s.name.trim()) return null;
  return {
    ...s,
    name: s.name.trim(),
    url_resolved: rawUrl,
  };
}

export async function searchRadioStations({
  query = '',
  tag = 'all',
  countryCode = 'all',
  order = 'votes',
  limit = 120,
}: RadioSearchParams): Promise<{ stations: RadioStation[]; error: boolean }> {
  try {
    const trimmedQuery = query.trim();
    const asciiQuery = stripAccents(trimmedQuery);
    const effectiveCountry = countryCode && countryCode !== 'all' ? countryCode.toUpperCase() : '';
    const effectiveTag = tag && tag !== 'all' && tag !== 'favorites' ? tag : '';

    const buildPath = (extra: Record<string, string>) => {
      const params = new URLSearchParams({
        limit: String(effectiveCountry && !trimmedQuery ? Math.max(limit, 150) : limit),
        hidebroken: trimmedQuery ? 'false' : 'true',
        order,
        reverse: order === 'name' ? 'false' : 'true',
      });
      if (effectiveTag) params.set('tag', effectiveTag);
      if (effectiveCountry) params.set('countrycode', effectiveCountry);
      for (const [k, v] of Object.entries(extra)) {
        if (v) params.set(k, v);
      }
      return `/json/stations/search?${params.toString()}`;
    };

    const requests: Promise<Response>[] = [];
    if (trimmedQuery) {
      requests.push(fetchFromMirrors(buildPath({ name: trimmedQuery })));
      if (asciiQuery.toLowerCase() !== trimmedQuery.toLowerCase()) {
        requests.push(fetchFromMirrors(buildPath({ name: asciiQuery })));
      }
      if (trimmedQuery.length >= 3) {
        requests.push(fetchFromMirrors(buildPath({ state: asciiQuery })));
      }
    } else {
      requests.push(fetchFromMirrors(buildPath({})));
    }

    const settled = await Promise.allSettled(requests);
    const anyFulfilled = settled.some((r) => r.status === 'fulfilled');
    if (!anyFulfilled) {
      return { stations: [], error: true };
    }

    const seenUrls = new Set<string>();
    const results: RadioStation[] = [];
    const qLower = asciiQuery.toLowerCase();

    for (const entry of settled) {
      if (entry.status !== 'fulfilled') continue;
      const raw = (await entry.value.json()) as Array<RadioStation & { url?: string }>;
      for (const item of raw) {
        const normalized = normalizeStation(item);
        if (!normalized) continue;
        const urlKey = normalized.url_resolved.replace(/\/+$/, '').toLowerCase();
        if (seenUrls.has(urlKey)) continue;
        seenUrls.add(urlKey);
        results.push(normalized);
      }
    }

    if (order === 'name') {
      results.sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }));
    } else if (trimmedQuery) {
      results.sort((a, b) => {
        const aName = stripAccents(a.name).toLowerCase();
        const bName = stripAccents(b.name).toLowerCase();
        const aExact = aName.startsWith(qLower) ? 1 : aName.includes(qLower) ? 0.5 : 0;
        const bExact = bName.startsWith(qLower) ? 1 : bName.includes(qLower) ? 0.5 : 0;
        if (aExact !== bExact) return bExact - aExact;
        const aHttps = a.url_resolved.startsWith('https://') ? 1 : 0;
        const bHttps = b.url_resolved.startsWith('https://') ? 1 : 0;
        if (aHttps !== bHttps && (a.votes || 0) === (b.votes || 0)) return bHttps - aHttps;
        return (b.votes || 0) - (a.votes || 0);
      });
    }

    return {
      stations: results.slice(0, 100),
      error: false,
    };
  } catch {
    return {
      stations: [],
      error: true,
    };
  }
}

export function countryCodeToFlag(code?: string): string {
  if (!code || code.length !== 2) return '';
  const upper = code.toUpperCase();
  if (!/^[A-Z]{2}$/.test(upper)) return '';
  return String.fromCodePoint(
    upper.charCodeAt(0) + 127397,
    upper.charCodeAt(1) + 127397
  );
}
