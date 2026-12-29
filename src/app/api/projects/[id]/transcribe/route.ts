import crypto from 'crypto';
import fs from 'fs';
import { NextRequest, NextResponse } from 'next/server';
import { buildSpeakerAudioTrack, createTranscriptionAudio } from '@/server/audio.ts';
import { transcribeAndDiarizeAudio } from '@/server/gemini.ts';
import { ensureRuntimeReady, formatErrorMessage, getCapabilities } from '@/server/runtime.ts';
import {
  addHistoryEntry,
  buildWorkspaceResponse,
  loadStore,
  removeFileIfExists,
  resolveSafeDataPath,
  saveStore,
} from '@/server/store.ts';
import type { SpeakerProfile, TranscriptSegment } from '@/src/types.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  await ensureRuntimeReady();
  const { id } = await context.params;
  const store = loadStore();
  const project = store.projects.find((p) => p.id === id);
  if (!project) {
    return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
  }

  const audioSource = project.extractedWav
    ? resolveSafeDataPath('processed', project.extractedWav.filename)
    : resolveSafeDataPath('uploads', project.originalMedia.filename);

  if (!audioSource || !fs.existsSync(audioSource)) {
    return NextResponse.json(
      { error: 'No audio track found for this project. Extract audio first.' },
      { status: 400 }
    );
  }

  let tmpCompactMp3: string | null = null;
  try {
    tmpCompactMp3 = await createTranscriptionAudio(audioSource);
    const result = await transcribeAndDiarizeAudio(tmpCompactMp3, project.duration);

    const existingLabels = new Map<number, string>();
    for (const sp of project.speakers) {
      existingLabels.set(sp.speakerNumber, sp.label);
    }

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
    return NextResponse.json({ project, workspace: buildWorkspaceResponse(store, capabilities) });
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
    try {
      saveStore(store);
    } catch {
      // Preserve API error response even if persisting the failure note fails
    }
    return NextResponse.json({ error: message }, { status: 500 });
  } finally {
    if (tmpCompactMp3 && fs.existsSync(/*turbopackIgnore: true*/ tmpCompactMp3)) {
      try {
        fs.unlinkSync(tmpCompactMp3);
      } catch {
        // ignore
      }
    }
  }
}
