import { NextRequest, NextResponse } from 'next/server';
import { buildAuthStatus } from '@/server/social-auth.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const status = await buildAuthStatus(req);
  return NextResponse.json(status);
}
