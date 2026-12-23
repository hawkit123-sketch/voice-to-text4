'use client';

import React, { useEffect, useState } from 'react';
import { Check, CheckCircle2, Copy, Database, RefreshCw, Save, XCircle } from 'lucide-react';
import { fetchSupabaseStatus, syncSupabaseNow, updateSettings } from '../lib/api.ts';
import { LANGUAGE_OPTIONS, STYLE_OPTIONS, VOICE_OPTIONS } from '../lib/catalog.ts';
import type { AppSettings, AudioFormat, SupabaseSyncInfo, WorkspaceData } from '../types.ts';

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
  const [supabaseStatus, setSupabaseStatus] = useState<SupabaseSyncInfo | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);

  useEffect(() => {
    void fetchSupabaseStatus()
      .then(setSupabaseStatus)
      .catch(() => {});
  }, []);

  const handleCheckAndSync = async () => {
    setSyncing(true);
    try {
      const res = await syncSupabaseNow();
      setSupabaseStatus(res);
      if (res.workspace) {
        onWorkspaceUpdate(res.workspace);
      }
      if (res.schemaReady) {
        onNotify('success', 'Supabase database synced successfully.');
      } else {
        onNotify('error', res.lastError || 'Run supabase/schema.sql in Supabase SQL Editor first.');
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Could not reach Supabase.');
    } finally {
      setSyncing(false);
    }
  };

  const handleCopySql = async () => {
    if (!supabaseStatus?.schemaSql) return;
    try {
      await navigator.clipboard.writeText(supabaseStatus.schemaSql);
      setCopiedSql(true);
      onNotify('success', 'Copied SQL schema to clipboard.');
      setTimeout(() => setCopiedSql(false), 2500);
    } catch {
      onNotify('error', 'Could not copy automatically. Select and copy the SQL text manually.');
    }
  };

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

      {/* Supabase Database & Storage Sync */}
      <section className="space-y-4 rounded-xl border border-slate-400/15 bg-[#0b1020] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Database className="h-5 w-5 text-violet-300" />
            <h2 className="font-display text-lg font-semibold text-white">
              Supabase database & storage
            </h2>
          </div>
          <button
            type="button"
            disabled={syncing}
            onClick={handleCheckAndSync}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-400/20 bg-slate-800/70 px-3.5 py-2 text-xs font-medium text-slate-100 hover:border-violet-400/40 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Checking…' : 'Check & Sync'}
          </button>
        </div>

        <div className="divide-y divide-slate-400/10 text-sm">
          <div className="flex items-center justify-between py-2.5">
            <span className="text-slate-300">Active data store</span>
            <span
              className={`text-xs font-medium ${
                supabaseStatus?.activeBackend === 'supabase' ? 'text-emerald-400' : 'text-amber-300'
              }`}
            >
              {supabaseStatus?.activeBackend === 'supabase'
                ? 'Supabase PostgreSQL'
                : 'Local file fallback (awaiting schema)'}
            </span>
          </div>
          <div className="flex items-center justify-between py-2.5">
            <span className="text-slate-300">Database tables</span>
            <span
              className={`text-xs font-medium ${
                supabaseStatus?.schemaReady ? 'text-emerald-400' : 'text-amber-300'
              }`}
            >
              {supabaseStatus?.schemaReady ? 'Ready' : 'Not created yet'}
            </span>
          </div>
          <div className="flex items-center justify-between py-2.5">
            <span className="text-slate-300">Media Storage bucket (voicecraft-media)</span>
            <span
              className={`text-xs font-medium ${
                supabaseStatus?.storageReady ? 'text-emerald-400' : 'text-slate-400'
              }`}
            >
              {supabaseStatus?.storageReady ? 'Connected' : 'Optional (local disk active)'}
            </span>
          </div>
          {supabaseStatus?.lastSyncedAt && (
            <div className="flex items-center justify-between py-2.5">
              <span className="text-slate-300">Last synced</span>
              <span className="font-mono text-xs tabular-nums text-slate-400">
                {new Date(supabaseStatus.lastSyncedAt).toLocaleString()}
              </span>
            </div>
          )}
        </div>

        {supabaseStatus?.lastError && (
          <p className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-amber-200">
            {supabaseStatus.lastError}
          </p>
        )}

        {supabaseStatus && !supabaseStatus.schemaReady && supabaseStatus.schemaSql && (
          <div className="space-y-2.5 border-t border-slate-400/12 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-slate-300">
                Run this SQL once in your Supabase Dashboard SQL Editor, then click Check & Sync:
              </p>
              <button
                type="button"
                onClick={handleCopySql}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-400/20 bg-slate-800/80 px-2.5 py-1 text-xs font-medium text-slate-100 hover:border-violet-400/40"
              >
                {copiedSql ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedSql ? 'Copied' : 'Copy SQL'}
              </button>
            </div>
            <pre className="max-h-56 overflow-auto rounded-lg border border-slate-400/15 bg-[#060911] p-3 font-mono text-[11px] leading-relaxed text-slate-300">
              {supabaseStatus.schemaSql}
            </pre>
          </div>
        )}
      </section>
    </div>
  );
}
