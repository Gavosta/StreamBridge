import { Component, type ErrorInfo, type ReactNode, StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import {
  confirmNativeOtaBoot,
  hasActiveNativeOtaBundle,
  rollbackNativeOta,
} from './services/githubOta';

function isNativeAppShell(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string };
    streamBridgeNative?: { isDesktopExe?: boolean };
  };
  if (win.Capacitor?.isNativePlatform?.()) return true;
  if (win.streamBridgeNative?.isDesktopExe) return true;
  const ua = navigator.userAgent || '';
  return (
    /Android/i.test(ua) &&
    (/; wv\)/i.test(ua) ||
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1' ||
      window.location.protocol === 'capacitor:' ||
      window.location.protocol === 'file:' ||
      document.referrer.startsWith('android-app://'))
  );
}

function detectAndroidShell() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const win = window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string };
  };
  const ua = navigator.userAgent || '';
  const isCapacitorAndroid =
    Boolean(win.Capacitor) &&
    (win.Capacitor?.getPlatform?.() === 'android' ||
      Boolean(win.Capacitor?.isNativePlatform?.() && /Android/i.test(ua)));
  const isStandalone =
    typeof window.matchMedia === 'function' &&
    Boolean(window.matchMedia('(display-mode: standalone)')?.matches);
  const isAndroidWebView =
    /Android/i.test(ua) &&
    (/; wv\)/i.test(ua) ||
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1' ||
      window.location.protocol === 'capacitor:' ||
      window.location.protocol === 'file:' ||
      document.referrer.startsWith('android-app://') ||
      isStandalone);

  if (isCapacitorAndroid || isAndroidWebView) {
    document.documentElement.classList.add('is-android-shell');
  }
}

const STREAMBRIDGE_ARRAY_KEYS = [
  'streambridge_tracks_v2',
  'streambridge_playlists_v2',
  'streambridge_favorites_v2',
  'streambridge_eq_bands_v2',
  'streambridge_recent_v2',
  'streambridge_servers_v2',
];

const STREAMBRIDGE_OBJECT_KEYS = [
  'streambridge_cache_options_v2',
  'streambridge_home_settings_v2',
  'streambridge_ota_state_v1',
];

const PRESERVED_CORE_KEYS = new Set([
  'streambridge_servers_v2',
  'streambridge_playlists_v2',
  'streambridge_tracks_v2',
  'streambridge_favorites_v2',
  'streambridge_recent_v2',
  'streambridge_plex_cid',
  'streambridge_github_repo_v1',
  'streambridge_ota_autocheck_v1',
  'streambridge_ota_state_v1',
  'streambridge_plex_genre_sync_v1',
  'streambridge_vault_ts_v1',
]);

function repairCorruptedLocalStorage(resetUiAndPrefs: boolean): boolean {
  let modified = false;
  try {
    if (resetUiAndPrefs) {
      for (const k of Object.keys(localStorage)) {
        if (k.startsWith('streambridge_') && !PRESERVED_CORE_KEYS.has(k)) {
          localStorage.removeItem(k);
          modified = true;
        }
      }
      // Also clean only genuinely unparseable core entries without wiping valid servers/cloud
      for (const k of PRESERVED_CORE_KEYS) {
        const raw = localStorage.getItem(k);
        if (!raw) continue;
        if (k === 'streambridge_plex_cid' || k === 'streambridge_vault_ts_v1') continue;
        try {
          JSON.parse(raw);
        } catch {
          localStorage.removeItem(k);
          modified = true;
        }
      }
      return modified;
    }

    for (const key of STREAMBRIDGE_ARRAY_KEYS) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) {
          localStorage.removeItem(key);
          modified = true;
        } else {
          const cleaned = parsed.filter((item) => item !== null && item !== undefined);
          if (cleaned.length !== parsed.length) {
            localStorage.setItem(key, JSON.stringify(cleaned));
            modified = true;
          }
        }
      } catch {
        localStorage.removeItem(key);
        modified = true;
      }
    }

    for (const key of STREAMBRIDGE_OBJECT_KEYS) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          localStorage.removeItem(key);
          modified = true;
        }
      } catch {
        localStorage.removeItem(key);
        modified = true;
      }
    }
  } catch {
    // Ignore localStorage restrictions
  }
  return modified;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

class AppErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, errorMessage: '' };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const msg =
      error instanceof Error
        ? error.message || error.name
        : typeof error === 'string'
        ? error
        : 'Erreur inconnue';
    return { hasError: true, errorMessage: msg };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    try {
      (window as unknown as { __STREAMBRIDGE_BOOTED__?: boolean }).__STREAMBRIDGE_BOOTED__ = true;
      if (!sessionStorage.getItem('sb_storage_repaired_v1')) {
        sessionStorage.setItem('sb_storage_repaired_v1', '1');
        const didModifyStorage = repairCorruptedLocalStorage(false);
        void hasActiveNativeOtaBundle().then((hasOta) => {
          if (hasOta && !sessionStorage.getItem('sb_ota_rolled_back_v1')) {
            sessionStorage.setItem('sb_ota_rolled_back_v1', '1');
            void rollbackNativeOta();
          } else if (didModifyStorage) {
            window.location.reload();
          }
        });
        return;
      }

      if (isNativeAppShell() && !sessionStorage.getItem('sb_ota_rolled_back_v1')) {
        void hasActiveNativeOtaBundle().then((hasOta) => {
          if (hasOta) {
            sessionStorage.setItem('sb_ota_rolled_back_v1', '1');
            void rollbackNativeOta();
          }
        });
      }
    } catch {
      // Ignore recovery trigger errors
    }
  }

  private handleRepair = () => {
    const alreadyTriedSoft = Boolean(sessionStorage.getItem('sb_soft_repair_clicked_v1'));
    try {
      sessionStorage.setItem('sb_soft_repair_clicked_v1', '1');
    } catch {
      // Ignore
    }
    repairCorruptedLocalStorage(alreadyTriedSoft);
    void hasActiveNativeOtaBundle().then((hasOta) => {
      if (hasOta) {
        void rollbackNativeOta().then((rolledBack) => {
          if (!rolledBack) window.location.reload();
        });
      } else {
        window.location.reload();
      }
    });
  };

  private handleFullLocalReset = () => {
    repairCorruptedLocalStorage(true);
    try {
      sessionStorage.removeItem('sb_storage_repaired_v1');
      sessionStorage.removeItem('sb_soft_repair_clicked_v1');
    } catch {
      // Ignore
    }
    void hasActiveNativeOtaBundle().then((hasOta) => {
      if (hasOta) {
        void rollbackNativeOta().then((rolledBack) => {
          if (!rolledBack) window.location.reload();
        });
      } else {
        window.location.reload();
      }
    });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6 bg-[#090A0D] text-zinc-100 text-center">
          <div className="max-w-sm w-full rounded-2xl border border-white/10 bg-[#12151C] p-6 space-y-4">
            <h1 className="text-base font-bold">Erreur de démarrage</h1>
            <p className="text-sm text-zinc-400">
              Une donnée locale ou une mise à jour empêche l’affichage de l’interface.
            </p>
            {this.state.errorMessage && (
              <div className="rounded-lg bg-black/40 border border-white/8 px-3 py-2 text-[11px] font-mono text-zinc-400 break-words">
                {this.state.errorMessage}
              </div>
            )}
            <button
              type="button"
              onClick={this.handleRepair}
              className="w-full rounded-xl bg-[#92d813] text-[#090A0D] font-bold text-sm py-3 px-4 cursor-pointer"
            >
              Réparer et relancer
            </button>
            <button
              type="button"
              onClick={this.handleFullLocalReset}
              className="w-full rounded-xl border border-white/12 bg-white/5 text-zinc-300 font-medium text-xs py-2.5 px-4 cursor-pointer"
            >
              Réinitialiser les réglages locaux
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function BootCommitMarker({ children }: { children: ReactNode }) {
  useEffect(() => {
    (window as unknown as { __STREAMBRIDGE_BOOTED__?: boolean }).__STREAMBRIDGE_BOOTED__ = true;
    try {
      sessionStorage.removeItem('sb_sw_purged_v1');
      sessionStorage.removeItem('sb_ota_rolled_back_v1');
      sessionStorage.removeItem('sb_storage_repaired_v1');
      sessionStorage.removeItem('sb_soft_repair_clicked_v1');
    } catch {
      // Ignore sessionStorage restrictions
    }
    void confirmNativeOtaBoot();
  }, []);

  return <>{children}</>;
}

detectAndroidShell();
if (typeof window !== 'undefined') {
  window.addEventListener('DOMContentLoaded', detectAndroidShell, { once: true });
  setTimeout(detectAndroidShell, 250);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <BootCommitMarker>
        <App />
      </BootCommitMarker>
    </AppErrorBoundary>
  </StrictMode>
);

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  if (isNativeAppShell()) {
    void navigator.serviceWorker
      .getRegistrations()
      .then((regs) => Promise.all(regs.map((r) => r.unregister())))
      .catch(() => {});
  } else if (import.meta.env.PROD) {
    window.addEventListener('load', () => {
      void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
    });
  }
}
