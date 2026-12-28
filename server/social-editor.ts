import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import sharp, { type OverlayOptions } from 'sharp';
import { ai, isGeminiConfigured } from './gemini.ts';
import {
  EDITOR_FONT_FAMILIES,
  type DetectedProfileRegions,
  type DetectedTextRegion,
  type EditorFontFamily,
  type FloatingTextLayer,
  type SocialPlatform,
} from '../src/types/social.ts';
import {
  SOCIAL_GENERATED_DIR,
  ensureSocialDirs,
  uploadSocialMediaToStorage,
} from './social-store.ts';
import {
  estimateFontSizeFromInkHeight,
  resolveEditCandidates,
} from '../src/lib/tiktok-edit.ts';

interface RGB {
  r: number;
  g: number;
  b: number;
}

const VALID_FONTS = new Set<string>(EDITOR_FONT_FAMILIES.map((f) => f.id));
const VALID_WEIGHTS = new Set<string>(['400', '500', '600', '700']);
const HEX_RE = /^#[0-9a-fA-F]{6}$/;

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function safeHex(val: string | undefined, fallback: string): string {
  if (typeof val === 'string' && HEX_RE.test(val.trim())) return val.trim().toUpperCase();
  return fallback;
}

function safeFontFamily(val: string | undefined): EditorFontFamily {
  if (typeof val === 'string' && VALID_FONTS.has(val)) return val as EditorFontFamily;
  return 'Noto Sans';
}

function safeWeight(val: string | undefined): '400' | '500' | '600' | '700' {
  if (typeof val === 'string' && VALID_WEIGHTS.has(val)) return val as '400' | '500' | '600' | '700';
  return '400';
}

function rgbToHex(c: RGB): string {
  const h = (v: number) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`.toUpperCase();
}

function colorDist(a: RGB, b: RGB): number {
  const dr = a.r - b.r;
  const dg = a.g - b.g;
  const db = a.b - b.b;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function medianRgb(pixels: RGB[]): RGB {
  if (pixels.length === 0) return { r: 255, g: 255, b: 255 };
  return {
    r: median(pixels.map((p) => p.r)),
    g: median(pixels.map((p) => p.g)),
    b: median(pixels.map((p) => p.b)),
  };
}

function getPixel(
  raw: Buffer,
  width: number,
  height: number,
  channels: number,
  x: number,
  y: number
): RGB {
  const cx = clamp(Math.round(x), 0, width - 1);
  const cy = clamp(Math.round(y), 0, height - 1);
  const idx = (cy * width + cx) * channels;
  return { r: raw[idx], g: raw[idx + 1], b: raw[idx + 2] };
}

function sampleRegionColors(
  raw: Buffer,
  imgW: number,
  imgH: number,
  channels: number,
  box: { x: number; y: number; w: number; h: number },
  minSampleY?: number,
  maxSampleY?: number
): {
  topBg: RGB;
  bottomBg: RGB;
  textColor: RGB;
  inkTop: number;
  inkBottom: number;
  inkLeft: number;
} {
  const topSamples: RGB[] = [];
  const bottomSamples: RGB[] = [];
  const sideSamples: RGB[] = [];

  const x0 = clamp(box.x, 0, imgW - 1);
  const x1 = clamp(box.x + box.w, 0, imgW - 1);
  const y0 = clamp(box.y, 0, imgH - 1);
  const y1 = clamp(box.y + box.h, 0, imgH - 1);
  const topLimit = typeof minSampleY === 'number' ? Math.max(0, Math.round(minSampleY)) : 0;
  const bottomLimit =
    typeof maxSampleY === 'number' ? Math.min(imgH - 1, Math.round(maxSampleY)) : imgH - 1;
  const stepX = Math.max(1, Math.floor((x1 - x0) / 36));
  const stepY = Math.max(1, Math.floor((y1 - y0) / 14));

  for (let x = x0; x <= x1; x += stepX) {
    for (let dy = 4; dy <= 8; dy++) {
      if (y0 - dy >= topLimit) topSamples.push(getPixel(raw, imgW, imgH, channels, x, y0 - dy));
      if (y1 + dy <= bottomLimit) {
        bottomSamples.push(getPixel(raw, imgW, imgH, channels, x, y1 + dy));
      }
    }
  }
  for (let y = y0; y <= y1; y += stepY) {
    for (let dx = 4; dx <= 8; dx++) {
      if (x0 - dx >= 0) sideSamples.push(getPixel(raw, imgW, imgH, channels, x0 - dx, y));
      if (x1 + dx < imgW) sideSamples.push(getPixel(raw, imgW, imgH, channels, x1 + dx, y));
    }
  }

  const allBg = [...topSamples, ...bottomSamples, ...sideSamples];
  const fallbackBg = medianRgb(allBg);
  const topBg = topSamples.length >= 4 ? medianRgb(topSamples) : fallbackBg;
  const bottomBg = bottomSamples.length >= 4 ? medianRgb(bottomSamples) : fallbackBg;
  const midBg: RGB = {
    r: (topBg.r + bottomBg.r) / 2,
    g: (topBg.g + bottomBg.g) / 2,
    b: (topBg.b + bottomBg.b) / 2,
  };

  const candidates: Array<{ rgb: RGB; dist: number }> = [];
  const innerStepX = Math.max(1, Math.floor((x1 - x0) / 56));
  const innerStepY = Math.max(1, Math.floor((y1 - y0) / 22));
  for (let y = y0; y <= y1; y += innerStepY) {
    for (let x = x0; x <= x1; x += innerStepX) {
      const rgb = getPixel(raw, imgW, imgH, channels, x, y);
      candidates.push({ rgb, dist: colorDist(rgb, midBg) });
    }
  }

  candidates.sort((a, b) => b.dist - a.dist);
  const strongCount = Math.max(4, Math.floor(candidates.length * 0.14));
  const strong = candidates.slice(0, strongCount).filter((c) => c.dist > 28);

  let textColor: RGB;
  if (strong.length > 0) {
    textColor = medianRgb(strong.map((s) => s.rgb));
  } else {
    const lum = 0.299 * midBg.r + 0.587 * midBg.g + 0.114 * midBg.b;
    textColor = lum > 140 ? { r: 22, g: 24, b: 35 } : { r: 248, g: 250, b: 252 };
  }

  const inkThresh = Math.max(30, Math.min(65, colorDist(textColor, midBg) * 0.4));
  let inkTop = -1;
  let inkBottom = -1;
  let inkLeft = -1;

  for (let y = Math.max(topLimit, y0 - 2); y <= Math.min(bottomLimit, y1 + 2); y++) {
    let hits = 0;
    for (let x = x0; x <= x1; x++) {
      if (colorDist(getPixel(raw, imgW, imgH, channels, x, y), midBg) > inkThresh) {
        hits += 1;
        if (hits >= 2) break;
      }
    }
    if (hits >= 2) {
      if (inkTop === -1) inkTop = y;
      inkBottom = y;
    }
  }

  for (let x = x0; x <= x1; x++) {
    let hits = 0;
    for (let y = y0; y <= y1; y++) {
      if (colorDist(getPixel(raw, imgW, imgH, channels, x, y), midBg) > inkThresh) {
        hits += 1;
        if (hits >= 2) break;
      }
    }
    if (hits >= 2) {
      inkLeft = x;
      break;
    }
  }

  if (inkTop === -1 || inkBottom <= inkTop + 3) {
    inkTop = y0;
    inkBottom = y1;
  }
  if (inkLeft === -1) {
    inkLeft = x0;
  }

  return { topBg, bottomBg, textColor, inkTop, inkBottom, inkLeft };
}

/**
 * Scans right of the text row (starting from right-half button area) for a SOLID pill button
 * edge (e.g. "Following" / "Follow") so long usernames never shrink prematurely.
 */
function detectRightObstacleX(
  raw: Buffer,
  imgW: number,
  imgH: number,
  channels: number,
  xStart: number,
  y0: number,
  y1: number,
  bg: RGB
): number {
  const start = clamp(Math.round(Math.max(xStart, imgW * 0.56)), 0, imgW - 1);
  const limit = Math.max(start, imgW - Math.max(12, Math.round(imgW * 0.03)));
  const bandTop = clamp(Math.round(y0 - 4), 0, imgH - 1);
  const bandBot = clamp(Math.round(y1 + 4), bandTop, imgH - 1);
  const scanH = Math.max(1, bandBot - bandTop + 1);
  const neededRows = Math.max(3, Math.floor(scanH * 0.55));

  let solidRun = 0;
  let firstHitX = -1;
  for (let x = start; x < limit; x += 2) {
    let diffRows = 0;
    for (let y = bandTop; y <= bandBot; y++) {
      if (colorDist(getPixel(raw, imgW, imgH, channels, x, y), bg) > 12) {
        diffRows += 1;
      }
    }
    if (diffRows >= neededRows) {
      if (solidRun === 0) firstHitX = x;
      solidRun += 1;
      if (solidRun >= 4) {
        return Math.max(start, firstHitX - Math.max(12, Math.round(imgW * 0.015)));
      }
    } else {
      solidRun = 0;
      firstHitX = -1;
    }
  }
  return Math.max(start, Math.round(imgW * 0.69));
}

function estimateTextEmWidth(text: string, fontWeight: string, fontFamily?: string): number {
  if (fontFamily === 'JetBrains Mono') {
    const weightBoost = fontWeight === '700' || fontWeight === 'bold' ? 1.02 : 1.0;
    return text.length * 0.62 * weightBoost;
  }
  let width = 0;
  for (const ch of text) {
    if ('ilIj!.,:;\'|'.includes(ch)) width += 0.28;
    else if ('frt-()[]/\\ '.includes(ch)) width += 0.36;
    else if ('mMwW@%'.includes(ch)) width += 0.90;
    else if (/[A-Z]/.test(ch)) width += 0.67;
    else if (/[0-9]/.test(ch)) width += 0.56;
    else width += 0.55;
  }
  const familyScale =
    fontFamily === 'DejaVu Sans'
      ? 1.08
      : fontFamily === 'DejaVu Serif'
        ? 1.04
        : fontFamily === 'Liberation Sans'
          ? 0.99
          : 1.0;
  const weightBoost =
    fontWeight === '700' || fontWeight === 'bold'
      ? 1.08
      : fontWeight === '600' || fontWeight === 'semibold'
        ? 1.04
        : 1.0;
  return width * weightBoost * familyScale;
}

function normalizeRegion(
  raw: Partial<DetectedTextRegion> | null | undefined,
  defaultBold = false
): DetectedTextRegion | null {
  if (!raw) return null;
  const ymin = Number(raw.ymin);
  const xmin = Number(raw.xmin);
  const ymax = Number(raw.ymax);
  const xmax = Number(raw.xmax);
  if (
    !Number.isFinite(ymin) ||
    !Number.isFinite(xmin) ||
    !Number.isFinite(ymax) ||
    !Number.isFinite(xmax)
  ) {
    return null;
  }
  const safeYmin = clamp(Math.min(ymin, ymax), 0, 990);
  const safeYmax = clamp(Math.max(ymin, ymax), safeYmin + 8, 1000);
  const safeXmin = clamp(Math.min(xmin, xmax), 0, 990);
  const safeXmax = clamp(Math.max(xmin, xmax), safeXmin + 12, 1000);

  const originalText = typeof raw.originalText === 'string' ? raw.originalText.trim() : '';
  const hasAtPrefix =
    typeof raw.hasAtPrefix === 'boolean' ? raw.hasAtPrefix : originalText.startsWith('@');
  const align: 'left' | 'center' = raw.align === 'center' ? 'center' : 'left';
  const fontWeight: 'normal' | 'semibold' | 'bold' =
    raw.fontWeight === 'bold' || raw.fontWeight === 'semibold' || raw.fontWeight === 'normal'
      ? raw.fontWeight
      : defaultBold
        ? 'bold'
        : 'normal';

  const measuredFontSizePx = Number(raw.measuredFontSizePx);
  const measuredColorHex =
    typeof raw.measuredColorHex === 'string' && HEX_RE.test(raw.measuredColorHex.trim())
      ? raw.measuredColorHex.trim().toUpperCase()
      : undefined;

  return {
    ymin: safeYmin,
    xmin: safeXmin,
    ymax: safeYmax,
    xmax: safeXmax,
    originalText,
    hasAtPrefix,
    align,
    fontWeight,
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
    fontSizeScale: clamp(Number(raw.fontSizeScale ?? 1) || 1, 0.7, 1.55),
    offsetX: clamp(Number(raw.offsetX ?? 0) || 0, -100, 100),
    offsetY: clamp(Number(raw.offsetY ?? 0) || 0, -100, 100),
    ...(Number.isFinite(measuredFontSizePx) && measuredFontSizePx >= 10 && measuredFontSizePx <= 220
      ? { measuredFontSizePx: Math.round(measuredFontSizePx) }
      : {}),
    ...(measuredColorHex ? { measuredColorHex } : {}),
  };
}

/**
 * Validate and clamp manual or OCR-detected profile regions before saving to template storage.
 */
export function sanitizeDetectedProfileRegions(
  raw: unknown
): DetectedProfileRegions | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<DetectedProfileRegions>;
  const handleRegion = normalizeRegion(obj.handleRegion, false);
  if (!handleRegion) return null;

  const displayNameRegion = obj.displayNameRegion
    ? normalizeRegion(obj.displayNameRegion, true)
    : null;

  const editingMode: DetectedProfileRegions['editingMode'] =
    obj.editingMode === 'tiktok-following-display-name' && displayNameRegion
      ? 'tiktok-following-display-name'
      : obj.editingMode === 'default'
        ? 'default'
        : undefined;

  if (editingMode === 'tiktok-following-display-name' && displayNameRegion) {
    // Keep line 1 (bold display name) and line 2 (regular username) cleanly separated; BOTH are enabled.
    if (handleRegion.ymin > displayNameRegion.ymin + 6 && displayNameRegion.ymax >= handleRegion.ymin) {
      displayNameRegion.ymax = Math.max(displayNameRegion.ymin + 8, handleRegion.ymin - 1);
    }
    if (displayNameRegion.fontWeight === 'normal') {
      displayNameRegion.fontWeight = 'bold';
    }
    handleRegion.fontWeight = 'normal';
  }

  return {
    handleRegion,
    displayNameRegion,
    profileCount: clamp(Math.round(Number(obj.profileCount) || 1), 1, 20),
    theme: obj.theme === 'dark' ? 'dark' : 'light',
    summary:
      typeof obj.summary === 'string' && obj.summary.trim()
        ? obj.summary.trim().slice(0, 200)
        : 'Manual username placement box saved on template.',
    ...(editingMode ? { editingMode } : {}),
  };
}

const inFlightOcr = new Map<string, Promise<DetectedProfileRegions>>();

/**
 * Use Gemini Vision (gemini-helium, minimal thinking for fast OCR) to locate the FIRST
 * social media profile's username/handle (and optional separate display name) with exact
 * normalized 0..1000 bounding boxes. Deduplicates concurrent calls for the same file.
 */
export async function detectProfileRegionsWithGemini(
  templatePath: string,
  platform: SocialPlatform
): Promise<DetectedProfileRegions> {
  const existing = inFlightOcr.get(templatePath);
  if (existing) {
    return existing;
  }

  const job = runDetectProfileRegionsWithGemini(templatePath, platform).finally(() => {
    inFlightOcr.delete(templatePath);
  });
  inFlightOcr.set(templatePath, job);
  return job;
}

async function runDetectProfileRegionsWithGemini(
  templatePath: string,
  platform: SocialPlatform
): Promise<DetectedProfileRegions> {
  if (!isGeminiConfigured()) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to enable automatic OCR username detection.'
    );
  }

  const ocrBuffer = await sharp(templatePath)
    .rotate()
    .resize({ width: 768, height: 768, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 75 })
    .toBuffer();

  const isTikTok = platform === 'TikTok';
  const systemInstruction = isTikTok
    ? 'You are an ultra-precise UI OCR and bounding-box detector for TikTok screenshots. ' +
      'First determine whether this screenshot is a TikTok "Following", "Followers", "Friends", or "Suggested" LIST of user rows (each row has a circular avatar on the left, a bold display name on line 1, a smaller username underneath on line 2, and a Following/Follow/Message button on the right), OR a single profile/video screenshot. ' +
      'For a Following/Followers list, STRICTLY select ONLY the FIRST (topmost) profile row below the header/tabs/search bar — NEVER the 2nd, 3rd, or 4th profile rows, and NEVER the page header or tabs. ' +
      'Keep line 1 (bold display name, e.g. "FamsUp") and line 2 (smaller username underneath, e.g. "famsup_") STRICTLY SEPARATE with non-overlapping tight bounding boxes. ' +
      'NEVER include verified checkmarks, avatars, follow/following buttons, dots, or timestamps inside any bounding box. ' +
      'Return tight pixel-accurate bounding boxes in normalized 0..1000 integer coordinates [ymin, xmin, ymax, xmax].'
    : 'You are an ultra-precise UI OCR and bounding-box detector for social media screenshots. ' +
      'Your job is to locate ONLY the FIRST (topmost/primary) social media profile shown in the screenshot so its username can be replaced cleanly. ' +
      'NEVER include verified checkmarks, timestamps (like "2h", "· 3d"), bullet dots, or follow buttons inside the bounding box. ' +
      'Return tight pixel-accurate bounding boxes in normalized 0..1000 integer coordinates [ymin, xmin, ymax, xmax]. ' +
      'If multiple profiles or comments appear, strictly select ONLY the FIRST profile (topmost in the feed/header/card) and count the total visible profiles in profileCount.';

  const userPrompt = isTikTok
    ? 'This is a TikTok screenshot template.\n' +
      '1. Set layoutType to "following_list" if it shows a list of TikTok user rows (Following, Followers, Friends, or Suggested accounts with avatars on left, bold display name on line 1, smaller username directly underneath on line 2, and Following/Follow buttons on right). Otherwise set layoutType to "single_profile".\n' +
      '2. Locate ONLY the FIRST (topmost) profile row:\n' +
      '   - displayNameRegion: exact tight bounding box around ONLY LINE 1 (the bold display name, e.g. "FamsUp"). Stop strictly ABOVE line 2 and BEFORE any verified checkmark badge. Set null ONLY if there is no separate display name line.\n' +
      '   - handleRegion: exact tight bounding box around ONLY LINE 2 (the smaller username directly underneath line 1, e.g. "famsup_"), or the main @handle if layoutType is "single_profile".\n' +
      '3. Determine if the screenshot uses a "light" or "dark" background.\n' +
      '4. Estimate profileCount (how many distinct user profile rows appear).\n' +
      '5. Write a short one-sentence summary.'
    : `This is a ${platform} screenshot template.\n` +
      'Locate the FIRST (primary/topmost) profile displayed:\n' +
      '1. handleRegion: exact tight bounding box around ONLY the username/handle text (e.g. "@alexrivera" or "alexrivera"). Do NOT include verification badges, dots, timestamps, or bio text.\n' +
      '2. displayNameRegion: if the FIRST profile has a separate bold display name text directly above or to the left of the handle, return its tight bounding box. Otherwise set displayNameRegion to null. Do NOT return displayNameRegion if it is the exact same string/box as handleRegion.\n' +
      '3. Determine if the screenshot uses a "light" or "dark" background behind the username.\n' +
      '4. Estimate profileCount (how many distinct user profiles appear in the screenshot).\n' +
      '5. Write a short one-sentence summary describing where the first profile was detected.';

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction: systemInstruction,
    input: [
      {
        type: 'image',
        mime_type: 'image/jpeg',
        data: ocrBuffer.toString('base64'),
      },
      {
        type: 'text',
        text: userPrompt,
      },
    ],
    generation_config: {
      thinking_level: 'minimal',
    },
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          handleRegion: {
            type: 'object',
            properties: {
              ymin: { type: 'integer' },
              xmin: { type: 'integer' },
              ymax: { type: 'integer' },
              xmax: { type: 'integer' },
              originalText: { type: 'string' },
              hasAtPrefix: { type: 'boolean' },
              align: { type: 'string', enum: ['left', 'center'] },
              fontWeight: { type: 'string', enum: ['normal', 'semibold', 'bold'] },
            },
            required: [
              'ymin',
              'xmin',
              'ymax',
              'xmax',
              'originalText',
              'hasAtPrefix',
              'align',
              'fontWeight',
            ],
          },
          displayNameRegion: {
            type: 'object',
            nullable: true,
            properties: {
              ymin: { type: 'integer' },
              xmin: { type: 'integer' },
              ymax: { type: 'integer' },
              xmax: { type: 'integer' },
              originalText: { type: 'string' },
              hasAtPrefix: { type: 'boolean' },
              align: { type: 'string', enum: ['left', 'center'] },
              fontWeight: { type: 'string', enum: ['normal', 'semibold', 'bold'] },
            },
            required: [
              'ymin',
              'xmin',
              'ymax',
              'xmax',
              'originalText',
              'hasAtPrefix',
              'align',
              'fontWeight',
            ],
          },
          layoutType: {
            type: 'string',
            enum: ['following_list', 'single_profile'],
          },
          profileCount: { type: 'integer' },
          theme: { type: 'string', enum: ['light', 'dark'] },
          summary: { type: 'string' },
        },
        required: ['handleRegion', 'profileCount', 'theme', 'summary'],
      },
    },
  });

  const rawText = (interaction.output_text || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (!rawText) {
    throw new Error('Could not detect text regions in this screenshot. Try a clearer image.');
  }

  let parsed: {
    handleRegion?: Partial<DetectedTextRegion>;
    displayNameRegion?: Partial<DetectedTextRegion> | null;
    layoutType?: 'following_list' | 'single_profile';
    profileCount?: number;
    theme?: string;
    summary?: string;
  };
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Vision OCR returned an unreadable region response. Please try regenerating.');
  }

  let handleRegion = normalizeRegion(parsed.handleRegion, false);
  if (!handleRegion) {
    throw new Error(
      'No username area was detected in this screenshot template. Make sure the profile handle is clearly visible.'
    );
  }

  let displayNameRegion = normalizeRegion(parsed.displayNameRegion, true);
  if (displayNameRegion) {
    const overlapY =
      Math.min(displayNameRegion.ymax, handleRegion.ymax) -
      Math.max(displayNameRegion.ymin, handleRegion.ymin);
    const overlapX =
      Math.min(displayNameRegion.xmax, handleRegion.xmax) -
      Math.max(displayNameRegion.xmin, handleRegion.xmin);
    const minH = Math.min(
      displayNameRegion.ymax - displayNameRegion.ymin,
      handleRegion.ymax - handleRegion.ymin
    );
    const minW = Math.min(
      displayNameRegion.xmax - displayNameRegion.xmin,
      handleRegion.xmax - handleRegion.xmin
    );
    if (overlapY > minH * 0.65 && overlapX > minW * 0.65) {
      displayNameRegion = null;
    }
  }

  const profileCount = Math.max(1, Math.round(Number(parsed.profileCount) || 1));
  let editingMode: DetectedProfileRegions['editingMode'];

  // Dedicated TikTok Following-list guard & mode selection
  if (isTikTok && displayNameRegion) {
    const xDiff = Math.abs(displayNameRegion.xmin - handleRegion.xmin);
    // If OCR accidentally swapped line 1 (top bold display name) and line 2 (username underneath)
    if (xDiff <= 80 && displayNameRegion.ymin > handleRegion.ymin) {
      const top = handleRegion;
      const bottom = displayNameRegion;
      displayNameRegion = {
        ...top,
        fontWeight: top.fontWeight === 'normal' ? 'bold' : top.fontWeight,
        hasAtPrefix: Boolean(top.originalText?.trim().startsWith('@')),
        enabled: true,
      };
      handleRegion = {
        ...bottom,
        fontWeight: 'normal',
        hasAtPrefix: Boolean(bottom.originalText?.trim().startsWith('@')),
        enabled: true,
      };
    }

    const stackedPair =
      displayNameRegion.ymin < handleRegion.ymin &&
      Math.abs(displayNameRegion.xmin - handleRegion.xmin) <= 85 &&
      handleRegion.ymin - displayNameRegion.ymax <= 45;

    if (parsed.layoutType === 'following_list' || (stackedPair && profileCount >= 2)) {
      editingMode = 'tiktok-following-display-name';
      // Guarantee zero overlap between bold display name box and username underneath
      if (handleRegion.ymin > displayNameRegion.ymin + 6 && displayNameRegion.ymax >= handleRegion.ymin) {
        displayNameRegion.ymax = Math.max(displayNameRegion.ymin + 8, handleRegion.ymin - 1);
      }
      displayNameRegion.enabled = true;
      displayNameRegion.hasAtPrefix = Boolean(displayNameRegion.originalText?.trim().startsWith('@'));
      if (displayNameRegion.fontWeight === 'normal') {
        displayNameRegion.fontWeight = 'bold';
      }
      handleRegion.enabled = true;
      handleRegion.hasAtPrefix = Boolean(handleRegion.originalText?.trim().startsWith('@'));
      handleRegion.fontWeight = 'normal';
    }
  }

  const defaultSummary =
    editingMode === 'tiktok-following-display-name' && displayNameRegion
      ? `TikTok Following list detected: replaces both first-profile lines ("${displayNameRegion.originalText || 'Display name'}" bold and "${handleRegion.originalText || 'username'}" regular) while keeping all other rows untouched.`
      : 'Located the first profile username area in the screenshot.';

  return {
    handleRegion,
    displayNameRegion,
    profileCount,
    theme: parsed.theme === 'dark' ? 'dark' : 'light',
    summary:
      editingMode === 'tiktok-following-display-name'
        ? defaultSummary
        : (typeof parsed.summary === 'string' && parsed.summary.trim()) || defaultSummary,
    ...(editingMode ? { editingMode } : {}),
  };
}

/**
 * Sanitize incoming layer objects from client before rendering or storing.
 */
export function sanitizeFloatingLayers(
  rawLayers: unknown,
  baseWidth: number,
  baseHeight: number
): FloatingTextLayer[] {
  if (!Array.isArray(rawLayers)) return [];
  const result: FloatingTextLayer[] = [];

  for (const item of rawLayers.slice(0, 24)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<FloatingTextLayer>;
    const text = typeof obj.text === 'string' ? obj.text.slice(0, 240) : '';
    const role: FloatingTextLayer['role'] =
      obj.role === 'handle' || obj.role === 'display-name' || obj.role === 'custom'
        ? obj.role
        : 'custom';
    const textAlign: FloatingTextLayer['textAlign'] =
      obj.textAlign === 'left' || obj.textAlign === 'center' || obj.textAlign === 'right'
        ? obj.textAlign
        : 'left';

    result.push({
      id:
        typeof obj.id === 'string' && obj.id.trim()
          ? obj.id.trim().slice(0, 64)
          : crypto.randomUUID(),
      role,
      text,
      x: clamp(Number(obj.x) || baseWidth / 2, 0, baseWidth),
      y: clamp(Number(obj.y) || baseHeight / 2, 0, baseHeight),
      fontSize: clamp(Math.round(Number(obj.fontSize) || 20), 8, 220),
      fontFamily: safeFontFamily(obj.fontFamily),
      fontWeight: safeWeight(obj.fontWeight),
      color: safeHex(obj.color, '#0F172A'),
      textAlign,
      letterSpacing: clamp(Number(obj.letterSpacing) || 0, -4, 24),
      opacity: clamp(Number.isFinite(Number(obj.opacity)) ? Number(obj.opacity) : 1, 0.05, 1),
      textShadow: Boolean(obj.textShadow),
      backgroundColor: safeHex(obj.backgroundColor, '#FFFFFF'),
      transparentBg: obj.transparentBg !== false,
      rotation: clamp(Number(obj.rotation) || 0, -180, 180),
      paddingX: clamp(Math.round(Number(obj.paddingX) || 8), 0, 60),
      paddingY: clamp(Math.round(Number(obj.paddingY) || 4), 0, 40),
      borderRadius: clamp(Math.round(Number(obj.borderRadius) || 6), 0, 60),
    });
  }

  return result;
}

/**
 * Generates a clean background image (original template with ONLY the first profile's detected
 * username/display-name seamlessly erased using median edge sampling) plus initial movable
 * FloatingTextLayer[] objects positioned precisely in original pixel coordinates.
 */
export async function buildCleanBaseAndInitialLayers(options: {
  generationId: string;
  templatePath: string;
  platform?: SocialPlatform;
  username: string;
  handle: string;
  displayName: string;
  regions: DetectedProfileRegions;
  skipBaseFile?: boolean;
}): Promise<{
  baseFilename?: string;
  basePath: string;
  baseWidth: number;
  baseHeight: number;
  baseRaw: Buffer;
  baseChannels: 4;
  eraseSvg?: Buffer;
  layers: FloatingTextLayer[];
}> {
  ensureSocialDirs();

  const { data: raw, info } = await sharp(options.templatePath)
    .rotate()
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const imgW = info.width;
  const imgH = info.height;
  const channels = info.channels;

  const maskSvgRects: string[] = [];
  const defsFragments: string[] = [];
  const layers: FloatingTextLayer[] = [];

  const { candidates } = resolveEditCandidates({
    regions: options.regions,
    platform: options.platform,
    username: options.username,
    handle: options.handle,
    displayName: options.displayName,
  });

  candidates.forEach((item, index) => {
    const r = item.region;
    const offX = (r.offsetX ?? 0) * (imgW / 1000);
    const offY = (r.offsetY ?? 0) * (imgH / 1000);

    const x0 = clamp(Math.round((r.xmin / 1000) * imgW + offX), 0, imgW - 8);
    const x1 = clamp(Math.round((r.xmax / 1000) * imgW + offX), x0 + 8, imgW);
    const y0 = clamp(Math.round((r.ymin / 1000) * imgH + offY), 0, imgH - 6);
    const y1 = clamp(Math.round((r.ymax / 1000) * imgH + offY), y0 + 6, imgH);

    const guardTopY =
      typeof item.guardTopNormY === 'number'
        ? Math.round((item.guardTopNormY / 1000) * imgH)
        : undefined;
    const guardBottomY =
      typeof item.guardBottomNormY === 'number'
        ? Math.round((item.guardBottomNormY / 1000) * imgH)
        : undefined;

    const boxW = x1 - x0;
    const boxH = Math.max(6, y1 - y0);

    const { topBg, bottomBg, textColor, inkTop, inkBottom, inkLeft } = sampleRegionColors(
      raw,
      imgW,
      imgH,
      channels,
      {
        x: x0,
        y: y0,
        w: boxW,
        h: boxH,
      },
      guardTopY,
      guardBottomY
    );

    const gradId = `erase-${index}`;
    defsFragments.push(
      `<linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">` +
        `<stop offset="0%" stop-color="${rgbToHex(topBg)}"/>` +
        `<stop offset="100%" stop-color="${rgbToHex(bottomBg)}"/>` +
        `</linearGradient>`
    );

    const padX = Math.max(4, Math.round(boxH * 0.16));
    const rawPadTop = Math.max(3, Math.round(boxH * 0.18));
    const rawPadBottom = Math.max(4, Math.round(boxH * (item.strictFollowingLine ? 0.24 : 0.2)));
    const maskTopBound = typeof guardTopY === 'number' ? Math.min(y0, guardTopY) : 0;
    const maskBottomBound = typeof guardBottomY === 'number' ? Math.max(y1, guardBottomY) : imgH;

    const maskX = clamp(x0 - padX, 0, imgW - 4);
    const maskY = clamp(y0 - rawPadTop, maskTopBound, imgH - 4);
    const maskBottom = clamp(y1 + rawPadBottom, maskY + 4, maskBottomBound);
    const maskW = clamp(boxW + padX * 2, 4, imgW - maskX);
    const maskH = Math.max(4, maskBottom - maskY);

    maskSvgRects.push(
      `<rect x="${maskX}" y="${maskY}" width="${maskW}" height="${maskH}" rx="${Math.min(2, Math.round(maskH * 0.1))}" fill="url(#${gradId})"/>`
    );

    const weightStr: '400' | '600' | '700' =
      r.fontWeight === 'bold' ? '700' : r.fontWeight === 'semibold' ? '600' : '400';

    const scale = clamp(Number(r.fontSizeScale ?? 1) || 1, 0.7, 1.55);
    const measuredInkH = Math.max(6, inkBottom - inkTop);
    const inferredFontSize =
      typeof r.measuredFontSizePx === 'number' && r.measuredFontSizePx >= 10
        ? r.measuredFontSizePx
        : estimateFontSizeFromInkHeight(measuredInkH, r.originalText || '', boxH);
    const baseFontSize = Math.max(12, Math.round(inferredFontSize * scale));
    const centerY = Math.round((inkTop + inkBottom) / 2);

    const estEm = Math.max(1.5, estimateTextEmWidth(item.text, weightStr, 'Noto Sans'));
    const rightMargin = Math.max(12, Math.round(imgW * 0.03));
    let maxAvailWidth: number;
    if (item.wideRowSpace && r.align !== 'center') {
      const midBg: RGB = {
        r: (topBg.r + bottomBg.r) / 2,
        g: (topBg.g + bottomBg.g) / 2,
        b: (topBg.b + bottomBg.b) / 2,
      };
      const obstacleX = detectRightObstacleX(
        raw,
        imgW,
        imgH,
        channels,
        x1 + Math.max(12, Math.round(imgW * 0.04)),
        y0,
        y1,
        midBg
      );
      maxAvailWidth = Math.max(boxW * 1.4, obstacleX - inkLeft);
    } else if (r.align === 'center') {
      maxAvailWidth = Math.max(boxW, Math.min(imgW - rightMargin * 2, boxW * 2.4));
    } else {
      maxAvailWidth = Math.max(
        boxW,
        Math.min(imgW - x0 - rightMargin, Math.max(boxW * 2.2, imgW * 0.52))
      );
    }

    let fontSize = baseFontSize;
    if (fontSize * estEm > maxAvailWidth) {
      fontSize = Math.max(11, Math.floor(maxAvailWidth / estEm));
    }

    const renderedWidth = Math.max(16, fontSize * estEm);
    const maxCenterX = Math.max(renderedWidth / 2, imgW - renderedWidth / 2 - 4);
    const centerX =
      r.align === 'center'
        ? Math.round(clamp((x0 + x1) / 2, renderedWidth / 2 + 2, maxCenterX))
        : Math.round(clamp(inkLeft + renderedWidth / 2, renderedWidth / 2 + 2, maxCenterX));

    let resolvedColorHex = r.measuredColorHex
      ? safeHex(r.measuredColorHex, rgbToHex(textColor))
      : rgbToHex(textColor);
    if (
      item.role === 'display-name' &&
      options.regions.editingMode === 'tiktok-following-display-name'
    ) {
      const rr = parseInt(resolvedColorHex.slice(1, 3), 16);
      const gg = parseInt(resolvedColorHex.slice(3, 5), 16);
      const bb = parseInt(resolvedColorHex.slice(5, 7), 16);
      if (Math.max(rr, gg, bb) - Math.min(rr, gg, bb) > 65) {
        resolvedColorHex = options.regions.theme === 'dark' ? '#F8FAFC' : '#161823';
      }
    }

    layers.push({
      id: `layer-${item.role}-${crypto.randomBytes(2).toString('hex')}`,
      role: item.role,
      text: item.text,
      x: centerX,
      y: centerY,
      fontSize,
      fontFamily: 'Noto Sans',
      fontWeight: weightStr,
      color: resolvedColorHex,
      textAlign: r.align === 'center' ? 'center' : 'left',
      letterSpacing: 0,
      opacity: 1,
      textShadow: false,
      backgroundColor: rgbToHex(topBg),
      transparentBg: true,
      rotation: 0,
      paddingX: 8,
      paddingY: 4,
      borderRadius: 6,
    });
  });

  // Preserve TikTok hierarchy:
  // - line 1 bold display name never balloons from a tall emoji box (e.g. 🅱️)
  // - line 2 regular username stays naturally smaller than line 1 bold display name
  // Keep left-aligned text strictly anchored to its original left edge after any fontSize adjustment!
  const displayLayer = layers.find((l) => l.role === 'display-name');
  const handleLayer = layers.find((l) => l.role === 'handle');
  if (displayLayer && handleLayer && options.regions.editingMode === 'tiktok-following-display-name') {
    const syncLeftEdge = (layer: FloatingTextLayer, oldFontSize: number) => {
      if (layer.textAlign !== 'left' || oldFontSize === layer.fontSize) return;
      const em = Math.max(1.5, estimateTextEmWidth(layer.text, layer.fontWeight, layer.fontFamily));
      const oldLeft = layer.x - (oldFontSize * em) / 2;
      const newW = Math.max(16, layer.fontSize * em);
      layer.x = Math.round(clamp(oldLeft + newW / 2, newW / 2 + 2, Math.max(newW / 2, imgW - newW / 2 - 4)));
    };
    if (displayLayer.fontSize > Math.round(handleLayer.fontSize * 1.15)) {
      const oldSz = displayLayer.fontSize;
      displayLayer.fontSize = Math.max(handleLayer.fontSize, Math.round(handleLayer.fontSize * 1.06));
      syncLeftEdge(displayLayer, oldSz);
    }
    if (handleLayer.fontSize > Math.round(displayLayer.fontSize * 0.94)) {
      const oldSz = handleLayer.fontSize;
      handleLayer.fontSize = Math.max(12, Math.round(displayLayer.fontSize * 0.88));
      syncLeftEdge(handleLayer, oldSz);
    }
    // Snap both lines to the exact shared row left edge when left-aligned
    if (displayLayer.textAlign === 'left' && handleLayer.textAlign === 'left') {
      const dEm = Math.max(1.5, estimateTextEmWidth(displayLayer.text, displayLayer.fontWeight, displayLayer.fontFamily));
      const hEm = Math.max(1.5, estimateTextEmWidth(handleLayer.text, handleLayer.fontWeight, handleLayer.fontFamily));
      const dLeft = displayLayer.x - (displayLayer.fontSize * dEm) / 2;
      const hLeft = handleLayer.x - (handleLayer.fontSize * hEm) / 2;
      const sharedLeft = Math.min(dLeft, hLeft);
      displayLayer.x = Math.round(sharedLeft + (displayLayer.fontSize * dEm) / 2);
      handleLayer.x = Math.round(sharedLeft + (handleLayer.fontSize * hEm) / 2);
    }
  }

  const eraseSvg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${imgW}" height="${imgH}" viewBox="0 0 ${imgW} ${imgH}">` +
      `<defs>${defsFragments.join('')}</defs>` +
      `${maskSvgRects.join('')}` +
      `</svg>`
  );

  const shortId = options.generationId.slice(0, 8);
  const baseFilename = `base-${shortId}.png`;
  const basePath = path.join(SOCIAL_GENERATED_DIR, baseFilename);

  if (options.skipBaseFile) {
    // Fast path: return template RGBA + eraseSvg so renderFloatingLayersToExport runs ONE single composite pass
    return {
      basePath,
      baseWidth: imgW,
      baseHeight: imgH,
      baseRaw: raw,
      baseChannels: 4,
      eraseSvg,
      layers,
    };
  }

  const cleanRaw = await sharp(raw, {
    raw: { width: imgW, height: imgH, channels },
  })
    .composite([{ input: eraseSvg, top: 0, left: 0 }])
    .ensureAlpha()
    .raw()
    .toBuffer();

  const basePngBuf = await sharp(cleanRaw, {
    raw: { width: imgW, height: imgH, channels: 4 },
  })
    .png({ compressionLevel: 1, adaptiveFiltering: false })
    .toBuffer();
  await fs.promises.writeFile(basePath, basePngBuf);
  uploadSocialMediaToStorage('generated', baseFilename, basePath, 'image/png');

  return {
    baseFilename,
    basePath,
    baseWidth: imgW,
    baseHeight: imgH,
    baseRaw: cleanRaw,
    baseChannels: 4,
    layers,
  };
}

export interface RenderResult {
  pngFilename: string;
  jpgFilename: string;
  pngPath: string;
  jpgPath: string;
  pngSizeBytes: number;
  jpgSizeBytes: number;
  width: number;
  height: number;
}

/**
 * Composites arbitrary floating text layers (in original screenshot pixel coordinates)
 * onto the clean background layer and exports high-resolution PNG + JPG.
 */
export async function renderFloatingLayersToExport(options: {
  generationId: string;
  basePath: string;
  baseRaw?: Buffer;
  baseWidth?: number;
  baseHeight?: number;
  baseChannels?: 4;
  prefixSvg?: Buffer;
  layers: FloatingTextLayer[];
  includeDisclosureBar: boolean;
  theme?: 'light' | 'dark';
  revisionTag?: string;
}): Promise<RenderResult> {
  ensureSocialDirs();

  let imgW: number;
  let imgH: number;
  if (options.baseRaw && options.baseWidth && options.baseHeight) {
    imgW = options.baseWidth;
    imgH = options.baseHeight;
  } else {
    const baseMeta = await sharp(options.basePath).metadata();
    imgW = baseMeta.width || 1080;
    imgH = baseMeta.height || 1080;
  }

  const defsFragments: string[] = [];
  const layerFragments: string[] = [];

  options.layers.forEach((layer, idx) => {
    const lines = (layer.text || '').split('\n');
    if (lines.every((l) => l.length === 0)) return;

    const filterAttr = layer.textShadow ? ` filter="url(#shadow-${idx})"` : '';
    if (layer.textShadow) {
      defsFragments.push(
        `<filter id="shadow-${idx}" x="-30%" y="-30%" width="160%" height="160%">` +
          `<feDropShadow dx="0" dy="${Math.max(1, Math.round(layer.fontSize * 0.08))}" ` +
          `stdDeviation="${Math.max(1.5, layer.fontSize * 0.14).toFixed(1)}" flood-color="#000000" flood-opacity="0.45"/>` +
          `</filter>`
      );
    }

    const lineHeight = layer.fontSize * 1.24;
    const longestLine = lines.reduce((a, b) => (b.length > a.length ? b : a), '');
    const estWidth = Math.max(
      layer.fontSize * 0.6,
      estimateTextEmWidth(longestLine, layer.fontWeight, layer.fontFamily) * layer.fontSize +
        Math.max(0, longestLine.length - 1) * layer.letterSpacing +
        (!layer.transparentBg ? Math.max(2, layer.fontSize * 0.08) : 0)
    );
    const estHeight = lines.length * lineHeight;

    const fontStack =
      EDITOR_FONT_FAMILIES.find((f) => f.id === layer.fontFamily)?.css ||
      'Noto Sans, Liberation Sans, DejaVu Sans, sans-serif';
    // Strip quotes inside SVG font-family attribute for clean librsvg parsing
    const safeSvgFont = fontStack.replace(/"/g, '');

    const anchor =
      layer.textAlign === 'left' ? 'start' : layer.textAlign === 'right' ? 'end' : 'middle';
    const textX =
      layer.textAlign === 'left'
        ? layer.x - estWidth / 2
        : layer.textAlign === 'right'
          ? layer.x + estWidth / 2
          : layer.x;

    const firstLineY = layer.y - ((lines.length - 1) * lineHeight) / 2;
    const transformAttr =
      Math.abs(layer.rotation) > 0.05
        ? ` transform="rotate(${layer.rotation.toFixed(2)} ${layer.x.toFixed(1)} ${layer.y.toFixed(1)})"`
        : '';

    const bgRect = !layer.transparentBg
      ? `<rect x="${(layer.x - estWidth / 2 - layer.paddingX).toFixed(1)}" ` +
        `y="${(layer.y - estHeight / 2 - layer.paddingY).toFixed(1)}" ` +
        `width="${(estWidth + layer.paddingX * 2).toFixed(1)}" ` +
        `height="${(estHeight + layer.paddingY * 2).toFixed(1)}" ` +
        `rx="${layer.borderRadius}" fill="${safeHex(layer.backgroundColor, '#FFFFFF')}" />`
      : '';

    const tspans = lines
      .map((line, lineIdx) => {
        const ly = firstLineY + lineIdx * lineHeight;
        return `<tspan x="${textX.toFixed(1)}" y="${ly.toFixed(1)}">${escapeXml(line)}</tspan>`;
      })
      .join('');

    const lsAttr =
      Math.abs(layer.letterSpacing) > 0.05 ? ` letter-spacing="${layer.letterSpacing.toFixed(2)}"` : '';

    layerFragments.push(
      `<g opacity="${layer.opacity.toFixed(3)}"${transformAttr}>` +
        bgRect +
        `<text text-anchor="${anchor}" dominant-baseline="central" ` +
        `font-family="${safeSvgFont}" font-size="${layer.fontSize}" font-weight="${layer.fontWeight}" ` +
        `fill="${safeHex(layer.color, '#0F172A')}"${lsAttr}${filterAttr}>${tspans}</text>` +
        `</g>`
    );
  });

  const overlaySvg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${imgW}" height="${imgH}" viewBox="0 0 ${imgW} ${imgH}">` +
      `<defs>${defsFragments.join('')}</defs>` +
      `${layerFragments.join('')}` +
      `</svg>`
  );

  const composites: OverlayOptions[] = [];
  if (options.prefixSvg) {
    composites.push({ input: options.prefixSvg, top: 0, left: 0 });
  }
  composites.push({ input: overlaySvg, top: 0, left: 0 });
  let outW = imgW;
  let outH = imgH;

  let pipeline = options.baseRaw
    ? sharp(options.baseRaw, {
        raw: { width: imgW, height: imgH, channels: options.baseChannels || 4 },
      })
    : sharp(options.basePath);

  if (options.includeDisclosureBar) {
    const barH = clamp(Math.round(imgH * 0.036), 30, 52);
    const isDark = options.theme === 'dark';
    const barBg = isDark ? '#0F172A' : '#F1F5F9';
    const barBorder = isDark ? '#334155' : '#CBD5E1';
    const barText = isDark ? '#CBD5E1' : '#475569';
    const barFontSize = clamp(Math.round(barH * 0.42), 11, 18);

    const footerSvg = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${imgW}" height="${barH}" viewBox="0 0 ${imgW} ${barH}">` +
        `<rect width="${imgW}" height="${barH}" fill="${barBg}"/>` +
        `<line x1="0" y1="0.5" x2="${imgW}" y2="0.5" stroke="${barBorder}" stroke-width="1"/>` +
        `<text x="${Math.round(imgW / 2)}" y="${Math.round(barH / 2)}" text-anchor="middle" dominant-baseline="central" ` +
        `font-family="Noto Sans, Liberation Sans, DejaVu Sans, sans-serif" font-size="${barFontSize}" font-weight="500" ` +
        `fill="${barText}">Edited mockup · Not a verified platform capture · Social Screenshot Generator</text>` +
        `</svg>`
    );

    outH = imgH + barH;
    pipeline = pipeline.extend({
      top: 0,
      left: 0,
      right: 0,
      bottom: barH,
      background: isDark ? { r: 15, g: 23, b: 42, alpha: 1 } : { r: 241, g: 245, b: 249, alpha: 1 },
    });
    composites.push({ input: footerSvg, top: imgH, left: 0 });
  }

  // Single-pass composite for maximum speed
  const composited = pipeline.composite(composites);

  const shortId = options.generationId.slice(0, 8);
  const rev = options.revisionTag ? `-${options.revisionTag}` : '';
  const pngFilename = `gen-${shortId}${rev}.png`;
  const jpgFilename = `gen-${shortId}${rev}.jpg`;
  const pngPath = path.join(SOCIAL_GENERATED_DIR, pngFilename);
  const jpgPath = path.join(SOCIAL_GENERATED_DIR, jpgFilename);

  // Encode PNG and JPG in parallel using fast lossless PNG & high-quality standard JPEG
  const [pngBuffer, jpgBuffer] = await Promise.all([
    composited.clone().png({ compressionLevel: 1, adaptiveFiltering: false }).toBuffer(),
    composited.clone().flatten({ background: '#FFFFFF' }).jpeg({ quality: 90 }).toBuffer(),
  ]);

  await Promise.all([
    fs.promises.writeFile(pngPath, pngBuffer),
    fs.promises.writeFile(jpgPath, jpgBuffer),
  ]);

  uploadSocialMediaToStorage('generated', pngFilename, pngPath, 'image/png');
  uploadSocialMediaToStorage('generated', jpgFilename, jpgPath, 'image/jpeg');

  return {
    pngFilename,
    jpgFilename,
    pngPath,
    jpgPath,
    pngSizeBytes: pngBuffer.length,
    jpgSizeBytes: jpgBuffer.length,
    width: outW,
    height: outH,
  };
}
