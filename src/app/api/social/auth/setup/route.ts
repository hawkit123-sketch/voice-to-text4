import { NextRequest, NextResponse } from 'next/server';
import {
  claimInitialAdmin,
  isSupabaseAuthEnabled,
  issueAdminSessionToken,
} from '@/server/social-auth.ts';
import { getSupabaseStatus } from '@/server/supabase.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  let body: { email?: string; password?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const claimed = claimInitialAdmin(
    typeof body.password === 'string' ? body.password : '',
    typeof body.email === 'string' ? body.email : undefined
  );
  if ('error' in claimed) {
    return NextResponse.json({ error: claimed.error }, { status: claimed.status });
  }

  const { token, expiresAt } = issueAdminSessionToken(claimed.actor);
  const sb = getSupabaseStatus();
  return NextResponse.json({
    token,
    expiresAt,
    auth: {
      authenticated: true,
      isAdmin: true,
      actor: claimed.actor,
      authMode: 'passcode',
      needsAdminSetup: false,
      passcodeAuthEnabled: true,
      supabaseAuthEnabled: isSupabaseAuthEnabled(),
      supabaseConfigured: sb.configured,
    },
  });
}
