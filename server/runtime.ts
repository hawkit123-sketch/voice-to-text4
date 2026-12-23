import path from 'path';
import { checkFfmpegAvailable } from './audio.ts';
import { isGeminiConfigured } from './gemini.ts';
import { ensureDataDirs, loadStore, saveStore } from './store.ts';
import { getSupabaseStatus } from './supabase.ts';
import { hydrateFromSupabase } from './supabase-store.ts';

export const ALLOWED_EXTENSIONS = new Set([
  '.mp4',
  '.mov',
  '.m4v',
  '.webm',
  '.mkv',
  '.mp3',
  '.wav',
  '.m4a',
  '.ogg',
  '.flac',
  '.aac',
]);

export const MAX_UPLOAD_BYTES = 150 * 1024 * 1024;

let ffmpegAvailableCache: boolean | null = null;
let hydratePromise: Promise<void> | null = null;

export async function ensureRuntimeReady(): Promise<void> {
  ensureDataDirs();
  if (!hydratePromise) {
    hydratePromise = (async () => {
      try {
        const localStore = loadStore();
        const { mergedStore, hydrated } = await hydrateFromSupabase(localStore);
        if (hydrated) {
          saveStore(mergedStore, true);
        }
      } catch {
        // Continue cleanly with local store fallback
      }
    })();
  }
  await hydratePromise;
}

export async function getCapabilities() {
  if (ffmpegAvailableCache === null) {
    ffmpegAvailableCache = await checkFfmpegAvailable();
  }
  return {
    ffmpeg: ffmpegAvailableCache,
    geminiConfigured: isGeminiConfigured(),
    supabaseConfigured: getSupabaseStatus().configured,
  };
}

export function getMimeForFilename(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  const map: Record<string, string> = {
    '.mp4': 'video/mp4',
    '.m4v': 'video/mp4',
    '.mov': 'video/quicktime',
    '.webm': 'video/webm',
    '.mkv': 'video/x-matroska',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.m4a': 'audio/mp4',
    '.ogg': 'audio/ogg',
    '.flac': 'audio/flac',
    '.aac': 'audio/aac',
  };
  return map[ext] || 'application/octet-stream';
}

export function formatErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    const msg = err.message || 'Unexpected processing error.';
    if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED')) {
      return 'The Gemini API key could not be verified. Check Settings > Secrets.';
    }
    if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
      return 'Rate limit or quota reached on the voice processing service. Please wait a moment and try again.';
    }
    return msg;
  }
  return 'Unexpected processing error.';
}
