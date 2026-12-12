import test from "node:test";
import assert from "node:assert/strict";
import {handle,expire} from "./api.mjs";

function fixture(){
  const room={schedules:[]};
  const users=Array.from({length:25},(_,i)=>({login:"student"+i,group:"Г"+i%5,approved:false,attempt:null}));
  const tickets=Object.fromEntries(Array.from({length:40},(_,i)=>[i+1,{id:i+1,title:"T"+(i+1)}]));
  const starters=Object.fromEntries(Object.keys(tickets).map(id=>[id,"Main "+id]));
  const request=(user,path,body,now=1000)=>handle({path,body,user,admin:!user,users:user?[]:users,
    room,now,tickets,starters,method:body?"POST":"GET"});
  const admin=(...args)=>request(null,...args);
  const open=group=>{
    admin("/schedule",{group,startsAt:1000,endsAt:2200});
    admin("/launch",{group});
    for(const u of users.filter(u=>u.group===group))
      admin("/group",{login:u.login,group,previous:group});
  };
  return {room,users,request,admin,open};
}

test("Five independent groups, 25 learners, teacher rights and personal limits",()=>{
  const {room,users,request,admin,open}=fixture(), u=users[0];
  assert.throws(()=>admin("/launch",{}),{status:400});
  assert.throws(()=>request(u,"/desk"),{status:403});
  for(const path of ["launch","finish","extend","group","grade","schedule","unschedule"])
    assert.throws(()=>request(u,"/"+path,{}),{status:403});
  assert.throws(()=>request(u,"/start",{ack:true}),{status:403});
  admin("/schedule",{group:"Г0",startsAt:1100,endsAt:2000});
  assert.throws(()=>admin("/launch",{group:"Г0"}),{status:409});
  assert.throws(()=>admin("/unschedule",{group:"Г0"}),{status:409});
  for(let i=0;i<5;i++) open("Г"+i);
  assert.throws(()=>admin("/schedule",{group:"extra",startsAt:1000,endsAt:2100}),{status:409});
  assert.throws(()=>admin("/unschedule",{group:"Г3"}),{status:409});
  assert.throws(()=>request(u,"/start",{ack:true},2200),{status:409});
  const a=users.map(v=>request(v,"/start",{ack:true},1100));
  assert.equal(new Set(a.map(x=>x.id)).size,25);
  assert.ok(a.every(x=>Number.isSafeInteger(x.id) && x.id>0 && x.deadline===5401100));
  assert.throws(()=>admin("/group",{login:u.login,group:"Г1",previous:"Г0"}),{status:409});
  const change={id:a[0].id,deadline:a[0].deadline,minutes:10,reason:"test"};
  admin("/extend",change,2500);
  assert.throws(()=>admin("/extend",change,2501),{status:409});
  assert.equal(request(u,"/state",undefined,2502).attempt.extraMinutes,10);
  assert.equal(expire(users[1],room,5401100),true);
  assert.equal(users[1].attempt.expired,true);
  assert.equal(expire(u,room,5401100),false);
  const finished=admin("/finish",{group:"Г0",openedAt:1000},5401101);
  assert.equal(finished.students.filter(r=>r.forced).length,1);
  assert.equal(finished.students.filter(r=>r.expired).length,24);
  assert.equal(admin("/state",undefined,5401102).attempts.length,25);
});

test("Draft, heartbeat, swap limits, autograde and manual review preserve privacy",()=>{
  const {users,request,admin,open}=fixture(), [u,v]=users;
  open("Г0");open("Г1");
  const first=request(u,"/start",{ack:true}), id=first.id;
  request(v,"/start",{ack:true});
  assert.throws(()=>request(v,"/open",{id}),{status:404});
  const {observer}=request(u,"/open",{id});
  for(const [seq,state,leaves] of [[1,"visible",0],[2,"hidden",1],[2,"hidden",1],[3,"visible",1]])
    assert.equal(request(u,"/observe",{id,observer,seq,state,reason:"change"},1000+seq).leaves,leaves);
  request(u,"/save",{id,rev:0,answers:["draft","",""]},1100);
  assert.throws(()=>request(u,"/save",{id,rev:0,answers:["old","",""]}),{status:409});
  const ids=new Set([first.ticket.id]);
  for(let rev=1;rev<=2;rev++) {
    request(u,"/swap",{id,rev},1200+rev);
    ids.add(request(u,"/state",undefined,1205).attempt.ticket.id);
  }
  assert.equal(ids.size,3);
  assert.throws(()=>request(u,"/swap",{id,rev:3}),{status:409});
  request(u,"/submit",{id,rev:3,answers:["a","b","c"]},1300);
  u.attempt.auto={points:[2,3,1],passed:1,total:4};
  const row=admin("/desk").students[0];
  assert.equal(row.swaps,2); assert.equal(row.reviewReasons.length,2);
  assert.equal("answers" in row,false);
  assert.equal(admin("/state").attempts[0].history[0].answers[0],"draft");
  const grade={id,rev:0,points:[2,2,3],comment:"private"};
  const saved=admin("/grade",grade);
  assert.equal(saved.manual.mark,4);
  assert.equal(saved.auto.points[2],1);
  assert.throws(()=>admin("/grade",grade),{status:409});
  admin("/finish",{group:"Г0",openedAt:1000},1400);
  assert.equal(request(v,"/state").attempt.finished,null);
  const state=request(u,"/state");
  for(const key of ["history","observer","extensions","key","manual","auto","reviewReasons"])
    assert.equal(key in state.attempt,false);
  assert.equal(state.closedAt,1400);
  assert.equal("schedules" in state,false);
});
