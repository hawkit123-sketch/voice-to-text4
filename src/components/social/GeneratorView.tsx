'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  RefreshCw,
  Loader2,
  Link2,
  SlidersHorizontal,
  Info,
  AlertCircle,
  CheckCircle2,
  Image as ImageIcon,
  MousePointerClick,
} from 'lucide-react';
import { parseSocialUrl } from '@/src/lib/social-url.ts';
import {
  isTikTokFollowingMode,
  stripAtPrefix,
} from '@/src/lib/tiktok-edit.ts';
import {
  preloadTemplateImage,
  renderScreenshotOnCanvas,
} from '@/src/lib/canvas-renderer.ts';
import { detectTextRegionsLocally } from '@/src/lib/local-ocr.ts';
import type {
  DetectedProfileRegions,
  GeneratedScreenshot,
  ScreenshotTemplate,
  SocialPlatform,
  SocialWorkspacePayload,
} from '@/src/types/social.ts';
import TemplateUploader from './TemplateUploader.tsx';
import ManualRegionPicker from './ManualRegionPicker.tsx';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

type ProcessingStageKey =
  | 'detecting'
  | 'matching'
  | 'editing'
  | 'preparing'
  | 'completed';

const STAGE_LABELS: Array<{ key: ProcessingStageKey; label: string }> = [
  { key: 'detecting', label: 'Detecting URL' },
  { key: 'matching', label: 'Finding template' },
  { key: 'editing', label: 'Editing screenshot' },
  { key: 'preparing', label: 'Preparing download' },
  { key: 'completed', label: 'Completed' },
];

interface StageTiming {
  urlMs: number;
  matchMs: number;
  editMs: number;
  exportMs: number;
  totalMs: number;
  mode: 'browser-canvas' | 'local-ocr' | 'manual-picker';
}

interface LocalPreviewBlobs {
  generationId: string;
  pngObjectUrl: string;
  jpgObjectUrl: string;
  pngSizeBytes: number;
  jpgSizeBytes: number;
  filenameBase: string;
}

const RECENT_TPL_STORAGE_KEY = 'ssg_recent_tpl_by_platform';

function readRecentTemplates(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(RECENT_TPL_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function saveRecentTemplate(platform: SocialPlatform, templateId: string): void {
  if (typeof window === 'undefined') return;
  try {
    const current = readRecentTemplates();
    current[platform] = templateId;
    window.localStorage.setItem(RECENT_TPL_STORAGE_KEY, JSON.stringify(current));
  } catch {
    // ignore storage quota errors
  }
}

interface GeneratorViewProps {
  templates: ScreenshotTemplate[];
  generations: GeneratedScreenshot[];
  downloadCount: number;
  geminiConfigured: boolean;
  activeGeneration: GeneratedScreenshot | null;
  prefillTemplateId: string | null;
  onClearPrefillTemplate: () => void;
  onSelectGeneration: (gen: GeneratedScreenshot | null) => void;
  onGenerationSaved?: (gen: GeneratedScreenshot) => void;
  onWorkspaceUpdate: (ws: SocialWorkspacePayload) => void;
  onOpenTemplates: () => void;
  onDownloadTriggered: (url: string) => void;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

const EXAMPLE_URL = 'https://www.tiktok.com/@offsfard/video/7724203578553879815';

export default function GeneratorView({
  templates,
  generations,
  downloadCount,
  geminiConfigured,
  activeGeneration,
  prefillTemplateId,
  onClearPrefillTemplate,
  onSelectGeneration,
  onGenerationSaved,
  onWorkspaceUpdate,
  onOpenTemplates,
  onDownloadTriggered,
  onNotify,
}: GeneratorViewProps) {
  const [urlInput, setUrlInput] = useState('');
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('');
  const [includeDisclosureBar, setIncludeDisclosureBar] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [stage, setStage] = useState<ProcessingStageKey | null>(null);
  const [stageHint, setStageHint] = useState<string | null>(null);
  const [timing, setTiming] = useState<StageTiming | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showFineTune, setShowFineTune] = useState(false);
  const [draftRegions, setDraftRegions] = useState<DetectedProfileRegions | null>(null);
  const [draftDisplayName, setDraftDisplayName] = useState('');
  const [localPreview, setLocalPreview] = useState<LocalPreviewBlobs | null>(null);
  const [pickerState, setPickerState] = useState<{
    template: ScreenshotTemplate;
    pendingUrl: string;
    hint?: string;
  } | null>(null);
  const localPreviewRef = useRef<LocalPreviewBlobs | null>(null);

  const revokeLocalPreview = (prev: LocalPreviewBlobs | null) => {
    if (!prev) return;
    URL.revokeObjectURL(prev.pngObjectUrl);
    URL.revokeObjectURL(prev.jpgObjectUrl);
  };

  useEffect(() => {
    return () => {
      revokeLocalPreview(localPreviewRef.current);
    };
  }, []);

  const replaceLocalPreview = (next: LocalPreviewBlobs | null) => {
    if (localPreviewRef.current && localPreviewRef.current !== next) {
      revokeLocalPreview(localPreviewRef.current);
    }
    localPreviewRef.current = next;
    setLocalPreview(next);
  };

  const parsed = useMemo(() => parseSocialUrl(urlInput), [urlInput]);

  // O(1) platform index so matching never scans unrelated screenshots
  const templatesByPlatform = useMemo(() => {
    const map = new Map<SocialPlatform, ScreenshotTemplate[]>();
    for (const tpl of templates) {
      const list = map.get(tpl.platform);
      if (list) list.push(tpl);
      else map.set(tpl.platform, [tpl]);
    }
    return map;
  }, [templates]);

  const matchingTemplates = useMemo(() => {
    if (!parsed.platform) return [];
    return templatesByPlatform.get(parsed.platform) || [];
  }, [parsed.platform, templatesByPlatform]);

  // Pre-fill when user clicks "Use template" from Templates tab
  useEffect(() => {
    if (!prefillTemplateId) return;
    const tpl = templates.find((t) => t.id === prefillTemplateId);
    if (tpl) {
      setSelectedTemplateId(tpl.id);
      saveRecentTemplate(tpl.platform, tpl.id);
      preloadTemplateImage(tpl.url);
      if (!urlInput.trim()) {
        if (tpl.platform === 'TikTok') setUrlInput(EXAMPLE_URL);
        else if (tpl.platform === 'Instagram') setUrlInput('https://www.instagram.com/exampleuser/');
        else if (tpl.platform === 'X (Twitter)') setUrlInput('https://x.com/exampleuser');
        else if (tpl.platform === 'YouTube') setUrlInput('https://www.youtube.com/@examplechannel');
        else if (tpl.platform === 'LinkedIn') setUrlInput('https://www.linkedin.com/in/example-name');
        else if (tpl.platform === 'Facebook') setUrlInput('https://www.facebook.com/examplepage');
        else if (tpl.platform === 'Snapchat') setUrlInput('https://www.snapchat.com/add/exampleuser');
      }
      onNotify(`Selected "${tpl.title}" (${tpl.platform}). Paste a URL and tap Generate.`);
    }
    onClearPrefillTemplate();
  }, [prefillTemplateId, templates, urlInput, onClearPrefillTemplate, onNotify]);

  // Auto-select recently used (or first) matching template in O(1)
  useEffect(() => {
    if (!parsed.valid || !parsed.platform) {
      return;
    }
    const stillMatches = matchingTemplates.some((t) => t.id === selectedTemplateId);
    if (!stillMatches) {
      const recentId = readRecentTemplates()[parsed.platform];
      const preferred =
        (recentId && matchingTemplates.find((t) => t.id === recentId)?.id) ||
        matchingTemplates[0]?.id ||
        '';
      setSelectedTemplateId(preferred);
    }
  }, [parsed.valid, parsed.platform, matchingTemplates, selectedTemplateId]);

  // Preload matched template image into browser memory immediately on URL paste
  useEffect(() => {
    const target =
      matchingTemplates.find((t) => t.id === selectedTemplateId) || matchingTemplates[0];
    if (target?.url) {
      preloadTemplateImage(target.url);
    }
  }, [matchingTemplates, selectedTemplateId]);

  // Sync fine-tune regions when switching activeGeneration
  useEffect(() => {
    if (activeGeneration) {
      setDraftRegions(structuredClone(activeGeneration.regions));
      setDraftDisplayName(activeGeneration.displayNameUsed);
      setIncludeDisclosureBar(activeGeneration.includeDisclosureBar);
      if (
        localPreviewRef.current &&
        localPreviewRef.current.generationId !== activeGeneration.id
      ) {
        replaceLocalPreview(null);
      }
    } else {
      setDraftRegions(null);
      setDraftDisplayName('');
      replaceLocalPreview(null);
    }
  }, [activeGeneration?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const persistTemplateRegions = async (
    templateId: string,
    regions: DetectedProfileRegions
  ): Promise<void> => {
    try {
      const res = await fetch(`/api/social/templates/${templateId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cachedRegions: regions }),
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data?.workspace) {
        onWorkspaceUpdate(data.workspace as SocialWorkspacePayload);
      }
    } catch {
      // Keep local rendering functional even if background template save is offline
    }
  };

  const handleGenerate = async (opts?: {
    useCustomRegions?: boolean;
    forceRedetect?: boolean;
    overrideUrl?: string;
    overrideTemplateId?: string;
    overrideRegions?: DetectedProfileRegions;
    modeHint?: 'browser-canvas' | 'local-ocr' | 'manual-picker';
  }) => {
    const totalStart = performance.now();
    setStage('detecting');
    setStageHint(null);
    const urlStart = performance.now();

    const targetUrl = (opts?.overrideUrl ?? urlInput).trim();
    const check = parseSocialUrl(targetUrl);
    const urlMs = Math.max(0, Math.round(performance.now() - urlStart));
    if (!check.valid || !check.platform || !check.username || !check.handle) {
      setStage(null);
      setErrorMsg(check.reason || 'Paste a valid social media URL first.');
      return;
    }

    setStage('matching');
    const matchStart = performance.now();
    const platformList = templatesByPlatform.get(check.platform) || [];
    const chosenTplId =
      opts?.overrideTemplateId ??
      (platformList.some((t) => t.id === selectedTemplateId)
        ? selectedTemplateId
        : platformList[0]?.id);
    const chosenTpl =
      platformList.find((t) => t.id === chosenTplId) ||
      templates.find((t) => t.id === chosenTplId);
    const matchMs = Math.max(0, Math.round(performance.now() - matchStart));

    if (!chosenTpl) {
      setStage(null);
      setErrorMsg(
        `No uploaded screenshot template matches ${check.platform}. Upload one below to continue.`
      );
      return;
    }

    saveRecentTemplate(chosenTpl.platform, chosenTpl.id);
    setErrorMsg(null);
    setGenerating(true);

    try {
      let rawRegions: DetectedProfileRegions | null = null;
      let runMode: StageTiming['mode'] = opts?.modeHint || 'browser-canvas';
      let localOcrMs = 0;

      // TIER 1: Use explicit manual/custom regions or permanently saved template coordinates (0ms OCR, zero API calls!)
      // Strictly scoped per templateId so coordinates from one screenshot never leak onto another.
      if (opts?.overrideRegions?.handleRegion) {
        rawRegions = opts.overrideRegions;
        runMode = 'manual-picker';
      } else if (
        opts?.useCustomRegions &&
        draftRegions?.handleRegion &&
        activeGeneration?.templateId === chosenTpl.id
      ) {
        rawRegions = draftRegions;
        runMode = 'browser-canvas';
      } else if (!opts?.forceRedetect && chosenTpl.cachedRegions?.handleRegion) {
        rawRegions = chosenTpl.cachedRegions;
        runMode = 'browser-canvas';
      }

      // TIER 2: Zero-quota local browser OCR (Tesseract.js) when no coordinates are saved yet or re-detecting
      if (!rawRegions) {
        setStage('editing');
        setStageHint('Scanning text locally in your browser (no external API)...');
        const ocrResult = await detectTextRegionsLocally(chosenTpl.url, chosenTpl.platform);
        localOcrMs = ocrResult.ocrMs;
        if (ocrResult.regions) {
          rawRegions = ocrResult.regions;
          runMode = 'local-ocr';
          // Save detected coordinates permanently with the template so future runs are instant (<150ms)
          void persistTemplateRegions(chosenTpl.id, ocrResult.regions);
        } else {
          // TIER 3: Seamless manual positioning fallback — never crash or show quota error!
          setGenerating(false);
          setStage(null);
          setStageHint(null);
          setPickerState({
            template: chosenTpl,
            pendingUrl: targetUrl,
            hint:
              chosenTpl.platform === 'TikTok'
                ? 'Local text detection needed help on this screenshot. Select Box 1 (bold display name) and Box 2 (regular username underneath) — both coordinates and font sizes will be saved.'
                : `Local text detection needed help on this ${chosenTpl.platform} screenshot. Drag a box over the username to replace — it will be saved and reused automatically.`,
          });
          return;
        }
      }

      // Strict platform isolation: TikTok Following-list rules apply ONLY when platform === 'TikTok'
      const followingMode = isTikTokFollowingMode(rawRegions, chosenTpl.platform);
      const regions: DetectedProfileRegions = followingMode
        ? {
            ...rawRegions,
            editingMode: 'tiktok-following-display-name',
            handleRegion: {
              ...rawRegions.handleRegion,
              enabled: true,
              hasAtPrefix: Boolean(
                rawRegions.handleRegion.originalText?.trim().startsWith('@')
              ),
              fontWeight: 'normal',
            },
            displayNameRegion: rawRegions.displayNameRegion
              ? {
                  ...rawRegions.displayNameRegion,
                  enabled: true,
                  hasAtPrefix: Boolean(
                    rawRegions.displayNameRegion.originalText?.trim().startsWith('@')
                  ),
                  fontWeight:
                    rawRegions.displayNameRegion.fontWeight === 'normal'
                      ? 'bold'
                      : rawRegions.displayNameRegion.fontWeight,
                }
              : null,
          }
        : {
            ...rawRegions,
            editingMode: 'default',
          };

      const displayNameUsed = followingMode
        ? stripAtPrefix(
            opts?.useCustomRegions && draftDisplayName.trim()
              ? draftDisplayName.trim().slice(0, 80)
              : check.username
          )
        : opts?.useCustomRegions && draftDisplayName.trim()
          ? draftDisplayName.trim().slice(0, 80)
          : check.displayName;

      // Save updated custom coordinates back to template so edits persist permanently
      if (opts?.useCustomRegions && draftRegions?.handleRegion) {
        void persistTemplateRegions(chosenTpl.id, regions);
      }

      setStage('editing');
      setStageHint(null);
      const rendered = await renderScreenshotOnCanvas({
        templateUrl: chosenTpl.url,
        platform: chosenTpl.platform,
        username: check.username,
        handle: check.handle,
        displayName: displayNameUsed,
        regions,
        includeDisclosureBar,
      });

      setStage('preparing');
      const totalMs = Math.max(1, Math.round(performance.now() - totalStart));
      const tempId = `local-${Date.now().toString(36)}`;
      const safeBase = `${check.platform}-${check.username}-mockup`
        .replace(/[^a-zA-Z0-9._-]+/g, '-')
        .slice(0, 60);

      const localGen: GeneratedScreenshot = {
        id: tempId,
        sourceUrl: check.normalizedUrl,
        platform: check.platform,
        username: check.username,
        handle: check.handle,
        displayNameUsed,
        templateId: chosenTpl.id,
        templateTitle: chosenTpl.title,
        pngFilename: `${safeBase}.png`,
        jpgFilename: `${safeBase}.jpg`,
        pngUrl: rendered.pngObjectUrl,
        jpgUrl: rendered.jpgObjectUrl,
        pngSizeBytes: rendered.pngBlob.size,
        jpgSizeBytes: rendered.jpgBlob.size,
        width: rendered.width,
        height: rendered.height,
        processingMs: totalMs,
        includeDisclosureBar,
        regions: structuredClone(regions),
        engine: 'manual-region-sharp',
        createdAt: new Date().toISOString(),
      };

      replaceLocalPreview({
        generationId: tempId,
        pngObjectUrl: rendered.pngObjectUrl,
        jpgObjectUrl: rendered.jpgObjectUrl,
        pngSizeBytes: rendered.pngBlob.size,
        jpgSizeBytes: rendered.jpgBlob.size,
        filenameBase: safeBase,
      });
      onSelectGeneration(localGen);
      setDraftRegions(structuredClone(regions));
      setDraftDisplayName(displayNameUsed);
      setTiming({
        urlMs,
        matchMs,
        editMs: rendered.editMs + localOcrMs,
        exportMs: rendered.exportMs,
        totalMs,
        mode: runMode,
      });
      setStage('completed');
      setGenerating(false);
      onNotify(
        runMode === 'local-ocr'
          ? `Detected text locally & generated in ${(totalMs / 1000).toFixed(2)}s (coordinates saved).`
          : `Generated in ${(totalMs / 1000).toFixed(2)}s (browser canvas).`
      );

      // Persist permanently to generation history in the background (no Sharp, no Gemini OCR)
      const fd = new FormData();
      fd.append('png', rendered.pngBlob, `${safeBase}.png`);
      fd.append('jpg', rendered.jpgBlob, `${safeBase}.jpg`);
      fd.append(
        'metadata',
        JSON.stringify({
          sourceUrl: check.normalizedUrl,
          templateId: chosenTpl.id,
          displayNameUsed,
          width: rendered.width,
          height: rendered.height,
          processingMs: totalMs,
          includeDisclosureBar,
          regions,
        })
      );
      void fetch('/api/social/generations/save', { method: 'POST', body: fd })
        .then(async (r) => {
          if (!r.ok) return;
          const saved = await r.json();
          if (saved?.generation) {
            const g = saved.generation as GeneratedScreenshot;
            onGenerationSaved?.(g);
            if (localPreviewRef.current?.generationId === tempId) {
              localPreviewRef.current = {
                ...localPreviewRef.current,
                generationId: g.id,
              };
              setLocalPreview(localPreviewRef.current);
              onSelectGeneration(g);
            }
          }
        })
        .catch(() => {
          // Local preview and PNG/JPG downloads stay usable even offline
        });
    } catch {
      setGenerating(false);
      setStage(null);
      setStageHint(null);
      // Offer manual position fallback instead of a dead-end error
      setPickerState({
        template: chosenTpl,
        pendingUrl: targetUrl,
        hint: 'Could not complete automatic editing. Select the text box manually to save and generate.',
      });
    }
  };

  const handleDownload = (format: 'png' | 'jpg') => {
    if (!activeGeneration) return;
    const isLocalMatch =
      localPreview && localPreview.generationId === activeGeneration.id;

    if (isLocalMatch) {
      const objectUrl =
        format === 'png' ? localPreview.pngObjectUrl : localPreview.jpgObjectUrl;
      const filename = `${localPreview.filenameBase}.${format}`;
      const sizeBytes =
        format === 'png' ? localPreview.pngSizeBytes : localPreview.jpgSizeBytes;

      // Instant 0ms local download directly from browser Blob URL
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);

      // Tiny non-blocking beacon to log download history without re-downloading image
      if (!activeGeneration.id.startsWith('local-')) {
        void fetch('/api/social/downloads/log', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          keepalive: true,
          body: JSON.stringify({
            generationId: activeGeneration.id,
            format,
            filename,
            sizeBytes,
          }),
        }).then(() => onDownloadTriggered('local'));
      }
      return;
    }

    const url = `${format === 'png' ? activeGeneration.pngUrl : activeGeneration.jpgUrl}?download=1`;
    onDownloadTriggered(url);
    const a = document.createElement('a');
    a.href = url;
    a.download = '';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleToggleDisclosure = (checked: boolean) => {
    setIncludeDisclosureBar(checked);
  };

  const updateRegionField = (
    target: 'handleRegion' | 'displayNameRegion',
    patch: Record<string, unknown>
  ) => {
    setDraftRegions((prev) => {
      if (!prev) return prev;
      if (target === 'displayNameRegion' && !prev.displayNameRegion) return prev;
      return {
        ...prev,
        [target]: {
          ...prev[target]!,
          ...patch,
        },
      };
    });
  };

  const activeTemplate =
    matchingTemplates.find((t) => t.id === selectedTemplateId) || matchingTemplates[0];
  const needsTemplateForDetected = Boolean(
    parsed.valid && parsed.platform && matchingTemplates.length === 0
  );
  const stageIndex = stage ? STAGE_LABELS.findIndex((s) => s.key === stage) : -1;
  const currentStageLabel =
    stageIndex >= 0 ? STAGE_LABELS[stageIndex].label : 'Processing...';
  const previewSrc = activeGeneration
    ? localPreview && localPreview.generationId === activeGeneration.id
      ? localPreview.pngObjectUrl
      : `${activeGeneration.pngUrl}?t=${encodeURIComponent(activeGeneration.pngFilename)}`
    : '';

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
        {/* Left: URL Input & Automatic Detection */}
        <section className="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 lg:col-span-4">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
              Generate customized screenshot
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
              Paste a social media link to detect the platform and username, match your template, and instantly replace the first profile username.
            </p>
          </div>

          <div className="mt-6 space-y-4">
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label htmlFor="social-url-input" className="text-xs font-semibold text-slate-700">
                  Social media URL
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setUrlInput(EXAMPLE_URL);
                    setErrorMsg(null);
                  }}
                  className="text-xs font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap"
                >
                  Try TikTok example
                </button>
              </div>
              <div className="relative">
                <Link2 className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="social-url-input"
                  type="url"
                  inputMode="url"
                  value={urlInput}
                  onChange={(e) => {
                    setUrlInput(e.target.value);
                    setErrorMsg(null);
                  }}
                  onKeyDown={(e) => {
                    if (
                      e.key === 'Enter' &&
                      parsed.valid &&
                      matchingTemplates.length > 0 &&
                      !generating
                    ) {
                      void handleGenerate();
                    }
                  }}
                  placeholder="https://www.tiktok.com/@offsfard/video/..."
                  className="h-12 w-full rounded-xl border border-slate-300 bg-white pl-10 pr-4 font-mono text-sm text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                />
              </div>
            </div>

            {urlInput.trim().length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5">
                {parsed.valid ? (
                  <div className="space-y-2">
                    <div className="flex items-start gap-2">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                      <div className="min-w-0 flex-1 text-sm">
                        <p className="font-semibold text-slate-900">Automatic detection ready</p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                          <span>
                            Platform: <strong className="text-slate-900">{parsed.platform}</strong>
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            Username:{' '}
                            <strong className="font-mono text-slate-900">{parsed.handle}</strong>
                          </span>
                        </p>
                      </div>
                    </div>

                    {matchingTemplates.length > 1 && (
                      <div className="pt-1">
                        <label
                          htmlFor="template-selector"
                          className="mb-1 block text-xs font-medium text-slate-600"
                        >
                          Choose matching {parsed.platform} template ({matchingTemplates.length})
                        </label>
                        <select
                          id="template-selector"
                          value={selectedTemplateId}
                          onChange={(e) => {
                            const nextId = e.target.value;
                            setSelectedTemplateId(nextId);
                            if (parsed.platform) saveRecentTemplate(parsed.platform, nextId);
                          }}
                          className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                        >
                          {matchingTemplates.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.title} ({t.width}×{t.height})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {matchingTemplates.length === 1 && activeTemplate && (
                      <div className="flex items-center justify-between gap-2 pl-6 text-xs text-slate-500">
                        <p className="truncate">
                          Matched:{' '}
                          <span className="font-medium text-slate-700">{activeTemplate.title}</span>
                          {activeTemplate.cachedRegions?.handleRegion && (
                            <span className="ml-1.5 text-emerald-700">· Coords saved</span>
                          )}
                        </p>
                        <button
                          type="button"
                          onClick={() =>
                            setPickerState({
                              template: activeTemplate,
                              pendingUrl: urlInput.trim(),
                            })
                          }
                          className="shrink-0 font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap"
                        >
                          Set text area
                        </button>
                      </div>
                    )}
                    {matchingTemplates.length > 1 && activeTemplate && (
                      <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                        <span>
                          {activeTemplate.cachedRegions?.handleRegion
                            ? 'Text coordinates saved'
                            : 'Detects locally on first generate'}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setPickerState({
                              template: activeTemplate,
                              pendingUrl: urlInput.trim(),
                            })
                          }
                          className="shrink-0 font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap"
                        >
                          Set text area
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex items-start gap-2 text-xs text-red-700">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <p>{parsed.reason}</p>
                  </div>
                )}
              </div>
            )}

            {needsTemplateForDetected && parsed.platform && (
              <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-3.5">
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    Upload a {parsed.platform} screenshot template
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    You have no saved template categorized as {parsed.platform} yet. Upload one now and it will auto-select.
                  </p>
                </div>
                <TemplateUploader
                  compact
                  defaultPlatform={parsed.platform}
                  onUploaded={(ws, count) => {
                    onWorkspaceUpdate(ws);
                    const newest = ws.templates.find((t) => t.platform === parsed.platform);
                    if (newest) setSelectedTemplateId(newest.id);
                    onNotify(`Uploaded ${count} ${parsed.platform} template.`);
                  }}
                  onError={(msg) => onNotify(msg, 'error')}
                />
              </div>
            )}

            <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm">
              <span className="text-slate-700">Add edited mockup disclosure bar</span>
              <input
                type="checkbox"
                checked={includeDisclosureBar}
                onChange={(e) => handleToggleDisclosure(e.target.checked)}
                className="h-5 w-5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
              />
            </label>

            {errorMsg && (
              <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <p>{errorMsg}</p>
              </div>
            )}

            <button
              type="button"
              disabled={generating || !parsed.valid || matchingTemplates.length === 0}
              onClick={() => void handleGenerate()}
              className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
            >
              {generating ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {currentStageLabel}...
                </>
              ) : (
                'Generate Screenshot'
              )}
            </button>

            {stage && (
              <div
                aria-live="polite"
                className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5"
              >
                <ol className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] font-medium">
                  {STAGE_LABELS.map((item, idx) => {
                    const isDone =
                      stage === 'completed' || (stageIndex >= 0 && idx < stageIndex);
                    const isActive = stage !== 'completed' && idx === stageIndex;
                    return (
                      <li
                        key={item.key}
                        className={`inline-flex items-center gap-1 whitespace-nowrap ${
                          isDone
                            ? 'text-emerald-700'
                            : isActive
                              ? 'text-blue-700'
                              : 'text-slate-400'
                        }`}
                      >
                        <span
                          className={`inline-block h-1.5 w-1.5 rounded-full ${
                            isDone
                              ? 'bg-emerald-500'
                              : isActive
                                ? 'bg-blue-600'
                                : 'bg-slate-300'
                          }`}
                        />
                        {item.label}
                      </li>
                    );
                  })}
                </ol>
                {stageHint && generating && (
                  <p className="mt-1.5 text-[11px] text-blue-700">{stageHint}</p>
                )}
                {timing && stage === 'completed' && (
                  <p className="mt-1.5 border-t border-slate-200/80 pt-1.5 text-[11px] text-slate-500 tabular-nums">
                    {timing.totalMs}ms total · URL {timing.urlMs}ms · Match {timing.matchMs}ms ·
                    Edit {timing.editMs}ms
                    {timing.exportMs > 0 ? ` · Export ${timing.exportMs}ms` : ''} ·{' '}
                    {timing.mode === 'local-ocr'
                      ? 'Local OCR + Canvas'
                      : timing.mode === 'manual-picker'
                        ? 'Saved box + Canvas'
                        : 'Browser canvas'}
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="mt-6 flex items-start gap-2 border-t border-slate-100 pt-4 text-xs leading-relaxed text-slate-500">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
            <p>
              Generated images are edited mockups for visual previews, not authentic captures from social media platforms.
            </p>
          </div>
        </section>

        {/* Right: Preview & Export */}
        <section className="flex flex-col rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Preview &amp; Export</h2>
              {activeGeneration ? (
                <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500 tabular-nums">
                  <span className="font-medium text-slate-700">{activeGeneration.platform}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-800">{activeGeneration.handle}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {activeGeneration.width}×{activeGeneration.height}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{(activeGeneration.processingMs / 1000).toFixed(2)}s</span>
                </p>
              ) : (
                <p className="mt-0.5 text-xs text-slate-500">
                  Your customized screenshot preview appears here immediately after generation.
                </p>
              )}
            </div>

            {activeGeneration && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const tpl = templates.find((t) => t.id === activeGeneration.templateId);
                    if (tpl) {
                      setPickerState({
                        template: tpl,
                        pendingUrl: activeGeneration.sourceUrl,
                      });
                    }
                  }}
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap"
                >
                  <MousePointerClick className="h-3.5 w-3.5" />
                  Set text area
                </button>
                <button
                  type="button"
                  onClick={() => setShowFineTune((v) => !v)}
                  className={`inline-flex h-10 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                    showFineTune
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  OCR mask
                </button>
              </div>
            )}
          </div>

          <div className="mt-4">
            {generating ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50 py-24 text-center">
                <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
                <p className="mt-3 text-sm font-semibold text-slate-900">
                  {currentStageLabel}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Replacing only the first profile username while preserving layout and colors.
                </p>
              </div>
            ) : activeGeneration ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50 p-3 sm:p-5">
                <img
                  src={previewSrc}
                  alt={`Edited ${activeGeneration.platform} mockup for ${activeGeneration.handle}`}
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="max-h-[540px] w-auto max-w-full rounded-lg border border-slate-200 bg-white object-contain shadow-sm"
                />
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50 py-20 text-center">
                <ImageIcon className="h-9 w-9 text-slate-400" strokeWidth={1.5} />
                <p className="mt-3 text-sm font-semibold text-slate-900">
                  No mockup generated yet
                </p>
                <p className="mt-1 max-w-xs text-xs leading-relaxed text-slate-500">
                  {templates.length === 0
                    ? 'Start by uploading at least one platform screenshot template, then paste a social URL.'
                    : 'Paste a supported social media link on the left and tap Generate Screenshot.'}
                </p>
                {templates.length === 0 && (
                  <button
                    type="button"
                    onClick={onOpenTemplates}
                    className="mt-4 inline-flex h-11 items-center rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-900 hover:bg-slate-100"
                  >
                    Upload first template
                  </button>
                )}
              </div>
            )}
          </div>

          {activeGeneration && (
            <div className="mt-4 space-y-4">
              {isTikTokFollowingMode(activeGeneration.regions, activeGeneration.platform) ? (
                <p className="text-xs text-slate-600">
                  TikTok Following-list mode: replaced both lines in the first profile — bold display name
                  {activeGeneration.regions.displayNameRegion?.originalText
                    ? ` ("${activeGeneration.regions.displayNameRegion.originalText}" → ${activeGeneration.displayNameUsed})`
                    : ` (→ ${activeGeneration.displayNameUsed})`}{' '}
                  and regular username
                  {activeGeneration.regions.handleRegion?.originalText
                    ? ` ("${activeGeneration.regions.handleRegion.originalText}" → ${activeGeneration.displayNameUsed})`
                    : ` (→ ${activeGeneration.displayNameUsed})`}
                  . All other profiles, avatars, buttons, and counts remain untouched.
                </p>
              ) : (
                activeGeneration.regions.profileCount > 1 && (
                  <p className="text-xs text-slate-600">
                    Detected {activeGeneration.regions.profileCount} profiles in this template. Only the first profile was replaced; the others remain unchanged.
                  </p>
                )
              )}

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <button
                  type="button"
                  onClick={() => handleDownload('png')}
                  className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white transition-colors hover:bg-slate-800 whitespace-nowrap"
                >
                  <Download className="h-4 w-4" />
                  Download PNG
                  <span className="text-xs font-normal text-slate-300 tabular-nums">
                    {formatBytes(activeGeneration.pngSizeBytes)}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownload('jpg')}
                  className="inline-flex h-12 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-900 transition-colors hover:bg-slate-50 whitespace-nowrap"
                >
                  <Download className="h-4 w-4" />
                  Download JPG
                  <span className="text-xs font-normal text-slate-500 tabular-nums">
                    {formatBytes(activeGeneration.jpgSizeBytes)}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={generating}
                  onClick={() =>
                    void handleGenerate({
                      overrideUrl: activeGeneration.sourceUrl,
                      overrideTemplateId: activeGeneration.templateId,
                      forceRedetect: true,
                    })
                  }
                  className="inline-flex h-12 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-900 transition-colors hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
                >
                  <RefreshCw className={`h-4 w-4 ${generating ? 'animate-spin' : ''}`} />
                  Regenerate
                </button>
              </div>

              {showFineTune && draftRegions && (
                <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-slate-900">Fine-tune OCR erase area</p>
                    <p className="text-xs text-slate-500">
                      Adjusts where the original username is erased on the base screenshot
                    </p>
                  </div>

                  {activeGeneration.platform === 'TikTok' && draftRegions.displayNameRegion && (
                    <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs">
                      <span className="font-medium text-slate-700">
                        TikTok Following-list mode (replace both lines in first profile)
                      </span>
                      <input
                        type="checkbox"
                        checked={isTikTokFollowingMode(draftRegions, activeGeneration.platform)}
                        onChange={(e) => {
                          const enableFollowing = e.target.checked;
                          setDraftRegions((prev) => {
                            if (!prev || !prev.displayNameRegion) return prev;
                            return {
                              ...prev,
                              editingMode: enableFollowing
                                ? 'tiktok-following-display-name'
                                : 'default',
                              handleRegion: {
                                ...prev.handleRegion,
                                enabled: true,
                                fontWeight: enableFollowing
                                  ? 'normal'
                                  : prev.handleRegion.fontWeight,
                              },
                              displayNameRegion: {
                                ...prev.displayNameRegion,
                                enabled: true,
                                fontWeight: enableFollowing
                                  ? 'bold'
                                  : prev.displayNameRegion.fontWeight,
                              },
                            };
                          });
                          if (enableFollowing) {
                            setDraftDisplayName(stripAtPrefix(activeGeneration.username));
                          }
                        }}
                        className="h-4 w-4 rounded border-slate-300 text-blue-600"
                      />
                    </label>
                  )}

                  {(() => {
                    const lockedFollowing = isTikTokFollowingMode(
                      draftRegions,
                      activeGeneration.platform
                    );
                    return (
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div className="space-y-3">
                          <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                            <input
                              type="checkbox"
                              checked={draftRegions.handleRegion.enabled}
                              onChange={(e) =>
                                updateRegionField('handleRegion', { enabled: e.target.checked })
                              }
                              className="h-4 w-4 rounded border-slate-300 text-blue-600"
                            />
                            {lockedFollowing
                              ? `Line 2 · Regular username (${draftRegions.handleRegion.originalText || activeGeneration.username})`
                              : `Replace handle (${activeGeneration.handle})`}
                          </label>
                          <div>
                            <div className="mb-1 flex justify-between text-xs text-slate-600 tabular-nums">
                              <span>Horizontal nudge</span>
                              <span>{draftRegions.handleRegion.offsetX ?? 0}</span>
                            </div>
                            <input
                              type="range"
                              min={-80}
                              max={80}
                              step={1}
                              value={draftRegions.handleRegion.offsetX ?? 0}
                              onChange={(e) =>
                                updateRegionField('handleRegion', { offsetX: Number(e.target.value) })
                              }
                              className="studio-slider w-full"
                            />
                          </div>
                          <div>
                            <div className="mb-1 flex justify-between text-xs text-slate-600 tabular-nums">
                              <span>Vertical nudge</span>
                              <span>{draftRegions.handleRegion.offsetY ?? 0}</span>
                            </div>
                            <input
                              type="range"
                              min={-60}
                              max={60}
                              step={1}
                              value={draftRegions.handleRegion.offsetY ?? 0}
                              onChange={(e) =>
                                updateRegionField('handleRegion', { offsetY: Number(e.target.value) })
                              }
                              className="studio-slider w-full"
                            />
                          </div>
                          <div>
                            <div className="mb-1 flex justify-between text-xs text-slate-600 tabular-nums">
                              <span>Font size</span>
                              <span>
                                {Math.round((draftRegions.handleRegion.fontSizeScale ?? 1) * 100)}%
                              </span>
                            </div>
                            <input
                              type="range"
                              min={0.75}
                              max={1.45}
                              step={0.02}
                              value={draftRegions.handleRegion.fontSizeScale ?? 1}
                              onChange={(e) =>
                                updateRegionField('handleRegion', {
                                  fontSizeScale: Number(e.target.value),
                                })
                              }
                              className="studio-slider w-full"
                            />
                          </div>
                        </div>

                        {draftRegions.displayNameRegion ? (
                          <div className="space-y-3">
                            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                              <input
                                type="checkbox"
                                checked={draftRegions.displayNameRegion.enabled}
                                onChange={(e) =>
                                  updateRegionField('displayNameRegion', { enabled: e.target.checked })
                                }
                                className="h-4 w-4 rounded border-slate-300 text-blue-600"
                              />
                              {lockedFollowing
                                ? 'Line 1 · Bold display name'
                                : 'Replace display name'}
                            </label>
                            <input
                              type="text"
                              value={draftDisplayName}
                              onChange={(e) => setDraftDisplayName(e.target.value)}
                              placeholder="Display name"
                              className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                            />
                            {lockedFollowing && (
                              <>
                                <div>
                                  <div className="mb-1 flex justify-between text-xs text-slate-600 tabular-nums">
                                    <span>Horizontal nudge</span>
                                    <span>{draftRegions.displayNameRegion.offsetX ?? 0}</span>
                                  </div>
                                  <input
                                    type="range"
                                    min={-80}
                                    max={80}
                                    step={1}
                                    value={draftRegions.displayNameRegion.offsetX ?? 0}
                                    onChange={(e) =>
                                      updateRegionField('displayNameRegion', {
                                        offsetX: Number(e.target.value),
                                      })
                                    }
                                    className="studio-slider w-full"
                                  />
                                </div>
                                <div>
                                  <div className="mb-1 flex justify-between text-xs text-slate-600 tabular-nums">
                                    <span>Vertical nudge</span>
                                    <span>{draftRegions.displayNameRegion.offsetY ?? 0}</span>
                                  </div>
                                  <input
                                    type="range"
                                    min={-60}
                                    max={60}
                                    step={1}
                                    value={draftRegions.displayNameRegion.offsetY ?? 0}
                                    onChange={(e) =>
                                      updateRegionField('displayNameRegion', {
                                        offsetY: Number(e.target.value),
                                      })
                                    }
                                    className="studio-slider w-full"
                                  />
                                </div>
                              </>
                            )}
                            <div>
                              <div className="mb-1 flex justify-between text-xs text-slate-600 tabular-nums">
                                <span>Font size</span>
                                <span>
                                  {Math.round(
                                    (draftRegions.displayNameRegion.fontSizeScale ?? 1) * 100
                                  )}
                                  %
                                </span>
                              </div>
                              <input
                                type="range"
                                min={0.75}
                                max={1.35}
                                step={0.02}
                                value={draftRegions.displayNameRegion.fontSizeScale ?? 1}
                                onChange={(e) =>
                                  updateRegionField('displayNameRegion', {
                                    fontSizeScale: Number(e.target.value),
                                  })
                                }
                                className="studio-slider w-full"
                              />
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center text-xs text-slate-500">
                            Only a single handle area was detected for the first profile in this screenshot.
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  <button
                    type="button"
                    disabled={generating}
                    onClick={() =>
                      void handleGenerate({
                        useCustomRegions: true,
                        overrideUrl: activeGeneration.sourceUrl,
                        overrideTemplateId: activeGeneration.templateId,
                      })
                    }
                    className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
                  >
                    Rebuild base layer
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Clean full-width summary strip */}
      <section className="grid grid-cols-3 divide-x divide-slate-200 rounded-2xl border border-slate-200 bg-white">
        <div className="p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Saved templates</p>
          <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">{templates.length}</p>
        </div>
        <div className="p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Generated mockups</p>
          <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
            {generations.length}
          </p>
        </div>
        <div className="p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Total downloads</p>
          <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">{downloadCount}</p>
        </div>
      </section>

      {pickerState && (
        <ManualRegionPicker
          template={pickerState.template}
          initialHint={pickerState.hint}
          onSave={async (regions) => {
            const targetTpl = pickerState.template;
            const pendingUrl = pickerState.pendingUrl || urlInput.trim();
            setPickerState(null);
            await persistTemplateRegions(targetTpl.id, regions);
            if (pendingUrl) {
              await handleGenerate({
                overrideUrl: pendingUrl,
                overrideTemplateId: targetTpl.id,
                overrideRegions: regions,
                modeHint: 'manual-picker',
              });
            } else {
              onNotify(`Saved text coordinates for "${targetTpl.title}".`);
            }
          }}
          onCancel={() => setPickerState(null)}
        />
      )}
    </div>
  );
}
