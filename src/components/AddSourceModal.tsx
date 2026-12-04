import { useRef, useState } from 'react';
import { FolderOpen, Link2, Radio, Upload, X } from 'lucide-react';
import { AudioSourceType } from '../types/audio';

interface AddSourceModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportFiles: (files: FileList | File[]) => Promise<void>;
  onAddRemoteUrl: (input: {
    url: string;
    title: string;
    artist: string;
    album?: string;
    sourceType: AudioSourceType;
    isLive: boolean;
    genre?: string;
  }) => Promise<unknown>;
}

export function AddSourceModal({
  isOpen,
  onClose,
  onImportFiles,
  onAddRemoteUrl,
}: AddSourceModalProps) {
  const [tab, setTab] = useState<'local' | 'url'>('local');
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [genre, setGenre] = useState('');
  const [isLive, setIsLive] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  const handleFileChange = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setIsSubmitting(true);
    await onImportFiles(files);
    setIsSubmitting(false);
    onClose();
  };

  const handleUrlSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    setIsSubmitting(true);
    const created = await onAddRemoteUrl({
      url,
      title,
      artist,
      sourceType: isLive ? 'radio' : 'url',
      isLive,
      genre,
    });
    setIsSubmitting(false);
    if (created) {
      setUrl('');
      setTitle('');
      setArtist('');
      setGenre('');
      setIsLive(false);
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Add audio source"
    >
      <div className="w-full max-w-lg rounded-2xl bg-[#141820] border border-white/12 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/8">
          <h2 className="font-display text-lg font-semibold text-zinc-100">
            Add Audio Source
          </h2>
          <button
            onClick={onClose}
            aria-label="Close modal"
            className="p-2 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/6 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6">
          {/* Segmented Source Selector */}
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-black/40 border border-white/6 mb-6">
            <button
              type="button"
              onClick={() => setTab('local')}
              className={`py-2 px-3 rounded-lg text-sm font-medium flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
                tab === 'local'
                  ? 'bg-zinc-800 text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <FolderOpen className="w-4 h-4" />
              <span>Local Audio Files</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('url')}
              className={`py-2 px-3 rounded-lg text-sm font-medium flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
                tab === 'url'
                  ? 'bg-zinc-800 text-zinc-100'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Link2 className="w-4 h-4" />
              <span>Stream / HTTP URL</span>
            </button>
          </div>

          {tab === 'local' ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                void handleFileChange(e.dataTransfer.files);
              }}
              className={`border-2 border-dashed rounded-xl p-8 text-center transition-colors ${
                dragActive
                  ? 'border-amber-400 bg-amber-500/8'
                  : 'border-white/12 bg-black/20'
              }`}
            >
              <div className="w-12 h-12 rounded-xl bg-amber-500/12 text-amber-400 flex items-center justify-center mx-auto mb-4">
                <Upload className="w-6 h-6" />
              </div>
              <p className="text-sm font-medium text-zinc-100">
                Drop audio files here, or browse your device
              </p>
              <p className="text-xs text-zinc-400 mt-1.5">
                Supports MP3, WAV, FLAC, M4A, AAC, and OGG. Files stay local in your browser.
              </p>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="audio/*,.mp3,.wav,.flac,.m4a,.ogg,.aac"
                onChange={(e) => void handleFileChange(e.target.files)}
                className="hidden"
              />
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => fileInputRef.current?.click()}
                className="mt-5 px-5 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-medium text-sm transition-colors disabled:opacity-50"
              >
                {isSubmitting ? 'Importing...' : 'Select Audio Files'}
              </button>
            </div>
          ) : (
            <form onSubmit={(e) => void handleUrlSubmit(e)} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Audio Stream URL (MP3, AAC, WAV, Icecast, OGG)
                </label>
                <input
                  type="url"
                  required
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://example.com/audio/session.mp3"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-black/40 border border-white/12 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Title
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Track or Station Name"
                    className="w-full px-3.5 py-2 rounded-lg bg-black/40 border border-white/12 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Artist / Broadcaster
                  </label>
                  <input
                    type="text"
                    value={artist}
                    onChange={(e) => setArtist(e.target.value)}
                    placeholder="Artist or Location"
                    className="w-full px-3.5 py-2 rounded-lg bg-black/40 border border-white/12 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-1">
                <label className="flex items-center gap-2.5 cursor-pointer text-sm text-zinc-300">
                  <input
                    type="checkbox"
                    checked={isLive}
                    onChange={(e) => setIsLive(e.target.checked)}
                    className="rounded border-white/20 bg-black/40 text-amber-500 focus:ring-amber-500"
                  />
                  <Radio className="w-4 h-4 text-amber-400" />
                  <span>Continuous live radio stream</span>
                </label>

                <input
                  type="text"
                  value={genre}
                  onChange={(e) => setGenre(e.target.value)}
                  placeholder="Genre (optional)"
                  className="w-36 px-3 py-1.5 rounded-lg bg-black/40 border border-white/12 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-white/8">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-lg text-sm text-zinc-300 hover:bg-white/6 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting || !url.trim()}
                  className="px-5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-medium text-sm transition-colors disabled:opacity-50"
                >
                  {isSubmitting ? 'Adding...' : 'Add Stream'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
