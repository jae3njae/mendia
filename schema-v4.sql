-- Enfolio v4: client spaces, private invites and onboarding. Run after schema-v3.sql. Safe to run again.
-- Each client is its own workspace, so posts, messages, insights and email lists never mix.

-- ---------- spaces ----------
alter table public.workspaces add column if not exists kind text not null default 'own' check (kind in ('own','client'));
alter table public.workspaces add column if not exists instagram text[] check (cardinality(instagram) <= 3);
alter table public.workspaces add column if not exists contact_email text not null default '';
-- Spaces that already exist skip onboarding; new ones start with it.
alter table public.workspaces add column if not exists onboarded boolean not null default true;
alter table public.workspaces alter column onboarded set default false;

alter table public.workspace_members add column if not exists setup_done boolean not null default false;
alter table public.workspace_members drop constraint if exists workspace_members_role_check;
alter table public.workspace_members add constraint workspace_members_role_check check (role in ('viewer','editor','client'));

-- Only the owner reads a workspace row. Everyone else goes through load_space(), which leaves out what they shouldn't see.
drop policy if exists workspaces_select_member on public.workspaces;
drop policy if exists workspaces_select_own on public.workspaces;
create policy workspaces_select_own on public.workspaces for select to authenticated using ((select auth.uid()) = owner);

drop policy if exists members_select on public.workspace_members;
create policy members_select on public.workspace_members for select to authenticated
  using (user_id = (select auth.uid()) or public.is_ws_owner(workspace_id));
drop policy if exists members_delete on public.workspace_members;
create policy members_delete on public.workspace_members for delete to authenticated
  using (user_id = (select auth.uid()) or public.is_ws_owner(workspace_id));
revoke all on public.workspaces, public.workspace_members from anon;
revoke truncate, references, trigger on public.workspaces, public.workspace_members from authenticated;
revoke insert, update on public.workspace_members from authenticated;
revoke all on function public.is_ws_owner(uuid) from public, anon;
grant execute on function public.is_ws_owner(uuid) to authenticated;

create or replace function public.my_spaces()
returns table (id uuid, name text, role text, kind text, instagram text[], contact_email text, onboarded boolean)
language sql stable security definer set search_path = '' as $$
  select w.id, w.name, 'owner', w.kind, w.instagram, w.contact_email, w.onboarded
    from public.workspaces w where w.owner = (select auth.uid())
  union all
  select w.id, w.name, m.role, w.kind, w.instagram, w.contact_email, m.role <> 'client' or m.setup_done
    from public.workspace_members m join public.workspaces w on w.id = m.workspace_id
    where m.user_id = (select auth.uid());
$$;

-- Clients see and edit the posts in their own space. They never see the brainstorm board, folders, or a post marked private.
create or replace function public.load_space(ws uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case
    when w.owner = (select auth.uid()) or m.role in ('viewer','editor') then w.data
    when m.role = 'client' then jsonb_build_object('folders', '[]'::jsonb, 'nodes', '[]'::jsonb, 'edges', '[]'::jsonb, 'posts',
      coalesce((select jsonb_agg(p - 'hubId' - 'folder' - 'clientAt' order by n)
        from jsonb_array_elements(coalesce(w.data->'posts','[]'::jsonb)) with ordinality x(p, n)
        where p->'private' is distinct from 'true'::jsonb), '[]'::jsonb))
  end
  from public.workspaces w
  left join public.workspace_members m on m.workspace_id = w.id and m.user_id = (select auth.uid())
  where w.id = ws and (w.owner = (select auth.uid()) or m.user_id is not null);
$$;

-- Keeps only the fields a client may change, and refuses values that are not what the field holds.
create or replace function public.client_post(p jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare k text; v jsonb; t text; r jsonb := '{}'; ok boolean; media jsonb;
begin
  for k, v in select * from jsonb_each(p) loop
    t := jsonb_typeof(v);
    case k
      when 'title' then ok := t = 'string' and length(v #>> '{}') <= 300;
      when 'caption' then ok := t = 'string' and length(v #>> '{}') <= 5000;
      when 'kind' then ok := t = 'string' and (v #>> '{}') ~ '^[A-Za-z ]{1,20}$';
      when 'status' then ok := v in ('"draft"','"scheduled"','"posted"');
      when 'date' then ok := t = 'null' or (t = 'string' and (v #>> '{}') ~ '^\d{4}-\d\d-\d\d$');
      when 'sw' then ok := t = 'number' and (v #>> '{}') ~ '^\d{1,2}$';
      when 'tags' then
        ok := t = 'array' and jsonb_array_length(v) <= 30;
        if ok then ok := not exists (select 1 from jsonb_array_elements(v) e where jsonb_typeof(e) <> 'string' or length(e #>> '{}') > 100); end if;
      when 'media' then
        ok := t = 'array' and jsonb_array_length(v) <= 30;
        if ok then
          ok := not exists (select 1 from jsonb_array_elements(v) e where jsonb_typeof(e) <> 'object'
            or coalesce(e->>'type','') not in ('image','video') or coalesce(e->>'url','') !~ '^https?://[^\s"''<>\\]+$' or length(e->>'url') > 1000);
        end if;
        if ok then
          select coalesce(jsonb_agg(jsonb_build_object('type', e->>'type', 'url', e->>'url', 'name', left(regexp_replace(coalesce(e->>'name',''), '[<>"''&]', '', 'g'), 200)) order by n), '[]')
            into media from jsonb_array_elements(v) with ordinality x(e, n);
          v := media;
        end if;
      else continue;      -- id, folder, private and anything unknown are left out
    end case;
    if not coalesce(ok, false) then raise exception 'bad value for %', k using errcode = '22023'; end if;
    r := r || jsonb_build_object(k, v);
  end loop;
  return r;
end;
$$;

-- Saves only what changed, one field at a time, so two people can work in a space without erasing each other.
-- ch: {add:[post], set:{id:{field:value}}, del:[id], order:[id], folders, nodes, edges}. Returns the merged space.
create or replace function public.save_space(ws uuid, ch jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare w public.workspaces; client boolean; d jsonb; old jsonb; res jsonb := '[]'; p jsonb; c jsonb; id text; k text;
  adds jsonb := coalesce(ch->'add','[]'); sets jsonb := coalesce(ch->'set','{}');
begin
  select * into w from public.workspaces x where x.id = ws for update;
  client := exists (select 1 from public.workspace_members m where m.workspace_id = ws and m.user_id = auth.uid() and m.role = 'client');
  if w.id is null or auth.uid() is null or not (w.owner = auth.uid() or client) then raise exception 'not allowed' using errcode = '42501'; end if;
  client := w.owner <> auth.uid();
  if client and length(ch::text) > 500000 then raise exception 'too much at once' using errcode = '22023'; end if;
  d := coalesce(w.data, '{}'); old := coalesce(d->'posts', '[]');
  -- A post sent again after a lost reply is treated as a change, never added twice.
  for p in select value from jsonb_array_elements(adds) loop
    id := p->>'id';
    if id is null or id !~ '^\d{1,16}$' then raise exception 'bad id' using errcode = '22023'; end if;
    if exists (select 1 from jsonb_array_elements(old) o where o->>'id' = id) then sets := sets || jsonb_build_object(id, coalesce(sets->id, '{}') || (p - 'id'));
    else
      if client then
        p := jsonb_build_object('title','Untitled post','caption','—','tags','[]'::jsonb,'sw',0,'kind','Post','date',null,'status','draft','media','[]'::jsonb)
          || public.client_post(p) || jsonb_build_object('id', p->'id', 'folder', null, 'clientAt', now());
      end if;
      old := old || jsonb_build_array(p);
    end if;
  end loop;
  if client and jsonb_array_length(old) > 2000 then raise exception 'too many posts' using errcode = '22023'; end if;
  for p in select value from jsonb_array_elements(old) loop
    id := p->>'id';
    if not client and coalesce(ch->'del','[]') @> jsonb_build_array(id) then continue; end if;
    c := sets->id;
    if c is not null then
      if client then
        c := case when p->'private' = 'true'::jsonb then '{}' else public.client_post(c) end;
        if c <> '{}' then p := p || c || jsonb_build_object('clientAt', now()); end if;
      else p := p || (c - 'id'); end if;
    end if;
    res := res || jsonb_build_array(p);
  end loop;
  if not client then
    if jsonb_typeof(ch->'order') = 'array' then
      select coalesce(jsonb_agg(x.p order by o.n nulls last, x.n), '[]') into res
        from jsonb_array_elements(res) with ordinality x(p, n)
        left join jsonb_array_elements_text(ch->'order') with ordinality o(id, n) on o.id = x.p->>'id';
    end if;
    foreach k in array array['folders','nodes','edges'] loop
      if jsonb_typeof(ch->k) = 'array' then d := d || jsonb_build_object(k, ch->k); end if;
    end loop;
  end if;
  update public.workspaces x set data = d || jsonb_build_object('posts', res), updated_at = now() where x.id = ws;
  return public.load_space(ws);
end;
$$;

-- One card per space for the owner's overview. Runs as the caller, so it only ever counts their own spaces.
create or replace function public.spaces_overview(today date) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', w.id,
    'draft', (select count(*) from jsonb_array_elements(w.data->'posts') p where p->>'status' = 'draft'),
    'scheduled', (select count(*) from jsonb_array_elements(w.data->'posts') p where p->>'status' = 'scheduled'),
    'posted', (select count(*) from jsonb_array_elements(w.data->'posts') p where p->>'status' = 'posted'),
    'late', (select count(*) from jsonb_array_elements(w.data->'posts') p where p->>'status' = 'scheduled' and p->>'date' < today::text),
    'next', (select jsonb_agg(jsonb_build_object('id', p->'id', 'title', p->'title', 'date', p->'date') order by p->>'date')
      from jsonb_array_elements(w.data->'posts') p where p->>'status' <> 'posted' and p->>'date' between today::text and (today + 13)::text),
    'edited', (select jsonb_build_object('title', p->'title', 'at', p->'clientAt') from jsonb_array_elements(w.data->'posts') p where p ? 'clientAt' order by p->>'clientAt' desc limit 1),
    'messages', (select count(*) from public.hub_messages m where m.workspace_id = w.id and m.status = 'new'),
    'followers', (select jsonb_build_object('n', i.followers, 'account', i.account, 'on', i.captured_on) from public.hub_insights i
      where i.workspace_id = w.id and i.scope = 'account' and i.followers is not null order by i.captured_on desc, i.account limit 1),
    'people', (select count(*) from public.workspace_members m where m.workspace_id = w.id and m.role = 'client')
  ) order by w.kind desc, lower(w.name)), '[]')
  from public.workspaces w where w.owner = (select auth.uid());
$$;

-- ---------- invites: one person, 14 days; only a fingerprint of the link is stored ----------
create table if not exists public.space_invites (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null default now() + interval '14 days',
  used_by uuid references auth.users(id) on delete set null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.space_invites enable row level security;   -- no policies: only the functions below touch it
revoke all on public.space_invites from anon, authenticated;

create or replace function public.create_invite(ws uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare t text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if not exists (select 1 from public.workspaces w where w.id = ws and w.owner = auth.uid() and w.kind = 'client') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  delete from public.space_invites i where i.workspace_id = ws and i.used_at is null;   -- a new link replaces the old one
  insert into public.space_invites (workspace_id, token_hash) values (ws, encode(sha256(convert_to(t, 'UTF8')), 'hex'));
  return t;
end;
$$;

-- What someone sees before they log in: only the name of the space.
create or replace function public.peek_invite(token text) returns text
language sql stable security definer set search_path = '' as $$
  select w.name from public.space_invites i join public.workspaces w on w.id = i.workspace_id
  where i.token_hash = encode(sha256(convert_to(token, 'UTF8')), 'hex') and i.used_at is null and i.expires_at > now();
$$;

create or replace function public.accept_invite(token text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare i public.space_invites;
begin
  if auth.uid() is null then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into i from public.space_invites x where x.token_hash = encode(sha256(convert_to(token, 'UTF8')), 'hex') for update;
  if i.id is null then return null; end if;
  if exists (select 1 from public.workspaces w where w.id = i.workspace_id and w.owner = auth.uid()) then return i.workspace_id; end if;
  if i.used_by = auth.uid() and exists (select 1 from public.workspace_members m where m.workspace_id = i.workspace_id and m.user_id = auth.uid()) then return i.workspace_id; end if;
  if i.used_at is not null or i.expires_at <= now() then return null; end if;
  update public.space_invites set used_by = auth.uid(), used_at = now() where id = i.id;
  insert into public.workspace_members (workspace_id, user_id, role) values (i.workspace_id, auth.uid(), 'client')
    on conflict (workspace_id, user_id) do update set role = 'client';
  return i.workspace_id;
end;
$$;

create or replace function public.space_members(ws uuid) returns table (user_id uuid, email text, role text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select m.user_id, u.email::text, m.role, m.created_at from public.workspace_members m join auth.users u on u.id = m.user_id
  where m.workspace_id = ws and exists (select 1 from public.workspaces w where w.id = ws and w.owner = (select auth.uid()))
  order by m.created_at;
$$;

-- The only things a client can change about the space itself.
create or replace function public.client_setup(ws uuid, handles text[], done boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.workspace_members m where m.workspace_id = ws and m.user_id = auth.uid() and m.role = 'client') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if handles is not null then
    if exists (select 1 from unnest(handles) h where h is null or h !~ '^[a-z0-9._]{1,30}$') then raise exception 'bad handle'; end if;
    update public.workspaces set instagram = handles where id = ws;
  end if;
  if done then update public.workspace_members m set setup_done = true where m.workspace_id = ws and m.user_id = auth.uid(); end if;
end;
$$;

revoke all on function public.my_spaces(), public.load_space(uuid), public.create_invite(uuid), public.peek_invite(text),
  public.accept_invite(text), public.space_members(uuid), public.client_setup(uuid, text[], boolean),
  public.client_post(jsonb), public.save_space(uuid, jsonb), public.spaces_overview(date) from public, anon;
grant execute on function public.my_spaces(), public.load_space(uuid), public.create_invite(uuid), public.peek_invite(text),
  public.accept_invite(text), public.space_members(uuid), public.client_setup(uuid, text[], boolean),
  public.save_space(uuid, jsonb), public.spaces_overview(date) to authenticated;
grant execute on function public.peek_invite(text) to anon;

-- ---------- references ----------
alter table public.hub_items add column if not exists image text not null default '' check (image = '' or image ~* '^https?://');
alter table public.hub_items add column if not exists added_by uuid default auth.uid();

-- Clients add references and see only their own. Ideas, trends and your saves stay hidden from them.
create or replace function public.is_client(ws uuid) returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (select 1 from public.workspace_members m where m.workspace_id = ws and m.user_id = (select auth.uid()) and m.role = 'client');
$$;
drop policy if exists hub_items_client_read on public.hub_items;
create policy hub_items_client_read on public.hub_items for select to authenticated
  using (kind = 'save' and added_by = (select auth.uid()) and public.is_client(workspace_id));
drop policy if exists hub_items_client_add on public.hub_items;
create policy hub_items_client_add on public.hub_items for insert to authenticated
  with check (kind = 'save' and source = 'client' and added_by = (select auth.uid()) and public.is_client(workspace_id)
    and length(title) <= 300 and length(body) <= 2000 and length(url) <= 1000 and length(image) <= 1000);
drop policy if exists hub_items_client_remove on public.hub_items;
create policy hub_items_client_remove on public.hub_items for delete to authenticated
  using (kind = 'save' and source = 'client' and added_by = (select auth.uid()) and public.is_client(workspace_id));

-- Clients read the numbers for their own space. Messages and the email list stay with the owner.
drop policy if exists hub_insights_client_read on public.hub_insights;
create policy hub_insights_client_read on public.hub_insights for select to authenticated using (public.is_client(workspace_id));

-- ---------- uploads: file links still open, but nobody can list other people's files ----------
drop policy if exists media_public_read on storage.objects;
drop policy if exists media_read_own on storage.objects;
create policy media_read_own on storage.objects for select to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
