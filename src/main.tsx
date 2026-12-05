import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import { confirmNativeOtaBoot } from './services/githubOta';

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

detectAndroidShell();
if (typeof window !== 'undefined') {
  window.addEventListener('DOMContentLoaded', detectAndroidShell, { once: true });
  setTimeout(detectAndroidShell, 250);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

if (typeof window !== 'undefined') {
  (window as unknown as { __STREAMBRIDGE_BOOTED__?: boolean }).__STREAMBRIDGE_BOOTED__ = true;
  try {
    sessionStorage.removeItem('sb_sw_purged_v1');
    sessionStorage.removeItem('sb_ota_rolled_back_v1');
  } catch {
    // Ignore sessionStorage restrictions
  }
  void confirmNativeOtaBoot();

  if ('serviceWorker' in navigator) {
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
}
