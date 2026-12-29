import crypto from 'crypto';
import sharp from 'sharp';
import { NextRequest, NextResponse } from 'next/server';
import {
  deleteTemplatePermanently,
  detectImageMimeFromBytes,
  ensureSocialDirs,
  ensureSocialReady,
  getSocialDbStatus,
  loadSocialStore,
  saveSocialStore,
  updateTemplatePermanently,
} from '@/server/social-store.ts';
import { isGeminiConfigured } from '@/server/gemini.ts';
import { sanitizeDetectedProfileRegions } from '@/server/social-editor.ts';
import {
  SOCIAL_PLATFORMS,
  type DetectedProfileRegions,
  type SocialPlatform,
} from '@/src/types/social.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_FILE_BYTES = 15 * 1024 * 1024;
const PLATFORM_SET = new Set<string>(SOCIAL_PLATFORMS);

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  await ensureSocialReady(true);
  ensureSocialDirs();
  const { id } = await context.params;

  const store = loadSocialStore();
  const idx = store.templates.findIndex((t) => t.id === id);
  if (idx === -1) {
    return NextResponse.json({ error: 'Template not found.' }, { status: 404 });
  }
  const tpl = store.templates[idx];

  const patch: {
    title?: string;
    platform?: SocialPlatform;
    cachedRegions?: DetectedProfileRegions | null;
  } = {};
  let replacement:
    | {
        filename: string;
        originalFilename: string;
        mimeType: 'image/png' | 'image/jpeg';
        buffer: Buffer;
        width: number;
        height: number;
      }
    | undefined;

  const contentType = req.headers.get('content-type') || '';

  if (contentType.includes('multipart/form-data')) {
    const formData = await req.formData();
    const rawTitle = formData.get('title');
    const rawPlatform = formData.get('platform');
    const file = formData.get('file');

    if (typeof rawTitle === 'string' && rawTitle.trim()) {
      patch.title = rawTitle.trim().slice(0, 120);
    }
    if (typeof rawPlatform === 'string' && PLATFORM_SET.has(rawPlatform)) {
      patch.platform = rawPlatform as SocialPlatform;
      if (patch.platform !== tpl.platform) {
        patch.cachedRegions = null;
      }
    }

    if (file instanceof File && file.size > 0) {
      if (file.size > MAX_FILE_BYTES) {
        return NextResponse.json(
          { error: 'Replacement image exceeds 15 MB limit.' },
          { status: 400 }
        );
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
        return NextResponse.json(
          { error: 'Replacement image could not be decoded.' },
          { status: 400 }
        );
      }
      const ext = mime === 'image/png' ? '.png' : '.jpg';
      replacement = {
        filename: `tpl-${tpl.id.slice(0, 8)}-${crypto.randomBytes(2).toString('hex')}${ext}`,
        originalFilename: file.name,
        mimeType: mime,
        buffer: buf,
        width,
        height,
      };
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
      patch.title = body.title.trim().slice(0, 120);
    }
    if (typeof body.platform === 'string' && PLATFORM_SET.has(body.platform)) {
      const nextPlatform = body.platform as SocialPlatform;
      patch.platform = nextPlatform;
      if (nextPlatform !== tpl.platform) {
        patch.cachedRegions = null;
      }
    }
    if (body.clearCachedRegions === true) {
      patch.cachedRegions = null;
    } else if (body.cachedRegions !== undefined) {
      const sanitized = sanitizeDetectedProfileRegions(body.cachedRegions);
      if (!sanitized) {
        return NextResponse.json(
          { error: 'Username placement box coordinates are invalid.' },
          { status: 400 }
        );
      }
      patch.cachedRegions = sanitized;
    }
  }

  try {
    const updated = await updateTemplatePermanently({
      id: tpl.id,
      current: tpl,
      patch,
      replacement,
    });
    store.templates[idx] = updated;
    saveSocialStore(store, true);

    const dbStatus = await getSocialDbStatus(false);
    return NextResponse.json({
      template: updated,
      workspace: {
        templates: store.templates,
        generations: store.generations,
        downloads: store.downloads,
        dbStatus,
        geminiConfigured: isGeminiConfigured(),
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not update template.' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  await ensureSocialReady(true);
  const { id } = await context.params;
  const store = loadSocialStore();
  const idx = store.templates.findIndex((t) => t.id === id);
  if (idx === -1) {
    return NextResponse.json({ error: 'Template not found.' }, { status: 404 });
  }

  const target = store.templates[idx];
  try {
    await deleteTemplatePermanently(target);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not delete template.' },
      { status: 500 }
    );
  }

  store.templates.splice(idx, 1);
  saveSocialStore(store, true);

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
