import path from 'path';
import { checkFfmpegAvailable } from './audio.ts';
import { isGeminiConfigured } from './gemini.ts';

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

let ffmpegAvailableCache: boolean | null = null;

export async function getCapabilities() {
  if (ffmpegAvailableCache === null) {
    ffmpegAvailableCache = await checkFfmpegAvailable();
  }
  return {
    ffmpeg: ffmpegAvailableCache,
    geminiConfigured: isGeminiConfigured(),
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
