import { NextRequest, NextResponse } from 'next/server';
import { ensureRuntimeReady, getCapabilities } from '@/server/runtime.ts';
import {
  addHistoryEntry,
  buildWorkspaceResponse,
  loadStore,
  removeFileIfExists,
  saveStore,
} from '@/server/store.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  await ensureRuntimeReady();
  const { id } = await context.params;
  const store = loadStore();
  const project = store.projects.find((p) => p.id === id);
  if (!project) {
    return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
  }
  const { title, saved } = (await req.json().catch(() => ({}))) as {
    title?: string;
    saved?: boolean;
  };
  if (typeof title === 'string' && title.trim()) {
    project.title = title.trim().slice(0, 90);
  }
  if (typeof saved === 'boolean') {
    project.saved = saved;
  }
  project.updatedAt = new Date().toISOString();
  saveStore(store);
  const capabilities = await getCapabilities();
  return NextResponse.json({ project, workspace: buildWorkspaceResponse(store, capabilities) });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  await ensureRuntimeReady();
  const { id } = await context.params;
  const store = loadStore();
  const idx = store.projects.findIndex((p) => p.id === id);
  if (idx === -1) {
    return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
  }
  const project = store.projects[idx];
  removeFileIfExists('uploads', project.originalMedia.filename);
  removeFileIfExists('processed', project.extractedWav?.filename);
  removeFileIfExists('processed', project.extractedMp3?.filename);
  for (const sp of project.speakers) {
    removeFileIfExists('processed', sp.audioWav?.filename);
    removeFileIfExists('processed', sp.audioMp3?.filename);
  }
  for (const tr of project.separatedTracks) {
    removeFileIfExists('processed', tr.audioWav.filename);
    removeFileIfExists('processed', tr.audioMp3.filename);
  }
  const related = store.recordings.filter((r) => r.projectId === project.id);
  for (const r of related) {
    removeFileIfExists('processed', r.audioWav?.filename);
    removeFileIfExists('processed', r.audioMp3?.filename);
  }
  store.recordings = store.recordings.filter((r) => r.projectId !== project.id);
  store.projects.splice(idx, 1);

  addHistoryEntry(store, {
    action: 'Deleted project',
    detail: project.title,
    category: 'project',
    status: 'completed',
  });
  saveStore(store);
  const capabilities = await getCapabilities();
  return NextResponse.json({ workspace: buildWorkspaceResponse(store, capabilities) });
}
