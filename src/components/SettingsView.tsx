import { memo, useEffect, useState, type FormEvent } from 'react';
import {
  Check,
  Download,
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
  SysNestUsageConfig,
  StreamBridgeUsageMetrics,
} from '../types/audio';
import { formatFileSize } from '../utils/formatters';
import { TailscaleSettingsPanel } from './TailscaleSettingsPanel';

interface SettingsViewProps {
  homeSettings: HomeDisplaySettings;
  cacheOptions: CacheOptions;
  preferredFormat: AudioQualityFormat;
  preferredBitrate: AudioBitrate;
  offlineCount: number;
  offlineTotalBytes: number;
  otaState: GitHubOtaState;
  githubUpdateInfo: GitHubUpdateInfo | null;
  checkingOta?: boolean;
  applyingOta: boolean;
  otaFeedback?: { text: string; tone: 'info' | 'success' | 'error' } | null;
  onChangeHomeSettings: (next: HomeDisplaySettings) => void;
  onChangeCacheOptions: (next: CacheOptions) => void;
  onChangeQuality: (format: AudioQualityFormat, bitrate: AudioBitrate) => void;
  onClearOfflineCache: () => void;
  onOpenEqualizer: () => void;
  onCheckUpdates?: () => void;
  onApplyUpdate: () => void;
  onInstallApk?: () => void;
  sysNestUsageConfig: SysNestUsageConfig | null;
  sysNestUsageMetrics: StreamBridgeUsageMetrics;
  sysNestUsageStatus: string;
  onSaveSysNestUsage: (config: SysNestUsageConfig | null) => void;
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

export const SettingsView = memo(function SettingsView({
  homeSettings,
  cacheOptions,
  preferredFormat,
  preferredBitrate,
  offlineCount,
  offlineTotalBytes,
  otaState,
  githubUpdateInfo,
  checkingOta = false,
  applyingOta,
  otaFeedback = null,
  onChangeHomeSettings,
  onChangeCacheOptions,
  onChangeQuality,
  onClearOfflineCache,
  onOpenEqualizer,
  onCheckUpdates,
  onApplyUpdate,
  onInstallApk,
  sysNestUsageConfig,
  sysNestUsageMetrics,
  sysNestUsageStatus,
  onSaveSysNestUsage,
}: SettingsViewProps) {
  const [settingsTab, setSettingsTab] = useState<'general' | 'tailscale' | 'sysnest'>('general');
  const [sysNestUrl, setSysNestUrl] = useState(sysNestUsageConfig?.baseUrl || '');
  const [sysNestToken, setSysNestToken] = useState(sysNestUsageConfig?.token || '');
  const [sysNestFormError, setSysNestFormError] = useState('');

  useEffect(() => {
    onCheckUpdates?.();
  }, [onCheckUpdates]);

  useEffect(() => {
    setSysNestUrl(sysNestUsageConfig?.baseUrl || '');
    setSysNestToken(sysNestUsageConfig?.token || '');
  }, [sysNestUsageConfig]);

  const saveSysNestUsage = (event: FormEvent) => {
    event.preventDefault();
    setSysNestFormError('');
    let parsed: URL;
    try {
      parsed = new URL(sysNestUrl.trim());
    } catch {
      setSysNestFormError('Saisissez une URL SysNest valide.');
      return;
    }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
      setSysNestFormError('Utilisez une URL HTTP(S) sans identifiants.');
      return;
    }
    if (sysNestToken.trim().length < 32) {
      setSysNestFormError('La clé de télémétrie SysNest est requise.');
      return;
    }
    onSaveSysNestUsage({ baseUrl: parsed.origin, token: sysNestToken.trim() });
  };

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
          Personnalisez l’écran d’accueil, le cache hors ligne (320 kbps) et la sortie audio.
        </p>
      </div>

      <div role="tablist" aria-label="Onglets des paramètres" className="flex gap-2 border-b border-white/8">
        <button
          type="button"
          role="tab"
          aria-selected={settingsTab === 'general'}
          onClick={() => setSettingsTab('general')}
          className={`border-b-2 px-4 py-2.5 text-sm font-semibold transition-colors ${
            settingsTab === 'general'
              ? 'border-amber-400 text-amber-300'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          Général
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={settingsTab === 'tailscale'}
          onClick={() => setSettingsTab('tailscale')}
          className={`border-b-2 px-4 py-2.5 text-sm font-semibold transition-colors ${
            settingsTab === 'tailscale'
              ? 'border-amber-400 text-amber-300'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          Tailscale
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={settingsTab === 'sysnest'}
          onClick={() => setSettingsTab('sysnest')}
          className={`border-b-2 px-4 py-2.5 text-sm font-semibold transition-colors ${
            settingsTab === 'sysnest'
              ? 'border-amber-400 text-amber-300'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          SysNest
        </button>
      </div>

      {settingsTab === 'tailscale' ? (
        <TailscaleSettingsPanel />
      ) : settingsTab === 'sysnest' ? (
        <section className="rounded-2xl border border-sky-500/25 bg-[#12151C] p-5 space-y-5">
          <div>
            <h2 className="text-base font-semibold text-white">Rapport d’utilisation vers SysNest</h2>
            <p className="mt-1 text-xs leading-relaxed text-zinc-400">
              Envoie seulement le nombre de pistes, playlists et fournisseurs connectés, l’état lecture/pause et la durée d’exécution. Aucun titre, identifiant de piste ou nom de playlist n’est transmis.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            {[
              ['Pistes', sysNestUsageMetrics.trackCount],
              ['Playlists', sysNestUsageMetrics.playlistCount],
              ['Fournisseurs', sysNestUsageMetrics.providerCount],
              ['Lecture', sysNestUsageMetrics.isPlaying ? 'Active' : 'En pause'],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl bg-black/20 p-3">
                <p className="text-xs text-zinc-400">{label}</p>
                <p className="mt-1 text-sm font-semibold text-white">{value}</p>
              </div>
            ))}
          </div>
          <form onSubmit={saveSysNestUsage} className="space-y-3">
            <label className="block text-xs font-medium text-zinc-300">
              URL du serveur SysNest
              <input
                type="url"
                value={sysNestUrl}
                onChange={(event) => setSysNestUrl(event.target.value)}
                placeholder="https://sysnest.example.ts.net"
                className="mt-1.5 w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2 font-mono text-xs text-white"
              />
            </label>
            <label className="block text-xs font-medium text-zinc-300">
              Clé créée dans Admin &gt; Réseau &amp; Confidentialité &gt; Intégrations SysNest
              <input
                type="password"
                value={sysNestToken}
                onChange={(event) => setSysNestToken(event.target.value)}
                autoComplete="new-password"
                className="mt-1.5 w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2 font-mono text-xs text-white"
              />
            </label>
            {sysNestFormError && <p role="alert" className="text-xs text-red-400">{sysNestFormError}</p>}
            <p role="status" className="text-xs text-zinc-400">{sysNestUsageStatus}</p>
            <div className="flex flex-wrap gap-2">
              <button type="submit" className="rounded-lg bg-sky-400 px-4 py-2 text-xs font-semibold text-slate-950">
                Enregistrer la connexion
              </button>
              {sysNestUsageConfig && (
                <button
                  type="button"
                  onClick={() => onSaveSysNestUsage(null)}
                  className="rounded-lg border border-red-500/30 px-4 py-2 text-xs font-semibold text-red-300"
                >
                  Déconnecter SysNest
                </button>
              )}
            </div>
          </form>
        </section>
      ) : (
        <>
      {/* Section 0: Automatic Updates */}
      <section className="rounded-2xl border border-amber-500/25 bg-[#12151C] p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-white">
              <RefreshCw className={`w-4 h-4 text-amber-400 ${checkingOta ? 'animate-spin' : ''}`} />
              <span>Mises à jour de l’application</span>
              <span className="font-mono-tabular text-xs font-medium text-amber-300">
                · v{githubUpdateInfo?.currentVersion || otaState.syncedVersion || '1.2.0'}
                {githubUpdateInfo?.apkVersionCode ? ` (APK b${githubUpdateInfo.apkVersionCode})` : ''}
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              {githubUpdateInfo?.updateAvailable && githubUpdateInfo.latestRelease
                ? `Nouvelle version disponible sur GitHub : ${githubUpdateInfo.latestRelease.tagName}.`
                : githubUpdateInfo?.apkUpdateAvailable && githubUpdateInfo.latestRelease
                ? `Nouvel APK Android disponible (${githubUpdateInfo.latestRelease.tagName}) — installé : b${githubUpdateInfo.apkVersionCode}.`
                : githubUpdateInfo?.latestRelease
                ? `Dernière version GitHub : ${githubUpdateInfo.latestRelease.tagName}.`
                : 'Les mises à jour sont vérifiées automatiquement sur GitHub.'}
            </p>
            {otaFeedback && (
              <p
                className={`text-xs font-medium ${
                  otaFeedback.tone === 'error'
                    ? 'text-red-400'
                    : otaFeedback.tone === 'success'
                    ? 'text-emerald-400'
                    : 'text-amber-300'
                }`}
              >
                {otaFeedback.text}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onApplyUpdate}
              disabled={applyingOta || checkingOta}
              className="min-h-[42px] px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
            >
              {applyingOta || checkingOta ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              <span>
                {applyingOta
                  ? 'Installation en cours...'
                  : checkingOta && !githubUpdateInfo?.updateAvailable && !githubUpdateInfo?.apkUpdateAvailable
                  ? 'Vérification...'
                  : githubUpdateInfo?.updateAvailable && githubUpdateInfo.latestRelease
                  ? `Mettre à jour (${githubUpdateInfo.latestRelease.tagName})`
                  : githubUpdateInfo?.apkUpdateAvailable && githubUpdateInfo.latestRelease
                  ? `Installer l’APK (${githubUpdateInfo.latestRelease.tagName})`
                  : 'Vérifier les mises à jour'}
              </span>
            </button>
          </div>
        </div>

        {(githubUpdateInfo?.apkUpdateAvailable && githubUpdateInfo.latestRelease?.apkAsset) ||
        githubUpdateInfo?.latestRelease?.exeAsset ? (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/6 text-xs">
            {githubUpdateInfo?.apkUpdateAvailable && githubUpdateInfo.latestRelease?.apkAsset && (
              <button
                type="button"
                onClick={onInstallApk || onApplyUpdate}
                disabled={applyingOta}
                className="px-3.5 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 transition-colors"
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span>
                  Télécharger et installer l’APK ({githubUpdateInfo.latestRelease.tagName})
                </span>
              </button>
            )}
            {githubUpdateInfo?.latestRelease?.exeAsset && (
              <a
                href={githubUpdateInfo.latestRelease.exeAsset.url}
                target="_blank"
                rel="noreferrer"
                className="hidden lg:inline-flex px-3 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 font-medium items-center gap-1.5"
              >
                <Monitor className="w-3.5 h-3.5" />
                <span>Installer Windows (.exe)</span>
              </a>
            )}
          </div>
        ) : null}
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
            description="Titres likés, Hors ligne, Serveurs et Égaliseur"
            checked={homeSettings.showQuickTiles}
            onToggle={() => toggleHome('showQuickTiles')}
          />
          <ToggleRow
            label="Musiques jouées récemment"
            description="Afficher l’historique de vos dernières lectures"
            checked={homeSettings.showRecentlyPlayed}
            onToggle={() => toggleHome('showRecentlyPlayed')}
          />
          <ToggleRow
            label="Ajoutées récemment"
            description="Afficher les pistes récemment ajoutées sur vos serveurs"
            checked={homeSettings.showRecentlyAdded}
            onToggle={() => toggleHome('showRecentlyAdded')}
          />
          <ToggleRow
            label="Artistes à redécouvrir"
            description="Suggérer des artistes aléatoires de votre bibliothèque sur l’accueil"
            checked={homeSettings.showDiscoverArtists !== false}
            onToggle={() =>
              onChangeHomeSettings({
                ...homeSettings,
                showDiscoverArtists: homeSettings.showDiscoverArtists === false,
              })
            }
          />
          <ToggleRow
            label="Genres"
            description="Afficher les genres musicaux de votre bibliothèque sur l’accueil"
            checked={homeSettings.showGenres !== false}
            onToggle={() =>
              onChangeHomeSettings({
                ...homeSettings,
                showGenres: homeSettings.showGenres === false,
              })
            }
          />
          <ToggleRow
            label="Playlists"
            description="Afficher vos playlists locales et synchronisées"
            checked={homeSettings.showPlaylists}
            onToggle={() => toggleHome('showPlaylists')}
          />
          <ToggleRow
            label="Sources"
            description="Afficher vos sources et bibliothèques serveurs connectées"
            checked={homeSettings.showServers}
            onToggle={() => toggleHome('showServers')}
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
                      ? 'bg-amber-500 text-zinc-950 font-semibold'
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
        </>
      )}
    </div>
  );
});
