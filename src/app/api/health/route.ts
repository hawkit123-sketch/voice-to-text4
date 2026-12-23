import { NextResponse } from 'next/server';
import { getCapabilities } from '@/server/runtime';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const capabilities = await getCapabilities();
  return NextResponse.json({ ok: true, capabilities });
}
