'use client';

import { useRef, useState } from 'react';
import { ImagePlus, Trash2, Upload, Loader2, CheckCircle2, AlertCircle } from 'lucide-react';
import {
  SOCIAL_PLATFORMS,
  type SocialPlatform,
  type SocialWorkspacePayload,
} from '@/src/types/social.ts';

interface PendingTemplateItem {
  id: string;
  file: File;
  previewUrl: string;
  title: string;
  platform: SocialPlatform;
}

function guessPlatformFromFilename(name: string): SocialPlatform {
  const lower = name.toLowerCase();
  if (lower.includes('tiktok') || lower.includes('tik_tok')) return 'TikTok';
  if (lower.includes('insta') || lower.includes('ig_')) return 'Instagram';
  if (lower.includes('facebook') || lower.includes('fb_')) return 'Facebook';
  if (lower.includes('linkedin')) return 'LinkedIn';
  if (lower.includes('twitter') || lower.includes('tweet') || lower.includes('x_post')) {
    return 'X (Twitter)';
  }
  if (lower.includes('youtube') || lower.includes('yt_')) return 'YouTube';
  if (lower.includes('snap')) return 'Snapchat';
  return 'TikTok';
}

function titleFromFilename(name: string): string {
  return (
    name
      .replace(/\.[^.]+$/, '')
      .replace(/[_\-]+/g, ' ')
      .trim() || 'Screenshot Template'
  );
}

interface TemplateUploaderProps {
  defaultPlatform?: SocialPlatform;
  onUploaded: (workspace: SocialWorkspacePayload, count: number) => void;
  onError: (msg: string) => void;
  compact?: boolean;
}

export default function TemplateUploader({
  defaultPlatform,
  onUploaded,
  onError,
  compact = false,
}: TemplateUploaderProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<PendingTemplateItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const addFiles = (fileList: FileList | File[]) => {
    setNotice(null);
    const incoming = Array.from(fileList);
    const valid: PendingTemplateItem[] = [];
    const rejected: string[] = [];

    for (const file of incoming) {
      const okType =
        file.type === 'image/png' ||
        file.type === 'image/jpeg' ||
        /\.(png|jpe?g)$/i.test(file.name);
      if (!okType) {
        rejected.push(`${file.name} (only PNG, JPG, JPEG supported)`);
        continue;
      }
      if (file.size > 15 * 1024 * 1024) {
        rejected.push(`${file.name} (exceeds 15 MB)`);
        continue;
      }
      valid.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        previewUrl: URL.createObjectURL(file),
        title: titleFromFilename(file.name),
        platform: defaultPlatform || guessPlatformFromFilename(file.name),
      });
    }

    if (rejected.length > 0) {
      onError(`Skipped: ${rejected.join(', ')}`);
    }
    if (valid.length > 0) {
      setItems((prev) => [...prev, ...valid]);
    }
  };

  const removeItem = (id: string) => {
    setItems((prev) => {
      const found = prev.find((i) => i.id === id);
      if (found) URL.revokeObjectURL(found.previewUrl);
      return prev.filter((i) => i.id !== id);
    });
  };

  const updateItem = (
    id: string,
    patch: Partial<Pick<PendingTemplateItem, 'title' | 'platform'>>
  ) => {
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, ...patch } : i)));
  };

  const handleUpload = async () => {
    if (items.length === 0 || uploading) return;
    setUploading(true);
    setNotice(null);
    try {
      const fd = new FormData();
      for (const item of items) {
        fd.append('files', item.file);
        fd.append('titles', item.title.trim() || titleFromFilename(item.file.name));
        fd.append('platforms', item.platform);
      }

      const res = await fetch('/api/social/templates', {
        method: 'POST',
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) {
        const msg = data.error || 'Upload failed. Please try again.';
        setNotice({ tone: 'error', text: msg });
        onError(msg);
        return;
      }

      const savedCount = (data.created?.length as number) || 0;
      for (const item of items) {
        URL.revokeObjectURL(item.previewUrl);
      }
      setItems([]);
      const where = data.savedToSupabaseDb
        ? 'to Supabase database & storage'
        : data.savedToSupabaseStorage
          ? 'to Supabase Storage & server disk'
          : 'permanently on the server';
      setNotice({
        tone: 'success',
        text: `Saved ${savedCount} ${savedCount === 1 ? 'template' : 'templates'} ${where}.`,
      });
      onUploaded(data.workspace as SocialWorkspacePayload, savedCount);
      if (Array.isArray(data.errors) && data.errors.length > 0) {
        onError(`Some files were skipped: ${data.errors.join(' ')}`);
      }
    } catch {
      const msg = 'Network error while uploading screenshot templates.';
      setNotice({ tone: 'error', text: msg });
      onError(msg);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-4">
      {notice && (
        <div
          className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs ${
            notice.tone === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {notice.tone === 'success' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          ) : (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          )}
          <p>{notice.text}</p>
        </div>
      )}

      <div
        role="button"
        tabIndex={0}
        onClick={() => fileInputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            fileInputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (e.dataTransfer.files?.length) addFiles(e.dataTransfer.files);
        }}
        className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed transition-colors ${
          compact ? 'px-4 py-6' : 'px-6 py-10'
        } ${
          dragging
            ? 'border-blue-600 bg-blue-50/70'
            : 'border-slate-300 bg-slate-50/70 hover:border-blue-500 hover:bg-blue-50/30'
        }`}
      >
        <ImagePlus className="h-7 w-7 text-blue-600" strokeWidth={1.75} />
        <p className="mt-3 text-center text-sm font-semibold text-slate-900">
          Tap to select screenshots or drag and drop
        </p>
        <p className="mt-1 text-center text-xs text-slate-500">
          PNG, JPG, or JPEG · Multiple files allowed · Up to 15 MB each
        </p>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,.png,.jpg,.jpeg"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) addFiles(e.target.files);
            e.target.value = '';
          }}
        />
      </div>

      {items.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-600 tabular-nums">
              {items.length} {items.length === 1 ? 'screenshot' : 'screenshots'} ready to save
            </p>
            <button
              type="button"
              onClick={() => {
                for (const item of items) URL.revokeObjectURL(item.previewUrl);
                setItems([]);
              }}
              className="text-xs font-medium text-slate-500 hover:text-slate-800 whitespace-nowrap"
            >
              Clear queue
            </button>
          </div>

          <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
            {items.map((item) => (
              <div
                key={item.id}
                className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center"
              >
                <div className="h-16 w-16 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
                  <img
                    src={item.previewUrl}
                    alt={item.title}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover object-top"
                  />
                </div>

                <div className="grid flex-1 grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">
                      Template title
                    </label>
                    <input
                      type="text"
                      value={item.title}
                      onChange={(e) => updateItem(item.id, { title: e.target.value })}
                      placeholder="e.g. TikTok Profile Light"
                      className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600">
                      Platform category
                    </label>
                    <select
                      value={item.platform}
                      onChange={(e) =>
                        updateItem(item.id, { platform: e.target.value as SocialPlatform })
                      }
                      className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                    >
                      {SOCIAL_PLATFORMS.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => removeItem(item.id)}
                  aria-label={`Remove ${item.title}`}
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center self-end rounded-lg text-slate-500 transition-colors hover:bg-red-50 hover:text-red-600 sm:self-center"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>

          <button
            type="button"
            disabled={uploading}
            onClick={handleUpload}
            className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
          >
            {uploading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Saving {items.length} {items.length === 1 ? 'template' : 'templates'}...
              </>
            ) : (
              <>
                <Upload className="h-4 w-4" />
                Save {items.length} {items.length === 1 ? 'Template' : 'Templates'}
              </>
            )}
          </button>
        </div>
      )}
    </div>
  );
}
