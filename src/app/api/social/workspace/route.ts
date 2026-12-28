import { NextResponse } from 'next/server';
import { isGeminiConfigured } from '@/server/gemini.ts';
import {
  ensureSocialReady,
  getSocialDbStatus,
  loadSocialStore,
} from '@/server/social-store.ts';
import type { SocialWorkspacePayload } from '@/src/types/social.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  await ensureSocialReady();
  const store = loadSocialStore();
  const dbStatus = await getSocialDbStatus(false);

  const payload: SocialWorkspacePayload = {
    templates: store.templates,
    generations: store.generations,
    downloads: store.downloads,
    dbStatus,
    geminiConfigured: isGeminiConfigured(),
  };
  return NextResponse.json(payload);
}
