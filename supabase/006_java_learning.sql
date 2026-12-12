-- LR2. Apply after 001-005. Rows are scoped to a verified user and the
-- original group snapshot, including before code submission. No demo seeds.
begin;

create table if not exists textbook_private.java_learning_attempts (
  student_id uuid not null references auth.users(id) on delete cascade,
  attempt_id uuid not null,
  group_ids uuid[] not null,
  created_at timestamptz not null default clock_timestamp(),
  route jsonb,
  route_updated_at timestamptz,
  card jsonb,
  transfer_at timestamptz,
  delayed_at timestamptz,
  weekly_prompt text,
  weekly_price integer,
  primary key (student_id,attempt_id)
);
create table if not exists textbook_private.java_route_checks (
  student_id uuid not null,
  attempt_id uuid not null,
  event_id uuid not null,
  result jsonb not null,
  received_at timestamptz not null default clock_timestamp(),
  primary key (student_id,attempt_id,event_id),
  foreign key (student_id,attempt_id)
    references textbook_private.java_learning_attempts(student_id,attempt_id) on delete cascade
);
alter table textbook_private.java_learning_attempts enable row level security;
alter table textbook_private.java_route_checks enable row level security;
revoke all on table textbook_private.java_learning_attempts, textbook_private.java_route_checks
  from public, anon, authenticated;
create index if not exists java_learning_due
  on textbook_private.java_learning_attempts(student_id,transfer_at,attempt_id)
  where delayed_at is null and transfer_at is not null;
create index if not exists java_learning_routes
  on textbook_private.java_learning_attempts(student_id,route_updated_at desc)
  where route is not null;

-- Serialize exercise assignment for simultaneous first answer and submission.
create or replace function textbook_private.java_submission_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.exercise <> 'lr2-range' then
    perform pg_advisory_xact_lock(hashtextextended(new.student_id::text || new.attempt_id::text,0));
    if exists(select from textbook_private.java_learning_attempts
              where student_id=new.student_id and attempt_id=new.attempt_id)
    then raise exception using errcode='PT409', message='INVALID_LEARNING_EXERCISE'; end if;
  end if;
  return new;
end;
$$;
drop trigger if exists java_submission_guard on textbook_private.java_submissions;
create trigger java_submission_guard before insert on textbook_private.java_submissions
  for each row execute function textbook_private.java_submission_guard();

create or replace function textbook_private.java_attempt_row(aid uuid, groups uuid[], writable boolean)
returns textbook_private.java_learning_attempts language plpgsql set search_path = '' as $$
declare
  caller uuid := auth.uid();
  rec textbook_private.java_learning_attempts;
begin
  if aid is null then raise exception using errcode='PT400', message='INVALID_ATTEMPT'; end if;
  if writable then perform pg_advisory_xact_lock(hashtextextended(caller::text || aid::text,0)); end if;
  if exists(select from textbook_private.java_submissions
            where student_id=caller and attempt_id=aid and exercise <> 'lr2-range') then
    raise exception using errcode='PT400', message='INVALID_LEARNING_EXERCISE';
  end if;
  if writable then
    insert into textbook_private.java_learning_attempts (student_id,attempt_id,group_ids)
      values (caller,aid,groups) on conflict do nothing;
    select * into rec from textbook_private.java_learning_attempts
      where student_id=caller and attempt_id=aid for update;
  else
    select * into rec from textbook_private.java_learning_attempts
      where student_id=caller and attempt_id=aid;
  end if;
  if rec.student_id is not null and not (rec.group_ids && groups) then
    raise exception using errcode='PT403', message='CARD_UNAVAILABLE';
  end if;
  return rec;
end;
$$;

create or replace function textbook_private.java_adaptive(p_request jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  groups uuid[] := textbook_private.java_student_groups();
  aid uuid;
  action text := p_request->>'action';
  rec textbook_private.java_learning_attempts;
  r jsonb;
  bounds jsonb := p_request->'boundaries';
  answer jsonb := p_request->'includes_ten';
  eid uuid;
  passed boolean;
  outcome text := p_request->>'outcome';
  hour integer;
  details jsonb;
  observation jsonb;
  seen jsonb;
  stamp timestamptz;
begin
  if jsonb_typeof(p_request) is distinct from 'object' or octet_length(p_request::text)>65536
     or action is null or action not in ('mine','start','predict','practice') then
    raise exception using errcode='PT400', message='INVALID_ACTION';
  end if;
  aid := (p_request->>'attempt')::uuid;
  rec := textbook_private.java_attempt_row(aid,groups,action<>'mine');
  r := rec.route;
  if action='mine' then return r; end if;
  if action='start' then
    if bounds is null or bounds not in ('[10]'::jsonb,'[20]'::jsonb,'[10,20]'::jsonb,'[20,10]'::jsonb)
       or bounds::text like '%.%' then
      raise exception using errcode='PT400', message='INVALID_BOUNDARY';
    end if;
    if r is not null then return r; end if;
    if bounds='[20,10]'::jsonb then bounds:='[10,20]'::jsonb; end if;
    r := jsonb_build_object('id',aid,'source','lr2-range','skill','inclusive-integer-range',
      'rule_version',2,'followup','opening-hours','boundaries',bounds,'prediction',null,'hint_branch',null,
      'actual','OUT','expected','IN','status','offered','checks',0,'last_difficulty',null,
      'decision','practice','reason',null);
  elsif r is null then
    raise exception using errcode='PT404', message='ROUTE_NOT_FOUND';
  elsif action='predict' then
    if jsonb_typeof(answer) is distinct from 'boolean' then
      raise exception using errcode='PT400', message='INVALID_PREDICTION';
    end if;
    if not ((r->'boundaries') @> '[10]'::jsonb) then
      raise exception using errcode='PT400', message='PREDICTION_NOT_APPLICABLE';
    end if;
    if r->>'prediction' is not null then
      if r->'prediction' <> answer then
        raise exception using errcode='PT409', message='PREDICTION_CONFLICT';
      end if;
      return r;
    end if;
    if r->>'decision'<>'practice' then raise exception using errcode='PT409', message='ROUTE_CHANGED'; end if;
    r := r || jsonb_build_object('prediction',answer,'hint_branch',case when answer::boolean then 'code' else 'interval' end);
  else
    eid := (p_request->>'event')::uuid;
    if eid is null or jsonb_typeof(p_request->'passed') is distinct from 'boolean' then
      raise exception using errcode='PT400',message='INVALID_RESULT';
    end if;
    passed := (p_request->>'passed')::boolean;
    if outcome is not null then
      if (passed and outcome<>'passed') or (not passed and outcome not in ('compile_error','wrong_output')) then
        raise exception using errcode='PT400',message='INVALID_OUTCOME';
      end if;
      details := jsonb_build_object('outcome',outcome);
      if p_request ? 'hour' then
        if outcome <> 'wrong_output' or not textbook_private.java_integer(p_request->'hour')
           or (p_request->>'hour')::bigint>23 then
          raise exception using errcode='PT400',message='INVALID_HOUR';
        end if;
        hour := (p_request->>'hour')::integer;
        details := details || jsonb_build_object('hour',hour,'expected',case when hour between 8 and 17 then 'OPEN' else 'CLOSED' end);
        if p_request->>'actual' in ('OPEN','CLOSED') then
          details := details || jsonb_build_object('actual',p_request->>'actual');
        end if;
      end if;
    end if;
    -- The optional client UI message and source text are not part of this observation.
    observation := jsonb_build_object('passed',passed,'details',details);
    select result into seen from textbook_private.java_route_checks
      where student_id=caller and attempt_id=aid and event_id=eid;
    if found then
      if seen <> observation then raise exception using errcode='PT409',message='RESULT_CONFLICT'; end if;
      return r;
    end if;
    if r->>'decision'<>'practice' then raise exception using errcode='PT409', message='ROUTE_CHANGED'; end if;
    if (r->'boundaries') @> '[10]'::jsonb and r->>'prediction' is null then
      raise exception using errcode='PT409',message='PREDICTION_REQUIRED';
    end if;
    if r->>'status'='passed' then return r; end if;
    insert into textbook_private.java_route_checks(student_id,attempt_id,event_id,result)
      values(caller,aid,eid,observation);
    r := r || jsonb_build_object('status',case when passed then 'passed' else 'retry' end,'checks',(r->>'checks')::integer+1);
    if not passed then r := r || jsonb_build_object('last_difficulty',details); end if;
  end if;
  stamp := clock_timestamp();
  r := r || jsonb_build_object('updated_at',stamp);
  update textbook_private.java_learning_attempts set route=r, route_updated_at=stamp
    where student_id=caller and attempt_id=aid;
  return r;
exception when invalid_text_representation then raise exception using errcode='PT400',message='INVALID_REQUEST';
end;
$$;
-- ISO dates for the original JS client. A week is 168 elapsed hours, even
-- across a daylight saving transition in the PostgreSQL session timezone.
create or replace function textbook_private.java_iso(t timestamptz)
returns text language sql stable strict set search_path = '' as $$
  select to_char(t at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"');
$$;

create or replace function textbook_private.java_present(a textbook_private.java_learning_attempts, at_time timestamptz)
returns jsonb language sql stable set search_path = '' as $$
  select a.card || jsonb_build_object(
    'delayed_due_at', textbook_private.java_iso(a.transfer_at+interval '168 hours'),
    'delayed_status', case when a.transfer_at is null then 'unavailable'
                           when a.delayed_at is not null then 'completed'
                           when a.transfer_at+interval '168 hours'<=at_time then 'ready' else 'waiting' end,
    'delayed_prompt', case when a.delayed_at is not null or a.transfer_at+interval '168 hours'<=at_time
                           then a.weekly_prompt end);
$$;

create or replace function textbook_private.java_learning_student(p_request jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  groups uuid[] := textbook_private.java_student_groups();
  action text := p_request->>'action';
  stamp timestamptz := clock_timestamp();
  aid uuid;
  rec textbook_private.java_learning_attempts;
  c jsonb;
  task jsonb;
  next_due timestamptz;
  field_name text;
  answer text;
  correct text;
  digest bytea;
  activity text;
  lo integer;
  hi integer;
  discount integer;
  amount integer;
  clarity text := p_request->>'clarity';
  ease text := p_request->>'ease';
  pace text;
  barrier text;
begin
  if jsonb_typeof(p_request) is distinct from 'object' or octet_length(p_request::text)>8192 or action is null then
    raise exception using errcode='PT400', message='INVALID_ACTION';
  end if;
  if action='weekly_notice' then
    select jsonb_build_object('id',a.attempt_id,'weekly_example',false) into task
      from textbook_private.java_learning_attempts a
      where a.student_id=caller and a.group_ids && groups and a.delayed_at is null
        and a.transfer_at<=stamp-interval '168 hours'
      order by a.transfer_at,a.attempt_id limit 1;
    select min(a.transfer_at)+interval '168 hours' into next_due
      from textbook_private.java_learning_attempts a
      where a.student_id=caller and a.group_ids && groups and a.delayed_at is null
        and a.transfer_at>stamp-interval '168 hours';
    return jsonb_build_object('task',task,'next_check_in_ms',
        case when next_due is not null then greatest(1,round(extract(epoch from next_due-stamp)*1000)) end);
  elsif action='weekly_list' then
    return (select coalesce(jsonb_agg(textbook_private.java_present(a,stamp) order by a.created_at,a.attempt_id),'[]'::jsonb)
            from textbook_private.java_learning_attempts a
            where a.student_id=caller and a.group_ids && groups and a.transfer_at is not null);
  elsif action not in ('mine','assess','recheck','stretch','feedback','delayed') then
    raise exception using errcode='PT400', message='INVALID_ACTION';
  end if;
  aid := (p_request->>'attempt')::uuid;
  rec := textbook_private.java_attempt_row(aid,groups,action<>'mine');
  stamp := clock_timestamp();
  if action='mine' then return textbook_private.java_present(rec,stamp); end if;
  c := coalesce(rec.card,jsonb_build_object('id',aid,'transfer',null,'transfer_correct',null,'transfer_at',null,
       'recheck',null,'recheck_correct',null,'stretch',null,'stretch_correct',null,'clarity',null,
       'ease',null,'pace',null,'barrier',null,'demo_example',null,'weekly_example',false,
       'delayed_answer',null,'delayed_at',null,'delayed_correct',null));
  if action in ('assess','recheck','stretch') then
    if action <> 'assess' and rec.transfer_at is null then
      raise exception using errcode='PT409', message='TRANSFER_REQUIRED';
    end if;
    field_name := case when action='assess' then 'transfer' else action end;
    answer := p_request->>field_name;
    correct := case action when 'assess' then 'outside' when 'recheck' then 'inside' else 'minus1-and-5' end;
    if answer is null or (action='stretch' and answer not in ('minus1-and-5','zero-and-5','minus1-and-4'))
       or (action<>'stretch' and answer not in ('outside','inside','unsure')) then
      raise exception using errcode='PT400',message='INVALID_ANSWER';
    end if;
    if c->>field_name is not null then
      if c->>field_name <> answer then
        raise exception using errcode='PT409',message='ANSWER_ALREADY_SAVED';
      end if;
      return textbook_private.java_present(rec,stamp);
    end if;
    if action='assess' then
      -- Freeze the exact problem and rubric once. Same deterministic v1
      -- variant as the local stand, without the stand's seeded examples.
      digest := sha256(convert_to('lr2-weekly-v1:'||aid::text,'UTF8'));
      activity := (array['Прокат велосипеда','Аренда шкафчика','Прокат коньков'])[1+get_byte(digest,0)%3];
      lo := 1+get_byte(digest,1)%4;
      hi := lo+2+get_byte(digest,2)%5;
      discount := 50+5*(get_byte(digest,3)%11);
      rec.weekly_price := discount+5*(3+get_byte(digest,4)%15);
      rec.weekly_prompt := format('%s. Если длительность заказа в часах удовлетворяет условию %s ≤ h < %s, заказ стоит %s ₽, иначе — %s ₽. Сколько рублей стоит заказ ровно на %s ч?',
         activity,lo,hi,discount,rec.weekly_price,hi);
      rec.transfer_at := stamp;
      c := c || jsonb_build_object('transfer_at',textbook_private.java_iso(stamp));
    end if;
    c := c || jsonb_build_object(field_name,answer,field_name||'_correct',answer=correct);
  elsif action='delayed' then
    if rec.transfer_at is null or rec.transfer_at+interval '168 hours'>stamp then
      raise exception using errcode='PT409',message='WEEKLY_NOT_DUE';
    end if;
    if not textbook_private.java_integer(p_request->'delayed_answer')
       or (p_request->>'delayed_answer')::bigint > 999999 then
      raise exception using errcode='PT400',message='INVALID_ANSWER';
    end if;
    amount := (p_request->>'delayed_answer')::integer;
    if rec.delayed_at is not null then
      if (c->>'delayed_answer')::integer <> amount then
        raise exception using errcode='PT409',message='ANSWER_ALREADY_SAVED';
      end if;
      return textbook_private.java_present(rec,stamp);
    end if;
    rec.delayed_at := stamp;
    c := c || jsonb_build_object('delayed_answer',amount,'delayed_at',textbook_private.java_iso(stamp),
                                  'delayed_correct',amount=rec.weekly_price);
  else
    pace := nullif(case when p_request ? 'pace' then p_request->>'pace' else c->>'pace' end,'');
    barrier := nullif(case when p_request ? 'barrier' then p_request->>'barrier' else c->>'barrier' end,'');
    if clarity is null or clarity not in ('clear','unsure','lost') or ease is null or ease not in ('easy','hard','unknown')
       or pace not in ('support','fits','challenge') or barrier not in ('navigation','editor','mobile','other') then
      raise exception using errcode='PT400',message='INVALID_FEEDBACK';
    end if;
    c := c || jsonb_build_object('clarity',clarity,'ease',ease,'pace',pace,
                                'barrier',case when ease='hard' then barrier end);
  end if;
  update textbook_private.java_learning_attempts
    set card=c, transfer_at=rec.transfer_at, delayed_at=rec.delayed_at,
        weekly_prompt=rec.weekly_prompt, weekly_price=rec.weekly_price
    where student_id=caller and attempt_id=aid;
  rec.card := c;
  return textbook_private.java_present(rec,stamp);
exception when invalid_text_representation then raise exception using errcode='PT400',message='INVALID_REQUEST';
end;
$$;
create or replace function textbook_private.java_teacher_route(a textbook_private.java_learning_attempts,p_group uuid)
returns jsonb language sql stable set search_path = '' as $$
  select a.route || jsonb_build_object('demo_example',null,'submitted',exists(
    select 1 from textbook_private.java_submissions s where s.student_id=a.student_id
      and s.attempt_id=a.attempt_id and s.exercise='lr2-range' and p_group=any(s.group_ids)));
$$;

create or replace function textbook_private.java_routes(p_group uuid,p_student uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform textbook_private.check_java_reader(p_group,p_student);
  return (select coalesce(jsonb_agg(textbook_private.java_teacher_route(a,p_group)
                                    order by a.route_updated_at desc,a.attempt_id),'[]'::jsonb)
          from textbook_private.java_learning_attempts a
          where a.student_id=p_student and p_group=any(a.group_ids) and a.route is not null);
end;
$$;

create or replace function textbook_private.java_route_decision(
  p_group uuid,p_student uuid,p_route uuid,p_decision text,p_reason text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  rec textbook_private.java_learning_attempts;
  reason text := regexp_replace(p_reason,'^[[:space:]]+|[[:space:]]+$','','g');
  stamp timestamptz;
begin
  perform textbook_private.check_java_reader(p_group,p_student);
  if p_decision is null or p_decision not in ('practice','retry_original','continue')
     or reason is null or char_length(reason) not between 1 and 500 then
    raise exception using errcode='PT400',message='INVALID_DECISION';
  end if;
  select * into rec from textbook_private.java_learning_attempts a
    where a.student_id=p_student and a.attempt_id=p_route and p_group=any(a.group_ids)
      and a.route is not null for update;
  if not found then raise exception using errcode='PT404',message='ROUTE_NOT_FOUND'; end if;
  if rec.route->>'decision' is distinct from p_decision or rec.route->>'reason' is distinct from reason then
    stamp := clock_timestamp();
    update textbook_private.java_learning_attempts
      set route=rec.route || jsonb_build_object('decision',p_decision,'reason',reason,'updated_at',stamp),
          route_updated_at=stamp
      where student_id=p_student and attempt_id=p_route returning * into rec;
  end if;
  return textbook_private.java_teacher_route(rec,p_group);
end;
$$;

create or replace function textbook_private.java_learning(p_group uuid,p_student uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if p_student is not null then
    perform textbook_private.check_java_reader(p_group,p_student);
  elsif not textbook_private.is_administrator() or not textbook_private.owns_group(p_group) then
    raise exception using errcode='PT403',message='JOURNAL_ACCESS_DENIED';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'student_id',p.user_id,'name',p.full_name,'observations',(
        select coalesce(jsonb_agg(textbook_private.java_present(a,statement_timestamp())
                                order by a.created_at,a.attempt_id),'[]'::jsonb)
        from textbook_private.java_learning_attempts a
        where a.student_id=p.user_id and p_group=any(a.group_ids) and a.card is not null
      )) order by p.full_name,p.user_id),'[]'::jsonb)
    from public.textbook_memberships m join public.textbook_profiles p on p.user_id=m.user_id
    where m.group_id=p_group and (p_student is null or m.user_id=p_student)
  );
end;
$$;

create or replace function public.textbook_java_adaptive(p_request jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
  select textbook_private.java_adaptive(p_request);
$$;
create or replace function public.textbook_java_learning_student(p_request jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
  select textbook_private.java_learning_student(p_request);
$$;
create or replace function public.textbook_java_routes(p_group uuid,p_student uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select textbook_private.java_routes(p_group,p_student);
$$;
create or replace function public.textbook_java_route_decision(
  p_group uuid,p_student uuid,p_route uuid,p_decision text,p_reason text)
returns jsonb language sql security invoker set search_path = '' as $$
  select textbook_private.java_route_decision(p_group,p_student,p_route,p_decision,p_reason);
$$;
create or replace function public.textbook_java_learning(p_group uuid,p_student uuid default null)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select textbook_private.java_learning(p_group,p_student);
$$;

revoke all on function textbook_private.java_submission_guard(),
  textbook_private.java_attempt_row(uuid,uuid[],boolean),textbook_private.java_iso(timestamptz),
  textbook_private.java_present(textbook_private.java_learning_attempts,timestamptz),
  textbook_private.java_teacher_route(textbook_private.java_learning_attempts,uuid),
  textbook_private.java_adaptive(jsonb),textbook_private.java_learning_student(jsonb),
  textbook_private.java_routes(uuid,uuid),textbook_private.java_route_decision(uuid,uuid,uuid,text,text),
  textbook_private.java_learning(uuid,uuid),public.textbook_java_adaptive(jsonb),
  public.textbook_java_learning_student(jsonb),public.textbook_java_routes(uuid,uuid),
  public.textbook_java_route_decision(uuid,uuid,uuid,text,text),public.textbook_java_learning(uuid,uuid)
  from public, anon, authenticated;
grant execute on function
  textbook_private.java_adaptive(jsonb),textbook_private.java_learning_student(jsonb),
  textbook_private.java_routes(uuid,uuid),textbook_private.java_route_decision(uuid,uuid,uuid,text,text),
  textbook_private.java_learning(uuid,uuid),public.textbook_java_adaptive(jsonb),
  public.textbook_java_learning_student(jsonb),public.textbook_java_routes(uuid,uuid),
  public.textbook_java_route_decision(uuid,uuid,uuid,text,text),public.textbook_java_learning(uuid,uuid)
  to authenticated;
notify pgrst, 'reload schema';
commit;
