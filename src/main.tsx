import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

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
