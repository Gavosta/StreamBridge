import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, TouchEvent as ReactTouchEvent } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Folder,
  FolderOpen,
  Globe,
  KeyRound,
  Link2,
  ListMusic,
  Loader2,
  Music2,
  Radio,
  RefreshCw,
  Smartphone,
  Upload,
  X,
} from 'lucide-react';
import {
  AudioBitrate,
  AudioQualityFormat,
  AudioSourceType,
  ServerConnection,
  ServerProviderId,
} from '../types/audio';
import {
  browsePlexFolder,
  browsePlexOverview,
  createPlexPin,
  fetchPlexResources,
  getAmazonAuthConfig,
  parseM3uPlaylistText,
  PlexBrowseOverview,
  PlexFolderEntry,
  PlexResource,
  pollPlexPin,
  probeBestPlexConnection,
  ServerSyncResult,
  signInPlexWithCredentials,
  syncAmazonBridgeServer,
  syncKodiServer,
  syncPlayOnServer,
  syncPlexServer,
  syncSubsonicServer,
} from '../services/serverSync';

interface AddProviderSheetProps {
  isOpen: boolean;
  initialProvider?: ServerProviderId | null;
  preferredFormat: AudioQualityFormat;
  preferredBitrate: AudioBitrate;
  onClose: () => void;
  onImportFiles: (files: FileList | File[]) => Promise<void>;
  onAddRemoteUrl: (input: {
    url: string;
    title: string;
    artist: string;
    album?: string;
    sourceType: AudioSourceType;
    isLive: boolean;
    genre?: string;
  }) => Promise<unknown>;
  onServerSynced: (connection: ServerConnection, result: ServerSyncResult) => void;
  onJumpToRadio: () => void;
}

function ProviderIcon({ id }: { id: ServerProviderId }) {
  switch (id) {
    case 'local':
      return <Smartphone className="w-5 h-5 text-rose-500" />;
    case 'plex':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none">
          <rect x="2" y="2" width="20" height="20" rx="5" fill="#E5A00D" />
          <path d="M9 7l5 5-5 5h3l5-5-5-5H9z" fill="#18181B" />
        </svg>
      );
    case 'kodi':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none">
          <path
            d="M12 2L2 12l10 10 10-10L12 2zm0 4.5l5.5 5.5-5.5 5.5L6.5 12 12 6.5z"
            fill="#17B2E7"
          />
        </svg>
      );
    case 'amazon':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none">
          <rect x="2" y="2" width="20" height="20" rx="5" fill="#00A8E1" />
          <path
            d="M7 14.5c3.2 2.2 6.8 2.2 10 0M15.5 13.5l2 1-1 2"
            stroke="#fff"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'subsonic':
      return (
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none">
          <ellipse cx="12" cy="14" rx="8" ry="5" fill="#FACC15" />
          <rect x="10" y="7" width="4" height="4" rx="1" fill="#FACC15" />
          <circle cx="9" cy="14" r="1.2" fill="#18181B" />
          <circle cx="13" cy="14" r="1.2" fill="#18181B" />
        </svg>
      );
    case 'url':
      return <Link2 className="w-5 h-5 text-amber-400" />;
    case 'radio':
      return <Radio className="w-5 h-5 text-emerald-400" />;
    case 'playon':
      return <Music2 className="w-5 h-5 text-orange-400" />;
    default:
      return <Globe className="w-5 h-5 text-zinc-300" />;
  }
}

const PROVIDERS: {
  id: ServerProviderId;
  label: string;
  subtitle: string;
}[] = [
  {
    id: 'local',
    label: 'Appareil local',
    subtitle: 'Fichiers MP3, WAV, MP4, M4A, FLAC stockés hors ligne',
  },
  {
    id: 'plex',
    label: 'Plex',
    subtitle: 'Connexion navigateur Plex.tv + synchronisation playlists',
  },
  {
    id: 'kodi',
    label: 'Kodi (19+)',
    subtitle: 'Serveur JSON-RPC + synchronisation bibliothèque audio',
  },
  {
    id: 'amazon',
    label: 'Amazon Music',
    subtitle: 'Connexion navigateur Amazon + import / bridge playlists',
  },
  {
    id: 'subsonic',
    label: '(Open) Subsonic / Navidrome',
    subtitle: 'Serveur musical auto-hébergé compatible Subsonic',
  },
  {
    id: 'playon',
    label: 'PlayOn',
    subtitle: 'Écouter la bibliothèque Musique et synchroniser les playlists PlayOn',
  },
  {
    id: 'url',
    label: 'Flux HTTP / URL (MP3, WAV, MP4)',
    subtitle: 'Lien audio direct 320 kbps ou flux Icecast',
  },
  {
    id: 'radio',
    label: 'Radio Internet en direct',
    subtitle: 'Stations mondiales depuis l’annuaire Radio',
  },
];

export function AddProviderSheet({
  isOpen,
  initialProvider = null,
  preferredFormat,
  preferredBitrate,
  onClose,
  onImportFiles,
  onAddRemoteUrl,
  onServerSynced,
  onJumpToRadio,
}: AddProviderSheetProps) {
  const [selected, setSelected] = useState<ServerProviderId | null>(initialProvider);
  const [format, setFormat] = useState<AudioQualityFormat>(preferredFormat);
  const [bitrate, setBitrate] = useState<AudioBitrate>(preferredBitrate);
  const [connectionMode, setConnectionMode] = useState<'proxy' | 'browser'>('proxy');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const errorBannerRef = useRef<HTMLDivElement | null>(null);
  const [statusMsg, setStatusMsg] = useState('');
  const [authFallbackUrl, setAuthFallbackUrl] = useState<string | null>(null);
  const [sheetDragY, setSheetDragY] = useState(0);
  const [isDraggingSheet, setIsDraggingSheet] = useState(false);
  const topHandleDragRef = useRef<{ active: boolean; startY: number; startAt: number; moved: boolean }>({
    active: false,
    startY: 0,
    startAt: 0,
    moved: false,
  });
  const lateralSwipeRef = useRef<{ active: boolean; startX: number; startY: number }>({
    active: false,
    startX: 0,
    startY: 0,
  });

  useEffect(() => {
    if (errorMsg) {
      errorBannerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [errorMsg]);

  useEffect(() => {
    if (!isOpen) {
      setSheetDragY(0);
      setIsDraggingSheet(false);
    }
  }, [isOpen]);

  // Local file state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);

  // Plex state
  const [plexClientId, setPlexClientId] = useState('');
  const [plexToken, setPlexToken] = useState('');
  const [plexServers, setPlexServers] = useState<PlexResource[]>([]);
  const [plexUrl, setPlexUrl] = useState('');
  const [plexLinkCode, setPlexLinkCode] = useState('');
  const [plexWaitingAuth, setPlexWaitingAuth] = useState(false);
  const [showPlexCredentials, setShowPlexCredentials] = useState(false);
  const [plexLoginInput, setPlexLoginInput] = useState('');
  const [plexPasswordInput, setPlexPasswordInput] = useState('');
  const [plex2faInput, setPlex2faInput] = useState('');
  const [plexNeeds2fa, setPlexNeeds2fa] = useState(false);
  const [copiedKey, setCopiedKey] = useState<'url' | 'code' | null>(null);
  const [plexOverview, setPlexOverview] = useState<PlexBrowseOverview | null>(null);
  const [plexLoadingFolders, setPlexLoadingFolders] = useState(false);
  const [selectedPlexSections, setSelectedPlexSections] = useState<string[]>([]);
  const [selectedPlexFolders, setSelectedPlexFolders] = useState<
    Array<{ key: string; title: string }>
  >([]);
  const [selectedPlexPlaylists, setSelectedPlexPlaylists] = useState<string[]>([]);
  const [importPlexPlaylists, setImportPlexPlaylists] = useState(true);
  const [plexActiveSectionKey, setPlexActiveSectionKey] = useState<string | null>(null);
  const [plexFolderTrail, setPlexFolderTrail] = useState<Array<{ key: string; title: string }>>([]);
  const [plexFolderEntries, setPlexFolderEntries] = useState<PlexFolderEntry[]>([]);
  const plexPollRef = useRef<number | null>(null);
  const plexActivePinRef = useRef<{
    id: number;
    clientId: string;
    code: string;
    startedAt: number;
  } | null>(null);
  const plexPollInFlightRef = useRef(false);

  // Kodi / Subsonic state
  const [kodiUrl, setKodiUrl] = useState('');
  const [kodiUser, setKodiUser] = useState('kodi');
  const [kodiPass, setKodiPass] = useState('');
  const [subUrl, setSubUrl] = useState('');
  const [subUser, setSubUser] = useState('');
  const [subPass, setSubPass] = useState('');
  const [playOnUrl, setPlayOnUrl] = useState('');
  const [playOnToken, setPlayOnToken] = useState('');
  const [showPlayOnToken, setShowPlayOnToken] = useState(false);
  const playOnUrlInputRef = useRef<HTMLInputElement | null>(null);
  const playOnTokenInputRef = useRef<HTMLInputElement | null>(null);

  // Amazon Music state
  const [amazonMode, setAmazonMode] = useState<'browser' | 'bridge' | 'm3u'>('browser');
  const [amazonProfile, setAmazonProfile] = useState('');
  const [amazonBridgeUrl, setAmazonBridgeUrl] = useState('');
  const [amazonBridgeToken, setAmazonBridgeToken] = useState('');
  const [amazonM3uName, setAmazonM3uName] = useState('Ma Playlist Amazon Music');
  const [amazonM3uText, setAmazonM3uText] = useState('');

  // Direct URL state
  const [directUrl, setDirectUrl] = useState('');
  const [directTitle, setDirectTitle] = useState('');
  const [directArtist, setDirectArtist] = useState('');
  const [directIsLive, setDirectIsLive] = useState(false);

  const stopPlexPolling = useCallback(() => {
    if (plexPollRef.current) {
      window.clearInterval(plexPollRef.current);
      plexPollRef.current = null;
    }
    plexActivePinRef.current = null;
    plexPollInFlightRef.current = false;
    setPlexWaitingAuth(false);
  }, []);

  const applyPlexOverview = useCallback((overview: PlexBrowseOverview) => {
    setPlexOverview(overview);
    setSelectedPlexSections(overview.sections.slice(0, 1).map((s) => s.key));
    setSelectedPlexFolders([]);
    const plKeys = overview.playlists.items.map((p) => p.ratingKey);
    setSelectedPlexPlaylists(plKeys);
    setImportPlexPlaylists(plKeys.length > 0);
  }, []);

  const loadPlexOverviewForServer = useCallback(
    async (
      targetUrl: string,
      targetToken: string,
      targetClientId: string,
      targetMode: 'proxy' | 'browser'
    ) => {
      if (!targetUrl.trim() || !targetToken.trim()) return;
      setPlexLoadingFolders(true);
      setPlexFolderTrail([]);
      setPlexFolderEntries([]);
      setPlexActiveSectionKey(null);
      try {
        const overview = await browsePlexOverview({
          serverUrl: targetUrl.trim(),
          authToken: targetToken.trim(),
          clientId: targetClientId || 'streambridge-web',
          connectionMode: targetMode,
        });
        applyPlexOverview(overview);
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Impossible de charger les dossiers de ce serveur Plex.'
        );
      } finally {
        setPlexLoadingFolders(false);
      }
    },
    [applyPlexOverview]
  );

  const openPlexSubfolder = async (
    key: string,
    title: string,
    resetTrail = false,
    sectionKey?: string
  ) => {
    if (!plexUrl.trim() || !plexToken.trim()) return;
    setPlexLoadingFolders(true);
    setErrorMsg('');
    if (sectionKey) setPlexActiveSectionKey(sectionKey);
    try {
      const entries = await browsePlexFolder({
        serverUrl: plexUrl.trim(),
        authToken: plexToken.trim(),
        clientId: plexClientId || 'streambridge-web',
        folderKey: key,
        connectionMode,
      });
      setPlexFolderEntries(entries);
      setPlexFolderTrail((prev) =>
        resetTrail ? [{ key, title }] : [...prev, { key, title }]
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Impossible d’ouvrir ce dossier Plex.'
      );
    } finally {
      setPlexLoadingFolders(false);
    }
  };

  const togglePlexFolderPick = (folder: { key: string; title: string }, forceSelect?: boolean) => {
    setSelectedPlexFolders((prev) => {
      const exists = prev.some((f) => f.key === folder.key);
      const shouldAdd = forceSelect !== undefined ? forceSelect : !exists;
      if (shouldAdd && !exists) {
        if (plexActiveSectionKey) {
          setSelectedPlexSections((secs) => secs.filter((k) => k !== plexActiveSectionKey));
        }
        return [...prev, folder];
      }
      if (!shouldAdd && exists) {
        return prev.filter((f) => f.key !== folder.key);
      }
      return prev;
    });
  };

  const hydratePlexAfterToken = useCallback(
    async (authToken: string, clientId: string) => {
      setPlexToken(authToken);
      setPlexClientId(clientId);
      setPlexLinkCode('');
      setAuthFallbackUrl(null);
      setStatusMsg('Connecté à Plex ! Recherche de vos serveurs...');
      const resources = await fetchPlexResources(authToken, clientId);
      setPlexServers(resources);

      const primary = resources[0];
      if (primary) {
        const srvToken = primary.accessToken || authToken;
        setPlexToken(srvToken);
        setPlexLoadingFolders(true);
        const probed = await probeBestPlexConnection({
          connections: primary.connections,
          authToken: srvToken,
          clientId,
        });
        setPlexLoadingFolders(false);

        if (probed) {
          setPlexUrl(probed.uri);
          setConnectionMode(probed.mode);
          applyPlexOverview(probed.overview);
        } else {
          const firstBest =
            primary.connections.find((c) => !c.local && c.protocol === 'https') ||
            primary.connections.find((c) => c.protocol === 'https') ||
            primary.connections[0];
          if (firstBest) {
            const mode = firstBest.local ? 'browser' : 'proxy';
            setPlexUrl(firstBest.uri);
            setConnectionMode(mode);
            void loadPlexOverviewForServer(firstBest.uri, srvToken, clientId, mode);
          }
        }
      }
      setStatusMsg(
        resources.length > 0
          ? `${resources.length} serveur(s) Plex détecté(s). Choisissez vos dossiers exacts et vos playlists ci-dessous.`
          : 'Compte Plex connecté. Saisissez l’URL de votre serveur Plex ci-dessous.'
      );
    },
    [applyPlexOverview, loadPlexOverviewForServer]
  );

  const checkPlexPinNow = useCallback(async () => {
    const active = plexActivePinRef.current;
    if (!active || plexPollInFlightRef.current) return;

    if (Date.now() - active.startedAt > 5 * 60_000) {
      stopPlexPolling();
      setBusy(false);
      setErrorMsg('Délai d’attente Plex expiré (5 min). Relancez la connexion ou utilisez le code rapide.');
      return;
    }

    plexPollInFlightRef.current = true;
    try {
      const check = await pollPlexPin(active.id, active.clientId, active.code);
      if (check.authorized && check.authToken) {
        stopPlexPolling();
        await hydratePlexAfterToken(check.authToken, active.clientId);
        setBusy(false);
      }
    } catch {
      // Keep polling on transient network errors while user switches apps
    } finally {
      plexPollInFlightRef.current = false;
    }
  }, [hydratePlexAfterToken, stopPlexPolling]);

  useEffect(() => {
    setSelected(initialProvider ?? null);
    setErrorMsg('');
    setStatusMsg('');
    setAuthFallbackUrl(null);
    setPlexLinkCode('');
    stopPlexPolling();
  }, [initialProvider, isOpen, stopPlexPolling]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === 'AMAZON_OAUTH_SUCCESS') {
        if (event.data.connected) {
          setAmazonProfile(event.data.profileName || 'Compte Amazon connecté');
          setStatusMsg('Authentification navigateur Amazon réussie.');
        } else {
          setErrorMsg("L'autorisation Amazon n'a pas abouti.");
        }
      }
    };
    const onReturnToApp = () => {
      if (document.visibilityState !== 'hidden' && plexActivePinRef.current) {
        void checkPlexPinNow();
      }
    };
    window.addEventListener('message', onMessage);
    document.addEventListener('visibilitychange', onReturnToApp);
    window.addEventListener('focus', onReturnToApp);
    return () => {
      window.removeEventListener('message', onMessage);
      document.removeEventListener('visibilitychange', onReturnToApp);
      window.removeEventListener('focus', onReturnToApp);
      stopPlexPolling();
    };
  }, [checkPlexPinNow, stopPlexPolling]);

  if (!isOpen) return null;

  const handleClose = () => {
    stopPlexPolling();
    setSheetDragY(0);
    onClose();
  };

  const resetToProviderList = () => {
    stopPlexPolling();
    setBusy(false);
    setSelected(null);
    setErrorMsg('');
    setStatusMsg('');
    setAuthFallbackUrl(null);
    setPlexLinkCode('');
  };

  const handleHeaderPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('button')) return;
    topHandleDragRef.current = {
      active: true,
      startY: e.clientY,
      startAt: performance.now(),
      moved: false,
    };
    setIsDraggingSheet(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  };

  const handleHeaderPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!topHandleDragRef.current.active) return;
    const dy = e.clientY - topHandleDragRef.current.startY;
    if (Math.abs(dy) > 6) topHandleDragRef.current.moved = true;
    setSheetDragY(dy > 0 ? Math.min(dy, 360) : 0);
  };

  const handleHeaderPointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!topHandleDragRef.current.active) return;
    topHandleDragRef.current.active = false;
    setIsDraggingSheet(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
    const dy = Math.max(0, e.clientY - topHandleDragRef.current.startY);
    const dt = Math.max(1, performance.now() - topHandleDragRef.current.startAt);
    if (dy >= 65 || dy / dt > 0.55) {
      handleClose();
      return;
    }
    setSheetDragY(0);
  };

  const handleSheetTouchStart = (e: ReactTouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
      lateralSwipeRef.current.active = false;
      return;
    }
    const t = e.touches[0];
    lateralSwipeRef.current = {
      active: t.clientX <= 64,
      startX: t.clientX,
      startY: t.clientY,
    };
  };

  const handleSheetTouchEnd = (e: ReactTouchEvent<HTMLDivElement>) => {
    if (!lateralSwipeRef.current.active || e.changedTouches.length === 0) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - lateralSwipeRef.current.startX;
    const dy = t.clientY - lateralSwipeRef.current.startY;
    lateralSwipeRef.current.active = false;
    if (dx > 65 && dx > Math.abs(dy) * 1.35) {
      if (selected) {
        resetToProviderList();
      } else {
        handleClose();
      }
    }
  };

  const isNativeAndroid = () => {
    const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    return (
      Boolean(cap?.isNativePlatform?.()) ||
      document.documentElement.classList.contains('is-android-shell')
    );
  };

  const openExternalAuthUrl = (url: string, name: string, features: string): boolean => {
    if (isNativeAndroid()) {
      // Trigger external system Chrome once via anchor so Capacitor hands off cleanly without double-launching
      try {
        const a = document.createElement('a');
        a.href = url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        return true;
      } catch {
        return false;
      }
    }
    try {
      const popup = window.open(url, name, features);
      if (popup) return true;
    } catch {
      // Ignore popup error and try anchor fallback
    }
    try {
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      return true;
    } catch {
      return false;
    }
  };

  const copyText = async (value: string, key: 'url' | 'code') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Clipboard unsupported
    }
  };

  const startPlexPinFlow = async (mode: 'browser' | 'link_code') => {
    setErrorMsg('');
    setAuthFallbackUrl(null);
    setPlexLinkCode('');
    stopPlexPolling();
    setStatusMsg(
      mode === 'browser'
        ? 'Préparation de la connexion Plex dans Chrome...'
        : 'Génération du code rapide Plex...'
    );
    setBusy(true);
    try {
      const savedClientId =
        localStorage.getItem('streambridge_plex_cid') || `sb-${crypto.randomUUID()}`;
      localStorage.setItem('streambridge_plex_cid', savedClientId);

      const pin = await createPlexPin(savedClientId, { strong: mode === 'browser' });
      setPlexClientId(pin.clientId);
      setAuthFallbackUrl(pin.authUrl);
      if (mode === 'link_code') {
        setPlexLinkCode(pin.code);
      } else {
        openExternalAuthUrl(pin.authUrl, 'plex_oauth', 'width=560,height=700');
      }

      plexActivePinRef.current = {
        id: pin.id,
        clientId: pin.clientId,
        code: pin.code,
        startedAt: Date.now(),
      };
      setPlexWaitingAuth(true);
      setStatusMsg(
        mode === 'browser'
          ? 'Validez la connexion sur Plex dans Chrome puis revenez ici. Si Google charge en boucle dans Chrome, utilisez le code à 4 caractères ou vos identifiants ci-dessous.'
          : 'Entrez ce code sur plex.tv/link (depuis Chrome ou un autre appareil), puis revenez ici.'
      );

      plexPollRef.current = window.setInterval(() => {
        void checkPlexPinNow();
      }, 2000);
    } catch (err) {
      stopPlexPolling();
      setBusy(false);
      setErrorMsg(err instanceof Error ? err.message : 'Erreur de connexion Plex.');
    }
  };

  const handlePlexDirectSignIn = async () => {
    if (!plexLoginInput.trim() || !plexPasswordInput) {
      setErrorMsg('Saisissez votre e-mail/identifiant et votre mot de passe Plex.');
      return;
    }
    setErrorMsg('');
    stopPlexPolling();
    setBusy(true);
    setStatusMsg('Connexion directe à Plex.tv...');
    try {
      const savedClientId =
        localStorage.getItem('streambridge_plex_cid') || `sb-${crypto.randomUUID()}`;
      localStorage.setItem('streambridge_plex_cid', savedClientId);

      const res = await signInPlexWithCredentials({
        login: plexLoginInput.trim(),
        password: plexPasswordInput,
        verificationCode: plex2faInput.trim() || undefined,
        clientId: savedClientId,
      });
      setPlexNeeds2fa(false);
      setPlexPasswordInput('');
      setPlex2faInput('');
      await hydratePlexAfterToken(res.authToken, res.clientId);
    } catch (err) {
      if ((err as Error & { requires2fa?: boolean })?.requires2fa) {
        setPlexNeeds2fa(true);
      }
      setErrorMsg(err instanceof Error ? err.message : 'Échec de connexion directe Plex.');
    } finally {
      setBusy(false);
    }
  };

  const handleSyncPlex = async (e: React.FormEvent) => {
    e.preventDefault();
    stopPlexPolling();
    setErrorMsg('');
    setBusy(true);
    try {
      const effectivePlaylistKeys = importPlexPlaylists
        ? plexOverview?.playlists.items.length
          ? selectedPlexPlaylists
          : undefined
        : [];
      const explicitNoMusicLibrary =
        Boolean(plexOverview) && selectedPlexSections.length === 0;

      const result = await syncPlexServer({
        serverUrl: plexUrl,
        authToken: plexToken,
        clientId: plexClientId || 'streambridge-web',
        preferredFormat: format,
        preferredBitrate: bitrate,
        connectionMode,
        selectedSectionKeys: selectedPlexSections,
        selectedFolders: selectedPlexFolders,
        selectedPlaylistKeys: effectivePlaylistKeys,
        importPlaylists: importPlexPlaylists,
        explicitNoMusicLibrary,
      });
      const conn: ServerConnection = {
        id: result.connectionId || `plex-${Date.now()}`,
        connectionId: result.connectionId,
        provider: 'plex',
        name: result.serverName,
        serverUrl: plexUrl.trim(),
        connectedAt: Date.now(),
        lastSyncedAt: Date.now(),
        trackCount: result.tracks.length,
        playlistCount: result.playlists.length,
        status: 'connected',
        connectionMode,
        preferredFormat: format,
        preferredBitrate: bitrate,
        syncConfig: {
          authToken: plexToken.trim(),
          clientId: plexClientId || 'streambridge-web',
          selectedSectionKeys: selectedPlexSections,
          selectedFolders: selectedPlexFolders,
          selectedPlaylistKeys: effectivePlaylistKeys,
          importPlaylists: importPlexPlaylists,
          explicitNoMusicLibrary,
        },
      };
      onServerSynced(conn, result);
      handleClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Échec de synchronisation Plex.');
    } finally {
      setBusy(false);
    }
  };

  // --- KODI SYNC ---
  const handleSyncKodi = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setBusy(true);
    try {
      const result = await syncKodiServer({
        serverUrl: kodiUrl,
        username: kodiUser,
        password: kodiPass,
        preferredFormat: format,
        preferredBitrate: bitrate,
        connectionMode,
      });
      const conn: ServerConnection = {
        id: result.connectionId || `kodi-${Date.now()}`,
        connectionId: result.connectionId,
        provider: 'kodi',
        name: result.serverName,
        serverUrl: kodiUrl.trim(),
        connectedAt: Date.now(),
        lastSyncedAt: Date.now(),
        trackCount: result.tracks.length,
        playlistCount: result.playlists.length,
        status: 'connected',
        connectionMode,
        preferredFormat: format,
        preferredBitrate: bitrate,
        syncConfig: {
          username: kodiUser,
          password: kodiPass,
        },
      };
      onServerSynced(conn, result);
      handleClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Échec de synchronisation Kodi.');
    } finally {
      setBusy(false);
    }
  };

  // --- SUBSONIC SYNC ---
  const handleSyncSubsonic = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setBusy(true);
    try {
      const result = await syncSubsonicServer({
        serverUrl: subUrl,
        username: subUser,
        password: subPass,
        preferredFormat: format,
        preferredBitrate: bitrate,
      });
      const conn: ServerConnection = {
        id: result.connectionId || `sub-${Date.now()}`,
        connectionId: result.connectionId,
        provider: 'subsonic',
        name: result.serverName,
        serverUrl: subUrl.trim(),
        connectedAt: Date.now(),
        lastSyncedAt: Date.now(),
        trackCount: result.tracks.length,
        playlistCount: result.playlists.length,
        status: 'connected',
        connectionMode: 'proxy',
        preferredFormat: format,
        preferredBitrate: bitrate,
        syncConfig: {
          username: subUser,
          password: subPass,
        },
      };
      onServerSynced(conn, result);
      handleClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Échec de synchronisation Subsonic.');
    } finally {
      setBusy(false);
    }
  };

  const sanitizePlayOnInput = (value: string) =>
    value.replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '').trim();

  const handleSyncPlayOn = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMsg('');
    const rawUrl = sanitizePlayOnInput(playOnUrlInputRef.current?.value ?? playOnUrl);
    const rawToken = sanitizePlayOnInput(playOnTokenInputRef.current?.value ?? playOnToken);
    const withScheme =
      rawUrl && !/^[a-z][a-z0-9+.-]*:\/\//i.test(rawUrl) ? `https://${rawUrl}` : rawUrl;
    const normalizedUrl = withScheme
      .replace(/^https:\/\//i, 'https://')
      .replace(/\/api\/integrations\/streambridge(?:\/.*)?$/i, '')
      .replace(/\/+$/, '');
    const normalizedToken = rawToken;
    setPlayOnUrl(normalizedUrl);
    setPlayOnToken(normalizedToken);
    if (!normalizedUrl) {
      setErrorMsg('Veuillez saisir l’URL HTTPS de votre serveur PlayOn.');
      return;
    }
    if (!/^https:\/\//i.test(normalizedUrl)) {
      setErrorMsg('L’URL PlayOn doit commencer par https://.');
      return;
    }
    if (!normalizedToken) {
      setErrorMsg('Veuillez coller votre clé privée StreamBridge.');
      return;
    }
    const effectiveMode = isNativeAndroid() ? 'browser' : connectionMode;
    setBusy(true);
    try {
      const result = await syncPlayOnServer({
        serverUrl: normalizedUrl,
        token: normalizedToken,
        connectionMode: effectiveMode,
      });
      const resolvedMode = result.connectionMode || effectiveMode;
      const conn: ServerConnection = {
        id: result.connectionId || `playon-${Date.now()}`,
        connectionId: result.connectionId,
        provider: 'playon',
        name: result.serverName,
        serverUrl: normalizedUrl,
        connectedAt: Date.now(),
        lastSyncedAt: Date.now(),
        trackCount: result.tracks.length,
        playlistCount: result.playlists.length,
        status: 'connected',
        connectionMode: resolvedMode,
        preferredFormat: format,
        preferredBitrate: bitrate,
        syncConfig: { token: normalizedToken },
      };
      onServerSynced(conn, result);
      handleClose();
    } catch (error) {
      setErrorMsg(
        error instanceof Error ? error.message : 'Impossible de synchroniser avec PlayOn.'
      );
    } finally {
      setBusy(false);
    }
  };

  // --- AMAZON MUSIC ---
  const handleAmazonBrowserAuth = async () => {
    setErrorMsg('');
    setAuthFallbackUrl(null);
    setBusy(true);
    try {
      const cfg = await getAmazonAuthConfig();
      const targetUrl = cfg.configured && cfg.authUrl ? cfg.authUrl : cfg.webPlayerUrl;
      setAuthFallbackUrl(targetUrl);
      const opened = openExternalAuthUrl(targetUrl, 'amazon_music_auth', 'width=620,height=720');
      if (!opened) {
        setStatusMsg('Touchez le lien ci-dessous pour ouvrir Amazon Music dans votre navigateur.');
      } else {
        setStatusMsg(
          cfg.configured
            ? 'Fenêtre OAuth Amazon ouverte. Finalisez la connexion dans le navigateur.'
            : 'Amazon Music ouvert dans votre navigateur. Importez ensuite votre playlist M3U/URL ou connectez votre serveur Bridge.'
        );
      }
    } catch {
      const fallback = 'https://music.amazon.com';
      setAuthFallbackUrl(fallback);
      openExternalAuthUrl(fallback, 'amazon_music_auth', 'width=620,height=720');
      setStatusMsg('Amazon Music ouvert dans votre navigateur. Importez ensuite votre playlist M3U/URL.');
    } finally {
      setBusy(false);
    }
  };

  const handleAmazonBridgeSync = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setBusy(true);
    try {
      const result = await syncAmazonBridgeServer({
        serverUrl: amazonBridgeUrl,
        token: amazonBridgeToken,
        preferredFormat: format,
        preferredBitrate: bitrate,
      });
      const conn: ServerConnection = {
        id: result.connectionId || `amz-${Date.now()}`,
        connectionId: result.connectionId,
        provider: 'amazon',
        name: result.serverName,
        serverUrl: amazonBridgeUrl.trim(),
        connectedAt: Date.now(),
        lastSyncedAt: Date.now(),
        trackCount: result.tracks.length,
        playlistCount: result.playlists.length,
        status: 'connected',
        connectionMode: 'proxy',
        preferredFormat: format,
        preferredBitrate: bitrate,
        syncConfig: {
          token: amazonBridgeToken,
        },
      };
      onServerSynced(conn, result);
      handleClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur synchronisation Amazon Music.');
    } finally {
      setBusy(false);
    }
  };

  const handleAmazonM3uSync = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    const result = parseM3uPlaylistText(
      amazonM3uText,
      amazonM3uName,
      'amazon',
      format,
      bitrate
    );
    if (result.tracks.length === 0) {
      setErrorMsg('Aucun lien HTTP audio (.mp3, .wav, .mp4) détecté dans le texte ou fichier M3U.');
      return;
    }
    const conn: ServerConnection = {
      id: `amz-pl-${Date.now()}`,
      provider: 'amazon',
      name: amazonProfile ? `Amazon Music (${amazonProfile})` : 'Amazon Music (Playlist)',
      serverUrl: 'https://music.amazon.com',
      connectedAt: Date.now(),
      lastSyncedAt: Date.now(),
      trackCount: result.tracks.length,
      playlistCount: result.playlists.length,
      status: 'connected',
      connectionMode: 'browser',
      preferredFormat: format,
      preferredBitrate: bitrate,
    };
    onServerSynced(conn, result);
    handleClose();
  };

  const QualityFormatBar = () => (
    <div className="p-3 rounded-xl bg-black/30 border border-white/8 space-y-2">
      <div className="text-xs font-medium text-zinc-300">
        Format de sortie & débit cible
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1 p-1 rounded-lg bg-black/40">
          {(['mp3', 'wav', 'mp4'] as AudioQualityFormat[]).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFormat(f)}
              className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                format === f ? 'bg-amber-500 text-zinc-950' : 'text-zinc-400 hover:text-white'
              }`}
            >
              {f.toUpperCase()}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1 p-1 rounded-lg bg-black/40">
          {([320, 256, 192] as AudioBitrate[]).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setBitrate(r)}
              className={`px-2.5 py-1 rounded-md font-mono-tabular text-xs font-medium transition-colors ${
                bitrate === r ? 'bg-amber-500 text-zinc-950 font-semibold' : 'text-zinc-400 hover:text-white'
              }`}
            >
              {r} kbps
            </button>
          ))}
        </div>
      </div>
    </div>
  );

  return (
    <div
      style={{ paddingTop: 'calc(var(--safe-top) + 0.5rem)' }}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4 bg-black/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Ajouter un fournisseur de médias"
    >
      <div
        style={{
          transform: sheetDragY > 0 ? `translateY(${sheetDragY}px)` : undefined,
          transition: isDraggingSheet ? 'none' : 'transform 200ms ease-out',
        }}
        onTouchStart={handleSheetTouchStart}
        onTouchEnd={handleSheetTouchEnd}
        className="w-full max-w-lg max-h-full sm:max-h-[90vh] rounded-t-3xl sm:rounded-3xl bg-[#14171F] border border-white/12 shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Top Sheet Handle + Header */}
        <div
          onPointerDown={handleHeaderPointerDown}
          onPointerMove={handleHeaderPointerMove}
          onPointerUp={handleHeaderPointerEnd}
          onPointerCancel={handleHeaderPointerEnd}
          className="px-5 pt-2.5 pb-3.5 border-b border-white/8 flex flex-col gap-2 select-none touch-none"
        >
          <div
            role="button"
            tabIndex={0}
            onClick={handleClose}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') handleClose();
            }}
            aria-label="Glisser vers le bas pour fermer"
            className="sm:hidden py-1.5 -my-1 flex justify-center cursor-grab active:cursor-grabbing"
          >
            <div className="w-12 h-1.5 rounded-full bg-white/30" />
          </div>
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              {selected && (
                <button
                  onClick={resetToProviderList}
                  aria-label="Retour aux fournisseurs"
                  className="min-w-[38px] min-h-[38px] -ml-1 rounded-xl flex items-center justify-center text-zinc-300 hover:bg-white/10"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
              )}
              <h2 className="font-display text-lg font-semibold text-white truncate">
                {selected
                  ? PROVIDERS.find((p) => p.id === selected)?.label
                  : 'Ajouter un fournisseur de médias'}
              </h2>
            </div>

            <button
              onClick={handleClose}
              aria-label="Fermer"
              className="min-w-[38px] min-h-[38px] rounded-xl flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div
          style={{ paddingBottom: 'calc(var(--safe-bottom) + 1.25rem)' }}
          className="flex-1 overflow-y-auto p-5 space-y-4"
        >
          {!selected ? (
            /* Symfonium-style Provider List (Matches Photo 3) */
            <div className="space-y-2.5">
              {PROVIDERS.map((p) => (
                <button
                  key={p.id}
                  onClick={() => {
                    if (p.id === 'radio') {
                      handleClose();
                      onJumpToRadio();
                    } else {
                      setSelected(p.id);
                    }
                  }}
                  className="w-full min-h-[58px] px-4 py-3 rounded-2xl bg-[#1D222E] hover:bg-[#252B3A] border border-white/6 flex items-center gap-4 text-left transition-colors active:scale-[0.99]"
                >
                  <div className="w-9 h-9 rounded-xl bg-black/30 flex items-center justify-center shrink-0">
                    <ProviderIcon id={p.id} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm sm:text-base font-semibold text-zinc-100 truncate">
                      {p.label}
                    </div>
                    <div className="text-xs text-zinc-400 truncate">{p.subtitle}</div>
                  </div>
                </button>
              ))}
            </div>
          ) : selected === 'local' ? (
            /* LOCAL FILES -> INDEXEDDB OFFLINE */
            <div className="space-y-4">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragActive(false);
                  if (e.dataTransfer.files.length) {
                    setBusy(true);
                    void onImportFiles(e.dataTransfer.files).finally(() => {
                      setBusy(false);
                      handleClose();
                    });
                  }
                }}
                className={`border-2 border-dashed rounded-2xl p-8 text-center transition-colors ${
                  dragActive
                    ? 'border-amber-400 bg-amber-500/10'
                    : 'border-white/15 bg-black/20'
                }`}
              >
                <div className="w-12 h-12 rounded-2xl bg-amber-500/15 text-amber-400 flex items-center justify-center mx-auto mb-3">
                  <Upload className="w-6 h-6" />
                </div>
                <p className="text-sm font-semibold text-white">
                  Importer MP3, WAV, MP4, M4A, FLAC ou OGG
                </p>
                <p className="text-xs text-zinc-400 mt-1.5">
                  Les fichiers sont sauvegardés dans le stockage hors ligne du navigateur (IndexedDB) pour rester disponibles sans internet.
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="audio/*,video/mp4,.mp3,.wav,.mp4,.m4a,.flac,.ogg,.aac"
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      setBusy(true);
                      void onImportFiles(e.target.files).finally(() => {
                        setBusy(false);
                        handleClose();
                      });
                    }
                  }}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => fileInputRef.current?.click()}
                  className="mt-5 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-sm inline-flex items-center gap-2 transition-colors"
                >
                  <FolderOpen className="w-4 h-4" />
                  <span>{busy ? 'Enregistrement...' : 'Choisir sur cet appareil'}</span>
                </button>
              </div>
            </div>
          ) : selected === 'plex' ? (
            /* PLEX BROWSER AUTH + LINK CODE + DIRECT SIGN-IN + SYNC */
            <form onSubmit={(e) => void handleSyncPlex(e)} className="space-y-4">
              <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/25 space-y-3">
                <div>
                  <div className="text-sm font-semibold text-white">
                    Connexion Plex.tv (Navigateur externe)
                  </div>
                  <p className="text-xs text-zinc-300 mt-0.5">
                    Ouvre app.plex.tv dans Chrome (hors de l’application) pour utiliser Google, Apple ou votre compte Plex sans blocage.
                  </p>
                </div>

                <button
                  type="button"
                  disabled={busy && !plexWaitingAuth}
                  onClick={() => void startPlexPinFlow('browser')}
                  className="w-full py-2.5 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                >
                  {plexWaitingAuth && !plexLinkCode ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ExternalLink className="w-4 h-4" />
                  )}
                  <span>
                    {plexWaitingAuth && !plexLinkCode
                      ? 'En attente de validation Chrome...'
                      : 'Se connecter avec Plex (Chrome)'}
                  </span>
                </button>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={busy && !plexWaitingAuth}
                    onClick={() => void startPlexPinFlow('link_code')}
                    className="py-2 px-3 rounded-xl bg-white/8 hover:bg-white/12 border border-white/10 text-zinc-200 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Link2 className="w-3.5 h-3.5 text-amber-400" />
                    <span>Code rapide (plex.tv/link)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowPlexCredentials((v) => !v)}
                    className="py-2 px-3 rounded-xl bg-white/8 hover:bg-white/12 border border-white/10 text-zinc-200 text-xs font-medium flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <KeyRound className="w-3.5 h-3.5 text-amber-400" />
                    <span>E-mail & mot de passe Plex</span>
                  </button>
                </div>

                {plexLinkCode && (
                  <div className="p-3 rounded-xl bg-black/45 border border-amber-500/35 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-[11px] text-zinc-400">
                          Saisissez ce code sur plex.tv/link :
                        </div>
                        <div className="font-mono-tabular text-2xl font-bold tracking-[0.28em] text-amber-400 mt-0.5">
                          {plexLinkCode}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void copyText(plexLinkCode, 'code')}
                        className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-white flex items-center gap-1.5 shrink-0"
                      >
                        {copiedKey === 'code' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>{copiedKey === 'code' ? 'Copié' : 'Copier'}</span>
                      </button>
                    </div>
                    <a
                      href="https://plex.tv/link"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full py-2 px-3 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 text-xs font-semibold flex items-center justify-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Ouvrir plex.tv/link dans Chrome</span>
                    </a>
                  </div>
                )}

                {plexWaitingAuth && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => void checkPlexPinNow()}
                      className="flex-1 py-2 px-3 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/35 text-emerald-200 text-xs font-semibold flex items-center justify-center gap-1.5"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Vérifier maintenant</span>
                    </button>
                    {authFallbackUrl && (
                      <button
                        type="button"
                        onClick={() => void copyText(authFallbackUrl, 'url')}
                        className="py-2 px-3 rounded-xl bg-white/8 hover:bg-white/12 text-zinc-200 text-xs font-medium flex items-center gap-1.5"
                      >
                        {copiedKey === 'url' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>{copiedKey === 'url' ? 'Copié' : 'Copier lien'}</span>
                      </button>
                    )}
                  </div>
                )}

                {showPlexCredentials && (
                  <div className="p-3 rounded-xl bg-black/45 border border-white/10 space-y-2.5">
                    <div className="text-xs font-medium text-zinc-200">
                      Connexion directe avec votre compte Plex
                    </div>
                    <input
                      type="text"
                      value={plexLoginInput}
                      onChange={(e) => setPlexLoginInput(e.target.value)}
                      placeholder="E-mail ou nom d’utilisateur Plex"
                      autoComplete="username"
                      className="w-full px-3 py-2 rounded-lg bg-black/50 border border-white/12 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
                    />
                    <input
                      type="password"
                      value={plexPasswordInput}
                      onChange={(e) => setPlexPasswordInput(e.target.value)}
                      placeholder="Mot de passe Plex"
                      autoComplete="current-password"
                      className="w-full px-3 py-2 rounded-lg bg-black/50 border border-white/12 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
                    />
                    {plexNeeds2fa && (
                      <input
                        type="text"
                        inputMode="numeric"
                        value={plex2faInput}
                        onChange={(e) => setPlex2faInput(e.target.value)}
                        placeholder="Code 2FA (6 chiffres)"
                        className="w-full px-3 py-2 rounded-lg bg-black/50 border border-amber-500/40 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
                      />
                    )}
                    <button
                      type="button"
                      disabled={(busy && !plexWaitingAuth) || !plexLoginInput.trim() || !plexPasswordInput}
                      onClick={() => void handlePlexDirectSignIn()}
                      className="w-full py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-xs disabled:opacity-50"
                    >
                      Connexion directe Plex
                    </button>
                  </div>
                )}
              </div>

              {plexServers.length > 0 && (
                <div className="space-y-2">
                  <label className="block text-xs font-medium text-zinc-300">
                    Serveurs Plex détectés
                  </label>
                  <div className="space-y-1.5">
                    {plexServers.map((srv) =>
                      srv.connections.map((c) => (
                        <button
                          key={c.uri}
                          type="button"
                          onClick={() => {
                            const nextMode = c.local ? 'browser' : 'proxy';
                            setPlexUrl(c.uri);
                            setPlexToken(srv.accessToken);
                            setConnectionMode(nextMode);
                            void loadPlexOverviewForServer(
                              c.uri,
                              srv.accessToken,
                              plexClientId || 'streambridge-web',
                              nextMode
                            );
                          }}
                          className={`w-full p-2.5 rounded-xl border text-left text-xs transition-colors ${
                            plexUrl === c.uri
                              ? 'border-amber-500 bg-amber-500/12 text-white'
                              : 'border-white/10 bg-black/30 text-zinc-300'
                          }`}
                        >
                          <div className="font-semibold">{srv.name}</div>
                          <div className="text-zinc-400 truncate">
                            {c.uri} · {c.local ? 'Réseau local' : c.relay ? 'Plex Relay' : 'HTTPS'}
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    URL du serveur Plex
                  </label>
                  <input
                    type="url"
                    required
                    value={plexUrl}
                    onChange={(e) => setPlexUrl(e.target.value)}
                    placeholder="https://plex.mondomaine.com:32400"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/12 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    X-Plex-Token
                  </label>
                  <input
                    type="password"
                    required
                    value={plexToken}
                    onChange={(e) => setPlexToken(e.target.value)}
                    placeholder="Rempli automatiquement après connexion navigateur"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/12 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
                  />
                </div>

                {plexUrl && plexToken && (
                  <button
                    type="button"
                    disabled={plexLoadingFolders}
                    onClick={() =>
                      void loadPlexOverviewForServer(
                        plexUrl,
                        plexToken,
                        plexClientId || 'streambridge-web',
                        connectionMode
                      )
                    }
                    className="w-full py-2 px-3 rounded-xl bg-white/8 hover:bg-white/12 border border-white/10 text-xs font-medium text-zinc-200 flex items-center justify-center gap-2 transition-colors"
                  >
                    {plexLoadingFolders ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                    ) : (
                      <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                    )}
                    <span>
                      {plexOverview
                        ? 'Actualiser les dossiers musicaux et playlists'
                        : 'Charger les dossiers musicaux et playlists'}
                    </span>
                  </button>
                )}
              </div>

              {plexOverview && (
                <div className="p-3.5 rounded-2xl bg-black/35 border border-white/10 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white">
                      Dossiers musicaux & Playlists ({plexOverview.serverName})
                    </span>
                  </div>

                  {/* Playlists simultaneous + individual selection */}
                  <div className="rounded-xl bg-white/[0.04] border border-white/8 p-2.5 space-y-2">
                    <label className="flex items-center justify-between gap-2 cursor-pointer">
                      <div className="flex items-center gap-2 min-w-0">
                        <ListMusic className="w-4 h-4 text-amber-400 shrink-0" />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-zinc-100">
                            Importer les playlists Plex ({plexOverview.playlists.count})
                          </div>
                          {plexOverview.playlists.items.length > 0 && (
                            <div className="text-[11px] text-zinc-400">
                              {importPlexPlaylists
                                ? `${selectedPlexPlaylists.length} sélectionnée(s) sur ${plexOverview.playlists.items.length}`
                                : 'Playlists ignorées'}
                            </div>
                          )}
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={importPlexPlaylists}
                        onChange={(e) => setImportPlexPlaylists(e.target.checked)}
                        className="rounded border-white/25 bg-black/40 text-amber-500 shrink-0"
                      />
                    </label>

                    {importPlexPlaylists && plexOverview.playlists.items.length > 0 && (
                      <div className="space-y-1.5 pt-1.5 border-t border-white/8">
                        <div className="flex items-center justify-between text-[11px] text-zinc-400">
                          <span>Choisir les playlists exactes :</span>
                          <button
                            type="button"
                            onClick={() => {
                              const allKeys = plexOverview.playlists.items.map((p) => p.ratingKey);
                              setSelectedPlexPlaylists((prev) =>
                                prev.length === allKeys.length ? [] : allKeys
                              );
                            }}
                            className="text-amber-300 hover:text-amber-200 font-medium"
                          >
                            {selectedPlexPlaylists.length === plexOverview.playlists.items.length
                              ? 'Tout décocher'
                              : 'Tout cocher'}
                          </button>
                        </div>
                        <div className="max-h-36 overflow-y-auto space-y-1 pr-0.5">
                          {plexOverview.playlists.items.map((pl) => {
                            const checked = selectedPlexPlaylists.includes(pl.ratingKey);
                            return (
                              <label
                                key={pl.ratingKey}
                                className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer transition-colors ${
                                  checked
                                    ? 'bg-amber-500/15 text-white'
                                    : 'bg-black/25 text-zinc-400 hover:text-zinc-200'
                                }`}
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(e) => {
                                      setSelectedPlexPlaylists((prev) =>
                                        e.target.checked
                                          ? [...prev, pl.ratingKey]
                                          : prev.filter((id) => id !== pl.ratingKey)
                                      );
                                    }}
                                    className="rounded border-white/25 bg-black/40 text-amber-500 shrink-0"
                                  />
                                  <span className="truncate">{pl.title}</span>
                                </span>
                                {pl.leafCount !== undefined && (
                                  <span className="font-mono-tabular text-[11px] text-zinc-400 shrink-0">
                                    {pl.leafCount}
                                  </span>
                                )}
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Music library sections */}
                  {plexOverview.sections.length > 0 ? (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] font-medium text-zinc-400">
                        <span>Bibliothèques & dossiers exacts :</span>
                        {selectedPlexFolders.length > 0 && (
                          <span className="text-amber-300">
                            {selectedPlexFolders.length} dossier(s) ciblé(s)
                          </span>
                        )}
                      </div>
                      {plexOverview.sections.map((sec) => {
                        const checked = selectedPlexSections.includes(sec.key);
                        return (
                          <div
                            key={sec.key}
                            className={`p-2.5 rounded-xl border text-xs transition-colors ${
                              checked
                                ? 'border-amber-500/60 bg-amber-500/10'
                                : 'border-white/8 bg-black/25'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <label className="flex items-center gap-2.5 flex-1 min-w-0 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    setSelectedPlexSections((prev) =>
                                      e.target.checked
                                        ? [...prev, sec.key]
                                        : prev.filter((k) => k !== sec.key)
                                    );
                                  }}
                                  className="rounded border-white/25 bg-black/40 text-amber-500 shrink-0"
                                />
                                <div className="min-w-0">
                                  <div className="font-semibold text-zinc-100 truncate">
                                    {sec.title} (tout)
                                  </div>
                                  {sec.locations.length > 0 && (
                                    <div className="text-[11px] text-zinc-400 truncate">
                                      {sec.locations.join(' · ')}
                                    </div>
                                  )}
                                </div>
                              </label>
                              <button
                                type="button"
                                onClick={() =>
                                  void openPlexSubfolder(
                                    `/library/sections/${encodeURIComponent(sec.key)}/folder`,
                                    sec.title,
                                    true,
                                    sec.key
                                  )
                                }
                                className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/18 text-[11px] font-medium text-amber-300 flex items-center gap-1 shrink-0"
                              >
                                <Folder className="w-3.5 h-3.5" />
                                <span>Dossiers</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="text-xs text-zinc-400">
                      Aucune bibliothèque musicale détectée sur ce serveur.
                    </div>
                  )}

                  {/* Subfolder explorer */}
                  {plexFolderTrail.length > 0 && (
                    <div className="p-2.5 rounded-xl bg-black/50 border border-white/10 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1 text-[11px] text-zinc-300 overflow-x-auto">
                          {plexFolderTrail.map((crumb, idx) => (
                            <span key={crumb.key} className="flex items-center gap-1 whitespace-nowrap">
                              {idx > 0 && <ChevronRight className="w-3 h-3 text-zinc-500" />}
                              <button
                                type="button"
                                onClick={() => {
                                  const nextTrail = plexFolderTrail.slice(0, idx);
                                  setPlexFolderTrail(nextTrail);
                                  void openPlexSubfolder(crumb.key, crumb.title, idx === 0);
                                }}
                                className="hover:text-amber-300 font-medium"
                              >
                                {crumb.title}
                              </button>
                            </span>
                          ))}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {plexFolderTrail.length > 1 && (
                            <button
                              type="button"
                              onClick={() => {
                                const current = plexFolderTrail[plexFolderTrail.length - 1];
                                togglePlexFolderPick(current, true);
                              }}
                              className="px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 text-[11px] font-semibold text-amber-200"
                            >
                              + Choisir ce dossier
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setPlexFolderTrail([]);
                              setPlexFolderEntries([]);
                              setPlexActiveSectionKey(null);
                            }}
                            className="text-[11px] text-zinc-400 hover:text-white"
                          >
                            Fermer
                          </button>
                        </div>
                      </div>

                      <div className="max-h-48 overflow-y-auto space-y-1">
                        {plexLoadingFolders ? (
                          <div className="flex items-center gap-2 py-2 text-[11px] text-zinc-400">
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                            <span>Chargement des sous-dossiers...</span>
                          </div>
                        ) : plexFolderEntries.filter((e) => e.isFolder).length === 0 ? (
                          <div className="text-[11px] text-zinc-400 py-1 flex items-center justify-between gap-2">
                            <span>
                              {plexFolderEntries.length > 0
                                ? `${plexFolderEntries.length} piste(s) audio dans ce dossier.`
                                : 'Aucun sous-dossier trouvé ici.'}
                            </span>
                            {plexFolderTrail.length > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  const current = plexFolderTrail[plexFolderTrail.length - 1];
                                  togglePlexFolderPick(current, true);
                                }}
                                className="px-2 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 font-semibold shrink-0"
                              >
                                Sélectionner « {plexFolderTrail[plexFolderTrail.length - 1].title} »
                              </button>
                            )}
                          </div>
                        ) : (
                          plexFolderEntries
                            .filter((e) => e.isFolder)
                            .map((entry) => {
                              const picked = selectedPlexFolders.some((f) => f.key === entry.key);
                              return (
                                <div
                                  key={entry.key}
                                  className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-xs transition-colors ${
                                    picked
                                      ? 'bg-amber-500/15 border border-amber-500/35'
                                      : 'bg-white/[0.04] hover:bg-white/[0.08]'
                                  }`}
                                >
                                  <label className="flex items-center gap-2 flex-1 min-w-0 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={picked}
                                      onChange={(e) =>
                                        togglePlexFolderPick(
                                          { key: entry.key, title: entry.title },
                                          e.target.checked
                                        )
                                      }
                                      className="rounded border-white/25 bg-black/40 text-amber-500 shrink-0"
                                    />
                                    <Folder className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                    <span className="truncate text-zinc-200">{entry.title}</span>
                                    {entry.leafCount !== undefined && (
                                      <span className="text-[10px] text-zinc-500 font-mono-tabular shrink-0">
                                        ({entry.leafCount})
                                      </span>
                                    )}
                                  </label>
                                  <button
                                    type="button"
                                    onClick={() => void openPlexSubfolder(entry.key, entry.title)}
                                    className="px-2 py-0.5 rounded bg-white/8 hover:bg-white/14 text-[11px] text-zinc-300 shrink-0"
                                  >
                                    Ouvrir
                                  </button>
                                </div>
                              );
                            })
                        )}
                      </div>
                    </div>
                  )}

                  {selectedPlexFolders.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[11px] text-amber-300/90">
                        Dossiers exacts sélectionnés :
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {selectedPlexFolders.map((f) => (
                          <button
                            key={f.key}
                            type="button"
                            onClick={() =>
                              setSelectedPlexFolders((prev) =>
                                prev.filter((item) => item.key !== f.key)
                              )
                            }
                            className="px-2 py-1 rounded-lg bg-amber-500/20 border border-amber-500/35 text-[11px] text-amber-200 flex items-center gap-1"
                          >
                            <span>{f.title}</span>
                            <X className="w-3 h-3" />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-zinc-400">Mode de connexion :</span>
                <div className="flex items-center gap-1 p-1 rounded-lg bg-black/40">
                  <button
                    type="button"
                    onClick={() => setConnectionMode('proxy')}
                    className={`px-2.5 py-1 rounded-md font-medium ${
                      connectionMode === 'proxy'
                        ? 'bg-amber-500 text-zinc-950 font-semibold'
                        : 'text-zinc-400'
                    }`}
                  >
                    Proxy Cloud
                  </button>
                  <button
                    type="button"
                    onClick={() => setConnectionMode('browser')}
                    className={`px-2.5 py-1 rounded-md font-medium ${
                      connectionMode === 'browser'
                        ? 'bg-amber-500 text-zinc-950 font-semibold'
                        : 'text-zinc-400'
                    }`}
                  >
                    Navigateur Direct
                  </button>
                </div>
              </div>

              <QualityFormatBar />

              <button
                type="submit"
                disabled={(busy && !plexWaitingAuth) || !plexUrl || !plexToken}
                className="w-full py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-sm disabled:opacity-50"
              >
                {busy && !plexWaitingAuth
                  ? 'Synchronisation...'
                  : 'Synchroniser dossiers et playlists Plex'}
              </button>
            </form>
          ) : selected === 'kodi' ? (
            /* KODI 19+ JSON-RPC */
            <form onSubmit={(e) => void handleSyncKodi(e)} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  URL du serveur Web / JSON-RPC Kodi
                </label>
                <input
                  type="url"
                  required
                  value={kodiUrl}
                  onChange={(e) => setKodiUrl(e.target.value)}
                  placeholder="https://kodi.mondomaine.com ou http://192.168.1.50:8080"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/12 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    Utilisateur
                  </label>
                  <input
                    type="text"
                    value={kodiUser}
                    onChange={(e) => setKodiUser(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl bg-black/40 border border-white/12 text-sm text-white focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    Mot de passe
                  </label>
                  <input
                    type="password"
                    value={kodiPass}
                    onChange={(e) => setKodiPass(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl bg-black/40 border border-white/12 text-sm text-white focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-zinc-400">Mode de connexion :</span>
                <div className="flex items-center gap-1 p-1 rounded-lg bg-black/40">
                  <button
                    type="button"
                    onClick={() => setConnectionMode('proxy')}
                    className={`px-2.5 py-1 rounded-md font-medium ${
                      connectionMode === 'proxy'
                        ? 'bg-amber-500 text-zinc-950 font-semibold'
                        : 'text-zinc-400'
                    }`}
                  >
                    Proxy Cloud
                  </button>
                  <button
                    type="button"
                    onClick={() => setConnectionMode('browser')}
                    className={`px-2.5 py-1 rounded-md font-medium ${
                      connectionMode === 'browser'
                        ? 'bg-amber-500 text-zinc-950 font-semibold'
                        : 'text-zinc-400'
                    }`}
                  >
                    Navigateur Direct (LAN)
                  </button>
                </div>
              </div>

              <QualityFormatBar />

              <div className="flex gap-2">
                {kodiUrl && (
                  <button
                    type="button"
                    onClick={() => window.open(kodiUrl, 'kodi_web', 'width=800,height=650')}
                    className="px-3.5 py-3 rounded-xl bg-white/8 hover:bg-white/12 text-zinc-200 text-xs font-medium flex items-center gap-1.5 shrink-0"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Interface Web</span>
                  </button>
                )}
                <button
                  type="submit"
                  disabled={busy || !kodiUrl}
                  className="flex-1 py-3 rounded-xl bg-[#17B2E7] hover:bg-[#38c0ee] text-zinc-950 font-semibold text-sm disabled:opacity-50"
                >
                  {busy ? 'Synchronisation...' : 'Synchroniser Kodi (19+)'}
                </button>
              </div>
            </form>
          ) : selected === 'amazon' ? (
            /* AMAZON MUSIC BROWSER AUTH + BRIDGE / PLAYLIST IMPORT */
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-[#00A8E1]/10 border border-[#00A8E1]/25 space-y-3">
                <div className="text-sm font-semibold text-white">
                  Connexion navigateur Amazon Music
                </div>
                <p className="text-xs text-zinc-300">
                  Ouvrez Amazon Music / Login with Amazon dans votre navigateur, puis synchronisez via serveur Bridge ou import de playlist M3U.
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleAmazonBrowserAuth()}
                  className="w-full py-2.5 px-4 rounded-xl bg-[#00A8E1] hover:bg-[#1ab7ed] text-zinc-950 font-semibold text-sm flex items-center justify-center gap-2 transition-colors"
                >
                  <ExternalLink className="w-4 h-4" />
                  <span>
                    {amazonProfile
                      ? `Connecté : ${amazonProfile}`
                      : 'Connecter Amazon Music (Navigateur)'}
                  </span>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-black/40">
                <button
                  type="button"
                  onClick={() => setAmazonMode('m3u')}
                  className={`py-2 rounded-lg text-xs font-semibold ${
                    amazonMode === 'm3u' || amazonMode === 'browser'
                      ? 'bg-amber-500 text-zinc-950'
                      : 'text-zinc-400'
                  }`}
                >
                  Importer Playlist (.M3U / Liens)
                </button>
                <button
                  type="button"
                  onClick={() => setAmazonMode('bridge')}
                  className={`py-2 rounded-lg text-xs font-semibold ${
                    amazonMode === 'bridge' ? 'bg-amber-500 text-zinc-950' : 'text-zinc-400'
                  }`}
                >
                  Serveur Bridge API
                </button>
              </div>

              <QualityFormatBar />

              {amazonMode === 'bridge' ? (
                <form onSubmit={(e) => void handleAmazonBridgeSync(e)} className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1">
                      URL du serveur Bridge Amazon Music
                    </label>
                    <input
                      type="url"
                      required
                      value={amazonBridgeUrl}
                      onChange={(e) => setAmazonBridgeUrl(e.target.value)}
                      placeholder="https://amazon-bridge.mondomaine.com"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/12 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1">
                      Jeton Bearer (optionnel)
                    </label>
                    <input
                      type="password"
                      value={amazonBridgeToken}
                      onChange={(e) => setAmazonBridgeToken(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/12 text-sm text-white focus:outline-none focus:border-amber-500"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy || !amazonBridgeUrl}
                    className="w-full py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-sm disabled:opacity-50"
                  >
                    {busy ? 'Synchronisation...' : 'Synchroniser le serveur Amazon'}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleAmazonM3uSync} className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1">
                      Nom de la playlist
                    </label>
                    <input
                      type="text"
                      value={amazonM3uName}
                      onChange={(e) => setAmazonM3uName(e.target.value)}
                      className="w-full px-3.5 py-2 rounded-xl bg-black/40 border border-white/12 text-sm text-white focus:outline-none focus:border-amber-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1">
                      Contenu M3U ou liens audio (.mp3, .wav, .mp4)
                    </label>
                    <textarea
                      rows={4}
                      required
                      value={amazonM3uText}
                      onChange={(e) => setAmazonM3uText(e.target.value)}
                      placeholder={'#EXTINF:210,Artiste - Titre\nhttps://cdn.example.com/track.mp3'}
                      className="w-full px-3.5 py-2 rounded-xl bg-black/40 border border-white/12 text-xs font-mono text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={!amazonM3uText.trim()}
                    className="w-full py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-sm disabled:opacity-50"
                  >
                    Synchroniser la playlist ({format.toUpperCase()} {bitrate}k)
                  </button>
                </form>
              )}
            </div>
          ) : selected === 'playon' ? (
            <form
              noValidate
              onSubmit={(event) => void handleSyncPlayOn(event)}
              className="space-y-4"
            >
              <div className="rounded-2xl border border-orange-500/25 bg-orange-500/10 p-4 space-y-2">
                <h3 className="text-sm font-semibold text-white">Connecter votre serveur PlayOn</h3>
                <p className="text-xs leading-relaxed text-zinc-300">
                  Dans PlayOn, définissez votre URL HTTPS et générez une clé dans
                  Administration → StreamBridge. Les fichiers restent sur le serveur PlayOn; ce
                  pont importe les titres et les playlists sans les copier.
                </p>
                <p className="text-xs leading-relaxed text-orange-200">
                  {isNativeAndroid()
                    ? 'Sur Android, une adresse Tailscale (*.ts.net) fonctionne directement si Tailscale est actif sur cet appareil (ou via Tailscale Funnel / reverse proxy HTTPS).'
                    : 'En mode Proxy Cloud, une URL Tailscale (*.ts.net) nécessite Tailscale Funnel ou un reverse proxy HTTPS public. Sinon, utilisez Connexion Directe avec Tailscale actif sur cet appareil.'}
                </p>
                <p className="text-xs leading-relaxed text-zinc-300">
                  Après connexion, utilisez l’icône de téléchargement d’un morceau ou le
                  téléchargement hors ligne d’une playlist pour garder la musique sur cet appareil.
                  Les ajouts et retraits de morceaux dans les playlists sont synchronisés avec PlayOn.
                </p>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">
                  URL HTTPS de PlayOn
                </label>
                <input
                  ref={playOnUrlInputRef}
                  type="url"
                  inputMode="url"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={playOnUrl}
                  onChange={(event) => setPlayOnUrl(event.target.value)}
                  onInput={(event) => setPlayOnUrl((event.target as HTMLInputElement).value)}
                  placeholder="https://playon.exemple.com"
                  className="w-full rounded-xl border border-white/12 bg-black/40 px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:border-orange-400 focus:outline-none"
                />
                {sanitizePlayOnInput(playOnUrl) &&
                  /^http:\/\//i.test(sanitizePlayOnInput(playOnUrl)) && (
                    <p className="mt-1.5 text-[11px] text-amber-300">
                      L’adresse doit commencer par <code className="font-mono">https://</code>.
                    </p>
                  )}
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-300">
                  Clé privée StreamBridge
                </label>
                <div className="relative">
                  <input
                    ref={playOnTokenInputRef}
                    type={showPlayOnToken ? 'text' : 'password'}
                    autoComplete="new-password"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={playOnToken}
                    onChange={(event) => setPlayOnToken(event.target.value)}
                    onInput={(event) => setPlayOnToken((event.target as HTMLInputElement).value)}
                    placeholder="Collez la clé générée dans PlayOn"
                    className="w-full rounded-xl border border-white/12 bg-black/40 pl-3.5 pr-11 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:border-orange-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPlayOnToken((prev) => !prev)}
                    aria-label={showPlayOnToken ? 'Masquer la clé' : 'Afficher la clé'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-zinc-400 hover:text-white"
                  >
                    {showPlayOnToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              {!isNativeAndroid() && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-zinc-400">Mode de connexion :</span>
                    <div className="flex items-center gap-1 p-1 rounded-lg bg-black/40">
                      <button
                        type="button"
                        onClick={() => setConnectionMode('proxy')}
                        className={`px-2.5 py-1 rounded-md font-medium ${
                          connectionMode === 'proxy'
                            ? 'bg-orange-500 text-zinc-950 font-semibold'
                            : 'text-zinc-400'
                        }`}
                      >
                        Proxy Cloud
                      </button>
                      <button
                        type="button"
                        onClick={() => setConnectionMode('browser')}
                        className={`px-2.5 py-1 rounded-md font-medium ${
                          connectionMode === 'browser'
                            ? 'bg-orange-500 text-zinc-950 font-semibold'
                            : 'text-zinc-400'
                        }`}
                      >
                        Connexion Directe
                      </button>
                    </div>
                  </div>
                  {connectionMode === 'proxy' && /\.ts\.net(:\d+)?(\/|$)/i.test(playOnUrl.trim()) && (
                    <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-3 text-xs text-amber-100 flex items-center justify-between gap-3">
                      <span>
                        Adresse Tailscale détectée. Sans Tailscale Funnel, passez en Connexion Directe.
                      </span>
                      <button
                        type="button"
                        onClick={() => setConnectionMode('browser')}
                        className="shrink-0 rounded-lg bg-amber-500 px-2.5 py-1 font-semibold text-zinc-950 hover:bg-amber-400"
                      >
                        Passer en direct
                      </button>
                    </div>
                  )}
                </div>
              )}
              <button
                type="submit"
                disabled={busy}
                className="w-full min-h-[48px] rounded-xl bg-orange-500 py-3 text-sm font-semibold text-zinc-950 hover:bg-orange-400 active:scale-[0.99] transition disabled:opacity-50"
              >
                {busy ? 'Synchronisation…' : 'Connecter et synchroniser PlayOn'}
              </button>
            </form>
          ) : selected === 'subsonic' ? (
            /* OPEN SUBSONIC */
            <form onSubmit={(e) => void handleSyncSubsonic(e)} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  URL du serveur Subsonic / Navidrome
                </label>
                <input
                  type="url"
                  required
                  value={subUrl}
                  onChange={(e) => setSubUrl(e.target.value)}
                  placeholder="https://music.mondomaine.com"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/12 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  value={subUser}
                  onChange={(e) => setSubUser(e.target.value)}
                  placeholder="Utilisateur"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/12 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
                />
                <input
                  type="password"
                  required
                  value={subPass}
                  onChange={(e) => setSubPass(e.target.value)}
                  placeholder="Mot de passe"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/12 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
                />
              </div>
              <QualityFormatBar />
              <button
                type="submit"
                disabled={busy || !subUrl || !subUser}
                className="w-full py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-sm disabled:opacity-50"
              >
                {busy ? 'Synchronisation...' : 'Synchroniser Subsonic'}
              </button>
            </form>
          ) : (
            /* DIRECT HTTP URL (MP3, WAV, MP4) */
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                const created = await onAddRemoteUrl({
                  url: directUrl,
                  title: directTitle,
                  artist: directArtist,
                  sourceType: directIsLive ? 'radio' : 'url',
                  isLive: directIsLive,
                });
                setBusy(false);
                if (created) handleClose();
              }}
              className="space-y-4"
            >
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1">
                  URL audio directe (MP3, WAV, MP4, AAC, Icecast)
                </label>
                <input
                  type="url"
                  required
                  value={directUrl}
                  onChange={(e) => setDirectUrl(e.target.value)}
                  placeholder="https://example.com/audio.mp3"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/12 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  value={directTitle}
                  onChange={(e) => setDirectTitle(e.target.value)}
                  placeholder="Titre"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/12 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
                />
                <input
                  type="text"
                  value={directArtist}
                  onChange={(e) => setDirectArtist(e.target.value)}
                  placeholder="Artiste"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-black/40 border border-white/12 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
                />
              </div>
              <label className="flex items-center gap-2.5 text-sm text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={directIsLive}
                  onChange={(e) => setDirectIsLive(e.target.checked)}
                  className="rounded border-white/20 bg-black/40 text-amber-500"
                />
                <span>Flux radio continu en direct</span>
              </label>
              <QualityFormatBar />
              <button
                type="submit"
                disabled={busy || !directUrl}
                className="w-full py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold text-sm disabled:opacity-50"
              >
                {busy ? 'Ajout...' : 'Ajouter le flux audio'}
              </button>
            </form>
          )}

          {statusMsg && (
            <div className="p-3 rounded-xl bg-emerald-500/12 border border-emerald-500/30 text-emerald-200 text-xs space-y-2">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>{statusMsg}</span>
              </div>
              {authFallbackUrl && (
                <a
                  href={authFallbackUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-amber-300 underline font-medium"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Ouvrir le lien dans le navigateur</span>
                </a>
              )}
            </div>
          )}

          {errorMsg && (
            <div
              ref={errorBannerRef}
              className="p-3 rounded-xl bg-red-500/12 border border-red-500/30 text-red-200 text-xs"
            >
              {errorMsg}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
