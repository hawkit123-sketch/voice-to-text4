import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import {
  buildSpeakerAudioTrack,
  checkFfmpegAvailable,
  createTranscriptionAudio,
  exportWavAndMp3,
  generateSeparatedEnvironmentTracks,
  makeMediaRef,
  probeMediaFile,
  transformAudioFile,
} from './server/audio.ts';
import {
  generateTranscriptDocx,
  generateTranscriptSrt,
  generateTranscriptTxt,
} from './server/exports.ts';
import {
  generateSpeechWav,
  isGeminiConfigured,
  quickTranscribeClip,
  transcribeAndDiarizeAudio,
} from './server/gemini.ts';
import {
  PROCESSED_DIR,
  UPLOADS_DIR,
  addHistoryEntry,
  buildWorkspaceResponse,
  ensureDataDirs,
  loadStore,
  makeSafeDownloadName,
  removeFileIfExists,
  resolveSafeDataPath,
  saveStore,
} from './server/store.ts';
import { getSupabaseStatus } from './server/supabase.ts';
import {
  downloadMediaFromSupabaseStorage,
  getSupabaseSyncStatus,
  hydrateFromSupabase,
  probeSupabaseResources,
  pushFullStoreToSupabase,
  readSupabaseSchemaSql,
} from './server/supabase-store.ts';
import type {
  AudioRecording,
  ProjectRecord,
  SeparatedTrack,
  SpeakerProfile,
  TranscriptSegment,
} from './src/types.ts';

ensureDataDirs();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '4mb' }));

const ALLOWED_EXTENSIONS = new Set([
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

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    ensureDataDirs();
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const safeExt = ALLOWED_EXTENSIONS.has(ext) ? ext : '.bin';
    cb(null, `upload-${crypto.randomUUID()}${safeExt}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 150 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    if (
      ALLOWED_EXTENSIONS.has(ext) ||
      mime.startsWith('video/') ||
      mime.startsWith('audio/')
    ) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported file format. Upload MP4, MOV, WebM, MKV, MP3, WAV, M4A, or OGG.'));
    }
  },
});

let ffmpegAvailableCache: boolean | null = null;
async function getCapabilities() {
  if (ffmpegAvailableCache === null) {
    ffmpegAvailableCache = await checkFfmpegAvailable();
  }
  return {
    ffmpeg: ffmpegAvailableCache,
    geminiConfigured: isGeminiConfigured(),
  };
}

function getMimeForFilename(filename: string): string {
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

function formatErrorMessage(err: unknown): string {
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

// Health check
app.get('/api/health', async (_req, res) => {
  const capabilities = await getCapabilities();
  const supabase = getSupabaseStatus();
  res.json({ ok: true, capabilities: { ...capabilities, supabaseConfigured: supabase.configured } });
});

// Live Supabase database & storage status
app.get('/api/supabase/status', async (_req, res) => {
  const status = await probeSupabaseResources();
  res.json({
    ...status,
    schemaSql: status.schemaReady ? undefined : readSupabaseSchemaSql(),
  });
});

// Manual sync trigger (after creating tables or bucket in Supabase)
app.post('/api/supabase/sync', async (_req, res) => {
  const local = loadStore();
  const status = await probeSupabaseResources();
  if (!status.schemaReady) {
    res.json({
      ...status,
      schemaSql: readSupabaseSchemaSql(),
    });
    return;
  }
  const { mergedStore } = await hydrateFromSupabase(local);
  saveStore(mergedStore, true);
  const finalStatus = await pushFullStoreToSupabase(mergedStore);
  const capabilities = await getCapabilities();
  res.json({
    ...finalStatus,
    workspace: buildWorkspaceResponse(mergedStore, capabilities),
  });
});

// Workspace state
app.get('/api/workspace', async (_req, res) => {
  const store = loadStore();
  const capabilities = await getCapabilities();
  res.json(buildWorkspaceResponse(store, capabilities));
});

// Settings
app.post('/api/settings', async (req, res) => {
  const store = loadStore();
  const body = (req.body || {}) as Record<string, unknown>;
  if (body.defaultFormat === 'mp3' || body.defaultFormat === 'wav') {
    store.settings.defaultFormat = body.defaultFormat;
  }
  if ([24000, 44100, 48000].includes(Number(body.defaultSampleRate))) {
    store.settings.defaultSampleRate = Number(body.defaultSampleRate) as 24000 | 44100 | 48000;
  }
  if (typeof body.defaultVoice === 'string' && body.defaultVoice.trim()) {
    store.settings.defaultVoice = body.defaultVoice.trim().slice(0, 40);
  }
  if (typeof body.defaultLanguage === 'string' && body.defaultLanguage.trim()) {
    store.settings.defaultLanguage = body.defaultLanguage.trim().slice(0, 20);
  }
  if (typeof body.defaultStyle === 'string' && body.defaultStyle.trim()) {
    store.settings.defaultStyle = body.defaultStyle.trim().slice(0, 40);
  }
  if (typeof body.preserveOriginalWords === 'boolean') {
    store.settings.preserveOriginalWords = body.preserveOriginalWords;
  }
  if (typeof body.permissionNoticeAcknowledged === 'boolean') {
    store.settings.permissionNoticeAcknowledged = body.permissionNoticeAcknowledged;
  }
  saveStore(store);
  const capabilities = await getCapabilities();
  res.json(buildWorkspaceResponse(store, capabilities));
});

// Safe range-request media streaming & downloads
app.get('/api/media/:category/:filename', async (req, res) => {
  const category = req.params.category === 'uploads' ? 'uploads' : req.params.category === 'processed' ? 'processed' : null;
  if (!category) {
    res.status(400).json({ error: 'Invalid media category.' });
    return;
  }
  const filePath = resolveSafeDataPath(category, req.params.filename);
  if (!filePath) {
    res.status(404).json({ error: 'Media file not found.' });
    return;
  }
  if (!fs.existsSync(filePath)) {
    const restored = await downloadMediaFromSupabaseStorage(category, req.params.filename, filePath);
    if (!restored || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Media file not found.' });
      return;
    }
  }

  const stat = fs.statSync(filePath);
  const mimeType = getMimeForFilename(req.params.filename);
  const isDownload = req.query.download === '1';

  if (isDownload) {
    const ext = path.extname(req.params.filename).replace('.', '') || 'wav';
    const requestedName =
      typeof req.query.name === 'string' ? req.query.name : path.basename(req.params.filename, path.extname(req.params.filename));
    const safeName = makeSafeDownloadName(requestedName, ext);

    // Log download event
    const store = loadStore();
    store.downloads.unshift({
      id: crypto.randomUUID(),
      title: requestedName.slice(0, 120),
      format: ext.toUpperCase(),
      category: typeof req.query.kind === 'string' ? req.query.kind.slice(0, 60) : 'Audio',
      sizeBytes: stat.size,
      url: `/api/media/${category}/${req.params.filename}`,
      downloadedAt: new Date().toISOString(),
    });
    if (store.downloads.length > 200) {
      store.downloads = store.downloads.slice(0, 200);
    }
    saveStore(store);

    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Content-Length', String(stat.size));
    fs.createReadStream(filePath).pipe(res);
    return;
  }

  const range = req.headers.range;
  if (range) {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
    if (Number.isNaN(start) || Number.isNaN(end) || start >= stat.size || end >= stat.size || start > end) {
      res.status(416).setHeader('Content-Range', `bytes */${stat.size}`).end();
      return;
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Length', String(end - start + 1));
    res.setHeader('Content-Type', mimeType);
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Length', String(stat.size));
  res.setHeader('Content-Type', mimeType);
  fs.createReadStream(filePath).pipe(res);
});

// Log transcript download
app.post('/api/projects/:id/export-transcript', async (req, res) => {
  try {
    const store = loadStore();
    const project = store.projects.find((p) => p.id === req.params.id);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const format = String(req.body?.format || 'txt').toLowerCase();
    if (!['txt', 'srt', 'docx'].includes(format)) {
      res.status(400).json({ error: 'Unsupported transcript format. Use TXT, SRT, or DOCX.' });
      return;
    }

    let buffer: Buffer;
    let contentType = 'text/plain; charset=utf-8';
    if (format === 'txt') {
      buffer = Buffer.from(generateTranscriptTxt(project), 'utf8');
    } else if (format === 'srt') {
      buffer = Buffer.from(generateTranscriptSrt(project), 'utf8');
      contentType = 'application/x-subrip; charset=utf-8';
    } else {
      buffer = await generateTranscriptDocx(project);
      contentType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    }

    const safeName = makeSafeDownloadName(`${project.title}-transcript`, format);
    store.downloads.unshift({
      id: crypto.randomUUID(),
      title: `${project.title} Transcript`,
      format: format.toUpperCase(),
      category: 'Transcript',
      sizeBytes: buffer.length,
      url: `/api/projects/${project.id}/export-transcript`,
      downloadedAt: new Date().toISOString(),
    });
    saveStore(store);

    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Length', String(buffer.length));
    res.send(buffer);
  } catch (err) {
    res.status(500).json({ error: formatErrorMessage(err) });
  }
});

// 1. Text-to-Speech generation
app.post('/api/tts/generate', async (req, res) => {
  const store = loadStore();
  let tmpRawWav: string | null = null;
  try {
    const {
      text,
      title,
      voice = 'Kore',
      language = 'en-US',
      stylePrompt = 'Natural, clear, conversational speaking voice',
      styleLabel = 'Natural',
      speed = 1.0,
      pitch = 0,
      volume = 1.0,
      expressive = false,
    } = (req.body || {}) as Record<string, unknown>;

    const cleanText = String(text || '').trim();
    if (!cleanText) {
      res.status(400).json({ error: 'Please enter or paste some text to convert to speech.' });
      return;
    }
    if (cleanText.length > 6000) {
      res.status(400).json({ error: 'Please keep text under 6,000 characters per recording.' });
      return;
    }

    const wavBuffer = await generateSpeechWav({
      text: cleanText,
      voice: String(voice),
      language: String(language),
      stylePrompt: String(stylePrompt),
      expressive: Boolean(expressive),
    });

    const id = crypto.randomUUID();
    tmpRawWav = path.join(PROCESSED_DIR, `tts-raw-${id}.wav`);
    fs.writeFileSync(tmpRawWav, wavBuffer);

    const sampleRate = store.settings.defaultSampleRate || 44100;
    const processed = await transformAudioFile(tmpRawWav, `tts-${id.slice(0, 8)}`, {
      pitchSemitones: Number(pitch) || 0,
      speed: Number(speed) || 1.0,
      volume: Number(volume) || 1.0,
      eqPreset: 'neutral',
      sampleRate,
    });

    const recTitle =
      String(title || '').trim().slice(0, 90) ||
      cleanText.slice(0, 42).replace(/\s+/g, ' ').trim() + (cleanText.length > 42 ? '…' : '');

    const recording: AudioRecording = {
      id,
      title: recTitle,
      category: 'generated-speech',
      createdAt: new Date().toISOString(),
      duration: processed.duration,
      text: cleanText,
      voiceName: String(voice),
      language: String(language),
      style: String(styleLabel),
      speed: Number(speed) || 1.0,
      pitch: Number(pitch) || 0,
      volume: Number(volume) || 1.0,
      mode: Boolean(expressive) ? 'Expressive' : 'Standard',
      audioWav: processed.wavRef,
      audioMp3: processed.mp3Ref,
      peaks: processed.peaks,
    };

    store.recordings.unshift(recording);
    addHistoryEntry(store, {
      action: 'Generated speech',
      detail: `${recTitle} · ${voice} · ${language}`,
      category: 'tts',
      status: 'completed',
    });
    saveStore(store);

    const capabilities = await getCapabilities();
    res.json({ recording, workspace: buildWorkspaceResponse(store, capabilities) });
  } catch (err) {
    const message = formatErrorMessage(err);
    addHistoryEntry(store, {
      action: 'Speech generation failed',
      detail: message,
      category: 'tts',
      status: 'failed',
    });
    saveStore(store);
    res.status(500).json({ error: message });
  } finally {
    if (tmpRawWav && fs.existsSync(tmpRawWav)) {
      try {
        fs.unlinkSync(tmpRawWav);
      } catch {
        // ignore
      }
    }
  }
});

// 2. Upload Video / Audio & extract original audio
app.post('/api/media/upload', (req, res) => {
  upload.single('file')(req, res, async (uploadErr: unknown) => {
    if (uploadErr) {
      res.status(400).json({ error: formatErrorMessage(uploadErr) });
      return;
    }
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'No file uploaded. Please select a video or audio file.' });
      return;
    }

    const store = loadStore();
    try {
      const probe = await probeMediaFile(file.path);
      if (!probe.hasAudio && !probe.hasVideo) {
        removeFileIfExists('uploads', file.filename);
        res.status(400).json({ error: 'The uploaded file does not appear to contain valid media streams.' });
        return;
      }

      const id = crypto.randomUUID();
      const mediaType: 'video' | 'audio' = probe.hasVideo ? 'video' : 'audio';
      const origExt = path.extname(file.originalname || '').replace('.', '').toLowerCase() || (mediaType === 'video' ? 'mp4' : 'mp3');
      const originalRef = makeMediaRef(
        'uploads',
        file.filename,
        file.mimetype || getMimeForFilename(file.filename),
        origExt
      );

      let extractedWav;
      let extractedMp3;
      let peaks: number[] = Array.from({ length: 96 }, () => 0.16);
      let duration = probe.duration;

      if (probe.hasAudio) {
        const extracted = await exportWavAndMp3(
          file.path,
          `ext-${id.slice(0, 8)}`,
          store.settings.defaultSampleRate || 44100
        );
        extractedWav = extracted.wavRef;
        extractedMp3 = extracted.mp3Ref;
        peaks = extracted.peaks;
        duration = extracted.duration || probe.duration;
      }

      const rawBase = path.basename(file.originalname || 'Uploaded Media', path.extname(file.originalname || ''));
      const cleanTitle = rawBase.replace(/[_-]+/g, ' ').trim().slice(0, 90) || 'Uploaded Recording';

      const project: ProjectRecord = {
        id,
        title: cleanTitle,
        mediaType,
        originalFilename: file.originalname || file.filename,
        mimeType: file.mimetype || getMimeForFilename(file.filename),
        sizeBytes: file.size,
        duration,
        sampleRate: probe.sampleRate,
        channels: probe.channels,
        videoCodec: probe.videoCodec,
        audioCodec: probe.audioCodec,
        width: probe.width,
        height: probe.height,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        saved: true,
        originalMedia: originalRef,
        extractedWav,
        extractedMp3,
        peaks,
        segments: [],
        speakers: [],
        separatedTracks: [],
        status: 'uploaded',
      };

      store.projects.unshift(project);

      if (extractedWav && extractedMp3) {
        store.recordings.unshift({
          id: crypto.randomUUID(),
          title: `${cleanTitle} (Extracted Audio)`,
          category: 'extracted-audio',
          projectId: project.id,
          createdAt: project.createdAt,
          duration,
          sourceLabel: file.originalname,
          audioWav: extractedWav,
          audioMp3: extractedMp3,
          originalRef,
          peaks,
        });
      }

      addHistoryEntry(store, {
        action: mediaType === 'video' ? 'Uploaded video & extracted audio' : 'Uploaded audio recording',
        detail: `${cleanTitle} (${Math.round(duration)}s)`,
        category: 'upload',
        status: 'completed',
        projectId: project.id,
      });

      saveStore(store);
      const capabilities = await getCapabilities();
      res.json({ project, workspace: buildWorkspaceResponse(store, capabilities) });
    } catch (err) {
      removeFileIfExists('uploads', file.filename);
      const message = formatErrorMessage(err);
      addHistoryEntry(store, {
        action: 'Media upload processing failed',
        detail: message,
        category: 'upload',
        status: 'failed',
      });
      saveStore(store);
      res.status(500).json({ error: message });
    }
  });
});

// Explicit extract audio endpoint (re-extract or extract on demand)
app.post('/api/projects/:id/extract-audio', async (req, res) => {
  const store = loadStore();
  const project = store.projects.find((p) => p.id === req.params.id);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const sourcePath = resolveSafeDataPath('uploads', project.originalMedia.filename);
  if (!sourcePath || !fs.existsSync(sourcePath)) {
    res.status(404).json({ error: 'Original uploaded file is missing on the server.' });
    return;
  }
  try {
    const extracted = await exportWavAndMp3(
      sourcePath,
      `ext-${project.id.slice(0, 8)}-${crypto.randomBytes(2).toString('hex')}`,
      store.settings.defaultSampleRate || 44100
    );
    project.extractedWav = extracted.wavRef;
    project.extractedMp3 = extracted.mp3Ref;
    project.peaks = extracted.peaks;
    project.duration = extracted.duration || project.duration;
    project.updatedAt = new Date().toISOString();

    const existing = store.recordings.find(
      (r) => r.projectId === project.id && r.category === 'extracted-audio'
    );
    if (existing) {
      existing.audioWav = extracted.wavRef;
      existing.audioMp3 = extracted.mp3Ref;
      existing.peaks = extracted.peaks;
      existing.duration = extracted.duration;
    } else {
      store.recordings.unshift({
        id: crypto.randomUUID(),
        title: `${project.title} (Extracted Audio)`,
        category: 'extracted-audio',
        projectId: project.id,
        createdAt: new Date().toISOString(),
        duration: extracted.duration,
        sourceLabel: project.originalFilename,
        audioWav: extracted.wavRef,
        audioMp3: extracted.mp3Ref,
        originalRef: project.originalMedia,
        peaks: extracted.peaks,
      });
    }

    addHistoryEntry(store, {
      action: 'Extracted audio',
      detail: project.title,
      category: 'upload',
      status: 'completed',
      projectId: project.id,
    });
    saveStore(store);
    const capabilities = await getCapabilities();
    res.json({ project, workspace: buildWorkspaceResponse(store, capabilities) });
  } catch (err) {
    res.status(500).json({ error: formatErrorMessage(err) });
  }
});

// 3. Transcribe + Multi-Speaker Detection + Individual Speaker Clip Slicing
app.post('/api/projects/:id/transcribe', async (req, res) => {
  const store = loadStore();
  const project = store.projects.find((p) => p.id === req.params.id);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }

  const audioSource = project.extractedWav
    ? resolveSafeDataPath('processed', project.extractedWav.filename)
    : resolveSafeDataPath('uploads', project.originalMedia.filename);

  if (!audioSource || !fs.existsSync(audioSource)) {
    res.status(400).json({ error: 'No audio track found for this project. Extract audio first.' });
    return;
  }

  let tmpCompactMp3: string | null = null;
  try {
    tmpCompactMp3 = await createTranscriptionAudio(audioSource);
    const result = await transcribeAndDiarizeAudio(tmpCompactMp3, project.duration);

    const existingLabels = new Map<number, string>();
    for (const sp of project.speakers) {
      existingLabels.set(sp.speakerNumber, sp.label);
    }

    // Build speaker profiles
    const speakers: SpeakerProfile[] = result.speakers.map((sp) => {
      const speakerId = `spk-${project.id.slice(0, 6)}-${sp.speakerNumber}`;
      const existingLabel = existingLabels.get(sp.speakerNumber);
      return {
        id: speakerId,
        speakerNumber: sp.speakerNumber,
        label: existingLabel || `Speaker ${sp.speakerNumber}`,
        genderEstimate: sp.genderEstimate,
        characteristics: sp.characteristics,
        segmentCount: 0,
        totalDuration: 0,
        selected: true,
      };
    });

    const speakerByNum = new Map<number, SpeakerProfile>();
    for (const s of speakers) speakerByNum.set(s.speakerNumber, s);

    const segments: TranscriptSegment[] = result.segments.map((seg, idx) => {
      const sp = speakerByNum.get(seg.speakerNumber);
      const dur = Math.max(0, seg.endSeconds - seg.startSeconds);
      if (sp) {
        sp.segmentCount += 1;
        sp.totalDuration = Number((sp.totalDuration + dur).toFixed(2));
      }
      return {
        id: `seg-${project.id.slice(0, 6)}-${idx + 1}`,
        speakerId: sp?.id || `spk-${project.id.slice(0, 6)}-${seg.speakerNumber}`,
        speakerNumber: seg.speakerNumber,
        start: seg.startSeconds,
        end: seg.endSeconds,
        text: seg.text,
        overlaps: seg.overlaps,
      };
    });

    // Slice real individual speaker audio tracks using FFmpeg
    // Remove previous speaker recordings for this project from download library
    for (const oldSp of project.speakers) {
      removeFileIfExists('processed', oldSp.audioWav?.filename);
      removeFileIfExists('processed', oldSp.audioMp3?.filename);
    }
    store.recordings = store.recordings.filter(
      (r) => !(r.projectId === project.id && r.category === 'speaker-recording')
    );

    const sampleRate = store.settings.defaultSampleRate || 44100;
    for (const sp of speakers) {
      const spSegments = segments.filter((s) => s.speakerNumber === sp.speakerNumber);
      const sliced = await buildSpeakerAudioTrack(
        audioSource,
        spSegments,
        project.duration,
        `spk-${project.id.slice(0, 6)}-${sp.speakerNumber}-${crypto.randomBytes(2).toString('hex')}`,
        sampleRate
      );
      if (sliced) {
        sp.audioWav = sliced.wavRef;
        sp.audioMp3 = sliced.mp3Ref;
        sp.peaks = sliced.peaks;

        store.recordings.unshift({
          id: crypto.randomUUID(),
          title: `${project.title} — ${sp.label}`,
          category: 'speaker-recording',
          projectId: project.id,
          speakerId: sp.id,
          createdAt: new Date().toISOString(),
          duration: sliced.duration,
          sourceLabel: `${sp.genderEstimate} voice`,
          audioWav: sliced.wavRef,
          audioMp3: sliced.mp3Ref,
          peaks: sliced.peaks,
        });
      }
    }

    project.fullTranscript = result.fullTranscript;
    project.detectedLanguage = result.detectedLanguage;
    project.segments = segments;
    project.speakers = speakers;
    project.overlapWarning = result.overlapNote;
    project.status = 'transcribed';
    project.lastError = undefined;
    project.updatedAt = new Date().toISOString();

    addHistoryEntry(store, {
      action: 'Transcribed & detected speakers',
      detail: `${project.title} · ${speakers.length} speaker${speakers.length === 1 ? '' : 's'} · ${segments.length} sentences`,
      category: 'transcribe',
      status: 'completed',
      projectId: project.id,
    });
    saveStore(store);

    const capabilities = await getCapabilities();
    res.json({ project, workspace: buildWorkspaceResponse(store, capabilities) });
  } catch (err) {
    const message = formatErrorMessage(err);
    project.lastError = message;
    addHistoryEntry(store, {
      action: 'Transcription failed',
      detail: `${project.title}: ${message}`,
      category: 'transcribe',
      status: 'failed',
      projectId: project.id,
    });
    saveStore(store);
    res.status(500).json({ error: message });
  } finally {
    if (tmpCompactMp3 && fs.existsSync(tmpCompactMp3)) {
      try {
        fs.unlinkSync(tmpCompactMp3);
      } catch {
        // ignore
      }
    }
  }
});

// Rename speaker
app.patch('/api/projects/:id/speakers/:speakerId', async (req, res) => {
  const store = loadStore();
  const project = store.projects.find((p) => p.id === req.params.id);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const speaker = project.speakers.find((s) => s.id === req.params.speakerId);
  if (!speaker) {
    res.status(404).json({ error: 'Speaker not found.' });
    return;
  }
  const { label, selected } = (req.body || {}) as { label?: string; selected?: boolean };
  if (typeof label === 'string' && label.trim()) {
    speaker.label = label.trim().slice(0, 60);
    const matchingRec = store.recordings.find(
      (r) => r.projectId === project.id && r.speakerId === speaker.id
    );
    if (matchingRec) {
      matchingRec.title = `${project.title} — ${speaker.label}`;
    }
    const matchingTrack = project.separatedTracks.find((t) => t.id === `track-${speaker.id}`);
    if (matchingTrack) {
      matchingTrack.name = `${speaker.label} Voice`;
    }
  }
  if (typeof selected === 'boolean') {
    speaker.selected = selected;
  }
  project.updatedAt = new Date().toISOString();
  saveStore(store);
  const capabilities = await getCapabilities();
  res.json({ project, workspace: buildWorkspaceResponse(store, capabilities) });
});

// 4. Voice Separation Workspace
app.post('/api/projects/:id/separate', async (req, res) => {
  const store = loadStore();
  const project = store.projects.find((p) => p.id === req.params.id);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }

  const origUploadPath = resolveSafeDataPath('uploads', project.originalMedia.filename);
  const extractedPath = project.extractedWav
    ? resolveSafeDataPath('processed', project.extractedWav.filename)
    : null;
  const sourcePath = origUploadPath && fs.existsSync(origUploadPath) ? origUploadPath : extractedPath;

  if (!sourcePath || !fs.existsSync(sourcePath)) {
    res.status(404).json({ error: 'Source audio file not found on server.' });
    return;
  }

  try {
    // Cleanup previous separated environment files
    for (const old of project.separatedTracks) {
      if (old.kind !== 'speaker' && old.kind !== 'all-speakers') {
        removeFileIfExists('processed', old.audioWav.filename);
        removeFileIfExists('processed', old.audioMp3.filename);
      }
    }
    store.recordings = store.recordings.filter(
      (r) => !(r.projectId === project.id && (r.category === 'separated-track' || r.category === 'noise-reduced'))
    );

    const sampleRate = store.settings.defaultSampleRate || 44100;
    const env = await generateSeparatedEnvironmentTracks(
      sourcePath,
      project.channels,
      project.id,
      sampleRate
    );

    const tracks: SeparatedTrack[] = [];

    // Dynamic speaker tracks (Speaker 1, Speaker 2, Speaker 3, etc.)
    for (const sp of project.speakers) {
      if (sp.audioWav && sp.audioMp3) {
        tracks.push({
          id: `track-${sp.id}`,
          kind: 'speaker',
          name: `${sp.label} Voice`,
          description: `${sp.genderEstimate} voice · ${sp.segmentCount} detected speaking segments`,
          qualityNote: project.overlapWarning
            ? 'Assembled from diarized speaker timestamps. Moments with simultaneous speech may contain bleed from other speakers.'
            : 'Assembled directly from the speaker’s detected time segments.',
          duration: sp.totalDuration,
          audioWav: sp.audioWav,
          audioMp3: sp.audioMp3,
          peaks: sp.peaks || project.peaks,
          isPerfect: !project.overlapWarning,
        });
      }
    }

    // All speakers together (full extracted audio)
    if (project.extractedWav && project.extractedMp3) {
      tracks.push({
        id: `track-all-${project.id.slice(0, 6)}`,
        kind: 'all-speakers',
        name: 'All Speakers Together',
        description: 'Complete original voice and room mix extracted from your upload.',
        duration: project.duration,
        audioWav: project.extractedWav,
        audioMp3: project.extractedMp3,
        peaks: project.peaks,
        isPerfect: true,
      });
    }

    // Background Music
    tracks.push({
      id: `track-music-${project.id.slice(0, 6)}`,
      kind: 'background-music',
      name: 'Background Music',
      description: env.backgroundMusic.isStereoIsolated
        ? 'Stereo side-channel music and ambience with centered vocals reduced.'
        : 'Speech-band attenuated backing track (mono source).',
      qualityNote: env.backgroundMusic.note,
      duration: env.backgroundMusic.duration,
      audioWav: env.backgroundMusic.wavRef,
      audioMp3: env.backgroundMusic.mp3Ref,
      peaks: env.backgroundMusic.peaks,
      isPerfect: false,
    });

    // Background Noise
    tracks.push({
      id: `track-noise-${project.id.slice(0, 6)}`,
      kind: 'background-noise',
      name: 'Background Noise',
      description: 'Ambient room hiss, hum, and filtered non-speech residual.',
      qualityNote: env.backgroundNoise.note,
      duration: env.backgroundNoise.duration,
      audioWav: env.backgroundNoise.wavRef,
      audioMp3: env.backgroundNoise.mp3Ref,
      peaks: env.backgroundNoise.peaks,
      isPerfect: false,
    });

    // Cleaned Speech
    tracks.push({
      id: `track-cleaned-${project.id.slice(0, 6)}`,
      kind: 'cleaned-speech',
      name: 'Cleaned Speech',
      description: 'Noise-suppressed, high-pass filtered, and loudness-leveled speech track.',
      qualityNote: 'Best starting point for podcasts, transcripts, and voice transformation.',
      duration: env.cleanedSpeech.duration,
      audioWav: env.cleanedSpeech.wavRef,
      audioMp3: env.cleanedSpeech.mp3Ref,
      peaks: env.cleanedSpeech.peaks,
      isPerfect: true,
    });

    project.separatedTracks = tracks;
    project.separationNotes = [
      env.backgroundMusic.note,
      ...(project.overlapWarning ? [project.overlapWarning] : []),
      ...(project.speakers.length === 0
        ? ['Run Speaker Detection first to also populate individual Speaker 1, 2, and 3 isolated tracks.']
        : []),
    ];
    project.status = 'separated';
    project.updatedAt = new Date().toISOString();

    // Register tracks in download library
    store.recordings.unshift(
      {
        id: crypto.randomUUID(),
        title: `${project.title} — Cleaned Speech`,
        category: 'noise-reduced',
        projectId: project.id,
        createdAt: new Date().toISOString(),
        duration: env.cleanedSpeech.duration,
        sourceLabel: 'Denoised vocal track',
        audioWav: env.cleanedSpeech.wavRef,
        audioMp3: env.cleanedSpeech.mp3Ref,
        peaks: env.cleanedSpeech.peaks,
      },
      {
        id: crypto.randomUUID(),
        title: `${project.title} — Background Music`,
        category: 'separated-track',
        projectId: project.id,
        createdAt: new Date().toISOString(),
        duration: env.backgroundMusic.duration,
        sourceLabel: env.backgroundMusic.isStereoIsolated ? 'Stereo side-channel' : 'Mono filtered backing',
        audioWav: env.backgroundMusic.wavRef,
        audioMp3: env.backgroundMusic.mp3Ref,
        peaks: env.backgroundMusic.peaks,
      },
      {
        id: crypto.randomUUID(),
        title: `${project.title} — Background Noise`,
        category: 'separated-track',
        projectId: project.id,
        createdAt: new Date().toISOString(),
        duration: env.backgroundNoise.duration,
        sourceLabel: 'Noise residual',
        audioWav: env.backgroundNoise.wavRef,
        audioMp3: env.backgroundNoise.mp3Ref,
        peaks: env.backgroundNoise.peaks,
      }
    );

    addHistoryEntry(store, {
      action: 'Separated audio tracks',
      detail: `${project.title} · ${tracks.length} tracks generated`,
      category: 'separate',
      status: 'completed',
      projectId: project.id,
    });
    saveStore(store);

    const capabilities = await getCapabilities();
    res.json({ project, workspace: buildWorkspaceResponse(store, capabilities) });
  } catch (err) {
    const message = formatErrorMessage(err);
    addHistoryEntry(store, {
      action: 'Track separation failed',
      detail: `${project.title}: ${message}`,
      category: 'separate',
      status: 'failed',
      projectId: project.id,
    });
    saveStore(store);
    res.status(500).json({ error: message });
  }
});

// 5. Voice Changer (DSP Pitch/Tone OR AI Voice Re-Synthesis)
app.post('/api/voice-changer/transform', async (req, res) => {
  const store = loadStore();
  let tmpFiles: string[] = [];
  try {
    const {
      sourceType, // 'recording' | 'project' | 'speaker'
      sourceId,
      projectId,
      mode = 'dsp', // 'dsp' | 'resynthesis'
      presetLabel = 'Custom Voice Transform',
      pitchSemitones = 0,
      speed = 1.0,
      volume = 1.0,
      eqPreset = 'neutral',
      targetVoice = 'Kore',
      targetLanguage = 'en-US',
      targetStylePrompt = 'Natural, clear, conversational speaking voice',
      hasPermission = false,
    } = (req.body || {}) as Record<string, unknown>;

    if (!hasPermission) {
      res.status(400).json({
        error: 'Please confirm you have permission to transform this voice before processing.',
      });
      return;
    }

    let inputPath: string | null = null;
    let sourceLabel = 'Selected Audio';
    let knownTranscript = '';
    let originalRef = undefined;

    if (sourceType === 'recording') {
      const rec = store.recordings.find((r) => r.id === String(sourceId));
      if (!rec) {
        res.status(404).json({ error: 'Selected recording was not found.' });
        return;
      }
      const fname = rec.audioWav?.filename || rec.audioMp3?.filename;
      inputPath = fname ? resolveSafeDataPath('processed', fname) : null;
      sourceLabel = rec.title;
      knownTranscript = rec.text || '';
      originalRef = rec.audioMp3 || rec.audioWav;
    } else if (sourceType === 'speaker') {
      const proj = store.projects.find((p) => p.id === String(projectId));
      const sp = proj?.speakers.find((s) => s.id === String(sourceId));
      if (!proj || !sp) {
        res.status(404).json({ error: 'Selected speaker recording was not found.' });
        return;
      }
      const fname = sp.audioWav?.filename || sp.audioMp3?.filename;
      inputPath = fname ? resolveSafeDataPath('processed', fname) : null;
      sourceLabel = `${proj.title} — ${sp.label}`;
      knownTranscript = proj.segments
        .filter((seg) => seg.speakerId === sp.id)
        .map((seg) => seg.text)
        .join(' ');
      originalRef = sp.audioMp3 || sp.audioWav;
    } else {
      const proj = store.projects.find((p) => p.id === String(sourceId || projectId));
      if (!proj) {
        res.status(404).json({ error: 'Selected project was not found.' });
        return;
      }
      const fname = proj.extractedWav?.filename || proj.extractedMp3?.filename;
      inputPath = fname
        ? resolveSafeDataPath('processed', fname)
        : resolveSafeDataPath('uploads', proj.originalMedia.filename);
      sourceLabel = proj.title;
      knownTranscript = proj.fullTranscript || '';
      originalRef = proj.extractedMp3 || proj.extractedWav;
    }

    if (!inputPath || !fs.existsSync(inputPath)) {
      res.status(404).json({ error: 'Source audio file could not be located on the server.' });
      return;
    }

    const id = crypto.randomUUID();
    const sampleRate = store.settings.defaultSampleRate || 44100;
    let processSourcePath = inputPath;
    let usedTranscript = knownTranscript;
    let modeSummary = 'DSP Timing-Preserving Transform';

    if (mode === 'resynthesis') {
      if (!usedTranscript.trim()) {
        const compactMp3 = await createTranscriptionAudio(inputPath);
        tmpFiles.push(compactMp3);
        usedTranscript = await quickTranscribeClip(compactMp3);
      }
      const resynthWav = await generateSpeechWav({
        text: usedTranscript,
        voice: String(targetVoice),
        language: String(targetLanguage),
        stylePrompt: String(targetStylePrompt),
        expressive: false,
      });
      const resynthPath = path.join(PROCESSED_DIR, `vc-resynth-${id}.wav`);
      fs.writeFileSync(resynthPath, resynthWav);
      tmpFiles.push(resynthPath);
      processSourcePath = resynthPath;
      modeSummary = `Voice Re-Synthesis (${targetVoice} · ${targetLanguage})`;
    }

    const validEq = ['warm', 'bright', 'deep', 'broadcast', 'airy', 'neutral'].includes(String(eqPreset))
      ? (String(eqPreset) as 'warm' | 'bright' | 'deep' | 'broadcast' | 'airy' | 'neutral')
      : 'neutral';

    const transformed = await transformAudioFile(processSourcePath, `vc-${id.slice(0, 8)}`, {
      pitchSemitones: mode === 'resynthesis' ? 0 : Number(pitchSemitones) || 0,
      speed: Number(speed) || 1.0,
      volume: Number(volume) || 1.0,
      eqPreset: validEq,
      sampleRate,
    });

    const newRec: AudioRecording = {
      id,
      title: `${sourceLabel} — ${String(presetLabel)}`,
      category: 'voice-changed',
      projectId: typeof projectId === 'string' ? projectId : undefined,
      createdAt: new Date().toISOString(),
      duration: transformed.duration,
      text: usedTranscript || undefined,
      voiceName: mode === 'resynthesis' ? String(targetVoice) : String(presetLabel),
      language: mode === 'resynthesis' ? String(targetLanguage) : undefined,
      speed: Number(speed) || 1.0,
      pitch: Number(pitchSemitones) || 0,
      volume: Number(volume) || 1.0,
      mode: modeSummary,
      sourceLabel,
      audioWav: transformed.wavRef,
      audioMp3: transformed.mp3Ref,
      originalRef,
      peaks: transformed.peaks,
    };

    store.recordings.unshift(newRec);
    addHistoryEntry(store, {
      action: 'Transformed voice',
      detail: `${sourceLabel} · ${String(presetLabel)} (${mode === 'resynthesis' ? 'AI Re-Synthesis' : 'DSP'})`,
      category: 'voice-change',
      status: 'completed',
      projectId: typeof projectId === 'string' ? projectId : undefined,
    });
    saveStore(store);

    const capabilities = await getCapabilities();
    res.json({ recording: newRec, workspace: buildWorkspaceResponse(store, capabilities) });
  } catch (err) {
    const message = formatErrorMessage(err);
    addHistoryEntry(store, {
      action: 'Voice transformation failed',
      detail: message,
      category: 'voice-change',
      status: 'failed',
    });
    saveStore(store);
    res.status(500).json({ error: message });
  } finally {
    for (const tmp of tmpFiles) {
      try {
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      } catch {
        // ignore
      }
    }
  }
});

// Project update (rename / save toggle)
app.patch('/api/projects/:id', async (req, res) => {
  const store = loadStore();
  const project = store.projects.find((p) => p.id === req.params.id);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const { title, saved } = (req.body || {}) as { title?: string; saved?: boolean };
  if (typeof title === 'string' && title.trim()) {
    project.title = title.trim().slice(0, 90);
  }
  if (typeof saved === 'boolean') {
    project.saved = saved;
  }
  project.updatedAt = new Date().toISOString();
  saveStore(store);
  const capabilities = await getCapabilities();
  res.json({ project, workspace: buildWorkspaceResponse(store, capabilities) });
});

// Delete project and its generated files
app.delete('/api/projects/:id', async (req, res) => {
  const store = loadStore();
  const idx = store.projects.findIndex((p) => p.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const project = store.projects[idx];
  removeFileIfExists('uploads', project.originalMedia.filename);
  removeFileIfExists('processed', project.extractedWav?.filename);
  removeFileIfExists('processed', project.extractedMp3?.filename);
  for (const sp of project.speakers) {
    removeFileIfExists('processed', sp.audioWav?.filename);
    removeFileIfExists('processed', sp.audioMp3?.filename);
  }
  for (const tr of project.separatedTracks) {
    removeFileIfExists('processed', tr.audioWav.filename);
    removeFileIfExists('processed', tr.audioMp3.filename);
  }
  const related = store.recordings.filter((r) => r.projectId === project.id);
  for (const r of related) {
    removeFileIfExists('processed', r.audioWav?.filename);
    removeFileIfExists('processed', r.audioMp3?.filename);
  }
  store.recordings = store.recordings.filter((r) => r.projectId !== project.id);
  store.projects.splice(idx, 1);

  addHistoryEntry(store, {
    action: 'Deleted project',
    detail: project.title,
    category: 'project',
    status: 'completed',
  });
  saveStore(store);
  const capabilities = await getCapabilities();
  res.json({ workspace: buildWorkspaceResponse(store, capabilities) });
});

// Delete single recording
app.delete('/api/recordings/:id', async (req, res) => {
  const store = loadStore();
  const idx = store.recordings.findIndex((r) => r.id === req.params.id);
  if (idx === -1) {
    res.status(404).json({ error: 'Recording not found.' });
    return;
  }
  const rec = store.recordings[idx];
  removeFileIfExists('processed', rec.audioWav?.filename);
  removeFileIfExists('processed', rec.audioMp3?.filename);
  store.recordings.splice(idx, 1);
  saveStore(store);
  const capabilities = await getCapabilities();
  res.json({ workspace: buildWorkspaceResponse(store, capabilities) });
});

// Unknown API routes return clean JSON 404
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

async function startServer() {
  const port = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === 'production';

  // Hydrate persisted workspace from Supabase when configured & schema exists
  const localStore = loadStore();
  const { mergedStore, hydrated, status } = await hydrateFromSupabase(localStore);
  if (hydrated) {
    saveStore(mergedStore, true);
    console.log('VoiceCraft workspace hydrated from Supabase');
  } else if (status.configured && !status.schemaReady) {
    console.log('Supabase connected; awaiting schema setup (supabase/schema.sql)');
  }

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`VoiceCraft server listening on port ${port} (storage: ${getSupabaseSyncStatus().activeBackend})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start VoiceCraft server:', err);
  process.exit(1);
});
