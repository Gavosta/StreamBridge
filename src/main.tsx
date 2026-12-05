import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

function detectAndroidShell() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const win = window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string };
  };
  const isCapacitorAndroid =
    Boolean(win.Capacitor?.isNativePlatform?.()) &&
    win.Capacitor?.getPlatform?.() === 'android';
  const isAndroidWebView =
    /Android/i.test(navigator.userAgent) &&
    (window.location.hostname === 'localhost' ||
      window.location.protocol === 'capacitor:' ||
      window.matchMedia('(display-mode: standalone)').matches);

  if (isCapacitorAndroid || isAndroidWebView) {
    document.documentElement.classList.add('is-android-shell');
  }
}

detectAndroidShell();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
