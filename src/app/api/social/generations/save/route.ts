import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { NextRequest, NextResponse } from 'next/server';
import {
  SOCIAL_GENERATED_DIR,
  detectImageMimeFromBytes,
  ensureSocialDirs,
  ensureSocialReady,
  loadSocialStore,
  saveSocialStore,
  uploadSocialMediaToStorage,
} from '@/server/social-store.ts';
import { sanitizeDetectedProfileRegions } from '@/server/social-editor.ts';
import { parseSocialUrl } from '@/src/lib/social-url.ts';
import { isTikTokFollowingMode, stripAtPrefix } from '@/src/lib/tiktok-edit.ts';
import type { GeneratedScreenshot } from '@/src/types/social.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BLOB_BYTES = 20 * 1024 * 1024;

/**
 * Lightweight background persistence route for screenshots already rendered
 * directly in the browser Canvas (zero Sharp or Gemini API overhead).
 */
export async function POST(req: NextRequest) {
  await ensureSocialReady();
  ensureSocialDirs();

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json({ error: 'Invalid form data.' }, { status: 400 });
  }

  const pngFile = formData.get('png');
  const jpgFile = formData.get('jpg');
  const metaRaw = formData.get('metadata');

  if (!(pngFile instanceof File) || !(jpgFile instanceof File) || typeof metaRaw !== 'string') {
    return NextResponse.json(
      { error: 'Expected png, jpg, and metadata fields.' },
      { status: 400 }
    );
  }
  if (pngFile.size === 0 || jpgFile.size === 0 || pngFile.size > MAX_BLOB_BYTES || jpgFile.size > MAX_BLOB_BYTES) {
    return NextResponse.json({ error: 'Invalid generated image size.' }, { status: 400 });
  }

  let meta: {
    sourceUrl?: string;
    templateId?: string;
    displayNameUsed?: string;
    width?: number;
    height?: number;
    processingMs?: number;
    includeDisclosureBar?: boolean;
    regions?: unknown;
  };
  try {
    meta = JSON.parse(metaRaw);
  } catch {
    return NextResponse.json({ error: 'Invalid metadata JSON.' }, { status: 400 });
  }

  const parsed = parseSocialUrl(meta.sourceUrl || '');
  if (!parsed.valid || !parsed.platform || !parsed.username || !parsed.handle) {
    return NextResponse.json({ error: 'Unsupported social media URL.' }, { status: 400 });
  }

  const [pngBuf, jpgBuf] = await Promise.all([
    pngFile.arrayBuffer().then((b) => Buffer.from(b)),
    jpgFile.arrayBuffer().then((b) => Buffer.from(b)),
  ]);

  if (detectImageMimeFromBytes(pngBuf) !== 'image/png' || detectImageMimeFromBytes(jpgBuf) !== 'image/jpeg') {
    return NextResponse.json({ error: 'Image bytes do not match PNG/JPEG format.' }, { status: 400 });
  }

  const store = loadSocialStore();
  const tpl = store.templates.find((t) => t.id === meta.templateId);
  const cleanRegions = sanitizeDetectedProfileRegions(meta.regions || tpl?.cachedRegions);
  if (!cleanRegions) {
    return NextResponse.json({ error: 'Missing valid text regions.' }, { status: 400 });
  }

  const id = crypto.randomUUID();
  const shortId = id.slice(0, 8);
  const pngFilename = `gen-${shortId}.png`;
  const jpgFilename = `gen-${shortId}.jpg`;
  const pngPath = path.join(SOCIAL_GENERATED_DIR, pngFilename);
  const jpgPath = path.join(SOCIAL_GENERATED_DIR, jpgFilename);

  await Promise.all([
    fs.promises.writeFile(pngPath, pngBuf),
    fs.promises.writeFile(jpgPath, jpgBuf),
  ]);

  uploadSocialMediaToStorage('generated', pngFilename, pngPath, 'image/png');
  uploadSocialMediaToStorage('generated', jpgFilename, jpgPath, 'image/jpeg');

  const isFollowingMode = isTikTokFollowingMode(cleanRegions, tpl?.platform || parsed.platform);
  const resolvedDisplayName =
    typeof meta.displayNameUsed === 'string' && meta.displayNameUsed.trim()
      ? isFollowingMode
        ? stripAtPrefix(meta.displayNameUsed.slice(0, 80))
        : meta.displayNameUsed.trim().slice(0, 80)
      : isFollowingMode
        ? stripAtPrefix(parsed.username)
        : parsed.displayName;

  const generation: GeneratedScreenshot = {
    id,
    sourceUrl: parsed.normalizedUrl,
    platform: parsed.platform,
    username: parsed.username,
    handle: parsed.handle,
    displayNameUsed: resolvedDisplayName,
    templateId: tpl?.id || String(meta.templateId || ''),
    templateTitle: tpl?.title || parsed.platform,
    pngFilename,
    jpgFilename,
    pngUrl: `/api/social/media/generated/${pngFilename}`,
    jpgUrl: `/api/social/media/generated/${jpgFilename}`,
    pngSizeBytes: pngBuf.length,
    jpgSizeBytes: jpgBuf.length,
    width: Math.max(1, Math.round(Number(meta.width) || tpl?.width || 1080)),
    height: Math.max(1, Math.round(Number(meta.height) || tpl?.height || 1080)),
    processingMs: Math.max(1, Math.round(Number(meta.processingMs) || 1)),
    includeDisclosureBar: meta.includeDisclosureBar !== false,
    regions: cleanRegions,
    engine: 'manual-region-sharp',
    createdAt: new Date().toISOString(),
  };

  store.generations.unshift(generation);
  saveSocialStore(store);

  return NextResponse.json({ generation });
}
