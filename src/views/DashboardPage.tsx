'use client';

import React from 'react';
import {
  ArrowRight,
  Download,
  FileAudio,
  FolderOpen,
  Mic2,
  Users,
} from 'lucide-react';
import { formatBytes, formatDuration, formatRelativeDate } from '../lib/format.ts';
import type { PageId, WorkspaceData } from '../types.ts';

interface DashboardPageProps {
  workspace: WorkspaceData;
  activeJobLabel: string | null;
  activeJobProgress: number | null;
  onNavigate: (page: PageId, projectId?: string) => void;
}

export function DashboardPage({
  workspace,
  activeJobLabel,
  activeJobProgress,
  onNavigate,
}: DashboardPageProps) {
  const { stats, projects, downloads, history } = workspace;
  const recentProjects = projects.slice(0, 6);
  const recentDownloads = downloads.slice(0, 6);
  const recentHistory = history.slice(0, 10);

  return (
    <div className="space-y-8 pb-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-white">Studio Dashboard</h1>
          <p className="mt-1 text-sm text-slate-400">
            Track your generated recordings, uploaded videos, extracted audio, and recent exports.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('video-to-text')}
            className="rounded-lg border border-slate-400/20 bg-slate-900/60 px-4 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-violet-400/40 hover:text-white whitespace-nowrap"
          >
            Upload Video / Audio
          </button>
          <button
            type="button"
            onClick={() => onNavigate('tts')}
            className="rounded-lg bg-gradient-to-r from-violet-600 to-blue-600 px-4 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90 whitespace-nowrap"
          >
            Generate Speech
          </button>
        </div>
      </div>

      {/* Live Upload / Processing Progress */}
      {activeJobLabel && (
        <div className="rounded-xl border border-violet-500/35 bg-violet-950/25 p-5">
          <div className="flex items-center justify-between gap-4">
            <p className="font-display text-sm font-semibold text-white">{activeJobLabel}</p>
            {typeof activeJobProgress === 'number' && (
              <span className="font-mono text-sm tabular-nums text-violet-300">
                {activeJobProgress}%
              </span>
            )}
          </div>
          <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-gradient-to-r from-violet-500 to-blue-500 transition-all duration-200"
              style={{
                width: `${typeof activeJobProgress === 'number' ? Math.max(5, activeJobProgress) : 100}%`,
              }}
            />
          </div>
        </div>
      )}

      {/* Key Metrics */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: 'Generated recordings', value: stats.totalGeneratedRecordings, icon: Mic2, page: 'tts' as PageId },
          { label: 'Uploaded videos', value: stats.totalUploadedVideos, icon: FileAudio, page: 'video-to-text' as PageId },
          { label: 'Extracted audio files', value: stats.totalExtractedAudioFiles, icon: Download, page: 'downloads' as PageId },
          { label: 'Speakers detected', value: stats.totalSpeakersDetected, icon: Users, page: 'speakers' as PageId },
        ].map((metric) => {
          const Icon = metric.icon;
          return (
            <button
              key={metric.label}
              type="button"
              onClick={() => onNavigate(metric.page)}
              className="flex items-start justify-between rounded-xl border border-slate-400/15 bg-[#0b1020] p-5 text-left transition-colors hover:border-violet-400/40"
            >
              <div>
                <p className="text-xs text-slate-400">{metric.label}</p>
                <p className="mt-2 font-mono text-3xl font-semibold tabular-nums text-white">
                  {metric.value}
                </p>
              </div>
              <Icon className="h-5 w-5 text-slate-500" />
            </button>
          );
        })}
      </div>

      {/* Recent Projects & Downloads */}
      <div className="grid gap-6 lg:grid-cols-12">
        <section className="rounded-xl border border-slate-400/15 bg-[#0b1020] p-5 sm:p-6 lg:col-span-7">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-display text-lg font-semibold text-white">Recent projects</h2>
            <button
              type="button"
              onClick={() => onNavigate('projects')}
              className="text-xs font-medium text-sky-400 hover:text-sky-300"
            >
              All projects ({projects.length})
            </button>
          </div>

          {recentProjects.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-400/20 px-5 py-10 text-center">
              <FolderOpen className="mx-auto mb-2.5 h-6 w-6 text-slate-500" />
              <p className="text-sm font-medium text-slate-200">No uploaded projects yet</p>
              <p className="mt-1 text-xs text-slate-400">
                Upload a video or audio recording to extract sound, transcribe speech, and detect speakers.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('video-to-text')}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500"
              >
                Upload first file
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-400/10">
              {recentProjects.map((project) => (
                <div
                  key={project.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3.5 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-display text-sm font-semibold text-slate-100">
                      {project.title}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-400 tabular-nums">
                      {project.mediaType === 'video' ? 'Video' : 'Audio'} ·{' '}
                      {formatDuration(project.duration)} · {project.speakers.length} speaker
                      {project.speakers.length === 1 ? '' : 's'} ·{' '}
                      {formatRelativeDate(project.updatedAt)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('video-to-text', project.id)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-400/20 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-violet-400/40 hover:text-white"
                  >
                    Open
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-xl border border-slate-400/15 bg-[#0b1020] p-5 sm:p-6 lg:col-span-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-display text-lg font-semibold text-white">Recent downloads</h2>
            <button
              type="button"
              onClick={() => onNavigate('downloads')}
              className="text-xs font-medium text-sky-400 hover:text-sky-300"
            >
              Download Center
            </button>
          </div>

          {recentDownloads.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-400/20 px-5 py-10 text-center">
              <Download className="mx-auto mb-2.5 h-6 w-6 text-slate-500" />
              <p className="text-sm font-medium text-slate-200">No downloads recorded yet</p>
              <p className="mt-1 text-xs text-slate-400">
                Export any MP3, WAV, TXT, DOCX, or SRT file to see it logged here.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-400/10">
              {recentDownloads.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-slate-100">{item.title}</p>
                    <p className="mt-0.5 text-xs text-slate-400 tabular-nums">
                      {item.format} · {item.category} · {formatBytes(item.sizeBytes)}
                    </p>
                  </div>
                  <span className="shrink-0 text-xs text-slate-500">
                    {formatRelativeDate(item.downloadedAt)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Processing History */}
      <section className="rounded-xl border border-slate-400/15 bg-[#0b1020] p-5 sm:p-6">
        <h2 className="mb-4 font-display text-lg font-semibold text-white">Processing history</h2>
        {recentHistory.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-400">
            Completed speech generations, uploads, transcriptions, separations, and voice changes will appear here.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-400/12 text-xs text-slate-400">
                  <th className="pb-3 font-medium">Action</th>
                  <th className="pb-3 font-medium">Details</th>
                  <th className="pb-3 font-medium">Outcome</th>
                  <th className="pb-3 text-right font-medium">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-400/10">
                {recentHistory.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-800/25">
                    <td className="py-3 pr-4 font-medium text-slate-100 whitespace-nowrap">
                      {item.action}
                    </td>
                    <td className="max-w-md truncate py-3 pr-4 text-slate-400">
                      {item.detail}
                    </td>
                    <td
                      className={`py-3 pr-4 text-xs font-medium whitespace-nowrap ${
                        item.status === 'completed' ? 'text-emerald-400' : 'text-red-400'
                      }`}
                    >
                      {item.status === 'completed' ? 'Completed' : 'Failed'}
                    </td>
                    <td className="py-3 text-right font-mono text-xs tabular-nums text-slate-500 whitespace-nowrap">
                      {formatRelativeDate(item.timestamp)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
