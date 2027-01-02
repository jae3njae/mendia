-- Enfolio v7: account types. Run after schema-v6.sql. Safe to run again.
--   Manager: takes on clients and invites people. Listed by hand in public.managers.
--   Client:  invited into one space, which a manager owns. Can edit everything in it, and sees nothing else.
--   Creator: invited to have a space of their own, on the free or premium plan. Can add a manager to it.

-- ---------- who has an account ----------
alter table public.managers add column if not exists name text not null default 'Your manager';   -- what creators see
create table if not exists public.accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  plan text not null default 'free' check (plan in ('free','premium')),
  asked_by uuid references public.managers(user_id) on delete set null,      -- a manager who would like to manage their space
  created_at timestamptz not null default now()
);
alter table public.accounts enable row level security;   -- no policies: only the functions below touch it
revoke all on public.accounts from anon, authenticated;
insert into public.accounts (user_id) select distinct w.owner from public.workspaces w
  where w.kind = 'own' and w.owner is not null and not exists (select 1 from public.managers m where m.user_id = w.owner) on conflict do nothing;

alter table public.workspace_members drop constraint if exists workspace_members_role_check;
alter table public.workspace_members add constraint workspace_members_role_check check (role in ('viewer','editor','client','manager'));

alter table public.space_invites alter column workspace_id drop not null;      -- empty for a creator, who gets a space of their own
alter table public.space_invites add column if not exists plan text not null default 'free' check (plan in ('free','premium'));
alter table public.space_invites add column if not exists created_by uuid references auth.users(id) on delete cascade;

create or replace function public.has_access() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.managers x where x.user_id = (select auth.uid()))
    or exists (select 1 from public.accounts x where x.user_id = (select auth.uid()))
    or exists (select 1 from public.workspace_members x where x.user_id = (select auth.uid()) and x.role in ('client','editor'));
$$;
create or replace function public.my_account() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'manager', exists (select 1 from public.managers m where m.user_id = (select auth.uid())),
    'account', exists (select 1 from public.accounts a where a.user_id = (select auth.uid())),
    'plan', (select a.plan from public.accounts a where a.user_id = (select auth.uid())),
    'asked', (select jsonb_build_object('id', m.user_id, 'name', m.name) from public.accounts a join public.managers m on m.user_id = a.asked_by where a.user_id = (select auth.uid())),
    'managers', (select coalesce(jsonb_agg(jsonb_build_object('id', m.user_id, 'name', m.name) order by m.created_at), '[]') from public.managers m
      where m.user_id <> (select auth.uid()) and exists (select 1 from public.accounts a where a.user_id = (select auth.uid()))));
$$;
-- The person who owns a space, or a manager they added to it.
create or replace function public.owns_workspace(ws uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.workspaces w where w.id = ws and w.owner = (select auth.uid()))
    or exists (select 1 from public.workspace_members m where m.workspace_id = ws and m.user_id = (select auth.uid()) and m.role = 'manager');
$$;
create or replace function public.can_edit(ws uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.workspaces w where w.id = ws and w.owner = (select auth.uid()))
    or exists (select 1 from public.workspace_members m where m.workspace_id = ws and m.user_id = (select auth.uid()) and m.role in ('manager','client'));
$$;
-- A space is premium when its owner is, or while a manager looks after it.
create or replace function public.space_plan(ws uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case when exists (select 1 from public.workspaces w where w.id = ws and (
      exists (select 1 from public.managers m where m.user_id = w.owner)
      or exists (select 1 from public.accounts a where a.user_id = w.owner and a.plan = 'premium')
      or exists (select 1 from public.workspace_members m where m.workspace_id = w.id and m.role = 'manager')))
    then 'premium' else 'free' end;
$$;

drop policy if exists workspaces_insert_own on public.workspaces;
create policy workspaces_insert_own on public.workspaces for insert to authenticated
  with check ((select auth.uid()) = owner and (public.can_manage() or (kind = 'own' and public.my_account()->'account' = 'true'::jsonb)));
drop policy if exists media_auth_upload_own on storage.objects;
create policy media_auth_upload_own on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text and public.has_access());

-- ---------- everything in a space, for everyone who works in it ----------
drop policy if exists hub_items_owner on public.hub_items;
create policy hub_items_owner on public.hub_items for all to authenticated
  using (public.owns_workspace(workspace_id)) with check (public.owns_workspace(workspace_id));
drop policy if exists hub_items_client_read on public.hub_items;
create policy hub_items_client_read on public.hub_items for select to authenticated using (public.is_client(workspace_id));
drop policy if exists hub_items_client_add on public.hub_items;
create policy hub_items_client_add on public.hub_items for insert to authenticated
  with check (public.is_client(workspace_id) and source = 'client' and added_by = (select auth.uid())
    and length(title) <= 300 and length(body) <= 5000 and length(url) <= 1000 and length(image) <= 1000);
drop policy if exists hub_items_client_edit on public.hub_items;
create policy hub_items_client_edit on public.hub_items for update to authenticated
  using (public.is_client(workspace_id))
  with check (public.is_client(workspace_id) and length(title) <= 300 and length(body) <= 5000 and length(url) <= 1000 and length(image) <= 1000);
drop policy if exists hub_items_client_remove on public.hub_items;
create policy hub_items_client_remove on public.hub_items for delete to authenticated using (public.is_client(workspace_id));
-- Trends are premium.
drop policy if exists hub_items_trends on public.hub_items;
create policy hub_items_trends on public.hub_items as restrictive for insert to authenticated
  with check (kind <> 'trend' or public.space_plan(workspace_id) = 'premium');

drop policy if exists hub_insights_owner on public.hub_insights;
drop policy if exists hub_insights_client_read on public.hub_insights;
drop policy if exists hub_insights_edit on public.hub_insights;
create policy hub_insights_edit on public.hub_insights for all to authenticated
  using (public.can_edit(workspace_id)) with check (public.can_edit(workspace_id));
-- Messages and the email list stay closed to other apps signed in for someone.
drop policy if exists hub_messages_owner on public.hub_messages;
create policy hub_messages_owner on public.hub_messages for all to authenticated
  using (public.can_edit(workspace_id) and (auth.jwt() ->> 'client_id') is null)
  with check (public.can_edit(workspace_id) and (auth.jwt() ->> 'client_id') is null);
drop policy if exists hub_subscribers_owner on public.hub_subscribers;
create policy hub_subscribers_owner on public.hub_subscribers for all to authenticated
  using (public.can_edit(workspace_id) and (auth.jwt() ->> 'client_id') is null)
  with check (public.can_edit(workspace_id) and (auth.jwt() ->> 'client_id') is null);
drop policy if exists hub_syncs_owner on public.hub_syncs;
create policy hub_syncs_owner on public.hub_syncs for select to authenticated using (public.can_edit(workspace_id));
drop policy if exists ref_sources_read on public.ref_sources;
create policy ref_sources_read on public.ref_sources for select to authenticated using (public.can_edit(workspace_id));
drop policy if exists ref_sources_remove on public.ref_sources;
create policy ref_sources_remove on public.ref_sources for delete to authenticated using (public.can_edit(workspace_id));
-- A key keeps working until it is turned off, so only the owner of a space makes them.
drop policy if exists connector_tokens_owner on public.connector_tokens;
create policy connector_tokens_owner on public.connector_tokens for all to authenticated
  using (public.is_ws_owner(workspace_id) and (auth.jwt() ->> 'client_id') is null)
  with check (public.is_ws_owner(workspace_id) and (auth.jwt() ->> 'client_id') is null);

-- ---------- posts, folders and the board ----------
drop function if exists public.my_spaces();
create function public.my_spaces()
returns table (id uuid, name text, role text, kind text, instagram text[], contact_email text, onboarded boolean, plan text)
language sql stable security definer set search_path = '' as $$
  select w.id, w.name, 'owner', w.kind, w.instagram, w.contact_email, w.onboarded, public.space_plan(w.id)
    from public.workspaces w where w.owner = (select auth.uid())
  union all
  select w.id, w.name, m.role, w.kind, w.instagram, w.contact_email, m.role <> 'client' or m.setup_done, public.space_plan(w.id)
    from public.workspace_members m join public.workspaces w on w.id = m.workspace_id
    where m.user_id = (select auth.uid());
$$;

-- Clients see everything in their own space except a post marked private.
create or replace function public.load_space(ws uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case
    when w.owner = (select auth.uid()) or m.role in ('viewer','editor','manager') then w.data
    when m.role = 'client' then jsonb_build_object('folders', coalesce(w.data->'folders','[]'::jsonb), 'edges', coalesce(w.data->'edges','[]'::jsonb),
      -- a board card of a private post stays hidden too
      'nodes', coalesce((select jsonb_agg(d order by n) from jsonb_array_elements(coalesce(w.data->'nodes','[]'::jsonb)) with ordinality x(d, n)
        where not exists (select 1 from jsonb_array_elements(coalesce(w.data->'posts','[]'::jsonb)) p where p->'private' = 'true'::jsonb and p->'id' = d->'postId')), '[]'::jsonb),
      'posts', coalesce((select jsonb_agg(p - 'clientAt' order by n)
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
      when 'folder' then ok := t = 'null' or (t = 'string' and length(v #>> '{}') <= 60);
      when 'hubId' then ok := t = 'null' or (t = 'string' and (v #>> '{}') ~ '^[0-9a-f-]{36}$');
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
      else continue;      -- id, private and anything unknown are left out
    end case;
    if not coalesce(ok, false) then raise exception 'bad value for %', k using errcode = '22023'; end if;
    r := r || jsonb_build_object(k, v);
  end loop;
  return r;
end;
$$;

-- Refuses anything from a client that isn't a plain folder name, board card or line.
create or replace function public.check_board(k text, v jsonb) returns void
language plpgsql immutable set search_path = '' as $$
declare f text; x jsonb; t text; ok boolean;
begin
  if k = 'folders' then ok := jsonb_typeof(v) = 'string' and length(v #>> '{}') between 1 and 60;
  else
    ok := jsonb_typeof(v) = 'object' and coalesce(v->>'id','') ~ '^[A-Za-z0-9_-]{1,40}$' and length(v::text) <= 40000;
    if k = 'nodes' and ok then
      ok := coalesce(v->>'type','') in ('text','frame','post','image','reel','table','checklist') and v ?& array['x','y','w','h'];
    elsif ok then ok := v ?& array['from','to']; end if;
    if ok then
      for f, x in select * from jsonb_each(v) loop
        t := jsonb_typeof(x);
        ok := ok and case
          when f in ('id','type') then t = 'string'
          when f in ('from','to') then t = 'string' and (x #>> '{}') ~ '^[A-Za-z0-9_-]{1,40}$'
          when f in ('x','y','w','h','postId') then t = 'number'
          when f in ('body','flabel','title','label') then t = 'string'
          when f = 'src' then t = 'string' and (x #>> '{}') ~ '^https?://[^\s"''<>\\]+$'
          when f = 'rows' then t = 'array' and not exists (select 1 from jsonb_array_elements(x) r where jsonb_typeof(r) <> 'array'
            or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(r) = 'array' then r else '[]' end) c where jsonb_typeof(c) <> 'string'))
          when f = 'items' then t = 'array' and not exists (select 1 from jsonb_array_elements(x) i where jsonb_typeof(i) <> 'object'
            or jsonb_typeof(i->'text') is distinct from 'string' or jsonb_typeof(i->'done') is distinct from 'boolean')
          else false end;
      end loop;
    end if;
    if ok and k = 'nodes' then
      ok := case v->>'type' when 'text' then v ? 'body' when 'frame' then v ? 'flabel' when 'post' then v ? 'postId' when 'image' then v ? 'src'
        when 'reel' then v ? 'src' when 'table' then v ? 'rows' else v ? 'items' end;
    end if;
  end if;
  if not coalesce(ok, false) then raise exception 'bad value for %', k using errcode = '22023'; end if;
end;
$$;

-- ch: {put:[item], del:[id]}. An item replaces the one with its id, or goes at the end. Folders are plain names.
create or replace function public.merge_list(old jsonb, ch jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  with o as (select v, n, coalesce(v->>'id', v #>> '{}') id from jsonb_array_elements(old) with ordinality x(v, n)),
    p as (select distinct on (id) v, n, id from (select v, n, coalesce(v->>'id', v #>> '{}') id from jsonb_array_elements(coalesce(ch->'put','[]')) with ordinality x(v, n)) q order by id, n desc)
  select coalesce(jsonb_agg(v order by late, n), '[]') from (
    select coalesce(p.v, o.v) v, o.n, false late from o left join p using (id) where p.id is not null or not coalesce(ch->'del','[]') @> jsonb_build_array(o.id)
    union all select p.v, p.n, true from p where not exists (select 1 from o where o.id = p.id)) z;
$$;

-- Saves only what changed, so two people can work in a space without erasing each other.
-- ch: {add:[post], set:{id:{field:value}}, del:[id], order:[id]}, and folders, nodes and edges as {put:[], del:[]}. Returns the merged space.
create or replace function public.save_space(ws uuid, ch jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare w public.workspaces; client boolean; d jsonb; old jsonb; res jsonb := '[]'; p jsonb; c jsonb; id text; k text;
  adds jsonb := coalesce(ch->'add','[]'); sets jsonb := coalesce(ch->'set','{}');
begin
  select * into w from public.workspaces x where x.id = ws for update;
  client := exists (select 1 from public.workspace_members m where m.workspace_id = ws and m.user_id = auth.uid() and m.role = 'client');
  if w.id is null or auth.uid() is null or not (public.owns_workspace(ws) or client) then raise exception 'not allowed' using errcode = '42501'; end if;
  client := client and w.owner <> auth.uid();
  if client and length(ch::text) > 500000 then raise exception 'too much at once' using errcode = '22023'; end if;
  d := coalesce(w.data, '{}'); old := coalesce(d->'posts', '[]');
  -- A post sent again after a lost reply is treated as a change, never added twice.
  for p in select value from jsonb_array_elements(adds) loop
    id := p->>'id';
    if id is null or id !~ '^\d{1,16}$' then raise exception 'bad id' using errcode = '22023'; end if;
    if exists (select 1 from jsonb_array_elements(old) o where o->>'id' = id) then sets := sets || jsonb_build_object(id, coalesce(sets->id, '{}') || (p - 'id'));
    else
      if client then
        p := jsonb_build_object('title','Untitled post','caption','—','tags','[]'::jsonb,'sw',0,'kind','Post','date',null,'status','draft','media','[]'::jsonb,'folder',null)
          || public.client_post(p) || jsonb_build_object('id', p->'id', 'clientAt', now());
      end if;
      old := old || jsonb_build_array(p);
    end if;
  end loop;
  if client and jsonb_array_length(old) > 2000 then raise exception 'too many posts' using errcode = '22023'; end if;
  for p in select value from jsonb_array_elements(old) loop
    id := p->>'id';
    if coalesce(ch->'del','[]') @> jsonb_build_array(id) and not (client and p->'private' = 'true'::jsonb) then continue; end if;
    c := sets->id;
    if c is not null then
      if client then
        c := case when p->'private' = 'true'::jsonb then '{}' else public.client_post(c) end;
        if c <> '{}' then p := p || c || jsonb_build_object('clientAt', now()); end if;
      else p := p || (c - 'id'); end if;
    end if;
    res := res || jsonb_build_array(p);
  end loop;
  if jsonb_typeof(ch->'order') = 'array' then
      select coalesce(jsonb_agg(x.p order by case when client then coalesce(o.n, x.n) else o.n end nulls last, x.n), '[]') into res
        from jsonb_array_elements(res) with ordinality x(p, n)
        left join jsonb_array_elements_text(ch->'order') with ordinality o(id, n) on o.id = x.p->>'id';
  end if;
  foreach k in array array['folders','nodes','edges'] loop
    if jsonb_typeof(ch->k) = 'object' then
      if client then perform public.check_board(k, v) from jsonb_array_elements(coalesce(ch->k->'put','[]')) v; end if;
      d := d || jsonb_build_object(k, public.merge_list(coalesce(d->k,'[]'), ch->k));
      if client and jsonb_array_length(d->k) > 2000 then raise exception 'too many' using errcode = '22023'; end if;
    elsif jsonb_typeof(ch->k) = 'array' and not client then d := d || jsonb_build_object(k, ch->k);      -- a page opened before this update
    end if;
  end loop;
  update public.workspaces x set data = d || jsonb_build_object('posts', res), updated_at = now() where x.id = ws;
  return public.load_space(ws);
end;
$$;

-- One card per space someone owns or manages.
create or replace function public.spaces_overview(today date) returns jsonb
language sql stable security definer set search_path = '' as $$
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
  from public.workspaces w where w.owner = (select auth.uid()) or exists (select 1 from public.workspace_members m where m.workspace_id = w.id and m.user_id = (select auth.uid()) and m.role = 'manager');
$$;

create or replace function public.space_members(ws uuid) returns table (user_id uuid, email text, role text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select m.user_id, case when m.role = 'manager' then coalesce((select g.name from public.managers g where g.user_id = m.user_id), 'Manager') else u.email::text end, m.role, m.created_at from public.workspace_members m join auth.users u on u.id = m.user_id
  where m.workspace_id = ws and exists (select 1 from public.workspaces w where w.id = ws and w.owner = (select auth.uid()))
  order by m.created_at;
$$;

-- What a client or manager can change about the space itself.
create or replace function public.client_setup(ws uuid, handles text[], done boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.workspace_members m where m.workspace_id = ws and m.user_id = auth.uid() and m.role in ('client','manager')) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if handles is not null then
    if exists (select 1 from unnest(handles) h where h is null or h !~ '^[a-z0-9._]{1,30}$') then raise exception 'bad handle'; end if;
    update public.workspaces set instagram = handles where id = ws;
  end if;
  if done then update public.workspace_members m set setup_done = true where m.workspace_id = ws and m.user_id = auth.uid(); end if;
end;
$$;

-- ---------- your own account ----------
-- Only the owner of a space can let a manager in, and only a real manager. Either of them can end it by removing the membership.
create or replace function public.add_manager(ws uuid, who uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if (auth.jwt() ->> 'client_id') is not null or not exists (select 1 from public.workspaces w where w.id = ws and w.owner = auth.uid() and w.kind = 'own')
    or who = auth.uid() or not exists (select 1 from public.managers m where m.user_id = who) then raise exception 'not allowed' using errcode = '42501'; end if;
  insert into public.workspace_members (workspace_id, user_id, role) values (ws, who, 'manager') on conflict (workspace_id, user_id) do update set role = 'manager';
  update public.accounts set asked_by = null where user_id = auth.uid();
end;
$$;
create or replace function public.decline_manager() returns void
language sql security definer set search_path = '' as $$ update public.accounts set asked_by = null where user_id = (select auth.uid()); $$;

-- ---------- what a manager does with accounts. None of it shows what is inside a creator's space ----------
create or replace function public.people() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when public.can_manage() then jsonb_build_object(
    'waiting', (select count(*) from public.space_invites i where i.workspace_id is null and i.created_by = (select auth.uid()) and i.used_at is null and i.expires_at > now()),
    'creators', (select coalesce(jsonb_agg(jsonb_build_object('id', a.user_id, 'email', u.email, 'plan', a.plan, 'joined', a.created_at, 'asked', a.asked_by is not null,
      'managed', (select m.workspace_id from public.workspace_members m join public.workspaces w on w.id = m.workspace_id
        where w.owner = a.user_id and m.user_id = (select auth.uid()) and m.role = 'manager' limit 1)) order by a.created_at), '[]')
      from public.accounts a join auth.users u on u.id = a.user_id)) end;
$$;
create or replace function public.set_plan(who uuid, to_plan text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_manage() or (auth.jwt() ->> 'client_id') is not null then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.accounts set plan = to_plan where user_id = who;
end;
$$;
create or replace function public.ask_to_manage(who uuid, ask boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_manage() or (auth.jwt() ->> 'client_id') is not null then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.accounts set asked_by = case when ask then auth.uid() end where user_id = who;
end;
$$;

-- ---------- invites ----------
create or replace function public.invite_creator(for_plan text) returns text
language plpgsql security definer set search_path = '' as $$
declare t text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if not public.can_manage() or (auth.jwt() ->> 'client_id') is not null then raise exception 'not allowed' using errcode = '42501'; end if;
  insert into public.space_invites (token_hash, plan, created_by) values (encode(sha256(convert_to(t, 'UTF8')), 'hex'), for_plan, auth.uid());
  return t;
end;
$$;
create or replace function public.cancel_creator_invites() returns void
language sql security definer set search_path = '' as $$
  delete from public.space_invites i where i.workspace_id is null and i.created_by = (select auth.uid()) and i.used_at is null;
$$;
-- What someone sees before they log in.
create or replace function public.invite_info(token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('kind', case when i.workspace_id is null then 'creator' else 'client' end, 'name', coalesce(w.name, ''))
  from public.space_invites i left join public.workspaces w on w.id = i.workspace_id
  where i.token_hash = encode(sha256(convert_to(token, 'UTF8')), 'hex') and i.used_at is null and i.expires_at > now();
$$;
create or replace function public.join_invite(token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare i public.space_invites; id uuid;
begin
  if auth.uid() is null or (auth.jwt() ->> 'client_id') is not null then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into i from public.space_invites x where x.token_hash = encode(sha256(convert_to(token, 'UTF8')), 'hex') for update;
  if i.id is null then return null; end if;
  if i.workspace_id is not null then
    id := public.accept_invite(token);
    return case when id is not null then jsonb_build_object('space', id) end;
  end if;
  if i.used_by = auth.uid() then return '{"creator":true}'; end if;
  if i.used_at is not null or i.expires_at <= now() or public.can_manage() then return null; end if;
  update public.space_invites set used_by = auth.uid(), used_at = now() where space_invites.id = i.id;
  insert into public.accounts as a (user_id, plan) values (auth.uid(), i.plan)
    on conflict (user_id) do update set plan = case when excluded.plan = 'premium' then 'premium' else a.plan end;
  return '{"creator":true}';
end;
$$;

revoke all on function public.has_access(), public.owns_workspace(uuid), public.can_edit(uuid), public.space_plan(uuid), public.my_spaces(), public.check_board(text, jsonb),
  public.merge_list(jsonb, jsonb), public.my_account(), public.add_manager(uuid, uuid), public.decline_manager(), public.people(), public.set_plan(uuid, text),
  public.ask_to_manage(uuid, boolean), public.invite_creator(text), public.cancel_creator_invites(), public.invite_info(text), public.join_invite(text), public.spaces_overview(date) from public, anon;
grant execute on function public.has_access(), public.owns_workspace(uuid), public.can_edit(uuid), public.space_plan(uuid), public.my_spaces(),
  public.my_account(), public.add_manager(uuid, uuid), public.decline_manager(), public.people(), public.set_plan(uuid, text),
  public.ask_to_manage(uuid, boolean), public.invite_creator(text), public.cancel_creator_invites(), public.invite_info(text), public.join_invite(text), public.spaces_overview(date) to authenticated;
grant execute on function public.invite_info(text) to anon;
grant execute on function public.space_plan(uuid) to service_role;

-- ---------- deleting an account, now that people also work in each other's spaces ----------
-- A client's references go with them. Ideas and other work they added to a shared space stay there.
create or replace function public.account_files(uid uuid) returns setof text
language sql stable security definer set search_path = '' as $$
  select o.name from storage.objects o
  where o.bucket_id = 'media' and (storage.foldername(o.name))[1] = uid::text
    and not exists (select 1 from public.workspaces w where w.owner <> uid and position(o.name in w.data::text) > 0)
    and not exists (select 1 from public.hub_items i join public.workspaces w on w.id = i.workspace_id
      where w.owner <> uid and position(o.name in i.image) > 0 and (i.added_by is distinct from uid or i.source <> 'client'));
$$;
create or replace function public.forget_member(uid uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.hub_items i using public.workspaces w where w.id = i.workspace_id and w.owner <> uid and i.added_by = uid and i.kind = 'save' and i.source = 'client';
  update public.hub_items i set added_by = null from public.workspaces w where w.id = i.workspace_id and w.owner <> uid and i.added_by = uid;
  delete from public.ref_sources r where r.added_by = uid;
$$;
notify pgrst, 'reload schema';
