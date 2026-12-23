import type {
  AppSettings,
  AudioRecording,
  ProjectRecord,
  SupabaseSyncInfo,
  WorkspaceData,
} from '../types.ts';

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export async function fetchWorkspace(): Promise<WorkspaceData> {
  const res = await fetch('/api/workspace');
  return parseJsonOrThrow<WorkspaceData>(res);
}

export async function updateSettings(partial: Partial<AppSettings>): Promise<WorkspaceData> {
  const res = await fetch('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(partial),
  });
  return parseJsonOrThrow<WorkspaceData>(res);
}

export async function generateSpeech(payload: {
  text: string;
  title?: string;
  voice: string;
  language: string;
  stylePrompt: string;
  styleLabel: string;
  speed: number;
  pitch: number;
  volume: number;
  expressive?: boolean;
}): Promise<{ recording: AudioRecording; workspace: WorkspaceData }> {
  const res = await fetch('/api/tts/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<{ recording: AudioRecording; workspace: WorkspaceData }>(res);
}

export function uploadMediaWithProgress(
  file: File,
  onProgress: (percent: number) => void
): Promise<{ project: ProjectRecord; workspace: WorkspaceData }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/media/upload');

    xhr.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      }
    });

    xhr.addEventListener('load', () => {
      try {
        const parsed = JSON.parse(xhr.responseText || '{}') as {
          project?: ProjectRecord;
          workspace?: WorkspaceData;
          error?: string;
        };
        if (xhr.status >= 200 && xhr.status < 300 && parsed.project && parsed.workspace) {
          resolve({ project: parsed.project, workspace: parsed.workspace });
        } else {
          reject(new Error(parsed.error || `Upload failed (${xhr.status})`));
        }
      } catch {
        reject(new Error('Unexpected response from upload server.'));
      }
    });

    xhr.addEventListener('error', () => {
      reject(new Error('Network error while uploading file.'));
    });

    const formData = new FormData();
    formData.append('file', file);
    xhr.send(formData);
  });
}

export async function extractProjectAudio(
  projectId: string
): Promise<{ project: ProjectRecord; workspace: WorkspaceData }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/extract-audio`, {
    method: 'POST',
  });
  return parseJsonOrThrow<{ project: ProjectRecord; workspace: WorkspaceData }>(res);
}

export async function transcribeProject(
  projectId: string
): Promise<{ project: ProjectRecord; workspace: WorkspaceData }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/transcribe`, {
    method: 'POST',
  });
  return parseJsonOrThrow<{ project: ProjectRecord; workspace: WorkspaceData }>(res);
}

export async function renameSpeaker(
  projectId: string,
  speakerId: string,
  patch: { label?: string; selected?: boolean }
): Promise<{ project: ProjectRecord; workspace: WorkspaceData }> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/speakers/${encodeURIComponent(speakerId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }
  );
  return parseJsonOrThrow<{ project: ProjectRecord; workspace: WorkspaceData }>(res);
}

export async function separateProjectTracks(
  projectId: string
): Promise<{ project: ProjectRecord; workspace: WorkspaceData }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/separate`, {
    method: 'POST',
  });
  return parseJsonOrThrow<{ project: ProjectRecord; workspace: WorkspaceData }>(res);
}

export async function transformVoice(payload: {
  sourceType: 'recording' | 'project' | 'speaker';
  sourceId: string;
  projectId?: string;
  mode: 'dsp' | 'resynthesis';
  presetLabel: string;
  pitchSemitones: number;
  speed: number;
  volume: number;
  eqPreset: 'warm' | 'bright' | 'deep' | 'broadcast' | 'airy' | 'neutral';
  targetVoice?: string;
  targetLanguage?: string;
  targetStylePrompt?: string;
  hasPermission: boolean;
}): Promise<{ recording: AudioRecording; workspace: WorkspaceData }> {
  const res = await fetch('/api/voice-changer/transform', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<{ recording: AudioRecording; workspace: WorkspaceData }>(res);
}

export async function updateProject(
  projectId: string,
  patch: { title?: string; saved?: boolean }
): Promise<{ project: ProjectRecord; workspace: WorkspaceData }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  return parseJsonOrThrow<{ project: ProjectRecord; workspace: WorkspaceData }>(res);
}

export async function deleteProject(projectId: string): Promise<WorkspaceData> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
    method: 'DELETE',
  });
  const data = await parseJsonOrThrow<{ workspace: WorkspaceData }>(res);
  return data.workspace;
}

export async function deleteRecording(recordingId: string): Promise<WorkspaceData> {
  const res = await fetch(`/api/recordings/${encodeURIComponent(recordingId)}`, {
    method: 'DELETE',
  });
  const data = await parseJsonOrThrow<{ workspace: WorkspaceData }>(res);
  return data.workspace;
}

export async function exportTranscriptFile(
  projectId: string,
  title: string,
  format: 'txt' | 'srt' | 'docx'
): Promise<void> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/export-transcript`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ format }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Export failed (${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const safeSlug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'transcript';
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeSlug}-transcript.${format}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function fetchSupabaseStatus(): Promise<SupabaseSyncInfo> {
  const res = await fetch('/api/supabase/status');
  return parseJsonOrThrow<SupabaseSyncInfo>(res);
}

export async function syncSupabaseNow(): Promise<
  SupabaseSyncInfo & { workspace?: WorkspaceData }
> {
  const res = await fetch('/api/supabase/sync', { method: 'POST' });
  return parseJsonOrThrow<SupabaseSyncInfo & { workspace?: WorkspaceData }>(res);
}

