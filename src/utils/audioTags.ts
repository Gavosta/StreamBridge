import { parseBlob, selectCover } from 'music-metadata';

export interface ExtractedAudioTags {
  title?: string;
  artist?: string;
  album?: string;
  genre?: string;
  year?: number;
  duration?: number;
  bitrate?: string;
  sampleRate?: number;
  lyrics?: string;
  artworkBlob?: Blob;
}

function formatLrcTimestamp(ms: number): string {
  const safeMs = Math.max(0, Math.floor(ms));
  const mins = Math.floor(safeMs / 60000);
  const secs = Math.floor((safeMs % 60000) / 1000);
  const centis = Math.floor((safeMs % 1000) / 10);
  return `[${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(centis).padStart(2, '0')}]`;
}

export async function extractAudioTags(blob: Blob): Promise<ExtractedAudioTags> {
  try {
    const metadata = await parseBlob(blob, { skipCovers: false });
    const { common, format } = metadata;

    const title = common.title?.trim() || undefined;
    const artist =
      common.artist?.trim() ||
      common.albumArtist?.trim() ||
      common.artists?.map((a) => a.trim()).filter(Boolean).join(', ') ||
      undefined;
    const album = common.album?.trim() || undefined;
    const genreList = common.genres?.map((g: string) => g.trim()).filter(Boolean) || [];
    const genre = genreList.length > 0 ? genreList.join(', ') : undefined;
    const year = typeof common.year === 'number' && common.year > 0 ? common.year : undefined;

    const duration =
      typeof format.duration === 'number' && Number.isFinite(format.duration) && format.duration > 0
        ? Math.round(format.duration)
        : undefined;

    const bitrate =
      typeof format.bitrate === 'number' && Number.isFinite(format.bitrate) && format.bitrate > 0
        ? `${Math.round(format.bitrate / 1000)} kbps`
        : undefined;

    const sampleRate =
      typeof format.sampleRate === 'number' && Number.isFinite(format.sampleRate) && format.sampleRate > 0
        ? Math.round(format.sampleRate)
        : undefined;

    let lyrics: string | undefined;
    const firstLyric = common.lyrics?.[0];
    if (firstLyric) {
      if (Array.isArray(firstLyric.syncText) && firstLyric.syncText.length > 0) {
        const lines = firstLyric.syncText
          .map((entry) => {
            const text = entry.text?.trim();
            if (!text) return '';
            if (typeof entry.timestamp === 'number' && Number.isFinite(entry.timestamp)) {
              return `${formatLrcTimestamp(entry.timestamp)} ${text}`;
            }
            return text;
          })
          .filter(Boolean);
        if (lines.length > 0) {
          lyrics = lines.join('\n');
        }
      } else if (firstLyric.text?.trim()) {
        lyrics = firstLyric.text.trim();
      }
    }

    let artworkBlob: Blob | undefined;
    const cover = selectCover(common.picture);
    if (cover && cover.data && cover.data.byteLength > 0) {
      const bytes = new Uint8Array(cover.data);
      artworkBlob = new Blob([bytes], { type: cover.format || 'image/jpeg' });
    }

    return {
      title,
      artist,
      album,
      genre,
      year,
      duration,
      bitrate,
      sampleRate,
      lyrics,
      artworkBlob,
    };
  } catch {
    return {};
  }
}
