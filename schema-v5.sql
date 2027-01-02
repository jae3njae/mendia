-- Enfolio v5: whole collections of references. Run after schema-v4.sql. Safe to run again.
-- A space can follow Pinterest boards and Google Drive folders, and a client's own Muse can add their Instagram saves.

alter table public.hub_items add column if not exists reel_type text not null default '' check (length(reel_type) <= 40);

-- ---------- boards and folders a space follows. Only the connector adds rows, after it has read the link ----------
create table if not exists public.ref_sources (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  kind text not null check (kind in ('pinterest','drive')),
  ref text not null,
  resource_key text not null default '',
  label text not null default '',
  url text not null check (url ~* '^https://'),
  added_by uuid not null references auth.users(id) on delete cascade,
  found integer not null default 0,
  problem text not null default '',
  checked_at timestamptz,
  created_at timestamptz not null default now(),
  unique (workspace_id, kind, ref, added_by)
);
alter table public.ref_sources enable row level security;
revoke all on public.ref_sources from anon, authenticated;
grant select, delete on public.ref_sources to authenticated;
grant all on public.ref_sources to service_role;
drop policy if exists ref_sources_read on public.ref_sources;
create policy ref_sources_read on public.ref_sources for select to authenticated
  using (public.owns_workspace(workspace_id) or (added_by = (select auth.uid()) and public.is_client(workspace_id)));
drop policy if exists ref_sources_remove on public.ref_sources;
create policy ref_sources_remove on public.ref_sources for delete to authenticated
  using (public.owns_workspace(workspace_id) or (added_by = (select auth.uid()) and public.is_client(workspace_id)));

alter table public.hub_items add column if not exists source_id uuid references public.ref_sources(id) on delete set null;
create index if not exists hub_items_source_idx on public.hub_items (source_id) where source_id is not null;

-- ---------- a client's own key. It belongs to one person in one space and stops working when they are removed ----------
alter table public.connector_tokens add column if not exists user_id uuid;
alter table public.connector_tokens drop constraint if exists connector_tokens_member_fkey;
alter table public.connector_tokens add constraint connector_tokens_member_fkey
  foreign key (workspace_id, user_id) references public.workspace_members (workspace_id, user_id) on delete cascade;
create index if not exists connector_tokens_member_idx on public.connector_tokens (workspace_id, user_id);

create or replace function public.client_key(ws uuid, action text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare k text; r jsonb;
begin
  if (auth.jwt() ->> 'client_id') is not null or not exists (select 1 from public.workspace_members m where m.workspace_id = ws and m.user_id = auth.uid() and m.role = 'client') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if action in ('new','off') then delete from public.connector_tokens t where t.workspace_id = ws and t.user_id = auth.uid(); end if;
  if action = 'new' then
    k := 'mnd_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    insert into public.connector_tokens (workspace_id, name, token_hash, user_id) values (ws, 'client', encode(sha256(convert_to(k, 'UTF8')), 'hex'), auth.uid());
    return jsonb_build_object('key', k);
  end if;
  select jsonb_build_object('made', t.created_at, 'used', t.last_used_at) into r from public.connector_tokens t where t.workspace_id = ws and t.user_id = auth.uid();
  return coalesce(r, '{}');
end;
$$;

-- ---------- what a client may change on a reference they added ----------
create or replace function public.set_ref_type(item uuid, kind_of_reel text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if length(coalesce(kind_of_reel, '')) > 40 or kind_of_reel ~ '[<>"]' then raise exception 'bad value' using errcode = '22023'; end if;
  update public.hub_items i set reel_type = coalesce(kind_of_reel, ''), edited = true, updated_at = now()
    where i.id = item and i.kind = 'save' and i.added_by = auth.uid()
      and exists (select 1 from public.workspace_members m where m.workspace_id = i.workspace_id and m.user_id = auth.uid() and m.role = 'client');
  return found;
end;
$$;

-- Removing empties the reference and keeps its id, so the next check of a board or folder doesn't bring it back.
create or replace function public.drop_ref(item uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.hub_items i set status = 'archived', title = 'Removed', body = '', hook = '', why = '', url = '', image = '', creator = '', theme = '', tags = '{}', edited = true, updated_at = now()
    where i.id = item and i.kind = 'save' and i.source = 'client' and i.added_by = auth.uid()
      and exists (select 1 from public.workspace_members m where m.workspace_id = i.workspace_id and m.user_id = auth.uid() and m.role = 'client');
  return found;
end;
$$;

revoke all on function public.client_key(uuid, text), public.set_ref_type(uuid, text), public.drop_ref(uuid) from public, anon;
grant execute on function public.client_key(uuid, text), public.set_ref_type(uuid, text), public.drop_ref(uuid) to authenticated;

-- ---------- the numbers Muse can really read. A missing number stays empty, never zero ----------
-- Viewers is Instagram's own estimate of accounts that saw something at least once. It is not the same as reach.
alter table public.hub_insights add column if not exists viewers bigint;
alter table public.hub_insights add column if not exists profile_visits bigint;
alter table public.hub_insights add column if not exists watch_seconds bigint;       -- videos only
alter table public.hub_insights add column if not exists avg_watch_seconds numeric;  -- videos only
alter table public.hub_insights add column if not exists period_days integer;        -- what account totals cover, such as the last 30 days
