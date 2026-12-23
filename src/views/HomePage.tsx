'use client';

import React from 'react';
import {
  ArrowRight,
  Download,
  FileAudio,
  Mic2,
  SlidersHorizontal,
  Users,
  Wand2,
} from 'lucide-react';
import { STUDIO_IMAGES } from '../lib/catalog.ts';
import type { PageId, WorkspaceStats } from '../types.ts';

interface HomePageProps {
  stats: WorkspaceStats;
  onNavigate: (page: PageId) => void;
}

export function HomePage({ stats, onNavigate }: HomePageProps) {
  return (
    <div className="space-y-10 pb-8">
      {/* Hero Split */}
      <section className="grid items-stretch gap-6 lg:grid-cols-12 lg:gap-8">
        <div className="flex flex-col justify-center lg:col-span-6">
          <p className="mb-3 text-sm font-medium text-violet-300">
            VoiceCraft Audio Studio
          </p>
          <h1 className="font-display text-4xl font-bold leading-[1.08] tracking-tight text-white sm:text-5xl">
            Generate, transcribe, separate, and transform every voice.
          </h1>
          <p className="mt-5 max-w-xl text-base leading-relaxed text-slate-300">
            Turn written scripts into natural spoken audio, extract clean tracks from uploaded videos, detect individual speakers with clickable timestamps, and download studio-ready MP3 or WAV files from one calm workspace.
          </p>

          <div className="mt-8 flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={() => onNavigate('tts')}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-gradient-to-r from-violet-600 to-blue-600 px-6 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 whitespace-nowrap"
            >
              Start Text to Speech
              <ArrowRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('video-to-text')}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-400/25 bg-slate-900/60 px-5 py-2.5 text-sm font-medium text-slate-200 transition-colors hover:border-violet-400/50 hover:text-white whitespace-nowrap"
            >
              Upload Video or Audio
            </button>
          </div>
          <p className="mt-4 text-xs text-slate-500">
            Free access · No subscription required · Exports in MP3, WAV, TXT, DOCX, and SRT
          </p>
        </div>

        <div className="relative overflow-hidden rounded-2xl border border-slate-400/15 bg-[#0b1020] lg:col-span-6">
          <img
            src={STUDIO_IMAGES.heroStudio}
            alt="Dark acoustic mastering studio desk with broadcast microphone and audio interface"
            referrerPolicy="no-referrer"
            className="h-64 w-full object-cover sm:h-80 lg:h-full lg:min-h-[380px]"
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#060911]/85 via-[#060911]/20 to-transparent" />
          <div className="absolute right-0 bottom-0 left-0 p-5 sm:p-6">
            <p className="font-display text-sm font-semibold text-white">
              End-to-end voice processing
            </p>
            <p className="mt-1 text-xs text-slate-300">
              Speech synthesis · Verbatim transcription · Multi-speaker extraction
            </p>
          </div>
        </div>
      </section>

      {/* Quiet Workspace Summary Strip */}
      <section className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-slate-400/15 bg-slate-400/12 md:grid-cols-4">
        <div className="bg-[#0b1020] px-5 py-4">
          <p className="text-xs text-slate-400">Generated recordings</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-white">
            {stats.totalGeneratedRecordings}
          </p>
        </div>
        <div className="bg-[#0b1020] px-5 py-4">
          <p className="text-xs text-slate-400">Uploaded videos</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-white">
            {stats.totalUploadedVideos}
          </p>
        </div>
        <div className="bg-[#0b1020] px-5 py-4">
          <p className="text-xs text-slate-400">Speakers detected</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-white">
            {stats.totalSpeakersDetected}
          </p>
        </div>
        <div className="bg-[#0b1020] px-5 py-4">
          <p className="text-xs text-slate-400">Total downloads</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-white">
            {stats.totalDownloads}
          </p>
        </div>
      </section>

      {/* Core Workspaces */}
      <section className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-2xl font-semibold text-white">
              Core voice workspaces
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              Every tool processes real audio and video files directly on the server.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('dashboard')}
            className="text-sm font-medium text-sky-400 transition-colors hover:text-sky-300"
          >
            View dashboard
          </button>
        </div>

        <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
          {[
            {
              page: 'tts' as PageId,
              title: 'Text to Speech',
              icon: Mic2,
              desc: 'Write or paste scripts, choose male or female voices, accents, languages, speaking styles, speed, pitch, and volume, then download MP3 or WAV.',
            },
            {
              page: 'video-to-text' as PageId,
              title: 'Video to Text & Voice',
              icon: FileAudio,
              desc: 'Upload MP4, MOV, screen recordings, MP3, or WAV. Extract audio, inspect synchronized transcripts, click sentences to seek, and export TXT, DOCX, or SRT.',
            },
            {
              page: 'speakers' as PageId,
              title: 'Speaker Detection',
              icon: Users,
              desc: 'Automatically separate transcripts into Speaker 1, Speaker 2, and beyond with voice traits, individual playback, renaming, and per-speaker audio downloads.',
            },
            {
              page: 'separation' as PageId,
              title: 'Voice Separation',
              icon: SlidersHorizontal,
              desc: 'Review individual speakers, all speakers together, background music, background noise, and cleaned speech tracks with dedicated players and waveforms.',
            },
            {
              page: 'voice-changer' as PageId,
              title: 'Voice Changer',
              icon: Wand2,
              desc: 'Transform recordings or individual speakers using timing-preserving DSP pitch and tone shifts or full voice re-synthesis with consent checks.',
            },
            {
              page: 'downloads' as PageId,
              title: 'Download Center',
              icon: Download,
              desc: 'Preview and download original audio, extracted soundtracks, isolated speakers, denoised speech, changed voices, and generated TTS in MP3 or WAV.',
            },
          ].map((tool) => {
            const Icon = tool.icon;
            return (
              <button
                key={tool.page}
                type="button"
                onClick={() => onNavigate(tool.page)}
                className="group flex flex-col items-start rounded-xl border border-slate-400/15 bg-[#0b1020] p-6 text-left transition-colors hover:border-violet-400/40 hover:bg-[#10172b]"
              >
                <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-lg bg-gradient-to-br from-violet-600/25 to-blue-600/20 text-violet-300">
                  <Icon className="h-5 w-5" />
                </div>
                <h3 className="font-display text-base font-semibold text-white">
                  {tool.title}
                </h3>
                <p className="mt-2 flex-1 text-sm leading-relaxed text-slate-400">
                  {tool.desc}
                </p>
                <span className="mt-5 inline-flex items-center gap-1.5 text-xs font-medium text-sky-400 transition-transform group-hover:translate-x-0.5">
                  Open workspace
                  <ArrowRight className="h-3.5 w-3.5" />
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Visual Feature Spotlights */}
      <section className="grid gap-6 lg:grid-cols-2">
        <div className="overflow-hidden rounded-2xl border border-slate-400/15 bg-[#0b1020]">
          <img
            src={STUDIO_IMAGES.podcastBooth}
            alt="Two-person podcast recording booth with dark acoustic panels"
            referrerPolicy="no-referrer"
            className="h-56 w-full object-cover"
          />
          <div className="p-6">
            <p className="text-xs text-slate-400">Multi-speaker recordings</p>
            <h3 className="mt-1 font-display text-xl font-semibold text-white">
              Separate conversations into named speaker tracks
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-400">
              Ideal for podcasts, interviews, meetings, and video panels. Each detected voice gets its own transcript view, waveform preview, rename field, and downloadable clip without guessing real-world identities.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('speakers')}
              className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-violet-300 hover:text-violet-200"
            >
              Open Speaker Detection
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="overflow-hidden rounded-2xl border border-slate-400/15 bg-[#0b1020]">
          <img
            src={STUDIO_IMAGES.waveformConsole}
            alt="Dark studio mixing console faders under soft blue and violet lighting"
            referrerPolicy="no-referrer"
            className="h-56 w-full object-cover"
          />
          <div className="p-6">
            <p className="text-xs text-slate-400">Track cleaning & conversion</p>
            <h3 className="mt-1 font-display text-xl font-semibold text-white">
              Transparent audio separation and pitch control
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-400">
              Clean background hiss from dialogue, inspect stereo backing tracks and noise residuals, and clearly see when mono recordings or simultaneous speech limit separation accuracy.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('separation')}
              className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-sky-300 hover:text-sky-200"
            >
              Open Voice Separation
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
