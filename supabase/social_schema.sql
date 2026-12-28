-- Social Screenshot Generator Supabase Schema
-- Run this once in your Supabase Dashboard -> SQL Editor to enable cloud sync.
-- All tables enable Row Level Security (RLS) so client/anon keys cannot read
-- or write directly; the Next.js backend connects via SUPABASE_SECRET_KEY.

create table if not exists public.social_templates (
  id text primary key,
  title text not null,
  platform text not null,
  filename text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  data jsonb not null
);

create index if not exists idx_social_templates_platform
  on public.social_templates (platform, created_at desc);

create table if not exists public.social_generations (
  id text primary key,
  platform text not null,
  handle text not null,
  template_id text null references public.social_templates(id) on delete set null,
  created_at timestamptz not null default now(),
  data jsonb not null
);

create index if not exists idx_social_generations_created_at
  on public.social_generations (created_at desc);

create table if not exists public.social_downloads (
  id text primary key,
  generation_id text null,
  platform text not null,
  format text not null check (format in ('png', 'jpg')),
  size_bytes bigint not null default 0,
  downloaded_at timestamptz not null default now(),
  data jsonb not null
);

create index if not exists idx_social_downloads_downloaded_at
  on public.social_downloads (downloaded_at desc);

alter table public.social_templates enable row level security;
alter table public.social_generations enable row level security;
alter table public.social_downloads enable row level security;

-- Optional private Storage bucket for template and generated images:
--
-- insert into storage.buckets (id, name, public)
-- values ('social-media', 'social-media', false)
-- on conflict (id) do nothing;
