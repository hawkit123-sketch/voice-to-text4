import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { NextRequest, NextResponse } from 'next/server';
import { createTranscriptionAudio, transformAudioFile } from '@/server/audio.ts';
import { generateSpeechWav, quickTranscribeClip } from '@/server/gemini.ts';
import { ensureRuntimeReady, formatErrorMessage, getCapabilities } from '@/server/runtime.ts';
import {
  PROCESSED_DIR,
  addHistoryEntry,
  buildWorkspaceResponse,
  loadStore,
  resolveSafeDataPath,
  saveStore,
} from '@/server/store.ts';
import type { AudioRecording } from '@/src/types.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  await ensureRuntimeReady();
  const store = loadStore();
  const tmpFiles: string[] = [];

  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const {
      sourceType,
      sourceId,
      projectId,
      mode = 'dsp',
      presetLabel = 'Custom Voice Transform',
      pitchSemitones = 0,
      speed = 1.0,
      volume = 1.0,
      eqPreset = 'neutral',
      targetVoice = 'Kore',
      targetLanguage = 'en-US',
      targetStylePrompt = 'Natural, clear, conversational speaking voice',
      hasPermission = false,
    } = body;

    if (!hasPermission) {
      return NextResponse.json(
        { error: 'Please confirm you have permission to transform this voice before processing.' },
        { status: 400 }
      );
    }

    let inputPath: string | null = null;
    let sourceLabel = 'Selected Audio';
    let knownTranscript = '';
    let originalRef = undefined;

    if (sourceType === 'recording') {
      const rec = store.recordings.find((r) => r.id === String(sourceId));
      if (!rec) {
        return NextResponse.json({ error: 'Selected recording was not found.' }, { status: 404 });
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
        return NextResponse.json(
          { error: 'Selected speaker recording was not found.' },
          { status: 404 }
        );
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
        return NextResponse.json({ error: 'Selected project was not found.' }, { status: 404 });
      }
      const fname = proj.extractedWav?.filename || proj.extractedMp3?.filename;
      inputPath = fname
        ? resolveSafeDataPath('processed', fname)
        : resolveSafeDataPath('uploads', proj.originalMedia.filename);
      sourceLabel = proj.title;
      knownTranscript = proj.fullTranscript || '';
      originalRef = proj.extractedMp3 || proj.extractedWav;
    }

    if (!inputPath || !fs.existsSync(/*turbopackIgnore: true*/ inputPath)) {
      return NextResponse.json(
        { error: 'Source audio file could not be located on the server.' },
        { status: 404 }
      );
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

    const validEq = ['warm', 'bright', 'deep', 'broadcast', 'airy', 'neutral'].includes(
      String(eqPreset)
    )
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
    return NextResponse.json({
      recording: newRec,
      workspace: buildWorkspaceResponse(store, capabilities),
    });
  } catch (err) {
    const message = formatErrorMessage(err);
    addHistoryEntry(store, {
      action: 'Voice transformation failed',
      detail: message,
      category: 'voice-change',
      status: 'failed',
    });
    saveStore(store);
    return NextResponse.json({ error: message }, { status: 500 });
  } finally {
    for (const tmp of tmpFiles) {
      try {
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      } catch {
        // ignore
      }
    }
  }
}
