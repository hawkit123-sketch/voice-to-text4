import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  AppSettings,
  AudioRecording,
  DownloadLogItem,
  HistoryItem,
  ProjectRecord,
  WorkspaceData,
  WorkspaceStats,
} from '../src/types.ts';
import {
  deleteMediaFromSupabaseStorage,
  scheduleSupabaseSync,
} from './supabase-store.ts';

export const DATA_ROOT = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.join(DATA_ROOT, 'uploads');
export const PROCESSED_DIR = path.join(DATA_ROOT, 'processed');
export const STORE_PATH = path.join(DATA_ROOT, 'store.json');

export type MediaCategory = 'uploads' | 'processed';

export function ensureDataDirs(): void {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  fs.mkdirSync(PROCESSED_DIR, { recursive: true });
}

export function resolveSafeDataPath(category: MediaCategory, filename: string): string | null {
  if (!filename || typeof filename !== 'string') return null;
  if (filename.includes('..') || filename.includes('/') || filename.includes('\\') || filename.includes('\0')) {
    return null;
  }
  if (!/^[a-zA-Z0-9._-]+$/.test(filename)) return null;
  const baseDir = category === 'uploads' ? UPLOADS_DIR : PROCESSED_DIR;
  const resolved = path.resolve(baseDir, filename);
  if (!resolved.startsWith(baseDir + path.sep)) return null;
  return resolved;
}

export function makeSafeDownloadName(label: string, ext: string): string {
  const cleaned = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  const safeExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'wav';
  return `${cleaned || 'voicecraft-audio'}.${safeExt}`;
}

export interface PersistedStore {
  projects: ProjectRecord[];
  recordings: AudioRecording[];
  history: HistoryItem[];
  downloads: DownloadLogItem[];
  settings: AppSettings;
}

const DEFAULT_SETTINGS: AppSettings = {
  defaultFormat: 'mp3',
  defaultSampleRate: 44100,
  defaultVoice: 'Kore',
  defaultLanguage: 'en-US',
  defaultStyle: 'natural',
  preserveOriginalWords: true,
  permissionNoticeAcknowledged: false,
};

function createEmptyStore(): PersistedStore {
  return {
    projects: [],
    recordings: [],
    history: [],
    downloads: [],
    settings: { ...DEFAULT_SETTINGS },
  };
}

let cachedStore: PersistedStore | null = null;

export function loadStore(): PersistedStore {
  ensureDataDirs();
  if (cachedStore) return cachedStore;
  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedStore>;
      cachedStore = {
        projects: Array.isArray(parsed.projects) ? parsed.projects : [],
        recordings: Array.isArray(parsed.recordings) ? parsed.recordings : [],
        history: Array.isArray(parsed.history) ? parsed.history : [],
        downloads: Array.isArray(parsed.downloads) ? parsed.downloads : [],
        settings: { ...DEFAULT_SETTINGS, ...(parsed.settings ?? {}) },
      };
      return cachedStore;
    }
  } catch {
    // Recreate clean store if corrupted
  }
  cachedStore = createEmptyStore();
  saveStore(cachedStore);
  return cachedStore;
}

export function saveStore(store: PersistedStore, skipRemoteSync = false): void {
  ensureDataDirs();
  cachedStore = store;
  const tmpPath = `${STORE_PATH}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
  if (!skipRemoteSync) {
    scheduleSupabaseSync(store);
  }
}

export function addHistoryEntry(
  store: PersistedStore,
  entry: Omit<HistoryItem, 'id' | 'timestamp'>
): void {
  const item: HistoryItem = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    ...entry,
  };
  store.history.unshift(item);
  if (store.history.length > 150) {
    store.history = store.history.slice(0, 150);
  }
}

export function computeStats(store: PersistedStore): WorkspaceStats {
  const totalGeneratedRecordings = store.recordings.filter(
    (r) => r.category === 'generated-speech'
  ).length;
  const totalUploadedVideos = store.projects.filter((p) => p.mediaType === 'video').length;
  const totalUploadedAudio = store.projects.filter((p) => p.mediaType === 'audio').length;
  const totalExtractedAudioFiles = store.projects.filter(
    (p) => Boolean(p.extractedWav || p.extractedMp3)
  ).length;
  const totalSpeakersDetected = store.projects.reduce(
    (sum, p) => sum + (p.speakers?.length ?? 0),
    0
  );
  return {
    totalGeneratedRecordings,
    totalUploadedVideos,
    totalUploadedAudio,
    totalExtractedAudioFiles,
    totalProjects: store.projects.length,
    totalDownloads: store.downloads.length,
    totalSpeakersDetected,
  };
}

export function buildWorkspaceResponse(
  store: PersistedStore,
  capabilities: { ffmpeg: boolean; geminiConfigured: boolean }
): WorkspaceData {
  return {
    projects: store.projects,
    recordings: store.recordings,
    history: store.history,
    downloads: store.downloads,
    settings: store.settings,
    stats: computeStats(store),
    capabilities,
  };
}

export function removeFileIfExists(category: MediaCategory, filename?: string): void {
  if (!filename) return;
  const target = resolveSafeDataPath(category, filename);
  if (target && fs.existsSync(/*turbopackIgnore: true*/ target)) {
    try {
      fs.unlinkSync(target);
    } catch {
      // Ignore cleanup failures
    }
  }
  void deleteMediaFromSupabaseStorage(category, filename);
}
