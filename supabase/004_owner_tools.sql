-- Only the designated, confirmed administrator may use teaching and administrative tools.
begin;

create or replace function textbook_private.confirmed_owner(candidate uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.textbook_administrators a
    join auth.users u on u.id = a.user_id
    where a.user_id = candidate and u.email_confirmed_at is not null and u.is_anonymous is false
      and md5(lower(u.email)) = '839a36a87d4be2a1b89595c6f8b7c8ab'
  );
$$;

-- This predicate is also used from the service-role exam RPCs which do not have auth.uid().
revoke all on function textbook_private.confirmed_owner(uuid) from public, anon, authenticated;
create or replace function textbook_private.is_administrator()
returns boolean language sql stable security definer set search_path = ''
as $$ select textbook_private.confirmed_owner(auth.uid()); $$;

create or replace function textbook_private.is_teacher()
returns boolean language sql stable security definer set search_path = ''
as $$ select textbook_private.is_administrator(); $$;

create or replace function textbook_private.owns_group(p_group uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select textbook_private.is_administrator() and exists (
    select 1 from public.textbook_groups where id=p_group and owner_id=auth.uid()
  );
$$;

create or replace function textbook_private.can_read_profile(p_user uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select p_user=auth.uid() or (textbook_private.is_administrator() and exists (
    select 1 from public.textbook_memberships m join public.textbook_groups g on g.id=m.group_id
    where m.user_id=p_user and g.owner_id=auth.uid()
  ));
$$;

drop policy if exists textbook_group_read on public.textbook_groups;
create policy textbook_group_read on public.textbook_groups for select to authenticated
using (textbook_private.owns_group(id) or textbook_private.is_member(id));
drop policy if exists textbook_group_rename on public.textbook_groups;
create policy textbook_group_rename on public.textbook_groups for update to authenticated
using (textbook_private.owns_group(id))
with check (owner_id=auth.uid() and textbook_private.is_administrator());
drop policy if exists textbook_teacher_read on public.textbook_teachers;
create policy textbook_teacher_read on public.textbook_teachers for select to authenticated
using (user_id=auth.uid() and textbook_private.is_administrator());
drop policy if exists textbook_administrator_self on public.textbook_administrators;
create policy textbook_administrator_self on public.textbook_administrators for select to authenticated
using (user_id=auth.uid() and textbook_private.is_administrator());
commit;
