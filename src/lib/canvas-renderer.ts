import type { DetectedProfileRegions, SocialPlatform } from '@/src/types/social.ts';
import {
  estimateFontSizeFromInkHeight,
  resolveEditCandidates,
} from '@/src/lib/tiktok-edit.ts';

interface RGB {
  r: number;
  g: number;
  b: number;
}

const MAX_CACHED_IMAGES = 12;
const imageCache = new Map<string, Promise<HTMLImageElement>>();

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function rgbToCss(c: RGB): string {
  return `rgb(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)})`;
}

function rgbToHex(c: RGB): string {
  const h = (v: number) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0');
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`.toUpperCase();
}

function hexToRgb(hex?: string): RGB | null {
  if (!hex || !/^#[0-9a-fA-F]{6}$/.test(hex.trim())) return null;
  const clean = hex.trim().slice(1);
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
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

function estimateTextEmWidth(text: string, weight: string): number {
  let width = 0;
  for (const ch of text) {
    if ('ilIj!.,:;\'|'.includes(ch)) width += 0.28;
    else if ('frt-()[]/\\ '.includes(ch)) width += 0.36;
    else if ('mMwW@%'.includes(ch)) width += 0.9;
    else if (/[A-Z]/.test(ch)) width += 0.67;
    else if (/[0-9]/.test(ch)) width += 0.56;
    else width += 0.55;
  }
  const boost = weight === '700' ? 1.08 : weight === '600' ? 1.04 : 1.0;
  return Math.max(1.5, width * boost);
}

/**
 * Loads and decodes a template image once into an LRU memory cache
 * so repeated generations never re-fetch or re-decode the same file.
 */
export function loadTemplateImageCached(url: string): Promise<HTMLImageElement> {
  const existing = imageCache.get(url);
  if (existing) {
    imageCache.delete(url);
    imageCache.set(url, existing);
    return existing;
  }

  const promise = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = async () => {
      try {
        if (typeof img.decode === 'function') {
          await img.decode();
        }
      } catch {
        // onload already guarantees drawable image
      }
      resolve(img);
    };
    img.onerror = () => {
      imageCache.delete(url);
      reject(new Error('Could not load screenshot template image into browser canvas.'));
    };
    img.src = url;
  });

  if (imageCache.size >= MAX_CACHED_IMAGES) {
    const oldestKey = imageCache.keys().next().value;
    if (oldestKey) imageCache.delete(oldestKey);
  }
  imageCache.set(url, promise);
  return promise;
}

export function preloadTemplateImage(url?: string): void {
  if (!url || typeof window === 'undefined') return;
  void loadTemplateImageCached(url).catch(() => {});
}

function sampleRegionColorsAndInk(
  data: Uint8ClampedArray,
  patchW: number,
  patchH: number,
  box: { x: number; y: number; w: number; h: number },
  minSampleY = 0,
  maxSampleY?: number
): {
  topBg: RGB;
  bottomBg: RGB;
  textColor: RGB;
  inkTop: number;
  inkBottom: number;
  inkLeft: number;
  inkRight: number;
} {
  const getPx = (x: number, y: number): RGB => {
    const cx = clamp(Math.round(x), 0, patchW - 1);
    const cy = clamp(Math.round(y), 0, patchH - 1);
    const idx = (cy * patchW + cx) * 4;
    return { r: data[idx], g: data[idx + 1], b: data[idx + 2] };
  };

  const topSamples: RGB[] = [];
  const bottomSamples: RGB[] = [];
  const sideSamples: RGB[] = [];
  const x0 = clamp(box.x, 0, patchW - 1);
  const x1 = clamp(box.x + box.w, 0, patchW - 1);
  const y0 = clamp(box.y, 0, patchH - 1);
  const y1 = clamp(box.y + box.h, 0, patchH - 1);
  const topLimit = clamp(Math.round(minSampleY), 0, patchH - 1);
  const bottomLimit =
    typeof maxSampleY === 'number'
      ? clamp(Math.round(maxSampleY), topLimit, patchH - 1)
      : patchH - 1;
  const stepX = Math.max(1, Math.floor((x1 - x0) / 36));
  const stepY = Math.max(1, Math.floor((y1 - y0) / 14));

  for (let x = x0; x <= x1; x += stepX) {
    for (let dy = 4; dy <= 8; dy++) {
      if (y0 - dy >= topLimit) topSamples.push(getPx(x, y0 - dy));
      if (y1 + dy <= bottomLimit) bottomSamples.push(getPx(x, y1 + dy));
    }
  }
  for (let y = y0; y <= y1; y += stepY) {
    for (let dx = 4; dx <= 8; dx++) {
      if (x0 - dx >= 0) sideSamples.push(getPx(x0 - dx, y));
      if (x1 + dx < patchW) sideSamples.push(getPx(x1 + dx, y));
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

  // Detect exact ink color inside the box
  const candidates: Array<{ rgb: RGB; dist: number }> = [];
  const innerStepX = Math.max(1, Math.floor((x1 - x0) / 56));
  const innerStepY = Math.max(1, Math.floor((y1 - y0) / 22));
  for (let y = y0; y <= y1; y += innerStepY) {
    for (let x = x0; x <= x1; x += innerStepX) {
      const rgb = getPx(x, y);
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

  // Measure actual ink top/bottom/left/right bounds inside [x0..x1, y0..y1]
  // Require at least 2 strong pixels in a row/col to ignore isolated noise specks
  const inkThresh = Math.max(30, Math.min(65, colorDist(textColor, midBg) * 0.4));
  let inkTop = -1;
  let inkBottom = -1;
  let inkLeft = -1;
  let inkRight = -1;

  for (let y = Math.max(topLimit, y0 - 2); y <= Math.min(bottomLimit, y1 + 2); y++) {
    let hits = 0;
    for (let x = x0; x <= x1; x++) {
      if (colorDist(getPx(x, y), midBg) > inkThresh) {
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
      if (colorDist(getPx(x, y), midBg) > inkThresh) {
        hits += 1;
        if (hits >= 2) break;
      }
    }
    if (hits >= 2) {
      if (inkLeft === -1) inkLeft = x;
      inkRight = x;
    }
  }

  if (inkTop === -1 || inkBottom <= inkTop + 3) {
    inkTop = y0;
    inkBottom = y1;
  }
  if (inkLeft === -1 || inkRight <= inkLeft + 4) {
    inkLeft = x0;
    inkRight = x1;
  }

  return { topBg, bottomBg, textColor, inkTop, inkBottom, inkLeft, inkRight };
}

/**
 * Scans rightward for a SOLID button block (e.g. TikTok "Following" / "Follow" pill button)
 * so longer usernames like "nzehdavid03" use the full available white space and NEVER shrink
 * unnecessarily due to tiny stray pixels or icons right next to the old name.
 */
function detectFollowingButtonLeftX(
  ctx: CanvasRenderingContext2D,
  imgW: number,
  imgH: number,
  xStart: number,
  y0: number,
  y1: number,
  bg: RGB
): number {
  // Never start scanning too close to the old text — TikTok Following buttons are always on the right side
  const start = clamp(Math.round(Math.max(xStart, imgW * 0.56)), 0, imgW - 1);
  const limit = Math.max(start, imgW - Math.max(12, Math.round(imgW * 0.03)));
  const bandTop = clamp(Math.round(y0 - 4), 0, imgH - 1);
  const bandBot = clamp(Math.round(y1 + 4), bandTop, imgH - 1);
  const scanW = Math.max(1, limit - start);
  const scanH = Math.max(1, bandBot - bandTop + 1);

  const strip = ctx.getImageData(start, bandTop, scanW, scanH).data;
  const neededRows = Math.max(3, Math.floor(scanH * 0.55));

  let solidRun = 0;
  let firstOffset = -1;
  for (let dx = 0; dx < scanW; dx += 2) {
    let diffRows = 0;
    for (let dy = 0; dy < scanH; dy += 1) {
      const idx = (dy * scanW + dx) * 4;
      if (colorDist({ r: strip[idx], g: strip[idx + 1], b: strip[idx + 2] }, bg) > 12) {
        diffRows += 1;
      }
    }
    if (diffRows >= neededRows) {
      if (solidRun === 0) firstOffset = dx;
      solidRun += 1;
      // Require a solid vertical edge >= 8px wide (real pill button, not a stray dot)
      if (solidRun >= 4) {
        return Math.max(start, start + firstOffset - Math.max(12, Math.round(imgW * 0.015)));
      }
    } else {
      solidRun = 0;
      firstOffset = -1;
    }
  }
  return Math.max(start, Math.round(imgW * 0.69));
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mime: 'image/png' | 'image/jpeg',
  quality?: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error(`Browser failed to encode ${mime}.`));
      },
      mime,
      quality
    );
  });
}

export interface MeasuredTextStyle {
  fontSizePx: number;
  colorHex: string;
}

/**
 * Helper used by local OCR & ManualRegionPicker to measure and cache the exact
 * pixel font size and ink color of a detected or drawn text region.
 */
export function measureRegionTypographyOnCanvas(
  canvas: HTMLCanvasElement,
  region: {
    xmin: number;
    ymin: number;
    xmax: number;
    ymax: number;
    originalText?: string;
  },
  minNormY?: number,
  maxNormY?: number
): MeasuredTextStyle {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { fontSizePx: 24, colorHex: '#161823' };

  const imgW = canvas.width;
  const imgH = canvas.height;
  const x0 = clamp(Math.round((region.xmin / 1000) * imgW), 0, imgW - 8);
  const x1 = clamp(Math.round((region.xmax / 1000) * imgW), x0 + 8, imgW);
  const y0 = clamp(Math.round((region.ymin / 1000) * imgH), 0, imgH - 6);
  const y1 = clamp(Math.round((region.ymax / 1000) * imgH), y0 + 6, imgH);
  const boxH = Math.max(6, y1 - y0);

  const patchMargin = 10;
  const px = clamp(x0 - patchMargin, 0, imgW - 1);
  const py = clamp(y0 - patchMargin, 0, imgH - 1);
  const pw = clamp(x1 + patchMargin - px, 1, imgW - px);
  const ph = clamp(y1 + patchMargin - py, 1, imgH - py);
  const data = ctx.getImageData(px, py, pw, ph).data;

  const minSampleY = typeof minNormY === 'number' ? Math.round((minNormY / 1000) * imgH) - py : 0;
  const maxSampleY = typeof maxNormY === 'number' ? Math.round((maxNormY / 1000) * imgH) - py : undefined;

  const stats = sampleRegionColorsAndInk(
    data,
    pw,
    ph,
    { x: x0 - px, y: y0 - py, w: x1 - x0, h: boxH },
    minSampleY,
    maxSampleY
  );
  const inkH = Math.max(6, stats.inkBottom - stats.inkTop);
  return {
    fontSizePx: estimateFontSizeFromInkHeight(inkH, region.originalText || '', boxH),
    colorHex: rgbToHex(stats.textColor),
  };
}

export interface CanvasRenderResult {
  pngBlob: Blob;
  jpgBlob: Blob;
  pngObjectUrl: string;
  jpgObjectUrl: string;
  width: number;
  height: number;
  editMs: number;
  exportMs: number;
}

interface PreparedCanvasEdit {
  text: string;
  role: 'handle' | 'display-name';
  align: 'left' | 'center';
  weightStr: '400' | '600' | '700';
  x0: number;
  x1: number;
  inkLeft: number;
  inkCenterY: number;
  topBg: RGB;
  bottomBg: RGB;
  textColor: RGB;
  maskX: number;
  maskY: number;
  maskW: number;
  maskH: number;
  radius: number;
  fontSize: number;
  maxAvailWidth: number;
}

/**
 * Renders replaced text (dual-line TikTok Following-list mode OR standard single-line mode)
 * directly in the browser Canvas with zero external API calls.
 * Uses a two-phase erase-then-draw pass so sibling lines never clip each other's descenders.
 */
export async function renderScreenshotOnCanvas(options: {
  templateUrl: string;
  platform?: SocialPlatform;
  username: string;
  handle: string;
  displayName: string;
  regions: DetectedProfileRegions;
  includeDisclosureBar: boolean;
}): Promise<CanvasRenderResult> {
  const editStart = performance.now();
  const img = await loadTemplateImageCached(options.templateUrl);

  const imgW = img.naturalWidth || img.width;
  const imgH = img.naturalHeight || img.height;
  const barH = options.includeDisclosureBar ? clamp(Math.round(imgH * 0.036), 30, 52) : 0;
  const outH = imgH + barH;

  const canvas = document.createElement('canvas');
  canvas.width = imgW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Could not initialize browser canvas context.');
  }

  ctx.drawImage(img, 0, 0, imgW, imgH);

  const { candidates } = resolveEditCandidates({
    regions: options.regions,
    platform: options.platform,
    username: options.username,
    handle: options.handle,
    displayName: options.displayName,
  });

  // PHASE 1: Measure ink, exact font size, background gradient, and erase bounds from ORIGINAL pixels
  const prepared: PreparedCanvasEdit[] = [];

  for (const item of candidates) {
    const r = item.region;
    const offX = (r.offsetX ?? 0) * (imgW / 1000);
    const offY = (r.offsetY ?? 0) * (imgH / 1000);

    const x0 = clamp(Math.round((r.xmin / 1000) * imgW + offX), 0, imgW - 8);
    const x1 = clamp(Math.round((r.xmax / 1000) * imgW + offX), x0 + 8, imgW);
    const y0 = clamp(Math.round((r.ymin / 1000) * imgH + offY), 0, imgH - 6);
    const y1 = clamp(Math.round((r.ymax / 1000) * imgH + offY), y0 + 6, imgH);
    const boxW = x1 - x0;
    const boxH = Math.max(6, y1 - y0);

    const guardTopY =
      typeof item.guardTopNormY === 'number'
        ? Math.round((item.guardTopNormY / 1000) * imgH)
        : undefined;
    const guardBottomY =
      typeof item.guardBottomNormY === 'number'
        ? Math.round((item.guardBottomNormY / 1000) * imgH)
        : undefined;

    const patchMargin = 12;
    const px = clamp(x0 - patchMargin, 0, imgW - 1);
    const py = clamp(y0 - patchMargin, 0, imgH - 1);
    const pw = clamp(x1 + patchMargin - px, 1, imgW - px);
    const ph = clamp(y1 + patchMargin - py, 1, imgH - py);
    const imgData = ctx.getImageData(px, py, pw, ph);

    const minSampleY =
      typeof guardTopY === 'number' ? Math.max(0, guardTopY - py) : 0;
    const maxSampleY =
      typeof guardBottomY === 'number' ? Math.min(ph - 1, guardBottomY - py) : undefined;

    const stats = sampleRegionColorsAndInk(
      imgData.data,
      pw,
      ph,
      {
        x: x0 - px,
        y: y0 - py,
        w: boxW,
        h: boxH,
      },
      minSampleY,
      maxSampleY
    );

    const padX = Math.max(4, Math.round(boxH * 0.16));
    const rawPadTop = Math.max(3, Math.round(boxH * 0.18));
    const rawPadBottom = Math.max(4, Math.round(boxH * (item.strictFollowingLine ? 0.24 : 0.2)));

    const maskTopBound = typeof guardTopY === 'number' ? Math.min(y0, guardTopY) : 0;
    const maskBottomBound = typeof guardBottomY === 'number' ? Math.max(y1, guardBottomY) : imgH;

    const maskY = clamp(y0 - rawPadTop, maskTopBound, imgH - 4);
    const maskBottom = clamp(y1 + rawPadBottom, maskY + 4, maskBottomBound);
    const maskX = clamp(x0 - padX, 0, imgW - 4);
    const maskW = clamp(boxW + padX * 2, 4, imgW - maskX);
    const maskH = Math.max(4, maskBottom - maskY);

    const weightStr: '400' | '600' | '700' =
      r.fontWeight === 'bold' ? '700' : r.fontWeight === 'semibold' ? '600' : '400';

    const scale = clamp(Number(r.fontSizeScale ?? 1) || 1, 0.7, 1.55);
    const measuredInkH = Math.max(6, stats.inkBottom - stats.inkTop);
    const inferredFontSize =
      typeof r.measuredFontSizePx === 'number' && r.measuredFontSizePx >= 10
        ? r.measuredFontSizePx
        : estimateFontSizeFromInkHeight(measuredInkH, r.originalText || '', boxH);
    const baseFontSize = Math.max(12, Math.round(inferredFontSize * scale));

    const midBg: RGB = {
      r: (stats.topBg.r + stats.bottomBg.r) / 2,
      g: (stats.topBg.g + stats.bottomBg.g) / 2,
      b: (stats.topBg.b + stats.bottomBg.b) / 2,
    };

    const rightMargin = Math.max(12, Math.round(imgW * 0.03));
    let maxAvailWidth: number;
    if (item.wideRowSpace && r.align !== 'center') {
      const btnLeft = detectFollowingButtonLeftX(
        ctx,
        imgW,
        imgH,
        x1 + Math.max(12, Math.round(imgW * 0.04)),
        y0,
        y1,
        midBg
      );
      maxAvailWidth = Math.max(boxW * 1.4, btnLeft - (px + stats.inkLeft));
    } else if (r.align === 'center') {
      maxAvailWidth = Math.max(boxW, Math.min(imgW - rightMargin * 2, boxW * 2.4));
    } else {
      maxAvailWidth = Math.max(
        boxW,
        Math.min(imgW - x0 - rightMargin, Math.max(boxW * 2.2, imgW * 0.52))
      );
    }

    const savedRgb = hexToRgb(r.measuredColorHex);
    let finalTextColor = savedRgb || stats.textColor;
    if (
      item.role === 'display-name' &&
      options.regions.editingMode === 'tiktok-following-display-name'
    ) {
      const chroma =
        Math.max(finalTextColor.r, finalTextColor.g, finalTextColor.b) -
        Math.min(finalTextColor.r, finalTextColor.g, finalTextColor.b);
      if (chroma > 65) {
        finalTextColor =
          options.regions.theme === 'dark'
            ? { r: 248, g: 250, b: 252 }
            : { r: 22, g: 24, b: 35 };
      }
    }

    prepared.push({
      text: item.text,
      role: item.role,
      align: r.align,
      weightStr,
      x0,
      x1,
      inkLeft: px + stats.inkLeft,
      inkCenterY: py + (stats.inkTop + stats.inkBottom) / 2,
      topBg: stats.topBg,
      bottomBg: stats.bottomBg,
      textColor: finalTextColor,
      maskX,
      maskY,
      maskW,
      maskH,
      radius: Math.min(2, Math.round(maskH * 0.1)),
      fontSize: baseFontSize,
      maxAvailWidth,
    });
  }

  // Keep natural TikTok hierarchy:
  // - line 1 bold display name never balloons due to a tall emoji box (e.g. 🅱️)
  // - line 2 regular username stays naturally smaller than line 1 bold display name
  const displayEdit = prepared.find((p) => p.role === 'display-name');
  const handleEdit = prepared.find((p) => p.role === 'handle');
  if (displayEdit && handleEdit && options.regions.editingMode === 'tiktok-following-display-name') {
    if (displayEdit.fontSize > Math.round(handleEdit.fontSize * 1.15)) {
      displayEdit.fontSize = Math.max(handleEdit.fontSize, Math.round(handleEdit.fontSize * 1.06));
    }
    if (handleEdit.fontSize > Math.round(displayEdit.fontSize * 0.94)) {
      handleEdit.fontSize = Math.max(12, Math.round(displayEdit.fontSize * 0.88));
    }
  }

  // PHASE 2: Erase ALL original text areas cleanly BEFORE rendering new text
  for (const item of prepared) {
    const grad = ctx.createLinearGradient(0, item.maskY, 0, item.maskY + item.maskH);
    grad.addColorStop(0, rgbToCss(item.topBg));
    grad.addColorStop(1, rgbToCss(item.bottomBg));
    ctx.fillStyle = grad;
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(item.maskX, item.maskY, item.maskW, item.maskH, item.radius);
    } else {
      ctx.rect(item.maskX, item.maskY, item.maskW, item.maskH);
    }
    ctx.fill();
  }

  // PHASE 3: Render each new text line at its exact original position, weight, color, and font size
  for (const item of prepared) {
    let fontSize = item.fontSize;
    const setFont = (sz: number) => {
      ctx.font = `${item.weightStr} ${sz}px "Noto Sans", "Liberation Sans", system-ui, -apple-system, sans-serif`;
    };
    setFont(fontSize);
    const measuredW = ctx.measureText(item.text).width;
    if (measuredW > item.maxAvailWidth) {
      const ratio = item.maxAvailWidth / Math.max(1, measuredW);
      fontSize = Math.max(11, Math.floor(fontSize * ratio));
      setFont(fontSize);
    } else if (!Number.isFinite(measuredW) || measuredW === 0) {
      const estEm = estimateTextEmWidth(item.text, item.weightStr);
      if (fontSize * estEm > item.maxAvailWidth) {
        fontSize = Math.max(11, Math.floor(item.maxAvailWidth / estEm));
        setFont(fontSize);
      }
    }

    ctx.fillStyle = rgbToCss(item.textColor);
    ctx.textBaseline = 'middle';
    if (item.align === 'center') {
      ctx.textAlign = 'center';
      const actualW = ctx.measureText(item.text).width;
      const cx = clamp(
        (item.x0 + item.x1) / 2,
        actualW / 2 + 2,
        Math.max(actualW / 2 + 2, imgW - actualW / 2 - 4)
      );
      ctx.fillText(item.text, cx, item.inkCenterY);
    } else {
      ctx.textAlign = 'left';
      const actualW = ctx.measureText(item.text).width;
      const lx = clamp(item.inkLeft, 2, Math.max(2, imgW - actualW - 4));
      ctx.fillText(item.text, lx, item.inkCenterY);
    }
  }

  if (options.includeDisclosureBar && barH > 0) {
    const isDark = options.regions.theme === 'dark';
    ctx.fillStyle = isDark ? '#0F172A' : '#F1F5F9';
    ctx.fillRect(0, imgH, imgW, barH);
    ctx.fillStyle = isDark ? '#334155' : '#CBD5E1';
    ctx.fillRect(0, imgH, imgW, 1);

    const barFontSize = clamp(Math.round(barH * 0.42), 11, 18);
    ctx.font = `500 ${barFontSize}px "Noto Sans", system-ui, -apple-system, sans-serif`;
    ctx.fillStyle = isDark ? '#CBD5E1' : '#475569';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      'Edited mockup · Not a verified platform capture · Social Screenshot Generator',
      imgW / 2,
      imgH + barH / 2
    );
  }

  const editMs = Math.round(performance.now() - editStart);
  const exportStart = performance.now();

  const [pngBlob, jpgBlob] = await Promise.all([
    canvasToBlob(canvas, 'image/png'),
    canvasToBlob(canvas, 'image/jpeg', 0.92),
  ]);

  const exportMs = Math.round(performance.now() - exportStart);

  canvas.width = 0;
  canvas.height = 0;

  return {
    pngBlob,
    jpgBlob,
    pngObjectUrl: URL.createObjectURL(pngBlob),
    jpgObjectUrl: URL.createObjectURL(jpgBlob),
    width: imgW,
    height: outH,
    editMs,
    exportMs,
  };
}
