import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  ensureSocialReady,
  loadSocialStore,
  saveSocialStore,
} from '@/server/social-store.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Tiny non-blocking endpoint to record instant client-side Blob downloads
 * without re-fetching the full image file.
 */
export async function POST(req: NextRequest) {
  await ensureSocialReady();
  let body: { generationId?: string; format?: 'png' | 'jpg'; filename?: string; sizeBytes?: number };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON.' }, { status: 400 });
  }

  if (!body.generationId || (body.format !== 'png' && body.format !== 'jpg')) {
    return NextResponse.json({ error: 'Missing generationId or format.' }, { status: 400 });
  }

  const store = loadSocialStore();
  const gen = store.generations.find((g) => g.id === body.generationId);
  if (!gen) {
    return NextResponse.json({ ok: true, skipped: true });
  }

  const filename = body.format === 'png' ? gen.pngFilename : gen.jpgFilename;
  const entry = {
    id: crypto.randomUUID(),
    generationId: gen.id,
    platform: gen.platform,
    handle: gen.handle,
    templateTitle: gen.templateTitle,
    format: body.format,
    filename: (body.filename || `${gen.platform}-${gen.username}-mockup.${body.format}`).slice(0, 80),
    sizeBytes: Math.max(0, Math.round(Number(body.sizeBytes) || (body.format === 'png' ? gen.pngSizeBytes : gen.jpgSizeBytes))),
    downloadUrl: `/api/social/media/generated/${filename}?download=1`,
    downloadedAt: new Date().toISOString(),
  };

  store.downloads.unshift(entry);
  saveSocialStore(store);

  return NextResponse.json({ entry });
}
