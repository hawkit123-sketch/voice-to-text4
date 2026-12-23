-- VoiceCraft Supabase Database Schema
-- Run this once in your Supabase Dashboard -> SQL Editor.
-- All tables enable Row Level Security (RLS) so client/anon keys cannot read
-- or modify records directly; the Express backend connects via SUPABASE_SECRET_KEY.

create table if not exists public.voicecraft_projects (
  id text primary key,
  title text not null,
  media_type text not null check (media_type in ('video', 'audio')),
  duration double precision not null default 0,
  status text not null default 'uploaded',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null
);

create index if not exists idx_voicecraft_projects_updated_at
  on public.voicecraft_projects (updated_at desc);

create table if not exists public.voicecraft_recordings (
  id text primary key,
  title text not null,
  category text not null,
  project_id text null references public.voicecraft_projects(id) on delete cascade,
  duration double precision not null default 0,
  created_at timestamptz not null default now(),
  data jsonb not null
);

create index if not exists idx_voicecraft_recordings_created_at
  on public.voicecraft_recordings (created_at desc);

create table if not exists public.voicecraft_history (
  id text primary key,
  timestamp timestamptz not null default now(),
  action text not null,
  detail text not null default '',
  category text not null,
  status text not null,
  project_id text null,
  data jsonb not null
);

create index if not exists idx_voicecraft_history_timestamp
  on public.voicecraft_history (timestamp desc);

create table if not exists public.voicecraft_downloads (
  id text primary key,
  title text not null,
  format text not null,
  category text not null,
  size_bytes bigint not null default 0,
  downloaded_at timestamptz not null default now(),
  data jsonb not null
);

create index if not exists idx_voicecraft_downloads_downloaded_at
  on public.voicecraft_downloads (downloaded_at desc);

create table if not exists public.voicecraft_settings (
  id text primary key,
  updated_at timestamptz not null default now(),
  data jsonb not null
);

-- Enable RLS on all tables (server-side secret key bypasses RLS safely).
alter table public.voicecraft_projects enable row level security;
alter table public.voicecraft_recordings enable row level security;
alter table public.voicecraft_history enable row level security;
alter table public.voicecraft_downloads enable row level security;
alter table public.voicecraft_settings enable row level security;

-- Optional private Storage bucket for uploaded/processed audio and video files.
-- Uncomment or run separately if you want media files backed up to Supabase Storage:
--
-- insert into storage.buckets (id, name, public)
-- values ('voicecraft-media', 'voicecraft-media', false)
-- on conflict (id) do nothing;
