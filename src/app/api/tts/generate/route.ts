import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { NextRequest, NextResponse } from 'next/server';
import { transformAudioFile } from '@/server/audio.ts';
import { generateSpeechWav } from '@/server/gemini.ts';
import { ensureRuntimeReady, formatErrorMessage, getCapabilities } from '@/server/runtime.ts';
import {
  PROCESSED_DIR,
  addHistoryEntry,
  buildWorkspaceResponse,
  loadStore,
  saveStore,
} from '@/server/store.ts';
import type { AudioRecording } from '@/src/types.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  await ensureRuntimeReady();
  const store = loadStore();
  let tmpRawWav: string | null = null;

  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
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
    } = body;

    const cleanText = String(text || '').trim();
    if (!cleanText) {
      return NextResponse.json(
        { error: 'Please enter or paste some text to convert to speech.' },
        { status: 400 }
      );
    }
    if (cleanText.length > 6000) {
      return NextResponse.json(
        { error: 'Please keep text under 6,000 characters per recording.' },
        { status: 400 }
      );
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
    return NextResponse.json({ recording, workspace: buildWorkspaceResponse(store, capabilities) });
  } catch (err) {
    const message = formatErrorMessage(err);
    addHistoryEntry(store, {
      action: 'Speech generation failed',
      detail: message,
      category: 'tts',
      status: 'failed',
    });
    saveStore(store);
    return NextResponse.json({ error: message }, { status: 500 });
  } finally {
    if (tmpRawWav && fs.existsSync(tmpRawWav)) {
      try {
        fs.unlinkSync(tmpRawWav);
      } catch {
        // ignore
      }
    }
  }
}
