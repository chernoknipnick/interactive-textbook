-- For an empty temporary PostgreSQL cluster only. Requires 001-004, auth fixtures and 007_java_exam.sql.
begin;
do $$
declare
  owner uuid:=gen_random_uuid(); student uuid:=gen_random_uuid();
  other uuid:=gen_random_uuid(); dummy uuid:=gen_random_uuid();
  stamp bigint:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  room jsonb; glance jsonb; queued jsonb; journal jsonb; waiting jsonb; n bigint;
begin
  assert not exists(select from textbook_private.java_students), 'Use a fresh disposable database';
  assert not has_function_privilege('authenticated','public.java_exam_poll(uuid,uuid,text)','execute');
  assert not has_function_privilege('anon','public.java_exam_poll(uuid,uuid,text)','execute');
  assert has_function_privilege('service_role','public.java_exam_poll(uuid,uuid,text)','execute');
  insert into auth.users(id,email_confirmed_at) values
    (owner,now()),(student,now()),(other,now()),(dummy,now());
  insert into public.textbook_administrators(user_id) values(owner);
  assert public.java_exam_poll(owner,owner,'/desk') is null;
  assert (public.java_exam_read(owner,owner,false)->>'admin')::boolean is false;
  update auth.users set email='owner@example.test' where id=owner;
  assert (public.java_exam_read(owner,owner,false)->>'admin')::boolean;
  assert public.java_exam_poll(student,owner,'/desk') is null;
  assert public.java_exam_poll(student,student,'/pending') is null;
  assert public.java_exam_poll(owner,student,'/state') is null;
  assert public.java_exam_poll(owner,owner,'/unknown') is null;
  room:=jsonb_build_object('schedules',jsonb_build_array(
    jsonb_build_object('group','B','closedAt',stamp-2000),
    jsonb_build_object('group','A','closedAt',null)));
  update textbook_private.java_room set state=room;
  insert into textbook_private.java_students(student,state)
    values (student,jsonb_build_object('login','first','group','A','approved',true,'attempt',
      jsonb_build_object('id',1,'ticket',1,'examGroup','A','started',stamp-10000,'deadline',stamp-3000,
        'answers',jsonb_build_array('SECRET',E' \t\n',U&'\00a0'),
        'history',jsonb_build_array(jsonb_build_object('answers','SECRET')),
        'finished',null,'manual',null,'auto',null))),
      (other,jsonb_build_object('login','next','group','B','approved',true,'attempt',
      jsonb_build_object('id',2,'ticket',2,'examGroup','B','started',stamp-10000,'deadline',stamp+3000,
        'answers',jsonb_build_array('SECRET','yes','ok'),'history','[]'::jsonb,
        'finished',null,'manual',null,'auto',null))),
      (dummy,'{"login":"waiting","attempt":null}'::jsonb);

  glance:=public.java_exam_poll(owner,owner,'/desk');
  assert glance->>'projection'='/desk';
  assert jsonb_array_length(glance->'rows')=3;
  assert glance::text not like '%SECRET%' and glance::text not like '%"answers"%';
  select value#>'{state,attempt}' into strict waiting from jsonb_array_elements(glance->'rows')
    where value#>>'{state,login}'='first';
  assert (waiting->>'filled')::int=1 and (waiting->>'swaps')::int=1;
  assert (waiting->>'expired')::boolean and (waiting->>'finished')::bigint=stamp-3000;
  queued:=public.java_exam_poll(owner,owner,'/pending');
  assert jsonb_array_length(queued->'rows')=1 and queued#>>'{rows,0,state,attempt,id}'='1';
  journal:=public.java_exam_poll(owner,owner,'/state');
  assert jsonb_array_length(journal->'rows')=2;
  select count(*) into n from textbook_private.java_students
    where version=1 and (state#>>'{attempt,forced}')::boolean and (state#>>'{attempt,finished}')::bigint=stamp-2000;
  assert n=1;
  assert (select sum(version) from textbook_private.java_students)=2;
  update textbook_private.java_students set state=jsonb_set(state,'{attempt,manual}','{"comment":"SECRET"}')
    where state->>'login'='first';
  queued:=public.java_exam_poll(owner,owner,'/pending');
  assert queued#>>'{rows,0,state,attempt,id}'='2';
  update textbook_private.java_students set state=jsonb_set(state,'{attempt,auto}','{"points":[1,2,3],"reasons":["SECRET"]}')
    where state->>'login'='next';
  assert public.java_exam_poll(owner,owner,'/pending')->'rows'='[]'::jsonb;
  assert public.java_exam_poll(owner,owner,'/desk')::text not like '%SECRET%';
  delete from public.textbook_administrators where user_id=owner;
  assert public.java_exam_poll(owner,owner,'/state') is null;
end $$;
rollback;
