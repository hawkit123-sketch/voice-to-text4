import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { NextRequest, NextResponse } from 'next/server';
import { exportWavAndMp3, makeMediaRef, probeMediaFile } from '@/server/audio.ts';
import {
  ALLOWED_EXTENSIONS,
  MAX_UPLOAD_BYTES,
  ensureRuntimeReady,
  formatErrorMessage,
  getCapabilities,
  getMimeForFilename,
} from '@/server/runtime.ts';
import {
  UPLOADS_DIR,
  addHistoryEntry,
  buildWorkspaceResponse,
  ensureDataDirs,
  loadStore,
  removeFileIfExists,
  saveStore,
} from '@/server/store.ts';
import type { ProjectRecord } from '@/src/types.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  await ensureRuntimeReady();
  ensureDataDirs();

  let savedFilename: string | null = null;
  const store = loadStore();

  try {
    const formData = await req.formData();
    const entry = formData.get('file');
    if (!entry || !(entry instanceof File)) {
      return NextResponse.json(
        { error: 'No file uploaded. Please select a video or audio file.' },
        { status: 400 }
      );
    }

    const originalName = entry.name || 'upload.bin';
    const ext = path.extname(originalName).toLowerCase();
    const mime = (entry.type || '').toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext) && !mime.startsWith('video/') && !mime.startsWith('audio/')) {
      return NextResponse.json(
        { error: 'Unsupported file format. Upload MP4, MOV, WebM, MKV, MP3, WAV, M4A, or OGG.' },
        { status: 400 }
      );
    }
    if (entry.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
        { error: 'File exceeds the 150 MB upload limit.' },
        { status: 400 }
      );
    }

    const safeExt = ALLOWED_EXTENSIONS.has(ext) ? ext : '.bin';
    savedFilename = `upload-${crypto.randomUUID()}${safeExt}`;
    const fullPath = path.join(/*turbopackIgnore: true*/ UPLOADS_DIR, savedFilename);
    const buffer = Buffer.from(await entry.arrayBuffer());
    fs.writeFileSync(fullPath, buffer);

    const probe = await probeMediaFile(fullPath);
    if (!probe.hasAudio && !probe.hasVideo) {
      removeFileIfExists('uploads', savedFilename);
      return NextResponse.json(
        { error: 'The uploaded file does not appear to contain valid media streams.' },
        { status: 400 }
      );
    }

    const id = crypto.randomUUID();
    const mediaType: 'video' | 'audio' = probe.hasVideo ? 'video' : 'audio';
    const origExt = ext.replace('.', '') || (mediaType === 'video' ? 'mp4' : 'mp3');
    const originalRef = makeMediaRef(
      'uploads',
      savedFilename,
      entry.type || getMimeForFilename(savedFilename),
      origExt
    );

    let extractedWav;
    let extractedMp3;
    let peaks: number[] = Array.from({ length: 96 }, () => 0.16);
    let duration = probe.duration;

    if (probe.hasAudio) {
      const extracted = await exportWavAndMp3(
        fullPath,
        `ext-${id.slice(0, 8)}`,
        store.settings.defaultSampleRate || 44100
      );
      extractedWav = extracted.wavRef;
      extractedMp3 = extracted.mp3Ref;
      peaks = extracted.peaks;
      duration = extracted.duration || probe.duration;
    }

    const rawBase = path.basename(originalName, path.extname(originalName));
    const cleanTitle = rawBase.replace(/[_-]+/g, ' ').trim().slice(0, 90) || 'Uploaded Recording';

    const project: ProjectRecord = {
      id,
      title: cleanTitle,
      mediaType,
      originalFilename: originalName,
      mimeType: entry.type || getMimeForFilename(savedFilename),
      sizeBytes: entry.size,
      duration,
      sampleRate: probe.sampleRate,
      channels: probe.channels,
      videoCodec: probe.videoCodec,
      audioCodec: probe.audioCodec,
      width: probe.width,
      height: probe.height,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      saved: true,
      originalMedia: originalRef,
      extractedWav,
      extractedMp3,
      peaks,
      segments: [],
      speakers: [],
      separatedTracks: [],
      status: 'uploaded',
    };

    store.projects.unshift(project);

    if (extractedWav && extractedMp3) {
      store.recordings.unshift({
        id: crypto.randomUUID(),
        title: `${cleanTitle} (Extracted Audio)`,
        category: 'extracted-audio',
        projectId: project.id,
        createdAt: project.createdAt,
        duration,
        sourceLabel: originalName,
        audioWav: extractedWav,
        audioMp3: extractedMp3,
        originalRef,
        peaks,
      });
    }

    addHistoryEntry(store, {
      action: mediaType === 'video' ? 'Uploaded video & extracted audio' : 'Uploaded audio recording',
      detail: `${cleanTitle} (${Math.round(duration)}s)`,
      category: 'upload',
      status: 'completed',
      projectId: project.id,
    });
    saveStore(store);

    const capabilities = await getCapabilities();
    return NextResponse.json({ project, workspace: buildWorkspaceResponse(store, capabilities) });
  } catch (err) {
    if (savedFilename) {
      removeFileIfExists('uploads', savedFilename);
    }
    const message = formatErrorMessage(err);
    addHistoryEntry(store, {
      action: 'Media upload processing failed',
      detail: message,
      category: 'upload',
      status: 'failed',
    });
    saveStore(store);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
