import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  generateTranscriptDocx,
  generateTranscriptSrt,
  generateTranscriptTxt,
} from '@/server/exports.ts';
import { ensureRuntimeReady, formatErrorMessage } from '@/server/runtime.ts';
import { loadStore, makeSafeDownloadName, saveStore } from '@/server/store.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  await ensureRuntimeReady();
  try {
    const { id } = await context.params;
    const store = loadStore();
    const project = store.projects.find((p) => p.id === id);
    if (!project) {
      return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
    }

    const body = (await req.json().catch(() => ({}))) as { format?: string };
    const format = String(body.format || 'txt').toLowerCase();
    if (!['txt', 'srt', 'docx'].includes(format)) {
      return NextResponse.json(
        { error: 'Unsupported transcript format. Use TXT, SRT, or DOCX.' },
        { status: 400 }
      );
    }

    let buffer: Buffer;
    let contentType = 'text/plain; charset=utf-8';
    if (format === 'txt') {
      buffer = Buffer.from(generateTranscriptTxt(project), 'utf8');
    } else if (format === 'srt') {
      buffer = Buffer.from(generateTranscriptSrt(project), 'utf8');
      contentType = 'application/x-subrip; charset=utf-8';
    } else {
      buffer = await generateTranscriptDocx(project);
      contentType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    }

    const safeName = makeSafeDownloadName(`${project.title}-transcript`, format);
    store.downloads.unshift({
      id: crypto.randomUUID(),
      title: `${project.title} Transcript`,
      format: format.toUpperCase(),
      category: 'Transcript',
      sizeBytes: buffer.length,
      url: `/api/projects/${project.id}/export-transcript`,
      downloadedAt: new Date().toISOString(),
    });
    saveStore(store);

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        'Content-Disposition': `attachment; filename="${safeName}"`,
        'Content-Type': contentType,
        'Content-Length': String(buffer.length),
      },
    });
  } catch (err) {
    return NextResponse.json({ error: formatErrorMessage(err) }, { status: 500 });
  }
}
