export interface VoiceOption {
  id: string;
  name: string;
  gender: 'Male' | 'Female';
  tone: string;
  recommendedFor: string;
}

export interface LanguageOption {
  code: string;
  label: string;
  accent: string;
}

export interface StyleOption {
  id: string;
  label: string;
  promptStyle: string;
}

export interface VoiceChangerPreset {
  id: string;
  label: string;
  category: 'Male to Female' | 'Female to Male' | 'Male Variation' | 'Female Variation';
  description: string;
  pitchSemitones: number;
  speed: number;
  eqPreset: 'warm' | 'bright' | 'deep' | 'broadcast' | 'airy' | 'neutral';
  suggestedVoice: string;
  suggestedStyle: string;
}

export const VOICE_OPTIONS: VoiceOption[] = [
  { id: 'Puck', name: 'Puck', gender: 'Male', tone: 'Upbeat, conversational', recommendedFor: 'Podcasts & explainers' },
  { id: 'Charon', name: 'Charon', gender: 'Male', tone: 'Deep, authoritative', recommendedFor: 'Documentaries & narration' },
  { id: 'Fenrir', name: 'Fenrir', gender: 'Male', tone: 'Energetic, bold', recommendedFor: 'Trailers & announcements' },
  { id: 'Orus', name: 'Orus', gender: 'Male', tone: 'Calm, measured', recommendedFor: 'E-learning & audiobooks' },
  { id: 'Kore', name: 'Kore', gender: 'Female', tone: 'Clear, balanced', recommendedFor: 'News & corporate narration' },
  { id: 'Zephyr', name: 'Zephyr', gender: 'Female', tone: 'Warm, inviting', recommendedFor: 'Storytelling & welcoming guides' },
  { id: 'Aoede', name: 'Aoede', gender: 'Female', tone: 'Expressive, articulate', recommendedFor: 'Presentations & interviews' },
  { id: 'Leda', name: 'Leda', gender: 'Female', tone: 'Soft, composed', recommendedFor: 'Tutorials & calm guidance' },
];

export const LANGUAGE_OPTIONS: LanguageOption[] = [
  { code: 'en-US', label: 'English (US)', accent: 'General American' },
  { code: 'en-GB', label: 'English (UK)', accent: 'Received British' },
  { code: 'en-AU', label: 'English (Australia)', accent: 'Australian' },
  { code: 'en-IN', label: 'English (India)', accent: 'Indian English' },
  { code: 'es-ES', label: 'Spanish (Spain)', accent: 'Castilian' },
  { code: 'es-US', label: 'Spanish (Latin America)', accent: 'Neutral LatAm' },
  { code: 'fr-FR', label: 'French (France)', accent: 'Parisian' },
  { code: 'de-DE', label: 'German (Germany)', accent: 'Standard German' },
  { code: 'it-IT', label: 'Italian (Italy)', accent: 'Standard Italian' },
  { code: 'pt-BR', label: 'Portuguese (Brazil)', accent: 'Brazilian' },
  { code: 'ja-JP', label: 'Japanese', accent: 'Tokyo Standard' },
  { code: 'ko-KR', label: 'Korean', accent: 'Seoul Standard' },
  { code: 'zh-CN', label: 'Mandarin Chinese', accent: 'Standard Mandarin' },
  { code: 'hi-IN', label: 'Hindi', accent: 'Standard Hindi' },
  { code: 'ar-XA', label: 'Arabic', accent: 'Modern Standard' },
];

export const STYLE_OPTIONS: StyleOption[] = [
  { id: 'natural', label: 'Natural & Conversational', promptStyle: 'Natural, clear, conversational speaking voice' },
  { id: 'professional', label: 'Professional Broadcast', promptStyle: 'Clear, authoritative broadcast news anchor delivery' },
  { id: 'warm', label: 'Warm & Friendly', promptStyle: 'Warm, approachable, welcoming storytelling tone' },
  { id: 'excited', label: 'Enthusiastic & Upbeat', promptStyle: 'Energetic, upbeat, enthusiastic speaking style' },
  { id: 'calm', label: 'Calm & Measured', promptStyle: 'Calm, steady, soothing, well-paced delivery' },
  { id: 'dramatic', label: 'Cinematic & Dramatic', promptStyle: 'Rich, dramatic documentary narrator with deliberate pauses' },
  { id: 'serious', label: 'Serious & Direct', promptStyle: 'Serious, grounded, matter-of-fact tone' },
  { id: 'cheerful', label: 'Cheerful & Smiling', promptStyle: 'Bright, cheerful, smiling vocal delivery' },
];

export const VOICE_CHANGER_PRESETS: VoiceChangerPreset[] = [
  {
    id: 'm2f-natural',
    label: 'Male to Female (Natural)',
    category: 'Male to Female',
    description: 'Raises pitch and brightens upper presence for a lighter feminine register.',
    pitchSemitones: 5.5,
    speed: 1.0,
    eqPreset: 'bright',
    suggestedVoice: 'Kore',
    suggestedStyle: 'Natural, clear, conversational speaking voice',
  },
  {
    id: 'm2f-warm',
    label: 'Male to Female (Warm)',
    category: 'Male to Female',
    description: 'Gentle upward shift with softened sibilance and warm mid-range tone.',
    pitchSemitones: 4.0,
    speed: 0.98,
    eqPreset: 'warm',
    suggestedVoice: 'Zephyr',
    suggestedStyle: 'Warm, approachable, welcoming storytelling tone',
  },
  {
    id: 'f2m-natural',
    label: 'Female to Male (Natural)',
    category: 'Female to Male',
    description: 'Lowers fundamental pitch with fuller low-mid chest resonance.',
    pitchSemitones: -5.5,
    speed: 1.0,
    eqPreset: 'deep',
    suggestedVoice: 'Charon',
    suggestedStyle: 'Calm, steady, grounded speaking voice',
  },
  {
    id: 'f2m-broadcast',
    label: 'Female to Male (Broadcast)',
    category: 'Female to Male',
    description: 'Rich baritone shift with radio-style low-end warmth and crisp clarity.',
    pitchSemitones: -7.0,
    speed: 0.97,
    eqPreset: 'broadcast',
    suggestedVoice: 'Orus',
    suggestedStyle: 'Clear, authoritative broadcast news anchor delivery',
  },
  {
    id: 'm2m-deep',
    label: 'Male Variation (Deeper Baritone)',
    category: 'Male Variation',
    description: 'Drops pitch slightly for a heavier documentary narrator feel.',
    pitchSemitones: -3.0,
    speed: 0.95,
    eqPreset: 'deep',
    suggestedVoice: 'Charon',
    suggestedStyle: 'Rich, dramatic documentary narrator with deliberate pauses',
  },
  {
    id: 'm2m-bright',
    label: 'Male Variation (Brighter & Crisp)',
    category: 'Male Variation',
    description: 'Slightly higher and livelier articulation for energetic explainers.',
    pitchSemitones: 2.0,
    speed: 1.04,
    eqPreset: 'bright',
    suggestedVoice: 'Puck',
    suggestedStyle: 'Energetic, upbeat, enthusiastic speaking style',
  },
  {
    id: 'f2f-warm',
    label: 'Female Variation (Warm Alto)',
    category: 'Female Variation',
    description: 'Smoothly lowers pitch into a richer, velvety alto register.',
    pitchSemitones: -2.5,
    speed: 0.96,
    eqPreset: 'warm',
    suggestedVoice: 'Zephyr',
    suggestedStyle: 'Warm, approachable, welcoming storytelling tone',
  },
  {
    id: 'f2f-airy',
    label: 'Female Variation (Light & Airy)',
    category: 'Female Variation',
    description: 'Slight lift with sparkling upper air frequencies for modern tutorials.',
    pitchSemitones: 2.5,
    speed: 1.03,
    eqPreset: 'airy',
    suggestedVoice: 'Leda',
    suggestedStyle: 'Bright, cheerful, smiling vocal delivery',
  },
];

export const RECORDING_CATEGORY_LABELS: Record<string, string> = {
  'generated-speech': 'Generated Speech',
  'extracted-audio': 'Extracted Audio',
  'speaker-recording': 'Speaker Recording',
  'separated-track': 'Separated Track',
  'noise-reduced': 'Noise-Reduced Audio',
  'voice-changed': 'Changed Voice',
  'original-audio': 'Original Audio',
};

export const STUDIO_IMAGES = {
  heroStudio: '/src/assets/images/voicecraft_hero_studio_1798012792847.jpg',
  waveformConsole: '/src/assets/images/voicecraft_waveform_console_1798012792233.jpg',
  podcastBooth: '/src/assets/images/voicecraft_podcast_booth_1798012793778.jpg',
};
