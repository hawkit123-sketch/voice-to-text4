import { NextRequest, NextResponse } from 'next/server';
import { isGeminiConfigured } from '@/server/gemini.ts';
import {
  ensureSocialReady,
  getSocialDbStatus,
  loadSocialStore,
} from '@/server/social-store.ts';
import type { SocialWorkspacePayload } from '@/src/types/social.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const forceProbe = req.nextUrl.searchParams.get('refresh') === '1';
  // Always load fresh templates from Supabase when configured so every browser/device sees the latest shared library.
  await ensureSocialReady(true);
  const store = loadSocialStore();
  const dbStatus = await getSocialDbStatus(forceProbe);

  const payload: SocialWorkspacePayload = {
    templates: store.templates,
    generations: store.generations,
    downloads: store.downloads,
    dbStatus,
    geminiConfigured: isGeminiConfigured(),
  };
  return NextResponse.json(payload);
}
