import { execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import type { MediaFileRef, TranscriptSegment } from '../src/types.ts';
import { PROCESSED_DIR, ensureDataDirs } from './store.ts';
import { uploadMediaToSupabaseStorage } from './supabase-store.ts';

const execFileAsync = promisify(execFile);

export interface MediaProbeInfo {
  duration: number;
  hasVideo: boolean;
  hasAudio: boolean;
  channels: number;
  sampleRate: number;
  videoCodec?: string;
  audioCodec?: string;
  width?: number;
  height?: number;
}

export async function checkFfmpegAvailable(): Promise<boolean> {
  try {
    await execFileAsync('ffmpeg', ['-version'], { timeout: 5000 });
    await execFileAsync('ffprobe', ['-version'], { timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

export async function probeMediaFile(filePath: string): Promise<MediaProbeInfo> {
  const { stdout } = await execFileAsync(
    'ffprobe',
    ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    { maxBuffer: 8 * 1024 * 1024, timeout: 30000 }
  );

  const parsed = JSON.parse(stdout || '{}') as {
    format?: { duration?: string };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      channels?: number;
      sample_rate?: string;
      width?: number;
      height?: number;
      duration?: string;
    }>;
  };

  const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const audioStream = streams.find((s) => s.codec_type === 'audio');

  const rawDuration = Number(
    parsed.format?.duration || audioStream?.duration || videoStream?.duration || 0
  );

  return {
    duration: Number.isFinite(rawDuration) && rawDuration > 0 ? Number(rawDuration.toFixed(2)) : 0,
    hasVideo: Boolean(videoStream),
    hasAudio: Boolean(audioStream),
    channels: Number(audioStream?.channels || 1),
    sampleRate: Number(audioStream?.sample_rate || 44100),
    videoCodec: videoStream?.codec_name,
    audioCodec: audioStream?.codec_name,
    width: videoStream?.width,
    height: videoStream?.height,
  };
}

export function makeMediaRef(
  category: 'uploads' | 'processed',
  filename: string,
  mimeType: string,
  format: string
): MediaFileRef {
  const fullPath =
    category === 'uploads'
      ? path.join(process.cwd(), 'data', 'uploads', filename)
      : path.join(PROCESSED_DIR, filename);
  let sizeBytes = 0;
  try {
    sizeBytes = fs.statSync(fullPath).size;
  } catch {
    sizeBytes = 0;
  }
  if (sizeBytes > 0) {
    void uploadMediaToSupabaseStorage(category, filename, fullPath, mimeType);
  }
  return {
    filename,
    url: `/api/media/${category}/${filename}`,
    sizeBytes,
    mimeType,
    format,
  };
}

export async function runFfmpeg(args: string[], timeoutMs = 180000): Promise<void> {
  await execFileAsync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args], {
    timeout: timeoutMs,
    maxBuffer: 16 * 1024 * 1024,
  });
}

/**
 * Decode audio file to 8kHz mono s16le PCM buffer and compute normalized waveform peaks (0.04..1.0).
 */
export async function computeWaveformPeaks(filePath: string, barCount = 96): Promise<number[]> {
  try {
    const tmpPcm = path.join(PROCESSED_DIR, `peaks-${crypto.randomUUID()}.pcm`);
    await runFfmpeg(
      ['-i', filePath, '-vn', '-ac', '1', '-ar', '4000', '-f', 's16le', tmpPcm],
      60000
    );
    const buffer = fs.readFileSync(tmpPcm);
    try {
      fs.unlinkSync(tmpPcm);
    } catch {
      // ignore
    }

    const totalSamples = Math.floor(buffer.length / 2);
    if (totalSamples <= 0) {
      return Array.from({ length: barCount }, () => 0.12);
    }

    const samplesPerBar = Math.max(1, Math.floor(totalSamples / barCount));
    const peaks: number[] = [];
    let globalMax = 0.001;

    for (let i = 0; i < barCount; i++) {
      const startSample = i * samplesPerBar;
      const endSample = Math.min(totalSamples, startSample + samplesPerBar);
      let sumSquares = 0;
      let count = 0;
      let localMax = 0;
      const stride = Math.max(1, Math.floor((endSample - startSample) / 250));
      for (let s = startSample; s < endSample; s += stride) {
        const val = Math.abs(buffer.readInt16LE(s * 2)) / 32768;
        if (val > localMax) localMax = val;
        sumSquares += val * val;
        count++;
      }
      const rms = count > 0 ? Math.sqrt(sumSquares / count) : 0;
      const blended = localMax * 0.55 + rms * 0.45;
      peaks.push(blended);
      if (blended > globalMax) globalMax = blended;
    }

    return peaks.map((p) => Number(Math.max(0.06, Math.min(1, p / globalMax)).toFixed(3)));
  } catch {
    return Array.from({ length: barCount }, () => 0.18);
  }
}

export async function exportWavAndMp3(
  inputPath: string,
  baseName: string,
  sampleRate = 44100
): Promise<{
  wavRef: MediaFileRef;
  mp3Ref: MediaFileRef;
  wavPath: string;
  mp3Path: string;
  peaks: number[];
  duration: number;
}> {
  ensureDataDirs();
  const sr = [24000, 44100, 48000].includes(sampleRate) ? sampleRate : 44100;
  const wavFilename = `${baseName}.wav`;
  const mp3Filename = `${baseName}.mp3`;
  const wavPath = path.join(PROCESSED_DIR, wavFilename);
  const mp3Path = path.join(PROCESSED_DIR, mp3Filename);

  await runFfmpeg(['-i', inputPath, '-vn', '-ar', String(sr), '-c:a', 'pcm_s16le', wavPath]);
  await runFfmpeg([
    '-i',
    wavPath,
    '-vn',
    '-ar',
    String(sr),
    '-codec:a',
    'libmp3lame',
    '-b:a',
    '192k',
    mp3Path,
  ]);

  const probe = await probeMediaFile(wavPath);
  const peaks = await computeWaveformPeaks(wavPath, 96);

  return {
    wavRef: makeMediaRef('processed', wavFilename, 'audio/wav', 'wav'),
    mp3Ref: makeMediaRef('processed', mp3Filename, 'audio/mpeg', 'mp3'),
    wavPath,
    mp3Path,
    peaks,
    duration: probe.duration,
  };
}

/**
 * Create a compact 16kHz mono MP3 suitable for sending inline to Gemini speech models.
 */
export async function createTranscriptionAudio(inputPath: string): Promise<string> {
  ensureDataDirs();
  const outPath = path.join(PROCESSED_DIR, `transcribe-tmp-${crypto.randomUUID()}.mp3`);
  await runFfmpeg([
    '-i',
    inputPath,
    '-vn',
    '-ac',
    '1',
    '-ar',
    '16000',
    '-codec:a',
    'libmp3lame',
    '-b:a',
    '48k',
    outPath,
  ]);
  return outPath;
}

/**
 * Build FFmpeg `atempo` chain for arbitrary speed ratios (atempo only accepts 0.5..2.0 per stage).
 */
function buildAtempoFilters(speed: number): string[] {
  const clamped = Math.max(0.5, Math.min(2.0, speed));
  const filters: string[] = [];
  let remaining = clamped;
  while (remaining > 2.0) {
    filters.push('atempo=2.0');
    remaining /= 2.0;
  }
  while (remaining < 0.5) {
    filters.push('atempo=0.5');
    remaining /= 0.5;
  }
  if (Math.abs(remaining - 1.0) > 0.005) {
    filters.push(`atempo=${remaining.toFixed(4)}`);
  }
  return filters;
}

export interface AudioTransformParams {
  pitchSemitones?: number; // -12 to +12
  speed?: number; // 0.6 to 1.6
  volume?: number; // 0.1 to 2.0
  eqPreset?: 'warm' | 'bright' | 'deep' | 'broadcast' | 'airy' | 'neutral';
  sampleRate?: number;
}

export async function transformAudioFile(
  inputPath: string,
  baseName: string,
  params: AudioTransformParams
): Promise<{
  wavRef: MediaFileRef;
  mp3Ref: MediaFileRef;
  peaks: number[];
  duration: number;
}> {
  ensureDataDirs();
  const sr = [24000, 44100, 48000].includes(params.sampleRate ?? 44100)
    ? (params.sampleRate ?? 44100)
    : 44100;
  const semitones = Math.max(-12, Math.min(12, Number(params.pitchSemitones ?? 0)));
  const speed = Math.max(0.6, Math.min(1.6, Number(params.speed ?? 1.0)));
  const volume = Math.max(0.1, Math.min(2.0, Number(params.volume ?? 1.0)));
  const eq = params.eqPreset ?? 'neutral';

  const filters: string[] = [];

  // Pitch shift via asetrate + aresample + atempo compensation (preserves timing!)
  if (Math.abs(semitones) > 0.05) {
    const pitchRatio = Math.pow(2, semitones / 12);
    const workRate = 44100;
    filters.push(`aresample=${workRate}`);
    filters.push(`asetrate=${Math.round(workRate * pitchRatio)}`);
    filters.push(`aresample=${sr}`);
    // Compensate speed change introduced by asetrate
    filters.push(...buildAtempoFilters(1 / pitchRatio));
  }

  // Apply requested speaking speed
  if (Math.abs(speed - 1.0) > 0.01) {
    filters.push(...buildAtempoFilters(speed));
  }

  // Vocal tone shaping EQ presets
  if (eq === 'warm') {
    filters.push('equalizer=f=220:width_type=o:width=1.4:g=3.5');
    filters.push('equalizer=f=5500:width_type=o:width=1.8:g=-2.5');
  } else if (eq === 'bright') {
    filters.push('highpass=f=95');
    filters.push('equalizer=f=3600:width_type=o:width=1.5:g=4.0');
    filters.push('equalizer=f=8500:width_type=o:width=1.5:g=2.5');
  } else if (eq === 'deep') {
    filters.push('equalizer=f=135:width_type=o:width=1.3:g=5.0');
    filters.push('equalizer=f=320:width_type=o:width=1.4:g=2.0');
    filters.push('equalizer=f=4800:width_type=o:width=1.6:g=-2.0');
  } else if (eq === 'broadcast') {
    filters.push('highpass=f=70');
    filters.push('equalizer=f=160:width_type=o:width=1.2:g=4.2');
    filters.push('equalizer=f=3200:width_type=o:width=1.5:g=3.0');
    filters.push('acompressor=threshold=-18dB:ratio=3:attack=15:release=180');
  } else if (eq === 'airy') {
    filters.push('highpass=f=120');
    filters.push('equalizer=f=6800:width_type=o:width=1.6:g=4.5');
    filters.push('equalizer=f=200:width_type=o:width=1.4:g=-2.0');
  }

  // Volume adjustment
  if (Math.abs(volume - 1.0) > 0.01) {
    filters.push(`volume=${volume.toFixed(3)}`);
  }

  // Gentle limiter to prevent clipping after EQ/volume boosts
  filters.push('alimiter=limit=0.95');

  const tmpOut = path.join(PROCESSED_DIR, `tmp-tx-${crypto.randomUUID()}.wav`);
  await runFfmpeg([
    '-i',
    inputPath,
    '-vn',
    '-af',
    filters.join(','),
    '-ar',
    String(sr),
    '-c:a',
    'pcm_s16le',
    tmpOut,
  ]);

  const result = await exportWavAndMp3(tmpOut, baseName, sr);
  try {
    fs.unlinkSync(tmpOut);
  } catch {
    // ignore
  }
  return result;
}

/**
 * Extract and concatenate all timestamped segments belonging to one speaker.
 */
export async function buildSpeakerAudioTrack(
  sourceAudioPath: string,
  segments: TranscriptSegment[],
  totalDuration: number,
  baseName: string,
  sampleRate = 44100
): Promise<{
  wavRef: MediaFileRef;
  mp3Ref: MediaFileRef;
  peaks: number[];
  duration: number;
} | null> {
  const validSegments = segments
    .map((s) => ({
      start: Math.max(0, s.start),
      end: Math.min(totalDuration > 0 ? totalDuration : s.end, s.end),
    }))
    .filter((s) => s.end - s.start >= 0.15)
    .sort((a, b) => a.start - b.start);

  if (validSegments.length === 0) return null;

  ensureDataDirs();
  const tempClips: string[] = [];
  const concatListPath = path.join(PROCESSED_DIR, `concat-${crypto.randomUUID()}.txt`);
  const mergedPath = path.join(PROCESSED_DIR, `merged-${crypto.randomUUID()}.wav`);

  try {
    for (let i = 0; i < validSegments.length; i++) {
      const seg = validSegments[i];
      const clipPath = path.join(PROCESSED_DIR, `seg-${crypto.randomUUID()}.wav`);
      const segDuration = Math.max(0.15, seg.end - seg.start);
      await runFfmpeg([
        '-ss',
        seg.start.toFixed(3),
        '-t',
        segDuration.toFixed(3),
        '-i',
        sourceAudioPath,
        '-vn',
        '-ac',
        '1',
        '-ar',
        String(sampleRate),
        '-c:a',
        'pcm_s16le',
        '-af',
        'afade=t=in:d=0.02,areverse,afade=t=in:d=0.02,areverse',
        clipPath,
      ]);
      tempClips.push(clipPath);
    }

    if (tempClips.length === 1) {
      return await exportWavAndMp3(tempClips[0], baseName, sampleRate);
    }

    const lines = tempClips.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n');
    fs.writeFileSync(concatListPath, lines, 'utf8');
    await runFfmpeg([
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      concatListPath,
      '-c:a',
      'pcm_s16le',
      mergedPath,
    ]);
    return await exportWavAndMp3(mergedPath, baseName, sampleRate);
  } finally {
    for (const clip of tempClips) {
      try {
        if (fs.existsSync(clip)) fs.unlinkSync(clip);
      } catch {
        // ignore
      }
    }
    try {
      if (fs.existsSync(concatListPath)) fs.unlinkSync(concatListPath);
    } catch {
      // ignore
    }
    try {
      if (fs.existsSync(mergedPath)) fs.unlinkSync(mergedPath);
    } catch {
      // ignore
    }
  }
}

/**
 * Create cleaned speech, background music (center-cancellation on stereo),
 * and ambient/noise residual tracks using real FFmpeg audio filters.
 */
export async function generateSeparatedEnvironmentTracks(
  sourceAudioPath: string,
  channels: number,
  projectId: string,
  sampleRate = 44100
): Promise<{
  cleanedSpeech: { wavRef: MediaFileRef; mp3Ref: MediaFileRef; peaks: number[]; duration: number };
  backgroundMusic: {
    wavRef: MediaFileRef;
    mp3Ref: MediaFileRef;
    peaks: number[];
    duration: number;
    note: string;
    isStereoIsolated: boolean;
  };
  backgroundNoise: {
    wavRef: MediaFileRef;
    mp3Ref: MediaFileRef;
    peaks: number[];
    duration: number;
    note: string;
  };
}> {
  const sr = [24000, 44100, 48000].includes(sampleRate) ? sampleRate : 44100;
  const cleanTmp = path.join(PROCESSED_DIR, `clean-tmp-${crypto.randomUUID()}.wav`);
  const musicTmp = path.join(PROCESSED_DIR, `music-tmp-${crypto.randomUUID()}.wav`);
  const noiseTmp = path.join(PROCESSED_DIR, `noise-tmp-${crypto.randomUUID()}.wav`);

  try {
    // 1. Cleaned Speech: voice bandpass + FFT noise suppression + gentle loudness leveling
    await runFfmpeg([
      '-i',
      sourceAudioPath,
      '-vn',
      '-af',
      'highpass=f=85,lowpass=f=7800,afftdn=nf=-25:tn=1,dynaudnorm=f=150:g=11',
      '-ar',
      String(sr),
      '-c:a',
      'pcm_s16le',
      cleanTmp,
    ]);

    // 2. Background Music / Instrumental
    let isStereoIsolated = false;
    let musicNote = '';
    if (channels >= 2) {
      // Real stereo center-channel vocal cancellation (keeps stereo panned music & ambience)
      await runFfmpeg([
        '-i',
        sourceAudioPath,
        '-vn',
        '-af',
        'pan=stereo|c0=c0-c1|c1=c1-c0,lowpass=f=14000,highpass=f=35,volume=1.6,alimiter=limit=0.95',
        '-ar',
        String(sr),
        '-c:a',
        'pcm_s16le',
        musicTmp,
      ]);
      isStereoIsolated = true;
      musicNote =
        'Extracted via stereo center-channel cancellation. Centered dialogue is reduced while panned music and ambience remain; reverb tails or off-center voices may still bleed through.';
    } else {
      // Mono fallback: real band-stop filtering outside core speech fundamental formants
      await runFfmpeg([
        '-i',
        sourceAudioPath,
        '-vn',
        '-af',
        'equalizer=f=1000:width_type=o:width=2.0:g=-18,equalizer=f=2400:width_type=o:width=1.8:g=-16,lowpass=f=14000,volume=1.4,alimiter=limit=0.95',
        '-ar',
        String(sr),
        '-c:a',
        'pcm_s16le',
        musicTmp,
      ]);
      isStereoIsolated = false;
      musicNote =
        'This upload is mono (single channel). True vocal/music isolation requires stereo channels or neural stem separation. This track applies speech-band attenuation to highlight non-vocal backing frequencies.';
    }

    // 3. Background Noise / Ambient Residual: subtract cleaned speech from original
    await runFfmpeg([
      '-i',
      sourceAudioPath,
      '-i',
      cleanTmp,
      '-filter_complex',
      '[0:a]aresample=' +
        sr +
        ',aformat=channel_layouts=mono[orig];[1:a]aresample=' +
        sr +
        ',aformat=channel_layouts=mono,volume=-1[inv];[orig][inv]amix=inputs=2:duration=first:normalize=0,volume=1.8,alimiter=limit=0.95[out]',
      '-map',
      '[out]',
      '-ar',
      String(sr),
      '-c:a',
      'pcm_s16le',
      noiseTmp,
    ]);

    const shortId = projectId.slice(0, 8);
    const cleanedSpeech = await exportWavAndMp3(cleanTmp, `sep-${shortId}-cleaned-speech`, sr);
    const backgroundMusic = await exportWavAndMp3(musicTmp, `sep-${shortId}-background-music`, sr);
    const backgroundNoise = await exportWavAndMp3(noiseTmp, `sep-${shortId}-background-noise`, sr);

    return {
      cleanedSpeech,
      backgroundMusic: {
        ...backgroundMusic,
        note: musicNote,
        isStereoIsolated,
      },
      backgroundNoise: {
        ...backgroundNoise,
        note: 'Generated as the residual difference between the original mix and the denoised speech track. Contains room hiss, hum, and filtered non-speech energy.',
      },
    };
  } finally {
    for (const f of [cleanTmp, musicTmp, noiseTmp]) {
      try {
        if (fs.existsSync(/*turbopackIgnore: true*/ f)) fs.unlinkSync(f);
      } catch {
        // ignore
      }
    }
  }
}
