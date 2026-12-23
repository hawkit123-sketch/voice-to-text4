import { createClient, type SupabaseClient } from '@supabase/supabase-js';
export { withSupabase } from '@supabase/server';

export function getSupabaseStatus(): {
  configured: boolean;
  hasUrl: boolean;
  hasPublishableKey: boolean;
  hasSecretKey: boolean;
  hasJwksUrl: boolean;
} {
  const hasUrl = Boolean(process.env.SUPABASE_URL?.trim());
  const hasPublishableKey = Boolean(process.env.SUPABASE_PUBLISHABLE_KEY?.trim());
  const hasSecretKey = Boolean(process.env.SUPABASE_SECRET_KEY?.trim());
  const hasJwksUrl = Boolean(process.env.SUPABASE_JWKS_URL?.trim());

  return {
    configured: hasUrl && (hasSecretKey || hasPublishableKey),
    hasUrl,
    hasPublishableKey,
    hasSecretKey,
    hasJwksUrl,
  };
}

let cachedAdminClient: SupabaseClient | null = null;

/**
 * Returns a server-side Supabase client configured from process.env.
 * Keep SUPABASE_SECRET_KEY exclusively on the server (never expose to client bundles).
 */
export function getSupabaseAdminClient(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL?.trim();
  const secretKey = process.env.SUPABASE_SECRET_KEY?.trim();
  if (!url || !secretKey) {
    return null;
  }
  if (!cachedAdminClient) {
    cachedAdminClient = createClient(url, secretKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }
  return cachedAdminClient;
}
