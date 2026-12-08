export function isWindowsDesktopApp(): boolean {
  if (typeof window === 'undefined') return false;
  const native = (
    window as unknown as { streamBridgeNative?: { isDesktopExe?: boolean } }
  ).streamBridgeNative;
  return Boolean(native?.isDesktopExe);
}

export function isMobilePlatform(): boolean {
  if (typeof window === 'undefined') return false;
  if (isWindowsDesktopApp()) return false;

  const cap = (
    window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }
  ).Capacitor;
  if (cap?.isNativePlatform?.()) return true;

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua)) {
    return true;
  }

  if (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches &&
    Math.min(window.innerWidth, window.innerHeight) < 900
  ) {
    return true;
  }

  return false;
}
