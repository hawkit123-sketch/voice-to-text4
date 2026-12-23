import { GoogleGenAI } from '@google/genai';
import fs from 'fs';

// Standard client for structured text & multimodal analysis (gemini-helium)
export const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Dedicated v1beta client for transcription and TTS models
export const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
}

export interface GenerateSpeechOptions {
  text: string;
  voice: string;
  language: string;
  stylePrompt: string;
  expressive?: boolean;
}

export async function generateSpeechWav(options: GenerateSpeechOptions): Promise<Buffer> {
  if (!isGeminiConfigured()) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Please configure it in Settings > Secrets.'
    );
  }

  const model = options.expressive ? 'gemini-3.8-flash-tts' : 'gemini-3.8-flash-lite-tts';

  const interaction = await audioAi.interactions.create({
    model,
    input: [
      {
        type: 'text',
        text: options.text,
        annotations: [
          {
            type: 'speech_metadata',
            style: options.stylePrompt,
          },
        ],
      },
    ],
    response_format: { type: 'audio' },
    generation_config: {
      speech_config: [
        {
          language: options.language,
          voice: options.voice,
        },
      ],
    },
    store: false,
  });

  const audio = interaction.output_audio;
  if (!audio?.data) {
    throw new Error('The speech service returned no audio data. Please try again with different text.');
  }
  return Buffer.from(audio.data, 'base64');
}

export interface DiarizedSegmentRaw {
  speakerNumber: number;
  startSeconds: number;
  endSeconds: number;
  text: string;
  overlaps: boolean;
}

export interface DiarizedSpeakerRaw {
  speakerNumber: number;
  genderEstimate: 'Male' | 'Female' | 'Unknown';
  characteristics: string;
}

export interface TranscriptionDiarizationResult {
  fullTranscript: string;
  detectedLanguage: string;
  speakers: DiarizedSpeakerRaw[];
  segments: DiarizedSegmentRaw[];
  overlapNote: string | null;
}

/**
 * Transcribes verbatim speech using gemini-3.5-transcribe, then runs
 * structured multi-speaker diarization with timestamps using gemini-helium.
 */
export async function transcribeAndDiarizeAudio(
  audioFilePath: string,
  durationSeconds: number
): Promise<TranscriptionDiarizationResult> {
  if (!isGeminiConfigured()) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Please configure it in Settings > Secrets.'
    );
  }

  const audioBuffer = fs.readFileSync(audioFilePath);
  const maxInlineBytes = 14 * 1024 * 1024;
  if (audioBuffer.length > maxInlineBytes) {
    throw new Error(
      'This recording is too long for single-pass transcription. Please upload a shorter clip (under ~35 minutes).'
    );
  }
  const base64Audio = audioBuffer.toString('base64');

  // Step 1: Accurate verbatim transcription with gemini-3.5-transcribe
  const verbatimRes = await audioAi.interactions.create({
    model: 'gemini-3.5-transcribe',
    input: [
      {
        type: 'audio',
        data: base64Audio,
        mime_type: 'audio/mp3',
      },
      {
        type: 'text',
        text: 'Transcribe every spoken word verbatim with accurate punctuation and capitalization. Preserve the actual words spoken in the recording without summarizing or censoring.',
      },
    ],
    store: false,
  });

  const verbatimText = (verbatimRes.output_text || '').trim();

  // Step 2: Structured multi-speaker diarization & timestamp alignment with gemini-helium
  const durationHint =
    durationSeconds > 0 ? `The audio duration is ${durationSeconds.toFixed(1)} seconds.` : '';

  const diarizationRes = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction:
      'You are a precise audio transcription and speaker diarization engine. ' +
      'Listen carefully to the audio and segment every spoken sentence with accurate start and end timestamps in seconds. ' +
      'Assign each distinct voice a sequential speakerNumber starting at 1 (Speaker 1, Speaker 2, etc.). ' +
      'For each speaker, estimate vocal gender strictly as "Male", "Female", or "Unknown" based on vocal acoustics only, ' +
      'and describe neutral voice characteristics (pitch range, pacing, tone) without EVER guessing or naming any real-world identity. ' +
      'Preserve the EXACT spoken words from the recording. Set overlaps=true if two speakers talk simultaneously during a segment.',
    input: [
      {
        type: 'audio',
        data: base64Audio,
        mime_type: 'audio/mp3',
      },
      {
        type: 'text',
        text:
          `${durationHint}\n` +
          (verbatimText
            ? `Reference verbatim transcript from speech recognizer (keep exact words, punctuate properly, split into timestamped speaker turns):\n"${verbatimText}"\n\n`
            : '') +
          'Return JSON containing detectedLanguage, speakers, segments, and overlapNote (null if no simultaneous speech occurs).',
      },
    ],
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          detectedLanguage: { type: 'string' },
          overlapNote: { type: 'string', nullable: true },
          speakers: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                speakerNumber: { type: 'integer' },
                genderEstimate: { type: 'string', enum: ['Male', 'Female', 'Unknown'] },
                characteristics: { type: 'string' },
              },
              required: ['speakerNumber', 'genderEstimate', 'characteristics'],
            },
          },
          segments: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                speakerNumber: { type: 'integer' },
                startSeconds: { type: 'number' },
                endSeconds: { type: 'number' },
                text: { type: 'string' },
                overlaps: { type: 'boolean' },
              },
              required: ['speakerNumber', 'startSeconds', 'endSeconds', 'text', 'overlaps'],
            },
          },
        },
        required: ['detectedLanguage', 'speakers', 'segments'],
      },
    },
  });

  const rawJson = (diarizationRes.output_text || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  let parsed: {
    detectedLanguage?: string;
    overlapNote?: string | null;
    speakers?: DiarizedSpeakerRaw[];
    segments?: DiarizedSegmentRaw[];
  } = {};

  if (rawJson) {
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      if (!verbatimText) {
        throw new Error(
          'Could not parse structured speaker timestamps from the transcription service.'
        );
      }
      parsed = {};
    }
  } else if (!verbatimText) {
    throw new Error('Speaker diarization returned an empty response.');
  }

  const cleanSegments: DiarizedSegmentRaw[] = (parsed.segments ?? [])
    .filter((s) => typeof s.text === 'string' && s.text.trim().length > 0)
    .map((s, idx, arr) => {
      const safeStart = Math.max(0, Number(s.startSeconds) || 0);
      let safeEnd = Number(s.endSeconds) || safeStart + 2.5;
      if (durationSeconds > 0) {
        safeEnd = Math.min(durationSeconds, Math.max(safeStart + 0.25, safeEnd));
      } else {
        safeEnd = Math.max(safeStart + 0.25, safeEnd);
      }
      if (idx === 0 && safeStart > 0 && durationSeconds > 0 && safeStart >= durationSeconds) {
        return {
          speakerNumber: Math.max(1, Math.round(Number(s.speakerNumber) || 1)),
          startSeconds: 0,
          endSeconds: durationSeconds,
          text: s.text.trim(),
          overlaps: Boolean(s.overlaps),
        };
      }
      return {
        speakerNumber: Math.max(1, Math.round(Number(s.speakerNumber) || 1)),
        startSeconds: Number(safeStart.toFixed(2)),
        endSeconds: Number(safeEnd.toFixed(2)),
        text: s.text.trim(),
        overlaps: Boolean(s.overlaps) && arr.length > 1,
      };
    });

  // Fallback if speech recognizer returned text but diarization had no segments
  if (cleanSegments.length === 0 && verbatimText) {
    cleanSegments.push({
      speakerNumber: 1,
      startSeconds: 0,
      endSeconds: durationSeconds > 0 ? durationSeconds : 10,
      text: verbatimText,
      overlaps: false,
    });
  }

  const speakerMap = new Map<number, DiarizedSpeakerRaw>();
  for (const sp of parsed.speakers ?? []) {
    const num = Math.max(1, Math.round(Number(sp.speakerNumber) || 1));
    const gender: 'Male' | 'Female' | 'Unknown' =
      sp.genderEstimate === 'Male' || sp.genderEstimate === 'Female'
        ? sp.genderEstimate
        : 'Unknown';
    speakerMap.set(num, {
      speakerNumber: num,
      genderEstimate: gender,
      characteristics: (sp.characteristics || 'Voice characteristics detected from audio').trim(),
    });
  }
  for (const seg of cleanSegments) {
    if (!speakerMap.has(seg.speakerNumber)) {
      speakerMap.set(seg.speakerNumber, {
        speakerNumber: seg.speakerNumber,
        genderEstimate: 'Unknown',
        characteristics: 'Voice characteristics could not be confidently determined',
      });
    }
  }

  const speakers = Array.from(speakerMap.values()).sort(
    (a, b) => a.speakerNumber - b.speakerNumber
  );

  const hasAnyOverlap = cleanSegments.some((s) => s.overlaps);

  return {
    fullTranscript: verbatimText || cleanSegments.map((s) => s.text).join(' '),
    detectedLanguage: parsed.detectedLanguage || 'Unknown',
    speakers,
    segments: cleanSegments,
    overlapNote:
      parsed.overlapNote ||
      (hasAnyOverlap
        ? 'Simultaneous speech detected in one or more sections. Individual speaker tracks cannot be acoustically separated cleanly during overlapping moments.'
        : null),
  };
}

/**
 * Transcribe a short recording clip so Voice Changer can re-synthesize exact spoken words.
 */
export async function quickTranscribeClip(audioFilePath: string): Promise<string> {
  if (!isGeminiConfigured()) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Please configure it in Settings > Secrets.'
    );
  }
  const base64Audio = fs.readFileSync(audioFilePath).toString('base64');
  const res = await audioAi.interactions.create({
    model: 'gemini-3.5-transcribe',
    input: [
      { type: 'audio', data: base64Audio, mime_type: 'audio/mp3' },
      {
        type: 'text',
        text: 'Transcribe every spoken word verbatim with accurate punctuation. Return only the spoken text.',
      },
    ],
    store: false,
  });
  const text = (res.output_text || '').trim();
  if (!text) {
    throw new Error('No spoken words could be detected in this audio clip.');
  }
  return text;
}
