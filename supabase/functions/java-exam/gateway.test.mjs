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
  for(const path of ["/group","/auto","/grade","/launch","/finish","/schedule","/extend"])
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
  await call("teacher","/grade",{id:a.id,rev:0,points:[1,3,4],override:3});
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
