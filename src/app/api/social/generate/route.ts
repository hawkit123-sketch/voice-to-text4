import crypto from 'crypto';
import fs from 'fs';
import { NextRequest, NextResponse } from 'next/server';
import {
  buildCleanBaseAndInitialLayers,
  detectProfileRegionsWithGemini,
  renderFloatingLayersToExport,
  sanitizeDetectedProfileRegions,
} from '@/server/social-editor.ts';
import { isGeminiConfigured } from '@/server/gemini.ts';
import {
  ensureSocialReady,
  getSocialDbStatus,
  loadSocialStore,
  resolveSafeSocialPath,
  restoreSocialMediaFromStorage,
  saveSocialStore,
} from '@/server/social-store.ts';
import { parseSocialUrl } from '@/src/lib/social-url.ts';
import { isTikTokFollowingMode, stripAtPrefix } from '@/src/lib/tiktok-edit.ts';
import type {
  DetectedProfileRegions,
  GeneratedScreenshot,
} from '@/src/types/social.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function formatErr(err: unknown): string {
  if (err instanceof Error) {
    const msg = err.message || 'Could not generate screenshot.';
    if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED')) {
      return 'The Gemini API key could not be verified. Check Settings > Secrets.';
    }
    if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
      return 'Cloud OCR is temporarily unavailable. Use local text detection or select the text area manually.';
    }
    return msg;
  }
  return 'Could not generate screenshot.';
}

export async function POST(req: NextRequest) {
  await ensureSocialReady();
  const startedAt = Date.now();

  let body: {
    url?: string;
    templateId?: string;
    includeDisclosureBar?: boolean;
    customRegions?: DetectedProfileRegions;
    customDisplayName?: string;
    forceRedetect?: boolean;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const parsed = parseSocialUrl(body.url || '');
  if (!parsed.valid || !parsed.platform || !parsed.username || !parsed.handle) {
    return NextResponse.json(
      {
        error: parsed.reason || 'Unsupported social media URL.',
        parsed,
      },
      { status: 400 }
    );
  }

  const store = loadSocialStore();
  let template = body.templateId
    ? store.templates.find((t) => t.id === body.templateId)
    : store.templates.find((t) => t.platform === parsed.platform);

  if (!template) {
    return NextResponse.json(
      {
        error: `No uploaded screenshot template matches "${parsed.platform}". Upload a ${parsed.platform} template first.`,
        parsed,
        missingPlatform: parsed.platform,
      },
      { status: 404 }
    );
  }

  const templatePath = resolveSafeSocialPath('templates', template.filename);
  if (!templatePath) {
    return NextResponse.json({ error: 'Template file path is invalid.' }, { status: 400 });
  }
  if (!fs.existsSync(templatePath)) {
    const restored = await restoreSocialMediaFromStorage(
      'templates',
      template.filename,
      template.storagePath
    );
    if (!restored || !fs.existsSync(templatePath)) {
      return NextResponse.json(
        { error: 'The template image file is missing from storage. Please replace or re-upload it.' },
        { status: 404 }
      );
    }
  }

  const includeDisclosureBar =
    typeof body.includeDisclosureBar === 'boolean' ? body.includeDisclosureBar : true;
  let displayNameUsed =
    typeof body.customDisplayName === 'string' && body.customDisplayName.trim()
      ? body.customDisplayName.trim().slice(0, 80)
      : parsed.displayName;

  try {
    let regions: DetectedProfileRegions;
    let engine: GeneratedScreenshot['engine'];

    if (body.customRegions?.handleRegion) {
      const clean = sanitizeDetectedProfileRegions(body.customRegions);
      if (!clean) {
        return NextResponse.json({ error: 'Custom region coordinates are invalid.' }, { status: 400 });
      }
      regions = clean;
      engine = 'manual-region-sharp';
    } else if (!body.forceRedetect && template.cachedRegions?.handleRegion) {
      regions = template.cachedRegions;
      engine = regions.summary?.toLowerCase().startsWith('manual')
        ? 'manual-region-sharp'
        : 'gemini-vision-sharp';
    } else {
      try {
        regions = await detectProfileRegionsWithGemini(templatePath, template.platform);
        template.cachedRegions = regions;
        template.updatedAt = new Date().toISOString();
        engine = 'gemini-vision-sharp';
      } catch (ocrErr) {
        const msg = ocrErr instanceof Error ? ocrErr.message : '';
        const quotaOrUnavailable =
          !isGeminiConfigured() ||
          msg.includes('RESOURCE_EXHAUSTED') ||
          msg.includes('429') ||
          msg.includes('quota') ||
          msg.includes('API_KEY_INVALID') ||
          msg.includes('PERMISSION_DENIED');
        return NextResponse.json(
          {
            needsLocalOcr: true,
            quotaFallback: quotaOrUnavailable,
            error:
              'Automatic cloud OCR is unavailable right now. Use local text detection or select the text area manually.',
          },
          { status: 422 }
        );
      }
    }

    // TikTok Following-list rule: replace BOTH text fields in the first profile row
    // (bold display name AND regular username underneath) using the extracted username,
    // preserving each line's own font size/weight and stripping '@' unless originally present.
    const tiktokFollowing = isTikTokFollowingMode(regions, template.platform);
    if (tiktokFollowing) {
      const displayHasAt = Boolean(
        regions.displayNameRegion?.originalText?.trim().startsWith('@')
      );
      const handleHasAt = Boolean(
        regions.handleRegion?.originalText?.trim().startsWith('@')
      );
      regions = {
        ...regions,
        editingMode: 'tiktok-following-display-name',
        handleRegion: {
          ...regions.handleRegion,
          enabled: true,
          hasAtPrefix: handleHasAt,
          fontWeight: 'normal',
        },
        displayNameRegion: regions.displayNameRegion
          ? {
              ...regions.displayNameRegion,
              enabled: true,
              hasAtPrefix: displayHasAt,
              fontWeight:
                regions.displayNameRegion.fontWeight === 'normal'
                  ? 'bold'
                  : regions.displayNameRegion.fontWeight,
            }
          : null,
      };
      displayNameUsed = stripAtPrefix(
        typeof body.customDisplayName === 'string' && body.customDisplayName.trim()
          ? body.customDisplayName.trim().slice(0, 80)
          : parsed.username
      );
    }

    const generationId = crypto.randomUUID();
    const base = await buildCleanBaseAndInitialLayers({
      generationId,
      templatePath,
      platform: template.platform,
      username: parsed.username,
      handle: parsed.handle,
      displayName: displayNameUsed,
      regions,
      skipBaseFile: true,
    });

    const rendered = await renderFloatingLayersToExport({
      generationId,
      basePath: base.basePath,
      baseRaw: base.baseRaw,
      baseWidth: base.baseWidth,
      baseHeight: base.baseHeight,
      baseChannels: base.baseChannels,
      prefixSvg: base.eraseSvg,
      layers: base.layers,
      includeDisclosureBar,
      theme: regions.theme,
    });

    const processingMs = Date.now() - startedAt;

    const generation: GeneratedScreenshot = {
      id: generationId,
      sourceUrl: parsed.normalizedUrl,
      platform: parsed.platform,
      username: parsed.username,
      handle: parsed.handle,
      displayNameUsed,
      templateId: template.id,
      templateTitle: template.title,
      pngFilename: rendered.pngFilename,
      jpgFilename: rendered.jpgFilename,
      pngUrl: `/api/social/media/generated/${rendered.pngFilename}`,
      jpgUrl: `/api/social/media/generated/${rendered.jpgFilename}`,
      pngSizeBytes: rendered.pngSizeBytes,
      jpgSizeBytes: rendered.jpgSizeBytes,
      width: rendered.width,
      height: rendered.height,
      processingMs,
      includeDisclosureBar,
      regions,
      engine,
      createdAt: new Date().toISOString(),
    };

    store.generations.unshift(generation);
    saveSocialStore(store);

    const dbStatus = await getSocialDbStatus(false);
    return NextResponse.json({
      generation,
      parsed,
      workspace: {
        templates: store.templates,
        generations: store.generations,
        downloads: store.downloads,
        dbStatus,
        geminiConfigured: isGeminiConfigured(),
      },
    });
  } catch (err) {
    return NextResponse.json({ error: formatErr(err) }, { status: 500 });
  }
}
