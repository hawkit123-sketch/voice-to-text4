'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Loader2,
  Pause,
  Play,
  SlidersHorizontal,
} from 'lucide-react';
import { UploadDropzone } from '../components/UploadDropzone.tsx';
import { WaveformPlayer } from '../components/WaveformPlayer.tsx';
import { separateProjectTracks, uploadMediaWithProgress } from '../lib/api.ts';
import { formatDuration } from '../lib/format.ts';
import type { ProjectRecord, SeparatedTrack, WorkspaceData } from '../types.ts';

interface VoiceSeparationPageProps {
  projects: ProjectRecord[];
  selectedProjectId: string | null;
  onSelectProject: (id: string | null) => void;
  onWorkspaceUpdate: (ws: WorkspaceData) => void;
  onJobChange: (label: string | null, progress: number | null) => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
  onRefreshWorkspace: () => void;
}

const TRACK_ACCENTS: Record<SeparatedTrack['kind'], string> = {
  speaker: '#8b5cf6',
  'all-speakers': '#60a5fa',
  'background-music': '#38bdf8',
  'background-noise': '#94a3b8',
  'cleaned-speech': '#a78bfa',
};

export function VoiceSeparationPage({
  projects,
  selectedProjectId,
  onSelectProject,
  onWorkspaceUpdate,
  onJobChange,
  onNotify,
  onRefreshWorkspace,
}: VoiceSeparationPageProps) {
  const audioRefs = useRef<Record<string, HTMLAudioElement | null>>({});
  const [volumes, setVolumes] = useState<Record<string, number>>({});
  const [mutes, setMutes] = useState<Record<string, boolean>>({});
  const [separating, setSeparating] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [mixerPlaying, setMixerPlaying] = useState(false);

  const activeProject = useMemo(() => {
    if (selectedProjectId) {
      const found = projects.find((p) => p.id === selectedProjectId);
      if (found) return found;
    }
    return projects.find((p) => p.separatedTracks.length > 0) || projects[0] || null;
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
      onNotify('success', 'Media uploaded. Click Separate Tracks to build stems.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
      setUploadProgress(0);
      onJobChange(null, null);
    }
  };

  const handleSeparate = async () => {
    if (!activeProject) return;
    setSeparating(true);
    onJobChange(`Separating audio tracks for ${activeProject.title}`, null);
    try {
      const res = await separateProjectTracks(activeProject.id);
      onWorkspaceUpdate(res.workspace);
      onNotify(
        'success',
        `Generated ${res.project.separatedTracks.length} audio tracks ready for playback and download.`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Track separation failed.');
    } finally {
      setSeparating(false);
      onJobChange(null, null);
    }
  };

  const toggleAllPlayback = async () => {
    if (!activeProject) return;
    const elements = activeProject.separatedTracks
      .map((t) => audioRefs.current[t.id])
      .filter((el): el is HTMLAudioElement => Boolean(el));
    if (elements.length === 0) return;

    if (mixerPlaying) {
      elements.forEach((el) => el.pause());
      setMixerPlaying(false);
    } else {
      await Promise.allSettled(
        elements.map((el) => {
          el.currentTime = 0;
          return el.play();
        })
      );
      setMixerPlaying(true);
    }
  };

  return (
    <div className="space-y-7 pb-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-white">Voice Separation</h1>
          <p className="mt-1 text-sm text-slate-400">
            Separate recordings into individual speaker voices, all speakers, background music, background noise, and cleaned speech.
          </p>
        </div>
        {projects.length > 0 && (
          <select
            value={activeProject?.id || ''}
            onChange={(e) => onSelectProject(e.target.value || null)}
            aria-label="Select project for voice separation"
            className="max-w-[280px] rounded-lg border border-slate-400/20 bg-[#0b1020] px-3 py-2 text-xs font-medium text-white focus:border-violet-400 focus:outline-none"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title} ({p.channels >= 2 ? 'Stereo' : 'Mono'})
              </option>
            ))}
          </select>
        )}
      </div>

      {!activeProject ? (
        <UploadDropzone
          title="Upload a recording to separate audio tracks"
          subtitle="Stereo recordings give the clearest vocal and background music separation"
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
                {activeProject.channels >= 2 ? 'Stereo input' : 'Mono input'} ·{' '}
                {formatDuration(activeProject.duration)} · {activeProject.speakers.length} detected speaker
                {activeProject.speakers.length === 1 ? '' : 's'} ·{' '}
                {activeProject.separatedTracks.length} track
                {activeProject.separatedTracks.length === 1 ? '' : 's'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              {activeProject.separatedTracks.length > 0 && (
                <button
                  type="button"
                  onClick={toggleAllPlayback}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-400/20 bg-slate-800/70 px-3.5 py-2 text-xs font-medium text-slate-100 hover:border-violet-400/40"
                >
                  {mixerPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  {mixerPlaying ? 'Pause all' : 'Play all tracks'}
                </button>
              )}
              <button
                type="button"
                disabled={separating}
                onClick={handleSeparate}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-gradient-to-r from-violet-600 to-blue-600 px-4 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {separating ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Separating tracks…
                  </>
                ) : (
                  <>
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    {activeProject.separatedTracks.length > 0 ? 'Re-Run Separation' : 'Separate Tracks'}
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Transparent Quality Limitations Notice */}
          {activeProject.separationNotes && activeProject.separationNotes.length > 0 && (
            <div className="space-y-2 rounded-xl border border-amber-500/25 bg-amber-500/8 p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-200">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                Separation quality notes
              </div>
              <ul className="space-y-1 pl-6 text-xs leading-relaxed text-amber-100/90 list-disc">
                {activeProject.separationNotes.map((note, idx) => (
                  <li key={idx}>{note}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Tracks Grid */}
          {activeProject.separatedTracks.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-400/20 bg-[#0b1020] px-6 py-12 text-center">
              <SlidersHorizontal className="mx-auto mb-3 h-7 w-7 text-slate-500" />
              <p className="font-display text-base font-semibold text-slate-200">
                No separated tracks generated yet
              </p>
              <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-slate-400">
                Click Separate Tracks to generate cleaned speech, background music, background noise residual, all speakers together, and any detected speaker tracks.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {activeProject.separatedTracks.map((track, idx) => (
                <div key={track.id} className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs tabular-nums text-slate-500">
                        {String(idx + 1).padStart(2, '0')}.
                      </span>
                      <span className="font-display text-sm font-semibold text-white">
                        {track.name}
                      </span>
                      {!track.isPerfect && (
                        <span className="text-xs text-amber-300">Partial isolation</span>
                      )}
                    </div>
                    <span className="text-xs text-slate-400">{track.description}</span>
                  </div>
                  <WaveformPlayer
                    title={track.name}
                    subtitle={track.qualityNote}
                    audioUrl={track.audioMp3.url || track.audioWav.url}
                    mp3DownloadUrl={track.audioMp3.url}
                    wavDownloadUrl={track.audioWav.url}
                    downloadKind={
                      track.kind === 'cleaned-speech' ? 'Noise-Reduced Audio' : 'Separated Track'
                    }
                    peaks={track.peaks}
                    durationHint={track.duration}
                    accentColor={TRACK_ACCENTS[track.kind]}
                    volume={volumes[track.id] ?? 1}
                    onVolumeChange={(v) => setVolumes((prev) => ({ ...prev, [track.id]: v }))}
                    muted={Boolean(mutes[track.id])}
                    onMuteToggle={() => setMutes((prev) => ({ ...prev, [track.id]: !prev[track.id] }))}
                    externalAudioRef={(el) => {
                      audioRefs.current[track.id] = el;
                    }}
                    onDownloadLogged={onRefreshWorkspace}
                  />
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
