import fs from 'fs';
import path from 'path';
import type {
  AppSettings,
  AudioRecording,
  DownloadLogItem,
  HistoryItem,
  ProjectRecord,
} from '../src/types.ts';
import type { MediaCategory, PersistedStore } from './store.ts';
import { getSupabaseAdminClient, getSupabaseStatus } from './supabase.ts';

export const SUPABASE_MEDIA_BUCKET = 'voicecraft-media';

const TABLES = {
  projects: 'voicecraft_projects',
  recordings: 'voicecraft_recordings',
  history: 'voicecraft_history',
  downloads: 'voicecraft_downloads',
  settings: 'voicecraft_settings',
} as const;

export interface SupabaseSyncStatus {
  configured: boolean;
  reachable: boolean;
  schemaReady: boolean;
  storageReady: boolean;
  activeBackend: 'supabase' | 'local-fallback';
  lastSyncedAt: string | null;
  lastError: string | null;
}

let statusState: SupabaseSyncStatus = {
  configured: false,
  reachable: false,
  schemaReady: false,
  storageReady: false,
  activeBackend: 'local-fallback',
  lastSyncedAt: null,
  lastError: null,
};

let lastKnownProjectIds = new Set<string>();
let lastKnownRecordingIds = new Set<string>();
let syncTimer: NodeJS.Timeout | null = null;
let syncInFlight = false;
let pendingStoreSnapshot: PersistedStore | null = null;

export function getSupabaseSyncStatus(): SupabaseSyncStatus {
  const envStatus = getSupabaseStatus();
  return {
    ...statusState,
    configured: envStatus.configured,
  };
}

export function readSupabaseSchemaSql(): string {
  try {
    const schemaPath = path.resolve(process.cwd(), 'supabase', 'schema.sql');
    if (fs.existsSync(schemaPath)) {
      return fs.readFileSync(schemaPath, 'utf8');
    }
  } catch {
    // ignore
  }
  return '';
}

function isMissingTableError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  if (err.code === '42P01' || err.code === 'PGRST205') return true;
  const msg = (err.message || '').toLowerCase();
  return msg.includes('does not exist') || msg.includes('schema cache');
}

function formatSupabaseError(err: unknown): string {
  if (!err) return 'Unknown Supabase error.';
  if (typeof err === 'object' && err !== null && 'message' in err) {
    return String((err as { message: unknown }).message);
  }
  return String(err);
}

/**
 * Probes Supabase connectivity, schema tables, and optional Storage bucket.
 */
export async function probeSupabaseResources(): Promise<SupabaseSyncStatus> {
  const envStatus = getSupabaseStatus();
  const client = getSupabaseAdminClient();
  if (!envStatus.configured || !client) {
    statusState = {
      configured: envStatus.configured,
      reachable: false,
      schemaReady: false,
      storageReady: false,
      activeBackend: 'local-fallback',
      lastSyncedAt: statusState.lastSyncedAt,
      lastError: envStatus.hasSecretKey
        ? 'SUPABASE_URL is missing.'
        : 'SUPABASE_SECRET_KEY is required for server-side database writes.',
    };
    return getSupabaseSyncStatus();
  }

  try {
    const requiredTables = [
      TABLES.projects,
      TABLES.recordings,
      TABLES.history,
      TABLES.downloads,
      TABLES.settings,
    ];
    const missingTables: string[] = [];

    for (const table of requiredTables) {
      const { error } = await client.from(table).select('id').limit(1);
      if (error) {
        if (isMissingTableError(error)) {
          missingTables.push(table);
        } else {
          statusState = {
            configured: true,
            reachable: false,
            schemaReady: false,
            storageReady: false,
            activeBackend: 'local-fallback',
            lastSyncedAt: statusState.lastSyncedAt,
            lastError: formatSupabaseError(error),
          };
          return getSupabaseSyncStatus();
        }
      }
    }

    if (missingTables.length > 0) {
      statusState = {
        configured: true,
        reachable: true,
        schemaReady: false,
        storageReady: false,
        activeBackend: 'local-fallback',
        lastSyncedAt: statusState.lastSyncedAt,
        lastError: `Connected to Supabase, waiting for schema tables (${missingTables.join(', ')}). Run supabase/schema.sql in your Supabase SQL Editor.`,
      };
      return getSupabaseSyncStatus();
    }

    // Check optional storage bucket
    let storageReady = false;
    try {
      const { data: buckets, error: bucketErr } = await client.storage.listBuckets();
      if (!bucketErr && Array.isArray(buckets)) {
        storageReady = buckets.some((b) => b.id === SUPABASE_MEDIA_BUCKET || b.name === SUPABASE_MEDIA_BUCKET);
      }
    } catch {
      storageReady = false;
    }

    statusState = {
      configured: true,
      reachable: true,
      schemaReady: true,
      storageReady,
      activeBackend: 'supabase',
      lastSyncedAt: statusState.lastSyncedAt,
      lastError: null,
    };
    return getSupabaseSyncStatus();
  } catch (err) {
    statusState = {
      configured: true,
      reachable: false,
      schemaReady: false,
      storageReady: false,
      activeBackend: 'local-fallback',
      lastSyncedAt: statusState.lastSyncedAt,
      lastError: formatSupabaseError(err),
    };
    return getSupabaseSyncStatus();
  }
}

/**
 * Loads persisted VoiceCraft state from Supabase if tables exist.
 * If Supabase tables are empty and local store has data, seeds Supabase.
 */
export async function hydrateFromSupabase(
  localStore: PersistedStore
): Promise<{ mergedStore: PersistedStore; hydrated: boolean; status: SupabaseSyncStatus }> {
  const probe = await probeSupabaseResources();
  const client = getSupabaseAdminClient();
  if (!probe.schemaReady || !client) {
    return { mergedStore: localStore, hydrated: false, status: probe };
  }

  try {
    const [projRes, recRes, histRes, dlRes, setRes] = await Promise.all([
      client.from(TABLES.projects).select('data').order('updated_at', { ascending: false }),
      client.from(TABLES.recordings).select('data').order('created_at', { ascending: false }),
      client.from(TABLES.history).select('data').order('timestamp', { ascending: false }).limit(150),
      client.from(TABLES.downloads).select('data').order('downloaded_at', { ascending: false }).limit(200),
      client.from(TABLES.settings).select('data').eq('id', 'default').maybeSingle(),
    ]);

    const firstErr = projRes.error || recRes.error || histRes.error || dlRes.error || setRes.error;
    if (firstErr) {
      statusState.lastError = formatSupabaseError(firstErr);
      return { mergedStore: localStore, hydrated: false, status: getSupabaseSyncStatus() };
    }

    const remoteProjects = (projRes.data ?? []).map((r) => r.data as ProjectRecord).filter(Boolean);
    const remoteRecordings = (recRes.data ?? []).map((r) => r.data as AudioRecording).filter(Boolean);
    const remoteHistory = (histRes.data ?? []).map((r) => r.data as HistoryItem).filter(Boolean);
    const remoteDownloads = (dlRes.data ?? []).map((r) => r.data as DownloadLogItem).filter(Boolean);
    const remoteSettings = setRes.data?.data as AppSettings | undefined;

    const remoteEmpty =
      remoteProjects.length === 0 &&
      remoteRecordings.length === 0 &&
      remoteHistory.length === 0 &&
      remoteDownloads.length === 0 &&
      !remoteSettings;

    const localHasData =
      localStore.projects.length > 0 ||
      localStore.recordings.length > 0 ||
      localStore.history.length > 0 ||
      localStore.downloads.length > 0;

    if (remoteEmpty && localHasData) {
      await pushFullStoreToSupabase(localStore);
      return { mergedStore: localStore, hydrated: true, status: getSupabaseSyncStatus() };
    }

    const mergedStore: PersistedStore = {
      projects: remoteProjects.length > 0 ? remoteProjects : localStore.projects,
      recordings: remoteRecordings.length > 0 ? remoteRecordings : localStore.recordings,
      history: remoteHistory.length > 0 ? remoteHistory : localStore.history,
      downloads: remoteDownloads.length > 0 ? remoteDownloads : localStore.downloads,
      settings: remoteSettings ? { ...localStore.settings, ...remoteSettings } : localStore.settings,
    };

    lastKnownProjectIds = new Set(mergedStore.projects.map((p) => p.id));
    lastKnownRecordingIds = new Set(mergedStore.recordings.map((r) => r.id));
    statusState.lastSyncedAt = new Date().toISOString();
    statusState.lastError = null;
    statusState.activeBackend = 'supabase';

    return { mergedStore, hydrated: true, status: getSupabaseSyncStatus() };
  } catch (err) {
    statusState.lastError = formatSupabaseError(err);
    return { mergedStore: localStore, hydrated: false, status: getSupabaseSyncStatus() };
  }
}

export async function pushFullStoreToSupabase(store: PersistedStore): Promise<SupabaseSyncStatus> {
  const client = getSupabaseAdminClient();
  if (!client || !statusState.schemaReady) {
    await probeSupabaseResources();
  }
  if (!client || !statusState.schemaReady) {
    return getSupabaseSyncStatus();
  }

  try {
    // Projects upsert & delete removed IDs
    const currentProjIds = new Set(store.projects.map((p) => p.id));
    if (store.projects.length > 0) {
      const rows = store.projects.map((p) => ({
        id: p.id,
        title: p.title,
        media_type: p.mediaType,
        duration: p.duration || 0,
        status: p.status,
        created_at: p.createdAt,
        updated_at: p.updatedAt,
        data: p,
      }));
      const { error } = await client.from(TABLES.projects).upsert(rows, { onConflict: 'id' });
      if (error) throw error;
    }
    const deletedProjIds = Array.from(lastKnownProjectIds).filter((id) => !currentProjIds.has(id));
    if (deletedProjIds.length > 0) {
      await client.from(TABLES.projects).delete().in('id', deletedProjIds);
    }

    // Recordings upsert & delete removed IDs
    const currentRecIds = new Set(store.recordings.map((r) => r.id));
    if (store.recordings.length > 0) {
      const rows = store.recordings.map((r) => ({
        id: r.id,
        title: r.title,
        category: r.category,
        project_id: r.projectId && currentProjIds.has(r.projectId) ? r.projectId : null,
        duration: r.duration || 0,
        created_at: r.createdAt,
        data: r,
      }));
      const { error } = await client.from(TABLES.recordings).upsert(rows, { onConflict: 'id' });
      if (error) throw error;
    }
    const deletedRecIds = Array.from(lastKnownRecordingIds).filter((id) => !currentRecIds.has(id));
    if (deletedRecIds.length > 0) {
      await client.from(TABLES.recordings).delete().in('id', deletedRecIds);
    }

    // History upsert (latest 150)
    if (store.history.length > 0) {
      const rows = store.history.slice(0, 150).map((h) => ({
        id: h.id,
        timestamp: h.timestamp,
        action: h.action,
        detail: h.detail || '',
        category: h.category,
        status: h.status,
        project_id: h.projectId || null,
        data: h,
      }));
      const { error } = await client.from(TABLES.history).upsert(rows, { onConflict: 'id' });
      if (error) throw error;
    }

    // Downloads upsert (latest 200)
    if (store.downloads.length > 0) {
      const rows = store.downloads.slice(0, 200).map((d) => ({
        id: d.id,
        title: d.title,
        format: d.format,
        category: d.category,
        size_bytes: d.sizeBytes || 0,
        downloaded_at: d.downloadedAt,
        data: d,
      }));
      const { error } = await client.from(TABLES.downloads).upsert(rows, { onConflict: 'id' });
      if (error) throw error;
    }

    // Settings singleton
    const { error: setErr } = await client.from(TABLES.settings).upsert(
      {
        id: 'default',
        updated_at: new Date().toISOString(),
        data: store.settings,
      },
      { onConflict: 'id' }
    );
    if (setErr) throw setErr;

    lastKnownProjectIds = currentProjIds;
    lastKnownRecordingIds = currentRecIds;
    statusState.lastSyncedAt = new Date().toISOString();
    statusState.lastError = null;
    statusState.activeBackend = 'supabase';
  } catch (err) {
    statusState.lastError = formatSupabaseError(err);
  }
  return getSupabaseSyncStatus();
}

export function scheduleSupabaseSync(store: PersistedStore): void {
  if (!getSupabaseStatus().configured) return;
  pendingStoreSnapshot = JSON.parse(JSON.stringify(store)) as PersistedStore;
  if (syncTimer) return;
  syncTimer = setTimeout(async () => {
    syncTimer = null;
    if (syncInFlight || !pendingStoreSnapshot) return;
    syncInFlight = true;
    const snap = pendingStoreSnapshot;
    pendingStoreSnapshot = null;
    try {
      await pushFullStoreToSupabase(snap);
    } finally {
      syncInFlight = false;
      if (pendingStoreSnapshot) {
        scheduleSupabaseSync(pendingStoreSnapshot);
      }
    }
  }, 250);
}

/**
 * Optional Supabase Storage mirror for uploaded/processed media files.
 * Runs silently when the private `voicecraft-media` bucket exists.
 */
export async function uploadMediaToSupabaseStorage(
  category: MediaCategory,
  filename: string,
  localFilePath: string,
  contentType: string
): Promise<void> {
  if (!statusState.storageReady) return;
  const client = getSupabaseAdminClient();
  if (!client || !fs.existsSync(localFilePath)) return;
  try {
    const buffer = fs.readFileSync(localFilePath);
    await client.storage
      .from(SUPABASE_MEDIA_BUCKET)
      .upload(`${category}/${filename}`, buffer, {
        contentType,
        upsert: true,
      });
  } catch {
    // Keep local copy authoritative if storage upload fails
  }
}

export async function downloadMediaFromSupabaseStorage(
  category: MediaCategory,
  filename: string,
  targetLocalPath: string
): Promise<boolean> {
  if (!statusState.storageReady) return false;
  const client = getSupabaseAdminClient();
  if (!client) return false;
  try {
    const { data, error } = await client.storage
      .from(SUPABASE_MEDIA_BUCKET)
      .download(`${category}/${filename}`);
    if (error || !data) return false;
    const arrayBuffer = await data.arrayBuffer();
    fs.writeFileSync(targetLocalPath, Buffer.from(arrayBuffer));
    return true;
  } catch {
    return false;
  }
}

export async function deleteMediaFromSupabaseStorage(
  category: MediaCategory,
  filename: string
): Promise<void> {
  if (!statusState.storageReady) return;
  const client = getSupabaseAdminClient();
  if (!client) return;
  try {
    await client.storage.from(SUPABASE_MEDIA_BUCKET).remove([`${category}/${filename}`]);
  } catch {
    // ignore
  }
}
