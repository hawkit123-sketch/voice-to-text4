import { NextResponse } from 'next/server';
import {
  ensureSocialReady,
  getSocialDbStatus,
  loadSocialStore,
  pushSocialStoreToSupabase,
} from '@/server/social-store.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST() {
  await ensureSocialReady();
  const store = loadSocialStore();
  const synced = await pushSocialStoreToSupabase(store);
  const dbStatus = await getSocialDbStatus(true);
  return NextResponse.json({ synced, dbStatus });
}
