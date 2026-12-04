import { useRef } from 'react';
import { Disc3, FolderOpen, Link2, Radio, Upload } from 'lucide-react';
import { AudioSourceType, Track } from '../types/audio';

interface SourcesOverviewProps {
  tracks: Track[];
  onImportFiles: (files: FileList | File[]) => Promise<void>;
  onOpenUrlModal: () => void;
  onJumpToSourceFilter: (source: AudioSourceType) => void;
  onJumpToRadio: () => void;
}

export function SourcesOverview({
  tracks,
  onImportFiles,
  onOpenUrlModal,
  onJumpToSourceFilter,
  onJumpToRadio,
}: SourcesOverviewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const countBySource = (type: AudioSourceType) =>
    tracks.filter((t) => t.sourceType === type).length;

  const sourceCards = [
    {
      type: 'local' as const,
      title: 'Local Device Files',
      description: 'MP3, WAV, FLAC, M4A, and OGG played directly from local storage.',
      count: countBySource('local'),
      icon: FolderOpen,
      actionLabel: 'Browse Library',
      onClick: () => onJumpToSourceFilter('local'),
    },
    {
      type: 'url' as const,
      title: 'Remote Stream URLs',
      description: 'Direct HTTP/HTTPS audio tracks, podcasts, and custom media endpoints.',
      count: countBySource('url'),
      icon: Link2,
      actionLabel: 'View URL Streams',
      onClick: () => onJumpToSourceFilter('url'),
    },
    {
      type: 'radio' as const,
      title: 'Live Internet Radio',
      description: 'Continuous Icecast/Shoutcast HTTPS broadcasts from the Radio Directory.',
      count: countBySource('radio'),
      icon: Radio,
      actionLabel: 'Explore Directory',
      onClick: onJumpToRadio,
    },
    {
      type: 'library' as const,
      title: 'Built-in Studio Audio',
      description: 'Offline Web Audio synthesized WAV sessions ready with zero latency.',
      count: countBySource('library'),
      icon: Disc3,
      actionLabel: 'Open Studio Audio',
      onClick: () => onJumpToSourceFilter('library'),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-zinc-100">
            Audio Sources
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Bridge local audio files, remote HTTP streams, and live radio into one unified library.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="audio/*,.mp3,.wav,.flac,.m4a,.ogg,.aac"
            onChange={(e) => {
              if (e.target.files?.length) {
                void onImportFiles(e.target.files);
                e.target.value = '';
              }
            }}
            className="hidden"
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-medium text-sm flex items-center gap-2 transition-colors whitespace-nowrap"
          >
            <Upload className="w-4 h-4" />
            <span>Import Local Files</span>
          </button>
          <button
            onClick={onOpenUrlModal}
            className="px-4 py-2 rounded-lg border border-white/12 bg-white/[0.03] hover:bg-white/6 text-zinc-200 font-medium text-sm flex items-center gap-2 transition-colors whitespace-nowrap"
          >
            <Link2 className="w-4 h-4" />
            <span>Add Stream URL</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {sourceCards.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.type}
              className="rounded-2xl border border-white/8 bg-[#12151C] p-6 flex flex-col justify-between gap-5"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2.5">
                    <Icon className="w-4 h-4 text-amber-400" />
                    <h2 className="font-display text-base font-semibold text-zinc-100">
                      {card.title}
                    </h2>
                  </div>
                  <p className="text-sm text-zinc-400 leading-relaxed">
                    {card.description}
                  </p>
                </div>

                <span className="font-mono-tabular text-2xl font-semibold text-zinc-100 shrink-0">
                  {card.count}
                </span>
              </div>

              <div className="pt-3 border-t border-white/6 flex items-center justify-between">
                <span className="text-xs text-zinc-500">
                  {card.count === 1 ? '1 active source' : `${card.count} active sources`}
                </span>
                <button
                  onClick={card.onClick}
                  className="text-xs font-medium text-amber-400 hover:text-amber-300 transition-colors"
                >
                  {card.actionLabel} →
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
