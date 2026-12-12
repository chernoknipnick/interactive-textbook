-- Java practice submissions. Data stays in a private schema; only the RPCs expose it.
begin;

create table if not exists textbook_private.java_submissions (
  student_id uuid not null references auth.users(id) on delete cascade,
  attempt_id uuid not null,
  group_ids uuid[] not null,
  lab smallint not null,
  exercise text not null,
  started bigint not null,
  submitted bigint not null,
  event_count integer not null,
  received_at timestamptz not null default now(),
  payload jsonb not null,
  primary key (student_id, attempt_id)
);
alter table textbook_private.java_submissions enable row level security;
revoke all on textbook_private.java_submissions from public, anon, authenticated;
create index if not exists java_submissions_student_lab_received
  on textbook_private.java_submissions(student_id, lab, received_at desc, attempt_id desc);

create or replace function textbook_private.java_integer(v jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(jsonb_typeof(v)='number' and v::text ~ '^[0-9]{1,15}$', false);
$$;

-- A client never supplies a student ID or a list of groups. Snapshot only
-- memberships in groups maintained by a confirmed administrator.
create or replace function textbook_private.java_student_groups()
returns uuid[] language plpgsql stable security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  groups uuid[];
begin
  if caller is null or not exists (
    select 1 from auth.users u where u.id=caller and not u.is_anonymous and u.email_confirmed_at is not null
  ) then raise exception using errcode='PT403', message='AUTH_REQUIRED'; end if;
  select array_agg(m.group_id order by m.group_id) into groups
    from public.textbook_memberships m
    join public.textbook_groups g on g.id=m.group_id
    where m.user_id=caller and textbook_private.confirmed_owner(g.owner_id);
  if groups is null then raise exception using errcode='PT403', message='GROUP_REQUIRED'; end if;
  return groups;
end;
$$;

create or replace function textbook_private.submit_java(p_attempt jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  aid uuid;
  task text := p_attempt->>'exercise';
  old_payload jsonb;
  groups uuid[];
  history jsonb := p_attempt->'events';
  e jsonb;
  baseline text := p_attempt->>'starter';
  duration_ms bigint;
  prior_ms bigint := 0;
  current_ms bigint;
  pos integer;
  removed integer;
  accepted uuid;
begin
  groups := textbook_private.java_student_groups();
  if jsonb_typeof(p_attempt) is distinct from 'object' or octet_length(p_attempt::text)>2752512
    or not (p_attempt ?& array['id','exercise','starter','code','started','submitted','events'])
    or p_attempt - array['id','exercise','starter','code','started','submitted','events'] <> '{}'::jsonb
    or jsonb_typeof(p_attempt->'id') is distinct from 'string'
    or coalesce(p_attempt->>'id','') !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
    or task is null or task not in ('lr1-int','lr1-types','lr1-arithmetic','lr1-logic','lr1-bits','lr1-even',
                                     'lr2-range','lr2-temperature','lr2-week','lr2-sum','lr2-reverse')
    or jsonb_typeof(p_attempt->'starter') is distinct from 'string' or octet_length(baseline)>65536
    or jsonb_typeof(p_attempt->'code') is distinct from 'string' or octet_length(p_attempt->>'code')>65536
    or not textbook_private.java_integer(p_attempt->'started')
    or not textbook_private.java_integer(p_attempt->'submitted')
    or jsonb_typeof(history) is distinct from 'array' or octet_length(history::text)>2097152
    then raise exception 'INVALID_JAVA_ATTEMPT'; end if;
  aid := (p_attempt->>'id')::uuid;
  select s.payload into old_payload from textbook_private.java_submissions s
    where s.student_id=caller and s.attempt_id=aid;
  if found then
    if old_payload=p_attempt then return aid; end if;
    raise exception 'ATTEMPT_CONFLICT';
  end if;
  duration_ms := (p_attempt->>'submitted')::bigint - (p_attempt->>'started')::bigint;
  if duration_ms<0 or jsonb_array_length(history) not between 1 and 40000
    or not ((history->-1) @> '{"kind":"result","ok":true,"checked":true}')
    then raise exception 'INVALID_JAVA_HISTORY'; end if;
  for e in select value from jsonb_array_elements(history) loop
    if jsonb_typeof(e) is distinct from 'object' or not textbook_private.java_integer(e->'ms')
      then raise exception 'INVALID_JAVA_HISTORY'; end if;
    current_ms := (e->>'ms')::bigint;
    if current_ms<prior_ms or current_ms>duration_ms then raise exception 'INVALID_JAVA_HISTORY'; end if;
    prior_ms := current_ms;
    case e->>'kind'
      when 'edit', 'paste' then
        if not textbook_private.java_integer(e->'at') or not textbook_private.java_integer(e->'drop')
          or jsonb_typeof(e->'text') is distinct from 'string'
          or (e->>'at')::bigint + (e->>'drop')::bigint > char_length(baseline)
          or e - array['ms','kind','at','drop','text'] <> '{}'::jsonb then raise exception 'INVALID_JAVA_EDIT'; end if;
        pos := (e->>'at')::integer;
        removed := (e->>'drop')::integer;
        baseline := overlay(baseline placing e->>'text' from pos+1 for removed);
        if octet_length(baseline)>65536 then raise exception 'JAVA_CODE_TOO_LARGE'; end if;
      when 'copy' then
        if not textbook_private.java_integer(e->'count') or e - array['ms','kind','count'] <> '{}'::jsonb
          then raise exception 'INVALID_JAVA_HISTORY'; end if;
      when 'hint' then
        if not textbook_private.java_integer(e->'number') or e - array['ms','kind','number'] <> '{}'::jsonb
          then raise exception 'INVALID_JAVA_HISTORY'; end if;
      when 'run' then
        if jsonb_typeof(e->'input') is distinct from 'string' or octet_length(e->>'input')>65536
          or e - array['ms','kind','input'] <> '{}'::jsonb then raise exception 'INVALID_JAVA_HISTORY'; end if;
      when 'result' then
        if jsonb_typeof(e->'ok') is distinct from 'boolean' or jsonb_typeof(e->'output') is distinct from 'string'
          or (e ? 'checked' and jsonb_typeof(e->'checked') is distinct from 'boolean') or octet_length(e->>'output')>65536
          or e - array['ms','kind','ok','checked','output'] <> '{}'::jsonb then raise exception 'INVALID_JAVA_HISTORY'; end if;
      else raise exception 'INVALID_JAVA_HISTORY';
    end case;
  end loop;
  if baseline <> p_attempt->>'code' then raise exception 'JAVA_REPLAY_MISMATCH'; end if;
  insert into textbook_private.java_submissions(student_id,attempt_id,group_ids,lab,exercise,started,submitted,event_count,payload)
    values (caller,aid,groups,substr(task,3,1)::smallint,task,(p_attempt->>'started')::bigint,
            (p_attempt->>'submitted')::bigint,jsonb_array_length(history),p_attempt)
    on conflict do nothing returning attempt_id into accepted;
  if accepted is null then
    select s.payload into old_payload from textbook_private.java_submissions s where s.student_id=caller and s.attempt_id=aid;
    if old_payload is distinct from p_attempt then raise exception 'ATTEMPT_CONFLICT'; end if;
  end if;
  return aid;
end;
$$;

create or replace function textbook_private.check_java_reader(p_group uuid,p_student uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not textbook_private.is_administrator() or not textbook_private.owns_group(p_group) or not exists (
    select 1 from public.textbook_memberships where group_id=p_group and user_id=p_student
  ) then raise exception 'JOURNAL_ACCESS_DENIED'; end if;
end;
$$;

create or replace function textbook_private.java_list(p_group uuid,p_student uuid,p_lab integer,p_offset integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare entries jsonb;
begin
  perform textbook_private.check_java_reader(p_group,p_student);
  if p_lab is null or p_lab not in (1,2) or p_offset is null or p_offset<0 then raise exception 'INVALID_JOURNAL_FILTER'; end if;
  select coalesce(jsonb_agg(to_jsonb(items) order by items.received_at desc, items.id desc),'[]'::jsonb)
    into entries from (
      select attempt_id as id,exercise,started,submitted,received_at,event_count
      from textbook_private.java_submissions
      where student_id=p_student and lab=p_lab and p_group=any(group_ids)
      order by received_at desc, attempt_id desc limit 25 offset p_offset
    ) items;
  return entries;
end;
$$;

create or replace function textbook_private.java_detail(p_group uuid,p_student uuid,p_attempt uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare entry jsonb;
begin
  perform textbook_private.check_java_reader(p_group,p_student);
  select payload || jsonb_build_object('received_at', received_at) into entry from textbook_private.java_submissions
    where student_id=p_student and attempt_id=p_attempt and p_group=any(group_ids);
  if not found then raise exception 'JAVA_SUBMISSION_NOT_FOUND'; end if;
  return entry;
end;
$$;

create or replace function public.textbook_submit_java(p_attempt jsonb)
returns uuid language sql security invoker set search_path = '' as $$ select textbook_private.submit_java(p_attempt); $$;
create or replace function public.textbook_java_submissions(p_group uuid,p_student uuid,p_lab integer,p_offset integer default 0)
returns jsonb language sql stable security invoker set search_path = '' as $$ select textbook_private.java_list(p_group,p_student,p_lab,p_offset); $$;
create or replace function public.textbook_java_submission(p_group uuid,p_student uuid,p_attempt uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$ select textbook_private.java_detail(p_group,p_student,p_attempt); $$;

revoke all on function textbook_private.java_integer(jsonb), textbook_private.java_student_groups(),
  textbook_private.check_java_reader(uuid,uuid),
  textbook_private.submit_java(jsonb), textbook_private.java_list(uuid,uuid,integer,integer),
  textbook_private.java_detail(uuid,uuid,uuid), public.textbook_submit_java(jsonb),
  public.textbook_java_submissions(uuid,uuid,integer,integer), public.textbook_java_submission(uuid,uuid,uuid)
  from public, anon, authenticated;
grant execute on function textbook_private.submit_java(jsonb), textbook_private.java_list(uuid,uuid,integer,integer),
  textbook_private.java_detail(uuid,uuid,uuid), public.textbook_submit_java(jsonb),
  public.textbook_java_submissions(uuid,uuid,integer,integer), public.textbook_java_submission(uuid,uuid,uuid)
  to authenticated;
notify pgrst, 'reload schema';
commit;
