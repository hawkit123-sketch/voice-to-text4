import crypto from 'crypto';
import sharp from 'sharp';
import { NextRequest, NextResponse } from 'next/server';
import {
  SOCIAL_TEMPLATE_BUCKET,
  detectImageMimeFromBytes,
  ensureSocialDirs,
  ensureSocialReady,
  getSocialDbStatus,
  loadSocialStore,
  saveSocialStore,
  saveTemplatePermanently,
} from '@/server/social-store.ts';
import { isGeminiConfigured } from '@/server/gemini.ts';
import {
  SOCIAL_PLATFORMS,
  type ScreenshotTemplate,
  type SocialPlatform,
} from '@/src/types/social.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_FILE_BYTES = 15 * 1024 * 1024; // 15 MB per screenshot
const PLATFORM_SET = new Set<string>(SOCIAL_PLATFORMS);

function cleanTitle(raw: string, fallbackFilename: string): string {
  const cleaned = (raw || '').trim();
  if (cleaned) return cleaned.slice(0, 120);
  return (
    fallbackFilename
      .replace(/\.[^.]+$/, '')
      .replace(/[_\-]+/g, ' ')
      .trim()
      .slice(0, 120) || 'Untitled Template'
  );
}

export async function POST(req: NextRequest) {
  await ensureSocialReady(true);
  ensureSocialDirs();

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json(
      { error: 'Expected multipart form data containing screenshot image files.' },
      { status: 400 }
    );
  }

  const files = formData.getAll('files').filter((f): f is File => f instanceof File);
  const singleFile = formData.get('file');
  if (files.length === 0 && singleFile instanceof File) {
    files.push(singleFile);
  }

  if (files.length === 0) {
    return NextResponse.json(
      { error: 'Please select at least one PNG, JPG, or JPEG screenshot to upload.' },
      { status: 400 }
    );
  }
  if (files.length > 20) {
    return NextResponse.json(
      { error: 'Please upload up to 20 templates at a time.' },
      { status: 400 }
    );
  }

  const titlesRaw = formData.getAll('titles').map((v) => String(v ?? ''));
  const platformsRaw = formData.getAll('platforms').map((v) => String(v ?? ''));
  const fallbackTitle = String(formData.get('title') ?? '');
  const fallbackPlatform = String(formData.get('platform') ?? 'Other');

  const store = loadSocialStore();
  const created: ScreenshotTemplate[] = [];
  const errors: string[] = [];
  let savedToSupabaseStorage = false;
  let savedToSupabaseDb = false;

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    if (file.size === 0) {
      errors.push(`${file.name}: file is empty.`);
      continue;
    }
    if (file.size > MAX_FILE_BYTES) {
      errors.push(`${file.name}: exceeds 15 MB limit.`);
      continue;
    }

    const buf = Buffer.from(await file.arrayBuffer());
    const detectedMime = detectImageMimeFromBytes(buf);
    if (!detectedMime) {
      errors.push(`${file.name}: only real PNG, JPG, and JPEG images are supported.`);
      continue;
    }

    let width = 0;
    let height = 0;
    try {
      const meta = await sharp(buf).rotate().metadata();
      width = meta.width || 0;
      height = meta.height || 0;
      if (width < 60 || height < 60) {
        errors.push(`${file.name}: image dimensions are too small (minimum 60x60px).`);
        continue;
      }
    } catch {
      errors.push(`${file.name}: image could not be decoded.`);
      continue;
    }

    const ext = detectedMime === 'image/png' ? '.png' : '.jpg';
    const id = crypto.randomUUID();
    const filename = `tpl-${id.slice(0, 8)}-${crypto.randomBytes(2).toString('hex')}${ext}`;
    const rawPlat = platformsRaw[i] || fallbackPlatform;
    const platform: SocialPlatform = PLATFORM_SET.has(rawPlat)
      ? (rawPlat as SocialPlatform)
      : 'Other';
    const title = cleanTitle(titlesRaw[i] || fallbackTitle, file.name);

    try {
      const saved = await saveTemplatePermanently({
        id,
        title,
        platform,
        filename,
        originalFilename: file.name,
        mimeType: detectedMime,
        buffer: buf,
        width,
        height,
      });
      if (saved.savedToSupabaseStorage) savedToSupabaseStorage = true;
      if (saved.savedToSupabaseDb) savedToSupabaseDb = true;
      store.templates.unshift(saved.template);
      created.push(saved.template);
    } catch (err) {
      errors.push(
        err instanceof Error ? err.message : `${file.name}: could not be saved permanently.`
      );
    }
  }

  if (created.length === 0) {
    return NextResponse.json(
      { error: errors[0] || 'No valid screenshots were uploaded.', errors },
      { status: 500 }
    );
  }

  saveSocialStore(store, true);
  const dbStatus = await getSocialDbStatus(false);

  return NextResponse.json({
    created,
    errors,
    savedToSupabaseStorage,
    savedToSupabaseDb,
    bucket: SOCIAL_TEMPLATE_BUCKET,
    table: dbStatus.tableName,
    workspace: {
      templates: store.templates,
      generations: store.generations,
      downloads: store.downloads,
      dbStatus,
      geminiConfigured: isGeminiConfigured(),
    },
  });
}
