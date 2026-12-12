"use strict";
const $ = id => document.getElementById(id);
let attempts = [], item, sessionActive=true, grading=false, dirtyGrade=false;
const initialView=new URLSearchParams(location.search).get("view");
function discardGrade(){
  if(grading || (dirtyGrade && !confirm("Изменения оценки и комментария не сохранены. Продолжить без сохранения?")))return false;
  dirtyGrade=false;
  return true;
}
window.addEventListener("beforeunload",event=>{
  if(dirtyGrade||grading||[...admissions.values()].some(d=>d.touched && hasChanges(d))){
    event.preventDefault();event.returnValue=true;
  }
});
const node=(tag,text)=>{const n=document.createElement(tag);n.textContent=text;return n;};
const parts=["Теория","Разбор","Код"], limits=[2,3,5];
let reviewPart=0;
const awaitingSync=new WeakMap();
const pointInputs=()=>[...$("answers").querySelectorAll("input[type=number]")];
const canGrade=()=>!awaitingSync.has(item) && Boolean(item?.auto||item?.manual);
const formatPoint=n=>n.toLocaleString("ru-RU");
function preview(){
  const inputs=pointInputs();
  if(!canGrade() || inputs.length!==3 || inputs.some(f=>!f.validity.valid))return;
  const [a,b,c]=inputs.map(f=>f.valueAsNumber);
  const sum=a+b+c;
  const calculated=sum<5||c<2?2:sum>=9?5:sum>=7?4:3;
  const grade=$("mark").value||calculated;
  $("score").textContent=formatPoint(sum)+" / 10 · Оценка "+grade;
  $("mark").options[0].textContent="По баллам — "+calculated;
  inputs.forEach((f,i)=>{
    const edit=$("breakdown").children[i];
    edit.querySelector("strong").textContent=formatPoint(f.valueAsNumber)+" / "+limits[i];
  });
}
function displayPart(index,focus=false){
  reviewPart=index;
  const final=index===3;
  for(const section of $("answers").children)section.hidden=Number(section.dataset.part)!==index;
  for(const b of $("reviewSteps").children){
    if(Number(b.dataset.step)===index)b.setAttribute("aria-current","step");
    else b.removeAttribute("aria-current");
  }
  $("gradeSummary").hidden=!final;
  $("prevPart").hidden=index===0;
  $("nextPart").hidden=final;
  $("nextPart").textContent=index===2?"К итогу →":"К заданию "+(index+2)+" →";
  $("saveGrade").hidden=!final||!canGrade();
  updateWorkActions();
  if(final)preview();
  if(focus){
    const card=final?$("gradeSummary"):$("answers").children[index];
    card.querySelector("h2").focus({preventScroll:true});
    $("reviewSteps").scrollIntoView({block:"start"});
  }
}
function validPoints(){
  if(!canGrade())return true;
  const inputs=pointInputs();
  const invalid=inputs.findIndex(f=>!f.validity.valid);
  if(invalid<0)return inputs.length===3;
  if(invalid!==reviewPart)displayPart(invalid);
  inputs[invalid].reportValidity();
  return false;
}
function goToPart(index){
  if(grading || !item || index<0 || index>3 || !validPoints())return;
  displayPart(index,true);
}
for(const button of $("reviewSteps").children)button.onclick=()=>goToPart(Number(button.dataset.step));
$("prevPart").onclick=()=>goToPart(reviewPart-1);
$("nextPart").onclick=()=>goToPart(reviewPart+1);
$("grading").onkeydown=e=>{
  if(e.key==="Enter" && e.target.type==="number"){
    e.preventDefault();
    if(!e.repeat && !e.isComposing)goToPart(reviewPart+1);
  }
};
function scoreField(i){
  const max=limits[i], saved=item.manual?.points[i], suggested=item.auto?.points?.[i];
  const box=node("div","");
  box.className="point-field";
  const label=node("label","Балл за задание");
  label.htmlFor="points"+i;
  const input=node("input","");
  Object.assign(input,{id:label.htmlFor,type:"number",min:0,max,step:0.5,required:true,value:saved??suggested??0});
  input.setAttribute("inputmode","decimal");
  input.setAttribute("aria-describedby","range"+i);
  const range=node("span","из "+max);
  range.id="range"+i;
  const info=node("small",saved!=null?"Сохранено — "+formatPoint(saved):
    suggested!=null?"Автопроверка — "+formatPoint(suggested):"Проверьте вручную");
  const controls=node("div","");
  controls.append(input,range);
  box.append(label,controls,info);
  return box;
}
function scores(){
  const {auto,manual}=item;
  const syncing=awaitingSync.has(item);
  $("retry").hidden=syncing||!!manual||!auto?.error;
  $("saved").textContent=manual&&!syncing?"Сохранено":"";
  $("hint").hidden=!syncing && (!!manual||Boolean(auto&&!auto.error));
  $("hint").textContent=syncing?"Изменения приняты. Обновите журнал, чтобы увидеть результат.":
    auto?.error||"Идёт проверка Java. Баллы появятся, когда она завершится.";
  $("finalFields").hidden=!canGrade();
  $("mark").value=manual?.override??"";
  $("comment").value=manual?.comment||"";
  $("breakdown").replaceChildren();
  parts.forEach((name,i)=>{
    const edit=node("button","");
    edit.type="button";
    edit.append(node("span",name),node("strong","—"));
    edit.onclick=()=>goToPart(i);
    $("breakdown").append(edit);
  });
  $("history").hidden=!item.history.length;
  $("history").replaceChildren(node("summary","Заменённые билеты · "+item.swaps));
  item.history.forEach(h=>$("history").append(node("pre","Билет "+h.ticket+" · "+time(h.at)+String.fromCharCode(10)+h.answers.join(String.fromCharCode(10)))));
}
const time = value => new Date(value).toLocaleString("ru-RU",{timeZone:"Europe/Moscow"});
function duration(ms) {
  const s = Math.floor(ms/1000);
  return s>=60 ? Math.floor(s/60)+" мин "+s%60+" с" : s+" с";
}
// Keep the examination login for verification and search, never add profile
// data to the grade payload or the answers export.
let journalFilter="all",reviewTarget=null,hasNextWork=false;
let listPosition=0,returnId=null,deskWorkKey="",progressKey="",loadingWorks=false;
const workGroup=a=>a.examGroup||a.ownerGroup||"";
const workKey=a=>JSON.stringify([a.id,a.owner]);
const groupText=group=>group.replace(/^PILOT-Java-/i,"Тест · ")||"Без группы";
const topic=a=>a.ticket.title.replace(/^\s*Билет\s*№?\s*\d+\s*[.:–—-]?\s*/iu,"").trim();
const workState=a=>a.manual?"manual":a.auto?"pending":"queue";
const needsAttention=a=>!a.manual && Boolean(a.auto?.error||a.reviewReasons?.length);
const norm=text=>String(text).toLocaleLowerCase("ru").replace(/ё/g,"е").trim();
const stateButtons=[...$("workStates").querySelectorAll("button")];
const workTime=new Intl.DateTimeFormat("ru-RU",{timeZone:"Europe/Moscow",day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit"});
function workNames(){
  return new Map(snapshot.students.filter(s=>s.id!=null && s.profileName?.trim())
    .map(s=>[JSON.stringify([s.id,s.login]),s.profileName.trim()]));
}
function workName(a,names){
  const login=a.owner||"";
  const match=/^java_([a-f0-9]{6})[a-f0-9]+$/i.exec(login);
  return names.get(workKey(a))||a.sample||(match?"Участник · "+match[1].toUpperCase():login)||"Участник";
}
function journalRow(a,names,duplicates){
  const tr=document.createElement("tr");
  tr.dataset.id=a.id;
  const name=workName(a,names),group=workGroup(a);
  const state=workState(a), result=a.manual||a.auto;
  const cell=text=>{
    const td=node("td",text);
    td.dataset.label=$("workTable").tHead.rows[0].cells[tr.cells.length].textContent;
    tr.append(td);return td;
  };
  const person=cell("");
  person.append(node("strong",name));
  person.title=a.owner||name;
  if(duplicates.has(name) && a.owner)person.append(node("small",a.owner));
  const finished=node("small",workTime.format(a.finished));
  finished.title="Сдано "+time(a.finished)+" МСК";
  person.append(finished);
  const cohort=cell(groupText(group));
  cohort.title=group||"Без группы";
  const ticket=cell("");
  ticket.append(node("strong","№ "+a.ticket.id),node("span",topic(a)));
  const status=cell("");
  const tag=node("span",state==="manual"?"Оценено":state==="queue"?"В очереди":a.auto.error?"Сбой проверки":"К проверке");
  tag.className="work-tag "+(needsAttention(a)?"attention":state);
  status.append(tag);
  if(needsAttention(a)){
    const why=node("small",a.reviewReasons?.[0]||"Нужна ручная проверка");
    why.title=(a.reviewReasons||[]).join(". ");
    status.append(why);
  }
  const points=result?.points?.reduce((total,x)=>total+x,0);
  cell(points==null?"—":points.toLocaleString("ru-RU")+" / 10");
  const mark=cell(result?.mark??"—");
  mark.title=state==="manual"?"Оценка преподавателя":points==null?"Оценки пока нет":"Предварительная оценка";
  const open=node("button","Открыть");
  open.className="openWork secondary";
  open.setAttribute("aria-label","Открыть работу · "+name+" · билет № "+a.ticket.id);
  cell("").append(open);
  tr.onclick=event=>{
    if(!event.target.closest("button") && window.getSelection()?.toString())return;
    if(grading || $("journalList").hidden)return;
    listPosition=window.scrollY;
    returnId=a.id;
    route("push","journal",null,a.id);
    ++reviewSeq;
    loadingWorks=false;
    $("status").textContent="";
    show(a.id,true);
  };
  return tr;
}
function renderJournal(){
  const names=workNames();
  const group=$("journalGroup").value;
  const q=norm($("journalSearch").value);
  const number=/^(?:билет\s*)?№?\s*0*(\d+)$/i.exec(q);
  const seen=new Set(),duplicates=new Set();
  for(const a of attempts){
    const name=workName(a,names);
    if(seen.has(name))duplicates.add(name);
    seen.add(name);
  }
  const groups=[...new Set(attempts.map(workGroup))].sort((a,b)=>a.localeCompare(b,"ru",{numeric:true}));
  // A group that just lost its last result must not silently show other groups.
  if(group!=="*" && !groups.includes(group))groups.push(group);
  const groupKey=JSON.stringify(groups);
  if($("journalGroup").dataset.key!==groupKey){
    $("journalGroup").dataset.key=groupKey;
    $("journalGroup").replaceChildren(new Option("Все группы","*"),...groups.map(g=>new Option(groupText(g),g)));
    $("journalGroup").value=group;
  }
  const matches=attempts.filter(a=>{
    if(group!=="*" && workGroup(a)!==group)return false;
    if(!q)return true;
    if(number)return Number(number[1])===Number(a.ticket.id);
    return norm([workName(a,names),a.owner,workGroup(a),a.ticket.title].join(" ")).includes(q);
  });
  const inFilter=(a,f)=>f==="all"||(f==="attention"?needsAttention(a):workState(a)===f);
  for(const button of stateButtons){
    const key=button.dataset.jfilter;
    button.setAttribute("aria-pressed",String(key===journalFilter));
    button.querySelector("b").textContent=matches.filter(a=>inFilter(a,key)).length;
  }
  const rows=matches.filter(a=>inFilter(a,journalFilter));
  const focused=document.activeElement.closest("#attempts tr")?.dataset.id;
  $("attempts").replaceChildren(...rows.map(a=>journalRow(a,names,duplicates)));
  if(focused)focusRow(focused);
  $("journalCount").textContent="Показано "+rows.length+" из "+attempts.length;
  $("workTable").hidden=!rows.length;
  $("journalEmpty").hidden=!!rows.length;
  $("journalEmpty").textContent=attempts.length?"Нет работ по этим условиям. Измените поиск или сбросьте фильтры.":"Пока нет сданных работ.";
  $("clearJournal").disabled=group==="*" && !q && journalFilter==="all";
}
function focusRow(id){
  const row=Array.from($("attempts").rows).find(r=>r.dataset.id===String(id));
  (row?.querySelector("button")||$("journalTitle")).focus({preventScroll:true});
}
// Search and status filters belong to the list. Review the whole exam group
// in journal order, including submissions added before our current position.
function nextUngraded(current){
  const group=workGroup(current);
  if(!group)return null;
  const start=attempts.indexOf(current);
  if(start<0)return null;
  for(let offset=1;offset<attempts.length;offset++){
    const candidate=attempts[(start+offset)%attempts.length];
    if(candidate.id!==current.id && workGroup(candidate)===group && workState(candidate)==="pending")return candidate;
  }
  return null;
}
function updateWorkActions(){
  const next=hasNextWork && !awaitingSync.has(item);
  $("nextWork").hidden=reviewPart!==3 || !next;
  $("nextWork").textContent=item.manual?"Следующая работа →":"Пропустить";
  $("saveGrade").textContent=next?"Сохранить и продолжить →":"Сохранить оценку";
}
function updateGroupProgress(fromDesk=false){
  progressKey=journalKey();
  const group=workGroup(item);
  $("groupProgress").hidden=!group;
  if(!group){hasNextWork=false;updateWorkActions();return;}
  // An incoming submission must not overwrite edits or fetch everyone's answers.
  const rows=fromDesk
    ?snapshot.students.filter(s=>s.finished!=null && examGroup(s)===group)
    :attempts.filter(a=>workGroup(a)===group);
  const left=rows.filter(r=>!(fromDesk?r.graded:r.manual));
  const waiting=left.filter(r=>fromDesk?r.checking:!r.auto);
  hasNextWork=left.some(r=>r.id!==item.id && (fromDesk?!r.checking:r.auto));
  updateWorkActions();
  const key=[rows.length,left.length,waiting.length].join("/");
  if($("groupProgress").dataset.counts===key)return;
  $("groupProgress").dataset.counts=key;
  $("reviewsLeft").textContent=left.length;
  $("groupTotal").textContent=rows.length;
  $("checkedBar").max=rows.length||1;
  $("checkedBar").value=rows.length-left.length;
  $("groupWaiting").hidden=!waiting.length;
  $("groupWaiting").textContent="Из них на автопроверке — "+waiting.length;
  $("groupDone").hidden=left.length!==0;
}
function setJournalScreen(detail){
  $("journalList").hidden=$("journalTitle").hidden=detail;
  $("backToWorks").hidden=$("review").hidden=!detail;
}
function returnToWorks(record=true){
  ++reviewSeq;
  loadingWorks=false;
  if(record)route("replace","journal");
  item=null;reviewTarget=null;
  $("status").textContent="";
  renderJournal();
  setJournalScreen(false);
  window.scrollTo(0,listPosition);
  focusRow(returnId);
}
$("journalSearch").oninput=$("journalGroup").onchange=renderJournal;
for(const b of stateButtons)b.onclick=()=>{journalFilter=b.dataset.jfilter;renderJournal();};
$("clearJournal").onclick=()=>{
  $("journalSearch").value="";$("journalGroup").value="*";journalFilter="all";renderJournal();
  $("journalSearch").focus();
};
function leaveWork(){
  if(!discardGrade())return;
  if(window.history.state?.fromList)window.history.back();
  else returnToWorks();
}
$("backToWorks").onclick=leaveWork;
$("nextWork").onclick=()=>{
  if(!hasNextWork || loadingWorks || !discardGrade())return;
  refresh(item.id,false,true);
};
function show(id,focus=false) {
  $("gradeNotice").textContent="";
  if(item?.id!==id){
    reviewPart=0;
    $("reviewDetails").open=$("history").open=false;
  }
  dirtyGrade=false;
  item=attempts.find(a=>a.id===id);
  if(!item){returnToWorks();$("status").textContent="Работа больше не доступна. Выберите другую из списка.";return;}
  reviewTarget=item.id;
  setJournalScreen(true);
  updateGroupProgress();
  $("reviewStudent").textContent=workName(item,workNames());
  $("workIdentity").textContent=[workGroup(item)||"Без группы",item.owner].filter(Boolean).join(" · ");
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
  $("heading").textContent=["Билет № "+item.ticket.id,topic(item)].filter(Boolean).join(" · ");
  $("when").textContent="Начало "+time(item.started)+" · Сдача "+time(item.finished)+" МСК"+(item.forced?" · Завершено преподавателем":item.expired?" · Время истекло":"");
  $("answers").replaceChildren();
  const prompts=[item.ticket.theory, "Укажите точный вывод программы и объясните ход выполнения.", item.ticket.task];
  for (const [i,prompt] of prompts.entries()) {
    const section=document.createElement("section");
    section.dataset.part=i;
    const h=node("h2","Задание "+(i+1)+" из 3 · "+parts[i]);
    h.tabIndex=-1;
    section.append(h,node("p",prompt));
    if(i===1)section.append(node("pre",item.ticket.java));
    const answer=item.answers[i]||"";
    const text=node(i===2?"pre":"p",answer.trim()?answer:"Нет ответа");
    text.className="answer";
    section.append(node("h3","Ответ ученика"),text);
    const help=node("details","");
    help.append(node("summary",i===2?"Проверка кода":"Сверить с ключом"));
    if(i<2){
      help.append(node("pre",i?item.key.expected+"\n"+item.key.why:item.key.theory),
        node("p","Сверьте смысл ответа с ключом. Совпадения терминов недостаточно."));
    }else{
      help.append(node("p","Попросите объяснить одну строку решения и предсказать результат для граничных данных."));
    }
    if(item.auto?.reasons?.[i])help.append(node("p",item.auto.reasons[i]));
    section.append(help);
    if(canGrade())section.append(scoreField(i));
    $("answers").append(section);
  }
  displayPart(reviewPart);
  $("leaves").textContent=item.leaves; $("visible").textContent=duration(item.visible);
  $("hidden-time").textContent=duration(item.hidden); $("unknown").textContent=duration(item.unknown);
  if(focus){window.scrollTo(0,0);$("reviewStudent").focus({preventScroll:true});}
}
function journalKey(){
  return JSON.stringify(snapshot.students.filter(r=>r.finished!=null).map(r=>[r.id,r.login,r.graded,r.checking,r.profileName,examGroup(r)]));
}
async function refresh(target=reviewTarget,quiet=false,skip=false){
  if($("journal").hidden || dirtyGrade || !sessionActive) return;
  const seq=++reviewSeq;
  const key=journalKey();
  loadingWorks=true;
  if(!quiet)$("status").textContent="Загружаем работы…";
  try {
    const response=await window.examRequest("/state",{});
    if(response.status===401 || response.status===403){endTeacherSession();return;}
    if(!response.ok) throw Error();
    const data=await response.json();
    if(seq!==reviewSeq || $("journal").hidden || dirtyGrade || !sessionActive) return;
    const previous=item;
    const sync=awaitingSync.get(previous);
    const current=data.attempts.find(a=>a.id===target);
    if(sync && current && (workKey(current)!==workKey(previous) || !(current.gradeRev>previous.gradeRev)
      || (sync==="grade" && !current.manual)))throw Error();
    attempts=data.attempts;
    deskWorkKey=key;
    $("status").textContent="";
    renderJournal();
    if(target!=null){
      const advance=(skip || sync==="grade") && current && previous &&
        workKey(current)===workKey(previous) && workGroup(current)===workGroup(previous);
      const next=advance && nextUngraded(current);
      if(next){
        returnId=next.id;
        route("replace","journal",null,next.id);
        show(next.id,true);
      }else show(target,previous?.id!==target);
      if(sync==="grade" && current){
        $("gradeNotice").textContent="Оценка сохранена · "+workName(current,workNames())+" — "+current.manual.mark;
      }
    }else setJournalScreen(false);
  } catch {
    if(seq===reviewSeq)$("status").textContent="Не удалось обновить работы. Проверьте соединение и нажмите «Обновить».";
  } finally {if(seq===reviewSeq)loadingWorks=false;}
}
$("refresh").onclick=()=>{if(discardGrade())refresh();};
$("exit").onclick=()=>{if(discardGrade())window.leaveExam();};
$("grading").oninput=()=>{
  dirtyGrade=true;
  $("gradeNotice").textContent="";
  if(reviewPart===3)preview();
  $("saved").textContent="Не сохранено";
};
async function submitGrade(retry){
  if(grading || !canGrade() || (retry && (!item.auto?.error || item.manual || !discardGrade())))return;
  if(!retry && (reviewPart!==3 || !validPoints() || !$("comment").reportValidity()))return;
  grading=true;
  ++reviewSeq;
  loadingWorks=false;
  const current=item;
  const controls=document.querySelectorAll("#grading :is(input,textarea,select,button), #backToWorks, #refresh, #deskTab, #exit");
  controls.forEach(c=>c.disabled=true);
  $("saved").textContent=" Сохраняем…";
  try{
    const response=await window.examRequest("/grade",{method:"POST",body:JSON.stringify({
      id:current.id,rev:current.gradeRev,retry,points:pointInputs().map(f=>f.valueAsNumber),
      override:Number($("mark").value)||null,comment:$("comment").value
    })});
    if(response.status===409){
      $("saved").textContent=" Работа уже изменилась. Скопируйте свой комментарий и обновите журнал.";
      return;
    }
    if(!response.ok)throw Error();
    dirtyGrade=false;
    $("saved").textContent=retry?" В очереди на проверку":" Сохранено";
    // Remember the acknowledged action across a failed /state read. Only a
    // fresh, matching revision can advance the group, never another POST.
    awaitingSync.set(current,retry?"retry":"grade");
    await refresh(current.id);
    // A confirmed write followed by a failed read must not reuse an old gradeRev.
    if(item===current && sessionActive){
      deskWorkKey="";
      show(current.id);
    }
    poll();
  }catch{$("saved").textContent=" Нет подтверждения. Сверьте работу перед повторной отправкой.";}
  finally{grading=false;controls.forEach(c=>c.disabled=false);}
}
$("grading").onsubmit=e=>{e.preventDefault();submitGrade(false);};
$("retry").onclick=()=>submitGrade(true);
$("export").onclick=async()=>{
  $("export").disabled=true;
  try{
  const response=await window.examRequest("/state",{});
  if(!response.ok){$("status").textContent="Войдите снова.";return;}
  const data=(await response.json()).attempts.map(({id,sample,ticket,answers,auto,manual,expired,forced,extraMinutes,history})=>({id,sample,ticket,answers,auto,manual,expired,forced,extraMinutes,history}));
  const link=document.createElement("a");
  link.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));
  link.download="java-exam.json";link.click();setTimeout(()=>URL.revokeObjectURL(link.href),10000);
  }catch{$("status").textContent="Не удалось скачать работы. Проверьте соединение и повторите выгрузку.";}
  finally{$("export").disabled=false;}
};

// Live dashboard: only summaries are polled. An open review keeps its own draft.
let reviewSeq=0, snapshot=null, receivedAt=0, filter="all", pollTimer, fetching=false, busy=false;
const viewKey=window.createDemoExam?"textbook-showcase-view":"examView";
const modeKey=window.createDemoExam?"textbook-showcase-mode":"deskMode";
let mode=sessionStorage[modeKey], selectedAttempt, flashTimer, connected=false;
const filterButtons=[...document.querySelectorAll("[data-filter]")];
const clockText=t=>new Date(t).toLocaleTimeString("ru-RU",{hour12:false,timeZone:"Europe/Moscow"});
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
const slotWindow=s=>moscow(s.startsAt)+" — "+(inputTime(s.startsAt).slice(0,10)===inputTime(s.endsAt).slice(0,10)?
  inputTime(s.endsAt).slice(11):moscow(s.endsAt));
const issueWindowMs=90*60*1000;
const presetGroups=["КСП 242","КСП 243","КСП 245","КСП 246","КСП 247"];
const selectedGroup=()=>$("groupOptions").querySelector("input:checked");
const scheduleGroup=()=>selectedGroup()?.value || $("scheduleGroup").value.trim().replace(/\s+/g," ");
function showGroupOptions(groups){
  const previous=selectedGroup()?.value;
  const names=[...new Set([...presetGroups,...groups.filter(Boolean)])];
  const missing=previous && !names.includes(previous);
  if(missing)$("scheduleGroup").value=previous;
  const focused=$("groupOptions").contains(document.activeElement);
  $("groupOptions").replaceChildren(...[...names,""].map(name=>{
    const label=node("label","");
    const input=document.createElement("input");
    input.type="radio";
    input.name="examGroup";
    input.value=name;
    input.required=true;
    input.checked=name===(missing?"":previous);
    if(name.length>11)label.className="long-group";
    const title=/^PILOT-/i.test(name)?"Тест · "+name:name||"Другая";
    label.append(input,node("span",title));
    return label;
  }));
  if(previous!==undefined)previewSchedule();
  if(focused)(selectedGroup()||$("groupOptions").querySelector("input")).focus({preventScroll:true});
}
let selectedDate="", monthStart=0;
const dayMs=86400000;
const dayId=ms=>new Date(ms).toISOString().slice(0,10);
const todayMSK=()=>inputTime(serverTime()).slice(0,10);
const dateLabel=(iso,options)=>new Date(iso+"T00:00:00Z").toLocaleDateString("ru-RU",{...options,timeZone:"UTC"});
const longDate=iso=>dateLabel(iso,{day:"numeric",month:"long",year:"numeric"});
function renderCalendar(month,focus=""){
  const today=todayMSK();
  const first=new Date(month+"-01T00:00:00Z");
  monthStart=first.getTime();
  const next=Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,1);
  $("monthName").textContent=first.toLocaleDateString("ru-RU",{month:"long",year:"numeric",timeZone:"UTC"}).replace(/ г\.$/,"");
  $("prevMonth").disabled=month<=today.slice(0,7);
  $("nextMonth").disabled=month>="9999-12";
  const list=$("calendarDays");
  list.replaceChildren();
  for(let t=monthStart;t<next;t+=dayMs){
    const value=dayId(t);
    const day=node("button",new Date(t).getUTCDate().toString());
    day.type="button";
    day.dataset.date=value;
    day.disabled=value<today||value>"9999-12-30";
    day.setAttribute("aria-label",longDate(value));
    day.setAttribute("aria-pressed",String(value===selectedDate));
    day.tabIndex=-1;
    if(value===today)day.setAttribute("aria-current","date");
    if(t===monthStart)day.style.gridColumnStart=String(first.getUTCDay()||7);
    list.append(day);
  }
  const cursor=[...list.children].find(d=>!d.disabled && d.dataset.date===(focus||selectedDate))||
    list.querySelector("button:enabled");
  if(cursor){cursor.tabIndex=0;if(focus)cursor.focus({preventScroll:true});}
}
function moveMonth(delta){
  const next=new Date(monthStart);
  next.setUTCMonth(next.getUTCMonth()+delta);
  renderCalendar(dayId(next).slice(0,7));
}
$("prevMonth").onclick=()=>moveMonth(-1);
$("nextMonth").onclick=()=>moveMonth(1);
$("calendarDays").onkeydown=e=>{
  const delta={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[e.key];
  if(!delta)return;
  e.preventDefault();
  const next=dayId(Date.parse(e.target.dataset.date)+dayMs*delta);
  if(next>=todayMSK() && next<="9999-12-30")renderCalendar(next.slice(0,7),next);
};
$("calendarDays").onclick=e=>{
  if(!e.target.dataset.date || e.target.disabled)return;
  selectedDate=e.target.dataset.date;
  for(const d of $("calendarDays").children){
    d.setAttribute("aria-pressed",String(d===e.target));
    d.tabIndex=d===e.target?0:-1;
  }
  previewSchedule();
};
function setScheduleDate(startsAt){
  const value=startsAt==null?"":inputTime(startsAt);
  selectedDate=value.slice(0,10);
  $("scheduleClock").value=value.slice(11);
  renderCalendar((selectedDate||todayMSK()).slice(0,7));
}
function chooseScheduleGroup(group){
  const options=Array.from($("groupOptions").querySelectorAll("input"));
  const option=options.find(r=>r.value===group)||options.find(r=>!r.value);
  option.checked=true;
  if(!option.value)$("scheduleGroup").value=group;
  const slot=slotFor(group);
  if(slot)setScheduleDate(slot.startsAt);
  previewSchedule();
}
$("groupOptions").onchange=event=>{
  if(event.target.value)chooseScheduleGroup(event.target.value);
  else previewSchedule();
};
function clockValue(){
  const m=/^(\d{1,2}):?(\d{2})$/.exec($("scheduleClock").value.trim());
  return m && Number(m[1])<24 && Number(m[2])<60 ? m[1].padStart(2,"0")+":"+m[2]:"";
}
function scheduleTimes(){
  const clock=clockValue();
  const startsAt=selectedDate && clock?Date.parse(selectedDate+"T"+clock+":00+03:00"):NaN;
  return {startsAt,endsAt:startsAt+issueWindowMs};
}
function syncScheduleControls(refreshMessage=true){
  const slot=snapshot && slotFor(scheduleGroup());
  const full=!slot && snapshot?.schedules?.length>=5;
  $("scheduleSave").disabled=busy||!connected||$("scheduleBox").hidden||slot?.openedAt!=null||full;
  if(!refreshMessage)return;
  $("scheduleTitle").textContent=slot?"Изменить время экзамена":"Новый экзамен по Java";
  $("scheduleSave").textContent=slot?"Сохранить время":"Создать экзамен";
  $("scheduleError").textContent=slot?.openedAt!=null?"Для этой группы экзамен уже начат или завершён. Выберите другую группу.":
    full?"В расписании уже пять групп. Выберите существующую группу для изменения.":"";
}
function previewSchedule(){
  const custom=selectedGroup()?.value==="";
  $("customGroup").hidden=$("scheduleGroup").disabled=!custom;
  $("scheduleGroup").required=custom;
  const {startsAt,endsAt}=scheduleTimes();
  const valid=Number.isFinite(startsAt) && endsAt<253402300800000;
  const nextDay=valid && inputTime(startsAt).slice(0,10)!==inputTime(endsAt).slice(0,10);
  $("scheduleEnd").textContent=valid ? inputTime(endsAt).slice(11,16)+(nextDay?" (+1 день)":"") : "—";
  const group=scheduleGroup();
  $("scheduleSummary").textContent=[group,selectedDate&&longDate(selectedDate),clockValue()].filter(Boolean).join(" · ")||"Выберите группу и дату";
  $("scheduleNext").textContent=!group?"Сначала выберите учебную группу.":!selectedDate?"Выберите день в календаре.":
    !clockValue()?"Укажите время начала в формате ЧЧ:ММ.":"После сохранения откроется список допуска.";
  syncScheduleControls();
}
$("scheduleClock").oninput=$("scheduleGroup").oninput=previewSchedule;
$("scheduleClock").onblur=()=>{
  const value=clockValue();
  if(value)$("scheduleClock").value=value;
  else if($("scheduleClock").value)$("scheduleError").textContent="Укажите часы от 00 до 23 и минуты от 00 до 59.";
};
let scheduleKey="",slotKey="";
function renderSchedules(){
  const slots=snapshot.schedules||[];
  const next=JSON.stringify(slots.map(s=>[s.group,s.startsAt,s.endsAt,s.openedAt]));
  syncScheduleControls(next!==slotKey);
  slotKey=next;
  $("scheduleGroups").disabled=$("scheduleClock").disabled=$("calendar").disabled=busy;
  $("newExam").disabled=busy||slots.length>=5;
  const groups=slots.map(s=>snapshot.students.filter(r=>examGroup(r)===s.group));
  const stats=groups.map(rows=>[rows.filter(r=>r.approved||r.id!=null).length,rows.length,rows.filter(r=>r.finished!=null).length]);
  const key=JSON.stringify([slots,slots.map(s=>serverTime()>=s.endsAt),stats,busy,connected]);
  if(scheduleKey===key)return;
  scheduleKey=key;
  $("scheduleCount").textContent=slots.length>=5?"Все 5 мест заняты. Можно изменить время существующего экзамена.":"";
  const list=$("scheduleList");
  list.replaceChildren();
  if(!slots.length)list.append(node("p","В расписании пока нет экзаменов. Создайте первый, чтобы выбрать группу и время."));
  for(const [index,s] of slots.entries()){
    const [approved,total,submitted]=stats[index];
    const ended=s.closedAt!=null,expired=serverTime()>=s.endsAt;
    const row=node("div","");
    row.className="session-row";
    const name=node("div","");
    const phase=ended?"Завершён":expired?"Выдача закрыта":s.openedAt!=null?"Идёт экзамен":"Ожидает запуска";
    name.append(node("strong",s.group),node("small",!total?"Студентов нет":ended?"Сдали "+submitted+" из "+total:"Допущено "+approved+" из "+total));
    const date=node("div",""),from=inputTime(s.startsAt),to=inputTime(s.endsAt);
    date.append(node("strong",longDate(from.slice(0,10))),node("small",from.slice(11)+" — "+to.slice(11)+(from.slice(0,10)!==to.slice(0,10)?" (+1 день)":"")));
    const status=node("span",phase);
    status.className="session-status "+(ended||expired?"past":s.openedAt!=null?"current":"planned");
    const actions=node("div","");
    actions.className="session-actions";
    const select=node("button","Открыть");
    select.className="secondary";
    select.onclick=()=>openDesk("group",s.group);
    actions.append(select);
    if(s.openedAt==null){
      const edit=node("button","Изменить"),remove=node("button","Удалить");
      edit.className="secondary";remove.className="remove-slot";
      edit.onclick=()=>openDesk("create",s.group);
      remove.onclick=()=>{
        if(confirm("Отменить выдачу билетов для группы "+s.group+"?"))manage("unschedule",{group:s.group},null,"Выдача отменена.");
      };
      actions.append(edit,remove);
    }
    for(const action of actions.children)action.disabled=busy||!connected;
    row.append(name,date,status,actions);list.append(row);
  }
}
$("scheduleForm").onsubmit=e=>{
  e.preventDefault();
  if(!snapshot||busy||!connected||$("scheduleSave").disabled)return;
  const group=scheduleGroup();
  const {startsAt,endsAt}=scheduleTimes();
  $("scheduleError").textContent="";
  if(!group || !selectedDate || !Number.isFinite(endsAt) || endsAt<=serverTime() || endsAt>=253402300800000){
    $("scheduleError").textContent=!group?"Выберите группу.":!selectedDate?"Выберите день в календаре.":
      !Number.isFinite(endsAt)?"Укажите время по Москве, например 10:35.":"Выберите время, для которого выдача билетов ещё не закончилась.";
    if(!selectedDate)$("calendarDays").querySelector("button:enabled")?.focus();
    else $("scheduleClock").focus();
    return;
  }
  if(!slotFor(group)&&snapshot.schedules?.length>=5){
    $("scheduleError").textContent="В расписании уже пять групп. Выберите существующую группу для изменения.";
    return;
  }
  manage("schedule",{group,startsAt,endsAt},null,group+" · "+slotWindow({startsAt,endsAt})+" МСК. Время выдачи сохранено.");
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
  const choices=snapshot.schedules.filter(s=>s.group!==editingGroup.previous && s.closedAt==null && serverTime()<s.endsAt);
  $("groupName").replaceChildren(new Option(choices.length?"Выберите группу":"Нет доступных групп",""),
    ...choices.map(s=>new Option(s.group,s.group)));
  $("groupName").disabled=!choices.length;
  $("groupTitle").textContent="Изменить группу";
  $("groupNote").textContent=choices.length?"После перевода отдельно отметьте студента в списке допуска новой группы.":
    "Сначала создайте экзамен для нужной группы в расписании.";
  $("groupSave").textContent="Перевести без допуска";
  $("groupDialog").showModal();
  $("groupSave").disabled=busy||!connected||!choices.length;
  $("groupName").focus();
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
  showGroupOptions(groups);
}
$("groupFilter").onchange=()=>{
  const group=$("groupFilter").value;
  if(group && group!=="*" && !slotFor(group)){
    openDesk("create",group);
  }else if(group==="*")openDesk("all");
  else if(group)openDesk("group",group);
  else{
    filter="all";$("find").value="";showStudents=true;
    renderRoster();updateDialogs();
  }
};
$("groupForm").onsubmit=e=>{
  e.preventDefault();
  const group=$("groupName").value.trim().replace(/\s+/g," ");
  const target=slotFor(group);
  if(!target || target.closedAt!=null || serverTime()>=target.endsAt){
    $("groupError").textContent="Выберите группу с открытой или предстоящей выдачей билетов.";
    return;
  }
  if(group===editingGroup.previous){$("groupDialog").close();return;}
  manage("group",{...editingGroup,group,approve:false},$("groupDialog"),editingGroup.login+" · "+group+". Проверьте допуск в новой группе.");
};
function showAdmission(r){
  if(busy)return;
  if(!slotFor(r.group)){editMembership(r);return;}
  $("groupFilter").value=r.group;
  $("groupFilter").onchange();
  const draft=admissions.get(r.group);
  if(!draft || $("admissionBox").hidden)return;
  draft.open=true;lastAdmission=null;renderPhase();
  const input=Array.from($("admissionList").querySelectorAll("input")).find(el=>el.dataset.login===r.login);
  input?.focus({preventScroll:true});
  input?.scrollIntoView({block:"center"});
}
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
  else if(r.finished)cells[6].textContent="Проверить смысл ответов";
  if(r.finished)cells[7].title=time(r.finished);
  if(r.id!=null){
    const button=node("button",state==="done"?"Открыть":"+ Время");
    button.setAttribute("aria-label",(state==="done"?"Открыть работу ":"Добавить время ")+r.login);
    button.className="secondary";
    button.onclick=()=>openStudent(r.login);
    cells[8].replaceChildren(button);
  }else if(scheduled()){
    const slot=slotFor(r.group);
    if(slot && (slot.closedAt!=null || serverTime()>=slot.endsAt))return tr;
    const button=node("button",slot?"К допуску":"Выбрать группу");
    button.className="secondary";
    button.onclick=()=>showAdmission(r);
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
  const slot=slotFor(r.group);
  const action=state==="working"?"Добавить время":state==="done"?"Открыть работу":
    !slot?"Выбрать группу":slot.closedAt==null && serverTime()<slot.endsAt?"К допуску":"";
  const signal=r.issues[0]?.replace(/На границе оценки · (.+) из 10/,"Граница оценки · $1/10")
    .replace("За код меньше 2 баллов при сумме от 5","Код < 2 при сумме ≥ 5")
    .replace("≤ 5 мин · есть пропуски","≤ 5 мин · пропуски");
  const tag=r.issues.length?signal+(r.issues.length>1?" · +"+(r.issues.length-1):""):
    state==="working"?"Ответы "+r.filled+"/3"+(r.extraMinutes?" · +"+r.extraMinutes+" мин":"")+" · + Время":
    state==="waiting"?(action?action+" →":"Выдача закрыта"):r.checking?"Идёт проверка":r.graded?"Оценка сохранена":"Открыть работу →";
  const info=node("span",tag);
  el.append(head,body,info);
  el.title=[studentLabel(r),r.group,...r.issues,action].filter(Boolean).join(" · ");
  if(action){
    const open=node("button","");
    open.className="tileAction";
    open.onclick=()=>state==="waiting"?showAdmission(r):openStudent(r.login);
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
// The checklist always uses the entire group, independent of dashboard filters.
// Drafts live only in this tab. The last confirmed state comes from the server.
const admissions=new Map();
let admissionListKey="", lastAdmission;
function admissionDraft(slot,members){
  const before=admissions.get(slot.group);
  const same=before && before.startsAt===slot.startsAt && before.endsAt===slot.endsAt;
  if(same && before.snapshot===snapshot)return before;
  const waiting=members.filter(r=>r.id==null).sort((a,b)=>studentLabel(a).localeCompare(studentLabel(b),"ru",{numeric:true}));
  const reviewed=!!slot.admissionReviewed || slot.openedAt!=null || members.some(r=>r.approved);
  const previous=same?before.rows:null;
  const initial=!before || (same && !before.rows.size && !before.touched);
  const rows=new Map();
  let changed=!!previous && previous.size!==waiting.length;
  for(const r of waiting){
    const old=previous?.get(r.login), approved=r.approved===true;
    if(previous && (!old || approved!==old.approved))changed=true;
    // Never preselect late arrivals or override a newer server decision.
    const allow=old && approved===old.approved && before.reviewed===reviewed ?
      old.allow : approved || (initial && !reviewed);
    rows.set(r.login,{login:r.login,profileName:r.profileName,approved,allow});
  }
  const added=previous?waiting.filter(r=>!previous.has(r.login) && !r.approved).length:0;
  const draft={
    snapshot,startsAt:slot.startsAt,endsAt:slot.endsAt,rows,reviewed,
    issued:members.length-waiting.length,
    open:same?before.open:!reviewed,
    error:same?before.error:"",
    notice:added && !initial?"Новые студенты без допуска · "+added+". Отметьте тех, кому можно выдать билет.":
      (changed && before.touched) || (before && !same)?"Список или время изменились. Проверьте галочки.":before?.notice||"",
    touched:!!(same && before.touched)
  };
  if(draft.notice && (changed || !same) && slot.openedAt==null)draft.open=true;
  admissions.set(slot.group,draft);
  return draft;
}
function hasChanges(draft){
  return !draft.reviewed || [...draft.rows.values()].some(r=>r.approved!==r.allow);
}
function tickAdmission(slot,members){
  const active=slot && slot.closedAt==null && serverTime()<slot.endsAt;
  $("admissionBox").hidden=!active;
  if(!active){
    if(slot)admissions.delete(slot.group);
    lastAdmission=null;
    return false;
  }
  if(lastAdmission?.slot===slot && lastAdmission.busy===busy && lastAdmission.connected===connected &&
     lastAdmission.snapshot===snapshot)return lastAdmission.pending;
  const draft=admissionDraft(slot,members);
  const rows=[...draft.rows.values()], total=rows.length;
  const count=rows.filter(r=>r.allow).length, skipped=total-count;
  const pending=total>0 && hasChanges(draft);
  const locked=busy||!connected;
  const label=(id,value)=>{if($(id).textContent!==value)$(id).textContent=value;};
  label("admissionTitle","Допуск · "+slot.group);
  const issued=draft.issued?"С билетом · "+draft.issued:"";
  const summary=total?(pending?"Выбрано ":"Допущено ")+count+" из "+total+(draft.issued?" без билета":""):issued?"":"В списке пока нет студентов";
  label("admissionSummary",[summary,issued,!draft.open && draft.notice?"Проверьте список":""].filter(Boolean).join("  ·  "));
  $("admissionToggle").setAttribute("aria-expanded",String(draft.open));
  $("admissionBody").hidden=!draft.open;
  label("admissionHelp",!total && draft.issued?"Все студенты уже получили билеты. Их допуск изменить нельзя.":
    !total?"Здесь появятся студенты, которые открыли раздел «Экзамен» в личном кабинете.":
    "Снимите галочки у тех, кому нельзя выдавать билет. Если кого-то нет, попросите открыть «Экзамен» в личном кабинете.");
  $("admissionActions").hidden=$("admissionList").hidden=!total;
  const all=$("admissionAll");
  all.checked=total>0 && count===total;
  all.indeterminate=count>0 && count<total;
  all.disabled=locked;
  label("admissionError",draft.error||draft.notice);
  const info=skipped?"Без допуска · "+skipped:"Выбраны все";
  label("admissionInfo",pending?info+". "+(slot.openedAt!=null?"Изменения вступят в силу после сохранения.":"Экзамен запускается отдельно."):info+". Сохранено.");
  const save=$("saveAdmission");
  save.disabled=locked||!pending;
  const revoke=!count && rows.some(r=>r.approved);
  save.classList.toggle("danger",revoke);
  label("saveAdmission",!pending?"Допуск сохранён":revoke?"Снять допуск у всех":
    !count?"Оставить всех без допуска":(draft.reviewed?"Сохранить · ":"Допустить ")+count+" из "+total);
  const key=JSON.stringify([slot.group,rows.map(r=>[r.login,r.profileName])]);
  const list=$("admissionList");
  if(key!==admissionListKey){
    admissionListKey=key;
    const focused=list.contains(document.activeElement)?document.activeElement.dataset.login:null;
    list.replaceChildren(...rows.map(r=>{
      const line=node("label",""), input=document.createElement("input");
      input.type="checkbox";
      input.dataset.login=r.login;
      const name=node("span",r.profileName||r.login);
      if(r.profileName)name.append(node("small",r.login));
      line.append(input,name);
      return line;
    }));
    if(focused)Array.from(list.querySelectorAll("input")).find(el=>el.dataset.login===focused)?.focus({preventScroll:true});
    else list.scrollTop=0;
  }
  for(const line of list.children){
    const input=line.firstChild;
    input.checked=draft.rows.get(input.dataset.login).allow;
    input.disabled=locked;
  }
  lastAdmission={snapshot,slot,busy,connected,pending};
  return pending;
}
$("admissionToggle").onclick=()=>{
  const draft=admissions.get(currentSession()?.group);
  if(draft){draft.open=!draft.open;lastAdmission=null;renderPhase();}
};
function changeAdmission(event){
  const draft=admissions.get(currentSession()?.group);
  if(!draft || busy || !connected)return;
  const input=event.target;
  const rows=input===$("admissionAll")?draft.rows.values():[draft.rows.get(input.dataset.login)];
  for(const r of rows)r.allow=input.checked;
  draft.touched=true;
  lastAdmission=null;
  draft.notice=draft.error="";
  renderPhase();
}
$("admissionAll").onchange=$("admissionList").onchange=changeAdmission;
$("saveAdmission").onclick=()=>{
  const slot=currentSession(), draft=admissions.get(slot?.group);
  if(!slot || !draft || $("saveAdmission").disabled || slot.closedAt!=null || serverTime()>=slot.endsAt)return;
  const {group,startsAt,endsAt}=slot;
  const roster=[...draft.rows.values()].map(({login,approved,allow})=>({login,approved,allow}));
  const count=roster.filter(r=>r.allow).length;
  if(!count && roster.some(r=>r.approved) && !confirm("Снять допуск у всех без билета в группе "+group+"? Уже начатые работы сохранятся."))return;
  draft.error=draft.notice="";
  manage("admission",{group,startsAt,endsAt,roster},null,group+" · Допуск сохранён. Допущено "+count+" из "+roster.length+".");
};
const commonRules=$("startRules").textContent;
function renderPhase(){
  if($("liveDesk").hidden)return;
  const slot=currentSession(),opened=slot?.openedAt!=null,closed=slot?.closedAt!=null;
  const roster=slot?snapshot.students.filter(r=>examGroup(r)===slot.group):[];
  const pending=tickAdmission(slot,roster);
  const admitted=roster.filter(r=>r.approved || r.id!=null).length;
  const preparing=slot&&!opened&&!closed&&serverTime()<slot.endsAt;
  markStep(!slot?0:preparing&&(pending||!admitted)?2:3);
  const heading=!slot?"Все студенты":closed?"Итоги экзамена":opened?"Экзамен по Java":pending||!admitted?"Допуск к экзамену":"Запуск экзамена";
  if($("groupHeading").textContent!==heading)$("groupHeading").textContent=heading;
  $("toggleRoster").hidden=!preparing;
  $("rosterPanel").hidden=!!preparing&&!showStudents;
  $("toggleRoster").setAttribute("aria-expanded",String(!$("rosterPanel").hidden));
  const toggleLabel=showStudents?"Скрыть список студентов":"Список студентов и перевод в другую группу";
  if($("toggleRoster").textContent!==toggleLabel)$("toggleRoster").textContent=toggleLabel;
  const msg=closed?"Завершён · "+time(slot.closedAt):opened?"Экзамен открыт · "+time(slot.openedAt):"Ожидает запуска";
  const phase=!scheduled()?msg:!slot?(snapshot.schedules.length?"Выберите группу из расписания":"Первый шаг · создайте экзамен"):slot.group+" · "+
    (closed?"Завершён":serverTime()>=slot.endsAt?(opened?"Выдача закрыта, работы продолжаются":"Выдача закрыта"):
    !connected?"Нет связи с пультом":opened?"Экзамен открыт":
    !roster.length?"Ожидаем студентов":pending?"Сначала сохраните допуск":!admitted?"Нет допущенных студентов":
    serverTime()<slot.startsAt?"Выдача ещё не началась":"Можно начать экзамен");
  if($("phase").textContent!==phase)$("phase").textContent=phase;
  $("phase").classList.toggle("opened",opened&&!closed);
  const rules=!slot?commonRules:"Выдача билетов · "+slotWindow(slot)+" МСК. "+
    (serverTime()>=slot.endsAt?"Новые билеты не выдаются.":
    !roster.length?"Чтобы появиться в списке, студенту нужно открыть «Экзамен» в кабинете.":
    pending?(opened?"Изменения допуска ещё не сохранены.":""):
    !admitted?"Никто не допущен. Откройте список допуска и отметьте студентов.":
    opened?"На решение даётся 90 минут с момента получения билета.":
    "Допущено "+admitted+" из "+roster.length+". В назначенное время нажмите «Начать экзамен».");
  if($("startRules").textContent!==rules)$("startRules").textContent=rules;
  $("startRules").hidden=scheduled()?closed:opened;
  $("launch").hidden=!slot||opened||closed||pending||!admitted||serverTime()>=slot.endsAt;
  $("launch").disabled=busy||!connected||!inWindow(slot)||pending||!admitted;
  $("finish").hidden=closed||!opened;
  const finishLabel=scheduled()?"Завершить для группы":"Завершить для всех";
  if($("finish").textContent!==finishLabel)$("finish").textContent=finishLabel;
}

let deskScreen="home", showStudents=false, currentStep=-1;
function markStep(step){
  if(currentStep===step)return;
  currentStep=step;
  $("examSteps").hidden=!step;
  [...$("examSteps").children].forEach((li,i)=>{
    li.classList.toggle("complete",i+1<step);
    if(i+1===step)li.setAttribute("aria-current","step");
    else li.removeAttribute("aria-current");
    li.querySelector("b").textContent=i+1<step?"✓":String(i+1);
  });
}
function route(mode,screen,group,id){
  if(!mode)return;
  const url=new URL(location.href);
  url.searchParams.set("view",screen==="create"?"create":screen==="journal"?"journal":"desk");
  const prior=window.history.state;
  const fromList=screen==="journal" && id!=null && prior?.screen==="journal" && (prior.id==null || prior.fromList===true);
  window.history[mode+"State"]({screen,group,id,fromList},"",url);
}
function openDesk(screen,group,mode="push",restore=false){
  if($("journal").hidden===false && !discardGrade())return false;
  syncGroups();
  if(screen==="group" && !slotFor(group))screen="home";
  deskScreen=screen;
  const home=screen==="home", create=screen==="create";
  $("scheduleHome").hidden=!home;
  $("examFlow").hidden=home||screen==="all";
  $("scheduleTitle").hidden=!create;
  $("scheduleBox").hidden=!create;
  $("liveDesk").hidden=home||create;
  $("desk").dataset.screen=screen;
  $("deskError").textContent=$("feedback").textContent="";
  showStudents=false;
  filter="all";$("find").value="";
  $("groupFilter").value=screen==="group"?group:"*";
  if(create){
    if(!restore || !monthStart){
      $("scheduleForm").reset();
      if(group)chooseScheduleGroup(group);
      if(!group || !slotFor(group))setScheduleDate(null);
    }
    previewSchedule();
  }
  markStep(create?1:0);
  route(mode,screen,group);
  view("desk");
  updateDialogs();
  const heading=home?"homeTitle":create?"scheduleTitle":"groupHeading";
  $(heading).focus({preventScroll:true});
  return true;
}
$("newExam").onclick=()=>openDesk("create");
$("allStudents").onclick=()=>openDesk("all");
$("toggleRoster").onclick=()=>{showStudents=!showStudents;renderPhase();};
function view(page,id,record=true){
  const desk=page==="desk";
  if(!desk && record)route("push","journal",null,id);
  sessionStorage[viewKey]=page;
  $("desk").hidden=!desk;
  $("journal").hidden=desk;
  $("deskTab").setAttribute("aria-pressed",String(desk&&deskScreen==="home"));
  $("journalTab").setAttribute("aria-pressed",String(!desk));
  if(!desk){
    item=null;reviewTarget=id??null;
    returnId=id??null;
    listPosition=0;
    setJournalScreen(false);
    $("journalList").hidden=true;
    refresh();
  }else{
    ++reviewSeq;
    loadingWorks=false;
    if(!fetching)poll();
  }
  renderRoster();
  window.scrollTo(0,0);
}
$("deskTab").onclick=()=>{if(deskScreen!=="home"||$("desk").hidden)openDesk("home");};
$("journalTab").onclick=()=>{
  if($("journal").hidden)view("journal");
  else if(item)leaveWork();
};
window.addEventListener("popstate",e=>{
  if(!snapshot || !sessionActive)return;
  const {screen="home",group,id}=e.state||{};
  if(busy||grading){
    route(grading?"push":"replace",$("desk").hidden?"journal":deskScreen,$("groupFilter").value,reviewTarget);
    return;
  }
  if(screen==="journal"){
    if(!discardGrade()){route("push","journal",null,reviewTarget);return;}
    if(!$("journal").hidden && item && id==null)returnToWorks(false);
    else view("journal",id,false);
  }
  else if(!openDesk(screen,group,null,true))route("push","journal",null,item?.id);
});
$("find").oninput=renderRoster;
$("sort").onchange=renderRoster;
for(const next of ["list","grid"]){
  $(next+"Mode").onclick=()=>{mode=sessionStorage[modeKey]=next;renderRoster();};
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
  $("deskTab").disabled=$("journalTab").disabled=busy||grading;
  $("allStudents").disabled=busy;
  renderSchedules();
  const slot=currentSession();
  const members=snapshot.students.filter(r=>!scheduled()||examGroup(r)===slot?.group);
  const working=members.filter(r=>category(r)==="working"),missing=working.filter(hasGap);
  $("finishInfo").textContent="Ещё пишут: "+working.length+". Из них без сигнала ≥ 20 с: "+missing.length+
    ". Без билета: "+members.filter(s=>s.id==null).length+".";
  const mayFinish=slot?.openedAt!=null&&slot?.closedAt==null;
  $("finishNow").disabled=busy||!connected||!mayFinish;
  $("finish").disabled=busy||!connected||!mayFinish;
  $("groupFilter").disabled=busy;
  if(!$("desk").hidden)renderPhase();
  $("groupSave").disabled=busy||!connected||$("groupName").disabled;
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
  for(const name of admissions.keys()){
    const slot=slotFor(name);
    if(!slot || slot.closedAt!=null || slot.endsAt<=data.now)admissions.delete(name);
  }
  receivedAt=performance.now();
  connected=true;
  if($("controls").hidden){
    $("controls").hidden=false;
    $("entry").hidden=true;
    const saved=window.history.state;
    const journal=initialView==="journal" || (!initialView && sessionStorage[viewKey]==="journal");
    if(journal){
      route("replace","journal",null,saved?.id);
      view("journal",saved?.id,false);
    }else openDesk(initialView==="create"?"create":saved?.screen==="group"?"group":saved?.screen==="all"?"all":"home",saved?.group,"replace");
  }
  $("sync").textContent="Обновлено в "+clockText(snapshot.now);
  $("sync").classList.remove("offline");
  renderRoster();
  updateDialogs();
  // The cheap desk summary signals new submissions and grading changes.
  // Never poll full answers every two seconds or overwrite a teacher's draft.
  if(!$("journal").hidden && !grading && !loadingWorks){
    if(item){
      const owner=snapshot.students.find(s=>s.id===item.id && s.login===item.owner);
      if(!owner){
        attempts=attempts.filter(a=>a.id!==item.id);
        dirtyGrade=false;
        returnToWorks();
        $("status").textContent="Работа больше не доступна. Список обновлён.";
      }else{
        const label=workName(item,workNames());
        if($("reviewStudent").textContent!==label)$("reviewStudent").textContent=label;
        if(!awaitingSync.has(item) && progressKey!==journalKey())updateGroupProgress(true);
        if(!dirtyGrade && (awaitingSync.has(item) || (!item.manual && (owner.graded || (!item.auto && !owner.checking)))))refresh(item.id,true);
      }
    }else if(!dirtyGrade && deskWorkKey!==journalKey())refresh(reviewTarget,true);
  }
  if(currentSession()?.closedAt!=null&&$("finishDialog").open)$("finishDialog").close();
}
function endTeacherSession(){
  sessionActive=false;++reviewSeq;
  for(const dialog of document.querySelectorAll("dialog[open]"))dialog.close();
  $("desk").hidden=$("journal").hidden=$("controls").hidden=true;
  attempts=[];item=null;dirtyGrade=false;
  $("attempts").replaceChildren();$("answers").replaceChildren();
  window.examMessage("Доступ к пульту не подтверждён. Войдите снова.");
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
      endTeacherSession();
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
  const scheduleAction=action==="schedule";
  const admission=action==="admission"?admissions.get(body.group):null;
  const error=$(scheduleAction?"scheduleError":dialog||admission?action+"Error":"deskError");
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
      if(admission){
        admission.error=error.textContent;
        admission.open=true;
        if(response.status===409)connected=false;
      }
      return;
    }
    if(dialog)dialog.close();
    if(action==="schedule")$("scheduleForm").reset();
    if(admission || action==="unschedule")admissions.delete(body.group);
    if(data.students){
      // Writes have the same roster as /desk but may omit display names.
      const names=new Map(snapshot.students.map(r=>[r.login,r.profileName]));
      for(const row of data.students)if(!row.profileName)row.profileName=names.get(row.login)||"";
      display(data);
    }
    else display({...snapshot,now:serverTime(),openedAt:data.openedAt});
    if(action==="schedule"){
      openDesk("group",body.group,"replace");
    }
    if(action==="launch"){
      const draft=admissions.get(body.group);
      if(draft)draft.open=false;
      lastAdmission=null;
      window.scrollTo(0,0);
    }
    if(action==="unschedule"){
      if(scheduleGroup()===body.group)$("scheduleForm").reset();
      previewSchedule();
    }
    if(action!=="schedule" && action!=="admission")flash(message);
    if(action==="admission"){$("admissionToggle").focus({preventScroll:true});window.scrollTo(0,0);}
  }catch{
    connected=false;
    error.textContent="Нет подтверждения от сервера. Сверьте состояние перед повторной попыткой.";
    if(admission){admission.error=error.textContent;admission.open=true;}
  }finally{
    busy=false;
    updateDialogs();
    poll();
  }
}
$("launch").onclick=()=>{
  const slot=currentSession();
  if(!inWindow(slot)||$("launch").disabled)return;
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
