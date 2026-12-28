import { NextRequest, NextResponse } from 'next/server';
import { isGeminiConfigured } from '@/server/gemini.ts';
import {
  deleteSocialRowInSupabase,
  ensureSocialReady,
  getSocialDbStatus,
  loadSocialStore,
  removeSocialFile,
  saveSocialStore,
} from '@/server/social-store.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  await ensureSocialReady();
  const { id } = await context.params;
  const store = loadSocialStore();
  const idx = store.generations.findIndex((g) => g.id === id);
  if (idx === -1) {
    return NextResponse.json({ error: 'Generated screenshot not found.' }, { status: 404 });
  }

  const [removed] = store.generations.splice(idx, 1);
  removeSocialFile('generated', removed.pngFilename);
  removeSocialFile('generated', removed.jpgFilename);
  removeSocialFile('generated', removed.baseFilename);
  deleteSocialRowInSupabase('social_generations', removed.id);
  saveSocialStore(store);

  const dbStatus = await getSocialDbStatus(false);
  return NextResponse.json({
    ok: true,
    workspace: {
      templates: store.templates,
      generations: store.generations,
      downloads: store.downloads,
      dbStatus,
      geminiConfigured: isGeminiConfigured(),
    },
  });
}
