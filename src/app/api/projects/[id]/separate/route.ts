import crypto from 'crypto';
import fs from 'fs';
import { NextRequest, NextResponse } from 'next/server';
import { generateSeparatedEnvironmentTracks } from '@/server/audio.ts';
import { ensureRuntimeReady, formatErrorMessage, getCapabilities } from '@/server/runtime.ts';
import {
  addHistoryEntry,
  buildWorkspaceResponse,
  loadStore,
  removeFileIfExists,
  resolveSafeDataPath,
  saveStore,
} from '@/server/store.ts';
import type { SeparatedTrack } from '@/src/types.ts';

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

  const origUploadPath = resolveSafeDataPath('uploads', project.originalMedia.filename);
  const extractedPath = project.extractedWav
    ? resolveSafeDataPath('processed', project.extractedWav.filename)
    : null;
  const sourcePath = origUploadPath && fs.existsSync(origUploadPath) ? origUploadPath : extractedPath;

  if (!sourcePath || !fs.existsSync(sourcePath)) {
    return NextResponse.json({ error: 'Source audio file not found on server.' }, { status: 404 });
  }

  try {
    for (const old of project.separatedTracks) {
      if (old.kind !== 'speaker' && old.kind !== 'all-speakers') {
        removeFileIfExists('processed', old.audioWav.filename);
        removeFileIfExists('processed', old.audioMp3.filename);
      }
    }
    store.recordings = store.recordings.filter(
      (r) =>
        !(r.projectId === project.id && (r.category === 'separated-track' || r.category === 'noise-reduced'))
    );

    const sampleRate = store.settings.defaultSampleRate || 44100;
    const env = await generateSeparatedEnvironmentTracks(
      sourcePath,
      project.channels,
      project.id,
      sampleRate
    );

    const tracks: SeparatedTrack[] = [];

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

    tracks.push(
      {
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
      },
      {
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
      },
      {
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
      }
    );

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
        sourceLabel: env.backgroundMusic.isStereoIsolated
          ? 'Stereo side-channel'
          : 'Mono filtered backing',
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
    return NextResponse.json({ project, workspace: buildWorkspaceResponse(store, capabilities) });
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
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
