import { memo, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  HardDrive,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  AudioBitrate,
  AudioQualityFormat,
  OfflineTransferProgress,
  Playlist,
  ServerConnection,
  ServerProviderId,
  Track,
} from '../types/audio';
import { formatFileSize, formatSourceLabel } from '../utils/formatters';

export type ServerRemoveMode = 'purge_all' | 'clear_media_only' | 'disconnect_keep_offline';

interface ServersViewProps {
  servers: ServerConnection[];
  tracks: Track[];
  playlists: Playlist[];
  offlineTracks: Track[];
  offlineTotalBytes: number;
  preferredFormat: AudioQualityFormat;
  preferredBitrate: AudioBitrate;
  syncingServerIds: Record<string, boolean>;
  onChangeQuality: (format: AudioQualityFormat, bitrate: AudioBitrate) => void;
  onOpenAddProvider: (provider?: ServerProviderId) => void;
  onOpenPlaylistTransfer: (tab?: 'push' | 'export' | 'import') => void;
  onResyncServer: (serverId: string) => Promise<{
    ok: boolean;
    needsReconnect?: boolean;
    serverName?: string;
    addedCount?: number;
    updatedCount?: number;
    artworkClearedCount?: number;
    modifiedAudioCount?: number;
    totalCount?: number;
    error?: string;
  }>;
  onRefreshServerMetadata?: (serverId: string) => Promise<{
    ok: boolean;
    needsReconnect?: boolean;
    serverName?: string;
    addedCount?: number;
    updatedCount?: number;
    artworkClearedCount?: number;
    modifiedAudioCount?: number;
    totalCount?: number;
    error?: string;
  }>;
  onRemoveServer: (serverId: string, mode?: ServerRemoveMode) => void;
  onBatchDownloadOffline: (trackIds: string[]) => void;
  onCancelBatchDownload?: () => void;
  offlineTransferProgress?: OfflineTransferProgress;
  onDownloadServerOffline: (serverId: string) => void;
  onClearOfflineCache: () => void;
}

export const ServersView = memo(function ServersView({
  servers,
  tracks,
  playlists,
  offlineTracks,
  offlineTotalBytes,
  preferredFormat,
  preferredBitrate,
  syncingServerIds,
  onChangeQuality,
  onOpenAddProvider,
  onOpenPlaylistTransfer,
  onResyncServer,
  onRefreshServerMetadata,
  onRemoveServer,
  onBatchDownloadOffline,
  onCancelBatchDownload,
  offlineTransferProgress,
  onDownloadServerOffline,
  onClearOfflineCache,
}: ServersViewProps) {
  const [confirmServerId, setConfirmServerId] = useState<string | null>(null);
  const [refreshingMetaIds, setRefreshingMetaIds] = useState<Record<string, boolean>>({});
  const [syncFeedback, setSyncFeedback] = useState<Record<string, { ok: boolean; text: string }>>({});

  const uncachedTrackIds = useMemo(
    () => tracks.filter((t) => !t.isLive && !t.isOffline).map((t) => t.id),
    [tracks]
  );
  const hasCacheableTracks = useMemo(() => tracks.some((t) => !t.isLive), [tracks]);

  const serverStatsMap = useMemo(() => {
    const map: Record<
      string,
      {
        trackCount: number;
        playlistCount: number;
        cachedAudio: number;
        cachedLyrics: number;
        cachedArtwork: number;
        cachedBytes: number;
      }
    > = {};

    for (const srv of servers) {
      const otherSameProvider = servers.some(
        (other) => other.id !== srv.id && other.provider === srv.provider
      );
      const srvPlaylists = playlists.filter(
        (p) =>
          p.serverId === srv.id ||
          (!otherSameProvider && !p.serverId && p.sourceProvider === srv.provider)
      );
      const srvPlaylistTrackIds = new Set(srvPlaylists.flatMap((p) => p.trackIds));
      const srvTracks = tracks.filter(
        (t) =>
          t.serverId === srv.id ||
          srvPlaylistTrackIds.has(t.id) ||
          (!otherSameProvider && !t.serverId && t.sourceType === srv.provider)
      );

      let cachedAudio = 0;
      let cachedLyrics = 0;
      let cachedArtwork = 0;
      let cachedBytes = 0;
      for (const tr of srvTracks) {
        if (tr.isOffline) {
          cachedAudio++;
          cachedBytes += tr.offlineSizeBytes || tr.fileSize || 0;
        }
        if (tr.hasCachedLyrics) cachedLyrics++;
        if (tr.hasCachedArtwork) cachedArtwork++;
      }

      map[srv.id] = {
        trackCount: srvTracks.length,
        playlistCount: srvPlaylists.length,
        cachedAudio,
        cachedLyrics,
        cachedArtwork,
        cachedBytes,
      };
    }

    return map;
  }, [servers, playlists, tracks]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
            Serveurs & Hors ligne
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Connectez Plex, Kodi et Amazon Music via le navigateur pour synchroniser vos playlists dans les deux sens et écouter hors connexion.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => onOpenPlaylistTransfer('push')}
            className="min-h-[42px] px-4 py-2.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-white font-semibold text-xs sm:text-sm flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
          >
            <Upload className="w-4 h-4 text-amber-400" />
            <span>Sync / Exporter Playlist</span>
          </button>

          <button
            onClick={() => onOpenAddProvider()}
            className="min-h-[42px] px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-sm flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
            <span>Ajouter un fournisseur</span>
          </button>
        </div>
      </div>

      {/* Audio Quality & Offline Cache Summary */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-white/8 bg-[#12151C] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="text-sm font-semibold text-white">
              Format & Débit par défaut
            </div>
            <span className="font-mono-tabular text-xs font-semibold text-amber-400">
              {preferredFormat.toUpperCase()} · {preferredBitrate} kbps
            </span>
          </div>
          <p className="text-xs text-zinc-400">
            Appliqué aux synchronisations serveurs, flux URL et téléchargements hors ligne.
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {(['mp3', 'wav', 'mp4'] as AudioQualityFormat[]).map((fmt) => (
              <button
                key={fmt}
                onClick={() => onChangeQuality(fmt, preferredBitrate)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  preferredFormat === fmt
                    ? 'bg-amber-500 text-zinc-950'
                    : 'bg-white/[0.06] text-zinc-300 hover:bg-white/10'
                }`}
              >
                {fmt.toUpperCase()}
              </button>
            ))}
            {([320, 256, 192] as AudioBitrate[]).map((rate) => (
              <button
                key={rate}
                onClick={() => onChangeQuality(preferredFormat, rate)}
                className={`px-3 py-1.5 rounded-lg font-mono-tabular text-xs font-medium transition-colors ${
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

        <div className="rounded-2xl border border-white/8 bg-[#12151C] p-5 flex flex-col justify-between gap-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <HardDrive className="w-4 h-4 text-emerald-400" />
                <span>Stockage Hors Ligne (IndexedDB)</span>
              </div>
              <p className="text-xs text-zinc-400 mt-1">
                {offlineTracks.length} titre{offlineTracks.length > 1 ? 's' : ''} en cache local
                {offlineTotalBytes > 0 ? ` · ${formatFileSize(offlineTotalBytes)}` : ''}
              </p>
            </div>
            <span className="font-mono-tabular text-2xl font-bold text-white">
              {offlineTracks.length}
            </span>
          </div>

          {offlineTransferProgress?.active && (
            <div className="rounded-xl bg-white/[0.04] border border-amber-500/25 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <Loader2 className="w-3.5 h-3.5 text-amber-400 animate-spin shrink-0" />
                  <span className="font-semibold text-white truncate">
                    {offlineTransferProgress.retrying
                      ? 'Reprise automatique des échecs...'
                      : offlineTransferProgress.currentTitle || 'Téléchargement en cours...'}
                  </span>
                </div>
                <span className="font-mono-tabular text-amber-300 shrink-0">
                  {offlineTransferProgress.completed}/{offlineTransferProgress.total} (
                  {offlineTransferProgress.total > 0
                    ? Math.min(
                        100,
                        Math.round(
                          (offlineTransferProgress.completed / offlineTransferProgress.total) * 100
                        )
                      )
                    : 0}
                  %)
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-amber-400 transition-all duration-300"
                  style={{
                    width: `${
                      offlineTransferProgress.total > 0
                        ? Math.min(
                            100,
                            Math.round(
                              (offlineTransferProgress.completed / offlineTransferProgress.total) *
                                100
                            )
                          )
                        : 0
                    }%`,
                  }}
                />
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                <span className="font-mono-tabular truncate">
                  {offlineTransferProgress.bytesPerSec > 0
                    ? `${formatFileSize(offlineTransferProgress.bytesPerSec)}/s`
                    : 'Calcul...'}
                  {offlineTransferProgress.etaSeconds !== null
                    ? ` · ~${
                        offlineTransferProgress.etaSeconds >= 60
                          ? `${Math.floor(offlineTransferProgress.etaSeconds / 60)} min ${
                              offlineTransferProgress.etaSeconds % 60
                            } s`
                          : `${offlineTransferProgress.etaSeconds} s`
                      }`
                    : ''}
                  {offlineTransferProgress.failed > 0
                    ? ` · ${offlineTransferProgress.failed} échec(s)`
                    : ''}
                </span>
                {onCancelBatchDownload && (
                  <button
                    type="button"
                    onClick={onCancelBatchDownload}
                    className="text-red-400 hover:text-red-300 font-semibold shrink-0"
                  >
                    Arrêter
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/6">
            {uncachedTrackIds.length > 0 ? (
              <button
                onClick={() => void onBatchDownloadOffline(uncachedTrackIds)}
                className="text-xs font-medium text-amber-400 hover:text-amber-300 flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>
                  {offlineTransferProgress?.active
                    ? `Transfert en cours (${uncachedTrackIds.length} restants)`
                    : `Tout mettre hors ligne (${uncachedTrackIds.length})`}
                </span>
              </button>
            ) : hasCacheableTracks ? (
              <span className="text-xs font-medium text-emerald-400 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Tous les titres sont en cache</span>
              </span>
            ) : (
              <span className="text-xs text-zinc-500">Aucun média à mettre en cache</span>
            )}
            {offlineTracks.length > 0 && (
              <button
                onClick={() => void onClearOfflineCache()}
                className="text-xs font-medium text-zinc-400 hover:text-red-400 shrink-0"
              >
                Vider le cache
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Active Connected Servers */}
      <section className="space-y-3">
        <h2 className="font-display text-base font-bold text-white">
          Serveurs synchronisés ({servers.length})
        </h2>

        {servers.length === 0 ? (
          <div className="rounded-2xl border border-white/8 bg-[#12151C] p-8 text-center">
            <p className="text-sm font-medium text-zinc-200">
              Aucun serveur connecté pour le moment
            </p>
            <p className="text-xs text-zinc-400 mt-1 max-w-md mx-auto">
              Cliquez sur « Ajouter un fournisseur » pour connecter Plex via navigateur, Kodi (19+) ou Amazon Music.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {servers.map((srv) => {
              const stats = serverStatsMap[srv.id];
              const isConfirming = confirmServerId === srv.id;
              const isSyncing = Boolean(syncingServerIds[srv.id]);
              const isRefreshingMeta = Boolean(refreshingMetaIds[srv.id]);
              const liveTracks = stats?.trackCount ?? srv.trackCount;
              const livePlaylists = stats?.playlistCount ?? srv.playlistCount;
              const allCached = Boolean(liveTracks > 0 && stats && stats.cachedAudio >= liveTracks);
              const hasAnyCache = Boolean(
                stats && (stats.cachedAudio > 0 || stats.cachedLyrics > 0 || stats.cachedArtwork > 0)
              );

              return (
                <div
                  key={srv.id}
                  className="rounded-2xl border border-white/8 bg-[#12151C] p-4 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <CheckCircle2
                          className={`w-4 h-4 shrink-0 ${
                            srv.status === 'error' ? 'text-red-400' : 'text-emerald-400'
                          }`}
                        />
                        <span className="font-semibold text-sm text-white truncate">
                          {srv.name}
                        </span>
                        <span className="text-xs text-zinc-400">
                          · {formatSourceLabel(srv.provider)}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/25 font-mono-tabular text-[11px] font-semibold text-amber-300">
                          {liveTracks} média{liveTracks > 1 ? 's' : ''}
                        </span>
                      </div>
                      <div className="text-xs text-zinc-400 truncate">
                        {srv.serverUrl} · {livePlaylists} playlist{livePlaylists > 1 ? 's' : ''} ·{' '}
                        {srv.preferredFormat.toUpperCase()} {srv.preferredBitrate} kbps
                      </div>
                      {hasAnyCache && stats ? (
                        <div className="text-[11px] text-emerald-400/90">
                          Cache local : {stats.cachedAudio}/{liveTracks} audio
                          {stats.cachedBytes > 0 ? ` (${formatFileSize(stats.cachedBytes)})` : ''} ·{' '}
                          {stats.cachedLyrics} paroles · {stats.cachedArtwork} pochettes
                        </div>
                      ) : (
                        <div className="text-[11px] text-zinc-500">
                          Cache local : 0 média en hors ligne
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        onClick={() => {
                          setSyncFeedback((prev) => {
                            const next = { ...prev };
                            delete next[srv.id];
                            return next;
                          });
                          void onResyncServer(srv.id).then((res) => {
                            if (res?.needsReconnect) {
                              onOpenAddProvider(srv.provider);
                              return;
                            }
                            const text = res.ok
                              ? (res.addedCount ?? 0) > 0
                                ? `+${res.addedCount} nouveau(x) titre(s) ajouté(s) (${res.totalCount ?? 0} au total).`
                                : `Catalogue à jour (${res.totalCount ?? 0} titre(s) retourné(s)).`
                              : res.error || 'Échec de synchronisation.';
                            setSyncFeedback((prev) => ({
                              ...prev,
                              [srv.id]: { ok: res.ok, text },
                            }));
                          });
                        }}
                        disabled={isSyncing || isRefreshingMeta}
                        className="px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-60"
                      >
                        {isSyncing && !isRefreshingMeta ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" />
                        )}
                        <span>{isSyncing && !isRefreshingMeta ? 'Mise à jour...' : 'Mettre à jour'}</span>
                      </button>

                      {srv.provider === 'playon' && onRefreshServerMetadata && (
                        <button
                          onClick={() => {
                            setSyncFeedback((prev) => {
                              const next = { ...prev };
                              delete next[srv.id];
                              return next;
                            });
                            setRefreshingMetaIds((prev) => ({ ...prev, [srv.id]: true }));
                            void onRefreshServerMetadata(srv.id)
                              .then((res) => {
                                if (res?.needsReconnect) {
                                  onOpenAddProvider(srv.provider);
                                  return;
                                }
                                const parts: string[] = [];
                                if (res.ok) {
                                  parts.push(`${res.totalCount ?? 0} titre(s) vérifié(s)`);
                                  if ((res.updatedCount ?? 0) > 0) {
                                    parts.push(`${res.updatedCount} modifié(s)`);
                                  }
                                  if ((res.artworkClearedCount ?? 0) > 0) {
                                    parts.push(`${res.artworkClearedCount} pochette(s) rechargée(s)`);
                                  }
                                  if ((res.modifiedAudioCount ?? 0) > 0) {
                                    parts.push(`${res.modifiedAudioCount} audio remis en file`);
                                  }
                                }
                                const text = res.ok
                                  ? `Métadonnées actualisées : ${parts.join(' · ')}.`
                                  : res.error || 'Échec de l’actualisation des métadonnées.';
                                setSyncFeedback((prev) => ({
                                  ...prev,
                                  [srv.id]: { ok: res.ok, text },
                                }));
                              })
                              .finally(() => {
                                setRefreshingMetaIds((prev) => {
                                  const next = { ...prev };
                                  delete next[srv.id];
                                  return next;
                                });
                              });
                          }}
                          disabled={isSyncing || isRefreshingMeta}
                          title="Recharger les titres, artistes, albums, genres, paroles, pochettes et fichiers modifiés depuis PlayOn"
                          className="px-3 py-2 rounded-xl bg-white/8 hover:bg-white/14 border border-white/10 text-zinc-100 text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-60"
                        >
                          {isRefreshingMeta ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                          ) : (
                            <RotateCcw className="w-3.5 h-3.5 text-amber-400" />
                          )}
                          <span>
                            {isRefreshingMeta ? 'Actualisation...' : 'Actualiser métadonnées'}
                          </span>
                        </button>
                      )}

                      {liveTracks > 0 && (
                        <button
                          onClick={() => void onDownloadServerOffline(srv.id)}
                          className={`px-3 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 transition-colors ${
                            allCached
                              ? 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20'
                              : 'bg-white/8 hover:bg-white/14 text-zinc-100'
                          }`}
                        >
                          <Download
                            className={`w-3.5 h-3.5 ${
                              allCached ? 'text-emerald-400' : 'text-amber-400'
                            }`}
                          />
                          <span>{allCached ? 'Tout hors ligne' : 'Mettre hors ligne'}</span>
                        </button>
                      )}

                      <button
                        onClick={() =>
                          setConfirmServerId((prev) => (prev === srv.id ? null : srv.id))
                        }
                        aria-label={`Options de suppression ${srv.name}`}
                        className={`px-3 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 transition-colors ${
                          isConfirming
                            ? 'bg-red-500/20 text-red-300 border border-red-500/40'
                            : 'text-zinc-300 bg-white/[0.06] hover:text-red-300 hover:bg-red-500/15'
                        }`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Effacer / Gérer</span>
                      </button>
                    </div>
                  </div>

                  {syncFeedback[srv.id] && (
                    <div
                      className={`rounded-xl px-3 py-2 text-xs border ${
                        syncFeedback[srv.id].ok
                          ? 'border-emerald-500/25 bg-emerald-500/[0.07] text-emerald-200'
                          : 'border-red-500/25 bg-red-500/[0.07] text-red-200'
                      }`}
                    >
                      {syncFeedback[srv.id].text}
                    </div>
                  )}

                  {isConfirming && (
                    <div className="rounded-xl border border-red-500/25 bg-red-500/[0.07] p-3.5 space-y-3">
                      <div className="flex items-start gap-2 text-xs text-zinc-200">
                        <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                        <div>
                          <div className="font-semibold text-white">
                            Effacer les médias et le cache pour « {srv.name} »
                          </div>
                          <p className="text-zinc-400 mt-0.5">
                            Effacer le cache ou les médias supprime également les playlists et écoutes de ce serveur sur l’Accueil et ses titres dans la Bibliothèque.
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          onClick={() => {
                            onRemoveServer(srv.id, 'purge_all');
                            setConfirmServerId(null);
                          }}
                          className="px-3 py-2 rounded-xl bg-red-500 hover:bg-red-400 text-white text-xs font-semibold transition-colors"
                        >
                          Tout effacer (serveur + Accueil + Biblio + cache)
                        </button>
                        <button
                          onClick={() => {
                            onRemoveServer(srv.id, 'clear_media_only');
                            setConfirmServerId(null);
                          }}
                          className="px-3 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/30 text-amber-200 text-xs font-semibold transition-colors"
                        >
                          Effacer cache & médias (Accueil + Biblio)
                        </button>
                        <button
                          onClick={() => {
                            onRemoveServer(srv.id, 'disconnect_keep_offline');
                            setConfirmServerId(null);
                          }}
                          className="px-3 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-zinc-200 text-xs font-medium transition-colors"
                        >
                          Déconnecter (garder hors ligne)
                        </button>
                        <button
                          onClick={() => setConfirmServerId(null)}
                          className="px-3 py-2 rounded-xl text-zinc-400 hover:text-white text-xs font-medium transition-colors ml-auto"
                        >
                          Annuler
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
});

