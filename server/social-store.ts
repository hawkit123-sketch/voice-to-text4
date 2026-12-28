import fs from 'fs';
import path from 'path';
import type {
  DownloadHistoryEntry,
  GeneratedScreenshot,
  ScreenshotTemplate,
  SocialDbStatus,
} from '../src/types/social.ts';
import { getSupabaseAdminClient, getSupabaseStatus } from './supabase.ts';

export const SOCIAL_DATA_DIR = path.resolve(process.cwd(), 'data', 'social');
export const SOCIAL_TEMPLATES_DIR = path.join(SOCIAL_DATA_DIR, 'templates');
export const SOCIAL_GENERATED_DIR = path.join(SOCIAL_DATA_DIR, 'generated');
export const SOCIAL_STORE_PATH = path.join(SOCIAL_DATA_DIR, 'store.json');
const SOCIAL_STORE_BACKUP_PATH = path.join(SOCIAL_DATA_DIR, 'store.json.bak');
export const SOCIAL_STORAGE_BUCKET = 'social-media';

const SOCIAL_SCHEMA_PATH = path.resolve(process.cwd(), 'supabase', 'social_schema.sql');
const REQUIRED_TABLES = ['social_templates', 'social_generations', 'social_downloads'] as const;

const ALLOWED_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg']);

export interface SocialStoreData {
  templates: ScreenshotTemplate[];
  generations: GeneratedScreenshot[];
  downloads: DownloadHistoryEntry[];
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
    if (!fs.existsSync(dir)) {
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

export function removeSocialFile(category: 'templates' | 'generated', filename?: string): void {
  if (!filename) return;
  const target = resolveSafeSocialPath(category, filename);
  if (target && fs.existsSync(target)) {
    try {
      fs.unlinkSync(target);
    } catch {
      // ignore
    }
  }
  void deleteSocialMediaFromStorage(category, filename);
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
  storageReady: boolean;
  lastError: string | null;
} = {
  checkedAt: 0,
  reachable: false,
  schemaReady: false,
  storageReady: false,
  lastError: null,
};

let lastSyncedAt: string | null = null;
let hydratePromise: Promise<void> | null = null;
let syncTimer: NodeJS.Timeout | null = null;

export async function probeSocialSupabase(force = false) {
  const now = Date.now();
  if (!force && now - probeCache.checkedAt < 20000) {
    return probeCache;
  }
  const env = getSupabaseStatus();
  const client = getSupabaseAdminClient();
  if (!env.configured || !client) {
    probeCache = {
      checkedAt: now,
      reachable: false,
      schemaReady: false,
      storageReady: false,
      lastError: env.hasUrl
        ? 'SUPABASE_SECRET_KEY is not configured. Using persistent local disk storage.'
        : 'Supabase environment variables are not configured. Using persistent local disk storage.',
    };
    return probeCache;
  }

  let reachable = false;
  let schemaReady = true;
  let storageReady = false;
  const missingTables: string[] = [];
  let fatalError: string | null = null;

  for (const table of REQUIRED_TABLES) {
    const { error } = await client.from(table).select('id').limit(1);
    if (!error) {
      reachable = true;
    } else if (
      error.code === 'PGRST205' ||
      error.message?.includes('schema cache') ||
      error.message?.includes('does not exist')
    ) {
      reachable = true;
      schemaReady = false;
      missingTables.push(table);
    } else {
      fatalError = error.message || 'Could not reach Supabase.';
      schemaReady = false;
    }
  }

  if (reachable) {
    const { data: buckets } = await client.storage.listBuckets();
    if (Array.isArray(buckets)) {
      storageReady = buckets.some((b) => b.name === SOCIAL_STORAGE_BUCKET);
      if (!storageReady) {
        const { error: bucketErr } = await client.storage.createBucket(SOCIAL_STORAGE_BUCKET, {
          public: false,
        });
        if (!bucketErr || bucketErr.message?.toLowerCase().includes('already exists')) {
          storageReady = true;
        }
      }
    }
  }

  probeCache = {
    checkedAt: now,
    reachable,
    schemaReady: reachable && schemaReady,
    storageReady,
    lastError: fatalError
      ? fatalError
      : !schemaReady && missingTables.length > 0
        ? `Connected to Supabase. Run supabase/social_schema.sql in your SQL Editor to enable cloud table sync (missing: ${missingTables.join(', ')}).`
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
    activeBackend: probe.schemaReady ? 'supabase' : 'local-disk',
    lastSyncedAt,
    lastError: probe.lastError,
    schemaSql: readSchemaSql(),
  };
}

export async function ensureSocialReady(): Promise<void> {
  ensureSocialDirs();
  if (!hydratePromise) {
    hydratePromise = (async () => {
      try {
        const probe = await probeSocialSupabase(false);
        const client = getSupabaseAdminClient();
        if (!probe.schemaReady || !client) return;

        const local = loadSocialStore();
        const [tplRes, genRes, dlRes] = await Promise.all([
          client.from('social_templates').select('data').order('created_at', { ascending: false }),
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

        const merged: SocialStoreData = {
          templates: mergeById(
            ((tplRes.data ?? []) as Array<{ data: ScreenshotTemplate }>).map((r) => r.data),
            local.templates
          ),
          generations: mergeById(
            ((genRes.data ?? []) as Array<{ data: GeneratedScreenshot }>).map((r) => r.data),
            local.generations
          ),
          downloads: mergeById(
            ((dlRes.data ?? []) as Array<{ data: DownloadHistoryEntry }>).map((r) => r.data),
            local.downloads
          ),
        };
        saveSocialStore(merged, true);
        lastSyncedAt = new Date().toISOString();
      } catch {
        // Keep local disk persistence active
      }
    })();
  }
  await hydratePromise;
}

export async function pushSocialStoreToSupabase(store: SocialStoreData): Promise<boolean> {
  const probe = await probeSocialSupabase(true);
  const client = getSupabaseAdminClient();
  if (!probe.schemaReady || !client) return false;

  if (store.templates.length > 0) {
    const rows = store.templates.map((t) => ({
      id: t.id,
      title: t.title,
      platform: t.platform,
      filename: t.filename,
      created_at: t.createdAt,
      updated_at: t.updatedAt,
      data: t,
    }));
    const { error } = await client.from('social_templates').upsert(rows, { onConflict: 'id' });
    if (error) return false;
  }

  if (store.generations.length > 0) {
    const rows = store.generations.map((g) => ({
      id: g.id,
      platform: g.platform,
      handle: g.handle,
      template_id: store.templates.some((t) => t.id === g.templateId) ? g.templateId : null,
      created_at: g.createdAt,
      data: g,
    }));
    const { error } = await client.from('social_generations').upsert(rows, { onConflict: 'id' });
    if (error) return false;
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
    if (error) return false;
  }

  lastSyncedAt = new Date().toISOString();
  return true;
}

export function deleteSocialRowInSupabase(
  table: 'social_templates' | 'social_generations' | 'social_downloads',
  id: string
): void {
  const client = getSupabaseAdminClient();
  if (!client || !probeCache.schemaReady) return;
  void client.from(table).delete().eq('id', id);
}

export function uploadSocialMediaToStorage(
  category: 'templates' | 'generated',
  filename: string,
  fullPath: string,
  mimeType: string
): void {
  const client = getSupabaseAdminClient();
  if (!client || !probeCache.storageReady) return;
  try {
    const data = fs.readFileSync(fullPath);
    void client.storage
      .from(SOCIAL_STORAGE_BUCKET)
      .upload(`${category}/${filename}`, data, { contentType: mimeType, upsert: true });
  } catch {
    // ignore background backup failures
  }
}

export async function restoreSocialMediaFromStorage(
  category: 'templates' | 'generated',
  filename: string
): Promise<boolean> {
  const target = resolveSafeSocialPath(category, filename);
  if (!target) return false;
  if (fs.existsSync(target)) return true;

  const probe = await probeSocialSupabase(false);
  const client = getSupabaseAdminClient();
  if (!probe.storageReady || !client) return false;

  try {
    const { data, error } = await client.storage
      .from(SOCIAL_STORAGE_BUCKET)
      .download(`${category}/${filename}`);
    if (error || !data) return false;
    const buf = Buffer.from(await data.arrayBuffer());
    ensureSocialDirs();
    fs.writeFileSync(target, buf);
    return true;
  } catch {
    return false;
  }
}

function deleteSocialMediaFromStorage(category: 'templates' | 'generated', filename: string): void {
  const client = getSupabaseAdminClient();
  if (!client || !probeCache.storageReady) return;
  void client.storage.from(SOCIAL_STORAGE_BUCKET).remove([`${category}/${filename}`]);
}

function scheduleRemoteSync(store: SocialStoreData): void {
  if (!probeCache.schemaReady) return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    void pushSocialStoreToSupabase(store);
  }, 400);
}

export function saveSocialStore(store: SocialStoreData, skipRemoteSync = false): void {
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
  if (!skipRemoteSync) {
    scheduleRemoteSync(store);
  }
}
