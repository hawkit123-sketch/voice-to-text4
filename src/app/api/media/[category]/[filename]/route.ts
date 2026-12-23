import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { NextRequest, NextResponse } from 'next/server';
import { ensureRuntimeReady, getMimeForFilename } from '@/server/runtime.ts';
import {
  loadStore,
  makeSafeDownloadName,
  resolveSafeDataPath,
  saveStore,
} from '@/server/store.ts';
import { downloadMediaFromSupabaseStorage } from '@/server/supabase-store.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ category: string; filename: string }> }
) {
  await ensureRuntimeReady();
  const { category: rawCategory, filename } = await context.params;
  const category =
    rawCategory === 'uploads' ? 'uploads' : rawCategory === 'processed' ? 'processed' : null;
  if (!category) {
    return NextResponse.json({ error: 'Invalid media category.' }, { status: 400 });
  }

  const filePath = resolveSafeDataPath(category, filename);
  if (!filePath) {
    return NextResponse.json({ error: 'Media file not found.' }, { status: 404 });
  }
  if (!fs.existsSync(filePath)) {
    const restored = await downloadMediaFromSupabaseStorage(category, filename, filePath);
    if (!restored || !fs.existsSync(filePath)) {
      return NextResponse.json({ error: 'Media file not found.' }, { status: 404 });
    }
  }

  const stat = fs.statSync(filePath);
  const mimeType = getMimeForFilename(filename);
  const isDownload = req.nextUrl.searchParams.get('download') === '1';

  if (isDownload) {
    const ext = path.extname(filename).replace('.', '') || 'wav';
    const requestedName =
      req.nextUrl.searchParams.get('name') || path.basename(filename, path.extname(filename));
    const safeName = makeSafeDownloadName(requestedName, ext);
    const kind = req.nextUrl.searchParams.get('kind') || 'Audio';

    const store = loadStore();
    store.downloads.unshift({
      id: crypto.randomUUID(),
      title: requestedName.slice(0, 120),
      format: ext.toUpperCase(),
      category: kind.slice(0, 60),
      sizeBytes: stat.size,
      url: `/api/media/${category}/${filename}`,
      downloadedAt: new Date().toISOString(),
    });
    if (store.downloads.length > 200) {
      store.downloads = store.downloads.slice(0, 200);
    }
    saveStore(store);

    const stream = Readable.toWeb(fs.createReadStream(filePath)) as ReadableStream;
    return new NextResponse(stream, {
      status: 200,
      headers: {
        'Content-Disposition': `attachment; filename="${safeName}"`,
        'Content-Type': mimeType,
        'Content-Length': String(stat.size),
      },
    });
  }

  const range = req.headers.get('range');
  if (range) {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
    if (
      Number.isNaN(start) ||
      Number.isNaN(end) ||
      start >= stat.size ||
      end >= stat.size ||
      start > end
    ) {
      return new NextResponse(null, {
        status: 416,
        headers: { 'Content-Range': `bytes */${stat.size}` },
      });
    }
    const stream = Readable.toWeb(fs.createReadStream(filePath, { start, end })) as ReadableStream;
    return new NextResponse(stream, {
      status: 206,
      headers: {
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(end - start + 1),
        'Content-Type': mimeType,
      },
    });
  }

  const stream = Readable.toWeb(fs.createReadStream(filePath)) as ReadableStream;
  return new NextResponse(stream, {
    status: 200,
    headers: {
      'Accept-Ranges': 'bytes',
      'Content-Length': String(stat.size),
      'Content-Type': mimeType,
    },
  });
}
