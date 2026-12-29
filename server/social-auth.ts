import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { NextRequest } from 'next/server';
import {
  getPublicSupabaseConfig,
  getSupabaseAdminClient,
  getSupabasePublicClient,
  getSupabaseStatus,
} from './supabase.ts';

const SOCIAL_DATA_DIR = path.resolve(process.cwd(), 'data', 'social');
const ADMIN_CONFIG_PATH = path.join(SOCIAL_DATA_DIR, 'admin.json');

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const ephemeralSecret = crypto.randomBytes(32).toString('hex');
const revokedTokenIds = new Set<string>();

interface StoredAdminRecord {
  email: string;
  salt: string;
  hash: string;
  createdAt: string;
}

export interface AuthContext {
  authenticated: boolean;
  isAdmin: boolean;
  actor: string | null;
  authMode: 'none' | 'passcode' | 'supabase';
  userId?: string;
}

export interface AuthStatusPayload {
  authenticated: boolean;
  isAdmin: boolean;
  actor: string | null;
  authMode: 'none' | 'passcode' | 'supabase';
  needsAdminSetup: boolean;
  passcodeAuthEnabled: boolean;
  supabaseAuthEnabled: boolean;
  supabaseConfigured: boolean;
}

function getSigningSecret(): string {
  return process.env.SESSION_SECRET?.trim() || ephemeralSecret;
}

function readAdminEmails(): string[] {
  const raw = process.env.SUPABASE_ADMIN_EMAILS?.trim() || '';
  if (!raw) return [];
  return raw
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

function readStoredAdmin(): StoredAdminRecord | null {
  try {
    if (!fs.existsSync(ADMIN_CONFIG_PATH)) return null;
    const raw = fs.readFileSync(ADMIN_CONFIG_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoredAdminRecord>;
    if (
      typeof parsed.email === 'string' &&
      typeof parsed.salt === 'string' &&
      typeof parsed.hash === 'string' &&
      parsed.salt.length >= 16 &&
      parsed.hash.length >= 32
    ) {
      return {
        email: parsed.email,
        salt: parsed.salt,
        hash: parsed.hash,
        createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : '',
      };
    }
    return null;
  } catch {
    return null;
  }
}

function hashPassword(password: string, salt: string): Buffer {
  return crypto.scryptSync(password, salt, 64);
}

function constantTimeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function isPasscodeConfigured(): boolean {
  return Boolean(process.env.ADMIN_PASSCODE?.trim()) || Boolean(readStoredAdmin());
}

export function isSupabaseAuthEnabled(): boolean {
  const pub = getPublicSupabaseConfig();
  return Boolean(pub.url && pub.publishableKey);
}

export function needsAdminSetup(): boolean {
  if (process.env.ADMIN_PASSCODE?.trim()) return false;
  if (readStoredAdmin()) return false;
  if (readAdminEmails().length > 0 && isSupabaseAuthEnabled()) return false;
  return true;
}

export function issueAdminSessionToken(actor: string): { token: string; expiresAt: string } {
  const exp = Date.now() + SESSION_TTL_MS;
  const payload = {
    jti: crypto.randomBytes(12).toString('hex'),
    role: 'admin',
    actor: actor.slice(0, 120),
    exp,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');
  return {
    token: `adm.${encoded}.${sig}`,
    expiresAt: new Date(exp).toISOString(),
  };
}

function verifyAdminSessionToken(token: string): AuthContext | null {
  if (!token.startsWith('adm.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');

  if (!constantTimeStringEqual(sig, expectedSig)) return null;

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      jti?: string;
      role?: string;
      actor?: string;
      exp?: number;
    };
    if (
      payload.role !== 'admin' ||
      typeof payload.exp !== 'number' ||
      Date.now() > payload.exp ||
      typeof payload.jti !== 'string'
    ) {
      return null;
    }
    if (revokedTokenIds.has(payload.jti)) return null;
    return {
      authenticated: true,
      isAdmin: true,
      actor: typeof payload.actor === 'string' ? payload.actor : 'Admin',
      authMode: 'passcode',
    };
  } catch {
    return null;
  }
}

export function revokeAdminSessionToken(token: string): void {
  if (!token.startsWith('adm.')) return;
  const parts = token.split('.');
  if (parts.length !== 3) return;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      jti?: string;
    };
    if (typeof payload.jti === 'string') {
      revokedTokenIds.add(payload.jti);
    }
  } catch {
    // ignore invalid token on logout
  }
}

export function verifyAdminPasscode(inputPasscode: string): { ok: boolean; actor: string | null } {
  const candidate = inputPasscode ?? '';
  if (!candidate) return { ok: false, actor: null };

  const envPasscode = process.env.ADMIN_PASSCODE?.trim();
  if (envPasscode) {
    const a = crypto.createHash('sha256').update(candidate).digest();
    const b = crypto.createHash('sha256').update(envPasscode).digest();
    return crypto.timingSafeEqual(a, b) ? { ok: true, actor: 'Admin' } : { ok: false, actor: null };
  }

  const stored = readStoredAdmin();
  if (!stored) return { ok: false, actor: null };

  const derived = hashPassword(candidate, stored.salt);
  const expected = Buffer.from(stored.hash, 'hex');
  if (derived.length !== expected.length) return { ok: false, actor: null };
  return crypto.timingSafeEqual(derived, expected)
    ? { ok: true, actor: stored.email }
    : { ok: false, actor: null };
}

/**
 * Atomic one-time first-run admin claim when ADMIN_PASSCODE / SUPABASE_ADMIN_EMAILS
 * are not configured. Uses exclusive file creation ('wx') so concurrent calls cannot race.
 */
export function claimInitialAdmin(
  password: string,
  emailRaw?: string
): { ok: true; actor: string } | { ok: false; status: number; error: string } {
  if (process.env.ADMIN_PASSCODE?.trim()) {
    return {
      ok: false,
      status: 409,
      error: 'Admin access is already configured via ADMIN_PASSCODE.',
    };
  }
  if (readStoredAdmin()) {
    return {
      ok: false,
      status: 409,
      error: 'An administrator account has already been set up. Please sign in instead.',
    };
  }
  const cleanPassword = (password || '').trim();
  if (cleanPassword.length < 8) {
    return {
      ok: false,
      status: 400,
      error: 'Admin password must be at least 8 characters long.',
    };
  }
  const cleanEmail = (emailRaw || '').trim().toLowerCase().slice(0, 120) || 'Admin';

  if (!fs.existsSync(SOCIAL_DATA_DIR)) {
    fs.mkdirSync(SOCIAL_DATA_DIR, { recursive: true });
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const hash = hashPassword(cleanPassword, salt).toString('hex');
  const record: StoredAdminRecord = {
    email: cleanEmail,
    salt,
    hash,
    createdAt: new Date().toISOString(),
  };

  try {
    fs.writeFileSync(ADMIN_CONFIG_PATH, JSON.stringify(record, null, 2), {
      encoding: 'utf8',
      flag: 'wx',
      mode: 0o600,
    });
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'EEXIST') {
      return {
        ok: false,
        status: 409,
        error: 'An administrator account has already been set up. Please sign in instead.',
      };
    }
    return {
      ok: false,
      status: 500,
      error: 'Could not save administrator setup on disk.',
    };
  }

  return { ok: true, actor: cleanEmail };
}

export function extractBearerToken(req: NextRequest): string | null {
  const header = req.headers.get('authorization') || '';
  if (!header.toLowerCase().startsWith('bearer ')) return null;
  const token = header.slice(7).trim();
  return token || null;
}

async function isSupabaseUserAdmin(userId: string, email: string | null, appRole?: unknown): Promise<boolean> {
  if (appRole === 'admin') return true;

  const cleanEmail = (email || '').trim().toLowerCase();
  if (cleanEmail && readAdminEmails().includes(cleanEmail)) {
    return true;
  }

  const adminClient = getSupabaseAdminClient();
  if (!adminClient) return false;

  try {
    const byId = await adminClient
      .from('app_admins')
      .select('id')
      .eq('user_id', userId)
      .limit(1);
    if (!byId.error && Array.isArray(byId.data) && byId.data.length > 0) {
      return true;
    }
    if (cleanEmail) {
      const byEmail = await adminClient
        .from('app_admins')
        .select('id')
        .ilike('email', cleanEmail)
        .limit(1);
      if (!byEmail.error && Array.isArray(byEmail.data) && byEmail.data.length > 0) {
        return true;
      }
    }
  } catch {
    // app_admins table may not exist yet before schema SQL is run
  }
  return false;
}

export async function resolveAuthContext(req: NextRequest): Promise<AuthContext> {
  const token = extractBearerToken(req);
  if (!token) {
    return { authenticated: false, isAdmin: false, actor: null, authMode: 'none' };
  }

  const adminSession = verifyAdminSessionToken(token);
  if (adminSession) {
    return adminSession;
  }

  const verifier = getSupabaseAdminClient() || getSupabasePublicClient();
  if (!verifier) {
    return { authenticated: false, isAdmin: false, actor: null, authMode: 'none' };
  }

  try {
    const { data, error } = await verifier.auth.getUser(token);
    if (error || !data?.user) {
      return { authenticated: false, isAdmin: false, actor: null, authMode: 'none' };
    }
    const user = data.user;
    const isAdmin = await isSupabaseUserAdmin(
      user.id,
      user.email ?? null,
      user.app_metadata?.role
    );
    return {
      authenticated: true,
      isAdmin,
      actor: user.email || user.id,
      authMode: 'supabase',
      userId: user.id,
    };
  } catch {
    return { authenticated: false, isAdmin: false, actor: null, authMode: 'none' };
  }
}

export async function requireTemplateAdmin(
  req: NextRequest
): Promise<
  | { ok: true; actor: string; authMode: 'passcode' | 'supabase' }
  | { ok: false; status: 401 | 403; error: string }
> {
  const ctx = await resolveAuthContext(req);
  if (!ctx.authenticated) {
    return {
      ok: false,
      status: 401,
      error: 'Administrator sign-in is required to upload, edit, replace, or delete shared templates.',
    };
  }
  if (!ctx.isAdmin) {
    return {
      ok: false,
      status: 403,
      error: 'Only authorized administrators can modify the shared template library.',
    };
  }
  return {
    ok: true,
    actor: ctx.actor || 'Admin',
    authMode: ctx.authMode === 'supabase' ? 'supabase' : 'passcode',
  };
}

export async function buildAuthStatus(req: NextRequest): Promise<AuthStatusPayload> {
  const ctx = await resolveAuthContext(req);
  const sb = getSupabaseStatus();
  return {
    authenticated: ctx.authenticated,
    isAdmin: ctx.isAdmin,
    actor: ctx.actor,
    authMode: ctx.authMode,
    needsAdminSetup: needsAdminSetup(),
    passcodeAuthEnabled: isPasscodeConfigured(),
    supabaseAuthEnabled: isSupabaseAuthEnabled(),
    supabaseConfigured: sb.configured,
  };
}
