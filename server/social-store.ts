import fs from 'fs';
import path from 'path';
import type {
  DetectedProfileRegions,
  DownloadHistoryEntry,
  GeneratedScreenshot,
  ScreenshotTemplate,
  SocialDbStatus,
  SocialPlatform,
} from '../src/types/social.ts';
import { getSupabaseAdminClient, getSupabaseStatus } from './supabase.ts';

export const SOCIAL_DATA_DIR = path.resolve(process.cwd(), 'data', 'social');
export const SOCIAL_TEMPLATES_DIR = path.join(SOCIAL_DATA_DIR, 'templates');
export const SOCIAL_GENERATED_DIR = path.join(SOCIAL_DATA_DIR, 'generated');
export const SOCIAL_STORE_PATH = path.join(SOCIAL_DATA_DIR, 'store.json');
const SOCIAL_STORE_BACKUP_PATH = path.join(SOCIAL_DATA_DIR, 'store.json.bak');

export const SOCIAL_TEMPLATE_BUCKET = 'social-screenshot-templates';
export const SOCIAL_TEMPLATE_TABLE = 'screenshot_templates';
export const SOCIAL_LEGACY_TEMPLATE_TABLE = 'social_templates';
export const SOCIAL_LEGACY_STORAGE_BUCKET = 'social-media';

const SOCIAL_SCHEMA_PATH = path.resolve(process.cwd(), 'supabase', 'social_schema.sql');
const LEGACY_TABLES = ['social_generations', 'social_downloads'] as const;

const ALLOWED_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg']);

export interface SocialStoreData {
  templates: ScreenshotTemplate[];
  generations: GeneratedScreenshot[];
  downloads: DownloadHistoryEntry[];
}

interface ScreenshotTemplateRow {
  id: string;
  title: string;
  platform: SocialPlatform;
  storage_path: string;
  image_url: string;
  original_filename: string;
  file_type: 'image/png' | 'image/jpeg';
  file_size: number;
  width: number | null;
  height: number | null;
  cached_regions: DetectedProfileRegions | null;
  created_at: string;
  updated_at: string;
  uploaded_by: string | null;
}

function emptyStore(): SocialStoreData {
  return {
    templates: [],
    generations: [],
    downloads: [],
  };
}

export function ensureSocialDirs(): void {
  for (const dir of [SOCIAL_DATA_DIR, SOCIAL_TEMPLATES_DIR, SOCIAL_GENERATED_DIR]) {
    if (!fs.existsSync(/*turbopackIgnore: true*/ dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

export function resolveSafeSocialPath(
  category: 'templates' | 'generated',
  filename: string
): string | null {
  if (!filename || typeof filename !== 'string') return null;
  const clean = path.basename(filename);
  if (clean !== filename || clean.includes('..') || clean.includes('/') || clean.includes('\\')) {
    return null;
  }
  const ext = path.extname(clean).toLowerCase();
  if (!ALLOWED_IMAGE_EXTS.has(ext)) return null;
  const baseDir = category === 'templates' ? SOCIAL_TEMPLATES_DIR : SOCIAL_GENERATED_DIR;
  const resolved = path.resolve(baseDir, clean);
  if (!resolved.startsWith(baseDir + path.sep)) return null;
  return resolved;
}

export function sanitizeTemplateStoragePath(raw: string | undefined, fallbackFilename: string): string {
  const safeName = path.basename(fallbackFilename);
  if (!raw || typeof raw !== 'string') {
    return `templates/${safeName}`;
  }
  const normalized = raw.replace(/\\/g, '/').replace(/^\/+/, '');
  if (normalized.includes('..')) {
    return `templates/${safeName}`;
  }
  if (!normalized.startsWith('templates/')) {
    return `templates/${safeName}`;
  }
  const filePart = normalized.slice('templates/'.length);
  if (!filePart || filePart.includes('/')) {
    return `templates/${safeName}`;
  }
  const ext = path.extname(filePart).toLowerCase();
  if (!ALLOWED_IMAGE_EXTS.has(ext)) {
    return `templates/${safeName}`;
  }
  return `templates/${filePart}`;
}

/**
 * Verifies real image magic bytes (PNG or JPEG) so spoofed uploads are rejected.
 */
export function detectImageMimeFromBytes(buf: Buffer): 'image/png' | 'image/jpeg' | null {
  if (buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  return null;
}

function parseStoreFile(filePath: string): SocialStoreData | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<SocialStoreData>;
    return {
      templates: Array.isArray(parsed.templates) ? parsed.templates : [],
      generations: Array.isArray(parsed.generations) ? parsed.generations : [],
      downloads: Array.isArray(parsed.downloads) ? parsed.downloads : [],
    };
  } catch {
    return null;
  }
}

export function loadSocialStore(): SocialStoreData {
  ensureSocialDirs();
  const primary = parseStoreFile(SOCIAL_STORE_PATH);
  if (primary) return primary;
  const backup = parseStoreFile(SOCIAL_STORE_BACKUP_PATH);
  if (backup) return backup;
  return emptyStore();
}

export function removeLocalSocialFile(category: 'templates' | 'generated', filename?: string): void {
  if (!filename) return;
  const target = resolveSafeSocialPath(category, filename);
  if (target && fs.existsSync(/*turbopackIgnore: true*/ target)) {
    try {
      fs.unlinkSync(target);
    } catch {
      // ignore disk cleanup error
    }
  }
}

/**
 * Legacy helper preserved for generated mockup files and history routes only.
 * Shared templates always use the awaited uploadTemplateToSupabase / deleteTemplateFromSupabase APIs.
 */
export function removeSocialFile(category: 'templates' | 'generated', filename?: string): void {
  if (!filename) return;
  removeLocalSocialFile(category, filename);
  if (category === 'generated') {
    const client = getSupabaseAdminClient();
    if (client && probeCache.reachable) {
      void client.storage.from(SOCIAL_LEGACY_STORAGE_BUCKET).remove([`generated/${filename}`]);
    }
  }
}

/**
 * Legacy helper preserved for generated mockup uploads only.
 * Shared templates always use uploadTemplateToSupabase (bucket: social-screenshot-templates).
 */
export function uploadSocialMediaToStorage(
  category: 'templates' | 'generated',
  filename: string,
  fullPath: string,
  mimeType: string
): void {
  if (category !== 'generated') return;
  const client = getSupabaseAdminClient();
  if (!client || !probeCache.reachable) return;
  try {
    const data = fs.readFileSync(fullPath);
    void client.storage
      .from(SOCIAL_LEGACY_STORAGE_BUCKET)
      .upload(`generated/${filename}`, data, { contentType: mimeType, upsert: true });
  } catch {
    // ignore background backup failures for generated mockups
  }
}

/**
 * Legacy helper preserved for deleting rows from social_generations / social_downloads.
 */
export function deleteSocialRowInSupabase(
  table: 'social_generations' | 'social_downloads',
  id: string
): void {
  const client = getSupabaseAdminClient();
  if (!client || !probeCache.legacyTablesReady) return;
  void client.from(table).delete().eq('id', id);
}

function mapRowToTemplate(row: ScreenshotTemplateRow): ScreenshotTemplate {
  const filename = path.basename(row.storage_path || row.image_url || `${row.id}.png`);
  return {
    id: row.id,
    title: row.title,
    platform: row.platform,
    filename,
    originalFilename: row.original_filename || filename,
    mimeType: row.file_type === 'image/png' ? 'image/png' : 'image/jpeg',
    sizeBytes: Number(row.file_size) || 0,
    width: Number(row.width) || 0,
    height: Number(row.height) || 0,
    // Always route preview through our server proxy so private buckets work seamlessly on every device.
    url: `/api/social/media/templates/${filename}`,
    storagePath: row.storage_path,
    uploadedBy: row.uploaded_by ?? null,
    storageBackend: 'supabase',
    cachedRegions: row.cached_regions ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

let cachedSchemaSql: string | null = null;
function readSchemaSql(): string {
  if (cachedSchemaSql !== null) return cachedSchemaSql;
  try {
    cachedSchemaSql = fs.readFileSync(SOCIAL_SCHEMA_PATH, 'utf8');
  } catch {
    cachedSchemaSql = '';
  }
  return cachedSchemaSql;
}

let probeCache: {
  checkedAt: number;
  reachable: boolean;
  schemaReady: boolean;
  activeTable: 'screenshot_templates' | 'social_templates' | null;
  storageReady: boolean;
  templatesInSupabase: number;
  legacyTablesReady: boolean;
  lastError: string | null;
} = {
  checkedAt: 0,
  reachable: false,
  schemaReady: false,
  activeTable: null,
  storageReady: false,
  templatesInSupabase: 0,
  legacyTablesReady: false,
  lastError: null,
};

let lastSyncedAt: string | null = null;
let hydratePromise: Promise<void> | null = null;

function isMissingTableError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === 'PGRST205' ||
    error.code === '42P01' ||
    Boolean(error.message?.includes('schema cache')) ||
    Boolean(error.message?.includes('does not exist'))
  );
}

export async function probeSocialSupabase(force = false) {
  const now = Date.now();
  if (!force && now - probeCache.checkedAt < 15000) {
    return probeCache;
  }
  const env = getSupabaseStatus();
  const client = getSupabaseAdminClient();
  if (!env.configured || !client) {
    const reason = !env.hasUrl
      ? 'Supabase is not configured. Add SUPABASE_URL and SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) in Settings > Secrets.'
      : !env.hasSecretKey
        ? 'SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) is not set. Permanent template uploads require server-side Supabase credentials.'
        : 'Supabase environment variables are incomplete.';
    probeCache = {
      checkedAt: now,
      reachable: false,
      schemaReady: false,
      activeTable: null,
      storageReady: false,
      templatesInSupabase: 0,
      legacyTablesReady: false,
      lastError: reason,
    };
    return probeCache;
  }

  let reachable = false;
  let schemaReady = false;
  let activeTable: 'screenshot_templates' | 'social_templates' | null = null;
  let storageReady = false;
  let templatesInSupabase = 0;
  let legacyTablesReady = true;
  let fatalError: string | null = null;

  const tplCheck = await client
    .from(SOCIAL_TEMPLATE_TABLE)
    .select('id')
    .limit(1);

  if (!tplCheck.error) {
    reachable = true;
    schemaReady = true;
    activeTable = 'screenshot_templates';
    const countRes = await client
      .from(SOCIAL_TEMPLATE_TABLE)
      .select('id', { count: 'exact', head: true });
    templatesInSupabase = countRes.count ?? 0;
  } else if (isMissingTableError(tplCheck.error)) {
    reachable = true;
    // Check existing social_templates table as fallback so pre-existing databases work immediately
    const legacyTplCheck = await client
      .from(SOCIAL_LEGACY_TEMPLATE_TABLE)
      .select('id')
      .limit(1);
    if (!legacyTplCheck.error) {
      schemaReady = true;
      activeTable = 'social_templates';
      const countRes = await client
        .from(SOCIAL_LEGACY_TEMPLATE_TABLE)
        .select('id', { count: 'exact', head: true });
      templatesInSupabase = countRes.count ?? 0;
    } else if (!isMissingTableError(legacyTplCheck.error)) {
      fatalError = legacyTplCheck.error.message || 'Could not reach Supabase.';
    }
  } else {
    fatalError = tplCheck.error.message || 'Could not reach Supabase.';
  }

  if (reachable) {
    for (const table of LEGACY_TABLES) {
      const { error } = await client.from(table).select('id').limit(1);
      if (error) {
        legacyTablesReady = false;
      }
    }

    const { data: buckets, error: bucketsErr } = await client.storage.listBuckets();
    if (!bucketsErr && Array.isArray(buckets)) {
      storageReady = buckets.some((b) => b.name === SOCIAL_TEMPLATE_BUCKET);
      if (!storageReady) {
        const { error: createErr } = await client.storage.createBucket(SOCIAL_TEMPLATE_BUCKET, {
          public: false,
          fileSizeLimit: 15 * 1024 * 1024,
          allowedMimeTypes: ['image/png', 'image/jpeg'],
        });
        if (!createErr || createErr.message?.toLowerCase().includes('already exists')) {
          storageReady = true;
        } else {
          fatalError = fatalError || `Could not create Storage bucket "${SOCIAL_TEMPLATE_BUCKET}": ${createErr.message}`;
        }
      }
    } else if (bucketsErr) {
      fatalError = fatalError || `Could not verify Storage bucket "${SOCIAL_TEMPLATE_BUCKET}": ${bucketsErr.message}`;
    }
  }

  probeCache = {
    checkedAt: now,
    reachable,
    schemaReady: reachable && schemaReady,
    activeTable,
    storageReady,
    templatesInSupabase,
    legacyTablesReady,
    lastError: fatalError
      ? fatalError
      : !schemaReady
        ? `Connected to Supabase Storage ("${SOCIAL_TEMPLATE_BUCKET}"). Run supabase/social_schema.sql in Supabase SQL Editor anytime to also store records in "${SOCIAL_TEMPLATE_TABLE}". Templates currently save permanently on server disk and Storage.`
        : !storageReady
          ? `Storage bucket "${SOCIAL_TEMPLATE_BUCKET}" is not ready yet.`
          : null,
  };
  return probeCache;
}

export async function getSocialDbStatus(forceProbe = false): Promise<SocialDbStatus> {
  const env = getSupabaseStatus();
  const probe = await probeSocialSupabase(forceProbe);
  return {
    configured: env.configured,
    reachable: probe.reachable,
    schemaReady: probe.schemaReady,
    storageReady: probe.storageReady,
    bucketName: SOCIAL_TEMPLATE_BUCKET,
    tableName: probe.activeTable || SOCIAL_TEMPLATE_TABLE,
    templatesInSupabase: probe.templatesInSupabase,
    activeBackend: probe.schemaReady || probe.storageReady ? 'supabase' : 'local-disk',
    lastSyncedAt,
    lastError: probe.lastError,
    schemaSql: readSchemaSql(),
  };
}

/**
 * Ensures Supabase is fully configured and ready for permanent template storage.
 * Throws a descriptive error so callers never pretend a failed upload succeeded.
 */
async function requireReadySupabase() {
  let probe = await probeSocialSupabase(false);
  if (!probe.schemaReady || !probe.storageReady) {
    probe = await probeSocialSupabase(true);
  }
  const client = getSupabaseAdminClient();
  if (!client || !probe.reachable) {
    throw new Error(
      probe.lastError ||
        'Supabase is not configured or unreachable. Configure SUPABASE_URL and SUPABASE_SECRET_KEY in Settings > Secrets.'
    );
  }
  if (!probe.schemaReady) {
    throw new Error(
      `Supabase table "${SOCIAL_TEMPLATE_TABLE}" does not exist yet. Run supabase/social_schema.sql in your Supabase SQL Editor first.`
    );
  }
  if (!probe.storageReady) {
    throw new Error(
      `Supabase Storage bucket "${SOCIAL_TEMPLATE_BUCKET}" is unavailable. Run supabase/social_schema.sql in your Supabase SQL Editor first.`
    );
  }
  return client;
}

export async function fetchTemplatesFromSupabase(): Promise<ScreenshotTemplate[]> {
  const client = getSupabaseAdminClient();
  const probe = await probeSocialSupabase(false);
  if (!client || !probe.schemaReady || !probe.activeTable) return [];

  if (probe.activeTable === 'screenshot_templates') {
    const { data, error } = await client
      .from(SOCIAL_TEMPLATE_TABLE)
      .select(
        'id, title, platform, storage_path, image_url, original_filename, file_type, file_size, width, height, cached_regions, created_at, updated_at, uploaded_by'
      )
      .order('created_at', { ascending: false });

    if (error || !Array.isArray(data)) {
      throw new Error(error?.message || 'Could not load templates from Supabase.');
    }

    probeCache.templatesInSupabase = data.length;
    return (data as ScreenshotTemplateRow[]).map(mapRowToTemplate);
  }

  const { data, error } = await client
    .from(SOCIAL_LEGACY_TEMPLATE_TABLE)
    .select('data')
    .order('created_at', { ascending: false });

  if (error || !Array.isArray(data)) {
    throw new Error(error?.message || 'Could not load templates from Supabase.');
  }

  const mapped = (data as Array<{ data: ScreenshotTemplate }>)
    .map((r) => r.data)
    .filter((t): t is ScreenshotTemplate => Boolean(t && t.id && t.filename))
    .map((t) => ({
      ...t,
      url: `/api/social/media/templates/${t.filename}`,
      storagePath: t.storagePath || `templates/${t.filename}`,
      storageBackend: 'supabase' as const,
    }));
  probeCache.templatesInSupabase = mapped.length;
  return mapped;
}

/**
 * Saves an uploaded screenshot template permanently using the connected Supabase Storage bucket
 * (`social-screenshot-templates`), the active Supabase table (`screenshot_templates` or
 * `social_templates` if available), and persistent server disk (`data/social/templates`).
 * Rolls back Storage uploads if a database insert fails so no orphan files are left behind.
 */
export async function saveTemplatePermanently(params: {
  id: string;
  title: string;
  platform: SocialPlatform;
  filename: string;
  originalFilename: string;
  mimeType: 'image/png' | 'image/jpeg';
  buffer: Buffer;
  width: number;
  height: number;
  uploadedBy?: string | null;
  cachedRegions?: DetectedProfileRegions;
}): Promise<{ template: ScreenshotTemplate; savedToSupabaseStorage: boolean; savedToSupabaseDb: boolean }> {
  const probe = await probeSocialSupabase(!probeCache.schemaReady || !probeCache.storageReady);
  const client = getSupabaseAdminClient();
  const storagePath = `templates/${params.filename}`;
  const now = new Date().toISOString();
  const imageUrl = `/api/social/media/templates/${params.filename}`;

  let savedToSupabaseStorage = false;
  let savedToSupabaseDb = false;

  // 1. Upload actual image file to connected Supabase Storage bucket when available
  if (client && probe.storageReady) {
    const { error: uploadErr } = await client.storage
      .from(SOCIAL_TEMPLATE_BUCKET)
      .upload(storagePath, params.buffer, {
        contentType: params.mimeType,
        upsert: true,
        cacheControl: '31536000',
      });
    if (uploadErr) {
      throw new Error(
        `Failed to save "${params.originalFilename}" to Supabase Storage bucket "${SOCIAL_TEMPLATE_BUCKET}": ${uploadErr.message}`
      );
    }
    savedToSupabaseStorage = true;
  }

  const baseTemplate: ScreenshotTemplate = {
    id: params.id,
    title: params.title,
    platform: params.platform,
    filename: params.filename,
    originalFilename: params.originalFilename,
    mimeType: params.mimeType,
    sizeBytes: params.buffer.length,
    width: params.width,
    height: params.height,
    url: imageUrl,
    storagePath,
    uploadedBy: params.uploadedBy ?? null,
    storageBackend: savedToSupabaseStorage ? 'supabase' : 'local-disk',
    cachedRegions: params.cachedRegions,
    createdAt: now,
    updatedAt: now,
  };

  // 2. Save metadata record into the active Supabase table (if present)
  if (client && probe.schemaReady && probe.activeTable === 'screenshot_templates') {
    const { data, error: dbErr } = await client
      .from(SOCIAL_TEMPLATE_TABLE)
      .insert({
        id: params.id,
        title: params.title,
        platform: params.platform,
        storage_path: storagePath,
        image_url: imageUrl,
        original_filename: params.originalFilename,
        file_type: params.mimeType,
        file_size: params.buffer.length,
        width: params.width,
        height: params.height,
        cached_regions: params.cachedRegions ?? null,
        created_at: now,
        updated_at: now,
        uploaded_by: params.uploadedBy ?? null,
      })
      .select(
        'id, title, platform, storage_path, image_url, original_filename, file_type, file_size, width, height, cached_regions, created_at, updated_at, uploaded_by'
      )
      .single();

    if (dbErr || !data) {
      if (savedToSupabaseStorage) {
        await client.storage.from(SOCIAL_TEMPLATE_BUCKET).remove([storagePath]);
      }
      throw new Error(
        `Failed to save "${params.title}" to Supabase table "${SOCIAL_TEMPLATE_TABLE}": ${dbErr?.message || 'Unknown database error.'}`
      );
    }
    savedToSupabaseDb = true;
    probeCache.templatesInSupabase = Math.max(0, probeCache.templatesInSupabase + 1);
    lastSyncedAt = new Date().toISOString();

    ensureSocialDirs();
    const localPath = resolveSafeSocialPath('templates', params.filename);
    if (localPath) {
      try {
        fs.writeFileSync(localPath, params.buffer);
      } catch {
        // non-fatal: stored permanently in Supabase
      }
    }
    return {
      template: mapRowToTemplate(data as ScreenshotTemplateRow),
      savedToSupabaseStorage,
      savedToSupabaseDb,
    };
  }

  if (client && probe.schemaReady && probe.activeTable === 'social_templates') {
    const { error: dbErr } = await client.from(SOCIAL_LEGACY_TEMPLATE_TABLE).upsert(
      {
        id: params.id,
        title: params.title,
        platform: params.platform,
        filename: params.filename,
        created_at: now,
        updated_at: now,
        data: { ...baseTemplate, storageBackend: 'supabase' },
      },
      { onConflict: 'id' }
    );
    if (dbErr) {
      if (savedToSupabaseStorage) {
        await client.storage.from(SOCIAL_TEMPLATE_BUCKET).remove([storagePath]);
      }
      throw new Error(
        `Failed to save "${params.title}" to Supabase table "${SOCIAL_LEGACY_TEMPLATE_TABLE}": ${dbErr.message}`
      );
    }
    savedToSupabaseDb = true;
    probeCache.templatesInSupabase = Math.max(0, probeCache.templatesInSupabase + 1);
    lastSyncedAt = new Date().toISOString();
  }

  // 3. Always write image bytes to persistent server disk for instant generation and local durability
  ensureSocialDirs();
  const localPath = resolveSafeSocialPath('templates', params.filename);
  if (localPath) {
    fs.writeFileSync(localPath, params.buffer);
  }

  return {
    template: {
      ...baseTemplate,
      storageBackend: savedToSupabaseStorage || savedToSupabaseDb ? 'supabase' : 'local-disk',
    },
    savedToSupabaseStorage,
    savedToSupabaseDb,
  };
}

/**
 * Updates a template record (and optional replacement image) across Supabase Storage,
 * the active Supabase table (if present), and persistent server disk.
 */
export async function updateTemplatePermanently(params: {
  id: string;
  current: ScreenshotTemplate;
  patch: {
    title?: string;
    platform?: SocialPlatform;
    cachedRegions?: DetectedProfileRegions | null;
  };
  replacement?: {
    filename: string;
    originalFilename: string;
    mimeType: 'image/png' | 'image/jpeg';
    buffer: Buffer;
    width: number;
    height: number;
  };
}): Promise<ScreenshotTemplate> {
  const probe = await probeSocialSupabase(false);
  const client = getSupabaseAdminClient();
  const now = new Date().toISOString();
  const oldStoragePath = sanitizeTemplateStoragePath(
    params.current.storagePath,
    params.current.filename
  );
  let newStoragePath: string | null = null;
  let uploadedNewToStorage = false;

  if (params.replacement && client && probe.storageReady) {
    newStoragePath = `templates/${params.replacement.filename}`;
    const { error: uploadErr } = await client.storage
      .from(SOCIAL_TEMPLATE_BUCKET)
      .upload(newStoragePath, params.replacement.buffer, {
        contentType: params.replacement.mimeType,
        upsert: true,
        cacheControl: '31536000',
      });
    if (uploadErr) {
      throw new Error(`Failed to upload replacement image to Supabase Storage: ${uploadErr.message}`);
    }
    uploadedNewToStorage = true;
  }

  const nextTemplate: ScreenshotTemplate = {
    ...params.current,
    title: params.patch.title !== undefined ? params.patch.title : params.current.title,
    platform: params.patch.platform !== undefined ? params.patch.platform : params.current.platform,
    cachedRegions: params.replacement
      ? undefined
      : params.patch.cachedRegions === null
        ? undefined
        : params.patch.cachedRegions !== undefined
          ? params.patch.cachedRegions
          : params.current.cachedRegions,
    updatedAt: now,
  };

  if (params.replacement) {
    nextTemplate.filename = params.replacement.filename;
    nextTemplate.originalFilename = params.replacement.originalFilename;
    nextTemplate.mimeType = params.replacement.mimeType;
    nextTemplate.sizeBytes = params.replacement.buffer.length;
    nextTemplate.width = params.replacement.width;
    nextTemplate.height = params.replacement.height;
    nextTemplate.url = `/api/social/media/templates/${params.replacement.filename}`;
    nextTemplate.storagePath = `templates/${params.replacement.filename}`;
  }

  if (client && probe.schemaReady && probe.activeTable === 'screenshot_templates') {
    const updatePayload: Record<string, unknown> = {
      updated_at: now,
      title: nextTemplate.title,
      platform: nextTemplate.platform,
      cached_regions: nextTemplate.cachedRegions ?? null,
    };
    if (params.replacement) {
      updatePayload.storage_path = nextTemplate.storagePath;
      updatePayload.image_url = nextTemplate.url;
      updatePayload.original_filename = nextTemplate.originalFilename;
      updatePayload.file_type = nextTemplate.mimeType;
      updatePayload.file_size = nextTemplate.sizeBytes;
      updatePayload.width = nextTemplate.width;
      updatePayload.height = nextTemplate.height;
    }

    const { data, error: dbErr } = await client
      .from(SOCIAL_TEMPLATE_TABLE)
      .update(updatePayload)
      .eq('id', params.id)
      .select(
        'id, title, platform, storage_path, image_url, original_filename, file_type, file_size, width, height, cached_regions, created_at, updated_at, uploaded_by'
      )
      .single();

    if (dbErr || !data) {
      if (uploadedNewToStorage && newStoragePath) {
        await client.storage.from(SOCIAL_TEMPLATE_BUCKET).remove([newStoragePath]);
      }
      throw new Error(
        `Failed to update template in Supabase table "${SOCIAL_TEMPLATE_TABLE}": ${dbErr?.message || 'Unknown database error.'}`
      );
    }

    if (params.replacement) {
      ensureSocialDirs();
      const newLocal = resolveSafeSocialPath('templates', params.replacement.filename);
      if (newLocal) {
        try {
          fs.writeFileSync(newLocal, params.replacement.buffer);
        } catch {
          // non-fatal
        }
      }
      if (newStoragePath && oldStoragePath !== newStoragePath) {
        await client.storage.from(SOCIAL_TEMPLATE_BUCKET).remove([oldStoragePath]);
      }
      removeLocalSocialFile('templates', params.current.filename);
    }
    lastSyncedAt = new Date().toISOString();
    return mapRowToTemplate(data as ScreenshotTemplateRow);
  }

  if (client && probe.schemaReady && probe.activeTable === 'social_templates') {
    const { error: dbErr } = await client.from(SOCIAL_LEGACY_TEMPLATE_TABLE).upsert(
      {
        id: nextTemplate.id,
        title: nextTemplate.title,
        platform: nextTemplate.platform,
        filename: nextTemplate.filename,
        created_at: nextTemplate.createdAt,
        updated_at: now,
        data: { ...nextTemplate, storageBackend: 'supabase' },
      },
      { onConflict: 'id' }
    );
    if (dbErr) {
      if (uploadedNewToStorage && newStoragePath) {
        await client.storage.from(SOCIAL_TEMPLATE_BUCKET).remove([newStoragePath]);
      }
      throw new Error(
        `Failed to update template in Supabase table "${SOCIAL_LEGACY_TEMPLATE_TABLE}": ${dbErr.message}`
      );
    }
    nextTemplate.storageBackend = 'supabase';
    lastSyncedAt = new Date().toISOString();
  }

  if (params.replacement) {
    ensureSocialDirs();
    const newLocal = resolveSafeSocialPath('templates', params.replacement.filename);
    if (newLocal) {
      fs.writeFileSync(newLocal, params.replacement.buffer);
    }
    if (client && probe.storageReady && newStoragePath && oldStoragePath !== newStoragePath) {
      await client.storage.from(SOCIAL_TEMPLATE_BUCKET).remove([oldStoragePath]);
    }
    removeLocalSocialFile('templates', params.current.filename);
  }

  return nextTemplate;
}

/**
 * Deletes a template from the active Supabase table (if present), Supabase Storage,
 * and persistent server disk.
 */
export async function deleteTemplatePermanently(template: ScreenshotTemplate): Promise<void> {
  const probe = await probeSocialSupabase(false);
  const client = getSupabaseAdminClient();

  if (client && probe.schemaReady && probe.activeTable) {
    const { error: dbErr } = await client
      .from(probe.activeTable)
      .delete()
      .eq('id', template.id);
    if (dbErr) {
      throw new Error(`Failed to delete template from Supabase table "${probe.activeTable}": ${dbErr.message}`);
    }
    probeCache.templatesInSupabase = Math.max(0, probeCache.templatesInSupabase - 1);
  }

  if (client && probe.reachable) {
    const targetPath = sanitizeTemplateStoragePath(template.storagePath, template.filename);
    await client.storage.from(SOCIAL_TEMPLATE_BUCKET).remove([targetPath]);
    await client.storage.from(SOCIAL_LEGACY_STORAGE_BUCKET).remove([`templates/${template.filename}`]);
  }

  removeLocalSocialFile('templates', template.filename);
  lastSyncedAt = new Date().toISOString();
}

/**
 * Uploads a screenshot template permanently to Supabase Storage (`social-screenshot-templates`)
 * AND inserts its metadata record into `screenshot_templates`.
 * Automatically rolls back the Storage upload if the database insert fails (no orphan files).
 */
export async function uploadTemplateToSupabase(params: {
  id: string;
  title: string;
  platform: SocialPlatform;
  filename: string;
  originalFilename: string;
  mimeType: 'image/png' | 'image/jpeg';
  buffer: Buffer;
  width: number;
  height: number;
  uploadedBy: string;
  cachedRegions?: DetectedProfileRegions;
}): Promise<ScreenshotTemplate> {
  const client = await requireReadySupabase();
  const storagePath = `templates/${params.filename}`;
  const now = new Date().toISOString();
  const imageUrl = `/api/social/media/templates/${params.filename}`;

  // 1. Upload actual image file to Supabase Storage
  const { error: uploadErr } = await client.storage
    .from(SOCIAL_TEMPLATE_BUCKET)
    .upload(storagePath, params.buffer, {
      contentType: params.mimeType,
      upsert: false,
      cacheControl: '31536000',
    });

  if (uploadErr) {
    throw new Error(
      `Failed to save "${params.originalFilename}" to Supabase Storage bucket "${SOCIAL_TEMPLATE_BUCKET}": ${uploadErr.message}`
    );
  }

  // 2. Insert metadata record into screenshot_templates table
  const { data, error: dbErr } = await client
    .from(SOCIAL_TEMPLATE_TABLE)
    .insert({
      id: params.id,
      title: params.title,
      platform: params.platform,
      storage_path: storagePath,
      image_url: imageUrl,
      original_filename: params.originalFilename,
      file_type: params.mimeType,
      file_size: params.buffer.length,
      width: params.width,
      height: params.height,
      cached_regions: params.cachedRegions ?? null,
      created_at: now,
      updated_at: now,
      uploaded_by: params.uploadedBy,
    })
    .select(
      'id, title, platform, storage_path, image_url, original_filename, file_type, file_size, width, height, cached_regions, created_at, updated_at, uploaded_by'
    )
    .single();

  if (dbErr || !data) {
    // Roll back Storage file so we never leave an orphan object without a DB row
    await client.storage.from(SOCIAL_TEMPLATE_BUCKET).remove([storagePath]);
    throw new Error(
      `Failed to save "${params.title}" to Supabase table "${SOCIAL_TEMPLATE_TABLE}": ${dbErr?.message || 'Unknown database error.'}`
    );
  }

  // 3. Cache bytes locally for fast sharp/Canvas generation
  ensureSocialDirs();
  const localPath = resolveSafeSocialPath('templates', params.filename);
  if (localPath) {
    try {
      fs.writeFileSync(localPath, params.buffer);
    } catch {
      // Non-fatal: bytes are permanently saved in Supabase Storage and restored on demand
    }
  }

  probeCache.templatesInSupabase = Math.max(0, probeCache.templatesInSupabase + 1);
  lastSyncedAt = new Date().toISOString();
  return mapRowToTemplate(data as ScreenshotTemplateRow);
}

/**
 * Updates a template record (and optionally replaces its image file safely) in Supabase.
 * When replacing an image: uploads new file FIRST -> updates DB -> deletes old file ONLY after DB succeeds.
 */
export async function updateTemplateInSupabase(params: {
  id: string;
  current: ScreenshotTemplate;
  patch: {
    title?: string;
    platform?: SocialPlatform;
    cachedRegions?: DetectedProfileRegions | null;
  };
  replacement?: {
    filename: string;
    originalFilename: string;
    mimeType: 'image/png' | 'image/jpeg';
    buffer: Buffer;
    width: number;
    height: number;
  };
}): Promise<ScreenshotTemplate> {
  const client = await requireReadySupabase();
  const oldStoragePath = sanitizeTemplateStoragePath(
    params.current.storagePath,
    params.current.filename
  );
  let newStoragePath: string | null = null;

  if (params.replacement) {
    newStoragePath = `templates/${params.replacement.filename}`;
    const { error: uploadErr } = await client.storage
      .from(SOCIAL_TEMPLATE_BUCKET)
      .upload(newStoragePath, params.replacement.buffer, {
        contentType: params.replacement.mimeType,
        upsert: false,
        cacheControl: '31536000',
      });
    if (uploadErr) {
      throw new Error(
        `Failed to upload replacement image to Supabase Storage: ${uploadErr.message}`
      );
    }
  }

  const updatePayload: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (params.patch.title !== undefined) updatePayload.title = params.patch.title;
  if (params.patch.platform !== undefined) updatePayload.platform = params.patch.platform;
  if (params.patch.cachedRegions !== undefined) {
    updatePayload.cached_regions = params.patch.cachedRegions;
  }
  if (params.replacement && newStoragePath) {
    updatePayload.storage_path = newStoragePath;
    updatePayload.image_url = `/api/social/media/templates/${params.replacement.filename}`;
    updatePayload.original_filename = params.replacement.originalFilename;
    updatePayload.file_type = params.replacement.mimeType;
    updatePayload.file_size = params.replacement.buffer.length;
    updatePayload.width = params.replacement.width;
    updatePayload.height = params.replacement.height;
    updatePayload.cached_regions = null;
  }

  const { data, error: dbErr } = await client
    .from(SOCIAL_TEMPLATE_TABLE)
    .update(updatePayload)
    .eq('id', params.id)
    .select(
      'id, title, platform, storage_path, image_url, original_filename, file_type, file_size, width, height, cached_regions, created_at, updated_at, uploaded_by'
    )
    .single();

  if (dbErr || !data) {
    // Roll back newly uploaded replacement file if DB update failed
    if (newStoragePath) {
      await client.storage.from(SOCIAL_TEMPLATE_BUCKET).remove([newStoragePath]);
    }
    throw new Error(
      `Failed to update template in Supabase table "${SOCIAL_TEMPLATE_TABLE}": ${dbErr?.message || 'Unknown database error.'}`
    );
  }

  // Only after DB update succeeds: cache new file locally and delete old Storage file
  if (params.replacement && newStoragePath) {
    const newLocalPath = resolveSafeSocialPath('templates', params.replacement.filename);
    if (newLocalPath) {
      try {
        fs.writeFileSync(newLocalPath, params.replacement.buffer);
      } catch {
        // non-fatal
      }
    }
    if (oldStoragePath !== newStoragePath) {
      await client.storage.from(SOCIAL_TEMPLATE_BUCKET).remove([oldStoragePath]);
    }
    removeLocalSocialFile('templates', params.current.filename);
  }

  lastSyncedAt = new Date().toISOString();
  return mapRowToTemplate(data as ScreenshotTemplateRow);
}

/**
 * Deletes a template permanently from Supabase Database and Storage.
 */
export async function deleteTemplateFromSupabase(
  id: string,
  storagePathRaw?: string,
  filename?: string
): Promise<{ storageWarning?: string }> {
  const client = await requireReadySupabase();

  const { error: dbErr } = await client
    .from(SOCIAL_TEMPLATE_TABLE)
    .delete()
    .eq('id', id);

  if (dbErr) {
    throw new Error(
      `Failed to delete template from Supabase table "${SOCIAL_TEMPLATE_TABLE}": ${dbErr.message}`
    );
  }

  let storageWarning: string | undefined;
  const targetPath = sanitizeTemplateStoragePath(storagePathRaw, filename || `${id}.png`);
  const { error: rmErr } = await client.storage
    .from(SOCIAL_TEMPLATE_BUCKET)
    .remove([targetPath]);
  if (rmErr) {
    storageWarning = `Database record deleted, but Storage file cleanup reported: ${rmErr.message}`;
  }

  if (filename) {
    removeLocalSocialFile('templates', filename);
  }
  probeCache.templatesInSupabase = Math.max(0, probeCache.templatesInSupabase - 1);
  lastSyncedAt = new Date().toISOString();
  return { storageWarning };
}

const PERMANENT_SEED_TEMPLATES: Array<{
  id: string;
  title: string;
  platform: SocialPlatform;
  filename: string;
  originalFilename: string;
  sourceAssetRelPath: string;
  mimeType: 'image/png' | 'image/jpeg';
  width: number;
  height: number;
  createdAt: string;
  cachedRegions: DetectedProfileRegions;
}> = [
  {
    id: 'b7e9f2c4-41d8-4a9b-9c31-6f17ecff0001',
    title: 'TikTok Following List (aifue.ict)',
    platform: 'TikTok',
    filename: 'tpl-tiktok-aifue-ict.jpg',
    originalFilename:
      'Screenshot_2026-12-29-09-54-32-71_6d38f9fb71a3ceb6095a2b0c4b96ef6d_6f17ecff.jpg',
    sourceAssetRelPath:
      'public/assets/aistudio/Screenshot_2026-12-29-09-54-32-71_6d38f9fb71a3ceb6095a2b0c4b96ef6d_6f17ecff.jpg',
    mimeType: 'image/jpeg',
    width: 1080,
    height: 2400,
    createdAt: '2026-12-29T15:50:30.000Z',
    cachedRegions: {
      editingMode: 'tiktok-following-display-name',
      profileCount: 9,
      theme: 'light',
      summary: 'TikTok Following list row 1 (exact pixel coordinates)',
      displayNameRegion: {
        ymin: 197,
        xmin: 236,
        ymax: 210,
        xmax: 490,
        originalText: 'Karinaarchives',
        hasAtPrefix: false,
        align: 'left',
        fontWeight: 'bold',
        enabled: true,
        measuredFontSizePx: 43,
        measuredColorHex: '#000000',
      },
      handleRegion: {
        ymin: 222,
        xmin: 236,
        ymax: 235,
        xmax: 511,
        originalText: 'karinaarchivess',
        hasAtPrefix: false,
        align: 'left',
        fontWeight: 'normal',
        enabled: true,
        measuredFontSizePx: 42,
        measuredColorHex: '#000000',
      },
    },
  },
];

let seedSyncedInProcess = false;

function restoreBundledSeedFile(filename: string): boolean {
  const seed = PERMANENT_SEED_TEMPLATES.find((s) => s.filename === filename);
  if (!seed) return false;
  const srcPath = path.resolve(/*turbopackIgnore: true*/ process.cwd(), seed.sourceAssetRelPath);
  const dstPath = resolveSafeSocialPath('templates', seed.filename);
  if (!dstPath || !fs.existsSync(/*turbopackIgnore: true*/ srcPath)) return false;
  try {
    ensureSocialDirs();
    fs.copyFileSync(srcPath, dstPath);
    return true;
  } catch {
    return false;
  }
}

async function ensurePermanentSeedTemplates(): Promise<void> {
  const store = loadSocialStore();
  let changed = false;

  for (const seed of PERMANENT_SEED_TEMPLATES) {
    const srcPath = path.resolve(/*turbopackIgnore: true*/ process.cwd(), seed.sourceAssetRelPath);
    const dstPath = resolveSafeSocialPath('templates', seed.filename);
    if (!dstPath || !fs.existsSync(/*turbopackIgnore: true*/ srcPath)) continue;

    if (!fs.existsSync(/*turbopackIgnore: true*/ dstPath)) {
      try {
        fs.copyFileSync(srcPath, dstPath);
      } catch {
        continue;
      }
    }

    const buf = fs.readFileSync(srcPath);
    const existing = store.templates.find((t) => t.id === seed.id);

    if (!existing) {
      let savedTpl: ScreenshotTemplate = {
        id: seed.id,
        title: seed.title,
        platform: seed.platform,
        filename: seed.filename,
        originalFilename: seed.originalFilename,
        mimeType: seed.mimeType,
        sizeBytes: buf.length,
        width: seed.width,
        height: seed.height,
        url: `/api/social/media/templates/${seed.filename}`,
        storagePath: `templates/${seed.filename}`,
        storageBackend: 'local-disk',
        cachedRegions: seed.cachedRegions,
        createdAt: seed.createdAt,
        updatedAt: seed.createdAt,
      };
      try {
        const res = await saveTemplatePermanently({
          id: seed.id,
          title: seed.title,
          platform: seed.platform,
          filename: seed.filename,
          originalFilename: seed.originalFilename,
          mimeType: seed.mimeType,
          buffer: buf,
          width: seed.width,
          height: seed.height,
          cachedRegions: seed.cachedRegions,
        });
        savedTpl = res.template;
      } catch {
        // Keep bundled local copy active even if Supabase is temporarily unreachable
      }
      store.templates.unshift(savedTpl);
      changed = true;
    } else if (!seedSyncedInProcess) {
      // Ensure the permanent TikTok screenshot stays uploaded in Supabase Storage/DB on startup
      try {
        const probe = await probeSocialSupabase(false);
        const client = getSupabaseAdminClient();
        if (client && probe.storageReady) {
          await client.storage
            .from(SOCIAL_TEMPLATE_BUCKET)
            .upload(`templates/${seed.filename}`, buf, {
              contentType: seed.mimeType,
              upsert: true,
              cacheControl: '31536000',
            });
          existing.storagePath = `templates/${seed.filename}`;
          existing.storageBackend = 'supabase';
          changed = true;
        }
        if (client && probe.schemaReady && probe.activeTable === 'screenshot_templates') {
          await client.from(SOCIAL_TEMPLATE_TABLE).upsert(
            {
              id: seed.id,
              title: existing.title || seed.title,
              platform: 'TikTok',
              storage_path: `templates/${seed.filename}`,
              image_url: `/api/social/media/templates/${seed.filename}`,
              original_filename: seed.originalFilename,
              file_type: seed.mimeType,
              file_size: buf.length,
              width: seed.width,
              height: seed.height,
              cached_regions: existing.cachedRegions || seed.cachedRegions,
              created_at: existing.createdAt || seed.createdAt,
              updated_at: new Date().toISOString(),
              uploaded_by: 'permanent-seed',
            },
            { onConflict: 'id' }
          );
        } else if (client && probe.schemaReady && probe.activeTable === 'social_templates') {
          await client.from(SOCIAL_LEGACY_TEMPLATE_TABLE).upsert(
            {
              id: seed.id,
              title: existing.title || seed.title,
              platform: 'TikTok',
              filename: seed.filename,
              created_at: existing.createdAt || seed.createdAt,
              updated_at: new Date().toISOString(),
              data: { ...existing, platform: 'TikTok', storageBackend: 'supabase' },
            },
            { onConflict: 'id' }
          );
        }
      } catch {
        // Keep bundled copy working smoothly even if remote sync fails temporarily
      }
    }
  }

  seedSyncedInProcess = true;
  if (changed) {
    saveSocialStore(store, true);
  }
}

/**
 * Loads fresh templates from Supabase when configured and ready (source of truth across devices/restarts),
 * while preserving any local-only legacy templates and keeping permanent seeded templates available.
 */
export async function ensureSocialReady(forceRefreshTemplates = false): Promise<void> {
  ensureSocialDirs();

  if (forceRefreshTemplates) {
    await refreshTemplatesFromSupabase(!probeCache.schemaReady || !probeCache.storageReady);
    await ensurePermanentSeedTemplates();
    return;
  }

  if (!hydratePromise) {
    hydratePromise = (async () => {
      await refreshTemplatesFromSupabase(false);
      await ensurePermanentSeedTemplates();
    })();
  }
  await hydratePromise;
}

async function refreshTemplatesFromSupabase(forceProbe = false): Promise<void> {
  try {
    const probe = await probeSocialSupabase(forceProbe);
    const client = getSupabaseAdminClient();
    if (!probe.schemaReady || !client) return;

    const local = loadSocialStore();
    const remoteTemplates = await fetchTemplatesFromSupabase();
    const remoteIds = new Set(remoteTemplates.map((t) => t.id));

    // Preserve any local templates not yet in the active Supabase table so nothing is ever lost
    const localOnlyTemplates = local.templates.filter((t) => !remoteIds.has(t.id));

    let mergedGenerations = local.generations;
    let mergedDownloads = local.downloads;

    if (probe.legacyTablesReady) {
      const [genRes, dlRes] = await Promise.all([
        client.from('social_generations').select('data').order('created_at', { ascending: false }),
        client.from('social_downloads').select('data').order('downloaded_at', { ascending: false }),
      ]);

      const mergeById = <T extends { id: string }>(remote: T[], localItems: T[]): T[] => {
        const map = new Map<string, T>();
        for (const item of remote) map.set(item.id, item);
        for (const item of localItems) {
          if (!map.has(item.id)) map.set(item.id, item);
        }
        return Array.from(map.values());
      };

      if (!genRes.error && Array.isArray(genRes.data)) {
        mergedGenerations = mergeById(
          (genRes.data as Array<{ data: GeneratedScreenshot }>).map((r) => r.data),
          local.generations
        );
      }
      if (!dlRes.error && Array.isArray(dlRes.data)) {
        mergedDownloads = mergeById(
          (dlRes.data as Array<{ data: DownloadHistoryEntry }>).map((r) => r.data),
          local.downloads
        );
      }
    }

    const merged: SocialStoreData = {
      templates: [...remoteTemplates, ...localOnlyTemplates],
      generations: mergedGenerations,
      downloads: mergedDownloads,
    };
    saveSocialStore(merged, true);
    lastSyncedAt = new Date().toISOString();
  } catch {
    // Keep existing cached store readable without silently overwriting user data
  }
}

/**
 * Migrates any local-only templates and history records into Supabase with awaited uploads
 * and strict per-file error reporting.
 */
export async function pushSocialStoreToSupabase(
  store: SocialStoreData,
  uploadedBy = 'Admin'
): Promise<{
  synced: boolean;
  migratedCount: number;
  skippedCount: number;
  errors: string[];
}> {
  const probe = await probeSocialSupabase(true);
  const client = getSupabaseAdminClient();
  const activeTable = probe.activeTable;
  if (!activeTable) {
    // Still ensure image bytes are uploaded to Supabase Storage bucket when connected
    const errors: string[] = [];
    let migratedCount = 0;
    let skippedCount = 0;
    if (client && probe.storageReady) {
      for (const tpl of store.templates) {
        const localPath = resolveSafeSocialPath('templates', tpl.filename);
        if (!localPath || !fs.existsSync(/*turbopackIgnore: true*/ localPath)) {
          skippedCount++;
          continue;
        }
        try {
          const buf = fs.readFileSync(localPath);
          const { error: upErr } = await client.storage
            .from(SOCIAL_TEMPLATE_BUCKET)
            .upload(`templates/${tpl.filename}`, buf, {
              contentType: tpl.mimeType,
              upsert: true,
              cacheControl: '31536000',
            });
          if (upErr) {
            errors.push(`"${tpl.title}": ${upErr.message}`);
          } else {
            tpl.storagePath = `templates/${tpl.filename}`;
            tpl.storageBackend = 'supabase';
            migratedCount++;
          }
        } catch (err) {
          errors.push(`"${tpl.title}": ${err instanceof Error ? err.message : 'Upload failed.'}`);
        }
      }
      saveSocialStore(store, true);
      lastSyncedAt = new Date().toISOString();
      return { synced: errors.length === 0, migratedCount, skippedCount, errors };
    }
    return {
      synced: false,
      migratedCount: 0,
      skippedCount: 0,
      errors: [probe.lastError || 'Supabase schema or storage bucket is not ready yet.'],
    };
  }

  const errors: string[] = [];
  let migratedCount = 0;
  let skippedCount = 0;

  const { data: existingRows, error: listErr } = await client.from(activeTable).select('id');

  if (listErr) {
    return {
      synced: false,
      migratedCount: 0,
      skippedCount: 0,
      errors: [`Could not query "${activeTable}": ${listErr.message}`],
    };
  }

  const existingIds = new Set(((existingRows ?? []) as Array<{ id: string }>).map((r) => r.id));

  for (const tpl of store.templates) {
    if (existingIds.has(tpl.id)) {
      skippedCount++;
      continue;
    }
    const localPath = resolveSafeSocialPath('templates', tpl.filename);
    if (!localPath || !fs.existsSync(/*turbopackIgnore: true*/ localPath)) {
      errors.push(`"${tpl.title}": local image file "${tpl.filename}" is missing and could not be migrated.`);
      continue;
    }
    try {
      const buf = fs.readFileSync(localPath);
      const saved = await saveTemplatePermanently({
        id: tpl.id,
        title: tpl.title,
        platform: tpl.platform,
        filename: tpl.filename,
        originalFilename: tpl.originalFilename || tpl.filename,
        mimeType: tpl.mimeType,
        buffer: buf,
        width: tpl.width,
        height: tpl.height,
        uploadedBy,
        cachedRegions: tpl.cachedRegions,
      });
      tpl.storagePath = saved.template.storagePath;
      tpl.storageBackend = saved.template.storageBackend;
      tpl.uploadedBy = saved.template.uploadedBy;
      migratedCount++;
    } catch (err) {
      errors.push(
        `"${tpl.title}": ${err instanceof Error ? err.message : 'Could not migrate template.'}`
      );
    }
  }

  if (probe.legacyTablesReady) {
    if (store.generations.length > 0) {
      const rows = store.generations.map((g) => ({
        id: g.id,
        platform: g.platform,
        handle: g.handle,
        template_id: g.templateId || null,
        created_at: g.createdAt,
        data: g,
      }));
      const { error } = await client.from('social_generations').upsert(rows, { onConflict: 'id' });
      if (error) errors.push(`Generations sync: ${error.message}`);
    }

    if (store.downloads.length > 0) {
      const rows = store.downloads.map((d) => ({
        id: d.id,
        generation_id: d.generationId,
        platform: d.platform,
        format: d.format,
        size_bytes: d.sizeBytes,
        downloaded_at: d.downloadedAt,
        data: d,
      }));
      const { error } = await client.from('social_downloads').upsert(rows, { onConflict: 'id' });
      if (error) errors.push(`Downloads sync: ${error.message}`);
    }
  }

  saveSocialStore(store, true);
  lastSyncedAt = new Date().toISOString();
  return {
    synced: errors.length === 0,
    migratedCount,
    skippedCount,
    errors,
  };
}

export async function restoreSocialMediaFromStorage(
  category: 'templates' | 'generated',
  filename: string,
  storagePathOverride?: string
): Promise<boolean> {
  const target = resolveSafeSocialPath(category, filename);
  if (!target) return false;
  if (fs.existsSync(/*turbopackIgnore: true*/ target)) return true;

  const probe = await probeSocialSupabase(false);
  const client = getSupabaseAdminClient();
  if (!client || !probe.reachable) return false;

  const attempts: Array<{ bucket: string; path: string }> = [];
  if (category === 'templates') {
    const primaryPath = sanitizeTemplateStoragePath(storagePathOverride, filename);
    attempts.push({ bucket: SOCIAL_TEMPLATE_BUCKET, path: primaryPath });
    if (primaryPath !== `templates/${filename}`) {
      attempts.push({ bucket: SOCIAL_TEMPLATE_BUCKET, path: `templates/${filename}` });
    }
    attempts.push({ bucket: SOCIAL_LEGACY_STORAGE_BUCKET, path: `templates/${filename}` });
  } else {
    attempts.push({ bucket: SOCIAL_LEGACY_STORAGE_BUCKET, path: `generated/${filename}` });
  }

  for (const attempt of attempts) {
    try {
      const { data, error } = await client.storage.from(attempt.bucket).download(attempt.path);
      if (error || !data) continue;
      const buf = Buffer.from(await data.arrayBuffer());
      ensureSocialDirs();
      fs.writeFileSync(target, buf);
      return true;
    } catch {
      // try next fallback
    }
  }
  if (category === 'templates' && restoreBundledSeedFile(filename)) {
    return true;
  }
  return false;
}

export function saveSocialStore(store: SocialStoreData, skipLegacySync = false): void {
  ensureSocialDirs();
  const serialized = JSON.stringify(store, null, 2);
  const tmpPath = `${SOCIAL_STORE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, serialized, 'utf8');
  if (fs.existsSync(SOCIAL_STORE_PATH)) {
    try {
      fs.copyFileSync(SOCIAL_STORE_PATH, SOCIAL_STORE_BACKUP_PATH);
    } catch {
      // ignore backup copy error if filesystem busy
    }
  }
  fs.renameSync(tmpPath, SOCIAL_STORE_PATH);

  // Best-effort sync ONLY for history tables (generations/downloads).
  // Templates NEVER use background fire-and-forget sync — they always await Supabase directly.
  if (!skipLegacySync && probeCache.legacyTablesReady) {
    const client = getSupabaseAdminClient();
    if (client) {
      if (store.generations.length > 0) {
        const rows = store.generations.slice(0, 100).map((g) => ({
          id: g.id,
          platform: g.platform,
          handle: g.handle,
          template_id: g.templateId || null,
          created_at: g.createdAt,
          data: g,
        }));
        void client.from('social_generations').upsert(rows, { onConflict: 'id' });
      }
      if (store.downloads.length > 0) {
        const rows = store.downloads.slice(0, 200).map((d) => ({
          id: d.id,
          generation_id: d.generationId,
          platform: d.platform,
          format: d.format,
          size_bytes: d.sizeBytes,
          downloaded_at: d.downloadedAt,
          data: d,
        }));
        void client.from('social_downloads').upsert(rows, { onConflict: 'id' });
      }
    }
  }
}
