'use client';

import { memo, useState } from 'react';
import { Download, Copy, RefreshCw, Database } from 'lucide-react';
import type {
  DownloadHistoryEntry,
  SocialDbStatus,
  SocialWorkspacePayload,
} from '@/src/types/social.ts';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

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

interface DownloadsViewProps {
  downloads: DownloadHistoryEntry[];
  dbStatus: SocialDbStatus | null;
  onSyncComplete: (
    status: SocialDbStatus,
    synced: boolean,
    workspace?: SocialWorkspacePayload
  ) => void;
  onDownloadTriggered: (url: string) => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

function DownloadsView({
  downloads,
  dbStatus,
  onSyncComplete,
  onDownloadTriggered,
  onNotify,
}: DownloadsViewProps) {
  const [syncing, setSyncing] = useState(false);

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await fetch('/api/social/supabase/sync', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Could not check database sync status.', 'error');
        return;
      }
      onSyncComplete(
        data.dbStatus as SocialDbStatus,
        Boolean(data.synced),
        data.workspace as SocialWorkspacePayload | undefined
      );
      if (data.synced) {
        const migrated = Number(data.migratedCount) || 0;
        onNotify(
          migrated > 0
            ? `Synced ${migrated} ${migrated === 1 ? 'template' : 'templates'} to Supabase.`
            : 'All templates and history are synced.'
        );
      } else {
        onNotify(
          (Array.isArray(data.errors) && data.errors[0]) ||
            'Checked storage status. Using persistent local disk storage.',
          'error'
        );
      }
    } catch {
      onNotify('Network error while checking database sync.', 'error');
    } finally {
      setSyncing(false);
    }
  };

  const handleCopySql = async () => {
    if (!dbStatus?.schemaSql) return;
    try {
      await navigator.clipboard.writeText(dbStatus.schemaSql);
      onNotify('Copied supabase/social_schema.sql to clipboard.');
    } catch {
      onNotify('Could not copy SQL schema automatically.', 'error');
    }
  };

  return (
    <div className="space-y-8">
      <section className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Download History</h2>
          <p className="mt-0.5 text-sm text-slate-500 tabular-nums">
            {downloads.length} {downloads.length === 1 ? 'file' : 'files'} downloaded
          </p>
        </div>

        {downloads.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white px-6 py-16 text-center">
            <Download className="h-8 w-8 text-slate-400" strokeWidth={1.5} />
            <p className="mt-3 text-sm font-semibold text-slate-900">No downloads recorded yet</p>
            <p className="mt-1 max-w-sm text-sm text-slate-500">
              When you download a PNG or JPG mockup, it is logged here so you can re-download it anytime.
            </p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="px-4 py-3">File</th>
                    <th className="px-4 py-3">Platform</th>
                    <th className="px-4 py-3">Handle</th>
                    <th className="px-4 py-3">Format</th>
                    <th className="px-4 py-3 text-right">Size</th>
                    <th className="px-4 py-3 text-right">Downloaded</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {downloads.map((entry) => (
                    <tr key={entry.id} className="hover:bg-slate-50/70">
                      <td className="max-w-[220px] truncate px-4 py-3 font-medium text-slate-900">
                        {entry.filename}
                      </td>
                      <td className="px-4 py-3 text-slate-700">{entry.platform}</td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-800">{entry.handle}</td>
                      <td className="px-4 py-3 uppercase text-xs font-medium text-slate-600">
                        {entry.format}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs text-slate-600 tabular-nums">
                        {formatBytes(entry.sizeBytes)}
                      </td>
                      <td className="px-4 py-3 text-right text-xs text-slate-500 tabular-nums whitespace-nowrap">
                        {formatDateTime(entry.downloadedAt)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <a
                          href={entry.downloadUrl}
                          onClick={() => onDownloadTriggered(entry.downloadUrl)}
                          className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900 hover:bg-slate-50 whitespace-nowrap"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Download
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="divide-y divide-slate-100 sm:hidden">
              {downloads.map((entry) => (
                <div key={entry.id} className="flex items-center justify-between gap-3 p-4">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-mono text-sm font-semibold text-slate-900">
                      {entry.handle}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                      {entry.platform} · {entry.format.toUpperCase()} · {formatBytes(entry.sizeBytes)} ·{' '}
                      {formatDateTime(entry.downloadedAt)}
                    </p>
                  </div>
                  <a
                    href={entry.downloadUrl}
                    onClick={() => onDownloadTriggered(entry.downloadUrl)}
                    className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-900 hover:bg-slate-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Save
                  </a>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {dbStatus && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Database className="h-4 w-4 text-slate-600" />
                <h3 className="text-sm font-semibold text-slate-900">Storage &amp; Database Sync</h3>
              </div>
              <p className="text-xs text-slate-600">
                Active backend:{' '}
                <strong className="text-slate-900">
                  {dbStatus.schemaReady && dbStatus.storageReady
                    ? `Supabase (${dbStatus.tableName} + ${dbStatus.bucketName})`
                    : dbStatus.storageReady
                      ? `Supabase Storage (${dbStatus.bucketName}) + persistent server disk`
                      : 'Persistent server disk storage'}
                </strong>
              </p>
              {dbStatus.lastError && (
                <p className="max-w-2xl text-xs text-slate-500">{dbStatus.lastError}</p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={syncing}
                onClick={() => void handleSync()}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                {syncing ? 'Syncing...' : 'Check & Sync'}
              </button>
              {dbStatus.schemaSql && !dbStatus.schemaReady && (
                <button
                  type="button"
                  onClick={() => void handleCopySql()}
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                >
                  <Copy className="h-3.5 w-3.5" />
                  Copy SQL
                </button>
              )}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

export default memo(DownloadsView);
