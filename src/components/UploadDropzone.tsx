'use client';

import React, { useRef, useState } from 'react';
import { Loader2, Upload } from 'lucide-react';

interface UploadDropzoneProps {
  title?: string;
  subtitle?: string;
  accept?: string;
  disabled?: boolean;
  uploading?: boolean;
  uploadProgress?: number;
  processingLabel?: string;
  onFileSelected: (file: File) => void;
  compact?: boolean;
}

export function UploadDropzone({
  title = 'Drop a video or audio file here',
  subtitle = 'Supports MP4, MOV, WebM, screen recordings, MP3, WAV, M4A, and OGG up to 150 MB',
  accept = 'video/mp4,video/quicktime,video/webm,video/x-matroska,audio/mpeg,audio/wav,audio/mp4,audio/ogg,audio/flac,.mp4,.mov,.webm,.mkv,.mp3,.wav,.m4a,.ogg,.flac,.aac',
  disabled = false,
  uploading = false,
  uploadProgress = 0,
  processingLabel,
  onFileSelected,
  compact = false,
}: UploadDropzoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0 || disabled || uploading) return;
    onFileSelected(files[0]);
    if (inputRef.current) {
      inputRef.current.value = '';
    }
  };

  const isBusy = uploading || Boolean(processingLabel);

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled && !isBusy) setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        handleFiles(e.dataTransfer.files);
      }}
      onClick={() => {
        if (!disabled && !isBusy) inputRef.current?.click();
      }}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !disabled && !isBusy) {
          e.preventDefault();
          inputRef.current?.click();
        }
      }}
      className={`group relative flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed text-center transition-colors ${
        compact ? 'px-5 py-6' : 'px-6 py-10 sm:py-12'
      } ${
        dragging
          ? 'border-violet-400 bg-violet-500/10'
          : 'border-slate-400/25 bg-[#0b1020] hover:border-violet-400/50 hover:bg-[#0f162c]'
      } ${isBusy ? 'cursor-wait' : ''}`}
    >
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(e) => handleFiles(e.target.files)}
        disabled={disabled || isBusy}
      />

      {isBusy ? (
        <div className="flex w-full max-w-md flex-col items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-violet-600/20 text-violet-300">
            <Loader2 className="h-6 w-6 animate-spin" />
          </div>
          <p className="font-display text-sm font-semibold text-white">
            {uploading && uploadProgress < 100
              ? `Uploading media… ${uploadProgress}%`
              : processingLabel || 'Extracting audio and building waveform…'}
          </p>
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className="h-full rounded-full bg-gradient-to-r from-violet-500 to-blue-500 transition-all duration-200"
              style={{
                width: `${uploading && uploadProgress < 100 ? Math.max(6, uploadProgress) : 100}%`,
              }}
            />
          </div>
          <p className="text-xs text-slate-400">
            {uploading && uploadProgress < 100
              ? 'Transferring file securely to server storage.'
              : 'Processing stream on the server. Keep this tab open.'}
          </p>
        </div>
      ) : (
        <>
          <div className="mb-3.5 flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-violet-600/25 to-blue-600/25 text-violet-300 transition-transform group-hover:scale-105">
            <Upload className="h-5 w-5" />
          </div>
          <p className="font-display text-base font-semibold text-slate-100">{title}</p>
          <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-400">{subtitle}</p>
          <span className="mt-4 inline-flex items-center rounded-lg bg-slate-800/90 px-4 py-2 text-xs font-medium text-slate-100 transition-colors group-hover:bg-violet-600 group-hover:text-white">
            Choose File
          </span>
        </>
      )}
    </div>
  );
}
