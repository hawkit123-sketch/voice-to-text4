import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { NextRequest, NextResponse } from 'next/server';
import {
  ensureSocialReady,
  loadSocialStore,
  resolveSafeSocialPath,
  restoreSocialMediaFromStorage,
  saveSocialStore,
} from '@/server/social-store.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function safeDownloadFilename(raw: string, ext: string): string {
  const base = raw
    .replace(/[^a-zA-Z0-9._\-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
  return `${base || 'social-mockup'}${ext}`;
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ category: string; filename: string }> }
) {
  await ensureSocialReady();
  const { category, filename } = await context.params;
  if (category !== 'templates' && category !== 'generated') {
    return NextResponse.json({ error: 'Invalid media category.' }, { status: 400 });
  }

  const filePath = resolveSafeSocialPath(category, filename);
  if (!filePath) {
    return NextResponse.json({ error: 'Invalid filename.' }, { status: 400 });
  }

  if (!fs.existsSync(filePath)) {
    let storagePathOverride: string | undefined;
    if (category === 'templates') {
      const store = loadSocialStore();
      const matched = store.templates.find((t) => t.filename === filename);
      storagePathOverride = matched?.storagePath;
    }
    const restored = await restoreSocialMediaFromStorage(category, filename, storagePathOverride);
    if (!restored || !fs.existsSync(filePath)) {
      return NextResponse.json({ error: 'Image file not found.' }, { status: 404 });
    }
  }

  const data = fs.readFileSync(filePath);
  const ext = path.extname(filename).toLowerCase();
  const mime = ext === '.png' ? 'image/png' : 'image/jpeg';
  const format: 'png' | 'jpg' = ext === '.png' ? 'png' : 'jpg';
  const isDownload = req.nextUrl.searchParams.get('download') === '1';

  const headers = new Headers();
  headers.set('Content-Type', mime);
  headers.set('Content-Length', String(data.length));
  headers.set('X-Content-Type-Options', 'nosniff');

  if (isDownload) {
    const store = loadSocialStore();
    let label = filename;
    if (category === 'generated') {
      const gen = store.generations.find(
        (g) => g.pngFilename === filename || g.jpgFilename === filename
      );
      if (gen) {
        label = safeDownloadFilename(
          `${gen.platform}-${gen.username}-mockup`,
          format === 'png' ? '.png' : '.jpg'
        );
        store.downloads.unshift({
          id: crypto.randomUUID(),
          generationId: gen.id,
          platform: gen.platform,
          handle: gen.handle,
          templateTitle: gen.templateTitle,
          format,
          filename: label,
          sizeBytes: data.length,
          downloadUrl: `/api/social/media/generated/${filename}?download=1`,
          downloadedAt: new Date().toISOString(),
        });
        if (store.downloads.length > 250) {
          store.downloads = store.downloads.slice(0, 250);
        }
        saveSocialStore(store);
      }
    }
    headers.set('Content-Disposition', `attachment; filename="${label}"`);
    headers.set('Cache-Control', 'no-store');
  } else {
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  }

  return new NextResponse(new Uint8Array(data), { status: 200, headers });
}
