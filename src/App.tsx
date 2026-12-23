'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { AppShell } from './components/AppShell.tsx';
import { ToastBar, type ToastMessage } from './components/ToastBar.tsx';
import { fetchWorkspace } from './lib/api.ts';
import { DashboardPage } from './views/DashboardPage.tsx';
import { DownloadsPage } from './views/DownloadsPage.tsx';
import { HomePage } from './views/HomePage.tsx';
import { MyProjectsPage } from './views/MyProjectsPage.tsx';
import { SettingsPage } from './views/SettingsPage.tsx';
import { SpeakerDetectionPage } from './views/SpeakerDetectionPage.tsx';
import { TextToSpeechPage } from './views/TextToSpeechPage.tsx';
import { VideoToTextPage } from './views/VideoToTextPage.tsx';
import { VoiceChangerPage } from './views/VoiceChangerPage.tsx';
import { VoiceSeparationPage } from './views/VoiceSeparationPage.tsx';
import type { PageId, WorkspaceData } from './types.ts';

const VALID_PAGES: PageId[] = [
  'home',
  'dashboard',
  'tts',
  'video-to-text',
  'speakers',
  'separation',
  'voice-changer',
  'projects',
  'downloads',
  'settings',
];

function getInitialPage(): PageId {
  if (typeof window === 'undefined') return 'home';
  const hash = window.location.hash.replace('#', '') as PageId;
  return VALID_PAGES.includes(hash) ? hash : 'home';
}

export default function App() {
  const [activePage, setActivePage] = useState<PageId>('home');
  const [hydrated, setHydrated] = useState(false);
  const [workspace, setWorkspace] = useState<WorkspaceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [vcPreselect, setVcPreselect] = useState<{
    sourceType: 'recording' | 'project' | 'speaker';
    sourceId: string;
    projectId?: string;
  } | null>(null);
  const [activeJobLabel, setActiveJobLabel] = useState<string | null>(null);
  const [activeJobProgress, setActiveJobProgress] = useState<number | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const notify = useCallback((type: 'success' | 'error', message: string) => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ id: String(Date.now()), type, message });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, type === 'error' ? 6500 : 4200);
  }, []);

  const refreshWorkspace = useCallback(async () => {
    try {
      const ws = await fetchWorkspace();
      setWorkspace(ws);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to connect to VoiceCraft server.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setActivePage(getInitialPage());
    setHydrated(true);
    void refreshWorkspace();
    const onHashChange = () => {
      const next = getInitialPage();
      setActivePage(next);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, [refreshWorkspace]);
  void hydrated;

  const handleNavigate = useCallback((page: PageId, projectId?: string) => {
    if (projectId) {
      setSelectedProjectId(projectId);
    }
    setActivePage(page);
    if (window.location.hash !== `#${page}`) {
      window.history.pushState(null, '', `#${page}`);
    }
  }, []);

  const handleJobChange = useCallback((label: string | null, progress: number | null) => {
    setActiveJobLabel(label);
    setActiveJobProgress(progress);
  }, []);

  const handleSendRecordingToVoiceChanger = useCallback(
    (recordingId: string) => {
      setVcPreselect({ sourceType: 'recording', sourceId: recordingId });
      handleNavigate('voice-changer');
    },
    [handleNavigate]
  );

  const handleSendSpeakerToVoiceChanger = useCallback(
    (projectId: string, speakerId: string) => {
      setVcPreselect({ sourceType: 'speaker', sourceId: speakerId, projectId });
      handleNavigate('voice-changer');
    },
    [handleNavigate]
  );

  return (
    <>
      <AppShell
        activePage={activePage}
        onNavigate={(p) => handleNavigate(p)}
        activeJobLabel={activeJobLabel}
        activeJobProgress={activeJobProgress}
      >
        {loading ? (
          <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3">
            <Loader2 className="h-7 w-7 animate-spin text-violet-400" />
            <p className="text-sm text-slate-400">Loading VoiceCraft workspace…</p>
          </div>
        ) : loadError || !workspace ? (
          <div className="mx-auto mt-16 max-w-md rounded-xl border border-red-500/30 bg-[#170f18] p-6 text-center">
            <h1 className="font-display text-lg font-semibold text-white">
              Could not load VoiceCraft
            </h1>
            <p className="mt-2 text-sm text-red-200">{loadError || 'Server returned no data.'}</p>
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                void refreshWorkspace();
              }}
              className="mt-5 rounded-lg bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500"
            >
              Retry
            </button>
          </div>
        ) : (
          <>
            {activePage === 'home' && (
              <HomePage stats={workspace.stats} onNavigate={(p) => handleNavigate(p)} />
            )}
            {activePage === 'dashboard' && (
              <DashboardPage
                workspace={workspace}
                activeJobLabel={activeJobLabel}
                activeJobProgress={activeJobProgress}
                onNavigate={handleNavigate}
              />
            )}
            {activePage === 'tts' && (
              <TextToSpeechPage
                recordings={workspace.recordings}
                settings={workspace.settings}
                onWorkspaceUpdate={setWorkspace}
                onNotify={notify}
                onSendToVoiceChanger={handleSendRecordingToVoiceChanger}
                onRefreshWorkspace={() => void refreshWorkspace()}
              />
            )}
            {activePage === 'video-to-text' && (
              <VideoToTextPage
                projects={workspace.projects}
                selectedProjectId={selectedProjectId}
                onSelectProject={setSelectedProjectId}
                onWorkspaceUpdate={setWorkspace}
                onJobChange={handleJobChange}
                onNotify={notify}
                onNavigate={handleNavigate}
                onRefreshWorkspace={() => void refreshWorkspace()}
              />
            )}
            {activePage === 'speakers' && (
              <SpeakerDetectionPage
                projects={workspace.projects}
                selectedProjectId={selectedProjectId}
                onSelectProject={setSelectedProjectId}
                onWorkspaceUpdate={setWorkspace}
                onJobChange={handleJobChange}
                onNotify={notify}
                onSendSpeakerToVoiceChanger={handleSendSpeakerToVoiceChanger}
                onRefreshWorkspace={() => void refreshWorkspace()}
              />
            )}
            {activePage === 'separation' && (
              <VoiceSeparationPage
                projects={workspace.projects}
                selectedProjectId={selectedProjectId}
                onSelectProject={setSelectedProjectId}
                onWorkspaceUpdate={setWorkspace}
                onJobChange={handleJobChange}
                onNotify={notify}
                onRefreshWorkspace={() => void refreshWorkspace()}
              />
            )}
            {activePage === 'voice-changer' && (
              <VoiceChangerPage
                projects={workspace.projects}
                recordings={workspace.recordings}
                preselectedSource={vcPreselect}
                onWorkspaceUpdate={setWorkspace}
                onNotify={notify}
                onRefreshWorkspace={() => void refreshWorkspace()}
              />
            )}
            {activePage === 'projects' && (
              <MyProjectsPage
                projects={workspace.projects}
                onNavigate={handleNavigate}
                onWorkspaceUpdate={setWorkspace}
                onNotify={notify}
              />
            )}
            {activePage === 'downloads' && (
              <DownloadsPage
                recordings={workspace.recordings}
                downloadLog={workspace.downloads}
                onWorkspaceUpdate={setWorkspace}
                onNotify={notify}
                onRefreshWorkspace={() => void refreshWorkspace()}
              />
            )}
            {activePage === 'settings' && (
              <SettingsPage
                settings={workspace.settings}
                capabilities={workspace.capabilities}
                onWorkspaceUpdate={setWorkspace}
                onNotify={notify}
              />
            )}
          </>
        )}
      </AppShell>
      <ToastBar toast={toast} onDismiss={() => setToast(null)} />
    </>
  );
}
