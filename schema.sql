-- Enfolio — Supabase schema
-- Run this once in the Supabase SQL editor (Dashboard → SQL Editor → New query).
-- Same conventions as EnString: a `workspaces` table keyed by `owner`,
-- with all state in a jsonb `data` column, plus a public `media` bucket.

create extension if not exists pgcrypto;

-- ---------- workspaces ----------
create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references auth.users(id) on delete cascade,
  name text not null default 'My space',
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create index if not exists workspaces_owner_idx on public.workspaces(owner);

alter table public.workspaces enable row level security;

create policy "workspaces_select_own" on public.workspaces
  for select using (auth.uid() = owner);
create policy "workspaces_insert_own" on public.workspaces
  for insert with check (auth.uid() = owner);
create policy "workspaces_update_own" on public.workspaces
  for update using (auth.uid() = owner) with check (auth.uid() = owner);
create policy "workspaces_delete_own" on public.workspaces
  for delete using (auth.uid() = owner);

-- ---------- media storage ----------
-- Public-read bucket; uploads restricted to the signer's own folder
-- (paths are "<user-id>/<filename>", written by the app).
insert into storage.buckets (id, name, public)
  values ('media', 'media', true)
  on conflict (id) do nothing;

create policy "media_public_read" on storage.objects
  for select using (bucket_id = 'media');
create policy "media_auth_upload_own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "media_auth_delete_own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);
