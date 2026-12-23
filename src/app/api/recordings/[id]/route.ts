import { NextResponse } from 'next/server';
import { getCapabilities } from '@/server/runtime';
import {
  buildWorkspaceResponse,
  loadStore,
  removeFileIfExists,
  saveStore,
} from '@/server/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const store = loadStore();
  const idx = store.recordings.findIndex((r) => r.id === id);
  if (idx === -1) {
    return NextResponse.json({ error: 'Recording not found.' }, { status: 404 });
  }
  const rec = store.recordings[idx];
  removeFileIfExists('processed', rec.audioWav?.filename);
  removeFileIfExists('processed', rec.audioMp3?.filename);
  store.recordings.splice(idx, 1);
  saveStore(store);
  const capabilities = await getCapabilities();
  return NextResponse.json({ workspace: buildWorkspaceResponse(store, capabilities) });
}
