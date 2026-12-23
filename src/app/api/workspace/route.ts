import { NextResponse } from 'next/server';
import { ensureRuntimeReady, getCapabilities } from '@/server/runtime.ts';
import { buildWorkspaceResponse, loadStore } from '@/server/store.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  await ensureRuntimeReady();
  const store = loadStore();
  const capabilities = await getCapabilities();
  return NextResponse.json(buildWorkspaceResponse(store, capabilities));
}
