'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  FileText,
  Loader2,
  Pause,
  Play,
  SlidersHorizontal,
  Sparkles,
  Users,
  Volume2,
} from 'lucide-react';
import { UploadDropzone } from '../components/UploadDropzone.tsx';
import { WaveformPlayer } from '../components/WaveformPlayer.tsx';
import {
  exportTranscriptFile,
  extractProjectAudio,
  transcribeProject,
  uploadMediaWithProgress,
} from '../lib/api.ts';
import {
  buildDownloadUrl,
  formatBytes,
  formatDuration,
  getSpeakerAccent,
  triggerFileDownload,
} from '../lib/format.ts';
import type { PageId, ProjectRecord, WorkspaceData } from '../types.ts';

interface VideoToTextPageProps {
  projects: ProjectRecord[];
  selectedProjectId: string | null;
  onSelectProject: (id: string | null) => void;
  onWorkspaceUpdate: (ws: WorkspaceData) => void;
  onJobChange: (label: string | null, progress: number | null) => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
  onNavigate: (page: PageId, projectId?: string) => void;
  onRefreshWorkspace: () => void;
}

export function VideoToTextPage({
  projects,
  selectedProjectId,
  onSelectProject,
  onWorkspaceUpdate,
  onJobChange,
  onNotify,
  onNavigate,
  onRefreshWorkspace,
}: VideoToTextPageProps) {
  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const transcriptContainerRef = useRef<HTMLDivElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [processingLabel, setProcessingLabel] = useState<string | undefined>(undefined);
  const [transcribing, setTranscribing] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speakerFilter, setSpeakerFilter] = useState<number | 'all'>('all');

  const activeProject = useMemo(() => {
    if (selectedProjectId) {
      const found = projects.find((p) => p.id === selectedProjectId);
      if (found) return found;
    }
    return projects[0] || null;
  }, [projects, selectedProjectId]);

  useEffect(() => {
    setCurrentTime(0);
    setDuration(activeProject?.duration || 0);
    setIsPlaying(false);
    setSpeakerFilter('all');
  }, [activeProject?.id, activeProject?.duration]);

  const activeSegmentId = useMemo(() => {
    if (!activeProject || activeProject.segments.length === 0) return null;
    const found = activeProject.segments.find(
      (seg) => currentTime >= seg.start && currentTime <= seg.end + 0.15
    );
    return found?.id || null;
  }, [activeProject, currentTime]);

  useEffect(() => {
    if (!activeSegmentId || !transcriptContainerRef.current) return;
    const el = transcriptContainerRef.current.querySelector(`[data-seg-id="${activeSegmentId}"]`);
    if (el instanceof HTMLElement) {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [activeSegmentId]);

  const handleUpload = async (file: File) => {
    setUploading(true);
    setUploadProgress(0);
    setProcessingLabel(undefined);
    onJobChange(`Uploading ${file.name}`, 0);
    try {
      const res = await uploadMediaWithProgress(file, (pct) => {
        setUploadProgress(pct);
        if (pct < 100) {
          onJobChange(`Uploading ${file.name}`, pct);
        } else {
          setProcessingLabel('Extracting audio track and waveform peaks…');
          onJobChange(`Processing ${file.name}`, null);
        }
      });
      onWorkspaceUpdate(res.workspace);
      onSelectProject(res.project.id);
      onNotify(
        'success',
        res.project.mediaType === 'video'
          ? 'Video uploaded and audio extracted successfully.'
          : 'Audio uploaded and waveform generated.'
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
      setUploadProgress(0);
      setProcessingLabel(undefined);
      onJobChange(null, null);
    }
  };

  const handleExtractAudio = async () => {
    if (!activeProject) return;
    setExtracting(true);
    onJobChange(`Extracting audio from ${activeProject.title}`, null);
    try {
      const res = await extractProjectAudio(activeProject.id);
      onWorkspaceUpdate(res.workspace);
      onNotify('success', 'Original audio extracted in both MP3 and WAV formats.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Audio extraction failed.');
    } finally {
      setExtracting(false);
      onJobChange(null, null);
    }
  };

  const handleTranscribe = async () => {
    if (!activeProject) return;
    setTranscribing(true);
    onJobChange(`Transcribing & detecting speakers for ${activeProject.title}`, null);
    try {
      const res = await transcribeProject(activeProject.id);
      onWorkspaceUpdate(res.workspace);
      onNotify(
        'success',
        `Transcript complete: ${res.project.speakers.length} speaker${
          res.project.speakers.length === 1 ? '' : 's'
        } detected across ${res.project.segments.length} sentences.`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Transcription failed.');
    } finally {
      setTranscribing(false);
      onJobChange(null, null);
    }
  };

  const handleExportTranscript = async (format: 'txt' | 'srt' | 'docx') => {
    if (!activeProject) return;
    setExportingFormat(format);
    try {
      await exportTranscriptFile(activeProject.id, activeProject.title, format);
      onRefreshWorkspace();
      onNotify('success', `Downloaded transcript as ${format.toUpperCase()}.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setExportingFormat(null);
    }
  };

  const seekTo = (seconds: number) => {
    const el = mediaRef.current;
    if (!el) return;
    el.currentTime = Math.max(0, seconds);
    setCurrentTime(Math.max(0, seconds));
    if (el.paused) {
      void el.play().catch(() => {});
    }
  };

  const togglePlayPause = () => {
    const el = mediaRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
  };

  const filteredSegments = useMemo(() => {
    if (!activeProject) return [];
    if (speakerFilter === 'all') return activeProject.segments;
    return activeProject.segments.filter((s) => s.speakerNumber === speakerFilter);
  }, [activeProject, speakerFilter]);

  const progressRatio = duration > 0 ? Math.min(1, Math.max(0, currentTime / duration)) : 0;

  return (
    <div className="space-y-7 pb-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-bold text-white">Video to Text & Voice</h1>
          <p className="mt-1 text-sm text-slate-400">
            Upload videos or recordings, extract audio, read synchronized transcripts, and export TXT, DOCX, or SRT.
          </p>
        </div>
        {projects.length > 0 && (
          <div className="flex items-center gap-2">
            <label htmlFor="vtt-project-select" className="text-xs text-slate-400 whitespace-nowrap">
              Active project
            </label>
            <select
              id="vtt-project-select"
              value={activeProject?.id || ''}
              onChange={(e) => onSelectProject(e.target.value || null)}
              className="max-w-[260px] rounded-lg border border-slate-400/20 bg-[#0b1020] px-3 py-2 text-xs font-medium text-white focus:border-violet-400 focus:outline-none"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Upload Dropzone */}
      <UploadDropzone
        compact={Boolean(activeProject)}
        title={activeProject ? 'Upload another video or audio file' : 'Upload a video or audio recording'}
        uploading={uploading}
        uploadProgress={uploadProgress}
        processingLabel={processingLabel}
        onFileSelected={handleUpload}
      />

      {activeProject && (
        <>
          {/* Action Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-400/15 bg-[#0b1020] px-5 py-4">
            <div className="min-w-0">
              <p className="truncate font-display text-base font-semibold text-white">
                {activeProject.title}
              </p>
              <p className="mt-0.5 text-xs text-slate-400 tabular-nums">
                {activeProject.mediaType === 'video' ? 'Video' : 'Audio'} ·{' '}
                {activeProject.originalFilename} · {formatDuration(activeProject.duration)} ·{' '}
                {formatBytes(activeProject.sizeBytes)} ·{' '}
                {activeProject.channels >= 2 ? 'Stereo' : 'Mono'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={extracting}
                onClick={handleExtractAudio}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-400/20 bg-slate-800/60 px-3.5 py-2 text-xs font-medium text-slate-100 hover:border-sky-400/40 hover:text-white disabled:opacity-50 whitespace-nowrap"
              >
                {extracting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5" />
                )}
                Extract Audio
              </button>
              <button
                type="button"
                disabled={transcribing}
                onClick={handleTranscribe}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-gradient-to-r from-violet-600 to-blue-600 px-4 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
              >
                {transcribing ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Transcribing…
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3.5 w-3.5" />
                    {activeProject.segments.length > 0 ? 'Re-Transcribe & Detect' : 'Transcribe & Detect Speakers'}
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Synchronized Video & Transcript Workspace */}
          <div className="grid gap-6 lg:grid-cols-12">
            {/* Left: Media Player + Waveform + Extracted Audio */}
            <div className="space-y-4 lg:col-span-7">
              <div className="overflow-hidden rounded-xl border border-slate-400/15 bg-[#0b1020]">
                {activeProject.mediaType === 'video' ? (
                  <video
                    ref={mediaRef as React.RefObject<HTMLVideoElement>}
                    src={activeProject.originalMedia.url}
                    controls
                    playsInline
                    className="aspect-video w-full bg-black"
                    onLoadedMetadata={(e) => {
                      const d = e.currentTarget.duration;
                      if (Number.isFinite(d) && d > 0) setDuration(d);
                    }}
                    onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                    onPlay={() => setIsPlaying(true)}
                    onPause={() => setIsPlaying(false)}
                  />
                ) : (
                  <div className="p-5">
                    <audio
                      ref={mediaRef as React.RefObject<HTMLAudioElement>}
                      src={activeProject.originalMedia.url}
                      controls
                      className="w-full"
                      onLoadedMetadata={(e) => {
                        const d = e.currentTarget.duration;
                        if (Number.isFinite(d) && d > 0) setDuration(d);
                      }}
                      onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                      onPlay={() => setIsPlaying(true)}
                      onPause={() => setIsPlaying(false)}
                    />
                  </div>
                )}

                {/* Synced Audio Waveform Bar */}
                <div className="border-t border-slate-400/12 p-4">
                  <div className="mb-2.5 flex items-center justify-between text-xs text-slate-400">
                    <button
                      type="button"
                      onClick={togglePlayPause}
                      className="inline-flex items-center gap-1.5 font-medium text-slate-200 hover:text-white"
                    >
                      {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                      Synced waveform
                    </button>
                    <span className="font-mono tabular-nums">
                      {formatDuration(currentTime)} / {formatDuration(duration)}
                    </span>
                  </div>
                  <div
                    role="slider"
                    aria-label="Waveform timeline seek"
                    aria-valuemin={0}
                    aria-valuemax={Math.round(duration || 0)}
                    aria-valuenow={Math.round(currentTime)}
                    tabIndex={0}
                    onClick={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
                      seekTo(ratio * (duration || activeProject.duration || 0));
                    }}
                    className="flex h-12 cursor-pointer items-center gap-[2px] select-none"
                  >
                    {(activeProject.peaks || []).map((peak, i, arr) => {
                      const active = i / arr.length <= progressRatio;
                      return (
                        <div
                          key={i}
                          className="flex-1 rounded-full transition-colors duration-75"
                          style={{
                            height: `${Math.max(12, Math.round(peak * 100))}%`,
                            backgroundColor: active ? '#8b5cf6' : 'rgba(148,163,184,0.25)',
                          }}
                        />
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Extracted Audio Download Bar */}
              {(activeProject.extractedMp3 || activeProject.extractedWav) && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-400/15 bg-[#0b1020] px-5 py-4">
                  <div>
                    <p className="font-display text-sm font-semibold text-white">
                      Extracted original audio
                    </p>
                    <p className="text-xs text-slate-400">
                      Ready in both MP3 and WAV formats
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {activeProject.extractedMp3 && (
                      <button
                        type="button"
                        onClick={() => {
                          triggerFileDownload(
                            buildDownloadUrl(
                              activeProject.extractedMp3!.url,
                              `${activeProject.title}-extracted`,
                              'Extracted Audio'
                            )
                          );
                          setTimeout(onRefreshWorkspace, 500);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-400/20 bg-slate-800/60 px-3 py-1.5 text-xs font-medium text-slate-100 hover:border-violet-400/40"
                      >
                        <Download className="h-3.5 w-3.5" />
                        MP3
                      </button>
                    )}
                    {activeProject.extractedWav && (
                      <button
                        type="button"
                        onClick={() => {
                          triggerFileDownload(
                            buildDownloadUrl(
                              activeProject.extractedWav!.url,
                              `${activeProject.title}-extracted`,
                              'Extracted Audio'
                            )
                          );
                          setTimeout(onRefreshWorkspace, 500);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-400/20 bg-slate-800/60 px-3 py-1.5 text-xs font-medium text-slate-100 hover:border-sky-400/40"
                      >
                        <Download className="h-3.5 w-3.5" />
                        WAV
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Quick Workspace Handoffs */}
              <div className="grid gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => onNavigate('speakers', activeProject.id)}
                  className="flex items-center justify-between rounded-xl border border-slate-400/15 bg-[#0b1020] px-4 py-3.5 text-left transition-colors hover:border-violet-400/40"
                >
                  <div>
                    <p className="text-sm font-medium text-white">Speaker Detection</p>
                    <p className="text-xs text-slate-400">
                      {activeProject.speakers.length > 0
                        ? `${activeProject.speakers.length} detected speakers`
                        : 'Isolate & rename voices'}
                    </p>
                  </div>
                  <Users className="h-4 w-4 text-violet-300" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('separation', activeProject.id)}
                  className="flex items-center justify-between rounded-xl border border-slate-400/15 bg-[#0b1020] px-4 py-3.5 text-left transition-colors hover:border-sky-400/40"
                >
                  <div>
                    <p className="text-sm font-medium text-white">Voice Separation</p>
                    <p className="text-xs text-slate-400">
                      {activeProject.separatedTracks.length > 0
                        ? `${activeProject.separatedTracks.length} separated tracks`
                        : 'Clean speech & stems'}
                    </p>
                  </div>
                  <SlidersHorizontal className="h-4 w-4 text-sky-300" />
                </button>
              </div>
            </div>

            {/* Right: Interactive Transcript */}
            <div className="flex flex-col rounded-xl border border-slate-400/15 bg-[#0b1020] lg:col-span-5">
              <div className="border-b border-slate-400/12 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <FileText className="h-4 w-4 text-violet-300" />
                    <h2 className="font-display text-base font-semibold text-white">Transcript</h2>
                  </div>
                  {activeProject.detectedLanguage && (
                    <span className="text-xs text-slate-400">
                      {activeProject.detectedLanguage}
                    </span>
                  )}
                </div>

                {/* Export TXT / DOCX / SRT */}
                {activeProject.segments.length > 0 && (
                  <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    {(['txt', 'docx', 'srt'] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        disabled={exportingFormat !== null}
                        onClick={() => handleExportTranscript(fmt)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-400/20 bg-slate-800/60 px-2.5 py-1 text-xs font-medium text-slate-200 hover:border-violet-400/40 hover:text-white disabled:opacity-50"
                      >
                        <Download className="h-3 w-3" />
                        {exportingFormat === fmt ? 'Exporting…' : fmt.toUpperCase()}
                      </button>
                    ))}
                  </div>
                )}

                {/* Speaker Filter */}
                {activeProject.speakers.length > 1 && (
                  <div className="mt-3 flex flex-wrap gap-1">
                    <button
                      type="button"
                      onClick={() => setSpeakerFilter('all')}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                        speakerFilter === 'all'
                          ? 'bg-violet-600 text-white'
                          : 'bg-slate-800/60 text-slate-400 hover:text-white'
                      }`}
                    >
                      All
                    </button>
                    {activeProject.speakers.map((sp) => (
                      <button
                        key={sp.id}
                        type="button"
                        onClick={() => setSpeakerFilter(sp.speakerNumber)}
                        className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                          speakerFilter === sp.speakerNumber
                            ? 'bg-violet-600 text-white'
                            : 'bg-slate-800/60 text-slate-400 hover:text-white'
                        }`}
                      >
                        {sp.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div
                ref={transcriptContainerRef}
                className="max-h-[540px] flex-1 overflow-y-auto p-4"
              >
                {activeProject.overlapWarning && (
                  <p className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-200">
                    {activeProject.overlapWarning}
                  </p>
                )}

                {filteredSegments.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-12 text-center">
                    <Sparkles className="mb-2.5 h-6 w-6 text-slate-500" />
                    <p className="text-sm font-medium text-slate-200">
                      No transcript generated yet
                    </p>
                    <p className="mt-1 max-w-xs text-xs leading-relaxed text-slate-400">
                      Click “Transcribe & Detect Speakers” above to preserve every spoken word with punctuation, timestamps, and speaker numbers.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {filteredSegments.map((seg) => {
                      const speaker = activeProject.speakers.find(
                        (s) => s.speakerNumber === seg.speakerNumber
                      );
                      const accent = getSpeakerAccent(seg.speakerNumber);
                      const isActive = seg.id === activeSegmentId;
                      return (
                        <button
                          key={seg.id}
                          type="button"
                          data-seg-id={seg.id}
                          onClick={() => seekTo(seg.start)}
                          className={`block w-full rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
                            isActive
                              ? 'border-violet-400/60 bg-violet-600/18'
                              : 'border-transparent hover:border-slate-400/20 hover:bg-slate-800/40'
                          }`}
                        >
                          <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                            <span className={`font-semibold ${accent.text}`}>
                              {speaker?.label || `Speaker ${seg.speakerNumber}`}
                              {seg.overlaps ? ' · overlapping' : ''}
                            </span>
                            <span className="font-mono tabular-nums text-slate-400">
                              {formatDuration(seg.start)}
                            </span>
                          </div>
                          <p className="text-sm leading-relaxed text-slate-100">{seg.text}</p>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Inline Speaker Recordings Strip */}
          {activeProject.speakers.some((s) => s.audioMp3 || s.audioWav) && (
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-lg font-semibold text-white">
                  Individual speaker recordings
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigate('speakers', activeProject.id)}
                  className="text-xs font-medium text-sky-400 hover:text-sky-300"
                >
                  Manage & rename speakers
                </button>
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                {activeProject.speakers.map((sp) =>
                  sp.audioMp3 || sp.audioWav ? (
                    <WaveformPlayer
                      key={sp.id}
                      compact
                      title={sp.label}
                      subtitle={`${sp.genderEstimate} voice · ${sp.segmentCount} segments · ${formatDuration(sp.totalDuration)}`}
                      audioUrl={sp.audioMp3?.url || sp.audioWav?.url || ''}
                      mp3DownloadUrl={sp.audioMp3?.url}
                      wavDownloadUrl={sp.audioWav?.url}
                      downloadKind="Speaker Recording"
                      peaks={sp.peaks}
                      durationHint={sp.totalDuration}
                      accentColor={getSpeakerAccent(sp.speakerNumber).bar}
                      onDownloadLogged={onRefreshWorkspace}
                    />
                  ) : null
                )}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
