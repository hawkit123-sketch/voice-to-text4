import { NextResponse } from 'next/server';
import {
  ensureSocialReady,
  getSocialDbStatus,
  loadSocialStore,
  pushSocialStoreToSupabase,
} from '@/server/social-store.ts';
import { isGeminiConfigured } from '@/server/gemini.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST() {
  await ensureSocialReady(true);
  const store = loadSocialStore();
  const result = await pushSocialStoreToSupabase(store);
  const dbStatus = await getSocialDbStatus(true);

  return NextResponse.json({
    ...result,
    dbStatus,
    workspace: {
      templates: store.templates,
      generations: store.generations,
      downloads: store.downloads,
      dbStatus,
      geminiConfigured: isGeminiConfigured(),
    },
  });
}
