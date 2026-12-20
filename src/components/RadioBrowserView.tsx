import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Globe,
  Heart,
  Link2,
  Pause,
  Play,
  Plus,
  Radio,
  Search,
  X,
} from 'lucide-react';
import {
  countryCodeToFlag,
  extractRawRadioUrl,
  fetchRadioCountries,
  getPlayableRadioUrl,
  RadioSortOrder,
  searchRadioStations,
} from '../services/radioDirectory';
import { RadioCountry, RadioStation, Track } from '../types/audio';

interface RadioBrowserViewProps {
  savedTracks: Track[];
  favoriteIds: string[];
  currentTrack: Track | null;
  isPlaying: boolean;
  onPlayStation: (station: RadioStation) => void;
  onTogglePlayPause: () => void;
  onToggleFavoriteStation: (station: RadioStation) => void;
  onBackToSearch?: () => void;
}

const RADIO_TAGS = [
  { id: 'all', label: 'Explorer' },
  { id: 'rock', label: 'Rock' },
  { id: 'pop', label: 'Pop' },
  { id: 'country', label: 'Country' },
  { id: 'jazz', label: 'Jazz' },
  { id: 'electronic', label: 'Électro' },
  { id: 'hiphop', label: 'Hip Hop' },
  { id: 'news', label: 'Actualités' },
  { id: 'classical', label: 'Classique' },
  { id: 'ambient', label: 'Ambient' },
  { id: 'indie', label: 'Indie' },
  { id: 'latin', label: 'Latin' },
];

const QUICK_COUNTRIES = [
  { code: 'CA', label: 'Canada' },
  { code: 'FR', label: 'France' },
  { code: 'US', label: 'États-Unis' },
  { code: 'GB', label: 'Royaume-Uni' },
  { code: 'BE', label: 'Belgique' },
  { code: 'CH', label: 'Suisse' },
];

function StationLogo({ favicon, name }: { favicon?: string; name: string }) {
  const [failed, setFailed] = useState(false);
  const showImage = Boolean(favicon && favicon.startsWith('https://') && !failed);

  return (
    <div className="w-12 h-12 rounded-xl bg-zinc-900 border border-white/10 flex items-center justify-center shrink-0 overflow-hidden">
      {showImage ? (
        <img
          src={favicon}
          alt={name}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <Radio className="w-5 h-5 text-amber-400" />
      )}
    </div>
  );
}

function normalizeUrlKey(url?: string): string {
  return extractRawRadioUrl(url).replace(/\/+$/, '').toLowerCase();
}

export const RadioBrowserView = memo(function RadioBrowserView({
  savedTracks,
  favoriteIds,
  currentTrack,
  isPlaying,
  onPlayStation,
  onTogglePlayPause,
  onToggleFavoriteStation,
  onBackToSearch,
}: RadioBrowserViewProps) {
  const [query, setQuery] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [selectedTag, setSelectedTag] = useState<string>('all');
  const [selectedCountry, setSelectedCountry] = useState<string>('all');
  const [sortOrder, setSortOrder] = useState<RadioSortOrder>('votes');
  const [countries, setCountries] = useState<RadioCountry[]>([]);
  const [stations, setStations] = useState<RadioStation[]>([]);
  const [loading, setLoading] = useState(false);
  const [apiError, setApiError] = useState(false);

  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customUrl, setCustomUrl] = useState('');
  const [customCountry, setCustomCountry] = useState('Canada');
  const [customError, setCustomError] = useState('');

  const debounceRef = useRef<number | null>(null);
  const favoriteIdSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);

  const favoriteStations = useMemo<RadioStation[]>(() => {
    return savedTracks
      .filter((t) => t.sourceType === 'radio' && favoriteIdSet.has(t.id) && Boolean(t.streamUrl))
      .map((t) => ({
        stationuuid: t.id.startsWith('radio-') ? t.id.slice(6) : t.id,
        name: t.title,
        url_resolved: extractRawRadioUrl(t.streamUrl) || t.streamUrl || '',
        country: t.artist || 'International',
        tags: t.genre || '',
        codec: t.format || 'MP3',
        bitrate: Number.parseInt(String(t.bitrate || ''), 10) || 0,
        favicon: t.artworkUrl,
      }));
  }, [savedTracks, favoriteIdSet]);

  const favoriteUrlKeys = useMemo(
    () => new Set(favoriteStations.map((s) => normalizeUrlKey(s.url_resolved))),
    [favoriteStations]
  );

  const isFavoritesTab = selectedTag === 'favorites';
  const hasActiveSearch =
    Boolean(appliedQuery.trim()) ||
    selectedCountry !== 'all' ||
    (selectedTag !== 'all' && selectedTag !== 'favorites');

  const runSearch = useCallback(
    async (
      searchQuery: string,
      tag: string,
      countryCode: string,
      order: RadioSortOrder
    ) => {
      const shouldFetch =
        Boolean(searchQuery.trim()) ||
        countryCode !== 'all' ||
        (tag !== 'all' && tag !== 'favorites');

      if (!shouldFetch) {
        setStations([]);
        setApiError(false);
        setLoading(false);
        return;
      }

      setLoading(true);
      setApiError(false);
      const result = await searchRadioStations({
        query: searchQuery,
        tag,
        countryCode,
        order,
      });
      setStations(result.stations);
      setApiError(result.error);
      setLoading(false);
    },
    []
  );

  useEffect(() => {
    void fetchRadioCountries().then((list) => {
      setCountries(list);
    });
  }, []);

  // Debounced live search while typing
  useEffect(() => {
    if (isFavoritesTab) return;
    if (debounceRef.current) {
      window.clearTimeout(debounceRef.current);
    }
    debounceRef.current = window.setTimeout(() => {
      setAppliedQuery(query.trim());
    }, 350);
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, [query, isFavoritesTab]);

  useEffect(() => {
    if (isFavoritesTab) {
      setLoading(false);
      return;
    }
    void runSearch(appliedQuery, selectedTag, selectedCountry, sortOrder);
  }, [appliedQuery, selectedTag, selectedCountry, sortOrder, isFavoritesTab, runSearch]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    setAppliedQuery(query.trim());
  };

  const handleClearFilters = () => {
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    setQuery('');
    setAppliedQuery('');
    setSelectedCountry('all');
    setSelectedTag('all');
    setStations([]);
    setApiError(false);
  };

  const handleAddCustomStation = (e: React.FormEvent) => {
    e.preventDefault();
    const url = customUrl.trim();
    const name = customName.trim();
    if (!name) {
      setCustomError('Entrez le nom de la station.');
      return;
    }
    if (!url.startsWith('https://') && !url.startsWith('http://')) {
      setCustomError('Entrez une URL valide commençant par https:// ou http://.');
      return;
    }
    setCustomError('');
    const uuid = `custom-${Date.now().toString(36)}`;
    const newStation: RadioStation = {
      stationuuid: uuid,
      name,
      url_resolved: url,
      country: customCountry.trim() || 'International',
      tags: 'radio internet',
      codec: 'STREAM',
      bitrate: 0,
    };
    onToggleFavoriteStation(newStation);
    onPlayStation(newStation);
    setCustomName('');
    setCustomUrl('');
    setShowCustomForm(false);
  };

  const visibleFavoriteStations = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return favoriteStations;
    return favoriteStations.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.country.toLowerCase().includes(q) ||
        s.tags.toLowerCase().includes(q)
    );
  }, [favoriteStations, query]);

  const displayedStations = isFavoritesTab ? visibleFavoriteStations : stations;
  const currentUrlKey = normalizeUrlKey(currentTrack?.streamUrl);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            {onBackToSearch && (
              <button
                type="button"
                onClick={onBackToSearch}
                aria-label="Retour à la recherche"
                className="mt-0.5 w-9 h-9 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 flex items-center justify-center text-zinc-200 transition-colors shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <div className="min-w-0">
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-zinc-100 flex items-center gap-2.5">
                <Globe className="w-6 h-6 sm:w-7 sm:h-7 text-amber-400 shrink-0" />
                <span>Radio Internet</span>
              </h1>
              <p className="text-xs sm:text-sm text-zinc-400 mt-1">
                Recherchez des radios du monde (Canada, Québec, France…) et ajoutez vos favoris.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowCustomForm((v) => !v)}
            className="h-9 px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-medium text-zinc-200 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5 text-amber-400" />
            <span>URL directe</span>
          </button>
        </div>

        {/* Inline Direct Stream URL Adder */}
        {showCustomForm && (
          <form
            onSubmit={handleAddCustomStation}
            className="rounded-2xl border border-amber-500/30 bg-[#12151C] p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                <Link2 className="w-4 h-4 text-amber-400" />
                <span>Ajouter un flux radio par URL</span>
              </div>
              <button
                type="button"
                onClick={() => setShowCustomForm(false)}
                className="text-zinc-400 hover:text-zinc-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="text"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder="Nom (ex: 98.5 FM Montréal)"
                className="h-10 px-3 rounded-xl bg-black/30 border border-white/10 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
              />
              <input
                type="url"
                value={customUrl}
                onChange={(e) => setCustomUrl(e.target.value)}
                placeholder="https://... ou http://..."
                className="h-10 px-3 rounded-xl bg-black/30 border border-white/10 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
              />
              <input
                type="text"
                value={customCountry}
                onChange={(e) => setCustomCountry(e.target.value)}
                placeholder="Pays (ex: Canada)"
                className="h-10 px-3 rounded-xl bg-black/30 border border-white/10 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
              />
            </div>
            {customError && <p className="text-xs text-red-400">{customError}</p>}
            <div className="flex justify-end">
              <button
                type="submit"
                className="h-9 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold transition-colors"
              >
                Ajouter aux favoris et écouter
              </button>
            </div>
          </form>
        )}

        {/* Search & World Filters */}
        <div className="flex flex-col lg:flex-row gap-2.5">
          <form onSubmit={handleSubmit} className="flex items-center gap-2 flex-1 min-w-0">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Ex: CKOI, Énergie, CHOI, 98.5, Québec, CBC..."
                className="w-full h-11 pl-10 pr-9 rounded-xl bg-[#12151C] border border-white/10 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
              />
              {(query || hasActiveSearch) && (
                <button
                  type="button"
                  onClick={handleClearFilters}
                  aria-label="Effacer la recherche"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-100"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <button
              type="submit"
              className="h-11 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              Chercher
            </button>
          </form>

          {!isFavoritesTab && (
            <div className="grid grid-cols-2 lg:flex gap-2.5 shrink-0">
              <label className="flex items-center gap-2 h-11 px-3 rounded-xl bg-[#12151C] border border-white/10 min-w-0 lg:w-52">
                <Globe className="w-4 h-4 text-amber-400 shrink-0" />
                <select
                  value={selectedCountry}
                  onChange={(e) => setSelectedCountry(e.target.value)}
                  aria-label="Filtrer par pays"
                  className="flex-1 min-w-0 bg-transparent text-xs sm:text-sm font-medium text-zinc-100 focus:outline-none cursor-pointer truncate"
                >
                  <option value="all" className="bg-[#12151C] text-zinc-100">
                    Tous les pays
                  </option>
                  {countries.map((c) => {
                    const flag = countryCodeToFlag(c.iso_3166_1);
                    return (
                      <option
                        key={c.iso_3166_1}
                        value={c.iso_3166_1}
                        className="bg-[#12151C] text-zinc-100"
                      >
                        {flag ? `${flag} ` : ''}
                        {c.name}
                        {c.stationcount > 0 ? ` (${c.stationcount})` : ''}
                      </option>
                    );
                  })}
                </select>
              </label>

              <select
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as RadioSortOrder)}
                aria-label="Trier les stations"
                className="h-11 px-3 rounded-xl bg-[#12151C] border border-white/10 text-xs sm:text-sm font-medium text-zinc-100 focus:outline-none focus:border-amber-500 cursor-pointer lg:w-40"
              >
                <option value="votes" className="bg-[#12151C] text-zinc-100">
                  Populaires
                </option>
                <option value="clickcount" className="bg-[#12151C] text-zinc-100">
                  Plus écoutées
                </option>
                <option value="name" className="bg-[#12151C] text-zinc-100">
                  A–Z Nom
                </option>
              </select>
            </div>
          )}
        </div>
      </div>

      {/* Category & Favorites Strip */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        <button
          type="button"
          onClick={() => setSelectedTag('favorites')}
          className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 border ${
            isFavoritesTab
              ? 'bg-amber-500 border-amber-500 text-zinc-950'
              : 'bg-white/[0.04] border-white/10 text-zinc-200 hover:bg-white/[0.08]'
          }`}
        >
          <Heart
            className={`w-3.5 h-3.5 ${
              isFavoritesTab
                ? 'fill-zinc-950 text-zinc-950'
                : favoriteStations.length > 0
                ? 'fill-amber-400 text-amber-400'
                : ''
            }`}
          />
          <span>Favoris</span>
          <span
            className={`font-mono-tabular text-[11px] px-1.5 py-0.5 rounded-md ${
              isFavoritesTab ? 'bg-zinc-950/15 text-zinc-950' : 'bg-white/10 text-zinc-300'
            }`}
          >
            {favoriteStations.length}
          </span>
        </button>

        {RADIO_TAGS.map((tag) => {
          const active = selectedTag === tag.id;
          return (
            <button
              key={tag.id}
              type="button"
              onClick={() => setSelectedTag(tag.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-medium transition-colors whitespace-nowrap shrink-0 border ${
                active
                  ? 'bg-amber-500 border-amber-500 text-zinc-950 font-semibold'
                  : 'bg-white/[0.04] border-white/8 text-zinc-300 hover:text-zinc-100 hover:bg-white/[0.08]'
              }`}
            >
              {tag.label}
            </button>
          );
        })}
      </div>

      {!isFavoritesTab && apiError && !loading && (
        <div className="text-xs text-zinc-300 border border-white/10 bg-[#12151C] rounded-xl px-4 py-3 flex items-center justify-between gap-3">
          <span>Impossible de contacter l’annuaire mondial Radio Browser pour le moment.</span>
          <button
            type="button"
            onClick={() => void runSearch(appliedQuery, selectedTag, selectedCountry, sortOrder)}
            className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-zinc-100 font-medium whitespace-nowrap shrink-0 transition-colors"
          >
            Réessayer
          </button>
        </div>
      )}

      {/* Results Header */}
      {!isFavoritesTab && hasActiveSearch && !loading && stations.length > 0 && (
        <div className="flex items-center justify-between text-xs text-zinc-400">
          <span>
            {stations.length} station{stations.length > 1 ? 's' : ''} trouvée{stations.length > 1 ? 's' : ''}
          </span>
          <button
            type="button"
            onClick={handleClearFilters}
            className="text-amber-400 hover:text-amber-300 font-medium"
          >
            Effacer les filtres
          </button>
        </div>
      )}

      {/* Content */}
      {loading && !isFavoritesTab ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="h-32 rounded-2xl bg-[#12151C] border border-white/6 animate-pulse"
            />
          ))}
        </div>
      ) : !isFavoritesTab && !hasActiveSearch ? (
        <div className="border border-white/8 bg-[#12151C] rounded-2xl p-8 sm:p-10 text-center space-y-5">
          <div className="space-y-2">
            <Radio className="w-8 h-8 text-amber-400 mx-auto" />
            <h2 className="font-display text-base sm:text-lg font-semibold text-zinc-100">
              Recherchez une radio du monde
            </h2>
            <p className="text-xs sm:text-sm text-zinc-400 max-w-md mx-auto">
              Tapez le nom d’une station, une ville ou choisissez un pays ou un style ci-dessus pour afficher les radios en direct (HTTP et HTTPS inclus).
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {QUICK_COUNTRIES.map((c) => (
              <button
                key={c.code}
                type="button"
                onClick={() => setSelectedCountry(c.code)}
                className="px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-medium text-zinc-100 transition-colors"
              >
                {countryCodeToFlag(c.code)} {c.label}
              </button>
            ))}
          </div>
        </div>
      ) : displayedStations.length === 0 ? (
        <div className="border border-white/8 bg-[#12151C] rounded-2xl p-10 text-center space-y-3">
          {isFavoritesTab ? (
            <>
              <Heart className="w-8 h-8 text-zinc-500 mx-auto" />
              <p className="text-sm font-semibold text-zinc-200">
                {favoriteStations.length === 0
                  ? 'Aucune radio en favoris'
                  : 'Aucun favori ne correspond à votre recherche'}
              </p>
              <p className="text-xs text-zinc-400 max-w-sm mx-auto">
                {favoriteStations.length === 0
                  ? 'Recherchez une station puis appuyez sur le cœur pour la retrouver ici.'
                  : 'Essayez un autre mot-clé ou effacez la recherche.'}
              </p>
              {favoriteStations.length === 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedTag('all')}
                  className="mt-2 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold transition-colors"
                >
                  Rechercher une radio
                </button>
              )}
            </>
          ) : (
            <>
              <Radio className="w-8 h-8 text-zinc-500 mx-auto" />
              <p className="text-sm font-semibold text-zinc-200">
                Aucune station trouvée
              </p>
              <p className="text-xs text-zinc-400 max-w-md mx-auto">
                Essayez un autre nom ou sélectionnez « Canada » dans le filtre pays. Si une station n’est pas dans l’annuaire, ajoutez son flux avec « URL directe ».
              </p>
            </>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {displayedStations.map((station) => {
            const urlKey = normalizeUrlKey(station.url_resolved);
            const isFav = favoriteUrlKeys.has(urlKey);
            const playableKey = normalizeUrlKey(getPlayableRadioUrl(station.url_resolved));
            const isCurrent =
              Boolean(currentUrlKey) &&
              (currentUrlKey === urlKey || currentUrlKey === playableKey);
            const flag = countryCodeToFlag(station.countrycode);
            const locationLabel = [
              station.state?.trim(),
              station.country || 'International',
            ]
              .filter(Boolean)
              .filter((v, i, arr) => arr.indexOf(v) === i)
              .join(', ');
            const tagList = station.tags
              ? station.tags
                  .split(',')
                  .map((t) => t.trim())
                  .filter(Boolean)
                  .slice(0, 3)
              : [];

            return (
              <div
                key={station.stationuuid || station.url_resolved}
                className={`rounded-2xl border p-4 flex flex-col justify-between gap-3.5 transition-colors ${
                  isCurrent
                    ? 'border-amber-500/45 bg-amber-500/8'
                    : 'border-white/8 bg-[#12151C] hover:border-white/16'
                }`}
              >
                <div className="flex items-start gap-3.5 min-w-0">
                  <StationLogo favicon={station.favicon} name={station.name} />
                  <div className="min-w-0 flex-1">
                    <h3
                      className={`text-sm font-semibold truncate ${
                        isCurrent ? 'text-amber-400' : 'text-zinc-100'
                      }`}
                    >
                      {station.name}
                    </h3>
                    <p className="text-xs text-zinc-400 truncate mt-0.5">
                      {flag ? `${flag} ` : ''}
                      {locationLabel}
                      {station.codec ? ` · ${station.codec}` : ''}
                      {station.bitrate ? ` · ${station.bitrate}k` : ''}
                    </p>
                    {tagList.length > 0 && (
                      <p className="text-[11px] text-zinc-500 truncate mt-1">
                        {tagList.join(' · ')}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-2 border-t border-white/6">
                  <button
                    type="button"
                    onClick={() =>
                      isCurrent ? onTogglePlayPause() : onPlayStation(station)
                    }
                    className={`flex-1 h-9 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                      isCurrent && isPlaying
                        ? 'bg-amber-500 text-zinc-950'
                        : 'bg-white/8 hover:bg-white/14 text-zinc-100'
                    }`}
                  >
                    {isCurrent && isPlaying ? (
                      <>
                        <Pause className="w-3.5 h-3.5 fill-current" />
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
                    type="button"
                    onClick={() => onToggleFavoriteStation(station)}
                    aria-label={
                      isFav
                        ? `Retirer ${station.name} des favoris`
                        : `Ajouter ${station.name} aux favoris`
                    }
                    title={isFav ? 'Retirer des favoris' : 'Ajouter aux favoris'}
                    className={`h-9 w-9 rounded-xl border flex items-center justify-center transition-colors shrink-0 ${
                      isFav
                        ? 'border-amber-500/40 bg-amber-500/15 text-amber-400 hover:bg-amber-500/25'
                        : 'border-white/12 text-zinc-400 hover:text-zinc-100 hover:bg-white/8'
                    }`}
                  >
                    <Heart className={`w-4 h-4 ${isFav ? 'fill-amber-400' : ''}`} />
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
