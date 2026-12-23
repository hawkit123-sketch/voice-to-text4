'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, ShieldCheck, Wand2 } from 'lucide-react';
import { WaveformPlayer } from '../components/WaveformPlayer.tsx';
import { transformVoice } from '../lib/api.ts';
import {
  LANGUAGE_OPTIONS,
  STYLE_OPTIONS,
  VOICE_CHANGER_PRESETS,
  VOICE_OPTIONS,
} from '../lib/catalog.ts';
import { formatDuration } from '../lib/format.ts';
import type { AudioRecording, ProjectRecord, WorkspaceData } from '../types.ts';

interface VoiceChangerPageProps {
  projects: ProjectRecord[];
  recordings: AudioRecording[];
  preselectedSource: {
    sourceType: 'recording' | 'project' | 'speaker';
    sourceId: string;
    projectId?: string;
  } | null;
  onWorkspaceUpdate: (ws: WorkspaceData) => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
  onRefreshWorkspace: () => void;
}

interface SelectableSource {
  key: string;
  sourceType: 'recording' | 'project' | 'speaker';
  sourceId: string;
  projectId?: string;
  label: string;
  group: string;
  audioUrl: string;
  peaks?: number[];
  duration: number;
}

export function VoiceChangerPage({
  projects,
  recordings,
  preselectedSource,
  onWorkspaceUpdate,
  onNotify,
  onRefreshWorkspace,
}: VoiceChangerPageProps) {
  const sources = useMemo<SelectableSource[]>(() => {
    const list: SelectableSource[] = [];
    for (const proj of projects) {
      if (proj.extractedMp3 || proj.extractedWav) {
        list.push({
          key: `project:${proj.id}`,
          sourceType: 'project',
          sourceId: proj.id,
          projectId: proj.id,
          label: `${proj.title} (Extracted audio)`,
          group: 'Uploaded Media',
          audioUrl: proj.extractedMp3?.url || proj.extractedWav?.url || '',
          peaks: proj.peaks,
          duration: proj.duration,
        });
      }
      for (const sp of proj.speakers) {
        if (sp.audioMp3 || sp.audioWav) {
          list.push({
            key: `speaker:${proj.id}:${sp.id}`,
            sourceType: 'speaker',
            sourceId: sp.id,
            projectId: proj.id,
            label: `${proj.title} — ${sp.label} (${sp.genderEstimate})`,
            group: 'Detected Speakers',
            audioUrl: sp.audioMp3?.url || sp.audioWav?.url || '',
            peaks: sp.peaks,
            duration: sp.totalDuration,
          });
        }
      }
    }
    for (const rec of recordings) {
      if (rec.category === 'generated-speech' || rec.category === 'noise-reduced') {
        list.push({
          key: `recording:${rec.id}`,
          sourceType: 'recording',
          sourceId: rec.id,
          projectId: rec.projectId,
          label: rec.title,
          group: rec.category === 'generated-speech' ? 'Generated Speech' : 'Cleaned Tracks',
          audioUrl: rec.audioMp3?.url || rec.audioWav?.url || '',
          peaks: rec.peaks,
          duration: rec.duration,
        });
      }
    }
    return list;
  }, [projects, recordings]);

  const [selectedKey, setSelectedKey] = useState<string>('');
  const [mode, setMode] = useState<'dsp' | 'resynthesis'>('dsp');
  const [presetId, setPresetId] = useState<string>(VOICE_CHANGER_PRESETS[0].id);
  const [pitch, setPitch] = useState(VOICE_CHANGER_PRESETS[0].pitchSemitones);
  const [speed, setSpeed] = useState(VOICE_CHANGER_PRESETS[0].speed);
  const [volume, setVolume] = useState(1.0);
  const [eqPreset, setEqPreset] = useState<'warm' | 'bright' | 'deep' | 'broadcast' | 'airy' | 'neutral'>(
    VOICE_CHANGER_PRESETS[0].eqPreset
  );
  const [targetVoice, setTargetVoice] = useState(VOICE_CHANGER_PRESETS[0].suggestedVoice);
  const [targetLanguage, setTargetLanguage] = useState('en-US');
  const [targetStyleId, setTargetStyleId] = useState('natural');
  const [hasPermission, setHasPermission] = useState(false);
  const [transforming, setTransforming] = useState(false);
  const [resultRecording, setResultRecording] = useState<AudioRecording | null>(
    () => recordings.find((r) => r.category === 'voice-changed') || null
  );

  useEffect(() => {
    if (preselectedSource) {
      const targetKey =
        preselectedSource.sourceType === 'speaker'
          ? `speaker:${preselectedSource.projectId}:${preselectedSource.sourceId}`
          : `${preselectedSource.sourceType}:${preselectedSource.sourceId}`;
      if (sources.some((s) => s.key === targetKey)) {
        setSelectedKey(targetKey);
        return;
      }
    }
    if (!selectedKey && sources.length > 0) {
      setSelectedKey(sources[0].key);
    }
  }, [preselectedSource, sources, selectedKey]);

  const activeSource = sources.find((s) => s.key === selectedKey) || null;
  const activePreset = VOICE_CHANGER_PRESETS.find((p) => p.id === presetId) || VOICE_CHANGER_PRESETS[0];
  const activeStyle = STYLE_OPTIONS.find((s) => s.id === targetStyleId) || STYLE_OPTIONS[0];

  const applyPreset = (id: string) => {
    const preset = VOICE_CHANGER_PRESETS.find((p) => p.id === id);
    if (!preset) return;
    setPresetId(preset.id);
    setPitch(preset.pitchSemitones);
    setSpeed(preset.speed);
    setEqPreset(preset.eqPreset);
    setTargetVoice(preset.suggestedVoice);
  };

  const handleTransform = async () => {
    if (!activeSource) {
      onNotify('error', 'Upload a recording or generate speech first so there is audio to transform.');
      return;
    }
    if (!hasPermission) {
      onNotify('error', 'Confirm permission to transform this voice before proceeding.');
      return;
    }
    setTransforming(true);
    try {
      const res = await transformVoice({
        sourceType: activeSource.sourceType,
        sourceId: activeSource.sourceId,
        projectId: activeSource.projectId,
        mode,
        presetLabel: activePreset.label,
        pitchSemitones: pitch,
        speed,
        volume,
        eqPreset,
        targetVoice,
        targetLanguage,
        targetStylePrompt: activeStyle.promptStyle,
        hasPermission,
      });
      onWorkspaceUpdate(res.workspace);
      setResultRecording(res.recording);
      onNotify('success', 'Voice transformation complete. Preview below before downloading.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Voice transformation failed.');
    } finally {
      setTransforming(false);
    }
  };

  return (
    <div className="space-y-7 pb-8">
      <div>
        <h1 className="font-display text-3xl font-bold text-white">Voice Changer</h1>
        <p className="mt-1 text-sm text-slate-400">
          Transform any uploaded recording, generated voiceover, or detected speaker while preserving the spoken words and timing.
        </p>
      </div>

      {sources.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-400/20 bg-[#0b1020] px-6 py-14 text-center">
          <Wand2 className="mx-auto mb-3 h-7 w-7 text-slate-500" />
          <p className="font-display text-base font-semibold text-white">
            No audio sources available yet
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Generate a recording in Text to Speech or upload a video/audio file in Video to Text first.
          </p>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Controls Column */}
          <div className="space-y-5 lg:col-span-7">
            <div className="rounded-xl border border-slate-400/15 bg-[#0b1020] p-5 sm:p-6 space-y-5">
              {/* Source Picker */}
              <div>
                <label htmlFor="vc-source" className="mb-1.5 block text-xs font-medium text-slate-400">
                  Source recording or detected speaker
                </label>
                <select
                  id="vc-source"
                  value={selectedKey}
                  onChange={(e) => setSelectedKey(e.target.value)}
                  className="w-full rounded-lg border border-slate-400/20 bg-[#060911] px-3 py-2.5 text-sm text-white focus:border-violet-400 focus:outline-none"
                >
                  {['Uploaded Media', 'Detected Speakers', 'Generated Speech', 'Cleaned Tracks'].map(
                    (grp) => {
                      const groupItems = sources.filter((s) => s.group === grp);
                      if (groupItems.length === 0) return null;
                      return (
                        <optgroup key={grp} label={grp}>
                          {groupItems.map((item) => (
                            <option key={item.key} value={item.key}>
                              {item.label} ({formatDuration(item.duration)})
                            </option>
                          ))}
                        </optgroup>
                      );
                    }
                  )}
                </select>
              </div>

              {/* Transformation Engine Toggle */}
              <div>
                <p className="mb-1.5 text-xs font-medium text-slate-400">Transformation method</p>
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#060911] p-1">
                  <button
                    type="button"
                    onClick={() => setMode('dsp')}
                    className={`rounded-md px-3 py-2 text-xs font-medium transition-colors ${
                      mode === 'dsp' ? 'bg-violet-600 text-white' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Timing-Preserving DSP
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('resynthesis')}
                    className={`rounded-md px-3 py-2 text-xs font-medium transition-colors ${
                      mode === 'resynthesis' ? 'bg-violet-600 text-white' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Voice Re-Synthesis
                  </button>
                </div>
                <p className="mt-1.5 text-xs text-slate-500">
                  {mode === 'dsp'
                    ? 'Directly shifts pitch, EQ tone, and speed of the original recording so exact phrasing and timing are preserved.'
                    : 'Transcribes the exact spoken words and re-voices them using a chosen target voice, accent, and speaking style.'}
                </p>
              </div>

              {/* Presets Grid */}
              <div>
                <p className="mb-2 text-xs font-medium text-slate-400">Voice conversion presets</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {VOICE_CHANGER_PRESETS.map((preset) => {
                    const active = preset.id === presetId;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => applyPreset(preset.id)}
                        className={`rounded-lg border p-3 text-left transition-colors ${
                          active
                            ? 'border-violet-400/60 bg-violet-600/18 text-white'
                            : 'border-slate-400/15 bg-[#060911] text-slate-300 hover:border-slate-400/35'
                        }`}
                      >
                        <p className="text-xs font-semibold">{preset.label}</p>
                        <p className="mt-0.5 text-[11px] leading-snug text-slate-400">
                          {preset.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Re-synthesis Accent/Voice/Style */}
              {mode === 'resynthesis' && (
                <div className="grid gap-4 border-t border-slate-400/12 pt-4 sm:grid-cols-3">
                  <div>
                    <label htmlFor="vc-voice" className="mb-1 block text-xs text-slate-400">
                      Target voice
                    </label>
                    <select
                      id="vc-voice"
                      value={targetVoice}
                      onChange={(e) => setTargetVoice(e.target.value)}
                      className="w-full rounded-lg border border-slate-400/20 bg-[#060911] px-2.5 py-2 text-xs text-white"
                    >
                      {VOICE_OPTIONS.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name} ({v.gender})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="vc-lang" className="mb-1 block text-xs text-slate-400">
                      Accent / language
                    </label>
                    <select
                      id="vc-lang"
                      value={targetLanguage}
                      onChange={(e) => setTargetLanguage(e.target.value)}
                      className="w-full rounded-lg border border-slate-400/20 bg-[#060911] px-2.5 py-2 text-xs text-white"
                    >
                      {LANGUAGE_OPTIONS.map((l) => (
                        <option key={l.code} value={l.code}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="vc-style" className="mb-1 block text-xs text-slate-400">
                      Speaking style
                    </label>
                    <select
                      id="vc-style"
                      value={targetStyleId}
                      onChange={(e) => setTargetStyleId(e.target.value)}
                      className="w-full rounded-lg border border-slate-400/20 bg-[#060911] px-2.5 py-2 text-xs text-white"
                    >
                      {STYLE_OPTIONS.map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {/* Pitch, Speed, Volume Fine Controls */}
              <div className="grid gap-4 border-t border-slate-400/12 pt-4 sm:grid-cols-3">
                <div>
                  <div className="mb-1.5 flex justify-between text-xs">
                    <span className="text-slate-400">Pitch</span>
                    <span className="font-mono tabular-nums text-slate-200">
                      {pitch > 0 ? `+${pitch}` : pitch} st
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-12}
                    max={12}
                    step={0.5}
                    value={pitch}
                    disabled={mode === 'resynthesis'}
                    onChange={(e) => setPitch(Number(e.target.value))}
                    className="vc-slider"
                  />
                </div>
                <div>
                  <div className="mb-1.5 flex justify-between text-xs">
                    <span className="text-slate-400">Speed</span>
                    <span className="font-mono tabular-nums text-slate-200">{speed.toFixed(2)}×</span>
                  </div>
                  <input
                    type="range"
                    min={0.6}
                    max={1.6}
                    step={0.05}
                    value={speed}
                    onChange={(e) => setSpeed(Number(e.target.value))}
                    className="vc-slider"
                  />
                </div>
                <div>
                  <div className="mb-1.5 flex justify-between text-xs">
                    <span className="text-slate-400">Volume</span>
                    <span className="font-mono tabular-nums text-slate-200">
                      {Math.round(volume * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.2}
                    max={1.8}
                    step={0.05}
                    value={volume}
                    onChange={(e) => setVolume(Number(e.target.value))}
                    className="vc-slider"
                  />
                </div>
              </div>

              {/* Permission Confirmation */}
              <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-400/20 bg-[#060911] p-3.5 text-xs leading-relaxed text-slate-300">
                <input
                  type="checkbox"
                  checked={hasPermission}
                  onChange={(e) => setHasPermission(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-violet-500"
                />
                <span>
                  <span className="inline-flex items-center gap-1 font-medium text-white">
                    <ShieldCheck className="h-3.5 w-3.5 text-sky-400" />
                    Permission confirmation:
                  </span>{' '}
                  I confirm that I own this recording or have explicit permission from the speaker to transform their voice.
                </span>
              </label>

              <button
                type="button"
                disabled={transforming || !hasPermission || !activeSource}
                onClick={handleTransform}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-violet-600 to-blue-600 px-5 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {transforming ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Transforming voice…
                  </>
                ) : (
                  <>
                    <Wand2 className="h-4 w-4" />
                    Transform Voice
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Original vs Transformed Comparison */}
          <div className="space-y-4 lg:col-span-5">
            {activeSource && (
              <div className="space-y-2">
                <p className="font-display text-sm font-semibold text-slate-200">
                  Original recording
                </p>
                <WaveformPlayer
                  compact
                  title={activeSource.label}
                  audioUrl={activeSource.audioUrl}
                  peaks={activeSource.peaks}
                  durationHint={activeSource.duration}
                  accentColor="#60a5fa"
                />
              </div>
            )}

            {resultRecording && (resultRecording.audioMp3 || resultRecording.audioWav) ? (
              <div className="space-y-2">
                <p className="font-display text-sm font-semibold text-violet-300">
                  Transformed preview
                </p>
                <WaveformPlayer
                  title={resultRecording.title}
                  subtitle={`${resultRecording.mode || 'Transformed'} · ${formatDuration(resultRecording.duration)}`}
                  audioUrl={resultRecording.audioMp3?.url || resultRecording.audioWav?.url || ''}
                  mp3DownloadUrl={resultRecording.audioMp3?.url}
                  wavDownloadUrl={resultRecording.audioWav?.url}
                  downloadKind="Changed Voice"
                  peaks={resultRecording.peaks}
                  durationHint={resultRecording.duration}
                  accentColor="#8b5cf6"
                  onDownloadLogged={onRefreshWorkspace}
                />
                {resultRecording.text && (
                  <p className="rounded-lg border border-slate-400/12 bg-[#0b1020] p-3 text-xs leading-relaxed text-slate-400">
                    <span className="font-medium text-slate-200">Preserved words:</span>{' '}
                    {resultRecording.text}
                  </p>
                )}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-slate-400/20 bg-[#0b1020] px-5 py-10 text-center">
                <p className="text-sm font-medium text-slate-200">
                  Transformed preview will appear here
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  Confirm permission and click Transform Voice to compare before downloading.
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
