import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { NextRequest, NextResponse } from 'next/server';
import {
  SOCIAL_TEMPLATES_DIR,
  deleteSocialRowInSupabase,
  detectImageMimeFromBytes,
  ensureSocialDirs,
  ensureSocialReady,
  getSocialDbStatus,
  loadSocialStore,
  removeSocialFile,
  saveSocialStore,
  uploadSocialMediaToStorage,
} from '@/server/social-store.ts';
import { isGeminiConfigured } from '@/server/gemini.ts';
import { sanitizeDetectedProfileRegions } from '@/server/social-editor.ts';
import { SOCIAL_PLATFORMS, type SocialPlatform } from '@/src/types/social.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_FILE_BYTES = 15 * 1024 * 1024;
const PLATFORM_SET = new Set<string>(SOCIAL_PLATFORMS);

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  await ensureSocialReady();
  ensureSocialDirs();
  const { id } = await context.params;

  const store = loadSocialStore();
  const tpl = store.templates.find((t) => t.id === id);
  if (!tpl) {
    return NextResponse.json({ error: 'Template not found.' }, { status: 404 });
  }

  const contentType = req.headers.get('content-type') || '';

  if (contentType.includes('multipart/form-data')) {
    const formData = await req.formData();
    const rawTitle = formData.get('title');
    const rawPlatform = formData.get('platform');
    const file = formData.get('file');

    if (typeof rawTitle === 'string' && rawTitle.trim()) {
      tpl.title = rawTitle.trim().slice(0, 120);
    }
    if (typeof rawPlatform === 'string' && PLATFORM_SET.has(rawPlatform)) {
      tpl.platform = rawPlatform as SocialPlatform;
    }

    if (file instanceof File && file.size > 0) {
      if (file.size > MAX_FILE_BYTES) {
        return NextResponse.json({ error: 'Replacement image exceeds 15 MB limit.' }, { status: 400 });
      }
      const buf = Buffer.from(await file.arrayBuffer());
      const mime = detectImageMimeFromBytes(buf);
      if (!mime) {
        return NextResponse.json(
          { error: 'Only real PNG, JPG, and JPEG images are supported.' },
          { status: 400 }
        );
      }
      let width = 0;
      let height = 0;
      try {
        const meta = await sharp(buf).rotate().metadata();
        width = meta.width || 0;
        height = meta.height || 0;
      } catch {
        return NextResponse.json({ error: 'Replacement image could not be decoded.' }, { status: 400 });
      }

      const oldFilename = tpl.filename;
      const ext = mime === 'image/png' ? '.png' : '.jpg';
      const newFilename = `tpl-${tpl.id.slice(0, 8)}-${crypto.randomBytes(2).toString('hex')}${ext}`;
      const newPath = path.join(SOCIAL_TEMPLATES_DIR, newFilename);

      fs.writeFileSync(newPath, buf);
      uploadSocialMediaToStorage('templates', newFilename, newPath, mime);
      removeSocialFile('templates', oldFilename);

      tpl.filename = newFilename;
      tpl.originalFilename = file.name;
      tpl.mimeType = mime;
      tpl.sizeBytes = buf.length;
      tpl.width = width;
      tpl.height = height;
      tpl.url = `/api/social/media/templates/${newFilename}`;
      delete tpl.cachedRegions;
    }
  } else {
    let body: {
      title?: unknown;
      platform?: unknown;
      cachedRegions?: unknown;
      clearCachedRegions?: unknown;
    };
    try {
      body = (await req.json()) as {
        title?: unknown;
        platform?: unknown;
        cachedRegions?: unknown;
        clearCachedRegions?: unknown;
      };
    } catch {
      return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
    }
    if (typeof body.title === 'string' && body.title.trim()) {
      tpl.title = body.title.trim().slice(0, 120);
    }
    if (typeof body.platform === 'string' && PLATFORM_SET.has(body.platform)) {
      const nextPlatform = body.platform as SocialPlatform;
      if (nextPlatform !== tpl.platform) {
        tpl.platform = nextPlatform;
        delete tpl.cachedRegions;
      }
    }
    if (body.clearCachedRegions === true) {
      delete tpl.cachedRegions;
    } else if (body.cachedRegions !== undefined) {
      const sanitized = sanitizeDetectedProfileRegions(body.cachedRegions);
      if (!sanitized) {
        return NextResponse.json(
          { error: 'Username placement box coordinates are invalid.' },
          { status: 400 }
        );
      }
      tpl.cachedRegions = sanitized;
    }
  }

  tpl.updatedAt = new Date().toISOString();
  saveSocialStore(store);

  const dbStatus = await getSocialDbStatus(false);
  return NextResponse.json({
    template: tpl,
    workspace: {
      templates: store.templates,
      generations: store.generations,
      downloads: store.downloads,
      dbStatus,
      geminiConfigured: isGeminiConfigured(),
    },
  });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  await ensureSocialReady();
  const { id } = await context.params;
  const store = loadSocialStore();
  const idx = store.templates.findIndex((t) => t.id === id);
  if (idx === -1) {
    return NextResponse.json({ error: 'Template not found.' }, { status: 404 });
  }

  const [removed] = store.templates.splice(idx, 1);
  removeSocialFile('templates', removed.filename);
  deleteSocialRowInSupabase('social_templates', removed.id);
  saveSocialStore(store);

  const dbStatus = await getSocialDbStatus(false);
  return NextResponse.json({
    ok: true,
    workspace: {
      templates: store.templates,
      generations: store.generations,
      downloads: store.downloads,
      dbStatus,
      geminiConfigured: isGeminiConfigured(),
    },
  });
}
