import { memo } from 'react';
import {
  CheckCircle2,
  Heart,
  Home,
  Library,
  ListMusic,
  Plus,
  Search,
  Server,
  Settings,
  SlidersHorizontal,
} from 'lucide-react';
import { NavSection, Playlist } from '../types/audio';
import { BrandIcon } from './BrandIcon';

interface SidebarProps {
  activeSection: NavSection;
  selectedPlaylistId: string | null;
  playlists: Playlist[];
  favoriteCount: number;
  offlineCount: number;
  totalTracks: number;
  onSelectSection: (section: NavSection, playlistId?: string | null) => void;
  onOpenCreatePlaylist: () => void;
}

const DESKTOP_NAV: { id: NavSection; label: string; icon: typeof Home }[] = [
  { id: 'home', label: 'Accueil', icon: Home },
  { id: 'search', label: 'Rechercher', icon: Search },
  { id: 'library', label: 'Bibliothèque', icon: Library },
  { id: 'servers', label: 'Serveurs', icon: Server },
  { id: 'equalizer', label: 'Égaliseur', icon: SlidersHorizontal },
  { id: 'settings', label: 'Paramètres', icon: Settings },
];

const MOBILE_TABS: { id: NavSection; label: string; icon: typeof Home }[] = [
  { id: 'home', label: 'Accueil', icon: Home },
  { id: 'search', label: 'Chercher', icon: Search },
  { id: 'library', label: 'Biblio', icon: Library },
  { id: 'servers', label: 'Serveurs', icon: Server },
];

export const Sidebar = memo(function Sidebar({
  activeSection,
  selectedPlaylistId,
  playlists,
  favoriteCount,
  offlineCount,
  totalTracks,
  onSelectSection,
  onOpenCreatePlaylist,
}: SidebarProps) {
  return (
    <>
      {/* Desktop Left Rail */}
      <aside className="hidden lg:flex flex-col w-60 shrink-0 border-r border-white/8 bg-[#0D1015] h-full select-none">
        <div className="px-5 h-16 flex items-center gap-3 border-b border-white/6 shrink-0">
          <BrandIcon className="w-8 h-8 rounded-xl shadow-md" />
          <span className="font-display text-base font-bold tracking-tight text-zinc-100 whitespace-nowrap">
            StreamBridge
          </span>
        </div>

        <div className="p-3.5 flex-1 overflow-y-auto space-y-5">
          <nav aria-label="Navigation principale" className="space-y-0.5">
            {DESKTOP_NAV.map((item) => {
              const Icon = item.icon;
              const isActive = activeSection === item.id && !selectedPlaylistId;
              return (
                <button
                  key={item.id}
                  onClick={() => onSelectSection(item.id, null)}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-amber-500/12 text-amber-400'
                      : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04]'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </span>
                  {item.id === 'library' && (
                    <span className="font-mono-tabular text-xs text-zinc-500">
                      {totalTracks}
                    </span>
                  )}
                </button>
              );
            })}

            <div className="my-2 border-t border-white/6" />

            <button
              onClick={() => onSelectSection('playlists', 'favorites')}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                activeSection === 'playlists' && selectedPlaylistId === 'favorites'
                  ? 'bg-amber-500/12 text-amber-400'
                  : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04]'
              }`}
            >
              <span className="flex items-center gap-3">
                <Heart className="w-4 h-4 shrink-0" />
                <span>Titres likés</span>
              </span>
              <span className="font-mono-tabular text-xs text-zinc-500">
                {favoriteCount}
              </span>
            </button>

            <button
              onClick={() => onSelectSection('playlists', 'offline')}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                activeSection === 'playlists' && selectedPlaylistId === 'offline'
                  ? 'bg-emerald-500/12 text-emerald-400'
                  : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04]'
              }`}
            >
              <span className="flex items-center gap-3">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Hors ligne</span>
              </span>
              <span className="font-mono-tabular text-xs text-zinc-500">
                {offlineCount}
              </span>
            </button>
          </nav>

          <div className="pt-2 border-t border-white/6">
            <div className="flex items-center justify-between px-3 mb-1.5">
              <span className="text-xs font-medium text-zinc-500">Playlists</span>
              <button
                onClick={onOpenCreatePlaylist}
                aria-label="Créer une playlist"
                title="Créer une playlist"
                className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/6 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            {playlists.length === 0 ? (
              <button
                onClick={onOpenCreatePlaylist}
                className="w-full px-3 py-2 rounded-xl text-xs text-zinc-500 hover:text-zinc-300 hover:bg-white/[0.03] text-left transition-colors"
              >
                + Nouvelle playlist
              </button>
            ) : (
              <div className="space-y-0.5">
                {playlists.map((pl) => {
                  if (!pl || typeof pl.id !== 'string') return null;
                  const isActive =
                    activeSection === 'playlists' && selectedPlaylistId === pl.id;
                  const count = Array.isArray(pl.trackIds) ? pl.trackIds.length : 0;
                  return (
                    <button
                      key={pl.id}
                      onClick={() => onSelectSection('playlists', pl.id)}
                      className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-sm transition-colors ${
                        isActive
                          ? 'bg-white/8 text-zinc-100 font-medium'
                          : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <ListMusic className="w-3.5 h-3.5 shrink-0 text-zinc-500" />
                        <span className="truncate">{pl.name || 'Playlist'}</span>
                      </span>
                      <span className="font-mono-tabular text-xs text-zinc-600 ml-2 shrink-0">
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-white/6 text-xs text-zinc-500 flex items-center justify-between">
          <span>{totalTracks} titre{totalTracks > 1 ? 's' : ''}</span>
          <span className="text-emerald-400/90 font-mono-tabular">
            {offlineCount} hors ligne
          </span>
        </div>
      </aside>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Navigation mobile"
        style={{
          height: 'calc(54px + var(--safe-bottom))',
          paddingBottom: 'var(--safe-bottom)',
        }}
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#090A0D]/95 backdrop-blur-lg border-t border-white/8 grid grid-cols-4 items-center px-1"
      >
        {MOBILE_TABS.map((item) => {
          const Icon = item.icon;
          const isActive =
            activeSection === item.id ||
            (item.id === 'library' && activeSection === 'playlists');
          return (
            <button
              key={item.id}
              onClick={() => onSelectSection(item.id, null)}
              className={`flex flex-col items-center justify-center min-h-[44px] transition-colors ${
                isActive ? 'text-white' : 'text-zinc-500 hover:text-zinc-300'
              }`}
            >
              <Icon className={`w-5 h-5 ${isActive ? 'text-amber-400' : ''}`} />
              <span className="text-[10px] font-medium mt-0.5 leading-none">
                {item.label}
              </span>
            </button>
          );
        })}
      </nav>
    </>
  );
});
