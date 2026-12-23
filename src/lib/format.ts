export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 100 || idx === 0 ? Math.round(val) : val.toFixed(1)} ${units[idx]}`;
}

export function formatRelativeDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 604800) return `${Math.floor(diffSec / 86400)}d ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function buildDownloadUrl(
  baseUrl: string,
  title: string,
  kind: string
): string {
  const sep = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${sep}download=1&name=${encodeURIComponent(title)}&kind=${encodeURIComponent(kind)}`;
}

export function triggerFileDownload(url: string, fallbackName?: string): void {
  const a = document.createElement('a');
  a.href = url;
  if (fallbackName) {
    a.download = fallbackName;
  }
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

const SPEAKER_COLORS = [
  { text: 'text-violet-300', bar: '#8b5cf6', soft: 'bg-violet-500/12 border-violet-500/25' },
  { text: 'text-sky-300', bar: '#38bdf8', soft: 'bg-sky-500/12 border-sky-500/25' },
  { text: 'text-indigo-300', bar: '#818cf8', soft: 'bg-indigo-500/12 border-indigo-500/25' },
  { text: 'text-blue-300', bar: '#60a5fa', soft: 'bg-blue-500/12 border-blue-500/25' },
  { text: 'text-purple-300', bar: '#c084fc', soft: 'bg-purple-500/12 border-purple-500/25' },
];

export function getSpeakerAccent(speakerNumber: number) {
  const idx = Math.max(0, (speakerNumber - 1) % SPEAKER_COLORS.length);
  return SPEAKER_COLORS[idx];
}
