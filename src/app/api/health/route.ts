import { NextResponse } from 'next/server';
import { ensureRuntimeReady, getCapabilities } from '@/server/runtime.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  await ensureRuntimeReady();
  const capabilities = await getCapabilities();
  return NextResponse.json({ ok: true, capabilities });
}
