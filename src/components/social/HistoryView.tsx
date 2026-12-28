'use client';

import { memo, useState } from 'react';
import { Download, Trash2, ArrowUpRight, Clock } from 'lucide-react';
import type { GeneratedScreenshot, SocialWorkspacePayload } from '@/src/types/social.ts';

function formatDateTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

interface HistoryViewProps {
  generations: GeneratedScreenshot[];
  onOpenGeneration: (gen: GeneratedScreenshot) => void;
  onWorkspaceUpdate: (ws: SocialWorkspacePayload) => void;
  onDownloadTriggered: (url: string) => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

function HistoryView({
  generations,
  onOpenGeneration,
  onWorkspaceUpdate,
  onDownloadTriggered,
  onNotify,
}: HistoryViewProps) {
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      const res = await fetch(`/api/social/generations/${id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Could not remove generated screenshot.', 'error');
        return;
      }
      onWorkspaceUpdate(data.workspace as SocialWorkspacePayload);
      onNotify('Removed from generation history.');
    } catch {
      onNotify('Network error while deleting screenshot.', 'error');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">Generated Screenshots</h2>
        <p className="mt-0.5 text-sm text-slate-500 tabular-nums">
          {generations.length} customized {generations.length === 1 ? 'mockup' : 'mockups'} saved · Marked as edited mockups
        </p>
      </div>

      {generations.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white px-6 py-16 text-center">
          <Clock className="h-8 w-8 text-slate-400" strokeWidth={1.5} />
          <p className="mt-3 text-sm font-semibold text-slate-900">No generated screenshots yet</p>
          <p className="mt-1 max-w-sm text-sm text-slate-500">
            Paste a social media URL in the Generate tab to create your first customized mockup.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {generations.map((gen) => (
            <article
              key={gen.id}
              className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white [content-visibility:auto] [contain-intrinsic-size:auto_320px]"
            >
              <button
                type="button"
                onClick={() => onOpenGeneration(gen)}
                className="relative aspect-[4/3] w-full overflow-hidden border-b border-slate-100 bg-slate-100 text-left"
              >
                <img
                  src={gen.pngUrl}
                  alt={`${gen.platform} mockup for ${gen.handle}`}
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover object-top transition-transform duration-200 hover:scale-[1.02]"
                />
              </button>

              <div className="flex flex-1 flex-col p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="truncate font-mono text-sm font-semibold text-slate-900">
                      {gen.handle}
                    </h3>
                    <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500 tabular-nums">
                      <span className="font-medium text-slate-700">{gen.platform}</span>
                      <span aria-hidden="true">·</span>
                      <span>{(gen.processingMs / 1000).toFixed(2)}s</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatDateTime(gen.createdAt)}</span>
                    </p>
                  </div>
                </div>

                <p className="mt-2 truncate font-mono text-xs text-slate-400">{gen.sourceUrl}</p>

                <div className="mt-auto flex items-center gap-1.5 pt-4">
                  <a
                    href={`${gen.pngUrl}?download=1`}
                    onClick={() => onDownloadTriggered(`${gen.pngUrl}?download=1`)}
                    className="inline-flex h-10 flex-1 items-center justify-center gap-1 rounded-lg bg-slate-900 px-2.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" />
                    PNG
                  </a>
                  <a
                    href={`${gen.jpgUrl}?download=1`}
                    onClick={() => onDownloadTriggered(`${gen.jpgUrl}?download=1`)}
                    className="inline-flex h-10 flex-1 items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-900 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" />
                    JPG
                  </a>
                  <button
                    type="button"
                    onClick={() => onOpenGeneration(gen)}
                    aria-label={`Open ${gen.handle}`}
                    className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                  >
                    <ArrowUpRight className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    disabled={deletingId === gen.id}
                    onClick={() => void handleDelete(gen.id)}
                    aria-label={`Delete ${gen.handle}`}
                    className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

export default memo(HistoryView);
