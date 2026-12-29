import { NextRequest, NextResponse } from 'next/server';
import { extractBearerToken, revokeAdminSessionToken } from '@/server/social-auth.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const token = extractBearerToken(req);
  if (token) {
    revokeAdminSessionToken(token);
  }
  return NextResponse.json({ ok: true });
}
