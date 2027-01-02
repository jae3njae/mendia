-- Enfolio v6: who can take on clients, and deleting an account. Run after schema-v5.sql. Safe to run again.

-- ---------- only managers can have client spaces ----------
-- Add a manager by hand, in the SQL editor: insert into public.managers select id from auth.users where email = '...';
create table if not exists public.managers (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.managers enable row level security;   -- no policies: nobody can read or change it from the app
revoke all on public.managers from anon, authenticated;

create or replace function public.can_manage() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.managers m where m.user_id = (select auth.uid()));
$$;
revoke all on function public.can_manage() from public, anon;
grant execute on function public.can_manage() to authenticated;

drop policy if exists workspaces_insert_own on public.workspaces;
create policy workspaces_insert_own on public.workspaces for insert to authenticated
  with check ((select auth.uid()) = owner and (kind = 'own' or public.can_manage()));
drop policy if exists workspaces_update_own on public.workspaces;
create policy workspaces_update_own on public.workspaces for update to authenticated
  using ((select auth.uid()) = owner)
  with check ((select auth.uid()) = owner and (kind = 'own' or public.can_manage()));

-- ---------- deleting an account ----------
-- Used only by the edge function, after it has checked the person's password.
-- Files still used by a post in someone else's space are kept, so that post doesn't break.
create or replace function public.account_files(uid uuid) returns setof text
language sql stable security definer set search_path = '' as $$
  select o.name from storage.objects o
  where o.bucket_id = 'media' and (storage.foldername(o.name))[1] = uid::text
    and not exists (
      select 1 from public.workspaces w
      where w.owner <> uid and position(o.name in (w.data->'posts')::text) > 0);
$$;
-- What they added to spaces they don't own. Their own spaces go when the login does.
create or replace function public.forget_member(uid uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.hub_items i using public.workspaces w where w.id = i.workspace_id and w.owner <> uid and i.added_by = uid;
  delete from public.ref_sources r where r.added_by = uid;
$$;
revoke all on function public.account_files(uuid), public.forget_member(uuid) from public, anon, authenticated;
grant execute on function public.account_files(uuid), public.forget_member(uuid) to service_role;
