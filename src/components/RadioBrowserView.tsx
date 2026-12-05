import { memo, useEffect, useMemo, useState } from 'react';
import { Loader2, Play, Plus, Radio, Search } from 'lucide-react';
import { searchRadioStations } from '../services/radioDirectory';
import { RadioStation, Track } from '../types/audio';

interface RadioBrowserViewProps {
  savedTracks: Track[];
  currentTrack: Track | null;
  isPlaying: boolean;
  onPlayStation: (station: RadioStation) => void;
  onSaveStation: (station: RadioStation) => void;
}

const RADIO_TAGS = [
  { id: 'all', label: 'Populaires' },
  { id: 'ambient', label: 'Ambient' },
  { id: 'electronic', label: 'Électro' },
  { id: 'jazz', label: 'Jazz' },
  { id: 'indie', label: 'Indie' },
  { id: 'classical', label: 'Classique' },
];

export const RadioBrowserView = memo(function RadioBrowserView({
  savedTracks,
  currentTrack,
  isPlaying,
  onPlayStation,
  onSaveStation,
}: RadioBrowserViewProps) {
  const [query, setQuery] = useState('');
  const [selectedTag, setSelectedTag] = useState('all');
  const [stations, setStations] = useState<RadioStation[]>([]);
  const [loading, setLoading] = useState(true);
  const [fromFallback, setFromFallback] = useState(false);

  const savedUrls = useMemo(
    () => new Set(savedTracks.map((t) => t.streamUrl)),
    [savedTracks]
  );

  const runSearch = async (searchQuery: string, tag: string) => {
    setLoading(true);
    const result = await searchRadioStations(searchQuery, tag);
    setStations(result.stations);
    setFromFallback(result.fromFallback);
    setLoading(false);
  };

  useEffect(() => {
    void runSearch('', 'all');
  }, []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runSearch(query, selectedTag);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-zinc-100">
            Radio Live
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Écoutez des radios publiques HTTPS en direct ou enregistrez vos stations favorites.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="flex items-center gap-2 w-full md:w-80">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Rechercher une station..."
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#12151C] border border-white/10 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-sm font-medium transition-colors whitespace-nowrap"
          >
            Chercher
          </button>
        </form>
      </div>

      {/* Genre Filter Tabs */}
      <div className="inline-flex max-w-full items-center gap-1 p-1 rounded-xl bg-white/[0.04] border border-white/8 overflow-x-auto">
        {RADIO_TAGS.map((tag) => {
          const active = selectedTag === tag.id;
          return (
            <button
              key={tag.id}
              onClick={() => {
                setSelectedTag(tag.id);
                void runSearch(query, tag.id);
              }}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-amber-500 text-zinc-950 font-semibold'
                  : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06]'
              }`}
            >
              {tag.label}
            </button>
          );
        })}
      </div>

      {fromFallback && !loading && (
        <div className="text-xs text-zinc-400 border border-white/8 bg-[#12151C] rounded-xl px-4 py-2.5">
          Affichage de l’annuaire radio HTTPS intégré.
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="h-28 rounded-xl bg-[#12151C] border border-white/6 animate-pulse"
            />
          ))}
        </div>
      ) : stations.length === 0 ? (
        <div className="border border-white/8 bg-[#12151C] rounded-2xl p-10 text-center">
          <Radio className="w-8 h-8 text-zinc-500 mx-auto mb-3" />
          <p className="text-sm font-medium text-zinc-200">
            Aucune station trouvée
          </p>
          <p className="text-xs text-zinc-400 mt-1">
            Essayez un autre mot-clé ou ajoutez un flux direct depuis « Ajouter un fournisseur ».
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {stations.map((station) => {
            const isSaved = savedUrls.has(station.url_resolved);
            const isCurrent = currentTrack?.streamUrl === station.url_resolved;

            return (
              <div
                key={station.stationuuid}
                className={`rounded-xl border p-4 flex flex-col justify-between gap-4 transition-colors ${
                  isCurrent
                    ? 'border-amber-500/40 bg-amber-500/8'
                    : 'border-white/8 bg-[#12151C] hover:border-white/16'
                }`}
              >
                <div className="flex items-start gap-3.5 min-w-0">
                  <div className="w-11 h-11 rounded-lg bg-zinc-900 border border-white/10 flex items-center justify-center shrink-0 overflow-hidden">
                    {station.favicon && station.favicon.startsWith('https://') ? (
                      <img
                        src={station.favicon}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Radio className="w-5 h-5 text-amber-400" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="text-sm font-semibold text-zinc-100 truncate">
                      {station.name}
                    </h3>
                    <p className="text-xs text-zinc-400 truncate mt-0.5">
                      {station.country || 'International'}
                      {station.codec ? ` · ${station.codec}` : ''}
                      {station.bitrate ? ` · ${station.bitrate} kbps` : ''}
                    </p>
                    {station.tags && (
                      <p className="text-[11px] text-zinc-500 truncate mt-1">
                        {station.tags
                          .split(',')
                          .slice(0, 3)
                          .map((t) => t.trim())
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/6">
                  <button
                    onClick={() => onPlayStation(station)}
                    className={`flex-1 py-2 px-3 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                      isCurrent && isPlaying
                        ? 'bg-amber-500 text-zinc-950 font-semibold'
                        : 'bg-white/8 hover:bg-white/14 text-zinc-100'
                    }`}
                  >
                    {isCurrent && isPlaying ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>En direct</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5 fill-current" />
                        <span>Écouter</span>
                      </>
                    )}
                  </button>

                  <button
                    onClick={() => onSaveStation(station)}
                    disabled={isSaved}
                    className={`py-2 px-3 rounded-lg text-xs font-medium flex items-center gap-1.5 border transition-colors whitespace-nowrap ${
                      isSaved
                        ? 'border-white/8 text-zinc-500 cursor-default'
                        : 'border-white/12 text-zinc-300 hover:bg-white/6'
                    }`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{isSaved ? 'Enregistrée' : 'Enregistrer'}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
});
