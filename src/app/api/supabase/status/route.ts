import { NextResponse } from 'next/server';
import { ensureRuntimeReady } from '@/server/runtime.ts';
import { probeSupabaseResources, readSupabaseSchemaSql } from '@/server/supabase-store.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  await ensureRuntimeReady();
  const status = await probeSupabaseResources();
  return NextResponse.json({
    ...status,
    schemaSql: status.schemaReady ? undefined : readSupabaseSchemaSql(),
  });
}
