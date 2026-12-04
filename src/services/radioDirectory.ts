import { FALLBACK_RADIO_DIRECTORY } from '../data/defaultCatalog';
import { RadioStation } from '../types/audio';

export async function searchRadioStations(
  query: string,
  tag?: string
): Promise<{ stations: RadioStation[]; fromFallback: boolean }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const params = new URLSearchParams({
      limit: '24',
      hidebroken: 'true',
      order: 'votes',
      reverse: 'true',
    });

    if (query.trim()) {
      params.set('name', query.trim());
    }
    if (tag && tag !== 'all') {
      params.set('tag', tag);
    }

    const res = await fetch(
      `https://de1.api.radio-browser.info/json/stations/search?${params.toString()}`,
      { signal: controller.signal }
    );
    clearTimeout(timeout);

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const raw = (await res.json()) as RadioStation[];
    // Prefer HTTPS streams so browser mixed-content doesn't block them
    const httpsStations = raw.filter(
      (s) => s.url_resolved && s.url_resolved.startsWith('https://')
    );

    if (httpsStations.length === 0) {
      return {
        stations: filterFallback(query, tag),
        fromFallback: true,
      };
    }

    return {
      stations: httpsStations.slice(0, 18),
      fromFallback: false,
    };
  } catch {
    clearTimeout(timeout);
    return {
      stations: filterFallback(query, tag),
      fromFallback: true,
    };
  }
}

function filterFallback(query: string, tag?: string): RadioStation[] {
  const q = query.trim().toLowerCase();
  const t = tag && tag !== 'all' ? tag.toLowerCase() : '';
  return FALLBACK_RADIO_DIRECTORY.filter((station) => {
    const matchQuery =
      !q ||
      station.name.toLowerCase().includes(q) ||
      station.tags.toLowerCase().includes(q) ||
      station.country.toLowerCase().includes(q);
    const matchTag = !t || station.tags.toLowerCase().includes(t);
    return matchQuery && matchTag;
  });
}
