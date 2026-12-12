import test from "node:test";
import assert from "node:assert/strict";
import {exchange,processRequest} from "./gateway.mjs";

const key={theory:"staff-only theory",expected:"staff-only output",why:"staff-only logic",checks:"private tests"};
const materials={
  tickets:{1:{id:1,title:"T1",theory:"explain",task:"solve",java:"int i=0;",key}},
  starters:{1:"public class Main {}"},keys:{1:key}
};
const result={points:[2,3,5],reasons:["ok","ok","ok"],passed:4,total:4,mark:2};
const answers=["essay","answer","public class Main {}"];

// Model role-filtered reads plus optimistic, all-or-none room and account writes.
function fixture(){
  const db={room:{schedules:[]},version:0,rows:["one","two"].map(student=>({
    student,version:0,state:{login:student,group:"ИС-21",attempt:null,approved:false}
  }))};
  const writes=[];
  function snapshot(actor){
    const admin=actor==="teacher";
    return structuredClone({...db,admin,rows:db.rows.filter(r=>admin || r.student===actor)});
  }
  function write(patch){
    const {room_version,updated_room,patches}=patch;
    writes.push(structuredClone(patch));
    if(room_version!==db.version) return false;
    const pairs=patches.map(p=>[p,db.rows.find(row=>row.student===p.student)]);
    if(pairs.some(([p,row])=>!row || p.version!==row.version)) return false;
    if(updated_room!==null){ db.room=structuredClone(updated_room);db.version++; }
    for(const [p,row] of pairs){row.version++;row.state=structuredClone(p.state);}
    return true;
  }
  function call(actor,path,body,commit=write){
    return exchange({method:body===undefined?"GET":"POST",path,body,
      read:()=>snapshot(actor),write:commit,materials});
  }
  async function open(){
    const now=Date.now();
    await call("teacher","/schedule",{group:"ИС-21",startsAt:now-60000,endsAt:now+60000});
    for(const r of db.rows)
      await call("teacher","/group",{login:r.student,previous:"ИС-21",group:"ИС-21"});
    await call("teacher","/launch",{group:"ИС-21"});
  }
  return {db,snapshot,write,writes,call,open};
}

test("Roles, admission, student state and teacher-only keys",async()=>{
  const {call,open,writes}=fixture();
  await assert.rejects(call("unknown","/eligibility"),{status:403});
  assert.equal((await call("one","/eligibility")).admitted,false);
  assert.equal((await call("teacher","/eligibility")).admin,true);
  await assert.rejects(call("one","/start",{ack:true,admin:true,approved:true}),{status:403});
  for(const path of ["/pending","/desk"]) await assert.rejects(call("one",path),{status:403});
  for(const path of ["/group","/admission","/auto","/grade","/launch","/finish","/schedule","/extend"])
    await assert.rejects(call("one",path,{admin:true}),{status:403});
  assert.equal(writes.length,0);
  await open();
  const who=await call("one","/eligibility");
  assert.equal(who.opened,true);
  assert.equal(who.admitted,true);
  const student=await call("one","/start",{ack:true});
  assert.equal(student.starter,materials.starters[1]);
  assert.equal(student.ticket.key,undefined);
  assert.deepEqual(writes.at(-1).patches.map(p=>p.student),["one"]);
  const id=student.id;
  assert.equal((await call("two","/state")).attempt,null);
  await assert.rejects(call("two","/open",{id}),{status:404});
  assert.equal((await call("teacher","/pending")).job,null);
  await assert.rejects(call("teacher","/auto",{id,auto:result}),{status:409});
  await call("one","/submit",{id,rev:0,answers});
  assert.equal((await call("one","/eligibility")).closed,true);
  const job=(await call("teacher","/pending")).job;
  assert.deepEqual(job,{id,ticket:1,answers,key,starter:materials.starters[1]});
  const review=(await call("teacher","/state")).attempts[0];
  assert.deepEqual(review.key,{theory:key.theory,expected:key.expected,why:key.why});
  assert.equal(JSON.stringify(await call("teacher","/desk")).includes("staff-only"),false);
  for(const payload of [{...result,points:[3,3,4]},{...result,passed:5},{...result,reasons:["x"]}])
    await assert.rejects(call("teacher","/auto",{id,auto:payload}),{status:400});
  await call("teacher","/auto",{id,auto:result});
  assert.equal((await call("teacher","/pending")).job,null);
  await call("teacher","/auto",{id,auto:{error:"late result"}});
  assert.equal((await call("teacher","/state")).attempts[0].auto.mark,5);
  await call("teacher","/grade",{id,rev:0,points:[2,2,4],comment:"private feedback"});
  const saved=(await call("one","/state")).attempt;
  assert.deepEqual(saved.answers,answers);
  for(const field of ["auto","key","manual","history","reviewReasons","observer","starter"])
    assert.equal(field in saved,false);
  assert.equal(saved.ticket.key,undefined);
});

test("Conflicting draft races re-check revision, ownership and room closure",async()=>{
  const {call,open,db,write,writes}=fixture();
  await open();
  let attempts=0;
  const a=await call("one","/start",{ack:true},patch=>{
    if(!attempts++){db.version++;return false;}
    return write(patch);
  });
  assert.equal(attempts,2);
  assert.equal(a.id,db.rows[0].state.attempt.id);
  const save={id:a.id,rev:0,answers};
  await assert.rejects(call("one","/save",save,async patch=>{
    await call("one","/save",{...save,answers:["other","",""]});
    return write(patch);
  }),{status:409});
  assert.deepEqual(db.rows[0].state.attempt.answers,["other","",""]);
  let retries=0;
  await assert.rejects(call("one","/save",{...save,rev:1},()=>{retries++;return false;}),{status:409});
  assert.equal(retries,5);
  await assert.rejects(call("one","/save",{...save,rev:1},async patch=>{
    const {group,openedAt}=db.room.schedules[0];
    await call("teacher","/finish",{group,openedAt});
    return write(patch);
  }),{status:409});
  assert.equal(writes.at(-1).room_version,db.version-1);
  const done=(await call("one","/state")).attempt;
  assert.equal(done.forced,true);
  assert.deepEqual(done.answers,["other","",""]);
  assert.equal((await call("teacher","/pending")).job.id,a.id);
});

test("Window end blocks new tickets, deadline persists on next read, grading retries are isolated",async()=>{
  const {call,open,db,snapshot}=fixture();
  await open();
  const a=await call("one","/start",{ack:true});
  await call("one","/save",{id:a.id,rev:0,answers});
  const time=db.room.schedules[0].endsAt;
  const eligibility=processRequest(snapshot("one"),"GET","/eligibility",{},time,materials);
  assert.equal(eligibility.inProgress,true);
  assert.equal(eligibility.closed,false);
  assert.throws(()=>processRequest(snapshot("two"),"POST","/start",{ack:true},time,materials),{status:409});
  db.rows[0].state.attempt.deadline=Date.now()-1;
  const job=(await call("teacher","/pending")).job;
  assert.equal(job.id,a.id);
  assert.equal(db.rows[0].state.attempt.expired,true);
  assert.equal(db.rows[0].state.attempt.finished,db.rows[0].state.attempt.deadline);
  assert.deepEqual(job.answers,answers);
  await call("teacher","/auto",{id:a.id,auto:{error:"secret internal diagnostic"}});
  assert.equal((await call("teacher","/pending")).job,null);
  assert.equal((await call("teacher","/state")).attempts[0].auto.error.includes("secret"),false);
  await call("teacher","/grade",{id:a.id,rev:0,retry:true});
  assert.equal((await call("teacher","/pending")).job.id,a.id);
  await call("teacher","/grade",{id:a.id,rev:1,points:[1,3,4],override:3});
  await call("teacher","/auto",{id:a.id,auto:result});
  const graded=(await call("teacher","/state")).attempts[0];
  assert.equal(graded.manual.mark,3);
  assert.equal(graded.auto,null);
  assert.equal((await call("teacher","/pending")).job,null);
});

test("Admin read projections match the full snapshot without rewriting reduced rows",async()=>{
  const {call,open,db,snapshot}=fixture();
  await open();
  const {id}=await call("one","/start",{ack:true});
  await call("one","/submit",{id,rev:0,answers});
  const second=await call("two","/start",{ack:true});
  await call("two","/save",{id:second.id,rev:0,answers:["a"," \t ","\u00a0"]});
  const now=Date.now();
  const projected=(path,rows,opts={})=>exchange({
    method:"GET",path,materials,read:()=>structuredClone({admin:true,projection:path,now,room:db.room,rows}),
    write:()=>assert.fail("Read-only projections must never be written back"),...opts
  });
  const full=path=>processRequest(snapshot("teacher"),"GET",path,{},now,materials);
  const journal=[{state:db.rows[0].state}];
  const job=[{state:{attempt:{id,finished:db.rows[0].state.attempt.finished,ticket:1,answers}}}];
  assert.deepEqual(await projected("/state",journal),full("/state"));
  assert.deepEqual(await projected("/pending",job),full("/pending"));
  assert.deepEqual(await projected("/pending",[]),{job:null});
  await call("teacher","/auto",{id,auto:{...result,points:[2,3,1],passed:1}});
  const rows=db.rows.map(({state})=>{
    const {login,group,approved}=state;
    const {id,ticket,examGroup,started,finished,deadline,lastSave}=state.attempt;
    return {state:{login,group,approved,attempt:{
      id,ticket,examGroup,started,finished,deadline,lastSave,swaps:0,filled:finished?3:1,
      manual:false,auto:finished?{points:[2,3,1],passed:1,total:4,error:false}:null
    }}};
  });
  assert.deepEqual(await projected("/desk",rows),full("/desk"));
  await assert.rejects(projected("/desk",rows,{method:"POST"}),{status:403});
  await assert.rejects(projected("/desk",rows,{path:"/state"}),{status:403});
  await assert.rejects(projected("/desk",rows,{read:()=>({admin:false,projection:"/desk",now,rows})}),{status:403});
});

test("Retry never stores the form's default zeros, even if a second click races the first",async()=>{
  const {call,open,write,db}=fixture();
  await open();
  const {id}=await call("one","/start",{ack:true});
  await call("one","/submit",{id,rev:0,answers});
  const retry={id,rev:0,retry:true,points:[0,0,0],comment:""};
  await assert.rejects(call("teacher","/grade",retry),{status:409});
  await call("teacher","/auto",{id,auto:{error:"unavailable"}});
  let first=true;
  await assert.rejects(call("teacher","/grade",retry,async patch=>{
    if(first){ first=false; await call("teacher","/grade",retry); }
    return write(patch);
  }),{status:409});
  const a=db.rows[0].state.attempt;
  assert.equal(a.gradeRev,1);
  assert.equal(a.manual,null);
  assert.equal(a.auto,null);
  assert.equal((await call("teacher","/pending")).job.id,id);
  await assert.rejects(call("teacher","/grade",{...retry,rev:1}),{status:409});
  await call("teacher","/auto",{id,auto:{error:"failed again"}});
  await call("teacher","/grade",{id,rev:1,points:[2,3,5],override:4});
  await assert.rejects(call("teacher","/grade",{...retry,rev:2}),{status:409});
  const saved=(await call("teacher","/state")).attempts[0];
  assert.equal(saved.manual.mark,4);
  assert.equal(saved.gradeRev,2);
  assert.equal((await call("teacher","/pending")).job,null);
});

test("Lost save and submit responses do not duplicate revisions or a finished attempt",async()=>{
  const {call,open,writes}=fixture();
  await open();
  const {id}=await call("one","/start",{ack:true});
  assert.equal((await call("one","/eligibility")).completed,false);
  const payload={id,answers,rev:0};
  const saved=await call("one","/save",payload);
  const before=writes.length;
  assert.equal((await call("one","/save",payload)).rev,saved.rev);
  assert.equal(writes.length,before);
  await assert.rejects(call("one","/save",{...payload,rev:saved.rev+1}),{status:409});
  const updated={id,rev:saved.rev,answers:["edited",...answers.slice(1)]};
  const done=await call("one","/submit",updated);
  const repeat=await call("one","/submit",updated);
  assert.equal(done.finished,repeat.finished);
  assert.equal(writes.length,before+1);
  assert.equal((await call("one","/eligibility")).completed,true);
  assert.equal((await call("two","/eligibility")).completed,false);
});

test("A ticket issued during group closure is included in the retried close",async()=>{
  const {call,open,write,db}=fixture();
  await open();
  const {group,openedAt}=db.room.schedules[0];
  let tries=0;
  const closed=await call("teacher","/finish",{group,openedAt},async patch=>{
    if(!tries++) await call("one","/start",{ack:true});
    return write(patch);
  });
  assert.equal(tries,2);
  assert.equal(closed.students.find(s=>s.login==="one").forced,true);
  assert.equal(db.rows[0].state.attempt.finished,db.room.schedules[0].closedAt);
  assert.equal(db.rows[1].state.attempt,null);
  assert.equal((await call("one","/eligibility")).completed,true);
  assert.equal((await call("two","/eligibility")).completed,false);
  await assert.rejects(call("two","/start",{ack:true}),{status:409});
});

function review(db,group,roster){
  const {startsAt,endsAt}=db.room.schedules.find(s=>s.group===group);
  return {group,startsAt,endsAt,roster};
}

test("One admission write covers 25 checked and unchecked rows and preserves the desk projection",async()=>{
  const {db,call,writes}=fixture(),group="ИС-21";
  db.rows=Array.from({length:25},(_,i)=>({
    student:"demo"+i,version:i,state:{login:"demo"+i,group,approved:i%3===0,attempt:null}
  }));
  const now=Date.now();
  await call("teacher","/schedule",{group,startsAt:now+60000,endsAt:now+600000});
  const roster=db.rows.map(({state:{login,approved}},i)=>({login,approved,allow:i%2===0})).reverse();
  const before=writes.length;
  const desk=await call("teacher","/admission",review(db,group,roster));
  assert.equal(writes.length,before+1);
  assert.equal(writes.at(-1).patches.length,25);
  assert.equal(writes.at(-1).updated_room.schedules[0].admissionReviewed,true);
  assert.equal(desk.students.length,25);
  assert.equal(desk.students.filter(s=>s.approved).length,13);
  assert.ok(db.rows.every(({state,version},i)=>state.approved===(i%2===0) && version===i+1));
  assert.equal((await call("demo0","/eligibility")).admitted,true);
  assert.equal((await call("demo1","/eligibility")).admitted,false);
  const read=()=>structuredClone({admin:true,projection:"/desk",now:desk.now,room:db.room,
    rows:db.rows.map(({state})=>({state}))});
  assert.deepEqual(await exchange({method:"GET",path:"/desk",materials,read,
    write:()=>assert.fail("Reading a projection should never write")}),desk);
  await assert.rejects(call("teacher","/admission",review(db,group,roster)),{status:409});
  assert.equal(writes.length,before+1);
});

test("An empty admission list cannot mark an unregistered group as reviewed",async()=>{
  const {db,call,writes}=fixture(),group="ИС-21";
  db.rows=[];
  await call("teacher","/schedule",{group,startsAt:Date.now(),endsAt:Date.now()+60000});
  const before=writes.length;
  await assert.rejects(call("teacher","/admission",review(db,group,[])),{status:400});
  assert.equal(writes.length,before);
  assert.equal((await call("teacher","/desk")).schedules[0].admissionReviewed,undefined);
});

test("A ticket issued to an unchanged checkbox defeats the entire concurrent admission write",async()=>{
  const {db,call,open,write}=fixture(),group="ИС-21";
  await open();
  const roster=[{login:"one",approved:true,allow:true},{login:"two",approved:true,allow:false}];
  let tries=0;
  await assert.rejects(call("teacher","/admission",review(db,group,roster),async patch=>{
    tries++;
    assert.deepEqual(patch.patches.map(p=>p.student),["one","two"]);
    await call("one","/start",{ack:true});
    return write(patch);
  }),{status:409});
  assert.equal(tries,1);
  assert.ok(db.rows[0].state.attempt.id);
  assert.equal(db.rows[1].state.approved,true);
  assert.equal(db.room.schedules[0].admissionReviewed,undefined);
  db.rows[0].state.attempt.deadline=Date.now()-1;
  const started=structuredClone(db.rows[0]);
  await call("teacher","/admission",review(db,group,[roster[1]]),patch=>{
    assert.deepEqual(patch.patches.map(p=>p.student),["two"]);
    return write(patch);
  });
  assert.deepEqual(db.rows[0],started);
  assert.equal(db.rows[1].state.approved,false);
});

test("Moving an existing student into a reviewed group or changing a checkbox invalidates a stale write",async()=>{
  for(const transfer of [true,false]){
    const {db,call,write}=fixture(),group="ИС-21";
    if(transfer)db.rows[1].state.group="ИС-22";
    await call("teacher","/schedule",{group,startsAt:Date.now(),endsAt:Date.now()+60000});
    const roster=db.rows.filter(r=>r.state.group===group).map(({student})=>({
      login:student,approved:false,allow:student==="one"
    }));
    await assert.rejects(call("teacher","/admission",review(db,group,roster),async patch=>{
      await call("teacher","/group",{login:"two",previous:db.rows[1].state.group,group});
      return write(patch);
    }),{status:409});
    assert.equal(db.rows[0].state.approved,false);
    assert.equal(db.rows[1].state.approved,true);
    assert.equal(db.room.schedules[0].admissionReviewed,undefined);
  }
});

test("Moving an issue window invalidates a prepared review before or during a save",async()=>{
  const {db,call,write}=fixture(),group="ИС-21";
  const now=Date.now();
  await call("teacher","/schedule",{group,startsAt:now,endsAt:now+60000});
  const roster=db.rows.map(r=>({login:r.state.login,approved:false,allow:true}));
  const old=review(db,group,roster);
  await assert.rejects(call("teacher","/admission",old,async patch=>{
    await call("teacher","/schedule",{group,startsAt:now+60000,endsAt:now+120000});
    return write(patch);
  }),{status:409});
  await assert.rejects(call("teacher","/admission",old),{status:409});
  assert.equal(db.room.schedules[0].admissionReviewed,undefined);
  assert.ok(db.rows.every(r=>!r.state.approved));
  await call("teacher","/admission",review(db,group,roster));
  assert.ok(db.rows.every(r=>r.state.approved));
});
