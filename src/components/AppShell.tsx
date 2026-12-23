'use client';

import React, { useState } from 'react';
import {
  AudioLines,
  Download,
  FileAudio,
  FolderOpen,
  Home,
  LayoutDashboard,
  Menu,
  Mic2,
  Settings,
  SlidersHorizontal,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import type { PageId } from '../types.ts';

interface NavGroup {
  label: string;
  items: Array<{ id: PageId; label: string; icon: React.ComponentType<{ className?: string }> }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Overview',
    items: [
      { id: 'home', label: 'Home', icon: Home },
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    ],
  },
  {
    label: 'Voice Studio',
    items: [
      { id: 'tts', label: 'Text to Speech', icon: Mic2 },
      { id: 'video-to-text', label: 'Video to Text', icon: FileAudio },
      { id: 'speakers', label: 'Speaker Detection', icon: Users },
      { id: 'separation', label: 'Voice Separation', icon: SlidersHorizontal },
      { id: 'voice-changer', label: 'Voice Changer', icon: Wand2 },
    ],
  },
  {
    label: 'Library',
    items: [
      { id: 'projects', label: 'My Projects', icon: FolderOpen },
      { id: 'downloads', label: 'Downloads', icon: Download },
      { id: 'settings', label: 'Settings', icon: Settings },
    ],
  },
];

const PAGE_TITLES: Record<PageId, string> = {
  home: 'Home',
  dashboard: 'Dashboard',
  tts: 'Text to Speech',
  'video-to-text': 'Video to Text & Voice',
  speakers: 'Speaker Detection',
  separation: 'Voice Separation',
  'voice-changer': 'Voice Changer',
  projects: 'My Projects',
  downloads: 'Downloads',
  settings: 'Settings',
};

interface AppShellProps {
  activePage: PageId;
  onNavigate: (page: PageId) => void;
  activeJobLabel?: string | null;
  activeJobProgress?: number | null;
  children: React.ReactNode;
}

export function AppShell({
  activePage,
  onNavigate,
  activeJobLabel,
  activeJobProgress,
  children,
}: AppShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleNav = (page: PageId) => {
    onNavigate(page);
    setMobileOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const renderSidebarNav = () => (
    <nav className="flex flex-1 flex-col gap-6 overflow-y-auto px-3 py-4" aria-label="Primary navigation">
      {NAV_GROUPS.map((group) => (
        <div key={group.label}>
          <p className="mb-2 px-3 text-[11px] font-medium tracking-wider text-slate-500">
            {group.label}
          </p>
          <div className="flex flex-col gap-1">
            {group.items.map((item) => {
              const Icon = item.icon;
              const isActive = activePage === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNav(item.id)}
                  className={`flex min-h-[40px] w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-gradient-to-r from-violet-600/25 to-blue-600/15 text-white shadow-[inset_0_0_0_1px_rgba(139,92,246,0.35)]'
                      : 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-100'
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      isActive ? 'text-violet-300' : 'text-slate-500'
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );

  return (
    <div className="min-h-dvh bg-[#060911] text-slate-100">
      {/* Desktop Fixed Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[248px] flex-col border-r border-slate-400/12 bg-[#080c17] lg:flex">
        <div className="flex h-16 shrink-0 items-center gap-2.5 border-b border-slate-400/12 px-5">
          <button
            type="button"
            onClick={() => handleNav('home')}
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0 text-left"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-violet-600 to-blue-600 text-white">
              <AudioLines className="h-4 w-4" />
            </span>
            <span className="font-display text-lg font-bold tracking-tight text-white">
              VoiceCraft
            </span>
          </button>
        </div>
        {renderSidebarNav()}
        <div className="border-t border-slate-400/12 px-5 py-4 text-xs text-slate-500">
          <p className="font-medium text-slate-300">Free Studio Access</p>
          <p className="mt-0.5 leading-relaxed text-slate-500">
            No subscriptions required. Files stay in your local workspace.
          </p>
        </div>
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div
            className="absolute inset-0 bg-black/70 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative flex h-full w-[276px] max-w-[85vw] flex-col border-r border-slate-400/15 bg-[#080c17]">
            <div className="flex h-16 items-center justify-between border-b border-slate-400/12 px-4">
              <span className="flex items-center gap-2.5 font-display text-lg font-bold text-white">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-violet-600 to-blue-600 text-white">
                  <AudioLines className="h-4 w-4" />
                </span>
                VoiceCraft
              </span>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                aria-label="Close navigation menu"
                className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {renderSidebarNav()}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-h-dvh flex-col lg:pl-[248px]">
        {/* Clean Mobile / Desktop Top Bar */}
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-slate-400/12 bg-[#060911]/90 px-4 backdrop-blur-md sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-400/15 text-slate-300 hover:bg-slate-800/60 hover:text-white lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <p className="truncate font-display text-base font-semibold text-white">
                {PAGE_TITLES[activePage]}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            {activePage !== 'video-to-text' && (
              <button
                type="button"
                onClick={() => handleNav('video-to-text')}
                className="hidden rounded-lg border border-slate-400/20 px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-violet-400/40 hover:text-white whitespace-nowrap shrink-0 sm:inline-flex"
              >
                Upload Media
              </button>
            )}
            <button
              type="button"
              onClick={() => handleNav(activePage === 'tts' ? 'downloads' : 'tts')}
              className="inline-flex rounded-lg bg-gradient-to-r from-violet-600 to-blue-600 px-4 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90 whitespace-nowrap shrink-0"
            >
              {activePage === 'tts' ? 'Open Downloads' : 'New Speech'}
            </button>
          </div>
        </header>

        {/* Active Upload / Processing Bar */}
        {activeJobLabel && (
          <div className="border-b border-violet-500/25 bg-violet-950/35 px-4 py-2.5 sm:px-6 lg:px-8">
            <div className="mx-auto flex max-w-7xl items-center justify-between gap-4">
              <p className="truncate text-xs font-medium text-violet-200">{activeJobLabel}</p>
              {typeof activeJobProgress === 'number' && (
                <div className="flex shrink-0 items-center gap-2.5">
                  <div className="h-1.5 w-24 overflow-hidden rounded-full bg-slate-800 sm:w-36">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-violet-400 to-blue-400 transition-all duration-200"
                      style={{ width: `${Math.min(100, Math.max(5, activeJobProgress))}%` }}
                    />
                  </div>
                  <span className="font-mono text-xs tabular-nums text-violet-200">
                    {activeJobProgress}%
                  </span>
                </div>
              )}
            </div>
          </div>
        )}

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
