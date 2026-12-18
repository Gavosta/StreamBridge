import { memo, useEffect, useState } from 'react';
import { Disc3, Radio, Music2, Link2 } from 'lucide-react';
import { AudioSourceType } from '../types/audio';
import {
  getCachedOfflineArtworkUrlSync,
  getOfflineArtworkUrl,
} from '../services/offlineStore';
import { generateTrackGradient } from '../utils/formatters';

interface TrackArtworkProps {
  trackId?: string;
  artworkUrl?: string;
  hasCachedArtwork?: boolean;
  priority?: boolean;
  title: string;
  sourceType: AudioSourceType;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  isPlaying?: boolean;
  className?: string;
}

const SIZE_CLASSES = {
  sm: 'w-10 h-10 rounded-lg',
  md: 'w-12 h-12 rounded-xl',
  lg: 'w-16 h-16 rounded-xl',
  xl: 'w-44 h-44 sm:w-52 sm:h-52 rounded-2xl',
};

export const TrackArtwork = memo(function TrackArtwork({
  trackId,
  artworkUrl,
  hasCachedArtwork = false,
  priority = false,
  title,
  sourceType,
  size = 'md',
  isPlaying = false,
  className = '',
}: TrackArtworkProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [proxyRetryTick, setProxyRetryTick] = useState(0);
  const [resolvedCached, setResolvedCached] = useState<{
    trackId: string;
    url: string;
  } | null>(null);

  const syncCachedUrl = trackId ? getCachedOfflineArtworkUrlSync(trackId) : null;

  useEffect(() => {
    if (!trackId || !hasCachedArtwork || syncCachedUrl) return;
    let active = true;
    void getOfflineArtworkUrl(trackId).then((url) => {
      if (active && url) {
        setResolvedCached({ trackId, url });
      }
    });
    return () => {
      active = false;
    };
  }, [trackId, hasCachedArtwork, syncCachedUrl]);

  const asyncCachedUrl =
    trackId && resolvedCached?.trackId === trackId ? resolvedCached.url : null;
  const effectiveUrl =
    syncCachedUrl ||
    (artworkUrl?.startsWith('blob:') ? artworkUrl : asyncCachedUrl) ||
    artworkUrl;
  const hasFailed = !effectiveUrl || failedUrl === effectiveUrl;

  useEffect(() => {
    if (!failedUrl || !failedUrl.startsWith('/api/proxy/stream?')) return;
    const handleProxyReady = () => {
      setFailedUrl(null);
      setProxyRetryTick((n) => n + 1);
    };
    window.addEventListener('streambridge-proxy-ready', handleProxyReady);
    return () => {
      window.removeEventListener('streambridge-proxy-ready', handleProxyReady);
    };
  }, [failedUrl]);

  const renderFallbackIcon = () => {
    const iconSize = size === 'xl' ? 'w-12 h-12' : size === 'lg' ? 'w-6 h-6' : 'w-4 h-4';
    switch (sourceType) {
      case 'radio':
        return <Radio className={`${iconSize} text-amber-300/80`} />;
      case 'url':
        return <Link2 className={`${iconSize} text-zinc-300/80`} />;
      case 'local':
        return <Music2 className={`${iconSize} text-amber-200/80`} />;
      case 'plex':
        return <Disc3 className={`${iconSize} text-amber-400`} />;
      case 'kodi':
        return <Disc3 className={`${iconSize} text-[#17B2E7]`} />;
      case 'amazon':
        return <Music2 className={`${iconSize} text-[#00A8E1]`} />;
      case 'subsonic':
        return <Disc3 className={`${iconSize} text-amber-400`} />;
      case 'playon':
        return <Music2 className={`${iconSize} text-orange-400`} />;
      default:
        return (
          <Disc3
            className={`${iconSize} text-zinc-300/80 ${isPlaying ? 'animate-spin' : ''}`}
            style={{ animationDuration: '8s' }}
          />
        );
    }
  };

  const safeTitle = typeof title === 'string' ? title : '';

  return (
    <div
      className={`relative shrink-0 overflow-hidden bg-zinc-900 border border-white/8 flex items-center justify-center ${SIZE_CLASSES[size]} ${className}`}
      style={{
        background: hasFailed ? generateTrackGradient(safeTitle) : undefined,
      }}
    >
      {!hasFailed && effectiveUrl ? (
        <img
          key={`${trackId || ''}:${effectiveUrl}:${proxyRetryTick}`}
          src={effectiveUrl}
          alt={`${safeTitle} artwork`}
          loading={priority ? 'eager' : 'lazy'}
          decoding={priority ? 'sync' : 'async'}
          referrerPolicy="no-referrer"
          onError={() => setFailedUrl(effectiveUrl)}
          className="w-full h-full object-cover"
        />
      ) : (
        <div className="flex items-center justify-center w-full h-full">
          {renderFallbackIcon()}
        </div>
      )}
    </div>
  );
});
