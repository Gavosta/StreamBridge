import {
  Check,
  Download,
  GitBranch,
  HardDrive,
  LayoutGrid,
  Loader2,
  Monitor,
  RefreshCw,
  SlidersHorizontal,
  Smartphone,
  Trash2,
} from 'lucide-react';
import {
  AudioBitrate,
  AudioQualityFormat,
  CacheOptions,
  GitHubOtaState,
  GitHubUpdateInfo,
  HomeDisplaySettings,
} from '../types/audio';
import { formatFileSize } from '../utils/formatters';

interface SettingsViewProps {
  homeSettings: HomeDisplaySettings;
  cacheOptions: CacheOptions;
  preferredFormat: AudioQualityFormat;
  preferredBitrate: AudioBitrate;
  offlineCount: number;
  offlineTotalBytes: number;
  githubRepo: string;
  otaAutoCheck: boolean;
  otaState: GitHubOtaState;
  githubUpdateInfo: GitHubUpdateInfo | null;
  checkingOta: boolean;
  applyingOta: boolean;
  onChangeHomeSettings: (next: HomeDisplaySettings) => void;
  onChangeCacheOptions: (next: CacheOptions) => void;
  onChangeQuality: (format: AudioQualityFormat, bitrate: AudioBitrate) => void;
  onClearOfflineCache: () => void;
  onOpenEqualizer: () => void;
  onChangeGithubRepo: (repo: string) => void;
  onToggleOtaAutoCheck: () => void;
  onCheckGitHubUpdates: () => void;
  onApplyGitHubOta: () => void;
}

function ToggleRow({
  label,
  description,
  checked,
  onToggle,
}: {
  label: string;
  description: string;
  checked: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      role="switch"
      aria-checked={checked}
      className="w-full flex items-center justify-between gap-4 py-3 px-4 rounded-xl bg-white/[0.03] hover:bg-white/[0.06] text-left transition-colors"
    >
      <div className="min-w-0">
        <div className="text-sm font-medium text-zinc-100">{label}</div>
        <div className="text-xs text-zinc-400 mt-0.5">{description}</div>
      </div>
      <div
        className={`w-11 h-6 rounded-full p-0.5 shrink-0 transition-colors flex items-center ${
          checked ? 'bg-amber-500 justify-end' : 'bg-zinc-700 justify-start'
        }`}
      >
        <div className="w-5 h-5 rounded-full bg-white shadow flex items-center justify-center">
          {checked && <Check className="w-3 h-3 text-amber-600 stroke-[3]" />}
        </div>
      </div>
    </button>
  );
}

export function SettingsView({
  homeSettings,
  cacheOptions,
  preferredFormat,
  preferredBitrate,
  offlineCount,
  offlineTotalBytes,
  githubRepo,
  otaAutoCheck,
  otaState,
  githubUpdateInfo,
  checkingOta,
  applyingOta,
  onChangeHomeSettings,
  onChangeCacheOptions,
  onChangeQuality,
  onClearOfflineCache,
  onOpenEqualizer,
  onChangeGithubRepo,
  onToggleOtaAutoCheck,
  onCheckGitHubUpdates,
  onApplyGitHubOta,
}: SettingsViewProps) {
  const toggleHome = (key: keyof HomeDisplaySettings) => {
    onChangeHomeSettings({
      ...homeSettings,
      [key]: !homeSettings[key],
    });
  };

  const toggleCache = (key: keyof CacheOptions) => {
    onChangeCacheOptions({
      ...cacheOptions,
      [key]: !cacheOptions[key],
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
          Paramètres
        </h1>
        <p className="text-sm text-zinc-400 mt-1">
          Personnalisez l’écran d’accueil, les règles du cache hors ligne (320 kbps), la sortie audio et les mises à jour GitHub en direct.
        </p>
      </div>

      {/* Section 0: GitHub OTA Updates + APK / Windows EXE Releases */}
      <section className="rounded-2xl border border-amber-500/25 bg-[#12151C] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <GitBranch className="w-4 h-4 text-amber-400" />
              <span>Mises à jour GitHub en direct (OTA) & Releases APK / .EXE</span>
            </div>
            <p className="text-xs text-zinc-400 mt-1">
              Synchronisez et appliquez les mises à jour directement dans l’application sans avoir à re-télécharger l’APK Android ou l’exécutable Windows.
            </p>
          </div>
          <span className="font-mono-tabular text-xs font-semibold text-amber-300 shrink-0">
            v{otaState.syncedVersion || '1.2.0'}
            {otaState.syncedSha ? ` · ${otaState.syncedSha.slice(0, 7)}` : ''}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_auto] gap-2">
          <input
            type="text"
            value={githubRepo}
            onChange={(e) => onChangeGithubRepo(e.target.value)}
            placeholder="Gavosta/StreamBridge"
            aria-label="Dépôt GitHub"
            className="px-3.5 py-2.5 rounded-xl bg-[#0D1017] border border-white/12 text-xs sm:text-sm text-white font-mono-tabular focus:outline-none focus:border-amber-500"
          />

          <button
            onClick={onCheckGitHubUpdates}
            disabled={checkingOta}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold text-white flex items-center justify-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
          >
            {checkingOta ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            <span>Vérifier GitHub</span>
          </button>

          <button
            onClick={onApplyGitHubOta}
            disabled={applyingOta}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
          >
            {applyingOta ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>Mettre à jour dans l’app</span>
          </button>
        </div>

        <ToggleRow
          label="Synchronisation automatique avec GitHub au lancement"
          description="Vérifie discrètement les nouvelles versions et correctifs GitHub au démarrage"
          checked={otaAutoCheck}
          onToggle={onToggleOtaAutoCheck}
        />

        {githubUpdateInfo && (
          <div className="rounded-xl bg-black/30 border border-white/8 p-3.5 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-zinc-300">
                Dernier commit :{' '}
                <strong className="text-white font-mono-tabular">
                  {githubUpdateInfo.latestCommit?.shortSha || 'main'}
                </strong>
                {githubUpdateInfo.latestCommit?.message
                  ? ` — ${githubUpdateInfo.latestCommit.message}`
                  : ''}
              </span>
              {githubUpdateInfo.latestRelease && (
                <span className="text-emerald-400 font-semibold font-mono-tabular">
                  Release {githubUpdateInfo.latestRelease.tagName}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {githubUpdateInfo.latestRelease?.apkAsset ? (
                <a
                  href={githubUpdateInfo.latestRelease.apkAsset.url}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 font-medium inline-flex items-center gap-1.5"
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  <span>Télécharger APK ({githubUpdateInfo.latestRelease.apkAsset.name})</span>
                </a>
              ) : (
                <a
                  href={githubUpdateInfo.releasesUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 font-medium inline-flex items-center gap-1.5"
                >
                  <Smartphone className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Releases Android (.apk) sur GitHub</span>
                </a>
              )}

              {githubUpdateInfo.latestRelease?.exeAsset ? (
                <a
                  href={githubUpdateInfo.latestRelease.exeAsset.url}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 font-medium inline-flex items-center gap-1.5"
                >
                  <Monitor className="w-3.5 h-3.5" />
                  <span>Télécharger Windows (.exe)</span>
                </a>
              ) : (
                <a
                  href={githubUpdateInfo.releasesUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 font-medium inline-flex items-center gap-1.5"
                >
                  <Monitor className="w-3.5 h-3.5 text-sky-400" />
                  <span>Releases Windows (.exe) sur GitHub</span>
                </a>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Section 1: Home Display Customization */}
      <section className="rounded-2xl border border-white/8 bg-[#12151C] p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <LayoutGrid className="w-4 h-4 text-amber-400" />
          <span>Affichage de l’écran d’accueil</span>
        </div>
        <p className="text-xs text-zinc-400">
          Choisissez exactement ce que vous souhaitez afficher sur votre écran d’accueil.
        </p>

        <div className="space-y-2 pt-1">
          <ToggleRow
            label="Tuiles rapides"
            description="Titres likés, Hors ligne et raccourcis de playlists en 2 colonnes"
            checked={homeSettings.showQuickTiles}
            onToggle={() => toggleHome('showQuickTiles')}
          />
          <ToggleRow
            label="Genres musicaux"
            description="Afficher les cartes de genres pour filtrer votre musique rapidement"
            checked={homeSettings.showGenres}
            onToggle={() => toggleHome('showGenres')}
          />
          <ToggleRow
            label="Musiques jouées récemment"
            description="Afficher l’historique de vos dernières lectures"
            checked={homeSettings.showRecentlyPlayed}
            onToggle={() => toggleHome('showRecentlyPlayed')}
          />
          <ToggleRow
            label="Playlists (« Conçu pour vous »)"
            description="Afficher vos playlists locales et synchronisées Plex / Kodi / Amazon"
            checked={homeSettings.showPlaylists}
            onToggle={() => toggleHome('showPlaylists')}
          />
          <ToggleRow
            label="Serveurs connectés"
            description="Afficher l’accès rapide aux serveurs Plex, Kodi et Amazon Music"
            checked={homeSettings.showServers}
            onToggle={() => toggleHome('showServers')}
          />
          <ToggleRow
            label="Bibliothèque unifiée"
            description="Afficher la liste complète des morceaux avec sélection multiple"
            checked={homeSettings.showLibrary}
            onToggle={() => toggleHome('showLibrary')}
          />
        </div>
      </section>

      {/* Section 2: Offline Cache Options (320 kbps + Lyrics + Artwork) */}
      <section className="rounded-2xl border border-white/8 bg-[#12151C] p-5 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <HardDrive className="w-4 h-4 text-emerald-400" />
            <span>Cache Hors Ligne (320 kbps)</span>
          </div>
          <span className="font-mono-tabular text-xs text-zinc-400">
            {offlineCount} titre{offlineCount > 1 ? 's' : ''}
            {offlineTotalBytes > 0 ? ` · ${formatFileSize(offlineTotalBytes)}` : ''}
          </span>
        </div>
        <p className="text-xs text-zinc-400">
          Définissez les données enregistrées localement lors du téléchargement hors ligne (individuel ou sélection multiple).
        </p>

        <div className="space-y-2 pt-1">
          <ToggleRow
            label="Forcer le débit à 320 kbps"
            description="Demande et enregistre systématiquement le flux hors ligne en 320 kbps"
            checked={cacheOptions.enforce320Kbps}
            onToggle={() => toggleCache('enforce320Kbps')}
          />
          <ToggleRow
            label="Mettre en cache l’audio"
            description="Enregistre le fichier audio dans IndexedDB pour lecture sans connexion"
            checked={cacheOptions.cacheAudio}
            onToggle={() => toggleCache('cacheAudio')}
          />
          <ToggleRow
            label="Mettre en cache les paroles (Lyrics)"
            description="Sauvegarde automatiquement les paroles synchronisées (.lrc) si présentes"
            checked={cacheOptions.cacheLyrics}
            onToggle={() => toggleCache('cacheLyrics')}
          />
          <ToggleRow
            label="Mettre en cache les pochettes (Images)"
            description="Enregistre les couvertures d’album localement pour l’affichage hors ligne"
            checked={cacheOptions.cacheArtwork}
            onToggle={() => toggleCache('cacheArtwork')}
          />
        </div>

        {offlineCount > 0 && (
          <div className="pt-2 flex justify-end">
            <button
              onClick={onClearOfflineCache}
              className="px-3.5 py-2 rounded-xl bg-red-500/12 hover:bg-red-500/20 text-red-300 text-xs font-semibold flex items-center gap-1.5 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Vider tout le cache hors ligne</span>
            </button>
          </div>
        )}
      </section>

      {/* Section 3: Audio Format & Equalizer */}
      <section className="rounded-2xl border border-white/8 bg-[#12151C] p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <SlidersHorizontal className="w-4 h-4 text-amber-400" />
            <span>Format audio & Égaliseur</span>
          </div>
          <button
            onClick={onOpenEqualizer}
            className="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold transition-colors"
          >
            Ouvrir l’égaliseur
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-2">
            <div className="text-xs font-medium text-zinc-400">Format préféré</div>
            <div className="grid grid-cols-3 gap-1.5">
              {(['mp3', 'wav', 'mp4'] as AudioQualityFormat[]).map((fmt) => (
                <button
                  key={fmt}
                  onClick={() => onChangeQuality(fmt, preferredBitrate)}
                  className={`py-2 rounded-lg text-xs font-semibold transition-colors ${
                    preferredFormat === fmt
                      ? 'bg-amber-500 text-zinc-950'
                      : 'bg-white/[0.06] text-zinc-300 hover:bg-white/10'
                  }`}
                >
                  {fmt.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-medium text-zinc-400">Débit audio</div>
            <div className="grid grid-cols-3 gap-1.5">
              {([320, 256, 192] as AudioBitrate[]).map((rate) => (
                <button
                  key={rate}
                  onClick={() => onChangeQuality(preferredFormat, rate)}
                  className={`py-2 rounded-lg font-mono-tabular text-xs font-medium transition-colors ${
                    preferredBitrate === rate
                      ? 'bg-white text-zinc-950 font-semibold'
                      : 'bg-white/[0.06] text-zinc-300 hover:bg-white/10'
                  }`}
                >
                  {rate} kbps
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
