-- Enfolio v3: content hub (ideas, saves, trends, insights, inbox) and connector access.
-- Run once in Supabase: SQL Editor -> New query -> paste -> Run.
-- Only adds new tables. Your existing workspaces, posts and media are not touched.
-- Safe to run again.

-- True when the signed-in user owns the workspace.
create or replace function public.owns_workspace(ws uuid)
returns boolean language sql stable security invoker set search_path = '' as $$
  select exists (select 1 from public.workspaces w where w.id = ws and w.owner = (select auth.uid()));
$$;

-- ---------- ideas, saves and trends ----------
create table if not exists public.hub_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  kind text not null check (kind in ('idea','save','trend')),
  external_id text not null,                 -- stops the same thing being added twice
  account text not null default '',
  status text not null default 'idea' check (status in ('idea','next','filming','editing','posted','archived')),
  title text not null,
  hook text not null default '',
  body text not null default '',             -- caption for ideas, notes for saves and trends
  format text not null default '',
  length text not null default '',
  beats text[] not null default '{}',
  tags text[] not null default '{}',
  url text not null default '' check (url = '' or url ~* '^https?://'),
  creator text not null default '',
  category text not null default '',         -- Make, Learn, Go/Buy, Inspiration, Shared, Ask me
  theme text not null default '',
  folder text not null default '',           -- same folder names as posts
  why text not null default '',
  film_order numeric,
  planned_date date,
  source text not null default 'you',        -- you, claude, muse
  edited boolean not null default false,     -- edited in Enfolio, so automatic pulls leave it alone
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, kind, external_id)
);
create index if not exists hub_items_list_idx on public.hub_items (workspace_id, kind, created_at desc);

-- ---------- insights: one row per account or post per day ----------
create table if not exists public.hub_insights (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  account text not null,
  scope text not null check (scope in ('account','post')),
  external_id text not null default '',      -- empty for account rows
  captured_on date not null default current_date,
  title text not null default '',
  url text not null default '' check (url = '' or url ~* '^https?://'),
  format text not null default '',
  posted_on date,
  followers bigint, views bigint, reach bigint, likes bigint,
  comments bigint, shares bigint, saves bigint,
  source text not null default 'you',
  created_at timestamptz not null default now(),
  unique (workspace_id, account, scope, external_id, captured_on)
);

-- ---------- messaging inbox: one row per DM conversation or comment ----------
create table if not exists public.hub_messages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  kind text not null check (kind in ('dm','comment')),
  external_id text not null,
  account text not null,
  person text not null,
  text text not null,                        -- the latest message only, not the whole conversation
  received_at timestamptz not null,
  url text not null default '' check (url = '' or url ~* '^https?://'),
  post_title text not null default '',
  draft_reply text not null default '',
  reply text not null default '',            -- the reply you approved, sent word for word
  claimed_at timestamptz,                    -- when Muse picked the reply up, so it is never sent twice
  status text not null default 'new' check (status in ('new','sending','replied','done')),
  source text not null default 'you',
  created_at timestamptz not null default now(),
  unique (workspace_id, kind, account, external_id)
);
create index if not exists hub_messages_inbox_idx on public.hub_messages (workspace_id, status, received_at desc);

-- ---------- email list for the brief: only people who asked for it ----------
create table if not exists public.hub_subscribers (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  email text not null check (email = lower(email) and email ~ '^[^[:space:]@,;<>"]+@[^[:space:]@,;<>"]+[.][^[:space:]@,;<>"]+$' and length(email) <= 254),
  name text not null default '',
  instagram text not null default '',
  active boolean not null default true,      -- false once someone unsubscribes; pulls never turn it back on
  source text not null default 'you',
  created_at timestamptz not null default now(),
  unique (workspace_id, email)
);

-- ---------- pull history ----------
create table if not exists public.hub_syncs (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  source text not null,
  added int not null default 0,
  updated int not null default 0,
  skipped int not null default 0,
  what text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists hub_syncs_recent_idx on public.hub_syncs (workspace_id, created_at desc);

-- ---------- connector keys (only a fingerprint is stored, never the key) ----------
create table if not exists public.connector_tokens (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null default 'muse',
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

-- ---------- access rules: the workspace owner only ----------
-- People viewing through a share link don't see ideas, saves, insights or messages.
alter table public.hub_items enable row level security;
alter table public.hub_insights enable row level security;
alter table public.hub_messages enable row level security;
alter table public.hub_syncs enable row level security;
alter table public.hub_subscribers enable row level security;
alter table public.connector_tokens enable row level security;

drop policy if exists hub_items_owner on public.hub_items;
create policy hub_items_owner on public.hub_items for all to authenticated
  using (public.owns_workspace(workspace_id)) with check (public.owns_workspace(workspace_id));

drop policy if exists hub_insights_owner on public.hub_insights;
create policy hub_insights_owner on public.hub_insights for all to authenticated
  using (public.owns_workspace(workspace_id)) with check (public.owns_workspace(workspace_id));

-- Connected apps go through the connector, so only you can approve a reply or read the email list.
drop policy if exists hub_messages_owner on public.hub_messages;
create policy hub_messages_owner on public.hub_messages for all to authenticated
  using (public.owns_workspace(workspace_id) and (auth.jwt() ->> 'client_id') is null)
  with check (public.owns_workspace(workspace_id) and (auth.jwt() ->> 'client_id') is null);

drop policy if exists hub_subscribers_owner on public.hub_subscribers;
create policy hub_subscribers_owner on public.hub_subscribers for all to authenticated
  using (public.owns_workspace(workspace_id) and (auth.jwt() ->> 'client_id') is null)
  with check (public.owns_workspace(workspace_id) and (auth.jwt() ->> 'client_id') is null);

drop policy if exists hub_syncs_owner on public.hub_syncs;
create policy hub_syncs_owner on public.hub_syncs for select to authenticated
  using (public.owns_workspace(workspace_id));

-- client_id is only present when an outside app signed in for you, so a
-- connected app can't create or read keys. Only you can, inside Enfolio.
drop policy if exists connector_tokens_owner on public.connector_tokens;
create policy connector_tokens_owner on public.connector_tokens for all to authenticated
  using (public.owns_workspace(workspace_id) and (auth.jwt() ->> 'client_id') is null)
  with check (public.owns_workspace(workspace_id) and (auth.jwt() ->> 'client_id') is null);

revoke all on public.hub_items, public.hub_insights, public.hub_messages, public.hub_subscribers, public.hub_syncs, public.connector_tokens from anon;
grant select, insert, update, delete on public.hub_items, public.hub_insights, public.hub_messages, public.hub_subscribers, public.connector_tokens to authenticated;
grant select on public.hub_syncs to authenticated;
grant all on public.hub_items, public.hub_insights, public.hub_messages, public.hub_subscribers, public.hub_syncs, public.connector_tokens to service_role;
