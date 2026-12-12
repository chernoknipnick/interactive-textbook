-- Exam storage for the same Auth users and groups as the textbook. Apply after 001–006.
begin;
create table if not exists textbook_private.java_room (
  singleton boolean primary key default true check(singleton),
  version bigint not null default 0,
  state jsonb not null default '{"schedules":[]}'::jsonb
);
insert into textbook_private.java_room(singleton) values(true) on conflict do nothing;
create table if not exists textbook_private.java_students (
  student uuid primary key references auth.users(id),
  version bigint not null default 0,
  state jsonb not null
);
alter table textbook_private.java_room enable row level security;
alter table textbook_private.java_students enable row level security;
revoke all on textbook_private.java_room,textbook_private.java_students from public,anon,authenticated;

-- Service-role RPCs only. Identity is verified before either call by the Edge function.
create or replace function public.java_exam_read(who uuid, owner_id uuid, initializing boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare admin boolean; current_group text;
begin
  select who is not null and who=owner_id and textbook_private.confirmed_owner(who) into admin;
  if initializing and not admin then
    select coalesce(case when count(*)=1 then min(g.name) end,'') into current_group
    from public.textbook_memberships m join public.textbook_groups g on m.group_id=g.id
    where m.user_id=who and g.owner_id=$2 and char_length(g.name)<=40;
    insert into textbook_private.java_students(student,state)
      values (who,jsonb_build_object('login','java_'||substr(replace(who::text,'-',''),1,18),
        'group',current_group,'approved',false,'attempt',null)) on conflict do nothing;
  end if;
  return (select jsonb_build_object('admin',admin,'room',r.state,'version',r.version,
      'rows',coalesce((select jsonb_agg(jsonb_build_object('student',s.student,'version',s.version,'state',s.state)
       order by s.student) from textbook_private.java_students s where admin or s.student=who),'[]'::jsonb))
    from textbook_private.java_room r);
end; $$;

-- A dedicated read model for frequent teacher GETs. Never return editable row
-- versions or standalone UUIDs, and never apply these projections as patches.
create or replace function public.java_exam_poll(who uuid, owner_id uuid, view_name text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  room_state jsonb;
  at_ms bigint;
  due record;
  items jsonb;
  -- Match the spaces stripped by JavaScript String.trim() in the local UI.
  whitespace constant text := U&' \0009\000a\000b\000c\000d\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff';
begin
  if view_name is null or view_name not in ('/desk','/pending','/state')
     or who is null or who is distinct from owner_id or not textbook_private.confirmed_owner(who) then return null; end if;

  -- Same lock order as java_exam_write: room first, then student rows by UUID.
  -- A concurrent extension or submission wins if it acquired that row first.
  -- FOR UPDATE rechecks the predicate on the current version after a wait.
  select r.state into strict room_state from textbook_private.java_room r for share;
  at_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  for due in
    select s.student, (s.state#>>'{attempt,deadline}')::bigint as deadline,
           (slot->>'closedAt')::bigint as closed
      from textbook_private.java_students s
      left join jsonb_array_elements(room_state->'schedules') slot
        on slot->>'group'=s.state#>>'{attempt,examGroup}'
     where s.state#>>'{attempt,finished}' is null
       and s.state#>>'{attempt,deadline}' is not null
       and least((s.state#>>'{attempt,deadline}')::bigint,(slot->>'closedAt')::bigint)<=at_ms
     order by s.student::text for update of s
  loop
    update textbook_private.java_students set version=version+1,
      state=jsonb_set(state,'{attempt}',(state->'attempt') || jsonb_build_object(
        'finished',least(due.deadline,due.closed),
        'expired',due.closed is null or due.deadline<=due.closed,
        'forced',due.closed is not null and due.closed<due.deadline))
      where student=due.student;
  end loop;

  if view_name='/pending' then
    -- A single immutable submission. Grading still checks version and manual
    -- override via the ordinary write path; there is no exclusive job lease.
    select jsonb_build_array(jsonb_build_object('state',jsonb_build_object('attempt',
        jsonb_build_object('id',a->'id','ticket',a->'ticket','finished',a->'finished','answers',a->'answers'))))
      into items from textbook_private.java_students s
      cross join lateral (select s.state->'attempt' as a) t
     where a->>'finished' is not null and a->>'auto' is null and a->>'manual' is null
     order by (a->>'finished')::bigint,s.student limit 1;
  elsif view_name='/state' then
    select jsonb_agg(jsonb_build_object('state',s.state) order by s.student)
      into items from textbook_private.java_students s
     where s.state#>>'{attempt,finished}' is not null;
  else
    -- Do not transport answers, swap history, staff comments or full auto
    -- feedback from Postgres to the function just to render progress.
    select jsonb_agg(jsonb_build_object('state',jsonb_build_object(
        'login',s.state->'login','group',s.state->'group','approved',s.state->'approved',
        -- Display-only, never persisted in exam state or the export. Restrict to the owner's current students.
        'profileName',(select p.full_name from public.textbook_profiles p where p.user_id=s.student
          and exists(select from public.textbook_memberships m join public.textbook_groups g on g.id=m.group_id
            where m.user_id=p.user_id and g.owner_id=$2)),
        'attempt',case when a->>'id' is not null then jsonb_build_object(
          'id',a->'id','ticket',a->'ticket','examGroup',a->'examGroup',
          'started',a->'started','deadline',a->'deadline','finished',a->'finished',
          'expired',a->'expired','forced',a->'forced','extraMinutes',a->'extraMinutes',
          'leaves',a->'leaves','lastAt',a->'lastAt','lastState',a->'lastState','lastSave',a->'lastSave',
          'filled',(select count(*) from jsonb_array_elements_text(a->'answers') x where btrim(x,whitespace)<>''),
          'swaps',jsonb_array_length(a->'history'),'manual',a->>'manual' is not null,
          'auto',case when a->>'auto' is not null then jsonb_build_object(
            'error',a#>>'{auto,error}' is not null, 'points',a#>'{auto,points}',
            'passed',a#>'{auto,passed}','total',a#>'{auto,total}') end
        ) end
      )) order by s.student)
      into items from textbook_private.java_students s
      cross join lateral (select s.state->'attempt' as a) t;
  end if;
  return jsonb_build_object('projection',view_name,'admin',true,'room',room_state,
                            'now',at_ms,'rows',coalesce(items,'[]'::jsonb));
end; $$;

create or replace function public.java_exam_write(room_version bigint, updated_room jsonb, patches jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare current_version bigint; patch jsonb;
begin
  if updated_room is not null then
    select version into current_version from textbook_private.java_room for update;
  else
    select version into current_version from textbook_private.java_room for share;
  end if;
  if room_version is distinct from current_version then return false; end if;
  for patch in select value from jsonb_array_elements(patches) order by value->>'student'
  loop
    update textbook_private.java_students set version=version+1,state=patch->'state'
      where student=(patch->>'student')::uuid and version=(patch->>'version')::bigint;
    if not found then raise exception 'stale exam state' using errcode='40001'; end if;
  end loop;
  if updated_room is not null then
    update textbook_private.java_room set version=version+1,state=updated_room
      where singleton=true and version=room_version;
    if not found then raise exception 'stale room state' using errcode='40001'; end if;
  end if;
  return true;
end; $$;
revoke all on function public.java_exam_read(uuid,uuid,boolean),public.java_exam_write(bigint,jsonb,jsonb),
 public.java_exam_poll(uuid,uuid,text)
 from public,anon,authenticated;
grant execute on function public.java_exam_read(uuid,uuid,boolean),public.java_exam_write(bigint,jsonb,jsonb),
 public.java_exam_poll(uuid,uuid,text)
 to service_role;
commit;
