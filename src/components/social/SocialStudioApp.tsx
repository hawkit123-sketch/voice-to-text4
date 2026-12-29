'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Wand2,
  LayoutGrid,
  History,
  Download,
  Loader2,
  X,
} from 'lucide-react';
import type {
  GeneratedScreenshot,
  ScreenshotTemplate,
  SocialDbStatus,
  SocialWorkspacePayload,
} from '@/src/types/social.ts';
import GeneratorView from './GeneratorView.tsx';
import TemplateManager from './TemplateManager.tsx';
import HistoryView from './HistoryView.tsx';
import DownloadsView from './DownloadsView.tsx';

type TabKey = 'generate' | 'templates' | 'history' | 'downloads';

const NAV_ITEMS: Array<{ key: TabKey; label: string; icon: typeof Wand2 }> = [
  { key: 'generate', label: 'Generate', icon: Wand2 },
  { key: 'templates', label: 'Templates', icon: LayoutGrid },
  { key: 'history', label: 'History', icon: History },
  { key: 'downloads', label: 'Downloads', icon: Download },
];

export default function SocialStudioApp() {
  const [tab, setTab] = useState<TabKey>('generate');
  const [loading, setLoading] = useState(true);
  const [workspace, setWorkspace] = useState<SocialWorkspacePayload>({
    templates: [],
    generations: [],
    downloads: [],
    dbStatus: {
      configured: false,
      reachable: false,
      schemaReady: false,
      storageReady: false,
      bucketName: 'social-screenshot-templates',
      tableName: 'screenshot_templates',
      templatesInSupabase: 0,
      activeBackend: 'local-disk',
      lastSyncedAt: null,
      lastError: null,
      schemaSql: '',
    },
    geminiConfigured: true,
  });
  const [activeGeneration, setActiveGeneration] = useState<GeneratedScreenshot | null>(null);
  const [prefillTemplateId, setPrefillTemplateId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; tone: 'success' | 'error' } | null>(null);

  const notify = useCallback((msg: string, tone: 'success' | 'error' = 'success') => {
    setToast({ msg, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const loadWorkspace = useCallback(async () => {
    try {
      const res = await fetch('/api/social/workspace', { cache: 'no-store' });
      if (!res.ok) throw new Error('Failed to load workspace.');
      const data = (await res.json()) as SocialWorkspacePayload;
      setWorkspace(data);
      setActiveGeneration((prev) =>
        prev && data.generations.some((g) => g.id === prev.id)
          ? data.generations.find((g) => g.id === prev.id) || null
          : data.generations[0] || null
      );
    } catch {
      notify('Could not load saved templates and history.', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const handleDownloadTriggered = useCallback(() => {
    setTimeout(() => {
      void loadWorkspace();
    }, 900);
  }, [loadWorkspace]);

  const handleSyncComplete = useCallback(
    (dbStatus: SocialDbStatus, _synced?: boolean, updatedWorkspace?: SocialWorkspacePayload) => {
      if (updatedWorkspace) {
        setWorkspace(updatedWorkspace);
      } else {
        setWorkspace((prev) => ({ ...prev, dbStatus }));
      }
    },
    []
  );

  const handleUseTemplate = useCallback((tpl: ScreenshotTemplate) => {
    setPrefillTemplateId(tpl.id);
    setTab('generate');
  }, []);

  const handleOpenGeneration = useCallback((gen: GeneratedScreenshot) => {
    setActiveGeneration(gen);
    setTab('generate');
  }, []);

  const handleUpsertGeneration = useCallback((gen: GeneratedScreenshot) => {
    setWorkspace((prev) => {
      const exists = prev.generations.some((g) => g.id === gen.id);
      return {
        ...prev,
        generations: exists
          ? prev.generations.map((g) => (g.id === gen.id ? gen : g))
          : [gen, ...prev.generations],
      };
    });
  }, []);

  const handleOpenTemplates = useCallback(() => setTab('templates'), []);
  const handleClearPrefill = useCallback(() => setPrefillTemplateId(null), []);

  return (
    <div className="min-h-screen bg-[#F6F7F9] pb-20 md:pb-12">
      {/* Top Bar Contract: Brand wordmark — 4 concise single-line nav links — 1 primary CTA */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-8 px-4 sm:h-16 sm:px-6">
          <button
            type="button"
            onClick={() => setTab('generate')}
            className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 sm:text-lg"
          >
            Social Screenshot Generator
          </button>

          <nav className="hidden items-center gap-6 md:flex">
            {NAV_ITEMS.map((item) => {
              const active = tab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setTab(item.key)}
                  className={`relative py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active ? 'text-slate-900' : 'text-slate-500 hover:text-slate-900'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-blue-600" />
                  )}
                </button>
              );
            })}
          </nav>

          <button
            type="button"
            onClick={() => setTab('templates')}
            className="inline-flex h-10 shrink-0 items-center justify-center rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white transition-colors hover:bg-slate-800 whitespace-nowrap"
          >
            Upload Template
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
        {loading ? (
          <div className="flex flex-col items-center justify-center py-28">
            <Loader2 className="h-7 w-7 animate-spin text-blue-600" />
            <p className="mt-3 text-sm text-slate-500">Loading your templates and history...</p>
          </div>
        ) : (
          <>
            {tab === 'generate' && (
              <GeneratorView
                templates={workspace.templates}
                generations={workspace.generations}
                downloadCount={workspace.downloads.length}
                geminiConfigured={workspace.geminiConfigured}
                activeGeneration={activeGeneration}
                prefillTemplateId={prefillTemplateId}
                onClearPrefillTemplate={handleClearPrefill}
                onSelectGeneration={setActiveGeneration}
                onGenerationSaved={handleUpsertGeneration}
                onWorkspaceUpdate={setWorkspace}
                onOpenTemplates={handleOpenTemplates}
                onDownloadTriggered={handleDownloadTriggered}
                onNotify={notify}
              />
            )}
            {tab === 'templates' && (
              <TemplateManager
                templates={workspace.templates}
                dbStatus={workspace.dbStatus}
                onWorkspaceUpdate={setWorkspace}
                onUseTemplate={handleUseTemplate}
                onNotify={notify}
              />
            )}
            {tab === 'history' && (
              <HistoryView
                generations={workspace.generations}
                onOpenGeneration={handleOpenGeneration}
                onWorkspaceUpdate={setWorkspace}
                onDownloadTriggered={handleDownloadTriggered}
                onNotify={notify}
              />
            )}
            {tab === 'downloads' && (
              <DownloadsView
                downloads={workspace.downloads}
                dbStatus={workspace.dbStatus}
                onSyncComplete={handleSyncComplete}
                onDownloadTriggered={handleDownloadTriggered}
                onNotify={notify}
              />
            )}
          </>
        )}
      </main>

      {/* Mobile thumb-zone bottom navigation */}
      <nav
        aria-label="Primary mobile navigation"
        className="fixed inset-x-0 bottom-0 z-30 grid h-[60px] grid-cols-4 border-t border-slate-200 bg-white/95 backdrop-blur-md md:hidden"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                active ? 'text-blue-600' : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <Icon className="h-5 w-5" strokeWidth={active ? 2.2 : 1.8} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Toast feedback */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-20 left-4 right-4 z-40 mx-auto flex max-w-md items-center justify-between gap-3 rounded-xl px-4 py-3 text-sm font-medium shadow-lg md:bottom-6 md:left-auto md:right-6 ${
            toast.tone === 'error'
              ? 'border border-red-200 bg-red-600 text-white'
              : 'bg-slate-900 text-white'
          }`}
        >
          <span>{toast.msg}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Dismiss message"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-white/80 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}
