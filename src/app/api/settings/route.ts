import { NextRequest, NextResponse } from 'next/server';
import { ensureRuntimeReady, getCapabilities } from '@/server/runtime.ts';
import { buildWorkspaceResponse, loadStore, saveStore } from '@/server/store.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  await ensureRuntimeReady();
  const store = loadStore();
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;

  if (body.defaultFormat === 'mp3' || body.defaultFormat === 'wav') {
    store.settings.defaultFormat = body.defaultFormat;
  }
  if ([24000, 44100, 48000].includes(Number(body.defaultSampleRate))) {
    store.settings.defaultSampleRate = Number(body.defaultSampleRate) as 24000 | 44100 | 48000;
  }
  if (typeof body.defaultVoice === 'string' && body.defaultVoice.trim()) {
    store.settings.defaultVoice = body.defaultVoice.trim().slice(0, 40);
  }
  if (typeof body.defaultLanguage === 'string' && body.defaultLanguage.trim()) {
    store.settings.defaultLanguage = body.defaultLanguage.trim().slice(0, 20);
  }
  if (typeof body.defaultStyle === 'string' && body.defaultStyle.trim()) {
    store.settings.defaultStyle = body.defaultStyle.trim().slice(0, 40);
  }
  if (typeof body.preserveOriginalWords === 'boolean') {
    store.settings.preserveOriginalWords = body.preserveOriginalWords;
  }
  if (typeof body.permissionNoticeAcknowledged === 'boolean') {
    store.settings.permissionNoticeAcknowledged = body.permissionNoticeAcknowledged;
  }
  saveStore(store);
  const capabilities = await getCapabilities();
  return NextResponse.json(buildWorkspaceResponse(store, capabilities));
}
