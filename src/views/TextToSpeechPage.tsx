'use client';

import React, { useState } from 'react';
import { Loader2, Mic2, RefreshCw, RotateCcw, Wand2 } from 'lucide-react';
import { WaveformPlayer } from '../components/WaveformPlayer.tsx';
import { generateSpeech } from '../lib/api.ts';
import { LANGUAGE_OPTIONS, STYLE_OPTIONS, VOICE_OPTIONS } from '../lib/catalog.ts';
import { formatDuration, formatRelativeDate } from '../lib/format.ts';
import type { AppSettings, AudioRecording, WorkspaceData } from '../types.ts';

interface TextToSpeechPageProps {
  recordings: AudioRecording[];
  settings: AppSettings;
  onWorkspaceUpdate: (ws: WorkspaceData) => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
  onSendToVoiceChanger: (recordingId: string) => void;
  onRefreshWorkspace: () => void;
}

export function TextToSpeechPage({
  recordings,
  settings,
  onWorkspaceUpdate,
  onNotify,
  onSendToVoiceChanger,
  onRefreshWorkspace,
}: TextToSpeechPageProps) {
  const [text, setText] = useState(
    'Welcome to VoiceCraft. Type or paste any script here, select a natural voice and accent, adjust speed, pitch, and volume, then download your finished recording in MP3 or WAV format.'
  );
  const [title, setTitle] = useState('');
  const [voice, setVoice] = useState(settings.defaultVoice || 'Kore');
  const [language, setLanguage] = useState(settings.defaultLanguage || 'en-US');
  const [styleId, setStyleId] = useState(settings.defaultStyle || 'natural');
  const [expressive, setExpressive] = useState(false);
  const [speed, setSpeed] = useState(1.0);
  const [pitch, setPitch] = useState(0);
  const [volume, setVolume] = useState(1.0);
  const [generating, setGenerating] = useState(false);
  const [activeRecording, setActiveRecording] = useState<AudioRecording | null>(
    () => recordings.find((r) => r.category === 'generated-speech') || null
  );

  const ttsHistory = recordings.filter((r) => r.category === 'generated-speech');
  const selectedStyle = STYLE_OPTIONS.find((s) => s.id === styleId) || STYLE_OPTIONS[0];
  const selectedVoice = VOICE_OPTIONS.find((v) => v.id === voice) || VOICE_OPTIONS[0];

  const handleGenerate = async (isRegenerate = false) => {
    const trimmed = text.trim();
    if (!trimmed) {
      onNotify('error', 'Please enter or paste text before generating speech.');
      return;
    }
    setGenerating(true);
    try {
      const res = await generateSpeech({
        text: trimmed,
        title: title.trim() || undefined,
        voice,
        language,
        stylePrompt: selectedStyle.promptStyle,
        styleLabel: selectedStyle.label,
        speed,
        pitch,
        volume,
        expressive,
      });
      onWorkspaceUpdate(res.workspace);
      setActiveRecording(res.recording);
      onNotify(
        'success',
        isRegenerate ? 'Audio regenerated successfully.' : 'Speech recording generated and ready to play.'
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to generate speech.');
    } finally {
      setGenerating(false);
    }
  };

  const handleLoadForEdit = (rec: AudioRecording) => {
    if (rec.text) setText(rec.text);
    setTitle(rec.title);
    if (rec.voiceName && VOICE_OPTIONS.some((v) => v.id === rec.voiceName)) {
      setVoice(rec.voiceName);
    }
    if (rec.language && LANGUAGE_OPTIONS.some((l) => l.code === rec.language)) {
      setLanguage(rec.language);
    }
    if (typeof rec.speed === 'number') setSpeed(rec.speed);
    if (typeof rec.pitch === 'number') setPitch(rec.pitch);
    if (typeof rec.volume === 'number') setVolume(rec.volume);
    setActiveRecording(rec);
    onNotify('success', 'Loaded recording into the editor. Modify and generate a new version.');
  };

  const handleResetControls = () => {
    setSpeed(1.0);
    setPitch(0);
    setVolume(1.0);
    setStyleId('natural');
    setExpressive(false);
  };

  return (
    <div className="space-y-8 pb-8">
      <div>
        <h1 className="font-display text-3xl font-bold text-white">Text to Speech</h1>
        <p className="mt-1 text-sm text-slate-400">
          Convert scripts into natural speech with adjustable voice, accent, emotion, speed, pitch, and volume.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Script Editor */}
        <div className="flex flex-col gap-5 lg:col-span-7">
          <div className="rounded-xl border border-slate-400/15 bg-[#0b1020] p-5 sm:p-6">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="tts-title" className="text-xs font-medium text-slate-400">
                Recording title (optional)
              </label>
              <span className="font-mono text-xs tabular-nums text-slate-500">
                {text.length} / 6,000 characters
              </span>
            </div>
            <input
              id="tts-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Product intro narration"
              className="mb-4 w-full rounded-lg border border-slate-400/20 bg-[#060911] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-violet-400 focus:outline-none"
            />
            <label htmlFor="tts-script" className="mb-2 block text-xs font-medium text-slate-400">
              Script text
            </label>
            <textarea
              id="tts-script"
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={6000}
              rows={9}
              placeholder="Type or paste the text you want converted into natural speech..."
              className="w-full resize-y rounded-lg border border-slate-400/20 bg-[#060911] p-4 text-sm leading-relaxed text-slate-100 placeholder-slate-500 focus:border-violet-400 focus:outline-none sm:text-[15px]"
            />

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  setText('');
                  setTitle('');
                }}
                className="text-xs font-medium text-slate-400 transition-colors hover:text-slate-200"
              >
                Clear script
              </button>

              <div className="flex flex-wrap items-center gap-2.5">
                {activeRecording && (
                  <button
                    type="button"
                    disabled={generating}
                    onClick={() => handleGenerate(true)}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-slate-400/20 bg-slate-800/60 px-4 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-violet-400/40 hover:text-white disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${generating ? 'animate-spin' : ''}`} />
                    Regenerate
                  </button>
                )}
                <button
                  type="button"
                  disabled={generating || !text.trim()}
                  onClick={() => handleGenerate(false)}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-gradient-to-r from-violet-600 to-blue-600 px-5 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {generating ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Generating speech…
                    </>
                  ) : (
                    <>
                      <Mic2 className="h-4 w-4" />
                      Generate Speech
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Preview & Download Card */}
          {activeRecording && (activeRecording.audioMp3 || activeRecording.audioWav) && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-base font-semibold text-white">
                  Preview & download
                </h2>
                <button
                  type="button"
                  onClick={() => onSendToVoiceChanger(activeRecording.id)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-400 hover:text-sky-300"
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  Open in Voice Changer
                </button>
              </div>
              <WaveformPlayer
                title={activeRecording.title}
                subtitle={`${activeRecording.voiceName || 'Voice'} · ${activeRecording.language || 'en-US'} · ${activeRecording.style || 'Natural'} · ${formatDuration(activeRecording.duration)}`}
                audioUrl={activeRecording.audioMp3?.url || activeRecording.audioWav?.url || ''}
                mp3DownloadUrl={activeRecording.audioMp3?.url}
                wavDownloadUrl={activeRecording.audioWav?.url}
                downloadKind="Generated Speech"
                peaks={activeRecording.peaks}
                durationHint={activeRecording.duration}
                onDownloadLogged={onRefreshWorkspace}
              />
            </div>
          )}
        </div>

        {/* Voice Controls */}
        <div className="space-y-5 lg:col-span-5">
          <div className="rounded-xl border border-slate-400/15 bg-[#0b1020] p-5 sm:p-6">
            <div className="mb-5 flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-white">Voice settings</h2>
              <button
                type="button"
                onClick={handleResetControls}
                className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200"
              >
                <RotateCcw className="h-3 w-3" />
                Reset sliders
              </button>
            </div>

            <div className="space-y-5">
              {/* Voice Selector */}
              <div>
                <label htmlFor="tts-voice" className="mb-1.5 block text-xs font-medium text-slate-400">
                  Voice (Male & Female)
                </label>
                <select
                  id="tts-voice"
                  value={voice}
                  onChange={(e) => setVoice(e.target.value)}
                  className="w-full rounded-lg border border-slate-400/20 bg-[#060911] px-3 py-2.5 text-sm text-white focus:border-violet-400 focus:outline-none"
                >
                  <optgroup label="Male voices">
                    {VOICE_OPTIONS.filter((v) => v.gender === 'Male').map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name} — Male · {v.tone}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Female voices">
                    {VOICE_OPTIONS.filter((v) => v.gender === 'Female').map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name} — Female · {v.tone}
                      </option>
                    ))}
                  </optgroup>
                </select>
                <p className="mt-1.5 text-xs text-slate-500">
                  {selectedVoice.gender} voice · {selectedVoice.tone} · Best for {selectedVoice.recommendedFor.toLowerCase()}
                </p>
              </div>

              {/* Language & Accent */}
              <div>
                <label htmlFor="tts-lang" className="mb-1.5 block text-xs font-medium text-slate-400">
                  Language & accent
                </label>
                <select
                  id="tts-lang"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  className="w-full rounded-lg border border-slate-400/20 bg-[#060911] px-3 py-2.5 text-sm text-white focus:border-violet-400 focus:outline-none"
                >
                  {LANGUAGE_OPTIONS.map((lang) => (
                    <option key={lang.code} value={lang.code}>
                      {lang.label} — {lang.accent}
                    </option>
                  ))}
                </select>
              </div>

              {/* Style & Emotion */}
              <div>
                <label htmlFor="tts-style" className="mb-1.5 block text-xs font-medium text-slate-400">
                  Speaking style & emotion
                </label>
                <select
                  id="tts-style"
                  value={styleId}
                  onChange={(e) => setStyleId(e.target.value)}
                  className="w-full rounded-lg border border-slate-400/20 bg-[#060911] px-3 py-2.5 text-sm text-white focus:border-violet-400 focus:outline-none"
                >
                  {STYLE_OPTIONS.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Speech Engine Segmented Control */}
              <div>
                <p className="mb-1.5 text-xs font-medium text-slate-400">Synthesis mode</p>
                <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#060911] p-1">
                  <button
                    type="button"
                    onClick={() => setExpressive(false)}
                    className={`rounded-md px-3 py-2 text-xs font-medium transition-colors ${
                      !expressive ? 'bg-violet-600 text-white' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Standard Fast
                  </button>
                  <button
                    type="button"
                    onClick={() => setExpressive(true)}
                    className={`rounded-md px-3 py-2 text-xs font-medium transition-colors ${
                      expressive ? 'bg-violet-600 text-white' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Expressive Studio
                  </button>
                </div>
              </div>

              {/* Speed, Pitch, Volume */}
              <div className="space-y-4 border-t border-slate-400/12 pt-4">
                <div>
                  <div className="mb-1.5 flex items-center justify-between text-xs">
                    <label htmlFor="tts-speed" className="text-slate-400">Speed</label>
                    <span className="font-mono tabular-nums text-slate-200">{speed.toFixed(2)}×</span>
                  </div>
                  <input
                    id="tts-speed"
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
                  <div className="mb-1.5 flex items-center justify-between text-xs">
                    <label htmlFor="tts-pitch" className="text-slate-400">Pitch shift</label>
                    <span className="font-mono tabular-nums text-slate-200">
                      {pitch > 0 ? `+${pitch}` : pitch} st
                    </span>
                  </div>
                  <input
                    id="tts-pitch"
                    type="range"
                    min={-8}
                    max={8}
                    step={0.5}
                    value={pitch}
                    onChange={(e) => setPitch(Number(e.target.value))}
                    className="vc-slider"
                  />
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between text-xs">
                    <label htmlFor="tts-volume" className="text-slate-400">Volume</label>
                    <span className="font-mono tabular-nums text-slate-200">
                      {Math.round(volume * 100)}%
                    </span>
                  </div>
                  <input
                    id="tts-volume"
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
            </div>
          </div>
        </div>
      </div>

      {/* Generated Speech History */}
      {ttsHistory.length > 0 && (
        <section className="rounded-xl border border-slate-400/15 bg-[#0b1020] p-5 sm:p-6">
          <h2 className="mb-4 font-display text-lg font-semibold text-white">
            Generated recordings ({ttsHistory.length})
          </h2>
          <div className="divide-y divide-slate-400/10">
            {ttsHistory.map((rec) => (
              <div
                key={rec.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3.5 first:pt-0 last:pb-0"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-slate-100">{rec.title}</p>
                  <p className="mt-0.5 text-xs text-slate-400 tabular-nums">
                    {rec.voiceName} · {rec.language} · {rec.style} · {formatDuration(rec.duration)} ·{' '}
                    {formatRelativeDate(rec.createdAt)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleLoadForEdit(rec)}
                    className="rounded-lg border border-slate-400/20 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-violet-400/40 hover:text-white"
                  >
                    Edit & regenerate
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveRecording(rec)}
                    className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-violet-600"
                  >
                    Preview
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
