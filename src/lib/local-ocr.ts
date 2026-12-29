import type {
  DetectedProfileRegions,
  DetectedTextRegion,
  SocialPlatform,
} from '@/src/types/social.ts';
import {
  loadTemplateImageCached,
  measureRegionTypographyOnCanvas,
} from './canvas-renderer.ts';

interface OcrLineItem {
  text: string;
  clean: string;
  confidence: number;
  xmin: number; // 0..1000
  ymin: number; // 0..1000
  xmax: number; // 0..1000
  ymax: number; // 0..1000
  height: number;
  width: number;
  words: Array<{
    text: string;
    xmin: number;
    ymin: number;
    xmax: number;
    ymax: number;
    confidence: number;
  }>;
}

interface PlatformOcrConfig {
  minY: number;
  maxY: number;
  ignoreWords: Set<string>;
  preferAtHandle: boolean;
  defaultBoldHandle: boolean;
  allowFollowingListMode: boolean;
}

const COMMON_UI_IGNORE = new Set([
  'follow',
  'following',
  'followers',
  'friends',
  'suggested',
  'message',
  'messages',
  'edit',
  'profile',
  'share',
  'search',
  'users',
  'discover',
  'home',
  'inbox',
  'posts',
  'reels',
  'likes',
  'views',
  'subscribe',
  'subscribed',
  'connect',
  'pending',
  'requested',
  'more',
  'add',
  'bio',
  'links',
  'contact',
  'email',
  'call',
  'shop',
  'back',
  'cancel',
  'done',
  'save',
  'menu',
  'settings',
  'notifications',
]);

const PLATFORM_OCR_CONFIG: Record<SocialPlatform, PlatformOcrConfig> = {
  TikTok: {
    minY: 65,
    maxY: 700,
    ignoreWords: new Set([
      ...COMMON_UI_IGNORE,
      'for',
      'you',
      'live',
      'now',
      'videos',
      'favorites',
      'reposted',
      'mutual',
      'follows',
      'remove',
    ]),
    preferAtHandle: true,
    defaultBoldHandle: true,
    allowFollowingListMode: true,
  },
  Instagram: {
    minY: 45,
    maxY: 420,
    ignoreWords: new Set([
      ...COMMON_UI_IGNORE,
      'story',
      'highlights',
      'tagged',
      'threads',
      'note',
      'professional',
      'dashboard',
      'insights',
      'boost',
      'promote',
      'options',
    ]),
    preferAtHandle: true,
    defaultBoldHandle: true,
    allowFollowingListMode: false,
  },
  'X (Twitter)': {
    minY: 45,
    maxY: 520,
    ignoreWords: new Set([
      ...COMMON_UI_IGNORE,
      'joined',
      'media',
      'replies',
      'highlights',
      'articles',
      'repost',
      'reposted',
      'pinned',
    ]),
    preferAtHandle: true,
    defaultBoldHandle: false,
    allowFollowingListMode: false,
  },
  YouTube: {
    minY: 45,
    maxY: 520,
    ignoreWords: new Set([
      ...COMMON_UI_IGNORE,
      'videos',
      'shorts',
      'playlists',
      'community',
      'join',
      'subscribers',
      'channel',
      'about',
    ]),
    preferAtHandle: true,
    defaultBoldHandle: false,
    allowFollowingListMode: false,
  },
  Facebook: {
    minY: 45,
    maxY: 520,
    ignoreWords: new Set([
      ...COMMON_UI_IGNORE,
      'photos',
      'about',
      'intro',
      'details',
      'see',
      'all',
      'story',
      'poke',
    ]),
    preferAtHandle: false,
    defaultBoldHandle: true,
    allowFollowingListMode: false,
  },
  LinkedIn: {
    minY: 45,
    maxY: 520,
    ignoreWords: new Set([
      ...COMMON_UI_IGNORE,
      'connections',
      'activity',
      'experience',
      'education',
      'open',
      'work',
      'network',
    ]),
    preferAtHandle: false,
    defaultBoldHandle: true,
    allowFollowingListMode: false,
  },
  Snapchat: {
    minY: 45,
    maxY: 550,
    ignoreWords: new Set([
      ...COMMON_UI_IGNORE,
      'snap',
      'chat',
      'map',
      'spotlight',
      'stories',
      'public',
      'score',
    ]),
    preferAtHandle: true,
    defaultBoldHandle: false,
    allowFollowingListMode: false,
  },
  Other: {
    minY: 45,
    maxY: 600,
    ignoreWords: COMMON_UI_IGNORE,
    preferAtHandle: true,
    defaultBoldHandle: true,
    allowFollowingListMode: false,
  },
};

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function isUiChromeLine(line: OcrLineItem, config: PlatformOcrConfig): boolean {
  const lower = line.clean.toLowerCase().trim();
  if (!lower || lower.length < 2) return true;
  // Status bar clocks, percentages, counts
  if (/^\d{1,2}:\d{2}(\s*[ap]m)?$/i.test(lower)) return true;
  if (/^[\d.,kmb+\s%]+$/i.test(lower)) return true;
  // Ignore right-side button labels (e.g. "Following", "Follow back", "Message")
  if (line.xmin > 640 && lower.split(/\s+/).every((w) => config.ignoreWords.has(w))) {
    return true;
  }
  const tokens = lower.replace(/[^\w\s]/g, '').split(/\s+/).filter(Boolean);
  if (tokens.length > 0 && tokens.every((t) => config.ignoreWords.has(t))) {
    return true;
  }
  return false;
}

function trimTrailingUiWords(
  line: OcrLineItem,
  config: PlatformOcrConfig
): { xmin: number; ymin: number; xmax: number; ymax: number; text: string } {
  const kept = line.words.filter((w) => {
    const clean = w.text.toLowerCase().replace(/[^\w]/g, '');
    if (w.xmin > 640 && config.ignoreWords.has(clean)) return false;
    // Strip trailing bullet/timestamp/button words
    if (clean === 'follow' || clean === 'following' || clean === 'message' || clean === 'verified') {
      return false;
    }
    return w.text.trim().length > 0;
  });

  if (kept.length === 0) {
    return {
      xmin: line.xmin,
      ymin: line.ymin,
      xmax: line.xmax,
      ymax: line.ymax,
      text: line.clean,
    };
  }

  return {
    xmin: kept[0].xmin,
    ymin: Math.min(...kept.map((w) => w.ymin)),
    xmax: kept[kept.length - 1].xmax,
    ymax: Math.max(...kept.map((w) => w.ymax)),
    text: kept.map((w) => w.text.trim()).join(' '),
  };
}

function detectThemeFromCanvas(canvas: HTMLCanvasElement): 'light' | 'dark' {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return 'light';
  const w = canvas.width;
  const h = canvas.height;
  const sampleY0 = Math.floor(h * 0.12);
  const sampleH = Math.max(10, Math.floor(h * 0.55));
  const data = ctx.getImageData(0, sampleY0, w, sampleH).data;
  let lumSum = 0;
  let count = 0;
  const step = Math.max(4, Math.floor((w * sampleH) / 4000)) * 4;
  for (let i = 0; i < data.length; i += step) {
    lumSum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    count += 1;
  }
  const avgLum = count > 0 ? lumSum / count : 255;
  return avgLum < 128 ? 'dark' : 'light';
}

function rgbHexChroma(hex: string): number {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return 0;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return Math.max(r, g, b) - Math.min(r, g, b);
}

/**
 * Pixel-accurate detector for TikTok Following / Followers / Suggested list screenshots.
 * Finds the EXACT FIRST profile row directly below the tab divider line (e.g. Row 1
 * right under "Following | Followers | Suggested" / optional Search bar) — even when
 * Row 1 starts with an emoji (like 🅱️) or Tesseract merges circular avatars onto text lines.
 * Never jumps to Row 4 or Row 6 in the middle of the screenshot.
 */
function detectTikTokFirstRowByPixels(
  canvas: HTMLCanvasElement,
  lines: OcrLineItem[],
  theme: 'light' | 'dark'
): DetectedProfileRegions | null {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  const w = canvas.width;
  const h = canvas.height;
  const imgData = ctx.getImageData(0, 0, w, h).data;

  // Check OCR cues confirming this is a TikTok Following/Followers/Suggested list
  const hasTabCue = lines.some((l) => {
    const low = l.clean.toLowerCase();
    return (
      l.ymin < 280 &&
      (low.includes('following') || low.includes('followers') || low.includes('suggested'))
    );
  });
  const rightButtonCount = lines.filter((l) => {
    const low = l.clean.toLowerCase();
    return (
      l.xmax >= 680 &&
      l.ymin >= 140 &&
      (low.includes('follow') || low.includes('message') || low.includes('friends'))
    );
  }).length;

  const bg = theme === 'dark' ? { r: 18, g: 18, b: 18 } : { r: 255, g: 255, b: 255 };
  const pxDistBg = (x: number, y: number): number => {
    const cx = clamp(Math.round(x), 0, w - 1);
    const cy = clamp(Math.round(y), 0, h - 1);
    const i = (cy * w + cx) * 4;
    const dr = imgData[i] - bg.r;
    const dg = imgData[i + 1] - bg.g;
    const db = imgData[i + 2] - bg.b;
    return Math.sqrt(dr * dr + dg * dg + db * db);
  };

  // Sample median background color from a clean narrow margin inside the right-middle blank area
  const bgR: number[] = [];
  const bgG: number[] = [];
  const bgB: number[] = [];
  for (let y = Math.round(h * 0.2); y < Math.round(h * 0.7); y += Math.max(4, Math.round(h * 0.02))) {
    for (let x = Math.round(w * 0.6); x < Math.round(w * 0.68); x += Math.max(3, Math.round(w * 0.015))) {
      const i = (y * w + x) * 4;
      bgR.push(imgData[i]);
      bgG.push(imgData[i + 1]);
      bgB.push(imgData[i + 2]);
    }
  }
  if (bgR.length > 0) {
    bgR.sort((a, b) => a - b);
    bgG.sort((a, b) => a - b);
    bgB.sort((a, b) => a - b);
    const mid = Math.floor(bgR.length / 2);
    bg.r = bgR[mid];
    bg.g = bgG[mid];
    bg.b = bgB[mid];
  }

  // 1. Find the bottom edge of the tab bar / optional search bar strictly in top 32% of screen
  let floorY = Math.round(h * 0.13);
  let tabBottomNormY = 120;
  for (const line of lines) {
    const low = line.clean.toLowerCase();
    if (
      line.ymin < 300 &&
      (low.includes('following') || low.includes('followers') || low.includes('suggested'))
    ) {
      tabBottomNormY = Math.max(tabBottomNormY, line.ymax);
    }
  }
  floorY = Math.max(floorY, Math.round(((tabBottomNormY + 8) / 1000) * h));

  // Detect solid full-width divider line right underneath the tab bar (typically y = 140..195 norm)
  const scanDivStart = Math.max(Math.round(h * 0.11), floorY - Math.round(h * 0.02));
  const scanDivEnd = Math.round(h * 0.24);
  for (let y = scanDivStart; y < scanDivEnd; y++) {
    let nonBg = 0;
    let total = 0;
    for (let x = Math.round(w * 0.04); x < Math.round(w * 0.96); x += 3) {
      total++;
      if (pxDistBg(x, y) > 12) nonBg++;
    }
    if (total > 0 && nonBg / total > 0.65) {
      floorY = Math.max(floorY, y + Math.max(4, Math.round(h * 0.008)));
    }
  }

  // 2. If there is a wide rounded Search bar right under the tabs, skip past it
  const searchLine = lines.find(
    (l) => l.ymin * (h / 1000) >= floorY - 8 && l.ymin < 330 && l.clean.toLowerCase().includes('search')
  );
  if (searchLine) {
    floorY = Math.max(floorY, Math.round(((searchLine.ymax + 18) / 1000) * h));
  }

  // 3. Find the clean vertical gutter between circular avatars (left) and profile text (right)
  const rowBandStart = clamp(floorY + Math.round(h * 0.015), 0, h - 1);
  const rowBandEnd = clamp(floorY + Math.round(h * 0.26), rowBandStart + 10, h - 1);
  let gutterEndX = -1;
  let inGutter = false;
  let gutterStartX = -1;
  const maxAllowedNoise = Math.max(1, Math.round(((rowBandEnd - rowBandStart) / 3) * 0.03));

  for (let x = Math.round(w * 0.17); x <= Math.round(w * 0.28); x += 2) {
    let hits = 0;
    for (let y = rowBandStart; y <= rowBandEnd; y += 3) {
      if (pxDistBg(x, y) > 30) hits++;
    }
    if (hits <= maxAllowedNoise) {
      if (!inGutter) {
        inGutter = true;
        gutterStartX = x;
      }
      gutterEndX = x;
    } else if (inGutter && gutterEndX - gutterStartX >= Math.max(4, Math.round(w * 0.01))) {
      break;
    } else {
      inGutter = false;
    }
  }

  const textScanLeft =
    gutterEndX > 0 ? clamp(gutterEndX + 1, Math.round(w * 0.18), Math.round(w * 0.27)) : Math.round(w * 0.21);
  const textScanRight = Math.round(w * 0.65);
  const minTextWidth = Math.max(8, Math.round((textScanRight - textScanLeft) * 0.02));

  // 4. Scan horizontal ink bands inside [textScanLeft .. textScanRight] strictly below floorY
  interface PixelBand {
    y0: number;
    y1: number;
    h: number;
  }
  const bands: PixelBand[] = [];
  const minBandH = Math.max(6, Math.round(h * 0.0055));
  const maxBandH = Math.round(h * 0.035);
  let inBand = false;
  let bStart = 0;

  for (let y = floorY; y < Math.round(h * 0.96); y++) {
    let hits = 0;
    for (let x = textScanLeft; x < textScanRight; x++) {
      if (pxDistBg(x, y) > 35) {
        hits++;
        if (hits >= minTextWidth) break;
      }
    }
    if (hits >= minTextWidth) {
      if (!inBand) {
        inBand = true;
        bStart = y;
      }
    } else if (inBand) {
      const bh = y - bStart;
      if (bh >= minBandH && bh <= maxBandH) {
        bands.push({ y0: bStart, y1: y - 1, h: bh });
      }
      inBand = false;
    }
  }

  // Group into stacked 2-line profile pairs (gap 4px..65px scaled to image height)
  const minGap = Math.max(2, Math.round(h * 0.002));
  const maxGap = Math.round(h * 0.028);
  const pairs: Array<{ top: PixelBand; bottom: PixelBand }> = [];
  for (let i = 0; i < bands.length - 1; i++) {
    const top = bands[i];
    const bottom = bands[i + 1];
    const gap = bottom.y0 - top.y1;
    if (gap >= minGap && gap <= maxGap) {
      pairs.push({ top, bottom });
      i += 1; // skip bottom so pairs don't overlap
    }
  }

  // Require real Following-list evidence: tab cues / buttons, OR >= 3 stacked avatar rows
  if (pairs.length === 0) return null;
  if (!hasTabCue && rightButtonCount < 2 && pairs.length < 3) {
    return null;
  }

  const first = pairs[0];

  // Confirm there really is a non-background element (avatar) on the left of Row 1
  const r1MidY = Math.round((first.top.y0 + first.bottom.y1) / 2);
  let avatarHits = 0;
  for (let x = Math.round(w * 0.06); x < Math.round(w * 0.17); x += 2) {
    if (pxDistBg(x, r1MidY) > 20) avatarHits++;
  }
  if (avatarHits < 3 && !hasTabCue) return null;

  // Measure tight left/right ink bounds for BOTH lines independently inside [textScanLeft .. textScanRight]
  const measureLineX = (b: PixelBand): { x0: number; x1: number } => {
    let minX = w;
    let maxX = 0;
    for (let x = textScanLeft; x < textScanRight; x++) {
      let colHits = 0;
      for (let y = b.y0; y <= b.y1; y++) {
        if (pxDistBg(x, y) > 35) {
          colHits++;
          if (colHits >= 2) break;
        }
      }
      if (colHits >= 2) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
    if (minX >= maxX) {
      return { x0: textScanLeft, x1: Math.round(w * 0.48) };
    }
    return { x0: minX, x1: maxX };
  };

  const topX = measureLineX(first.top);
  const botX = measureLineX(first.bottom);
  // Align both lines to the shared row left edge so stacked text aligns crisply like native TikTok UI
  const sharedLeftPx = Math.min(topX.x0, botX.x0);

  // Extract clean OCR originalText strictly from words inside each line's vertical/horizontal band
  const collectWordsText = (b: PixelBand): string => {
    const yminN = (b.y0 / h) * 1000 - 6;
    const ymaxN = (b.y1 / h) * 1000 + 6;
    const xminN = (textScanLeft / w) * 1000 - 15;
    const xmaxN = (textScanRight / w) * 1000;
    const words: Array<{ text: string; xmin: number }> = [];
    for (const line of lines) {
      for (const wd of line.words) {
        const wMidY = (wd.ymin + wd.ymax) / 2;
        if (wMidY >= yminN && wMidY <= ymaxN && wd.xmin >= xminN && wd.xmax <= xmaxN) {
          words.push({ text: wd.text.trim(), xmin: wd.xmin });
        }
      }
    }
    words.sort((a, b) => a.xmin - b.xmin);
    return words.map((wd) => wd.text).join(' ').trim();
  };

  const topText = collectWordsText(first.top);
  const botText = collectWordsText(first.bottom);

  const toNormX = (px: number) => clamp(Math.round((px / w) * 1000), 0, 995);
  const toNormY = (px: number) => clamp(Math.round((px / h) * 1000), 0, 995);

  const dispYmin = toNormY(first.top.y0);
  const dispYmax = clamp(toNormY(first.top.y1), dispYmin + 8, toNormY(first.bottom.y0) - 1);
  const handleYmin = clamp(toNormY(first.bottom.y0), dispYmax + 1, 990);
  const handleYmax = clamp(toNormY(first.bottom.y1), handleYmin + 8, 1000);

  const displayNameRegion: DetectedTextRegion = {
    ymin: dispYmin,
    xmin: toNormX(sharedLeftPx),
    ymax: dispYmax,
    xmax: clamp(toNormX(topX.x1), toNormX(sharedLeftPx) + 12, 700),
    originalText: topText,
    hasAtPrefix: topText.startsWith('@'),
    align: 'left',
    fontWeight: 'bold',
    enabled: true,
    fontSizeScale: 1,
    offsetX: 0,
    offsetY: 0,
  };

  const handleRegion: DetectedTextRegion = {
    ymin: handleYmin,
    xmin: toNormX(sharedLeftPx),
    ymax: handleYmax,
    xmax: clamp(toNormX(botX.x1), toNormX(sharedLeftPx) + 12, 700),
    originalText: botText,
    hasAtPrefix: botText.startsWith('@'),
    align: 'left',
    fontWeight: 'normal',
    enabled: true,
    fontSizeScale: 1,
    offsetX: 0,
    offsetY: 0,
  };

  return {
    editingMode: 'tiktok-following-display-name',
    displayNameRegion,
    handleRegion,
    profileCount: Math.max(pairs.length, rightButtonCount, 2),
    theme,
    summary: `Detected TikTok Following list Row 1 (${pairs.length} rows found): replaces both lines in the very first profile while keeping all other rows untouched.`,
  };
}

function detectTikTokFollowingList(lines: OcrLineItem[]): DetectedProfileRegions | null {
  const config = PLATFORM_OCR_CONFIG.TikTok;

  // Find header/tab/search floor so we start strictly BELOW "Following | Followers | Suggested | Search"
  let contentFloorY = 120;
  let hasFollowingListCue = false;
  for (const line of lines) {
    const low = line.clean.toLowerCase();
    if (
      line.ymin < 320 &&
      (low.includes('following') ||
        low.includes('followers') ||
        low.includes('suggested') ||
        low.includes('search'))
    ) {
      if (low.includes('following') || low.includes('followers') || low.includes('suggested')) {
        hasFollowingListCue = true;
      }
      if (line.xmax < 720) {
        contentFloorY = Math.max(contentFloorY, line.ymax + 8);
      }
    }
  }

  // Word-level filtering strictly inside the profile text column [180..700]
  // so merged circular avatars (xmin < 100) or right-side "Following" buttons never drop Row 1!
  const textColLines: OcrLineItem[] = [];
  for (const l of lines) {
    if (l.ymin < contentFloorY || l.ymin > 480) continue;
    const colWords = l.words.filter((wd) => wd.xmin >= 175 && wd.xmax <= 700 && wd.text.trim().length > 0);
    if (colWords.length === 0) continue;
    const xmin = Math.min(...colWords.map((wd) => wd.xmin));
    const ymin = Math.min(...colWords.map((wd) => wd.ymin));
    const xmax = Math.max(...colWords.map((wd) => wd.xmax));
    const ymax = Math.max(...colWords.map((wd) => wd.ymax));
    const clean = colWords.map((wd) => wd.text.trim()).join(' ');
    const item: OcrLineItem = {
      text: clean,
      clean,
      confidence: l.confidence,
      xmin,
      ymin,
      xmax,
      ymax,
      height: ymax - ymin,
      width: xmax - xmin,
      words: colWords,
    };
    if (!isUiChromeLine(item, config)) {
      textColLines.push(item);
    }
  }
  const leftLines = textColLines.sort((a, b) => a.ymin - b.ymin);

  // Count how many "Following"/"Follow" buttons appear on the right to boost confidence
  const rightButtonRows = lines.filter((l) => {
    const low = l.clean.toLowerCase();
    return (
      l.xmin >= 580 &&
      l.ymin >= contentFloorY &&
      (low.includes('following') || low.includes('follow') || low.includes('message') || low.includes('friends'))
    );
  }).length;

  // Find stacked pairs: bold display name (top) + smaller username directly underneath (bottom)
  const pairs: Array<{ top: OcrLineItem; bottom: OcrLineItem }> = [];
  for (let i = 0; i < leftLines.length; i++) {
    const top = leftLines[i];
    if (pairs.some((p) => p.bottom === top)) continue;
    for (let j = i + 1; j < leftLines.length; j++) {
      const bottom = leftLines[j];
      const gap = bottom.ymin - top.ymax;
      const xDiff = Math.abs(bottom.xmin - top.xmin);
      if (gap >= -4 && gap <= 42 && xDiff <= 65) {
        pairs.push({ top, bottom });
        break;
      }
      if (gap > 60) break;
    }
  }

  if (pairs.length === 0) return null;
  if (!hasFollowingListCue && rightButtonRows < 1 && pairs.length < 2) {
    return null;
  }

  const first = pairs[0];
  const cleanTop = trimTrailingUiWords(first.top, config);
  const cleanBot = trimTrailingUiWords(first.bottom, config);

  const safeTopYmax = Math.max(
    cleanTop.ymin + 8,
    Math.min(cleanTop.ymax, cleanBot.ymin - 1)
  );

  const displayNameRegion: DetectedTextRegion = {
    ymin: clamp(Math.round(cleanTop.ymin), 0, 990),
    xmin: clamp(Math.round(cleanTop.xmin), 0, 990),
    ymax: clamp(Math.round(safeTopYmax), 8, 999),
    xmax: clamp(Math.round(cleanTop.xmax), 12, 1000),
    originalText: cleanTop.text,
    hasAtPrefix: cleanTop.text.startsWith('@'),
    align: 'left',
    fontWeight: 'bold',
    enabled: true,
    fontSizeScale: 1,
    offsetX: 0,
    offsetY: 0,
  };

  const handleRegion: DetectedTextRegion = {
    ymin: clamp(Math.round(cleanBot.ymin), 0, 990),
    xmin: clamp(Math.round(cleanBot.xmin), 0, 990),
    ymax: clamp(Math.round(cleanBot.ymax), 8, 1000),
    xmax: clamp(Math.round(cleanBot.xmax), 12, 1000),
    originalText: cleanBot.text,
    hasAtPrefix: cleanBot.text.startsWith('@'),
    align: 'left',
    fontWeight: 'normal',
    enabled: true,
    fontSizeScale: 1,
    offsetX: 0,
    offsetY: 0,
  };

  return {
    editingMode: 'tiktok-following-display-name',
    displayNameRegion,
    handleRegion,
    profileCount: Math.max(pairs.length, rightButtonRows, 2),
    theme: 'light',
    summary: `Local OCR detected TikTok Following list: replaces both lines in the first profile ("${cleanTop.text}" bold and "${cleanBot.text}" regular) while keeping all other rows untouched.`,
  };
}

function trimInstagramUiWords(
  line: OcrLineItem,
  config: PlatformOcrConfig
): { xmin: number; ymin: number; xmax: number; ymax: number; text: string } {
  const words = line.words.filter((w) => w.text.trim().length > 0);
  if (words.length === 0) {
    return {
      xmin: line.xmin,
      ymin: line.ymin,
      xmax: line.xmax,
      ymax: line.ymax,
      text: line.clean,
    };
  }

  const kept = words.filter((w) => {
    const raw = w.text.trim();
    const clean = raw.toLowerCase().replace(/[^\w]/g, '');
    // Drop pure punctuation / back-arrow / icon fragments (e.g. "«", "—", "·")
    if (clean.length === 0) return false;
    // Drop right-side action buttons & truncated OCR variants (e.g. "Followin,", "Fallow")
    if (w.xmin >= 640) {
      if (
        config.ignoreWords.has(clean) ||
        /^follow/.test(clean) ||
        /^fallow/.test(clean) ||
        /^messag/.test(clean) ||
        /^request/.test(clean) ||
        clean.length <= 2
      ) {
        return false;
      }
    }
    if (
      clean === 'follow' ||
      clean === 'following' ||
      clean === 'followin' ||
      clean === 'fallow' ||
      clean === 'message' ||
      clean === 'verified'
    ) {
      return false;
    }
    return true;
  });

  // If there is a real word in the main text column, drop tiny avatar/edge fragments far to the left
  const mainLeftTrimmed = kept.filter((w, idx) => {
    if (idx === 0 && kept.length > 1 && w.xmax < 210) {
      const clean = w.text.toLowerCase().replace(/[^\w]/g, '');
      if (clean.length <= 2 || kept[1].xmin - w.xmax >= 25) {
        return false;
      }
    }
    return true;
  });

  const finalWords = mainLeftTrimmed.length > 0 ? mainLeftTrimmed : kept;
  if (finalWords.length === 0) {
    return {
      xmin: line.xmin,
      ymin: line.ymin,
      xmax: line.xmax,
      ymax: line.ymax,
      text: line.clean,
    };
  }

  return {
    xmin: Math.min(...finalWords.map((w) => w.xmin)),
    ymin: Math.min(...finalWords.map((w) => w.ymin)),
    xmax: Math.max(...finalWords.map((w) => w.xmax)),
    ymax: Math.max(...finalWords.map((w) => w.ymax)),
    text: finalWords.map((w) => w.text.trim()).join(' '),
  };
}

function isInstagramCenteredHeader(box: {
  xmin: number;
  ymin: number;
  xmax: number;
  ymax: number;
}): boolean {
  const midX = (box.xmin + box.xmax) / 2;
  // Instagram only centers usernames in the top navigation bar — never in feed/list rows
  return box.ymin <= 115 && box.xmin >= 310 && box.xmax <= 690 && Math.abs(midX - 500) <= 55;
}

function detectStandardProfile(
  lines: OcrLineItem[],
  platform: SocialPlatform
): DetectedProfileRegions | null {
  const config = PLATFORM_OCR_CONFIG[platform] || PLATFORM_OCR_CONFIG.Other;
  const isInstagram = platform === 'Instagram';

  // 1. First look for an explicit @handle word inside the platform's target vertical band
  if (config.preferAtHandle) {
    const atWords: Array<{
      word: OcrLineItem['words'][number];
      line: OcrLineItem;
    }> = [];
    for (const line of lines) {
      if (line.ymin < config.minY || line.ymin > config.maxY) continue;
      for (const word of line.words) {
        const t = word.text.trim();
        if (/^@[a-zA-Z0-9._\-]{2,}$/.test(t)) {
          atWords.push({ word, line });
        }
      }
    }
    if (atWords.length > 0) {
      atWords.sort((a, b) => a.word.ymin - b.word.ymin);
      const best = atWords[0].word;
      const isCentered = isInstagram
        ? isInstagramCenteredHeader(best)
        : best.xmin > 220 && best.xmax < 780 && Math.abs((best.xmin + best.xmax) / 2 - 500) < 90;
      return {
        editingMode: 'default',
        handleRegion: {
          ymin: clamp(Math.round(best.ymin), 0, 990),
          xmin: clamp(Math.round(best.xmin), 0, 990),
          ymax: clamp(Math.round(best.ymax), 8, 1000),
          xmax: clamp(Math.round(best.xmax), 12, 1000),
          originalText: best.text.trim(),
          hasAtPrefix: true,
          align: isCentered ? 'center' : 'left',
          fontWeight: config.defaultBoldHandle ? 'bold' : 'normal',
          enabled: true,
          fontSizeScale: 1,
          offsetX: 0,
          offsetY: 0,
        },
        displayNameRegion: null,
        profileCount: 1,
        theme: 'light',
        summary: `Local OCR detected ${platform} handle "${best.text.trim()}".`,
      };
    }
  }

  // 2. Fallback: topmost clean username/profile text below status bar
  const candidates = lines
    .filter((l) => {
      if (l.ymin < config.minY || l.ymin > config.maxY) return false;
      if (!isInstagram && (l.xmin < 60 || l.xmax > 940)) return false;
      const probe = isInstagram ? trimInstagramUiWords(l, config) : null;
      if (isInstagram && probe) {
        if (probe.xmin < 40 || probe.xmax > 940) return false;
        const clean = probe.text.toLowerCase().trim();
        if (!clean || clean.length < 2) return false;
        const tokens = clean.replace(/[^\w\s]/g, '').split(/\s+/).filter(Boolean);
        if (tokens.length > 0 && tokens.every((t) => config.ignoreWords.has(t))) return false;
        return true;
      }
      return !isUiChromeLine(l, config);
    })
    .sort((a, b) => a.ymin - b.ymin);

  if (candidates.length === 0) return null;
  const best = isInstagram
    ? trimInstagramUiWords(candidates[0], config)
    : trimTrailingUiWords(candidates[0], config);
  const isCentered = isInstagram
    ? isInstagramCenteredHeader(best)
    : best.xmin > 220 && best.xmax < 780 && Math.abs((best.xmin + best.xmax) / 2 - 500) < 100;

  return {
    editingMode: 'default',
    handleRegion: {
      ymin: clamp(Math.round(best.ymin), 0, 990),
      xmin: clamp(Math.round(best.xmin), 0, 990),
      ymax: clamp(Math.round(best.ymax), 8, 1000),
      xmax: clamp(Math.round(best.xmax), 12, 1000),
      originalText: best.text,
      hasAtPrefix: best.text.startsWith('@'),
      align: isCentered ? 'center' : 'left',
      fontWeight: config.defaultBoldHandle ? 'bold' : 'semibold',
      enabled: true,
      fontSizeScale: 1,
      offsetX: 0,
      offsetY: 0,
    },
    displayNameRegion: null,
    profileCount: 1,
    theme: 'light',
    summary: `Local OCR detected ${platform} text "${best.text}".`,
  };
}

let workerPromise: Promise<import('tesseract.js').Worker> | null = null;

async function getSharedTesseractWorker(): Promise<import('tesseract.js').Worker> {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { createWorker } = await import('tesseract.js');
      const worker = await createWorker('eng');
      return worker;
    })().catch((err) => {
      workerPromise = null;
      throw err;
    });
  }
  return workerPromise;
}

/**
 * Runs fast, zero-quota local browser OCR using Tesseract.js inside a Web Worker.
 * Automatically picks the right detection rules for each platform so TikTok Following-list
 * rules never affect Instagram or any other platform.
 */
export async function detectTextRegionsLocally(
  templateUrl: string,
  platform: SocialPlatform
): Promise<{ regions: DetectedProfileRegions | null; theme: 'light' | 'dark'; ocrMs: number }> {
  const start = performance.now();
  const img = await loadTemplateImageCached(templateUrl);
  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;

  // Downscale to max 960px for fast mobile OCR while preserving exact 0..1000 normalized boxes
  const scale = Math.min(1, 960 / Math.max(natW, natH));
  const w = Math.max(1, Math.round(natW * scale));
  const h = Math.max(1, Math.round(natH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return { regions: null, theme: 'light', ocrMs: Math.round(performance.now() - start) };
  }
  ctx.drawImage(img, 0, 0, w, h);
  const theme = detectThemeFromCanvas(canvas);

  try {
    const recognizePromise = (async () => {
      const worker = await getSharedTesseractWorker();
      return worker.recognize(canvas, undefined, { blocks: true });
    })();

    const timeoutPromise = new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error('Local OCR timed out.')), 25000);
    });

    const result = await Promise.race([recognizePromise, timeoutPromise]);
    const blocks = result.data.blocks || [];
    const lines: OcrLineItem[] = [];

    for (const block of blocks) {
      for (const paragraph of block.paragraphs || []) {
        for (const line of paragraph.lines || []) {
          const clean = (line.text || '').replace(/\s+/g, ' ').trim();
          if (!clean) continue;
          const xmin = (line.bbox.x0 / w) * 1000;
          const ymin = (line.bbox.y0 / h) * 1000;
          const xmax = (line.bbox.x1 / w) * 1000;
          const ymax = (line.bbox.y1 / h) * 1000;
          if (xmax - xmin < 12 || ymax - ymin < 6) continue;

          const words = (line.words || [])
            .filter((wd) => wd.text && wd.text.trim())
            .map((wd) => ({
              text: wd.text.trim(),
              xmin: (wd.bbox.x0 / w) * 1000,
              ymin: (wd.bbox.y0 / h) * 1000,
              xmax: (wd.bbox.x1 / w) * 1000,
              ymax: (wd.bbox.y1 / h) * 1000,
              confidence: wd.confidence ?? 0,
            }));

          lines.push({
            text: line.text,
            clean,
            confidence: line.confidence ?? 0,
            xmin,
            ymin,
            xmax,
            ymax,
            height: ymax - ymin,
            width: xmax - xmin,
            words,
          });
        }
      }
    }

    let regions: DetectedProfileRegions | null = null;
    if (PLATFORM_OCR_CONFIG[platform]?.allowFollowingListMode) {
      // 1. Pixel-accurate Row 1 detector first — never skips Row 1 due to emojis or avatar-merged OCR lines
      regions = detectTikTokFirstRowByPixels(canvas, lines, theme);
      // 2. Fallback to word-level OCR pairing if needed
      if (!regions) {
        regions = detectTikTokFollowingList(lines);
      }
    }
    if (!regions) {
      regions = detectStandardProfile(lines, platform);
    }

    if (regions) {
      regions.theme = theme;
      // Measure original font sizes and ink colors at FULL image resolution so generated text is never tiny
      const fullCanvas = document.createElement('canvas');
      fullCanvas.width = natW;
      fullCanvas.height = natH;
      const fullCtx = fullCanvas.getContext('2d', { willReadFrequently: true });
      if (fullCtx) {
        fullCtx.drawImage(img, 0, 0, natW, natH);
        const isDualFollowing =
          platform === 'TikTok' &&
          regions.editingMode === 'tiktok-following-display-name' &&
          regions.displayNameRegion;
        const midY =
          isDualFollowing && regions.displayNameRegion
            ? (regions.displayNameRegion.ymax + regions.handleRegion.ymin) / 2
            : undefined;

        const hMetrics = measureRegionTypographyOnCanvas(
          fullCanvas,
          regions.handleRegion,
          isDualFollowing ? midY : undefined,
          undefined
        );
        regions.handleRegion.measuredFontSizePx = hMetrics.fontSizePx;
        regions.handleRegion.measuredColorHex = hMetrics.colorHex;

        if (regions.displayNameRegion) {
          const m = measureRegionTypographyOnCanvas(
            fullCanvas,
            regions.displayNameRegion,
            undefined,
            midY
          );
          let safeDispSize = m.fontSizePx;
          // If line 1 is a tall emoji box (e.g. 🅱️), keep bold display name naturally proportioned to line 2
          if (isDualFollowing && safeDispSize > Math.round(hMetrics.fontSizePx * 1.15)) {
            safeDispSize = Math.max(hMetrics.fontSizePx, Math.round(hMetrics.fontSizePx * 1.06));
          }
          // If line 1 sampled a bright emoji color (high chroma), use clean theme text color instead
          const fallbackTextHex = theme === 'dark' ? '#F8FAFC' : '#161823';
          const safeDispColor =
            isDualFollowing && rgbHexChroma(m.colorHex) > 65 ? fallbackTextHex : m.colorHex;

          regions.displayNameRegion.measuredFontSizePx = safeDispSize;
          regions.displayNameRegion.measuredColorHex = safeDispColor;
        }
      }
      fullCanvas.width = 0;
      fullCanvas.height = 0;
    }

    return {
      regions,
      theme,
      ocrMs: Math.round(performance.now() - start),
    };
  } catch {
    return {
      regions: null,
      theme,
      ocrMs: Math.round(performance.now() - start),
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Converts a user-drawn 0..1000 bounding box from the manual position picker into
 * saved template coordinates, respecting strict platform isolation rules.
 */
export function buildManualRegions(options: {
  platform: SocialPlatform;
  box: { ymin: number; xmin: number; ymax: number; xmax: number };
  secondBox?: { ymin: number; xmin: number; ymax: number; xmax: number };
  displayMetrics?: { fontSizePx: number; colorHex: string };
  handleMetrics?: { fontSizePx: number; colorHex: string };
  theme: 'light' | 'dark';
  tiktokFollowingMode: boolean;
  hasAtPrefix: boolean;
  secondHasAtPrefix?: boolean;
  fontWeight: 'normal' | 'semibold' | 'bold';
  align: 'left' | 'center';
}): DetectedProfileRegions {
  const ymin = clamp(Math.round(options.box.ymin), 0, 990);
  const ymax = clamp(Math.round(options.box.ymax), ymin + 8, 1000);
  const xmin = clamp(Math.round(options.box.xmin), 0, 990);
  const xmax = clamp(Math.round(options.box.xmax), xmin + 12, 1000);

  if (options.platform === 'TikTok' && options.tiktokFollowingMode) {
    // Use user-positioned second box if provided, otherwise place cleanly beneath line 1
    const boxH = ymax - ymin;
    const raw2 = options.secondBox || {
      ymin: clamp(ymax + 4, ymin + 10, 988),
      xmin,
      ymax: clamp(ymax + 4 + Math.max(10, Math.round(boxH * 0.85)), ymax + 14, 1000),
      xmax,
    };
    const ymin2 = clamp(Math.round(raw2.ymin), 0, 990);
    const ymax2 = clamp(Math.round(raw2.ymax), ymin2 + 8, 1000);
    const xmin2 = clamp(Math.round(raw2.xmin), 0, 990);
    const xmax2 = clamp(Math.round(raw2.xmax), xmin2 + 12, 1000);

    return {
      editingMode: 'tiktok-following-display-name',
      displayNameRegion: {
        ymin,
        xmin,
        ymax,
        xmax,
        originalText: 'First bold display name',
        hasAtPrefix: options.hasAtPrefix,
        align: options.align,
        fontWeight: options.fontWeight === 'normal' ? 'bold' : options.fontWeight,
        enabled: true,
        fontSizeScale: 1,
        offsetX: 0,
        offsetY: 0,
        ...(options.displayMetrics
          ? {
              measuredFontSizePx: options.displayMetrics.fontSizePx,
              measuredColorHex: options.displayMetrics.colorHex,
            }
          : {}),
      },
      handleRegion: {
        ymin: ymin2,
        xmin: xmin2,
        ymax: ymax2,
        xmax: xmax2,
        originalText: 'First regular username',
        hasAtPrefix: Boolean(options.secondHasAtPrefix),
        align: options.align,
        fontWeight: 'normal',
        enabled: true,
        fontSizeScale: 1,
        offsetX: 0,
        offsetY: 0,
        ...(options.handleMetrics
          ? {
              measuredFontSizePx: options.handleMetrics.fontSizePx,
              measuredColorHex: options.handleMetrics.colorHex,
            }
          : {}),
      },
      profileCount: 2,
      theme: options.theme,
      summary:
        'Manual TikTok Following-list positions saved: replaces both lines in the first profile (bold display name and regular username).',
    };
  }

  return {
    editingMode: 'default',
    handleRegion: {
      ymin,
      xmin,
      ymax,
      xmax,
      originalText: '',
      hasAtPrefix: options.hasAtPrefix,
      align: options.align,
      fontWeight: options.fontWeight,
      enabled: true,
      fontSizeScale: 1,
      offsetX: 0,
      offsetY: 0,
      ...(options.handleMetrics
        ? {
            measuredFontSizePx: options.handleMetrics.fontSizePx,
            measuredColorHex: options.handleMetrics.colorHex,
          }
        : {}),
    },
    displayNameRegion: null,
    profileCount: 1,
    theme: options.theme,
    summary: `Manual ${options.platform} text position saved.`,
  };
}
