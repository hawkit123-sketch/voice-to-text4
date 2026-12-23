import { NextRequest, NextResponse } from 'next/server';
import { ensureRuntimeReady, getCapabilities } from '@/server/runtime.ts';
import { buildWorkspaceResponse, loadStore, saveStore } from '@/server/store.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string; speakerId: string }> }
) {
  await ensureRuntimeReady();
  const { id, speakerId } = await context.params;
  const store = loadStore();
  const project = store.projects.find((p) => p.id === id);
  if (!project) {
    return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
  }
  const speaker = project.speakers.find((s) => s.id === speakerId);
  if (!speaker) {
    return NextResponse.json({ error: 'Speaker not found.' }, { status: 404 });
  }

  const { label, selected } = (await req.json().catch(() => ({}))) as {
    label?: string;
    selected?: boolean;
  };
  if (typeof label === 'string' && label.trim()) {
    speaker.label = label.trim().slice(0, 60);
    const matchingRec = store.recordings.find(
      (r) => r.projectId === project.id && r.speakerId === speaker.id
    );
    if (matchingRec) {
      matchingRec.title = `${project.title} — ${speaker.label}`;
    }
    const matchingTrack = project.separatedTracks.find((t) => t.id === `track-${speaker.id}`);
    if (matchingTrack) {
      matchingTrack.name = `${speaker.label} Voice`;
    }
  }
  if (typeof selected === 'boolean') {
    speaker.selected = selected;
  }
  project.updatedAt = new Date().toISOString();
  saveStore(store);
  const capabilities = await getCapabilities();
  return NextResponse.json({ project, workspace: buildWorkspaceResponse(store, capabilities) });
}
