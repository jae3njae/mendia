-- Enfolio v8: AI that writes scripts and suggests posts. Run after schema-v7.sql. Safe to run again.
-- It stays off in a space until the person who owns that space turns it on.

create table if not exists public.ai_spaces (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  turned_on timestamptz not null default now()
);
-- One row per use, for the limits and the cost. It never holds what was sent or written.
create table if not exists public.ai_runs (
  id bigint generated always as identity primary key,
  workspace_id uuid references public.workspaces(id) on delete set null,
  user_id uuid references auth.users(id) on delete set null,
  what text not null check (what in ('script','posts')),
  state text not null default 'started' check (state in ('started','done','failed')),
  tokens_in integer not null default 0,
  tokens_out integer not null default 0,
  cost numeric not null default 0.20,        -- US dollars. Starts at the most one use can cost, until the real number is known
  created_at timestamptz not null default now()
);
create index if not exists ai_runs_month_idx on public.ai_runs (created_at, user_id);
alter table public.ai_spaces enable row level security;    -- no policies: only the functions below touch these
alter table public.ai_runs enable row level security;
revoke all on public.ai_spaces, public.ai_runs from anon, authenticated;

-- The limits. Change the numbers here and run this part again.
create or replace function public.ai_limits() returns jsonb
language sql immutable set search_path = '' as $$
  select '{"person": 30, "manager": 150, "dollars": 25}'::jsonb;   -- uses a month for each person, for you, and the most all of Enfolio can spend a month
$$;

create or replace function public.ai_left(who uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select greatest(0, (public.ai_limits() ->> case when exists (select 1 from public.managers m where m.user_id = who) then 'manager' else 'person' end)::integer
    - (select count(*) from public.ai_runs r where r.user_id = who and r.state <> 'failed' and r.created_at >= date_trunc('month', now()))::integer);
$$;

-- What the app shows. Empty for anyone who can't use AI in this space.
create or replace function public.ai_status(ws uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when (auth.jwt() ->> 'client_id') is null and public.owns_workspace(ws) and public.space_plan(ws) = 'premium' then jsonb_build_object(
    'on', exists (select 1 from public.ai_spaces a where a.workspace_id = ws),
    'owner', exists (select 1 from public.workspaces w where w.id = ws and w.owner = (select auth.uid())),
    'left', public.ai_left((select auth.uid()))) end;
$$;

-- Only the owner of a space decides whether its content can be sent, never a manager or a client.
create or replace function public.ai_switch(ws uuid, to_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or (auth.jwt() ->> 'client_id') is not null or not exists (select 1 from public.workspaces w where w.id = ws and w.owner = auth.uid()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if to_on then insert into public.ai_spaces (workspace_id) values (ws) on conflict do nothing;
  else delete from public.ai_spaces where workspace_id = ws; end if;
end;
$$;

-- Called by the server before anything is sent. Checks everything again, and counts the use in the same step, so pressing twice can't get around a limit.
create or replace function public.ai_start(ws uuid, who uuid, kind text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare month timestamptz := date_trunc('month', now()); run bigint;
begin
  perform pg_advisory_xact_lock(7203118);
  if not exists (select 1 from public.workspaces w where w.id = ws and (w.owner = who
      or exists (select 1 from public.workspace_members m where m.workspace_id = ws and m.user_id = who and m.role = 'manager'))) then return '{"stop":"access"}'; end if;
  if public.space_plan(ws) <> 'premium' then return '{"stop":"plan"}'; end if;
  if not exists (select 1 from public.ai_spaces a where a.workspace_id = ws) then return '{"stop":"off"}'; end if;
  if exists (select 1 from public.ai_runs r where r.user_id = who and r.state = 'started' and r.created_at > now() - interval '3 minutes') then return '{"stop":"busy"}'; end if;
  if public.ai_left(who) < 1 or (select count(*) from public.ai_runs r where r.user_id = who and r.created_at >= month) >= 300 then return '{"stop":"limit"}'; end if;
  if (select coalesce(sum(r.cost), 0) from public.ai_runs r where r.created_at >= month) + 0.20 > (public.ai_limits() ->> 'dollars')::numeric then return '{"stop":"budget"}'; end if;
  insert into public.ai_runs (workspace_id, user_id, what) values (ws, who, kind) returning id into run;
  return jsonb_build_object('run', run);
end;
$$;
create or replace function public.ai_finish(run bigint, ok boolean, t_in integer, t_out integer, dollars numeric) returns void
language sql security definer set search_path = '' as $$
  update public.ai_runs set state = case when ok then 'done' else 'failed' end, tokens_in = t_in, tokens_out = t_out, cost = dollars where id = run and state = 'started';
$$;

revoke all on function public.ai_limits(), public.ai_left(uuid), public.ai_status(uuid), public.ai_switch(uuid, boolean), public.ai_start(uuid, uuid, text),
  public.ai_finish(bigint, boolean, integer, integer, numeric) from public, anon, authenticated;
grant execute on function public.ai_status(uuid), public.ai_switch(uuid, boolean) to authenticated;
grant execute on function public.ai_start(uuid, uuid, text), public.ai_finish(bigint, boolean, integer, integer, numeric) to service_role;
notify pgrst, 'reload schema';
