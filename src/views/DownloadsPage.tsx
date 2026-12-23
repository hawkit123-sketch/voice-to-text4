'use client';

import React, { useMemo, useState } from 'react';
import { Download, Search, Trash2 } from 'lucide-react';
import { WaveformPlayer } from '../components/WaveformPlayer.tsx';
import { deleteRecording } from '../lib/api.ts';
import { RECORDING_CATEGORY_LABELS } from '../lib/catalog.ts';
import { formatBytes, formatDuration, formatRelativeDate } from '../lib/format.ts';
import type { AudioRecording, DownloadLogItem, WorkspaceData } from '../types.ts';

interface DownloadsPageProps {
  recordings: AudioRecording[];
  downloadLog: DownloadLogItem[];
  onWorkspaceUpdate: (ws: WorkspaceData) => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
  onRefreshWorkspace: () => void;
}

const CATEGORIES = [
  { id: 'all', label: 'All files' },
  { id: 'generated-speech', label: 'Generated speech' },
  { id: 'extracted-audio', label: 'Extracted audio' },
  { id: 'speaker-recording', label: 'Speakers' },
  { id: 'separated-track', label: 'Separated tracks' },
  { id: 'noise-reduced', label: 'Noise-reduced' },
  { id: 'voice-changed', label: 'Changed voices' },
] as const;

export function DownloadsPage({
  recordings,
  downloadLog,
  onWorkspaceUpdate,
  onNotify,
  onRefreshWorkspace,
}: DownloadsPageProps) {
  const [category, setCategory] = useState<string>('all');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return recordings.filter((rec) => {
      if (category !== 'all' && rec.category !== category) return false;
      if (!q) return true;
      return (
        rec.title.toLowerCase().includes(q) ||
        (rec.voiceName || '').toLowerCase().includes(q) ||
        (rec.sourceLabel || '').toLowerCase().includes(q)
      );
    });
  }, [recordings, category, query]);

  const handleDelete = async (id: string) => {
    try {
      const ws = await deleteRecording(id);
      onWorkspaceUpdate(ws);
      onNotify('success', 'Recording removed from library.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Could not delete recording.');
    }
  };

  return (
    <div className="space-y-7 pb-8">
      <div>
        <h1 className="font-display text-3xl font-bold text-white">Downloads Center</h1>
        <p className="mt-1 text-sm text-slate-400">
          Preview every recording before downloading in MP3 or WAV format.
        </p>
      </div>

      {/* Search & Category Filters */}
      <div className="space-y-3">
        <div className="relative max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter audio files..."
            className="w-full rounded-lg border border-slate-400/20 bg-[#0b1020] py-2 pr-3 pl-9 text-sm text-white placeholder-slate-500 focus:border-violet-400 focus:outline-none"
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setCategory(cat.id)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                category === cat.id
                  ? 'border-violet-400/50 bg-violet-600/25 text-white'
                  : 'border-slate-400/15 bg-[#0b1020] text-slate-400 hover:text-white'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>
      </div>

      {/* Previewable Recordings List */}
      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-400/20 bg-[#0b1020] px-6 py-14 text-center">
          <Download className="mx-auto mb-3 h-7 w-7 text-slate-500" />
          <p className="font-display text-base font-semibold text-white">
            No audio files in this category yet
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Generate speech, upload videos, detect speakers, separate tracks, or transform voices to fill your Download Center.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((rec) => {
            const audioUrl = rec.audioMp3?.url || rec.audioWav?.url || '';
            const label = RECORDING_CATEGORY_LABELS[rec.category] || 'Audio';
            return (
              <div key={rec.id} className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                  <p className="text-xs text-slate-400 tabular-nums">
                    {label} · {formatDuration(rec.duration)} · {formatRelativeDate(rec.createdAt)}
                    {rec.audioMp3 ? ` · MP3 ${formatBytes(rec.audioMp3.sizeBytes)}` : ''}
                    {rec.audioWav ? ` · WAV ${formatBytes(rec.audioWav.sizeBytes)}` : ''}
                  </p>
                  <button
                    type="button"
                    onClick={() => handleDelete(rec.id)}
                    className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Remove
                  </button>
                </div>
                <WaveformPlayer
                  title={rec.title}
                  subtitle={rec.mode || rec.sourceLabel || rec.voiceName}
                  audioUrl={audioUrl}
                  mp3DownloadUrl={rec.audioMp3?.url}
                  wavDownloadUrl={rec.audioWav?.url}
                  downloadKind={label}
                  peaks={rec.peaks}
                  durationHint={rec.duration}
                  onDownloadLogged={onRefreshWorkspace}
                />
              </div>
            );
          })}
        </div>
      )}

      {/* Download History Table */}
      {downloadLog.length > 0 && (
        <section className="rounded-xl border border-slate-400/15 bg-[#0b1020] p-5 sm:p-6">
          <h2 className="mb-4 font-display text-lg font-semibold text-white">
            Export history ({downloadLog.length})
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-400/12 text-xs text-slate-400">
                  <th className="pb-3 font-medium">File</th>
                  <th className="pb-3 font-medium">Category</th>
                  <th className="pb-3 font-medium">Format</th>
                  <th className="pb-3 text-right font-medium">Size</th>
                  <th className="pb-3 text-right font-medium">Exported</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-400/10">
                {downloadLog.slice(0, 25).map((item) => (
                  <tr key={item.id}>
                    <td className="py-3 pr-4 font-medium text-slate-100">{item.title}</td>
                    <td className="py-3 pr-4 text-slate-400">{item.category}</td>
                    <td className="py-3 pr-4 font-mono text-xs text-sky-300">{item.format}</td>
                    <td className="py-3 pr-4 text-right font-mono text-xs tabular-nums text-slate-400">
                      {formatBytes(item.sizeBytes)}
                    </td>
                    <td className="py-3 text-right text-xs text-slate-500 whitespace-nowrap">
                      {formatRelativeDate(item.downloadedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
