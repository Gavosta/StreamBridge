import { Component, type ErrorInfo, type ReactNode, StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import { confirmNativeOtaBoot, rollbackNativeOta } from './services/githubOta';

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
  const isAndroidWebView =
    /Android/i.test(ua) &&
    (/; wv\)/i.test(ua) ||
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1' ||
      window.location.protocol === 'capacitor:' ||
      window.location.protocol === 'file:' ||
      document.referrer.startsWith('android-app://') ||
      window.matchMedia('(display-mode: standalone)').matches);

  if (isCapacitorAndroid || isAndroidWebView) {
    document.documentElement.classList.add('is-android-shell');
  }
}

interface ErrorBoundaryState {
  hasError: boolean;
}

class AppErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    try {
      if (isNativeAppShell() && !sessionStorage.getItem('sb_ota_rolled_back_v1')) {
        sessionStorage.setItem('sb_ota_rolled_back_v1', '1');
        void rollbackNativeOta();
      }
    } catch {
      // Ignore recovery trigger errors
    }
  }

  private handleRepair = () => {
    void rollbackNativeOta().then((rolledBack) => {
      if (!rolledBack) {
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
            <button
              type="button"
              onClick={this.handleRepair}
              className="w-full rounded-xl bg-[#92d813] text-[#090A0D] font-bold text-sm py-3 px-4 cursor-pointer"
            >
              Réparer et relancer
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
