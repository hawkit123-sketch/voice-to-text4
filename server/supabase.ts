import { createClient, type SupabaseClient } from '@supabase/supabase-js';
export { withSupabase } from '@supabase/server';

function readSupabaseUrl(): string | null {
  const url =
    process.env.SUPABASE_URL?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
    '';
  return url ? url : null;
}

function readSupabasePublishableKey(): string | null {
  const key =
    process.env.SUPABASE_PUBLISHABLE_KEY?.trim() ||
    process.env.SUPABASE_ANON_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    '';
  return key ? key : null;
}

function readSupabaseSecretKey(): string | null {
  const key =
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    '';
  return key ? key : null;
}

export function getSupabaseStatus(): {
  configured: boolean;
  hasUrl: boolean;
  hasPublishableKey: boolean;
  hasSecretKey: boolean;
  hasJwksUrl: boolean;
} {
  const hasUrl = Boolean(readSupabaseUrl());
  const hasPublishableKey = Boolean(readSupabasePublishableKey());
  const hasSecretKey = Boolean(readSupabaseSecretKey());
  const hasJwksUrl = Boolean(process.env.SUPABASE_JWKS_URL?.trim());

  return {
    configured: hasUrl && (hasSecretKey || hasPublishableKey),
    hasUrl,
    hasPublishableKey,
    hasSecretKey,
    hasJwksUrl,
  };
}

/**
 * Returns only non-secret public Supabase config (URL + anon/publishable key).
 * Never returns SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY.
 */
export function getPublicSupabaseConfig(): {
  url: string | null;
  publishableKey: string | null;
} {
  return {
    url: readSupabaseUrl(),
    publishableKey: readSupabasePublishableKey(),
  };
}

let cachedAdminClient: SupabaseClient | null = null;
let cachedAdminSignature = '';

/**
 * Returns a server-side privileged Supabase client configured from process.env.
 * Keep SUPABASE_SECRET_KEY / SUPABASE_SERVICE_ROLE_KEY strictly on the server.
 */
export function getSupabaseAdminClient(): SupabaseClient | null {
  const url = readSupabaseUrl();
  const secretKey = readSupabaseSecretKey();
  if (!url || !secretKey) {
    return null;
  }
  const sig = `${url}|${secretKey.slice(0, 8)}:${secretKey.length}`;
  if (!cachedAdminClient || cachedAdminSignature !== sig) {
    cachedAdminClient = createClient(url, secretKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
    cachedAdminSignature = sig;
  }
  return cachedAdminClient;
}

/**
 * Returns a Supabase client using only the publishable/anon key (respects RLS).
 * Optionally attaches a verified user's Bearer JWT so queries run under that user's role.
 */
export function getSupabasePublicClient(accessToken?: string): SupabaseClient | null {
  const url = readSupabaseUrl();
  const publishableKey = readSupabasePublishableKey();
  if (!url || !publishableKey) {
    return null;
  }
  return createClient(url, publishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    global: accessToken
      ? {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        }
      : undefined,
  });
}
