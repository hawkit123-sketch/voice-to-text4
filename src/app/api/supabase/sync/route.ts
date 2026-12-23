import { NextResponse } from 'next/server';
import { ensureRuntimeReady, getCapabilities } from '@/server/runtime.ts';
import { buildWorkspaceResponse, loadStore, saveStore } from '@/server/store.ts';
import {
  hydrateFromSupabase,
  probeSupabaseResources,
  pushFullStoreToSupabase,
  readSupabaseSchemaSql,
} from '@/server/supabase-store.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST() {
  await ensureRuntimeReady();
  const local = loadStore();
  const status = await probeSupabaseResources();
  if (!status.schemaReady) {
    return NextResponse.json({
      ...status,
      schemaSql: readSupabaseSchemaSql(),
    });
  }
  const { mergedStore } = await hydrateFromSupabase(local);
  saveStore(mergedStore, true);
  const finalStatus = await pushFullStoreToSupabase(mergedStore);
  const capabilities = await getCapabilities();
  return NextResponse.json({
    ...finalStatus,
    workspace: buildWorkspaceResponse(mergedStore, capabilities),
  });
}
