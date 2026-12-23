import crypto from 'crypto';
import fs from 'fs';
import { NextRequest, NextResponse } from 'next/server';
import { exportWavAndMp3 } from '@/server/audio.ts';
import { ensureRuntimeReady, formatErrorMessage, getCapabilities } from '@/server/runtime.ts';
import {
  addHistoryEntry,
  buildWorkspaceResponse,
  loadStore,
  resolveSafeDataPath,
  saveStore,
} from '@/server/store.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  await ensureRuntimeReady();
  const { id } = await context.params;
  const store = loadStore();
  const project = store.projects.find((p) => p.id === id);
  if (!project) {
    return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
  }
  const sourcePath = resolveSafeDataPath('uploads', project.originalMedia.filename);
  if (!sourcePath || !fs.existsSync(sourcePath)) {
    return NextResponse.json(
      { error: 'Original uploaded file is missing on the server.' },
      { status: 404 }
    );
  }

  try {
    const extracted = await exportWavAndMp3(
      sourcePath,
      `ext-${project.id.slice(0, 8)}-${crypto.randomBytes(2).toString('hex')}`,
      store.settings.defaultSampleRate || 44100
    );
    project.extractedWav = extracted.wavRef;
    project.extractedMp3 = extracted.mp3Ref;
    project.peaks = extracted.peaks;
    project.duration = extracted.duration || project.duration;
    project.updatedAt = new Date().toISOString();

    const existing = store.recordings.find(
      (r) => r.projectId === project.id && r.category === 'extracted-audio'
    );
    if (existing) {
      existing.audioWav = extracted.wavRef;
      existing.audioMp3 = extracted.mp3Ref;
      existing.peaks = extracted.peaks;
      existing.duration = extracted.duration;
    } else {
      store.recordings.unshift({
        id: crypto.randomUUID(),
        title: `${project.title} (Extracted Audio)`,
        category: 'extracted-audio',
        projectId: project.id,
        createdAt: new Date().toISOString(),
        duration: extracted.duration,
        sourceLabel: project.originalFilename,
        audioWav: extracted.wavRef,
        audioMp3: extracted.mp3Ref,
        originalRef: project.originalMedia,
        peaks: extracted.peaks,
      });
    }

    addHistoryEntry(store, {
      action: 'Extracted audio',
      detail: project.title,
      category: 'upload',
      status: 'completed',
      projectId: project.id,
    });
    saveStore(store);
    const capabilities = await getCapabilities();
    return NextResponse.json({ project, workspace: buildWorkspaceResponse(store, capabilities) });
  } catch (err) {
    return NextResponse.json({ error: formatErrorMessage(err) }, { status: 500 });
  }
}
