import { memo, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  HardDrive,
  Plus,
  Server,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  AudioBitrate,
  AudioQualityFormat,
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
  onChangeQuality: (format: AudioQualityFormat, bitrate: AudioBitrate) => void;
  onOpenAddProvider: (provider?: ServerProviderId) => void;
  onOpenPlaylistTransfer: (tab?: 'push' | 'export' | 'import') => void;
  onRemoveServer: (serverId: string, mode?: ServerRemoveMode) => void;
  onDownloadPlaylistOffline: (playlistId: string) => void;
  onClearOfflineCache: () => void;
  onImportFiles: (files: FileList | File[]) => Promise<void>;
}

export const ServersView = memo(function ServersView({
  servers,
  tracks,
  playlists,
  offlineTracks,
  offlineTotalBytes,
  preferredFormat,
  preferredBitrate,
  onChangeQuality,
  onOpenAddProvider,
  onOpenPlaylistTransfer,
  onRemoveServer,
  onDownloadPlaylistOffline,
  onClearOfflineCache,
}: ServersViewProps) {
  const [confirmServerId, setConfirmServerId] = useState<string | null>(null);

  const countsBySource = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const t of tracks) {
      counts[t.sourceType] = (counts[t.sourceType] || 0) + 1;
    }
    return counts;
  }, [tracks]);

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
      const srvPlaylists = playlists.filter((p) => p.serverId === srv.id);
      const srvPlaylistTrackIds = new Set(srvPlaylists.flatMap((p) => p.trackIds));
      const srvTracks = tracks.filter(
        (t) =>
          t.serverId === srv.id ||
          (!t.serverId && t.sourceType === srv.provider && srvPlaylistTrackIds.has(t.id))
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
  const quickConnectors: {
    id: ServerProviderId;
    title: string;
    desc: string;
    accent: string;
  }[] = [
    {
      id: 'plex',
      title: 'Plex Media Server',
      desc: 'Connexion navigateur app.plex.tv · synchro playlists & lecture 320k',
      accent: 'text-[#E5A00D]',
    },
    {
      id: 'kodi',
      title: 'Kodi (19+)',
      desc: 'Serveur JSON-RPC · bibliothèque audio & mise hors ligne',
      accent: 'text-[#17B2E7]',
    },
    {
      id: 'amazon',
      title: 'Amazon Music',
      desc: 'Connexion navigateur Amazon · import playlist & serveur Bridge',
      accent: 'text-[#00A8E1]',
    },
    {
      id: 'local',
      title: 'Appareil local',
      desc: 'Importer MP3, WAV, MP4, M4A, FLAC directement hors ligne',
      accent: 'text-amber-400',
    },
  ];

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
                    ? 'bg-white text-zinc-950'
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

          <div className="flex items-center justify-between pt-2 border-t border-white/6">
            <button
              onClick={() => {
                if (playlists[0]) void onDownloadPlaylistOffline(playlists[0].id);
              }}
              className="text-xs font-medium text-amber-400 hover:text-amber-300 flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Télécharger la 1ère playlist</span>
            </button>
            {offlineTracks.length > 0 && (
              <button
                onClick={() => void onClearOfflineCache()}
                className="text-xs font-medium text-zinc-400 hover:text-red-400"
              >
                Vider le cache
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Quick Connect Cards */}
      <section className="space-y-3">
        <h2 className="font-display text-base font-bold text-white">
          Fournisseurs principaux
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {quickConnectors.map((item) => {
            const count = countsBySource[item.id] || 0;
            return (
              <button
                key={item.id}
                onClick={() => onOpenAddProvider(item.id)}
                className="rounded-2xl border border-white/8 bg-[#12151C] hover:bg-[#181C26] p-4 text-left transition-colors flex flex-col justify-between gap-4"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className={`text-sm font-bold ${item.accent}`}>{item.title}</span>
                    {item.id === 'local' ? (
                      <Upload className="w-4 h-4 text-zinc-400" />
                    ) : (
                      <Server className="w-4 h-4 text-zinc-400" />
                    )}
                  </div>
                  <p className="text-xs text-zinc-400 leading-relaxed">{item.desc}</p>
                </div>
                <div className="text-xs font-medium text-zinc-200 flex items-center justify-between pt-2 border-t border-white/6">
                  <span className="font-mono-tabular text-zinc-400">
                    {count} titre{count > 1 ? 's' : ''}
                  </span>
                  <span className="text-amber-400">Connecter →</span>
                </div>
              </button>
            );
          })}
        </div>
      </section>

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
          <div className="space-y-2.5">
            {servers.map((srv) => {
              const srvPlaylists = playlists.filter((p) => p.serverId === srv.id);
              const stats = serverStatsMap[srv.id];
              const isConfirming = confirmServerId === srv.id;
              const liveTracks = stats?.trackCount ?? srv.trackCount;
              const livePlaylists = stats?.playlistCount ?? srv.playlistCount;
              const hasAnyCache = Boolean(
                stats && (stats.cachedAudio > 0 || stats.cachedLyrics > 0 || stats.cachedArtwork > 0)
              );

              return (
                <div
                  key={srv.id}
                  className="rounded-2xl border border-white/8 bg-[#12151C] p-4 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                        <span className="font-semibold text-sm text-white truncate">
                          {srv.name}
                        </span>
                        <span className="text-xs text-zinc-400">
                          · {formatSourceLabel(srv.provider)}
                        </span>
                      </div>
                      <div className="text-xs text-zinc-400 truncate">
                        {srv.serverUrl} · {livePlaylists} playlist(s) · {liveTracks} titre(s) ·{' '}
                        {srv.preferredFormat.toUpperCase()} {srv.preferredBitrate} kbps
                      </div>
                      {hasAnyCache && stats && (
                        <div className="text-[11px] text-emerald-400/90">
                          Cache local : {stats.cachedAudio} audio
                          {stats.cachedBytes > 0 ? ` (${formatFileSize(stats.cachedBytes)})` : ''} ·{' '}
                          {stats.cachedLyrics} paroles · {stats.cachedArtwork} pochettes
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {srvPlaylists[0] && (
                        <button
                          onClick={() => void onDownloadPlaylistOffline(srvPlaylists[0].id)}
                          className="px-3 py-2 rounded-xl bg-white/8 hover:bg-white/14 text-xs font-medium text-zinc-100 flex items-center gap-1.5"
                        >
                          <Download className="w-3.5 h-3.5 text-amber-400" />
                          <span>Mettre hors ligne</span>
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

                  {isConfirming && (
                    <div className="rounded-xl border border-red-500/25 bg-red-500/[0.07] p-3.5 space-y-3">
                      <div className="flex items-start gap-2 text-xs text-zinc-200">
                        <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                        <div>
                          <div className="font-semibold text-white">
                            Effacer les médias et le cache pour « {srv.name} »
                          </div>
                          <p className="text-zinc-400 mt-0.5">
                            Choisissez si vous souhaitez supprimer le serveur et tous ses titres/caches (audio, paroles et pochettes) ou conserver vos titres hors ligne.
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
                          Tout effacer (serveur + médias + cache)
                        </button>
                        <button
                          onClick={() => {
                            onRemoveServer(srv.id, 'clear_media_only');
                            setConfirmServerId(null);
                          }}
                          className="px-3 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/30 text-amber-200 text-xs font-semibold transition-colors"
                        >
                          Effacer médias & cache uniquement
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
