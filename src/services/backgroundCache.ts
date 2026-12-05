interface BackgroundCachePlugin {
  startBackgroundCache?: (opts: {
    completed?: number;
    total?: number;
    title?: string;
  }) => Promise<{ started?: boolean }>;
  updateBackgroundCache?: (opts: {
    completed: number;
    total: number;
    title?: string;
  }) => Promise<{ updated?: boolean }>;
  stopBackgroundCache?: () => Promise<{ stopped?: boolean }>;
}

function getBackgroundCachePlugin(): BackgroundCachePlugin | null {
  if (typeof window === 'undefined') return null;
  const cap = (
    window as unknown as {
      Capacitor?: {
        isNativePlatform?: () => boolean;
        Plugins?: { MediaVolume?: BackgroundCachePlugin };
      };
    }
  ).Capacitor;
  if (!cap?.isNativePlatform?.() || !cap.Plugins?.MediaVolume) return null;
  return cap.Plugins.MediaVolume;
}

let lastNotificationUpdateAt = 0;

export async function startBackgroundCacheService(
  total: number,
  title?: string
): Promise<void> {
  lastNotificationUpdateAt = Date.now();
  const plugin = getBackgroundCachePlugin();
  if (!plugin?.startBackgroundCache) return;
  try {
    await plugin.startBackgroundCache({
      completed: 0,
      total: Math.max(0, total),
      title: title || '',
    });
  } catch {
    // Best-effort foreground service start
  }
}

export function updateBackgroundCacheProgress(
  completed: number,
  total: number,
  title?: string,
  force = false
): void {
  const plugin = getBackgroundCachePlugin();
  if (!plugin?.updateBackgroundCache) return;
  const now = Date.now();
  if (!force && now - lastNotificationUpdateAt < 350 && completed < total) {
    return;
  }
  lastNotificationUpdateAt = now;
  try {
    void Promise.resolve(
      plugin.updateBackgroundCache({
        completed: Math.max(0, completed),
        total: Math.max(0, total),
        title: title || '',
      })
    ).catch(() => {});
  } catch {
    // Ignore background cache notification error
  }
}

export async function stopBackgroundCacheService(): Promise<void> {
  const plugin = getBackgroundCachePlugin();
  if (!plugin?.stopBackgroundCache) return;
  try {
    await plugin.stopBackgroundCache();
  } catch {
    // Ignore stop errors
  }
}

export async function runWithBackgroundCacheLock<T>(task: () => Promise<T>): Promise<T> {
  if (
    typeof navigator !== 'undefined' &&
    'locks' in navigator &&
    typeof navigator.locks?.request === 'function'
  ) {
    try {
      return await navigator.locks.request(
        'streambridge_offline_cache_lock',
        { mode: 'exclusive' },
        () => task()
      );
    } catch {
      // Fallback if Web Locks fails in restricted context
    }
  }
  return task();
}
