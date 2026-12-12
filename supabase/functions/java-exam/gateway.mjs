import {handle,expire} from "./api.mjs";
const fail=(status,message)=>{throw Object.assign(Error(message),{status})};
const iso=n=>n==null?null:new Date(n).toISOString();
function checkedResult(auto){
  if(typeof auto?.error==="string")return {error:"Среда проверки недоступна. Повторите запуск или оцените вручную."};
  if(!Array.isArray(auto?.points)||auto.points.length!==3||!auto.points.every((p,i)=>
      Number.isFinite(p)&&p>=0&&p<=[2,3,5][i]&&Number.isInteger(2*p))||
      !Array.isArray(auto.reasons)||auto.reasons.length!==3||!auto.reasons.every(x=>typeof x==="string"&&x.length<1000)||
      !Number.isInteger(auto.passed)||!Number.isInteger(auto.total)||auto.total<1||auto.passed<0||auto.passed>auto.total)
    fail(400,"Проверьте результат.");
  const {points,reasons,passed,total}=auto, sum=points.reduce((x,y)=>x+y);
  return {points,reasons,passed,total,mark:sum<5||points[2]<2?2:sum>=9?5:sum>=7?4:3};
}
export function processRequest(snapshot,method,path,body,now,{tickets,keys,starters}){
  const {room,admin,rows}=snapshot;
  const users=rows.map(r=>r.state), user=admin?null:users[0];
  if(!admin&&!user)fail(403,"Откройте раздел экзамена в кабинете.");
  if(path!=="/admission")for(const u of users)expire(u,room,now);
  if(path==="/eligibility"&&method==="GET"){
    if(admin)return {admin:true,admitted:false};
    const s=room.schedules.find(x=>x.group===user.group);
    const inProgress=!!user.attempt&&user.attempt.finished==null;
    return {login:user.login,group:user.group,admin:false,admitted:!!s&&user.approved===true,
      completed:user.attempt?.finished!=null,
      startsAt:iso(s?.startsAt),endsAt:iso(s?.endsAt),opened:s?.openedAt!=null,inProgress,
      closed:s?.closedAt!=null||user.attempt?.finished!=null||(!inProgress&&s&&now>=s.endsAt)||false};
  }
  if(path==="/pending"&&method==="GET"){
    if(!admin)fail(403,"Только преподаватель.");
    const a=users.map(u=>u.attempt).filter(x=>x?.finished!=null&&!x.auto&&!x.manual).sort((a,b)=>a.finished-b.finished)[0];
    return {job:a?{id:a.id,ticket:a.ticket,answers:a.answers,key:keys[a.ticket],starter:starters[a.ticket]}:null};
  }
  if(path==="/auto"&&method==="POST"){
    if(!admin)fail(403,"Только преподаватель.");
    const list=users.filter(u=>u.attempt&&u.attempt.id===body?.id);
    const a=list[0]?.attempt;
    if(list.length!==1||a.finished==null)fail(409,"Нужна сданная работа.");
    if(!a.auto&&!a.manual)a.auto=checkedResult(body.auto);
    return {ok:true};
  }
  const out=handle({method,path,body,now,user,room,users:admin?users:[],admin,tickets,starters});
  if(admin&&path==="/state"){
    for(const a of out.attempts){
      const {theory,expected,why}=keys[a.ticket.id];
      a.key={theory,expected,why};
    }
  }
  return out;
}

// A fresh read on conflict re-checks deadlines, ownership and revision numbers.
export async function exchange({read,write,method,path,body,materials}){
  for(let retry=0;retry<5;retry++){
    const current=await read();
    if(current.projection!=null){
      // The polling RPC has already finalized expired attempts using its own
      // clock. These rows are deliberately incomplete and must never be saved.
      if(current.admin!==true || method!=="GET" || current.projection!==path ||
         !["/desk","/state","/pending"].includes(path) || !Number.isSafeInteger(current.now))
        fail(403,"Неверное представление журнала.");
      return processRequest(current,method,path,body,current.now,materials);
    }
    const before=current.rows.map(r=>JSON.stringify(r.state));
    const previous=JSON.stringify(current.room);
    const out=processRequest(current,method,path,body,Date.now(),materials);
    const admission=path==="/admission";
    // A transfer can add a student absent from the teacher's snapshot. Advance
    // the room revision as well so an in-flight review detects that change.
    const transfer=path==="/group" && current.rows.some(r=>
      r.state.login===body.login && r.state.group!==body.previous);
    const updated_room=admission || transfer || previous!==JSON.stringify(current.room) ? current.room : null;
    const group=(admission || path==="/finish") ? body.group.trim().replace(/\s+/gu," ") : null;
    const closing=path==="/finish" && updated_room?.schedules.some(s=>
      s.openedAt===body.openedAt && s.group===group && s.closedAt!=null);
    // Compare every waiting row, including unchanged checkboxes. A concurrent
    // ticket invalidates the review even when the student would remain allowed.
    const patches=current.rows.filter((r,i)=>JSON.stringify(r.state)!==before[i] ||
      ((admission || closing) && r.state.attempt==null && r.state.group===group));
    if((!patches.length&&!updated_room)||await write({room_version:current.version,updated_room,patches}))return out;
    // The teacher must see the new roster before making another decision.
    if(admission)fail(409,"Список или расписание изменились. Обновите группу и проверьте отметки.");
  }
  fail(409,"Состояние изменилось. Обновите список.");
}
