// Edge adapter supplies the verified identity, trusted clock and a versioned state.
// Persist mutations only after a successful call, retrying on version conflict.
const fail = (status, message) => { throw Object.assign(new Error(message), {status}); };
const bad = message => fail(400,message);
const conflict = message => fail(409,message);
const dayLimit = 253402300799999;
const teacherPaths = new Set(["/schedule","/unschedule","/launch","/finish","/extend","/group","/admission","/grade"]);
const studentPaths = new Set(["/start","/open","/observe","/save","/submit","/swap"]);
const slot = (room,name) => room.schedules?.find(s => s.group === name) ?? null;
const inWindow = (s,now) => s.startsAt <= now && now < s.endsAt;
const approved = u => Boolean(u.group && u.approved === true);
const blank = () => ["","",""];
// The teacher polling RPC supplies counts without the drafts or replacement history.
const filled = a => a?.answers?.filter(x => x.trim()).length ?? a?.filled ?? 0;
const isDone = a => a?.finished != null;

function label(value, optional = false) {
  if(typeof value !== "string") bad("Укажите группу.");
  const name = value.trim().replace(/\s+/gu," ");
  if((!optional && !name) || !/^[\p{L}\p{N}_ ./()№‐‑–—-]{0,40}$/u.test(name))
    bad("Проверьте название группы. Допустимо до 40 символов.");
  return name;
}

function randomNumber() {
  // 48 random bits remain exactly representable even after JSON serialization.
  return crypto.getRandomValues(new Uint8Array(6)).reduce((n,b)=>256*n+b,0);
}

function draw(tickets,history) {
  const used = new Set(history.map(h=>h.ticket));
  const options = Object.keys(tickets).map(Number).filter(n=>Number.isSafeInteger(n) && n>0 && !used.has(n));
  if(!options.length) conflict("Нет доступных билетов.");
  return options[randomNumber()%options.length];
}

export function expire(user,room,now) {
  const a = user?.attempt;
  if(!a || isDone(a)) return false;
  const closed = slot(room,a.examGroup)?.closedAt ?? Infinity;
  const at = Math.min(closed,a.deadline);
  if(now < at) return false;
  a.finished = at;
  a.expired = a.deadline <= closed;
  a.forced = !a.expired;
  return true;
}

function reasons(a) {
  if(!isDone(a) || a.manual) return [];
  const out = [], count = filled(a), auto = a.auto;
  if(count < 3) out.push("Заполнено "+count+" из 3 ответов");
  if(auto?.error) out.push("Сбой автопроверки");
  if(auto?.points?.length === 3) {
    const sum = auto.points.reduce((x,y)=>x+y,0);
    if(sum >= 5 && auto.points[2] < 2) out.push("За код меньше 2 баллов при сумме от 5");
    if([5,7,9].includes(sum)) out.push("На границе оценки · "+sum+" из 10");
  }
  if(auto?.passed > 0 && auto.passed < auto.total)
    out.push("Пройдено "+auto.passed+" из "+auto.total+" тестов");
  return out;
}

function desk(users,room,now) {
  const students = users.map(u => {
    const a = u.attempt;
    return {
      login:u.login, profileName:u.profileName??"", group:u.group??"", approved:approved(u), examGroup:a?.examGroup??null,
      id:a?.id??null, ticket:a?.ticket??null, swaps:a?.history?.length??a?.swaps??0,
      started:a?.started??null, deadline:a?.deadline??null, finished:a?.finished??null,
      expired:!!a?.expired, forced:!!a?.forced, extraMinutes:a?.extraMinutes??0,
      leaves:a?.leaves??0, lastAt:a?.lastAt??null, lastState:a?.lastState??null,
      lastSave:a?.lastSave??null, filled:filled(a), graded:!!a?.manual,
      checking:isDone(a) && !a.manual && !a.auto, reviewReasons:reasons(a)
    };
  });
  return {students,now,scheduled:true,schedules:room.schedules??[],openedAt:null,closedAt:null};
}

function pack(u,now,tickets,starters,teacher=false) {
  const a=u.attempt;
  if(!a) return null;
  // Positive allowlist: no internal observations, test results or staff notes to students.
  const {id,rev,started,finished,deadline,expired,forced,extraMinutes,leaves,answers}=a;
  const {title,theory,java,task}=tickets[a.ticket];
  const out={id,rev,started,finished,deadline,expired,forced,extraMinutes,leaves,answers,
    ticket:{id:a.ticket,title,theory,java,task},swaps:a.history.length,now};
  if(teacher) {
    const {examGroup,history,extensions,auto,manual,gradeRev,visible,hidden}=a;
    return {...out,owner:u.login,ownerGroup:u.group??"",examGroup,history,extensions,auto,manual,
      gradeRev,visible,hidden,unknown:Math.max(0,finished-started-visible-hidden),
      sample:null,reviewReasons:reasons(a)};
  }
  if(!isDone(a)) out.starter=starters[a.ticket];
  return out;
}

function access(user,room,now) {
  const group=user.group??"", s=slot(room,group);
  const schedule=s && {group,startsAt:s.startsAt,endsAt:s.endsAt,openedAt:s.openedAt,closedAt:s.closedAt};
  return {login:user.login,group,now,scheduled:true,approved:approved(user),schedule,
    openedAt:s?.openedAt??null,closedAt:s?.closedAt??null};
}

function studentAction({user:u,room,now,path,body:b,tickets,starters}) {
  const output=()=>pack(u,now,tickets,starters);
  if(path==="/start") {
    if(b.ack!==true) bad("Подтвердите условия экзамена.");
    if(!approved(u)) fail(403,"Дождитесь подтверждения группы преподавателем.");
    const s=slot(room,u.group);
    if(!s || s.openedAt==null || s.closedAt!=null || !inWindow(s,now))
      conflict("Сейчас выдача билетов для вашей группы закрыта.");
    if(!u.attempt) u.attempt={
      id:randomNumber()+1, examGroup:u.group, ticket:draw(tickets,[]), started:now,
      finished:null, deadline:now+5400000, expired:false, forced:false, extraMinutes:0,
      history:[], extensions:[], answers:blank(), rev:0, gradeRev:0, manual:null, auto:null,
      observer:null, seq:0, lastAt:null, lastState:null, segmentAt:null, lastSave:null,
      visible:0, hidden:0, leaves:0
    };
    return output();
  }
  const a=u.attempt;
  if(!a || a.id!==b.id) fail(404,"Попытка не найдена.");
  const same=JSON.stringify(a.answers)===JSON.stringify(b.answers);
  if(isDone(a)) {
    if(path==="/submit" && same) return output();
    conflict("Работа уже сдана. Обновите страницу.");
  }
  if(path==="/open") {
    Object.assign(a,{observer:crypto.randomUUID(),seq:0,segmentAt:null,lastState:null});
    return {observer:a.observer};
  }
  if(path==="/observe") {
    if(!a.observer || b.observer!==a.observer) return {stale:true};
    const {seq,state,reason}=b;
    if(!Number.isSafeInteger(seq) || seq<1 || !["visible","hidden"].includes(state)
      || !["open","pulse","change","end"].includes(reason)) bad("Некорректное наблюдение.");
    if(seq>a.seq) {
      if(seq===a.seq+1 && a.segmentAt!=null) {
        const gap=now-a.segmentAt;
        if(gap>0 && gap<=12000 && (a.lastState===state || reason==="change")) a[a.lastState]+=gap;
        if(reason==="change" && a.lastState==="visible" && state==="hidden") a.leaves++;
      }
      Object.assign(a,{seq,lastState:state,lastAt:now,segmentAt:reason==="end"?null:now});
    }
    return {now,group:u.group,deadline:a.deadline,extraMinutes:a.extraMinutes,leaves:a.leaves};
  }
  if(path==="/swap") {
    if(b.rev!==a.rev || a.history.length>=2 || a.deadline-now<=300000) conflict("Замена недоступна.");
    const history=[...a.history,{ticket:a.ticket,at:now,answers:a.answers}];
    Object.assign(a,{ticket:draw(tickets,history),history,deadline:a.deadline-300000,rev:a.rev+1,
      answers:blank(),observer:null,segmentAt:null,lastState:null,lastSave:null});
    return {};
  }
  if(!Array.isArray(b.answers) || b.answers.length!==3
    || !b.answers.every(x=>typeof x==="string" && x.length<=16000)) bad("Проверьте три поля ответа.");
  if(path==="/submit" && !b.answers.every(x=>x.trim())) bad("Заполните все три ответа перед сдачей.");
  if(!Number.isSafeInteger(b.rev) || b.rev<0 || b.rev>a.rev || (a.rev!==b.rev && !same))
    conflict("На сервере другая версия. Скопируйте свой текст и обновите страницу.");
  // A retry after a lost response must not invalidate a newer edit in flight.
  if(path==="/save" && same && b.rev<a.rev) return output();
  Object.assign(a,{answers:b.answers.slice(),rev:a.rev+1,lastSave:now});
  if(path==="/submit") a.finished=now;
  return output();
}

function scheduleAction(path,b,room,now) {
  const name=label(b.group), s=slot(room,name), list=room.schedules??=[];
  if(path==="/schedule") {
    const {startsAt,endsAt}=b;
    if(!Number.isSafeInteger(startsAt) || !Number.isSafeInteger(endsAt) ||
      startsAt<0 || endsAt>dayLimit || startsAt>=endsAt || endsAt<=now)
      bad("Проверьте окно выдачи билетов.");
    if(s?.openedAt!=null) conflict("Нельзя перенести начатую сессию.");
    if(!s && list.length>=5) conflict("Допускается до пяти групп.");
    if(s) Object.assign(s,{startsAt,endsAt});
    else list.push({group:name,startsAt,endsAt,openedAt:null,closedAt:null});
    list.sort((a,b)=>a.startsAt-b.startsAt || a.group.localeCompare(b.group,"ru"));
    return;
  }
  if(!s) fail(404,"Группа не найдена в расписании.");
  if(path==="/unschedule") {
    if(s.openedAt!=null) conflict("Нельзя удалить начатую сессию.");
    list.splice(list.indexOf(s),1);
  } else if(path==="/launch") {
    if(!inWindow(s,now) || s.closedAt!=null) conflict("Сейчас запуск группы недоступен.");
    s.openedAt??=now;
  } else {
    if(s.openedAt==null || b.openedAt!==s.openedAt) conflict("Проверьте состояние экзамена.");
    s.closedAt??=now;
  }
}

function reviewAdmission({group,roster,startsAt,endsAt},room,users,now) {
  const name=label(group), s=slot(room,name);
  if(!s) fail(404,"Группа не найдена в расписании.");
  if(s.closedAt!=null || !Number.isSafeInteger(s.endsAt) || now>=s.endsAt)
    conflict("Выдача билетов для этой группы закрыта.");
  if(!Number.isSafeInteger(startsAt) || !Number.isSafeInteger(endsAt))
    bad("Передайте начало и конец выдачи билетов.");
  if(startsAt!==s.startsAt || endsAt!==s.endsAt)
    conflict("Время выдачи изменилось. Обновите расписание и проверьте список.");
  if(!Array.isArray(roster) || !roster.length) bad("Передайте непустой список допуска для выбранной группы.");
  const choices=new Map();
  for(const entry of roster) {
    if(!entry || typeof entry.login!=="string" || !entry.login.trim() ||
        typeof entry.approved!=="boolean" || typeof entry.allow!=="boolean" ||
        Object.keys(entry).some(k=>!["login","approved","allow"].includes(k)))
      bad("Проверьте логины и отметки допуска.");
    if(choices.has(entry.login)) bad("В списке допуска повторяется логин.");
    choices.set(entry.login,entry);
  }

  // Only a complete, unambiguous snapshot of this group's waiting students
  // can be reviewed. Do not apply a single checkbox before validating them all.
  const waiting=users.filter(u=>u.group===name && u.attempt==null);
  if(waiting.length!==choices.size || new Set(waiting.map(u=>u.login)).size!==waiting.length ||
      waiting.some(u=>choices.get(u.login)?.approved!==approved(u)) ||
      users.some(u=>choices.has(u.login) && (u.group!==name || u.attempt!=null)))
    conflict("Список, билеты или допуск изменились. Обновите группу и проверьте отметки.");
  for(const u of waiting) u.approved=choices.get(u.login).allow;
  s.admissionReviewed=true;
}

function grade(a,b,now) {
  if(!isDone(a) || b.rev!==a.gradeRev) conflict("Обновите журнал и проверьте баллы.");
  // A duplicated or outdated retry must never turn into a manual grade.
  if(b.retry!==undefined && typeof b.retry!=="boolean") bad("Проверьте действие с оценкой.");
  if(b.retry===true) {
    if(a.manual || !a.auto?.error) conflict("Обновите журнал и проверьте состояние автопроверки.");
    a.auto=null;
    a.gradeRev++;
    return false;
  }
  const {points,override=null,comment=""}=b;
  if(!Array.isArray(points) || points.length!==3 ||
    !points.every((value,i)=>typeof value==="number" && Number.isInteger(value*2) &&
      value>=0 && value<=[2,3,5][i]) ||
    ![null,2,3,4,5].includes(override) || typeof comment!=="string" || comment.length>2000)
    bad("Проверьте баллы, оценку и комментарий.");
  const total=points[0]+points[1]+points[2];
  const mark=total<5 || points[2]<2?2:total>=9?5:total>=7?4:3;
  a.manual={points:points.slice(),override,mark:override??mark,comment,changedAt:now};
  a.gradeRev++;
  return true;
}

function teacherAction({path,body:b,room,users,now,tickets,starters}) {
  if(path==="/admission") {
    reviewAdmission(b,room,users,now);
  } else if(path==="/group") {
    const name=label(b.group,true);
    if(typeof b.login!=="string" || typeof b.previous!=="string") bad("Укажите логин и текущую группу.");
    if(b.approve!==undefined && typeof b.approve!=="boolean") bad("Проверьте отметку допуска.");
    const found=users.filter(u=>u.login===b.login);
    if(found.length!==1) fail(404,"Не найден однозначный логин.");
    const u=found[0];
    if((u.group??"")!==b.previous) conflict("Группа уже изменилась.");
    if(u.attempt && u.attempt.examGroup!==name) conflict("Нельзя сменить группу после выдачи билета.");
    // A transfer without approval cannot carry over permission from another
    // group. Re-selecting the same group must leave its existing decision intact.
    u.approved=b.approve===false ? u.group===name && approved(u) : !!name;
    u.group=name;
  } else if(path==="/extend" || path==="/grade") {
    if(!Number.isSafeInteger(b.id)) bad("Выберите попытку.");
    const found=users.filter(u=>u.attempt?.id===b.id);
    if(found.length!==1) conflict("Обновите список работ.");
    const u=found[0], a=u.attempt;
    if(path==="/grade") return grade(a,b,now)?pack(u,now,tickets,starters,true):{};
    const {minutes,reason=""}=b;
    if(!Number.isInteger(minutes) || minutes<1 || minutes>90 || typeof reason!=="string" || reason.length>200)
      bad("Добавьте от 1 до 90 целых минут. Причина до 200 символов.");
    if(isDone(a) || b.deadline!==a.deadline || slot(room,a.examGroup)?.openedAt==null)
      conflict("Проверьте состояние работы и остаток времени.");
    a.deadline+=minutes*60000;
    a.extraMinutes+=minutes;
    a.extensions.push({at:now,minutes,reason:reason.trim()});
  } else {
    scheduleAction(path,b,room,now);
    if(path==="/finish") for(const u of users) expire(u,room,now);
  }
  return desk(users,room,now);
}

export function handle(input) {
  const {method,path,now,room,user,users=[],admin=false,tickets,starters}=input;
  if(method==="GET") {
    if(path==="/desk" && admin!==true) fail(403,"Только преподаватель.");
    if(path!=="/desk" && path!=="/state") fail(404,"Неизвестный адрес.");
    if(admin===true) {
      for(const u of users) expire(u,room,now);
      if(path==="/desk") return desk(users,room,now);
      const attempts=users.filter(u=>isDone(u.attempt)).map(u=>pack(u,now,tickets,starters,true));
      return {attempts:attempts.sort((a,b)=>b.finished-a.finished)};
    }
    if(!user) fail(401,"Войдите снова.");
    expire(user,room,now);
    return {...access(user,room,now),attempt:pack(user,now,tickets,starters)};
  }
  if(method!=="POST") fail(405,"Метод недоступен.");
  const body=input.body??{};
  if(typeof body!=="object" || Array.isArray(body)) bad("Некорректный запрос.");
  if(teacherPaths.has(path)) {
    if(admin!==true) fail(403,"Только преподаватель.");
    // Reviewing the waiting list must never write an existing attempt.
    if(path!=="/admission") for(const u of users) expire(u,room,now);
    return teacherAction({...input,users,body});
  }
  if(!studentPaths.has(path)) fail(404,"Неизвестный адрес.");
  if(!user || admin===true) fail(403,"Только студент.");
  expire(user,room,now);
  return studentAction({...input,body});
}
