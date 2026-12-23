'use client';

import React, { useState } from 'react';
import { CheckCircle2, Save, XCircle } from 'lucide-react';
import { updateSettings } from '../lib/api.ts';
import { LANGUAGE_OPTIONS, STYLE_OPTIONS, VOICE_OPTIONS } from '../lib/catalog.ts';
import type { AppSettings, AudioFormat, WorkspaceData } from '../types.ts';

interface SettingsPageProps {
  settings: AppSettings;
  capabilities: { ffmpeg: boolean; geminiConfigured: boolean };
  onWorkspaceUpdate: (ws: WorkspaceData) => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

export function SettingsPage({
  settings,
  capabilities,
  onWorkspaceUpdate,
  onNotify,
}: SettingsPageProps) {
  const [defaultFormat, setDefaultFormat] = useState<AudioFormat>(settings.defaultFormat);
  const [defaultSampleRate, setDefaultSampleRate] = useState<24000 | 44100 | 48000>(
    settings.defaultSampleRate
  );
  const [defaultVoice, setDefaultVoice] = useState(settings.defaultVoice);
  const [defaultLanguage, setDefaultLanguage] = useState(settings.defaultLanguage);
  const [defaultStyle, setDefaultStyle] = useState(settings.defaultStyle);
  const [preserveOriginalWords, setPreserveOriginalWords] = useState(
    settings.preserveOriginalWords
  );
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      const ws = await updateSettings({
        defaultFormat,
        defaultSampleRate,
        defaultVoice,
        defaultLanguage,
        defaultStyle,
        preserveOriginalWords,
      });
      onWorkspaceUpdate(ws);
      onNotify('success', 'Studio settings saved.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Could not save settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-7 pb-8">
      <div>
        <h1 className="font-display text-3xl font-bold text-white">Settings</h1>
        <p className="mt-1 text-sm text-slate-400">
          Configure default audio export formats, voices, languages, and processing preferences.
        </p>
      </div>

      {/* Studio Preferences */}
      <section className="space-y-5 rounded-xl border border-slate-400/15 bg-[#0b1020] p-5 sm:p-6">
        <h2 className="font-display text-lg font-semibold text-white">Audio & voice defaults</h2>

        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <p className="mb-1.5 text-xs font-medium text-slate-400">Preferred download format</p>
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#060911] p-1">
              {(['mp3', 'wav'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setDefaultFormat(fmt)}
                  className={`rounded-md py-2 text-xs font-medium uppercase transition-colors ${
                    defaultFormat === fmt
                      ? 'bg-violet-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {fmt}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="set-sr" className="mb-1.5 block text-xs font-medium text-slate-400">
              Export sample rate
            </label>
            <select
              id="set-sr"
              value={defaultSampleRate}
              onChange={(e) => setDefaultSampleRate(Number(e.target.value) as 24000 | 44100 | 48000)}
              className="w-full rounded-lg border border-slate-400/20 bg-[#060911] px-3 py-2.5 text-sm text-white"
            >
              <option value={24000}>24,000 Hz (Compact speech)</option>
              <option value={44100}>44,100 Hz (Standard CD quality)</option>
              <option value={48000}>48,000 Hz (Video production standard)</option>
            </select>
          </div>

          <div>
            <label htmlFor="set-voice" className="mb-1.5 block text-xs font-medium text-slate-400">
              Default Text to Speech voice
            </label>
            <select
              id="set-voice"
              value={defaultVoice}
              onChange={(e) => setDefaultVoice(e.target.value)}
              className="w-full rounded-lg border border-slate-400/20 bg-[#060911] px-3 py-2.5 text-sm text-white"
            >
              {VOICE_OPTIONS.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} ({v.gender})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="set-lang" className="mb-1.5 block text-xs font-medium text-slate-400">
              Default language & accent
            </label>
            <select
              id="set-lang"
              value={defaultLanguage}
              onChange={(e) => setDefaultLanguage(e.target.value)}
              className="w-full rounded-lg border border-slate-400/20 bg-[#060911] px-3 py-2.5 text-sm text-white"
            >
              {LANGUAGE_OPTIONS.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label} — {l.accent}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="set-style" className="mb-1.5 block text-xs font-medium text-slate-400">
              Default speaking style
            </label>
            <select
              id="set-style"
              value={defaultStyle}
              onChange={(e) => setDefaultStyle(e.target.value)}
              className="w-full rounded-lg border border-slate-400/20 bg-[#060911] px-3 py-2.5 text-sm text-white"
            >
              {STYLE_OPTIONS.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-slate-400/15 bg-[#060911] px-4 py-3 text-sm text-slate-200">
          <input
            type="checkbox"
            checked={preserveOriginalWords}
            onChange={(e) => setPreserveOriginalWords(e.target.checked)}
            className="h-4 w-4 accent-violet-500"
          />
          Always prioritize preserving exact spoken words during transcription and voice transformation
        </label>

        <div className="flex justify-end">
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-gradient-to-r from-violet-600 to-blue-600 px-5 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-50"
          >
            <Save className="h-4 w-4" />
            {saving ? 'Saving…' : 'Save Settings'}
          </button>
        </div>
      </section>

      {/* Server Processing Services */}
      <section className="space-y-4 rounded-xl border border-slate-400/15 bg-[#0b1020] p-5 sm:p-6">
        <h2 className="font-display text-lg font-semibold text-white">Connected processing services</h2>
        <div className="divide-y divide-slate-400/10 text-sm">
          <div className="flex items-center justify-between py-3">
            <div>
              <p className="font-medium text-slate-100">Speech generation & transcription</p>
              <p className="text-xs text-slate-400">
                Server-side Gemini audio synthesis, verbatim transcription, and speaker diarization
              </p>
            </div>
            <span
              className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                capabilities.geminiConfigured ? 'text-emerald-400' : 'text-red-400'
              }`}
            >
              {capabilities.geminiConfigured ? (
                <>
                  <CheckCircle2 className="h-4 w-4" /> Ready
                </>
              ) : (
                <>
                  <XCircle className="h-4 w-4" /> Not configured
                </>
              )}
            </span>
          </div>

          <div className="flex items-center justify-between py-3">
            <div>
              <p className="font-medium text-slate-100">Audio & video processing engine</p>
              <p className="text-xs text-slate-400">
                Server-side FFmpeg extraction, waveforms, speaker slicing, denoising, pitch/speed conversion, and MP3/WAV exports
              </p>
            </div>
            <span
              className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                capabilities.ffmpeg ? 'text-emerald-400' : 'text-red-400'
              }`}
            >
              {capabilities.ffmpeg ? (
                <>
                  <CheckCircle2 className="h-4 w-4" /> Ready
                </>
              ) : (
                <>
                  <XCircle className="h-4 w-4" /> Unavailable
                </>
              )}
            </span>
          </div>
        </div>
        <p className="text-xs leading-relaxed text-slate-500">
          VoiceCraft is free to access with no subscription or payment gate. Uploaded files and processed tracks are stored safely in your server workspace and remain private to this instance.
        </p>
      </section>
    </div>
  );
}
