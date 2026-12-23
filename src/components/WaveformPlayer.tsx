'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { buildDownloadUrl, formatDuration, triggerFileDownload } from '../lib/format.ts';

interface WaveformPlayerProps {
  title?: string;
  subtitle?: string;
  audioUrl: string;
  mp3DownloadUrl?: string;
  wavDownloadUrl?: string;
  downloadKind?: string;
  peaks?: number[];
  durationHint?: number;
  accentColor?: string;
  compact?: boolean;
  showVolume?: boolean;
  volume?: number;
  onVolumeChange?: (v: number) => void;
  muted?: boolean;
  onMuteToggle?: () => void;
  externalAudioRef?: (el: HTMLAudioElement | null) => void;
  onPlayStateChange?: (playing: boolean) => void;
  onDownloadLogged?: () => void;
}

export function WaveformPlayer({
  title,
  subtitle,
  audioUrl,
  mp3DownloadUrl,
  wavDownloadUrl,
  downloadKind = 'Audio',
  peaks,
  durationHint = 0,
  accentColor = '#8b5cf6',
  compact = false,
  showVolume = true,
  volume: controlledVolume,
  onVolumeChange,
  muted: controlledMuted,
  onMuteToggle,
  externalAudioRef,
  onPlayStateChange,
  onDownloadLogged,
}: WaveformPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(durationHint);
  const [localVolume, setLocalVolume] = useState(1);
  const [localMuted, setLocalMuted] = useState(false);

  const activeVolume = controlledVolume !== undefined ? controlledVolume : localVolume;
  const activeMuted = controlledMuted !== undefined ? controlledMuted : localMuted;

  const bars = useMemo(() => {
    if (peaks && peaks.length > 0) return peaks;
    return Array.from({ length: 64 }, (_, i) => {
      const wave = Math.abs(Math.sin(i * 0.34) * 0.55 + Math.cos(i * 0.13) * 0.28);
      return Number(Math.max(0.1, Math.min(0.95, wave)).toFixed(3));
    });
  }, [peaks]);

  useEffect(() => {
    if (externalAudioRef) {
      externalAudioRef(audioRef.current);
      return () => externalAudioRef(null);
    }
  }, [externalAudioRef]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.volume = Math.max(0, Math.min(1, activeVolume));
    el.muted = activeMuted;
  }, [activeVolume, activeMuted]);

  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(durationHint);
  }, [audioUrl, durationHint]);

  const progressRatio = duration > 0 ? Math.min(1, Math.max(0, currentTime / duration)) : 0;

  const togglePlay = async () => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) {
      try {
        await el.play();
      } catch {
        // Autoplay or decoding error
      }
    } else {
      el.pause();
    }
  };

  const handleSeek = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    const el = audioRef.current;
    if (!rect || !el || !duration) return;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const target = ratio * duration;
    el.currentTime = target;
    setCurrentTime(target);
  };

  const handleVolumeSlider = (val: number) => {
    if (onVolumeChange) {
      onVolumeChange(val);
    } else {
      setLocalVolume(val);
      if (val > 0 && localMuted) setLocalMuted(false);
    }
  };

  const handleMute = () => {
    if (onMuteToggle) {
      onMuteToggle();
    } else {
      setLocalMuted((m) => !m);
    }
  };

  const handleDownload = (rawUrl: string, fmt: string) => {
    const url = buildDownloadUrl(rawUrl, title || 'voicecraft-audio', downloadKind);
    triggerFileDownload(url);
    if (onDownloadLogged) {
      setTimeout(onDownloadLogged, 500);
    }
    void fmt;
  };

  return (
    <div
      className={`rounded-xl border border-slate-400/15 bg-[#0b1020] ${
        compact ? 'p-3.5' : 'p-4 sm:p-5'
      }`}
    >
      <audio
        ref={audioRef}
        src={audioUrl}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onPlay={() => {
          setIsPlaying(true);
          onPlayStateChange?.(true);
        }}
        onPause={() => {
          setIsPlaying(false);
          onPlayStateChange?.(false);
        }}
        onEnded={() => {
          setIsPlaying(false);
          onPlayStateChange?.(false);
        }}
      />

      {(title || subtitle || mp3DownloadUrl || wavDownloadUrl) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            {title && (
              <p className="truncate font-display text-sm font-semibold text-slate-100">
                {title}
              </p>
            )}
            {subtitle && (
              <p className="truncate text-xs text-slate-400">{subtitle}</p>
            )}
          </div>
          {(mp3DownloadUrl || wavDownloadUrl) && (
            <div className="flex shrink-0 items-center gap-1.5">
              {mp3DownloadUrl && (
                <button
                  type="button"
                  onClick={() => handleDownload(mp3DownloadUrl, 'mp3')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-400/20 bg-slate-800/60 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-violet-400/40 hover:bg-violet-600/20 hover:text-white whitespace-nowrap shrink-0"
                >
                  <Download className="h-3.5 w-3.5" />
                  MP3
                </button>
              )}
              {wavDownloadUrl && (
                <button
                  type="button"
                  onClick={() => handleDownload(wavDownloadUrl, 'wav')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-400/20 bg-slate-800/60 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-sky-400/40 hover:bg-sky-600/20 hover:text-white whitespace-nowrap shrink-0"
                >
                  <Download className="h-3.5 w-3.5" />
                  WAV
                </button>
              )}
            </div>
          )}
        </div>
      )}

      <div className="flex items-center gap-3 sm:gap-4">
        <button
          type="button"
          onClick={togglePlay}
          aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-violet-600 to-blue-600 text-white shadow-lg shadow-violet-950/50 transition-transform hover:scale-105 active:scale-95"
        >
          {isPlaying ? (
            <Pause className="h-4 w-4 fill-current" />
          ) : (
            <Play className="h-4 w-4 translate-x-0.5 fill-current" />
          )}
        </button>

        {/* Interactive Waveform */}
        <div
          ref={trackRef}
          role="slider"
          aria-label="Audio waveform seek bar"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration || 0)}
          aria-valuenow={Math.round(currentTime)}
          tabIndex={0}
          onClick={(e) => handleSeek(e.clientX)}
          onKeyDown={(e) => {
            const el = audioRef.current;
            if (!el || !duration) return;
            if (e.key === 'ArrowRight') {
              el.currentTime = Math.min(duration, el.currentTime + 5);
            } else if (e.key === 'ArrowLeft') {
              el.currentTime = Math.max(0, el.currentTime - 5);
            }
          }}
          className={`relative flex flex-1 cursor-pointer items-center gap-[2px] select-none ${
            compact ? 'h-10' : 'h-12'
          }`}
        >
          {bars.map((peak, i) => {
            const barRatio = i / bars.length;
            const active = barRatio <= progressRatio;
            return (
              <div
                key={i}
                className="flex-1 rounded-full transition-colors duration-100"
                style={{
                  height: `${Math.max(12, Math.round(peak * 100))}%`,
                  backgroundColor: active ? accentColor : 'rgba(148, 163, 184, 0.25)',
                }}
              />
            );
          })}
        </div>

        <div className="shrink-0 font-mono text-xs tabular-nums text-slate-400">
          <span className="text-slate-100">{formatDuration(currentTime)}</span>
          <span className="mx-1 text-slate-600">/</span>
          <span>{formatDuration(duration)}</span>
        </div>
      </div>

      {showVolume && (
        <div className="mt-3 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={handleMute}
            aria-label={activeMuted ? 'Unmute' : 'Mute'}
            className="text-slate-400 transition-colors hover:text-slate-100"
          >
            {activeMuted || activeVolume === 0 ? (
              <VolumeX className="h-4 w-4" />
            ) : (
              <Volume2 className="h-4 w-4" />
            )}
          </button>
          <div className="w-24 sm:w-28">
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={activeMuted ? 0 : activeVolume}
              aria-label="Volume"
              onChange={(e) => handleVolumeSlider(Number(e.target.value))}
              className="vc-slider"
            />
          </div>
          <span className="w-8 text-right font-mono text-[11px] tabular-nums text-slate-500">
            {Math.round((activeMuted ? 0 : activeVolume) * 100)}%
          </span>
        </div>
      )}
    </div>
  );
}
