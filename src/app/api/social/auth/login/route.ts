import { NextRequest, NextResponse } from 'next/server';
import {
  buildAuthStatus,
  isPasscodeConfigured,
  issueAdminSessionToken,
  verifyAdminPasscode,
} from '@/server/social-auth.ts';
import { getSupabaseAdminClient, getSupabasePublicClient } from '@/server/supabase.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  let body: {
    mode?: 'passcode' | 'supabase';
    passcode?: string;
    email?: string;
    password?: string;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const mode = body.mode === 'supabase' ? 'supabase' : 'passcode';

  if (mode === 'passcode') {
    if (!isPasscodeConfigured()) {
      return NextResponse.json(
        { error: 'Admin password has not been set up yet. Complete first-run setup first.' },
        { status: 400 }
      );
    }
    const check = verifyAdminPasscode(typeof body.passcode === 'string' ? body.passcode : '');
    if (!check.ok || !check.actor) {
      return NextResponse.json({ error: 'Incorrect administrator password.' }, { status: 401 });
    }
    const { token, expiresAt } = issueAdminSessionToken(check.actor);
    return NextResponse.json({
      token,
      expiresAt,
      auth: {
        authenticated: true,
        isAdmin: true,
        actor: check.actor,
        authMode: 'passcode',
        needsAdminSetup: false,
        passcodeAuthEnabled: true,
        supabaseAuthEnabled: Boolean(getSupabasePublicClient()),
        supabaseConfigured: Boolean(getSupabaseAdminClient() || getSupabasePublicClient()),
      },
    });
  }

  // Supabase Auth email + password sign-in
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!email || !password) {
    return NextResponse.json(
      { error: 'Please enter both your Supabase email and password.' },
      { status: 400 }
    );
  }

  const publicClient = getSupabasePublicClient();
  if (!publicClient) {
    return NextResponse.json(
      { error: 'Supabase Auth is not configured. Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY.' },
      { status: 503 }
    );
  }

  const { data, error } = await publicClient.auth.signInWithPassword({ email, password });
  if (error || !data?.session?.access_token) {
    return NextResponse.json(
      { error: error?.message || 'Invalid Supabase email or password.' },
      { status: 401 }
    );
  }

  const token = data.session.access_token;
  const fakeReq = new NextRequest(req.url, {
    headers: { authorization: `Bearer ${token}` },
  });
  const auth = await buildAuthStatus(fakeReq);

  return NextResponse.json({
    token,
    expiresAt: data.session.expires_at
      ? new Date(data.session.expires_at * 1000).toISOString()
      : null,
    auth,
  });
}
