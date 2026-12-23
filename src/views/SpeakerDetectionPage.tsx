'use client';

import React, { useMemo, useState } from 'react';
import { Check, Loader2, Pencil, Sparkles, Users, Wand2 } from 'lucide-react';
import { UploadDropzone } from '../components/UploadDropzone.tsx';
import { WaveformPlayer } from '../components/WaveformPlayer.tsx';
import { renameSpeaker, transcribeProject, uploadMediaWithProgress } from '../lib/api.ts';
import { formatDuration, getSpeakerAccent } from '../lib/format.ts';
import type { ProjectRecord, SpeakerProfile, WorkspaceData } from '../types.ts';

interface SpeakerDetectionPageProps {
  projects: ProjectRecord[];
  selectedProjectId: string | null;
  onSelectProject: (id: string | null) => void;
  onWorkspaceUpdate: (ws: WorkspaceData) => void;
  onJobChange: (label: string | null, progress: number | null) => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
  onSendSpeakerToVoiceChanger: (projectId: string, speakerId: string) => void;
  onRefreshWorkspace: () => void;
}

export function SpeakerDetectionPage({
  projects,
  selectedProjectId,
  onSelectProject,
  onWorkspaceUpdate,
  onJobChange,
  onNotify,
  onSendSpeakerToVoiceChanger,
  onRefreshWorkspace,
}: SpeakerDetectionPageProps) {
  const [detecting, setDetecting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftLabel, setDraftLabel] = useState('');
  const [onlySelected, setOnlySelected] = useState(false);

  const activeProject = useMemo(() => {
    if (selectedProjectId) {
      const found = projects.find((p) => p.id === selectedProjectId);
      if (found) return found;
    }
    return projects.find((p) => p.speakers.length > 0) || projects[0] || null;
  }, [projects, selectedProjectId]);

  const handleUpload = async (file: File) => {
    setUploading(true);
    setUploadProgress(0);
    onJobChange(`Uploading ${file.name}`, 0);
    try {
      const res = await uploadMediaWithProgress(file, (pct) => {
        setUploadProgress(pct);
        onJobChange(pct < 100 ? `Uploading ${file.name}` : `Processing ${file.name}`, pct < 100 ? pct : null);
      });
      onWorkspaceUpdate(res.workspace);
      onSelectProject(res.project.id);
      onNotify('success', 'Media uploaded. Click Detect Speakers to separate voices.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
      setUploadProgress(0);
      onJobChange(null, null);
    }
  };

  const handleDetectSpeakers = async () => {
    if (!activeProject) return;
    setDetecting(true);
    onJobChange(`Detecting speakers in ${activeProject.title}`, null);
    try {
      const res = await transcribeProject(activeProject.id);
      onWorkspaceUpdate(res.workspace);
      onNotify(
        'success',
        `Detected ${res.project.speakers.length} speaker${
          res.project.speakers.length === 1 ? '' : 's'
        } and generated individual recordings.`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Speaker detection failed.');
    } finally {
      setDetecting(false);
      onJobChange(null, null);
    }
  };

  const startRename = (sp: SpeakerProfile) => {
    setEditingId(sp.id);
    setDraftLabel(sp.label);
  };

  const saveRename = async (sp: SpeakerProfile) => {
    if (!activeProject) return;
    const trimmed = draftLabel.trim();
    if (!trimmed) {
      setEditingId(null);
      return;
    }
    try {
      const res = await renameSpeaker(activeProject.id, sp.id, { label: trimmed });
      onWorkspaceUpdate(res.workspace);
      setEditingId(null);
      onNotify('success', `Renamed to ${trimmed}.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Could not rename speaker.');
    }
  };

  const toggleSelect = async (sp: SpeakerProfile) => {
    if (!activeProject) return;
    try {
      const res = await renameSpeaker(activeProject.id, sp.id, {
        selected: !sp.selected,
      });
      onWorkspaceUpdate(res.workspace);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Could not update selection.');
    }
  };

  const visibleSpeakers = useMemo(() => {
    if (!activeProject) return [];
    if (!onlySelected) return activeProject.speakers;
    return activeProject.speakers.filter((s) => s.selected !== false);
  }, [activeProject, onlySelected]);

  return (
    <div className="space-y-7 pb-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-white">Speaker Detection</h1>
          <p className="mt-1 text-sm text-slate-400">
            Automatically label speakers, inspect each voice’s words and timestamps, rename labels, and download individual tracks.
          </p>
        </div>
        {projects.length > 0 && (
          <select
            value={activeProject?.id || ''}
            onChange={(e) => onSelectProject(e.target.value || null)}
            aria-label="Select project for speaker detection"
            className="max-w-[280px] rounded-lg border border-slate-400/20 bg-[#0b1020] px-3 py-2 text-xs font-medium text-white focus:border-violet-400 focus:outline-none"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title} ({p.speakers.length} speakers)
              </option>
            ))}
          </select>
        )}
      </div>

      <p className="rounded-xl border border-slate-400/15 bg-[#0b1020] px-4 py-3 text-xs leading-relaxed text-slate-400">
        Privacy safeguard: VoiceCraft numbers each detected voice (Speaker 1, Speaker 2, etc.) and describes neutral acoustic traits only. It never attempts to identify real-world individuals.
      </p>

      {!activeProject ? (
        <UploadDropzone
          title="Upload a multi-speaker video or audio file"
          subtitle="MP4, MOV, WebM, screen recordings, MP3, or WAV with two or more people speaking"
          uploading={uploading}
          uploadProgress={uploadProgress}
          onFileSelected={handleUpload}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-400/15 bg-[#0b1020] px-5 py-4">
            <div>
              <p className="font-display text-base font-semibold text-white">
                {activeProject.title}
              </p>
              <p className="mt-0.5 text-xs text-slate-400 tabular-nums">
                {activeProject.speakers.length} speaker{activeProject.speakers.length === 1 ? '' : 's'} ·{' '}
                {activeProject.segments.length} sentences · {formatDuration(activeProject.duration)}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              {activeProject.speakers.length > 0 && (
                <button
                  type="button"
                  onClick={() => setOnlySelected((v) => !v)}
                  className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                    onlySelected
                      ? 'border-violet-400/50 bg-violet-600/20 text-violet-200'
                      : 'border-slate-400/20 text-slate-300 hover:text-white'
                  }`}
                >
                  {onlySelected ? 'Showing selected' : 'Filter selected'}
                </button>
              )}
              <button
                type="button"
                disabled={detecting}
                onClick={handleDetectSpeakers}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-gradient-to-r from-violet-600 to-blue-600 px-4 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {detecting ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Detecting speakers…
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3.5 w-3.5" />
                    {activeProject.speakers.length > 0 ? 'Re-Run Detection' : 'Detect Speakers'}
                  </>
                )}
              </button>
            </div>
          </div>

          {activeProject.overlapWarning && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-200">
              {activeProject.overlapWarning}
            </div>
          )}

          {visibleSpeakers.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-400/20 bg-[#0b1020] px-6 py-12 text-center">
              <Users className="mx-auto mb-3 h-7 w-7 text-slate-500" />
              <p className="font-display text-base font-semibold text-slate-200">
                {activeProject.speakers.length === 0
                  ? 'No speakers detected yet'
                  : 'No speakers are currently selected'}
              </p>
              <p className="mt-1 text-xs text-slate-400">
                {activeProject.speakers.length === 0
                  ? 'Run Detect Speakers to automatically split the conversation into individual voice sections.'
                  : 'Disable the filter to view all detected speakers again.'}
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              {visibleSpeakers.map((sp) => {
                const accent = getSpeakerAccent(sp.speakerNumber);
                const spSegments = activeProject.segments.filter(
                  (seg) => seg.speakerNumber === sp.speakerNumber
                );
                const isEditing = editingId === sp.id;
                const isSelected = sp.selected !== false;

                return (
                  <section
                    key={sp.id}
                    className={`rounded-xl border bg-[#0b1020] p-5 sm:p-6 ${
                      isSelected ? 'border-slate-400/20' : 'border-slate-400/10 opacity-70'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="flex items-start gap-3">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelect(sp)}
                          aria-label={`Select ${sp.label}`}
                          className="mt-1.5 h-4 w-4 accent-violet-500"
                        />
                        <div>
                          {isEditing ? (
                            <div className="flex items-center gap-2">
                              <input
                                type="text"
                                value={draftLabel}
                                onChange={(e) => setDraftLabel(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') void saveRename(sp);
                                  if (e.key === 'Escape') setEditingId(null);
                                }}
                                autoFocus
                                className="rounded-md border border-violet-400/50 bg-[#060911] px-2.5 py-1 text-sm font-semibold text-white focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => saveRename(sp)}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-violet-600 text-white hover:bg-violet-500"
                                aria-label="Save speaker name"
                              >
                                <Check className="h-4 w-4" />
                              </button>
                            </div>
                          ) : (
                            <div className="flex flex-wrap items-center gap-2">
                              <h2 className={`font-display text-lg font-semibold ${accent.text}`}>
                                {sp.label}
                              </h2>
                              <span className="text-xs text-slate-400">
                                — {sp.genderEstimate} voice
                              </span>
                              <button
                                type="button"
                                onClick={() => startRename(sp)}
                                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-slate-400 hover:bg-slate-800 hover:text-white"
                              >
                                <Pencil className="h-3 w-3" />
                                Rename
                              </button>
                            </div>
                          )}
                          <p className="mt-1 text-xs text-slate-400">
                            Speaker #{sp.speakerNumber} · {sp.characteristics} · {sp.segmentCount} segment
                            {sp.segmentCount === 1 ? '' : 's'} · {formatDuration(sp.totalDuration)}
                          </p>
                        </div>
                      </div>

                      {(sp.audioMp3 || sp.audioWav) && (
                        <button
                          type="button"
                          onClick={() => onSendSpeakerToVoiceChanger(activeProject.id, sp.id)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-400/20 bg-slate-800/60 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-violet-400/40 hover:text-white"
                        >
                          <Wand2 className="h-3.5 w-3.5" />
                          Change this voice
                        </button>
                      )}
                    </div>

                    {/* Speaker's Own Audio Player */}
                    {(sp.audioMp3 || sp.audioWav) && (
                      <div className="mt-4">
                        <WaveformPlayer
                          compact
                          title={`${activeProject.title} — ${sp.label}`}
                          audioUrl={sp.audioMp3?.url || sp.audioWav?.url || ''}
                          mp3DownloadUrl={sp.audioMp3?.url}
                          wavDownloadUrl={sp.audioWav?.url}
                          downloadKind="Speaker Recording"
                          peaks={sp.peaks}
                          durationHint={sp.totalDuration}
                          accentColor={accent.bar}
                          onDownloadLogged={onRefreshWorkspace}
                        />
                      </div>
                    )}

                    {/* Only this speaker's words & timestamps */}
                    <div className="mt-4 divide-y divide-slate-400/10 border-t border-slate-400/12">
                      {spSegments.map((seg) => (
                        <div key={seg.id} className="flex items-start gap-4 py-2.5 text-sm">
                          <span className="w-24 shrink-0 font-mono text-xs tabular-nums text-slate-400">
                            {formatDuration(seg.start)}–{formatDuration(seg.end)}
                          </span>
                          <p className="flex-1 leading-relaxed text-slate-200">{seg.text}</p>
                        </div>
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
