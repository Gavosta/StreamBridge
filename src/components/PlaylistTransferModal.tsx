import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileCode2,
  FileText,
  FolderUp,
  Loader2,
  Server,
  Upload,
  X,
} from 'lucide-react';
import { Playlist, ServerConnection, Track } from '../types/audio';
import { formatSourceLabel } from '../utils/formatters';
import {
  getRecentServerTracks,
  RECENT_SERVER_PLAYLIST_ID,
} from '../utils/recentServerTracks';

interface PlaylistTransferModalProps {
  isOpen: boolean;
  initialTab?: 'push' | 'export' | 'import';
  playlists: Playlist[];
  selectedPlaylistId: string | null;
  tracks: Track[];
  favoriteIds: string[];
  servers: ServerConnection[];
  onClose: () => void;
  onPushToServer: (playlistId: string, serverId: string) => Promise<boolean>;
  onDownloadExport: (playlistId: string, format: 'm3u8' | 'json') => void;
  onImportPlaylistFile: (file: File) => Promise<boolean>;
  onImportPlaylistText: (content: string, name: string) => Promise<boolean>;
  onOpenConnectServer: () => void;
}

export function PlaylistTransferModal({
  isOpen,
  initialTab = 'push',
  playlists,
  selectedPlaylistId,
  tracks,
  favoriteIds,
  servers,
  onClose,
  onPushToServer,
  onDownloadExport,
  onImportPlaylistFile,
  onImportPlaylistText,
  onOpenConnectServer,
}: PlaylistTransferModalProps) {
  const [tab, setTab] = useState<'push' | 'export' | 'import'>(initialTab);
  const [chosenPlaylistId, setChosenPlaylistId] = useState<string>(
    selectedPlaylistId || playlists[0]?.id || 'favorites'
  );
  const [chosenServerId, setChosenServerId] = useState<string>(servers[0]?.id || '');
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const [importName, setImportName] = useState('Ma Playlist Importée');
  const [importText, setImportText] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setTab(initialTab);
      if (selectedPlaylistId) setChosenPlaylistId(selectedPlaylistId);
      if (servers[0]?.id && !chosenServerId) setChosenServerId(servers[0].id);
      setErrorMsg('');
      setStatusMsg('');
    }
  }, [isOpen, initialTab, selectedPlaylistId, servers, chosenServerId]);

  const recentServerTracks = useMemo(() => getRecentServerTracks(tracks), [tracks]);

  if (!isOpen) return null;

  const effectivePlaylistId =
    chosenPlaylistId || selectedPlaylistId || playlists[0]?.id || 'favorites';
  const effectiveServerId = chosenServerId || servers[0]?.id || '';

  const selectablePlaylists = [
    { id: 'favorites', name: `Titres likés (${favoriteIds.length})` },
    ...(recentServerTracks.length > 0 || selectedPlaylistId === RECENT_SERVER_PLAYLIST_ID
      ? [
          {
            id: RECENT_SERVER_PLAYLIST_ID,
            name: `Ajouts récents · Serveur (${recentServerTracks.length})`,
          },
        ]
      : []),
    ...playlists.map((p) => ({
      id: p.id,
      name: `${p.name} (${p.trackIds.length})`,
    })),
  ];

  const handlePush = async () => {
    if (!effectiveServerId) {
      setErrorMsg('Connectez d’abord un serveur Plex, Kodi, Subsonic ou Amazon.');
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const ok = await onPushToServer(effectivePlaylistId, effectiveServerId);
      if (ok) {
        setStatusMsg('Playlist synchronisée vers le serveur avec succès.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur d’envoi vers le serveur.');
    } finally {
      setBusy(false);
    }
  };

  const handleFileChange = async (file: File) => {
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const ok = await onImportPlaylistFile(file);
      if (ok) {
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePasteImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importText.trim()) return;
    setBusy(true);
    setErrorMsg('');
    try {
      const ok = await onImportPlaylistText(importText, importName);
      if (ok) {
        setImportText('');
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  const countForPlaylist = (pid: string) => {
    if (pid === 'favorites') return favoriteIds.length;
    if (pid === RECENT_SERVER_PLAYLIST_ID) return recentServerTracks.length;
    const pl = playlists.find((p) => p.id === pid);
    if (!pl) return 0;
    return pl.trackIds.filter((id) => tracks.some((t) => t.id === id)).length;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Synchroniser, importer et exporter une playlist"
    >
      <div className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-[#141720] border border-white/12 p-5 sm:p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-bold text-white">
            Sync & Transfert de Playlist
          </h2>
          <button
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[36px] min-h-[36px] rounded-xl flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-black/30 border border-white/8">
          <button
            onClick={() => {
              setTab('push');
              setErrorMsg('');
              setStatusMsg('');
            }}
            className={`py-2 rounded-lg text-xs font-semibold transition-colors ${
              tab === 'push' ? 'bg-amber-500 text-zinc-950' : 'text-zinc-300 hover:text-white'
            }`}
          >
            Vers Serveur
          </button>
          <button
            onClick={() => {
              setTab('export');
              setErrorMsg('');
              setStatusMsg('');
            }}
            className={`py-2 rounded-lg text-xs font-semibold transition-colors ${
              tab === 'export' ? 'bg-amber-500 text-zinc-950' : 'text-zinc-300 hover:text-white'
            }`}
          >
            Exporter Fichier
          </button>
          <button
            onClick={() => {
              setTab('import');
              setErrorMsg('');
              setStatusMsg('');
            }}
            className={`py-2 rounded-lg text-xs font-semibold transition-colors ${
              tab === 'import' ? 'bg-amber-500 text-zinc-950' : 'text-zinc-300 hover:text-white'
            }`}
          >
            Importer
          </button>
        </div>

        {statusMsg && (
          <div className="px-3.5 py-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{statusMsg}</span>
          </div>
        )}

        {errorMsg && (
          <div className="px-3.5 py-2.5 rounded-xl bg-red-500/15 border border-red-500/30 text-xs text-red-200">
            {errorMsg}
          </div>
        )}

        {/* TAB 1: Push Playlist TO Server (Plex / Kodi / Subsonic / Amazon) */}
        {tab === 'push' && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-400">
                Playlist à synchroniser vers le fournisseur
              </label>
              <select
                value={effectivePlaylistId}
                onChange={(e) => setChosenPlaylistId(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#0D1017] border border-white/12 text-sm text-white focus:outline-none focus:border-amber-500"
              >
                {selectablePlaylists.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            {servers.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/15 bg-black/20 p-5 text-center space-y-2.5">
                <Server className="w-6 h-6 text-amber-400 mx-auto" />
                <p className="text-xs text-zinc-300">
                  Aucun serveur connecté (Plex, Kodi, Subsonic ou Amazon Music Bridge).
                </p>
                <button
                  onClick={() => {
                    onClose();
                    onOpenConnectServer();
                  }}
                  className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-xs"
                >
                  Connecter un serveur
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-400">
                    Serveur cible
                  </label>
                  <select
                    value={effectiveServerId}
                    onChange={(e) => setChosenServerId(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#0D1017] border border-white/12 text-sm text-white focus:outline-none focus:border-amber-500"
                  >
                    {servers.map((srv) => (
                      <option key={srv.id} value={srv.id}>
                        {srv.name} ({formatSourceLabel(srv.provider)})
                      </option>
                    ))}
                  </select>
                </div>

                <p className="text-xs text-zinc-400 leading-relaxed">
                  Envoie les {countForPlaylist(effectivePlaylistId)} morceau(x) vers votre serveur (création de playlist Plex / Subsonic, file Kodi JSON-RPC ou Bridge Amazon).
                </p>

                <button
                  onClick={() => void handlePush()}
                  disabled={busy}
                  className="w-full py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-sm flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {busy ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Upload className="w-4 h-4" />
                  )}
                  <span>Envoyer vers le serveur</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* TAB 2: Export Playlist as .M3U8 or .JSON */}
        {tab === 'export' && (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-400">
                Choisir la playlist à exporter
              </label>
              <select
                value={effectivePlaylistId}
                onChange={(e) => setChosenPlaylistId(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#0D1017] border border-white/12 text-sm text-white focus:outline-none focus:border-amber-500"
              >
                {selectablePlaylists.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                onClick={() => onDownloadExport(effectivePlaylistId, 'm3u8')}
                className="rounded-xl border border-white/12 bg-white/[0.04] hover:bg-white/[0.09] p-4 text-left space-y-1.5 transition-colors"
              >
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <FileText className="w-4 h-4 text-amber-400" />
                  <span>Exporter en .M3U8</span>
                </div>
                <p className="text-xs text-zinc-400">
                  Format universel compatible Plex, Kodi, VLC et lecteurs externes.
                </p>
              </button>

              <button
                onClick={() => onDownloadExport(effectivePlaylistId, 'json')}
                className="rounded-xl border border-white/12 bg-white/[0.04] hover:bg-white/[0.09] p-4 text-left space-y-1.5 transition-colors"
              >
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <FileCode2 className="w-4 h-4 text-emerald-400" />
                  <span>Exporter en .JSON</span>
                </div>
                <p className="text-xs text-zinc-400">
                  Sauvegarde complète avec métadonnées, année et paroles.
                </p>
              </button>
            </div>
          </div>
        )}

        {/* TAB 3: Import Playlist (.m3u, .m3u8, .pls, .json) */}
        {tab === 'import' && (
          <div className="space-y-4">
            <input
              ref={fileInputRef}
              type="file"
              accept=".m3u,.m3u8,.pls,.json,audio/x-mpegurl,application/json"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  void handleFileChange(file);
                  e.target.value = '';
                }
              }}
              className="hidden"
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full py-4 px-4 rounded-2xl border-2 border-dashed border-white/15 hover:border-amber-500/60 bg-white/[0.03] hover:bg-amber-500/[0.05] flex flex-col items-center justify-center gap-1.5 transition-colors"
            >
              <FolderUp className="w-6 h-6 text-amber-400" />
              <span className="text-sm font-semibold text-white">
                Importer un fichier .M3U / .M3U8 / .PLS / .JSON
              </span>
              <span className="text-xs text-zinc-400">
                Depuis Plex, Kodi, Amazon Bridge ou votre appareil
              </span>
            </button>

            <form onSubmit={(e) => void handlePasteImport(e)} className="space-y-2.5 pt-2 border-t border-white/8">
              <div className="text-xs font-medium text-zinc-300">
                Ou coller directement le contenu M3U / PLS / JSON
              </div>
              <input
                type="text"
                value={importName}
                onChange={(e) => setImportName(e.target.value)}
                placeholder="Nom de la playlist"
                className="w-full px-3.5 py-2 rounded-xl bg-[#0D1017] border border-white/12 text-xs sm:text-sm text-white focus:outline-none focus:border-amber-500"
              />
              <textarea
                rows={4}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder="#EXTM3U&#10;#EXTINF:210,Artiste - Titre&#10;https://..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#0D1017] border border-white/12 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
              />
              <button
                type="submit"
                disabled={busy || !importText.trim()}
                className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-xs flex items-center justify-center gap-1.5 disabled:opacity-40"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Importer la playlist</span>
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
