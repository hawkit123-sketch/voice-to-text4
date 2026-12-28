'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, MousePointerClick, X } from 'lucide-react';
import type {
  DetectedProfileRegions,
  ScreenshotTemplate,
} from '@/src/types/social.ts';
import { buildManualRegions } from '@/src/lib/local-ocr.ts';
import { measureRegionTypographyOnCanvas } from '@/src/lib/canvas-renderer.ts';

interface ManualRegionPickerProps {
  template: ScreenshotTemplate;
  initialHint?: string;
  onSave: (regions: DetectedProfileRegions) => void | Promise<void>;
  onCancel: () => void;
}

interface NormBox {
  xmin: number;
  ymin: number;
  xmax: number;
  ymax: number;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function deriveSecondBox(first: NormBox): NormBox {
  const h = Math.max(10, first.ymax - first.ymin);
  const gap = Math.max(3, Math.round(h * 0.18));
  const ymin = clamp(first.ymax + gap, 0, 988);
  const ymax = clamp(ymin + Math.max(10, Math.round(h * 0.85)), ymin + 8, 1000);
  return {
    xmin: first.xmin,
    ymin,
    xmax: first.xmax,
    ymax,
  };
}

function getInitialBox(template: ScreenshotTemplate): NormBox {
  const existing = template.cachedRegions;
  if (
    template.platform === 'TikTok' &&
    existing?.editingMode === 'tiktok-following-display-name' &&
    existing.displayNameRegion
  ) {
    return {
      xmin: existing.displayNameRegion.xmin,
      ymin: existing.displayNameRegion.ymin,
      xmax: existing.displayNameRegion.xmax,
      ymax: existing.displayNameRegion.ymax,
    };
  }
  if (existing?.handleRegion) {
    return {
      xmin: existing.handleRegion.xmin,
      ymin: existing.handleRegion.ymin,
      xmax: existing.handleRegion.xmax,
      ymax: existing.handleRegion.ymax,
    };
  }
  return template.platform === 'TikTok'
    ? { xmin: 195, ymin: 190, xmax: 420, ymax: 215 }
    : { xmin: 150, ymin: 140, xmax: 520, ymax: 175 };
}

function getInitialSecondBox(template: ScreenshotTemplate, primary: NormBox): NormBox {
  const existing = template.cachedRegions;
  if (
    template.platform === 'TikTok' &&
    existing?.editingMode === 'tiktok-following-display-name' &&
    existing.handleRegion &&
    existing.handleRegion.ymin > primary.ymin
  ) {
    return {
      xmin: existing.handleRegion.xmin,
      ymin: existing.handleRegion.ymin,
      xmax: existing.handleRegion.xmax,
      ymax: existing.handleRegion.ymax,
    };
  }
  return deriveSecondBox(primary);
}

export default function ManualRegionPicker({
  template,
  initialHint,
  onSave,
  onCancel,
}: ManualRegionPickerProps) {
  const isTikTok = template.platform === 'TikTok';
  const [box, setBox] = useState<NormBox>(() => getInitialBox(template));
  const [secondBox, setSecondBox] = useState<NormBox>(() =>
    getInitialSecondBox(template, getInitialBox(template))
  );
  const [secondTouched, setSecondTouched] = useState<boolean>(() =>
    Boolean(
      template.platform === 'TikTok' &&
        template.cachedRegions?.editingMode === 'tiktok-following-display-name' &&
        template.cachedRegions?.handleRegion?.enabled
    )
  );
  const [activeTarget, setActiveTarget] = useState<'primary' | 'secondary'>('primary');
  const [tiktokFollowingMode, setTiktokFollowingMode] = useState<boolean>(
    isTikTok && template.cachedRegions?.editingMode !== 'default'
  );
  const [hasAtPrefix, setHasAtPrefix] = useState<boolean>(
    !isTikTok && Boolean(template.cachedRegions?.handleRegion?.hasAtPrefix)
  );
  const [secondHasAtPrefix, setSecondHasAtPrefix] = useState<boolean>(
    Boolean(isTikTok && template.cachedRegions?.handleRegion?.hasAtPrefix)
  );
  const [fontWeight, setFontWeight] = useState<'normal' | 'semibold' | 'bold'>(
    isTikTok ? 'bold' : template.cachedRegions?.handleRegion?.fontWeight || 'semibold'
  );
  const [align, setAlign] = useState<'left' | 'center'>(
    template.cachedRegions?.displayNameRegion?.align ||
      template.cachedRegions?.handleRegion?.align ||
      'left'
  );
  const [theme, setTheme] = useState<'light' | 'dark'>(
    template.cachedRegions?.theme || 'light'
  );
  const [saving, setSaving] = useState(false);

  const imgRef = useRef<HTMLImageElement>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const first = getInitialBox(template);
    setBox(first);
    setSecondBox(getInitialSecondBox(template, first));
    setActiveTarget('primary');
  }, [template.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const getImageContentRect = (el: HTMLImageElement) => {
    const rect = el.getBoundingClientRect();
    const natW = el.naturalWidth;
    const natH = el.naturalHeight;
    if (!natW || !natH || rect.width <= 0 || rect.height <= 0) {
      return rect;
    }
    const imgRatio = natW / natH;
    const boxRatio = rect.width / rect.height;
    let drawW = rect.width;
    let drawH = rect.height;
    let offsetLeft = rect.left;
    let offsetTop = rect.top;
    if (boxRatio > imgRatio) {
      drawW = rect.height * imgRatio;
      offsetLeft = rect.left + (rect.width - drawW) / 2;
    } else if (boxRatio < imgRatio) {
      drawH = rect.width / imgRatio;
      offsetTop = rect.top + (rect.height - drawH) / 2;
    }
    return { left: offsetLeft, top: offsetTop, width: drawW, height: drawH };
  };

  const clientToNorm = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const el = imgRef.current;
    if (!el) return null;
    const rect = getImageContentRect(el);
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = clamp(((clientX - rect.left) / rect.width) * 1000, 0, 1000);
    const y = clamp(((clientY - rect.top) / rect.height) * 1000, 0, 1000);
    return { x, y };
  };

  const dualMode = isTikTok && tiktokFollowingMode;

  const updateDraggedBox = (next: NormBox) => {
    if (dualMode && activeTarget === 'secondary') {
      setSecondTouched(true);
      setSecondBox(next);
    } else {
      setBox(next);
      if (dualMode && !secondTouched) {
        setSecondBox(deriveSecondBox(next));
      }
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const pt = clientToNorm(e.clientX, e.clientY);
    if (!pt) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = pt;
    updateDraggedBox({
      xmin: pt.x,
      ymin: pt.y,
      xmax: Math.min(1000, pt.x + 16),
      ymax: Math.min(1000, pt.y + 10),
    });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    const pt = clientToNorm(e.clientX, e.clientY);
    if (!pt) return;
    const s = dragStartRef.current;
    const xmin = Math.min(s.x, pt.x);
    const xmax = Math.max(s.x, pt.x);
    const ymin = Math.min(s.y, pt.y);
    const ymax = Math.max(s.y, pt.y);
    updateDraggedBox({
      xmin,
      ymin,
      xmax: Math.max(xmin + 16, xmax),
      ymax: Math.max(ymin + 10, ymax),
    });
  };

  const handlePointerUp = () => {
    dragStartRef.current = null;
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      let displayMetrics: { fontSizePx: number; colorHex: string } | undefined;
      let handleMetrics: { fontSizePx: number; colorHex: string } | undefined;

      // Measure real pixel font sizes and colors from the full-resolution image so output matches the original size
      const el = imgRef.current;
      if (el && el.naturalWidth > 0 && el.naturalHeight > 0) {
        const canvas = document.createElement('canvas');
        canvas.width = el.naturalWidth;
        canvas.height = el.naturalHeight;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(el, 0, 0, canvas.width, canvas.height);
          if (dualMode) {
            const midY = (box.ymax + secondBox.ymin) / 2;
            displayMetrics = measureRegionTypographyOnCanvas(canvas, box, undefined, midY);
            handleMetrics = measureRegionTypographyOnCanvas(canvas, secondBox, midY, undefined);
          } else {
            handleMetrics = measureRegionTypographyOnCanvas(canvas, box);
          }
        }
        canvas.width = 0;
        canvas.height = 0;
      }

      const regions = buildManualRegions({
        platform: template.platform,
        box,
        secondBox: dualMode ? secondBox : undefined,
        displayMetrics,
        handleMetrics,
        theme,
        tiktokFollowingMode: dualMode,
        hasAtPrefix,
        secondHasAtPrefix,
        fontWeight,
        align,
      });
      await onSave(regions);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Select text area for ${template.title}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-6"
    >
      <div className="flex max-h-[94vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            <h3 className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <MousePointerClick className="h-4 w-4 text-blue-600" />
              Select editable text area
            </h3>
            <p className="mt-0.5 text-xs text-slate-600">
              {initialHint ||
                (dualMode
                  ? 'Select both lines of the first profile: Box 1 (bold display name, blue) and Box 2 (regular username underneath, green). Original font sizes are measured automatically.'
                  : `Drag a rectangle over the ${template.platform} username/text you want replaced. Coordinates are saved with this template.`)}
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close text area picker"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {dualMode && (
          <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5 sm:px-5">
            <button
              type="button"
              onClick={() => setActiveTarget('primary')}
              className={`inline-flex h-9 flex-1 items-center justify-center gap-2 rounded-lg border text-xs font-semibold transition-colors ${
                activeTarget === 'primary'
                  ? 'border-blue-600 bg-blue-600 text-white'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  activeTarget === 'primary' ? 'bg-white' : 'bg-blue-600'
                }`}
              />
              1. Bold display name
            </button>
            <button
              type="button"
              onClick={() => setActiveTarget('secondary')}
              className={`inline-flex h-9 flex-1 items-center justify-center gap-2 rounded-lg border text-xs font-semibold transition-colors ${
                activeTarget === 'secondary'
                  ? 'border-emerald-600 bg-emerald-600 text-white'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  activeTarget === 'secondary' ? 'bg-white' : 'bg-emerald-600'
                }`}
              />
              2. Regular username
            </button>
          </div>
        )}

        <div className="flex-1 overflow-auto bg-slate-100 p-3 sm:p-4">
          <div className="mx-auto flex w-fit flex-col items-center">
            <div
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className="relative cursor-crosshair select-none touch-none overflow-hidden rounded-lg border border-slate-300 bg-white shadow-sm"
            >
              <img
                ref={imgRef}
                src={template.url}
                alt={template.title}
                draggable={false}
                className="block h-auto max-h-[54vh] w-auto max-w-full"
              />
              <div
                aria-hidden="true"
                className={`pointer-events-none absolute border-2 ${
                  dualMode && activeTarget === 'primary'
                    ? 'border-blue-600 bg-blue-500/25'
                    : 'border-blue-600 bg-blue-500/15'
                }`}
                style={{
                  left: `${box.xmin / 10}%`,
                  top: `${box.ymin / 10}%`,
                  width: `${Math.max(1.2, (box.xmax - box.xmin) / 10)}%`,
                  height: `${Math.max(0.8, (box.ymax - box.ymin) / 10)}%`,
                }}
              >
                {dualMode && (
                  <span className="absolute -top-4 left-0 whitespace-nowrap rounded bg-blue-600 px-1 py-0.5 text-[9px] font-bold leading-none text-white">
                    1 · Bold
                  </span>
                )}
              </div>
              {dualMode && (
                <div
                  aria-hidden="true"
                  className={`pointer-events-none absolute border-2 ${
                    activeTarget === 'secondary'
                      ? 'border-emerald-600 bg-emerald-500/25'
                      : 'border-emerald-600 bg-emerald-500/15'
                  }`}
                  style={{
                    left: `${secondBox.xmin / 10}%`,
                    top: `${secondBox.ymin / 10}%`,
                    width: `${Math.max(1.2, (secondBox.xmax - secondBox.xmin) / 10)}%`,
                    height: `${Math.max(0.8, (secondBox.ymax - secondBox.ymin) / 10)}%`,
                  }}
                >
                  <span className="absolute -bottom-4 left-0 whitespace-nowrap rounded bg-emerald-600 px-1 py-0.5 text-[9px] font-bold leading-none text-white">
                    2 · Regular
                  </span>
                </div>
              )}
            </div>
            <p className="mt-2 text-center text-[11px] text-slate-500 tabular-nums">
              {dualMode ? (
                <>
                  Line 1 (bold): {Math.round(box.xmin)},{Math.round(box.ymin)}→{Math.round(box.xmax)},
                  {Math.round(box.ymax)} · Line 2 (regular): {Math.round(secondBox.xmin)},
                  {Math.round(secondBox.ymin)}→{Math.round(secondBox.xmax)},{Math.round(secondBox.ymax)}
                </>
              ) : (
                <>
                  Box: {Math.round(box.xmin)}, {Math.round(box.ymin)} → {Math.round(box.xmax)},{' '}
                  {Math.round(box.ymax)} (saved permanently on &ldquo;{template.title}&rdquo;)
                </>
              )}
            </p>
          </div>
        </div>

        <div className="space-y-3 border-t border-slate-200 bg-white px-4 py-3.5 sm:px-5">
          {isTikTok && (
            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
              <span className="font-medium text-slate-800">
                TikTok Following-list mode (replace both lines in first profile)
              </span>
              <input
                type="checkbox"
                checked={tiktokFollowingMode}
                onChange={(e) => {
                  const next = e.target.checked;
                  setTiktokFollowingMode(next);
                  if (next) {
                    setFontWeight('bold');
                    setHasAtPrefix(false);
                    if (!secondTouched) setSecondBox(deriveSecondBox(box));
                  }
                }}
                className="h-4 w-4 rounded border-slate-300 text-blue-600"
              />
            </label>
          )}

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="flex items-center gap-1.5 text-slate-700">
              <span>{dualMode ? 'Line 1 weight' : 'Weight'}</span>
              <select
                value={fontWeight}
                onChange={(e) =>
                  setFontWeight(e.target.value as 'normal' | 'semibold' | 'bold')
                }
                className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-900"
              >
                <option value="bold">Bold</option>
                <option value="semibold">Semibold</option>
                <option value="normal">Regular</option>
              </select>
            </label>

            <label className="flex items-center gap-1.5 text-slate-700">
              <span>Align</span>
              <select
                value={align}
                onChange={(e) => setAlign(e.target.value as 'left' | 'center')}
                className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-900"
              >
                <option value="left">Left</option>
                <option value="center">Center</option>
              </select>
            </label>

            <label className="flex items-center gap-1.5 text-slate-700">
              <span>Theme</span>
              <select
                value={theme}
                onChange={(e) => setTheme(e.target.value as 'light' | 'dark')}
                className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-xs text-slate-900"
              >
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </select>
            </label>

            {dualMode ? (
              <label className="flex cursor-pointer items-center gap-1.5 text-slate-700">
                <input
                  type="checkbox"
                  checked={secondHasAtPrefix}
                  onChange={(e) => setSecondHasAtPrefix(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                />
                @ prefix on line 2
              </label>
            ) : (
              <label className="flex cursor-pointer items-center gap-1.5 text-slate-700">
                <input
                  type="checkbox"
                  checked={hasAtPrefix}
                  onChange={(e) => setHasAtPrefix(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600"
                />
                Include @ prefix
              </label>
            )}
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex h-10 items-center rounded-lg border border-slate-300 bg-white px-4 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
            >
              <Check className="h-3.5 w-3.5" />
              {saving ? 'Saving...' : 'Save coordinates & generate'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
