-- Enfolio v2: share links. Run after schema.sql. Safe to run again.
alter table public.workspaces add column if not exists share_token text unique default encode(gen_random_bytes(9), 'hex');

create table if not exists public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'viewer' check (role in ('viewer','editor')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
alter table public.workspace_members enable row level security;

create or replace function public.is_ws_owner(wid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from workspaces where id = wid and owner = auth.uid());
$$;

create or replace function public.join_workspace(token text) returns uuid
language plpgsql security definer set search_path = public as $$
declare wid uuid;
begin
  select id into wid from workspaces where share_token = token;
  if wid is null then return null; end if;
  if exists(select 1 from workspaces where id = wid and owner = auth.uid()) then return wid; end if;
  insert into workspace_members(workspace_id, user_id, role) values (wid, auth.uid(), 'viewer') on conflict do nothing;
  return wid;
end;
$$;
revoke all on function public.join_workspace(text) from public, anon;
grant execute on function public.join_workspace(text) to authenticated;
