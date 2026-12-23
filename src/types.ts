export type PageId =
  | 'home'
  | 'dashboard'
  | 'tts'
  | 'video-to-text'
  | 'speakers'
  | 'separation'
  | 'voice-changer'
  | 'projects'
  | 'downloads'
  | 'settings';

export type AudioFormat = 'mp3' | 'wav';

export interface MediaFileRef {
  filename: string;
  url: string;
  sizeBytes: number;
  mimeType: string;
  format: string;
}

export interface TranscriptSegment {
  id: string;
  speakerId: string;
  speakerNumber: number;
  start: number;
  end: number;
  text: string;
  overlaps?: boolean;
}

export interface SpeakerProfile {
  id: string;
  speakerNumber: number;
  label: string;
  genderEstimate: 'Male' | 'Female' | 'Unknown';
  characteristics: string;
  segmentCount: number;
  totalDuration: number;
  audioWav?: MediaFileRef;
  audioMp3?: MediaFileRef;
  peaks?: number[];
  selected?: boolean;
}

export interface SeparatedTrack {
  id: string;
  kind:
    | 'speaker'
    | 'all-speakers'
    | 'background-music'
    | 'background-noise'
    | 'cleaned-speech';
  name: string;
  description: string;
  qualityNote?: string;
  duration: number;
  audioWav: MediaFileRef;
  audioMp3: MediaFileRef;
  peaks: number[];
  isPerfect: boolean;
}

export interface ProjectRecord {
  id: string;
  title: string;
  mediaType: 'video' | 'audio';
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  duration: number;
  sampleRate: number;
  channels: number;
  videoCodec?: string;
  audioCodec?: string;
  width?: number;
  height?: number;
  createdAt: string;
  updatedAt: string;
  saved: boolean;
  originalMedia: MediaFileRef;
  extractedWav?: MediaFileRef;
  extractedMp3?: MediaFileRef;
  peaks: number[];
  fullTranscript?: string;
  detectedLanguage?: string;
  segments: TranscriptSegment[];
  speakers: SpeakerProfile[];
  separatedTracks: SeparatedTrack[];
  separationNotes?: string[];
  overlapWarning?: string | null;
  status: 'uploaded' | 'transcribed' | 'separated' | 'error';
  lastError?: string;
}

export interface AudioRecording {
  id: string;
  title: string;
  category:
    | 'generated-speech'
    | 'extracted-audio'
    | 'speaker-recording'
    | 'separated-track'
    | 'noise-reduced'
    | 'voice-changed'
    | 'original-audio';
  projectId?: string;
  speakerId?: string;
  createdAt: string;
  duration: number;
  text?: string;
  voiceName?: string;
  language?: string;
  style?: string;
  speed?: number;
  pitch?: number;
  volume?: number;
  mode?: string;
  sourceLabel?: string;
  audioWav?: MediaFileRef;
  audioMp3?: MediaFileRef;
  originalRef?: MediaFileRef;
  peaks: number[];
}

export interface HistoryItem {
  id: string;
  timestamp: string;
  action: string;
  detail: string;
  category: 'tts' | 'upload' | 'transcribe' | 'speakers' | 'separate' | 'voice-change' | 'download' | 'project';
  status: 'completed' | 'failed';
  projectId?: string;
}

export interface DownloadLogItem {
  id: string;
  title: string;
  format: string;
  category: string;
  sizeBytes: number;
  url: string;
  downloadedAt: string;
}

export interface AppSettings {
  defaultFormat: AudioFormat;
  defaultSampleRate: 24000 | 44100 | 48000;
  defaultVoice: string;
  defaultLanguage: string;
  defaultStyle: string;
  preserveOriginalWords: boolean;
  permissionNoticeAcknowledged: boolean;
}

export interface WorkspaceStats {
  totalGeneratedRecordings: number;
  totalUploadedVideos: number;
  totalUploadedAudio: number;
  totalExtractedAudioFiles: number;
  totalProjects: number;
  totalDownloads: number;
  totalSpeakersDetected: number;
}

export interface SupabaseSyncInfo {
  configured: boolean;
  reachable: boolean;
  schemaReady: boolean;
  storageReady: boolean;
  activeBackend: 'supabase' | 'local-fallback';
  lastSyncedAt: string | null;
  lastError: string | null;
  schemaSql?: string;
}

export interface WorkspaceData {
  projects: ProjectRecord[];
  recordings: AudioRecording[];
  history: HistoryItem[];
  downloads: DownloadLogItem[];
  settings: AppSettings;
  stats: WorkspaceStats;
  capabilities: {
    ffmpeg: boolean;
    geminiConfigured: boolean;
    supabaseConfigured?: boolean;
  };
}
