"use strict";
const $ = id => document.getElementById(id);
let attempts = [], item, sessionActive=true;
const node=(tag,text)=>{const n=document.createElement(tag);n.textContent=text;return n;};
function preview(){
  const [a,b,c]=[...$("marks").querySelectorAll("input")].map(f=>Number(f.value));
  const sum=a+b+c;
  const grade=$("mark").value||(sum<5||c<2?2:sum>=9?5:sum>=7?4:3);
  $("score").textContent=sum+" / 10 · Оценка "+grade;
}
function scores(){
  const auto=item.auto, manual=item.manual;
  $("grading").hidden=!auto&&!manual;
  $("retry").hidden=!auto?.error;
  $("saved").textContent=manual?" Сохранено":"";
  $("hint").textContent=auto?.error||(auto?"Автопроверка · "+auto.points.join(" + ")+" · оценка "+auto.mark+". Сверьте смысл ответов. Для зачёта нужно 5 из 10 и минимум 2 за код.":"Идёт проверка Java…");
  $("marks").replaceChildren();
  [2,3,5].forEach((max,i)=>{
    const label=node("label",["Теория","Разбор","Код"][i]+" / "+max);
    const input=document.createElement("input");
    Object.assign(input,{type:"number",min:0,max,step:0.5,required:true,value:manual?.points[i]??auto?.points?.[i]??0});
    label.append(input);$("marks").append(label);
  });
  $("mark").value=manual?.override??"";
  $("comment").value=manual?.comment||"";
  if($("grading").hidden)$("score").textContent="Предварительная оценка";else preview();
  $("history").hidden=!item.history.length;
  $("history").replaceChildren(node("summary","Заменённые билеты · "+item.swaps));
  item.history.forEach(h=>$("history").append(node("pre","Билет "+h.ticket+" · "+time(h.at)+String.fromCharCode(10)+h.answers.join(String.fromCharCode(10)))));
}
const time = value => new Date(value).toLocaleString("ru-RU");
function duration(ms) {
  const s = Math.floor(ms/1000);
  return s>=60 ? Math.floor(s/60)+" мин "+s%60+" с" : s+" с";
}
function show() {
  item = attempts.find(a=>a.id===Number($("attempts").value));
  $("review").hidden=!item;
  if (!item) return;
  sessionStorage.examSelection=item.id;
  $("extensions").replaceChildren();
  for(const x of item.extensions||[]){
    $("extensions").append(node("p",time(x.at)+" · +"+x.minutes+" мин"+(x.reason?" · "+x.reason:"")));
  }
  $("reviewAlert")?.remove();
  if(item.reviewReasons?.length){
    const note=node("p","Проверьте вручную. "+item.reviewReasons.join(". "));
    note.id="reviewAlert";$("hint").before(note);
  }
  scores();
  $("heading").textContent=item.ticket.title;
  $("when").textContent=(item.owner||item.sample||"Участник")+(item.owner?" · "+(item.ownerGroup||"Без группы"):"")+(item.forced?" · Завершено преподавателем":item.expired?" · Время истекло":"")+" · Начало "+time(item.started)+" · Сдача "+time(item.finished);
  $("answers").replaceChildren();
  const prompts=[item.ticket.theory, "Укажите точный вывод программы и объясните ход выполнения.", item.ticket.task];
  for (const [i,answer] of item.answers.entries()) {
    const section=document.createElement("section");
    const h=document.createElement("h3"); h.textContent=["1. Объяснить","2. Разобрать программу","3. Решить задачу"][i];
    const p=document.createElement("p"); p.textContent=prompts[i]; section.append(h,p);
    if(i===1){const pre=document.createElement("pre"); pre.textContent=item.ticket.java; section.append(pre);}
    const label=document.createElement("strong"); label.textContent="Ответ ученика";
    const text=document.createElement("p"); text.className="answer"; text.textContent=answer;
    section.append(label,text);
    if(item.auto?.reasons)section.append(node("p",item.auto.reasons[i]));
    if(i===2){
      const oral=node("details","");
      oral.append(node("summary","Короткая устная проверка"),
        node("p","Попросите объяснить одну строку решения. Затем измените входные данные на граничные и попросите предсказать результат до запуска."));
      section.append(oral);
    }
    if(i<2){
      const key=node("details","");
      key.append(node("summary","Сверить с ключом"),node("pre",i?item.key.expected+String.fromCharCode(10)+item.key.why:item.key.theory));section.append(key);
    } $("answers").append(section);
  }
  $("leaves").textContent=item.leaves; $("visible").textContent=duration(item.visible);
  $("hidden-time").textContent=duration(item.hidden); $("unknown").textContent=duration(item.unknown);
}
async function refresh(target){
  if($("journal").hidden) return;
  const selected=String(target??$("attempts").value);
  const seq=++reviewSeq;

  $("status").textContent="Загружаем работы…";
  try {
    const response=await window.examRequest("/state",{});
    if(!response.ok) throw Error();
    const data=await response.json();
    if(seq!==reviewSeq || $("journal").hidden) return;
    attempts=data.attempts;
    $("attempts").replaceChildren();
    attempts.forEach(a=>$("attempts").add(new Option((a.sample?"Пример · "+a.sample:(a.owner||"Участник")+" № "+a.id)+" · "+a.ticket.title,a.id)));
    if(attempts.some(a=>a.id===Number(selected))) $("attempts").value=selected;
    $("status").textContent=attempts.length ? "Сдано работ: "+attempts.length : "Пока нет сданных работ. После сдачи билета нажмите «Обновить».";
    show();
  } catch {$("status").textContent="Проверьте подключение и доступ к пульту.";}
}
$("attempts").onchange=show; $("refresh").onclick=()=>refresh();
$("exit").onclick=()=>window.leaveExam();
$("grading").oninput=()=>{preview();$("saved").textContent=" Не сохранено";};
async function submitGrade(retry){
  const current=item;
  try{
    const response=await window.examRequest("/grade",{method:"POST",body:JSON.stringify({
      id:current.id,rev:current.gradeRev,retry,points:[...$("marks").querySelectorAll("input")].map(f=>Number(f.value)),
      override:Number($("mark").value)||null,comment:$("comment").value
    })});
    if(!response.ok)throw Error();
    await refresh();poll();
  }catch{$("saved").textContent=" Не сохранено. Обновите журнал и проверьте доступ.";}
}
$("grading").onsubmit=e=>{e.preventDefault();submitGrade(false);};
$("retry").onclick=()=>submitGrade(true);
$("export").onclick=async()=>{
  const response=await window.examRequest("/state",{});
  if(!response.ok){$("status").textContent="Войдите снова.";return;}
  const data=(await response.json()).attempts.map(({id,sample,ticket,answers,auto,manual,expired,forced,extraMinutes,history})=>({id,sample,ticket,answers,auto,manual,expired,forced,extraMinutes,history}));
  const link=document.createElement("a");
  link.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));
  link.download="java-exam.json";link.click();setTimeout(()=>URL.revokeObjectURL(link.href),10000);
};

// Live dashboard: only summaries are polled. An open review keeps its own draft.
let reviewSeq=0, snapshot=null, receivedAt=0, filter="all", pollTimer, fetching=false, busy=false;
let mode=sessionStorage.deskMode, selectedAttempt, flashTimer, connected=false;
const filterButtons=[...document.querySelectorAll("[data-filter]")];
const clockText=t=>new Date(t).toLocaleTimeString("ru-RU",{hour12:false});
const category=r=>r.finished!=null?"done":r.id!=null?"working":"waiting";
const serverTime=()=>snapshot.now+performance.now()-receivedAt;
const hasGap=r=>snapshot.now-Math.max(r.lastAt||0,r.lastSave||0,r.started)>=20000;
const scheduled=()=>true;
const examGroup=r=>r.examGroup||r.group||"";
const slotFor=group=>snapshot.schedules?.find(slot=>slot.group===group);
const currentSession=()=>scheduled()?slotFor($("groupFilter").value):snapshot;
const inWindow=slot=>slot && (!scheduled() || (serverTime()>=slot.startsAt && serverTime()<slot.endsAt));
function statusText(r){
  if(category(r)==="working")return "Выполняет";
  if(category(r)==="done")return r.forced?"Завершено":r.expired?"Автосдача":"Сдал";
  const slot=scheduled()?slotFor(r.group):snapshot;
  if(!slot)return "Нет расписания";
  if(slot.closedAt!=null || (scheduled()&&serverTime()>=slot.endsAt))return "Не приступил";
  if(scheduled()&&!r.approved)return "Ждёт допуска";
  return slot.openedAt==null?"Ждёт старта":"Без билета";
}

// Moscow time has UTC+03:00 for all dates accepted by this exam demo.
const inputTime=t=>new Date(t+10800000).toISOString().slice(0,16);
const moscow=t=>new Date(t).toLocaleString("ru-RU",{timeZone:"Europe/Moscow",dateStyle:"short",timeStyle:"short"});
const slotWindow=s=>moscow(s.startsAt)+" — "+moscow(s.endsAt);
let scheduleKey="";
function renderSchedules(){
  const slots=snapshot.schedules||[];
  $("scheduleBox").hidden=!slots.length && snapshot.openedAt!=null;
  $("scheduleSave").disabled=busy||!connected||$("scheduleBox").hidden;
  const key=JSON.stringify([slots,slots.map(s=>serverTime()>=s.endsAt),busy,connected]);
  if(scheduleKey===key)return;
  scheduleKey=key;
  $("scheduleCount").textContent=slots.length+" из 5";
  $("scheduleList").replaceChildren();
  for(const s of slots){
    const row=node("div","");
    const group=node("strong",s.group);
    const phase=s.closedAt!=null?"Завершён":serverTime()>=s.endsAt?"Выдача закрыта":s.openedAt!=null?"Идёт экзамен":"Ожидает запуска";
    row.append(group,node("span",slotWindow(s)),node("span",phase));
    const actions=node("div","");
    const select=node("button","Выбрать");
    select.className="secondary";
    select.onclick=()=>{
      $("groupFilter").value=s.group;
      $("groupFilter").onchange();
      $("scheduleBox").open=false;
      $("groupFilter").focus();
    };
    actions.append(select);
    if(s.openedAt==null){
      const edit=node("button","Изменить"),remove=node("button","Удалить");
      edit.className="secondary";remove.className="danger";
      edit.onclick=()=>{
        $("scheduleGroup").value=s.group;
        $("scheduleStart").value=inputTime(s.startsAt);
        $("scheduleEnd").value=inputTime(s.endsAt);
        $("scheduleStart").focus();
      };
      remove.onclick=()=>{
        const note=slots.length===1?" Будет доступен общий запуск.":"";
        if(confirm("Удалить расписание группы "+s.group+"?"+note))manage("unschedule",{group:s.group},null,"Расписание удалено.");
      };
      actions.append(edit,remove);
    }
    for(const action of actions.children)action.disabled=busy||!connected;
    row.append(actions);$("scheduleList").append(row);
  }
}
$("scheduleForm").onsubmit=e=>{
  e.preventDefault();
  const group=$("scheduleGroup").value.trim().replace(/\s+/g," ");
  const startsAt=Date.parse($("scheduleStart").value+"+03:00"), endsAt=Date.parse($("scheduleEnd").value+"+03:00");
  $("scheduleError").textContent="";
  if(!group || !Number.isFinite(startsAt) || !Number.isFinite(endsAt) || startsAt>=endsAt){
    $("scheduleError").textContent="Укажите группу и время окончания позже начала.";
    return;
  }
  if(!slotFor(group)&&snapshot.schedules?.length>=5){
    $("scheduleError").textContent="В расписании уже пять групп. Выберите существующую группу для изменения.";
    return;
  }
  manage("schedule",{group,startsAt,endsAt},null,"Расписание группы "+group+" сохранено.");
};

function signals(r){
  if(category(r)!=="working")return r.reviewReasons||[];
  const messages=[];
  if(hasGap(r))messages.push("Нет сигнала ≥ 20 с");
  else if(r.lastState==="hidden")messages.push("Вкладка скрыта");
  if(r.leaves>=3)messages.push("Скрытия × "+r.leaves);
  if(r.deadline-snapshot.now<=300000 && r.filled<3)messages.push("≤ 5 мин · есть пропуски");
  return messages;
}
function updateClocks(){
  if(!snapshot||$("desk").hidden)return;
  renderPhase();
  const now=serverTime();
  for(const td of $("desk").querySelectorAll("[data-deadline]")){
    const left=Math.max(0,Math.ceil((Number(td.dataset.deadline)-now)/1000));
    const text=new Date(left*1000).toISOString().slice(11,19);
    if(td.textContent!==text)td.textContent=text;
    td.classList.toggle("urgent",left<=300);
  }
  if($("extendDialog").open)previewTime();
}

function clockElement(r){
  const n=node("span","—");
  if(category(r)==="working"){
    n.dataset.deadline=r.deadline;
    n.title="Сдать до "+clockText(r.deadline);
  }
  return n;
}
const studentLabel = r => r.profileName ? r.profileName+" · "+r.login : r.login;
function openStudent(login){
  const r=snapshot.students.find(s=>s.login===login);
  if(!r||r.id==null)return;
  if(r.finished!=null){view("journal",r.id);return;}
  selectedAttempt=r;
  $("extendError").textContent="";
  $("extendForm").reset();
  $("studentTitle").textContent=studentLabel(r)+" · Билет № "+r.ticket;
  updateDialogs();
  $("extendDialog").showModal();
}
let editingGroup=null, groupSignature="";
function editMembership(r){
  editingGroup={login:r.login,previous:r.group||""};
  $("groupError").textContent="";
  $("groupStudent").textContent=studentLabel(r)+" · "+(r.group||"Без группы");
  $("groupName").value=editingGroup.previous;
  $("groupTitle").textContent=scheduled()?"Проверить группу":"Изменить группу";
  $("groupNote").textContent=scheduled()?
    "Сверьте логин со списком группы и выберите группу из расписания. Подтвердите допуск, даже если студент сам указал нужную группу.":
    "Выберите существующую группу или введите новую. Чтобы убрать привязку, оставьте поле пустым. Время, ответы и оценка сохранятся.";
  $("groupSave").textContent=scheduled()?"Подтвердить допуск":"Сохранить группу";
  $("groupDialog").showModal();
  $("groupName").select();
}
function groupControl(r){
  const label=examGroup(r)||"Без группы";
  if(scheduled()&&r.id!=null)return node("small",label);
  const edit=node("button",label);
  edit.className="editGroup";
  edit.title="Изменить группу · "+label;
  edit.setAttribute("aria-label","Изменить группу "+r.login+" · "+label);
  edit.onclick=()=>editMembership(r);
  return edit;
}
function syncGroups(){
  const groups=[...new Set([...snapshot.students.map(examGroup),...(snapshot.schedules||[]).map(s=>s.group)])].sort((a,b)=>a.localeCompare(b,"ru",{numeric:true}));
  const box=$("groupFilter"), current=box.value;
  $("launchGroup").hidden=!scheduled();
  if(scheduled()&&box.parentElement!==$("launchGroup"))$("launchGroup").append(box);
  if(!scheduled()&&box.parentElement===$("launchGroup"))$("find").before(box);
  const key=JSON.stringify(groups);
  if(key===groupSignature)return;
  groupSignature=key;
  box.replaceChildren(new Option("Все группы","*"),...groups.map(g=>new Option(g||"Без группы",g)));
  box.value=groups.includes(current)?current:"*";
  const suggestions=[...new Set([...groups.filter(Boolean),"КСП 242","КСП 243","КСП 245","КСП 246","КСП 247"])];
  $("knownGroups").replaceChildren(...suggestions.map(g=>new Option(g,g)));
}
$("groupFilter").onchange=()=>{
  filter="all";$("find").value="";renderRoster();updateDialogs();
};
$("groupForm").onsubmit=e=>{
  e.preventDefault();
  const group=$("groupName").value.trim().replace(/\s+/g," ");
  if(scheduled()&&!slotFor(group)){
    $("groupError").textContent="Выберите группу из расписания.";
    return;
  }
  manage("group",{...editingGroup,group},$("groupDialog"),editingGroup.login+" · "+(group||"Без группы")+(scheduled()?" · Допуск подтверждён":""));
};
function rosterRow(r){
  const tr=document.createElement("tr"), state=category(r);
  tr.dataset.state=state;
  const values=[studentLabel(r),statusText(r),r.ticket?"№ "+String(r.ticket).padStart(2,"0"):"—",
    r.id!=null?r.swaps+" из 2":"—","—",r.id!=null?r.filled+" / 3":"—","—",r.finished?clockText(r.finished):"—","—"];
  const cells=values.map((text,i)=>{
    const cell=node("td",text);
    cell.dataset.label=$("roster").closest("table").tHead.rows[0].cells[i].textContent;
    tr.append(cell);
    return cell;
  });
  cells[0].append(groupControl(r));
  const badge=node("span",statusText(r));
  badge.className="badge "+state+(r.expired||r.forced?" expired":"");
  cells[1].replaceChildren(badge);
  if(r.started)cells[2].title="Получен в "+clockText(r.started);
  if(r.swaps)cells[3].title="Вычтено минут: "+r.swaps*5;
  cells[4].replaceChildren(clockElement(r));
  if(r.extraMinutes)cells[4].append(node("small"," +"+r.extraMinutes+" мин"));
  if(r.issues.length){
    cells[6].textContent=r.issues.join(" · ");
    cells[6].className="flag";
  }else if(r.checking)cells[6].textContent="Идёт проверка";
  else if(r.graded)cells[6].textContent="Оценка сохранена";
  if(r.finished)cells[7].title=time(r.finished);
  if(r.id!=null){
    const button=node("button",state==="done"?"Открыть":"+ Время");
    button.setAttribute("aria-label",(state==="done"?"Открыть работу ":"Добавить время ")+r.login);
    button.className="secondary";
    button.onclick=()=>openStudent(r.login);
    cells[8].replaceChildren(button);
  }else if(scheduled()){
    const button=node("button",r.approved&&slotFor(r.group)?"Допущен":"Проверить");
    button.className="secondary";
    button.onclick=()=>editMembership(r);
    cells[8].replaceChildren(button);
  }
  return tr;
}
function card(r){
  const state=category(r);
  const el=document.createElement("div");
  el.className="tile "+state+(r.issues.length?" flagged":"");
  const head=node("span","");
  head.append(node("strong",r.profileName||r.login),groupControl(r),node("span",r.ticket?"№ "+String(r.ticket).padStart(2,"0"):""));
  const body=node("span","");
  if(state==="working"){
    body.append(clockElement(r),node("span","Замены "+r.swaps+"/2"));
  }else{
    body.append(node("b",statusText(r)),node("span",r.finished?clockText(r.finished):""));
  }
  const action=state==="working"?"Добавить время":state==="done"?"Открыть работу":"";
  const signal=r.issues[0]?.replace(/На границе оценки · (.+) из 10/,"Граница оценки · $1/10")
    .replace("За код меньше 2 баллов при сумме от 5","Код < 2 при сумме ≥ 5")
    .replace("≤ 5 мин · есть пропуски","≤ 5 мин · пропуски");
  const tag=r.issues.length?signal+(r.issues.length>1?" · +"+(r.issues.length-1):""):
    state==="working"?"Ответы "+r.filled+"/3"+(r.extraMinutes?" · +"+r.extraMinutes+" мин":"")+" · + Время":
    state==="waiting"?(scheduled()?(r.approved&&slotFor(r.group)?"Допущен":"Нажмите на группу для допуска"):""):r.checking?"Идёт проверка":r.graded?"Оценка сохранена":"Открыть работу →";
  const info=node("span",tag);
  el.append(head,body,info);
  el.title=[studentLabel(r),r.group,...r.issues,action].filter(Boolean).join(" · ");
  if(action){
    const open=node("button","");
    open.className="tileAction";
    open.onclick=()=>openStudent(r.login);
    open.setAttribute("aria-label",[action,r.login,...r.issues].join(" · "));
    el.prepend(open);
  }
  return el;
}

// Keep focus, scroll and click targets stable when only heartbeats change.
function reconcile(container,rows,make){
  const current=new Map(Array.from(container.children,n=>[n.dataset.login,n]));
  for(const [index,r] of rows.entries()){
    const key=JSON.stringify([r.id,r.profileName,r.group,r.examGroup,r.approved,scheduled(),r.ticket,r.swaps,r.deadline,r.finished,r.extraMinutes,r.filled,
      r.issues,r.checking,r.graded,statusText(r)]);
    let el=current.get(r.login);
    current.delete(r.login);
    if(!el||el.dataset.key!==key){
      const focused=el?.contains(document.activeElement);
      const next=make(r);
      next.dataset.key=key;next.dataset.login=r.login;
      if(el)el.replaceWith(next);
      el=next;
      if(focused)(el.matches("button")?el:el.querySelector("button"))?.focus({preventScroll:true});
    }
    const before=container.children[index];
    if(before!==el)container.insertBefore(el,before||null);
  }
  current.forEach(el=>el.remove());
}
function renderRoster(){
  if(!snapshot)return;
  syncGroups();
  const query=$("find").value.toLocaleLowerCase().trim();
  const selection=$("groupFilter").value;
  const members=snapshot.students.filter(r=>selection==="*"||examGroup(r)===selection);
  const counts={all:members.length,waiting:0,working:0,done:0,attention:0};
  for(const row of snapshot.students)row.issues=signals(row);
  for(const row of members){
    counts[category(row)]++;
    if(row.issues.length)counts.attention++;
  }
  $("navAlerts").hidden=!counts.attention||!$("desk").hidden;
  $("navAlerts").textContent=" · Внимание "+counts.attention;
  if($("desk").hidden)return;
  for(const btn of filterButtons){
    btn.querySelector("b").textContent=counts[btn.dataset.filter];
    btn.classList.toggle("attention",btn.dataset.filter==="attention"&&counts.attention>0);
    btn.setAttribute("aria-pressed",String(filter===btn.dataset.filter));
  }
  const rows=members.filter(r=>(filter==="all"||(filter==="attention"?r.issues.length:category(r)===filter))&&studentLabel(r).toLocaleLowerCase().includes(query));
  const order=$("sort").value;
  if(order==="time")rows.sort((a,b)=>(category(a)==="working"?a.deadline:Infinity)-(category(b)==="working"?b.deadline:Infinity));
  if(order==="ticket")rows.sort((a,b)=>(a.ticket??99)-(b.ticket??99));
  if(order==="urgent")rows.sort((a,b)=>Number(!!b.issues.length)-Number(!!a.issues.length));
  const grid=mode?mode==="grid":counts.all>=13;
  $("cards").hidden=!grid||!rows.length;
  $("tableView").hidden=grid||!rows.length;
  $("gridMode").setAttribute("aria-pressed",String(grid));
  $("listMode").setAttribute("aria-pressed",String(!grid));
  reconcile(grid?$("cards"):$("roster"),rows,grid?card:rosterRow);
  $("empty").hidden=!!rows.length;
  $("empty").textContent=counts.all?"Нет участников по этому фильтру.":"Здесь появятся зарегистрированные студенты.";
  updateClocks();
}
const commonRules=$("startRules").textContent;
function renderPhase(){
  const slot=currentSession(),opened=slot?.openedAt!=null,closed=slot?.closedAt!=null;
  const msg=closed?"Завершён · "+time(slot.closedAt):opened?"Экзамен открыт · "+time(slot.openedAt):"Ожидает запуска";
  const phase=!scheduled()?msg:!slot?"Выберите группу из расписания":slot.group+" · "+
    (closed?"Завершён":serverTime()<slot.startsAt?"Выдача ещё не началась":
    serverTime()>=slot.endsAt?(opened?"Выдача закрыта, работы продолжаются":"Выдача закрыта"):opened?"Экзамен открыт":"Можно начать экзамен");
  if($("phase").textContent!==phase)$("phase").textContent=phase;
  $("phase").classList.toggle("opened",opened&&!closed);
  const rules=!scheduled()?commonRules:
    (slot?"Выдача по Москве · "+slotWindow(slot)+". ":"")+
    "Для допуска нажмите на группу рядом с логином и подтвердите её. Каждый получит 90 минут с момента выдачи билета.";
  if($("startRules").textContent!==rules)$("startRules").textContent=rules;
  $("startRules").hidden=scheduled()?closed:opened;
  $("launch").hidden=opened||closed;
  $("launch").disabled=busy||!connected||!inWindow(slot);
  $("finish").hidden=closed||!opened;
  const finishLabel=scheduled()?"Завершить для группы":"Завершить для всех";
  if($("finish").textContent!==finishLabel)$("finish").textContent=finishLabel;
}

function view(page,id){
  const desk=page==="desk";
  if(desk&&$("saved").textContent.includes("Не сохранено")&&!confirm("Перейти к группе без сохранения оценки?"))return;
  sessionStorage.examView=page;
  $("desk").hidden=!desk;
  $("journal").hidden=desk;
  $("deskTab").setAttribute("aria-pressed",String(desk));
  $("journalTab").setAttribute("aria-pressed",String(!desk));
  if(!desk){
    $("review").hidden=true;
    refresh(id??sessionStorage.examSelection);
  }else{
    ++reviewSeq;
    if(!fetching)poll();
  }
  renderRoster();
  window.scrollTo(0,0);
}
$("deskTab").onclick=()=>{if($("desk").hidden)view("desk");};
$("journalTab").onclick=()=>{if($("journal").hidden)view("journal");};
$("find").oninput=renderRoster;
$("sort").onchange=renderRoster;
for(const next of ["list","grid"]){
  $(next+"Mode").onclick=()=>{mode=sessionStorage.deskMode=next;renderRoster();};
}
for(const btn of filterButtons)btn.onclick=()=>{
  filter=btn.dataset.filter;
  if(filter==="all")$("find").value="";
  renderRoster();
  if($("desk").getBoundingClientRect().top<0)window.scrollTo(0,0);
};

function summary(r){
  const last=r.lastAt?clockText(r.lastAt):"нет данных";
  const saved=r.lastSave?clockText(r.lastSave):"пока нет";
  return "Заполнено "+r.filled+"/3 · Замены "+r.swaps+"/2 · Добавлено "+r.extraMinutes+" мин. Последний сигнал в "+last+". Сохранение: "+saved+".";
}
function previewTime(){
  if(!selectedAttempt)return;
  const minutes=$("minutes").valueAsNumber;
  const valid=$("minutes").validity.valid;
  for(const btn of $("increments").children){
    const value=String(minutes===Number(btn.dataset.min));
    if(btn.getAttribute("aria-pressed")!==value)btn.setAttribute("aria-pressed",value);
  }
  const left=selectedAttempt.deadline-serverTime();
  $("newDeadline").textContent=left<=0?"Время истекло.":valid?
    "Срок сдачи "+clockText(selectedAttempt.deadline)+" → "+clockText(selectedAttempt.deadline+minutes*60000):"Введите от 1 до 90 целых минут.";
  $("extendNow").disabled=busy||!connected||!valid||left<=0||!selectedAttempt.current;
  $("extendNow").textContent=valid?"Добавить "+minutes+" мин":"Добавить время";
}
function updateDialogs(){
  if(!snapshot)return;
  renderSchedules();
  const slot=currentSession();
  const members=snapshot.students.filter(r=>!scheduled()||examGroup(r)===slot?.group);
  const working=members.filter(r=>category(r)==="working"),missing=working.filter(hasGap);
  $("finishInfo").textContent="Ещё пишут: "+working.length+". Из них без сигнала ≥ 20 с: "+missing.length+
    ". Без билета: "+members.filter(s=>s.id==null).length+".";
  const mayFinish=slot?.openedAt!=null&&slot?.closedAt==null;
  $("finishNow").disabled=busy||!connected||!mayFinish;
  $("finish").disabled=busy||!connected||!mayFinish;
  $("launch").disabled=busy||!connected||!inWindow(slot);
  $("groupSave").disabled=busy||!connected;
  if(!selectedAttempt)return;
  const r=snapshot.students.find(s=>s.id===selectedAttempt.id);
  selectedAttempt.current=!!r&&r.deadline===selectedAttempt.deadline&&r.finished==null;
  $("studentInfo").textContent=summary(r||selectedAttempt);
  $("studentAlerts").textContent=!connected?"Нет связи с пультом. Дождитесь подключения.":!selectedAttempt.current?"Попытка изменилась. Откройте её заново.":r.issues.join(" · ");
  previewTime();
}
$("minutes").oninput=previewTime;
for(const btn of $("increments").children)btn.onclick=()=>{
  $("minutes").value=btn.dataset.min;
  previewTime();
};
$("finish").onclick=()=>{
  const slot=currentSession();
  if(!slot || !slot.openedAt || slot.closedAt!=null)return;
  $("finishTitle").textContent=scheduled()?"Завершить экзамен для группы "+slot.group+"?":"Завершить экзамен для всех групп?";
  $("finishNow").textContent=$("finish").textContent;
  $("finishNote").textContent="Сервер сдаст последние сохранённые ответы "+(scheduled()?"студентов этой группы":"всех, кто ещё пишет")+". Несохранённые изменения могут не попасть в работу. Выдача билетов закроется.";
  $("finishError").textContent="";
  updateDialogs();$("finishDialog").showModal();
};
for(const dialog of document.querySelectorAll("dialog")){
  dialog.querySelector("[data-cancel]").onclick=()=>{if(!busy)dialog.close();};
  dialog.oncancel=e=>{if(busy)e.preventDefault();};
}
$("extendDialog").onclose=()=>{selectedAttempt=null;};
function flash(text){
  clearTimeout(flashTimer);$("feedback").textContent=text;
  flashTimer=setTimeout(()=>{$("feedback").textContent="";},5500);
}
function display(data){
  snapshot=data;
  receivedAt=performance.now();
  connected=true;
  if($("controls").hidden){
    $("controls").hidden=false;
    $("entry").hidden=true;
    view(sessionStorage.examView==="journal"?"journal":"desk");
  }
  $("sync").textContent="Обновлено в "+clockText(snapshot.now);
  $("sync").classList.remove("offline");
  renderRoster();
  updateDialogs();
  // Only reload a waiting result when it is ready, never a teacher's editing form.
  if(!$("journal").hidden&&!$("review").hidden&&item&&!item.auto&&!item.manual){
    const row=snapshot.students.find(s=>s.id===item.id);
    if(!row||!row.checking)refresh(item.id);
  }
  if(currentSession()?.closedAt!=null&&$("finishDialog").open)$("finishDialog").close();
}
async function poll(){
  if(fetching||busy)return;
  if(!sessionActive)return;
  clearTimeout(pollTimer);
  const controller=new AbortController();
  fetching=controller;
  const stop=setTimeout(()=>controller.abort(),6000);
  try{
    const response=await window.examRequest("/desk",{signal:controller.signal});
    if(controller!==fetching)return;
    if(response.status===401 || response.status===403){
      sessionActive=false;
      for(const dialog of document.querySelectorAll("dialog[open]"))dialog.close();
      $("desk").hidden=$("journal").hidden=$("controls").hidden=true;
      window.examMessage("Доступ к пульту не подтверждён. Войдите снова.");
      return;
    }
    if(!response.ok)throw Error();
    const data=await response.json();
    if(controller===fetching)display(data);
  }catch{
    if(controller!==fetching)return;
    connected=false;
    if($("controls").hidden)window.examMessage("Нет связи с сервером. Повторяем подключение…");
    $("sync").textContent="Нет связи · данные могут устареть";
    $("sync").classList.add("offline");
    updateDialogs();
  }finally{
    clearTimeout(stop);
    if(fetching===controller){
      fetching=false;
      if(sessionActive)pollTimer=setTimeout(poll,2000);
    }
  }
}
async function manage(action,body,dialog,message){
  if(busy||!connected)return;
  const scheduleAction=action==="schedule"||action==="unschedule";
  const error=$(scheduleAction?"scheduleError":dialog?action+"Error":"deskError");
  error.textContent="";
  busy=true;
  if(fetching)fetching.abort();
  fetching=false;
  clearTimeout(pollTimer);
  updateDialogs();
  try{
    const response=await window.examRequest("/"+action,{method:"POST",body:JSON.stringify(body),signal:AbortSignal.timeout(8000)});
    const data=await response.json();
    if(!response.ok){
      error.textContent=data.error||"Действие недоступно. Проверьте вход в пульт.";
      return;
    }
    if(dialog)dialog.close();
    if(action==="schedule")$("scheduleForm").reset();
    if(data.students)display(data);
    else display({...snapshot,now:serverTime(),openedAt:data.openedAt});
    flash(message);
  }catch{
    connected=false;
    error.textContent="Нет подтверждения от сервера. Сверьте состояние перед повторной попыткой.";
  }finally{
    busy=false;
    updateDialogs();
    poll();
  }
}
$("launch").onclick=()=>{
  const slot=currentSession();
  if(!inWindow(slot))return;
  manage("launch",scheduled()?{group:slot.group}:{},null,scheduled()?slot.group+" · Допущенные студенты могут получать билеты.":"Студенты могут получать билеты.");
};
$("finishForm").onsubmit=e=>{
  e.preventDefault();
  const slot=currentSession();
  if(!slot||$("finishNow").disabled)return;
  manage("finish",{openedAt:slot.openedAt,group:scheduled()?slot.group:undefined},$("finishDialog"),"Экзамен завершён. Работы доступны в журнале.");
};
$("extendForm").onsubmit=e=>{
  e.preventDefault();
  if(!selectedAttempt?.current||$("extendNow").disabled)return;
  const {id,deadline,login}=selectedAttempt, minutes=$("minutes").valueAsNumber;
  manage("extend",{id,deadline,minutes,reason:$("reason").value},$("extendDialog"),login+" · Добавлено "+minutes+" мин.");
};
document.addEventListener("visibilitychange",()=>{if(!document.hidden)poll();});
setInterval(updateClocks,500);
poll();
