import { NextResponse } from 'next/server';
import { getCapabilities } from '@/server/runtime';
import { buildWorkspaceResponse, loadStore } from '@/server/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const store = loadStore();
  const capabilities = await getCapabilities();
  return NextResponse.json(buildWorkspaceResponse(store, capabilities));
}
