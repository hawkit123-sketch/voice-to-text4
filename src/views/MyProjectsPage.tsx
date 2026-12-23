'use client';

import React, { useMemo, useState } from 'react';
import {
  Check,
  FolderOpen,
  Pencil,
  Search,
  SlidersHorizontal,
  Trash2,
  Users,
} from 'lucide-react';
import { deleteProject, updateProject } from '../lib/api.ts';
import { formatBytes, formatDuration, formatRelativeDate } from '../lib/format.ts';
import type { PageId, ProjectRecord, WorkspaceData } from '../types.ts';

interface MyProjectsPageProps {
  projects: ProjectRecord[];
  onNavigate: (page: PageId, projectId?: string) => void;
  onWorkspaceUpdate: (ws: WorkspaceData) => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

export function MyProjectsPage({
  projects,
  onNavigate,
  onWorkspaceUpdate,
  onNotify,
}: MyProjectsPageProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'video' | 'audio' | 'transcribed'>('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projects.filter((p) => {
      if (filter === 'video' && p.mediaType !== 'video') return false;
      if (filter === 'audio' && p.mediaType !== 'audio') return false;
      if (filter === 'transcribed' && p.segments.length === 0) return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.originalFilename.toLowerCase().includes(q) ||
        (p.fullTranscript || '').toLowerCase().includes(q)
      );
    });
  }, [projects, query, filter]);

  const saveRename = async (project: ProjectRecord) => {
    const trimmed = draftTitle.trim();
    if (!trimmed) {
      setEditingId(null);
      return;
    }
    try {
      const res = await updateProject(project.id, { title: trimmed });
      onWorkspaceUpdate(res.workspace);
      setEditingId(null);
      onNotify('success', 'Project renamed.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Rename failed.');
    }
  };

  const handleDelete = async (id: string) => {
    try {
      const ws = await deleteProject(id);
      onWorkspaceUpdate(ws);
      setConfirmDeleteId(null);
      onNotify('success', 'Project deleted.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  return (
    <div className="space-y-6 pb-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-white">My Projects</h1>
          <p className="mt-1 text-sm text-slate-400">
            Re-open saved video and audio projects anytime to review transcripts, speakers, and separated tracks.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('video-to-text')}
          className="rounded-lg bg-gradient-to-r from-violet-600 to-blue-600 px-4 py-2 text-xs font-semibold text-white hover:opacity-90"
        >
          New Upload
        </button>
      </div>

      {/* Search & Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search projects or transcripts..."
            className="w-full rounded-lg border border-slate-400/20 bg-[#0b1020] py-2 pr-3 pl-9 text-sm text-white placeholder-slate-500 focus:border-violet-400 focus:outline-none"
          />
        </div>
        <div className="flex items-center gap-1 rounded-lg bg-[#0b1020] p-1 border border-slate-400/12">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'video', label: 'Videos' },
              { id: 'audio', label: 'Audio' },
              { id: 'transcribed', label: 'Transcribed' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                filter === tab.id ? 'bg-violet-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-400/20 bg-[#0b1020] px-6 py-14 text-center">
          <FolderOpen className="mx-auto mb-3 h-7 w-7 text-slate-500" />
          <p className="font-display text-base font-semibold text-white">
            {projects.length === 0 ? 'No saved projects yet' : 'No projects match your filter'}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            {projects.length === 0
              ? 'Upload your first MP4, MOV, MP3, or WAV file to create a persistent project.'
              : 'Try clearing the search query or selecting a different filter tab.'}
          </p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {filtered.map((project) => (
            <article
              key={project.id}
              className="flex flex-col rounded-xl border border-slate-400/15 bg-[#0b1020] p-5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  {editingId === project.id ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={draftTitle}
                        onChange={(e) => setDraftTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void saveRename(project);
                          if (e.key === 'Escape') setEditingId(null);
                        }}
                        autoFocus
                        className="w-full rounded-md border border-violet-400/50 bg-[#060911] px-2.5 py-1 text-sm font-semibold text-white"
                      />
                      <button
                        type="button"
                        onClick={() => saveRename(project)}
                        aria-label="Save title"
                        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-violet-600 text-white"
                      >
                        <Check className="h-4 w-4" />
                      </button>
                    </div>
                  ) : (
                    <h2 className="truncate font-display text-base font-semibold text-white">
                      {project.title}
                    </h2>
                  )}
                  <p className="mt-1 text-xs text-slate-400 tabular-nums">
                    {project.mediaType === 'video' ? 'Video' : 'Audio'} ·{' '}
                    {formatDuration(project.duration)} · {formatBytes(project.sizeBytes)} ·{' '}
                    {formatRelativeDate(project.updatedAt)}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    aria-label="Rename project"
                    onClick={() => {
                      setEditingId(project.id);
                      setDraftTitle(project.title);
                    }}
                    className="rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-white"
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="Delete project"
                    onClick={() => setConfirmDeleteId(project.id)}
                    className="rounded-lg p-2 text-slate-400 hover:bg-red-500/15 hover:text-red-300"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <p className="mt-3 text-xs text-slate-400">
                {project.segments.length} transcript sentences · {project.speakers.length} detected speakers ·{' '}
                {project.separatedTracks.length} separated tracks
              </p>

              {confirmDeleteId === project.id ? (
                <div className="mt-4 flex items-center justify-between gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2">
                  <span className="text-xs text-red-200">Delete project and its audio files?</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="text-xs text-slate-300 hover:text-white"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(project.id)}
                      className="rounded bg-red-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-500"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigate('video-to-text', project.id)}
                    className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-violet-600"
                  >
                    Video & Transcript
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('speakers', project.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-400/20 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-violet-400/40"
                  >
                    <Users className="h-3.5 w-3.5" />
                    Speakers
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('separation', project.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-400/20 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-sky-400/40"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    Separation
                  </button>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
