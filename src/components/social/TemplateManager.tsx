'use client';

import { memo, useRef, useState } from 'react';
import {
  Pencil,
  Trash2,
  Check,
  X,
  RefreshCw,
  ArrowUpRight,
  Image as ImageIcon,
  MousePointerClick,
} from 'lucide-react';
import {
  SOCIAL_PLATFORMS,
  type DetectedProfileRegions,
  type ScreenshotTemplate,
  type SocialDbStatus,
  type SocialPlatform,
  type SocialWorkspacePayload,
} from '@/src/types/social.ts';
import TemplateUploader from './TemplateUploader.tsx';
import ManualRegionPicker from './ManualRegionPicker.tsx';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

interface TemplateManagerProps {
  templates: ScreenshotTemplate[];
  dbStatus?: SocialDbStatus | null;
  onWorkspaceUpdate: (ws: SocialWorkspacePayload) => void;
  onUseTemplate: (tpl: ScreenshotTemplate) => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

function TemplateManager({
  templates,
  dbStatus,
  onWorkspaceUpdate,
  onUseTemplate,
  onNotify,
}: TemplateManagerProps) {
  const [filter, setFilter] = useState<'All' | SocialPlatform>('All');
  const [search, setSearch] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editPlatform, setEditPlatform] = useState<SocialPlatform>('TikTok');
  const [replaceFile, setReplaceFile] = useState<File | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [pickerTemplate, setPickerTemplate] = useState<ScreenshotTemplate | null>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);

  const handleSaveManualRegions = async (
    tpl: ScreenshotTemplate,
    regions: DetectedProfileRegions
  ) => {
    try {
      const res = await fetch(`/api/social/templates/${tpl.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cachedRegions: regions }),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Could not save text coordinates.', 'error');
        return;
      }
      onWorkspaceUpdate(data.workspace as SocialWorkspacePayload);
      setPickerTemplate(null);
      onNotify(`Saved text coordinates for "${tpl.title}".`);
    } catch {
      onNotify('Network error while saving text coordinates.', 'error');
    }
  };

  const filtered = templates.filter((t) => {
    if (filter !== 'All' && t.platform !== filter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return t.title.toLowerCase().includes(q) || t.platform.toLowerCase().includes(q);
    }
    return true;
  });

  const startEdit = (tpl: ScreenshotTemplate) => {
    setEditingId(tpl.id);
    setEditTitle(tpl.title);
    setEditPlatform(tpl.platform);
    setReplaceFile(null);
    setConfirmDeleteId(null);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setReplaceFile(null);
  };

  const saveEdit = async (tpl: ScreenshotTemplate) => {
    if (!editTitle.trim()) {
      onNotify('Template title cannot be empty.', 'error');
      return;
    }
    setSavingId(tpl.id);
    try {
      let res: Response;
      if (replaceFile) {
        const fd = new FormData();
        fd.append('title', editTitle.trim());
        fd.append('platform', editPlatform);
        fd.append('file', replaceFile);
        res = await fetch(`/api/social/templates/${tpl.id}`, {
          method: 'PATCH',
          body: fd,
        });
      } else {
        res = await fetch(`/api/social/templates/${tpl.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: editTitle.trim(), platform: editPlatform }),
        });
      }
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Could not update template.', 'error');
        return;
      }
      onWorkspaceUpdate(data.workspace as SocialWorkspacePayload);
      setEditingId(null);
      setReplaceFile(null);
      onNotify('Template updated.');
    } catch {
      onNotify('Network error while updating template.', 'error');
    } finally {
      setSavingId(null);
    }
  };

  const deleteTemplate = async (id: string) => {
    setDeletingId(id);
    try {
      const res = await fetch(`/api/social/templates/${id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Could not delete template.', 'error');
        return;
      }
      onWorkspaceUpdate(data.workspace as SocialWorkspacePayload);
      setConfirmDeleteId(null);
      onNotify('Template deleted.');
    } catch {
      onNotify('Network error while deleting template.', 'error');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-8">
      <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
        <div className="mb-4">
          <h2 className="text-lg font-semibold text-slate-900">Upload Screenshot Templates</h2>
          <p className="mt-1 text-sm text-slate-600">
            Save screenshots once per platform. Uploaded templates are stored permanently so they
            stay available whenever you return or refresh.
            {dbStatus?.storageReady
              ? ' Connected to Supabase Storage.'
              : ''}
          </p>
        </div>
        <TemplateUploader
          defaultPlatform={filter !== 'All' ? filter : undefined}
          onUploaded={(ws, count) => {
            onWorkspaceUpdate(ws);
            onNotify(`Saved ${count} ${count === 1 ? 'template' : 'templates'}.`);
          }}
          onError={(msg) => onNotify(msg, 'error')}
        />
      </section>

      <section className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Manage Screenshot Templates</h2>
            <p className="mt-0.5 text-sm text-slate-500 tabular-nums">
              {templates.length} saved {templates.length === 1 ? 'template' : 'templates'}
            </p>
          </div>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by title or platform..."
            className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15 sm:w-64"
          />
        </div>

        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {(['All', ...SOCIAL_PLATFORMS] as const).map((tab) => {
            const count =
              tab === 'All'
                ? templates.length
                : templates.filter((t) => t.platform === tab).length;
            const active = filter === tab;
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setFilter(tab)}
                className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg px-3.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span>{tab}</span>
                {count > 0 && (
                  <span className={`tabular-nums ${active ? 'text-slate-300' : 'text-slate-400'}`}>
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white px-6 py-14 text-center">
            <ImageIcon className="h-8 w-8 text-slate-400" strokeWidth={1.5} />
            <p className="mt-3 text-sm font-semibold text-slate-900">
              {templates.length === 0
                ? 'No screenshot templates saved yet'
                : `No ${filter === 'All' ? 'matching' : filter} templates found`}
            </p>
            <p className="mt-1 max-w-sm text-sm text-slate-500">
              {templates.length === 0
                ? 'Upload a PNG or JPG screenshot above to start generating customized mockups automatically.'
                : 'Try another platform filter or upload a screenshot for this category.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((tpl) => {
              const isEditing = editingId === tpl.id;
              const isConfirming = confirmDeleteId === tpl.id;

              return (
                <article
                  key={tpl.id}
                  className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white [content-visibility:auto] [contain-intrinsic-size:auto_320px]"
                >
                  <div className="relative aspect-[4/3] w-full overflow-hidden border-b border-slate-100 bg-slate-100">
                    <img
                      src={tpl.url}
                      alt={tpl.title}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover object-top"
                    />
                  </div>

                  <div className="flex flex-1 flex-col p-4">
                    {isEditing ? (
                      <div className="space-y-3">
                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-600">
                            Title
                          </label>
                          <input
                            type="text"
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-600">
                            Platform
                          </label>
                          <select
                            value={editPlatform}
                            onChange={(e) => setEditPlatform(e.target.value as SocialPlatform)}
                            className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                          >
                            {SOCIAL_PLATFORMS.map((p) => (
                              <option key={p} value={p}>
                                {p}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <input
                            ref={replaceInputRef}
                            type="file"
                            accept="image/png,image/jpeg,.png,.jpg,.jpeg"
                            className="hidden"
                            onChange={(e) => {
                              const file = e.target.files?.[0] || null;
                              setReplaceFile(file);
                              e.target.value = '';
                            }}
                          />
                          <button
                            type="button"
                            onClick={() => replaceInputRef.current?.click()}
                            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-slate-50 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            <span className="truncate">
                              {replaceFile ? replaceFile.name : 'Replace screenshot image'}
                            </span>
                          </button>
                        </div>
                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            disabled={savingId === tpl.id}
                            onClick={() => saveEdit(tpl)}
                            className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                          >
                            <Check className="h-3.5 w-3.5" />
                            {savingId === tpl.id ? 'Saving...' : 'Save'}
                          </button>
                          <button
                            type="button"
                            onClick={cancelEdit}
                            className="inline-flex h-10 items-center justify-center gap-1 rounded-lg border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <X className="h-3.5 w-3.5" />
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <h3 className="truncate text-sm font-semibold text-slate-900">
                          {tpl.title}
                        </h3>
                        <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500 tabular-nums">
                          <span className="font-medium text-slate-700">{tpl.platform}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {tpl.width}×{tpl.height}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{formatBytes(tpl.sizeBytes)}</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatDate(tpl.createdAt)}</span>
                        </p>
                        <p className="mt-1.5 text-[11px] font-medium">
                          {tpl.cachedRegions?.handleRegion ? (
                            <span className="text-emerald-700">
                              Text area saved
                              {tpl.platform === 'TikTok' &&
                              tpl.cachedRegions.editingMode === 'tiktok-following-display-name'
                                ? ' · Following-list mode'
                                : ''}
                            </span>
                          ) : (
                            <span className="text-slate-500">
                              Auto-detects locally on first generate
                            </span>
                          )}
                        </p>

                        <div className="mt-auto flex items-center justify-between gap-2 pt-4">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onUseTemplate(tpl)}
                              className="inline-flex h-10 items-center gap-1 rounded-lg bg-slate-100 px-3 text-xs font-semibold text-slate-900 transition-colors hover:bg-slate-200 whitespace-nowrap"
                            >
                              Use template
                              <ArrowUpRight className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setPickerTemplate(tpl)}
                              aria-label={`Set text area for ${tpl.title}`}
                              title="Set or adjust editable text coordinates"
                              className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-blue-600"
                            >
                              <MousePointerClick className="h-4 w-4" />
                            </button>
                          </div>

                          {isConfirming ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={deletingId === tpl.id}
                                onClick={() => deleteTemplate(tpl.id)}
                                className="inline-flex h-10 items-center rounded-lg bg-red-600 px-3 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60 whitespace-nowrap"
                              >
                                {deletingId === tpl.id ? 'Removing...' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="inline-flex h-10 items-center rounded-lg px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-100 whitespace-nowrap"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => startEdit(tpl)}
                                aria-label={`Edit ${tpl.title}`}
                                className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
                              >
                                <Pencil className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(tpl.id)}
                                aria-label={`Delete ${tpl.title}`}
                                className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-red-50 hover:text-red-600"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {pickerTemplate && (
        <ManualRegionPicker
          template={pickerTemplate}
          onSave={(regions) => handleSaveManualRegions(pickerTemplate, regions)}
          onCancel={() => setPickerTemplate(null)}
        />
      )}
    </div>
  );
}

export default memo(TemplateManager);
