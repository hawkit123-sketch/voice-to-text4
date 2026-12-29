-- Social Screenshot Generator - Permanent Supabase Storage & Database Schema
-- Run this once in your Supabase Dashboard -> SQL Editor.
-- Safe to re-run: all statements are idempotent.

-- 1. Admin allowlist for shared template management
create table if not exists public.app_admins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid null unique,
  email text not null unique,
  created_at timestamptz not null default now()
);

alter table public.app_admins enable row level security;

-- Helper function used by RLS policies to check whether the signed-in user is an admin.
create or replace function public.is_template_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select (
    coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
    or exists (
      select 1
      from public.app_admins a
      where (a.user_id is not null and a.user_id = auth.uid())
         or (lower(a.email) = lower(coalesce(auth.jwt() ->> 'email', '')))
    )
  );
$$;

revoke all on function public.is_template_admin() from public;
grant execute on function public.is_template_admin() to authenticated, service_role;

-- Only admins can view or manage the admin allowlist directly.
drop policy if exists "app_admins_admin_select" on public.app_admins;
create policy "app_admins_admin_select"
  on public.app_admins
  for select
  to authenticated
  using (public.is_template_admin() or lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')));

drop policy if exists "app_admins_admin_write" on public.app_admins;
create policy "app_admins_admin_write"
  on public.app_admins
  for all
  to authenticated
  using (public.is_template_admin())
  with check (public.is_template_admin());

-- 2. Shared screenshot templates table
create table if not exists public.screenshot_templates (
  id uuid primary key,
  title text not null,
  platform text not null check (
    platform in (
      'TikTok',
      'Instagram',
      'Facebook',
      'LinkedIn',
      'X (Twitter)',
      'YouTube',
      'Snapchat',
      'Other'
    )
  ),
  storage_path text not null unique,
  image_url text not null,
  original_filename text not null,
  file_type text not null check (file_type in ('image/png', 'image/jpeg')),
  file_size bigint not null check (file_size > 0),
  width integer not null default 0,
  height integer not null default 0,
  cached_regions jsonb null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  uploaded_by text null
);

create index if not exists idx_screenshot_templates_platform
  on public.screenshot_templates (platform, created_at desc);

create index if not exists idx_screenshot_templates_created_at
  on public.screenshot_templates (created_at desc);

-- Keep updated_at current on every modification
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_screenshot_templates_updated_at on public.screenshot_templates;
create trigger trg_screenshot_templates_updated_at
  before update on public.screenshot_templates
  for each row
  execute function public.set_updated_at();

alter table public.screenshot_templates enable row level security;

-- Authenticated users can view & select shared templates for screenshot generation.
drop policy if exists "templates_read_authenticated" on public.screenshot_templates;
create policy "templates_read_authenticated"
  on public.screenshot_templates
  for select
  to authenticated
  using (true);

-- OPTIONAL: If you want unauthenticated visitors to read shared templates directly
-- via the anon/publishable key, uncomment this policy:
-- drop policy if exists "templates_read_public" on public.screenshot_templates;
-- create policy "templates_read_public"
--   on public.screenshot_templates
--   for select
--   to anon
--   using (true);

-- Only authorized administrators can insert, update, or delete shared templates.
drop policy if exists "templates_admin_insert" on public.screenshot_templates;
create policy "templates_admin_insert"
  on public.screenshot_templates
  for insert
  to authenticated
  with check (public.is_template_admin());

drop policy if exists "templates_admin_update" on public.screenshot_templates;
create policy "templates_admin_update"
  on public.screenshot_templates
  for update
  to authenticated
  using (public.is_template_admin())
  with check (public.is_template_admin());

drop policy if exists "templates_admin_delete" on public.screenshot_templates;
create policy "templates_admin_delete"
  on public.screenshot_templates
  for delete
  to authenticated
  using (public.is_template_admin());

-- 3. Generation & download history tables (preserved for existing features)
create table if not exists public.social_generations (
  id text primary key,
  platform text not null,
  handle text not null,
  template_id text null,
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

alter table public.social_generations enable row level security;
alter table public.social_downloads enable row level security;

-- 4. Permanent private Storage bucket: social-screenshot-templates
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'social-screenshot-templates',
  'social-screenshot-templates',
  false,
  15728640,
  array['image/png', 'image/jpeg']
)
on conflict (id) do update
  set file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Storage RLS policies for social-screenshot-templates
-- Authenticated users can read shared template images for generation.
drop policy if exists "template_objects_read_authenticated" on storage.objects;
create policy "template_objects_read_authenticated"
  on storage.objects
  for select
  to authenticated
  using (bucket_id = 'social-screenshot-templates');

-- Only administrators can upload, replace, or delete template images.
drop policy if exists "template_objects_admin_insert" on storage.objects;
create policy "template_objects_admin_insert"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'social-screenshot-templates'
    and public.is_template_admin()
  );

drop policy if exists "template_objects_admin_update" on storage.objects;
create policy "template_objects_admin_update"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'social-screenshot-templates'
    and public.is_template_admin()
  )
  with check (
    bucket_id = 'social-screenshot-templates'
    and public.is_template_admin()
  );

drop policy if exists "template_objects_admin_delete" on storage.objects;
create policy "template_objects_admin_delete"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'social-screenshot-templates'
    and public.is_template_admin()
  );

-- 5. Add your administrator account (replace with your Supabase Auth email):
-- insert into public.app_admins (email)
-- values ('aifueict@gmail.com')
-- on conflict (email) do nothing;
