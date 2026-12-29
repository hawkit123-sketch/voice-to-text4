export const SOCIAL_PLATFORMS = [
  'TikTok',
  'Instagram',
  'Facebook',
  'LinkedIn',
  'X (Twitter)',
  'YouTube',
  'Snapchat',
  'Other',
] as const;

export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];

export interface ParsedSocialUrl {
  valid: boolean;
  normalizedUrl: string;
  platform: SocialPlatform | null;
  username: string | null; // bare identifier without '@'
  handle: string | null; // formatted with '@' (or bare name for LinkedIn/FB id)
  displayName: string; // clean display name candidate
  reason?: string;
}

/**
 * Normalized bounding box in 0..1000 image coordinate space.
 * [ymin, xmin, ymax, xmax]
 */
export interface DetectedTextRegion {
  ymin: number;
  xmin: number;
  ymax: number;
  xmax: number;
  originalText: string;
  hasAtPrefix: boolean;
  align: 'left' | 'center';
  fontWeight: 'normal' | 'semibold' | 'bold';
  enabled: boolean;
  fontSizeScale?: number; // multiplier around measured size (0.7..1.4)
  offsetX?: number; // pixel nudge in normalized 0..1000 space
  offsetY?: number; // pixel nudge in normalized 0..1000 space
  /** Cached exact pixel font size measured from original template dimensions. */
  measuredFontSizePx?: number;
  /** Cached exact sampled ink color (#RRGGBB) from the original template text. */
  measuredColorHex?: string;
}

export interface DetectedProfileRegions {
  handleRegion: DetectedTextRegion;
  displayNameRegion: DetectedTextRegion | null;
  profileCount: number;
  theme: 'light' | 'dark';
  summary: string;
  /**
   * Dedicated editing mode:
   * - 'tiktok-following-display-name': TikTok Following-list mode replacing BOTH the first
   *   profile's bold display name (line 1) AND regular username underneath (line 2) with the
   *   extracted URL username, each keeping its own original font size, weight, and spacing.
   * - 'default': standard profile/handle editing for Instagram and other platforms.
   */
  editingMode?: 'default' | 'tiktok-following-display-name';
}

export interface ScreenshotTemplate {
  id: string;
  title: string;
  platform: SocialPlatform;
  filename: string;
  originalFilename: string;
  mimeType: 'image/png' | 'image/jpeg';
  sizeBytes: number;
  width: number;
  height: number;
  url: string;
  storagePath?: string;
  uploadedBy?: string | null;
  storageBackend?: 'supabase' | 'local-disk';
  cachedRegions?: DetectedProfileRegions;
  createdAt: string;
  updatedAt: string;
}

export const EDITOR_FONT_FAMILIES = [
  { id: 'Noto Sans', label: 'Noto Sans (Clean)', css: '"Noto Sans", "Liberation Sans", "DejaVu Sans", sans-serif' },
  { id: 'Liberation Sans', label: 'Liberation Sans (Modern)', css: '"Liberation Sans", "Noto Sans", sans-serif' },
  { id: 'DejaVu Sans', label: 'DejaVu Sans (Wide)', css: '"DejaVu Sans", "Noto Sans", sans-serif' },
  { id: 'DejaVu Serif', label: 'DejaVu Serif (Editorial)', css: '"DejaVu Serif", Georgia, serif' },
  { id: 'JetBrains Mono', label: 'JetBrains Mono (Mono)', css: '"JetBrains Mono", monospace' },
] as const;

export type EditorFontFamily = (typeof EDITOR_FONT_FAMILIES)[number]['id'];

export interface FloatingTextLayer {
  id: string;
  role: 'handle' | 'display-name' | 'custom';
  text: string;
  /** Exact center point in original screenshot pixel coordinates (0..baseWidth, 0..baseHeight) */
  x: number;
  y: number;
  fontSize: number; // px in original screenshot coordinate space
  fontFamily: EditorFontFamily;
  fontWeight: '400' | '500' | '600' | '700';
  color: string; // #RRGGBB
  textAlign: 'left' | 'center' | 'right';
  letterSpacing: number; // px
  opacity: number; // 0.05..1
  textShadow: boolean;
  backgroundColor: string; // #RRGGBB
  transparentBg: boolean;
  rotation: number; // degrees (-180..180)
  paddingX: number; // px when background is visible
  paddingY: number; // px when background is visible
  borderRadius: number; // px when background is visible
}

export interface GeneratedScreenshot {
  id: string;
  sourceUrl: string;
  platform: SocialPlatform;
  username: string;
  handle: string;
  displayNameUsed: string;
  templateId: string;
  templateTitle: string;
  pngFilename: string;
  jpgFilename: string;
  pngUrl: string;
  jpgUrl: string;
  pngSizeBytes: number;
  jpgSizeBytes: number;
  width: number;
  height: number;
  baseFilename?: string;
  baseUrl?: string;
  baseWidth?: number;
  baseHeight?: number;
  layers?: FloatingTextLayer[];
  processingMs: number;
  includeDisclosureBar: boolean;
  regions: DetectedProfileRegions;
  engine: 'gemini-vision-sharp' | 'manual-region-sharp';
  createdAt: string;
}

export interface DownloadHistoryEntry {
  id: string;
  generationId: string;
  platform: SocialPlatform;
  handle: string;
  templateTitle: string;
  format: 'png' | 'jpg';
  filename: string;
  sizeBytes: number;
  downloadUrl: string;
  downloadedAt: string;
}

export interface SocialDbStatus {
  configured: boolean;
  reachable: boolean;
  schemaReady: boolean;
  storageReady: boolean;
  bucketName: string;
  tableName: string;
  templatesInSupabase: number;
  activeBackend: 'supabase' | 'local-disk';
  lastSyncedAt: string | null;
  lastError: string | null;
  schemaSql: string;
}

export interface AuthState {
  authenticated: boolean;
  isAdmin: boolean;
  actor: string | null;
  authMode: 'none' | 'passcode' | 'supabase';
  needsAdminSetup: boolean;
  passcodeAuthEnabled: boolean;
  supabaseAuthEnabled: boolean;
  supabaseConfigured: boolean;
}

export interface SocialWorkspacePayload {
  templates: ScreenshotTemplate[];
  generations: GeneratedScreenshot[];
  downloads: DownloadHistoryEntry[];
  dbStatus: SocialDbStatus;
  geminiConfigured: boolean;
}
