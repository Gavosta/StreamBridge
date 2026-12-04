import {
  AudioLines,
  FolderPlus,
  Heart,
  Library,
  ListMusic,
  Plus,
  Radio,
  SlidersHorizontal,
} from 'lucide-react';
import { NavSection, Playlist } from '../types/audio';

interface SidebarProps {
  activeSection: NavSection;
  selectedPlaylistId: string | null;
  playlists: Playlist[];
  favoriteCount: number;
  totalTracks: number;
  onSelectSection: (section: NavSection, playlistId?: string | null) => void;
  onOpenAddSource: () => void;
  onOpenCreatePlaylist: () => void;
}

export function Sidebar({
  activeSection,
  selectedPlaylistId,
  playlists,
  favoriteCount,
  totalTracks,
  onSelectSection,
  onOpenAddSource,
  onOpenCreatePlaylist,
}: SidebarProps) {
  const navItems: { id: NavSection; label: string; icon: typeof Library }[] = [
    { id: 'library', label: 'Library', icon: Library },
    { id: 'sources', label: 'Sources', icon: FolderPlus },
    { id: 'radio', label: 'Radio', icon: Radio },
    { id: 'equalizer', label: 'Equalizer', icon: SlidersHorizontal },
  ];

  return (
    <>
      {/* Desktop Left Rail */}
      <aside className="hidden lg:flex flex-col w-64 shrink-0 border-r border-white/8 bg-[#0E1116] h-full select-none">
        <div className="px-6 pt-6 pb-5 flex items-center gap-3 border-b border-white/6">
          <div className="w-8 h-8 rounded-lg bg-amber-500 flex items-center justify-center text-zinc-950 shrink-0">
            <AudioLines className="w-4 h-4 stroke-[2.4]" />
          </div>
          <span className="font-display text-lg font-semibold tracking-tight text-zinc-100 whitespace-nowrap">
            StreamBridge
          </span>
        </div>

        <div className="p-4 flex-1 overflow-y-auto space-y-6">
          <nav aria-label="Primary navigation" className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeSection === item.id && !selectedPlaylistId;
              return (
                <button
                  key={item.id}
                  onClick={() => onSelectSection(item.id, null)}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-amber-500/12 text-amber-400'
                      : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/4'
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

            <button
              onClick={() => onSelectSection('playlists', 'favorites')}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                activeSection === 'playlists' && selectedPlaylistId === 'favorites'
                  ? 'bg-amber-500/12 text-amber-400'
                  : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/4'
              }`}
            >
              <span className="flex items-center gap-3">
                <Heart className="w-4 h-4 shrink-0" />
                <span>Favorites</span>
              </span>
              <span className="font-mono-tabular text-xs text-zinc-500">
                {favoriteCount}
              </span>
            </button>
          </nav>

          <div className="pt-2 border-t border-white/6">
            <div className="flex items-center justify-between px-3 mb-2">
              <span className="text-xs font-medium text-zinc-500">Playlists</span>
              <button
                onClick={onOpenCreatePlaylist}
                aria-label="Create playlist"
                className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/6 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="space-y-1">
              {playlists.map((pl) => {
                const isActive =
                  activeSection === 'playlists' && selectedPlaylistId === pl.id;
                return (
                  <button
                    key={pl.id}
                    onClick={() => onSelectSection('playlists', pl.id)}
                    className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm transition-colors ${
                      isActive
                        ? 'bg-white/8 text-zinc-100 font-medium'
                        : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/4'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <ListMusic className="w-3.5 h-3.5 shrink-0 text-zinc-500" />
                      <span className="truncate">{pl.name}</span>
                    </span>
                    <span className="font-mono-tabular text-xs text-zinc-600 ml-2 shrink-0">
                      {pl.trackIds.length}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="p-4 border-t border-white/6">
          <button
            onClick={onOpenAddSource}
            className="w-full py-2.5 px-4 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-medium text-sm flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>Add Audio Source</span>
          </button>
        </div>
      </aside>

      {/* Mobile Bottom Navigation (compact <= 56px to respect mobile sticky budget) */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-14 bg-[#0E1116]/95 backdrop-blur-md border-t border-white/10 grid grid-cols-5 items-center px-1"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeSection === item.id && !selectedPlaylistId;
          return (
            <button
              key={item.id}
              onClick={() => onSelectSection(item.id, null)}
              className={`flex flex-col items-center justify-center min-h-[44px] transition-colors ${
                isActive ? 'text-amber-400' : 'text-zinc-400'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[10px] font-medium mt-0.5 leading-none">
                {item.label}
              </span>
            </button>
          );
        })}
        <button
          onClick={() => onSelectSection('playlists', playlists[0]?.id ?? 'favorites')}
          className={`flex flex-col items-center justify-center min-h-[44px] transition-colors ${
            activeSection === 'playlists' ? 'text-amber-400' : 'text-zinc-400'
          }`}
        >
          <ListMusic className="w-5 h-5" />
          <span className="text-[10px] font-medium mt-0.5 leading-none">
            Playlists
          </span>
        </button>
      </nav>
    </>
  );
}
