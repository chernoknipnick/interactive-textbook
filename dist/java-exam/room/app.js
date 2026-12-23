"use strict";
const $ = id => document.getElementById(id);
if($("studyLinks"))$("studyLinks").hidden=true;
async function confirmDecision(final){
  const title=final?"Сдать билет?":"Завершить задание?";
  const text=final?"После сдачи изменить ответы нельзя.":"Вернуться к этому ответу после перехода нельзя.";
  const dialog=$("decision");
  if(!dialog?.showModal)return confirm(title+" "+text);
  if(dialog.open)return false;
  $("decisionTitle").textContent=title;
  $("decisionText").textContent=text;
  $("acceptDecision").textContent=final?"Подтвердить сдачу":"Завершить задание";
  dialog.returnValue="cancel";
  return new Promise(resolve=>{
    dialog.addEventListener("close",()=>resolve(dialog.returnValue==="confirm"),{once:true});
    dialog.showModal();
  });
}
let sessionActive=true, offset=0, ticker;
let attempt, observer, seq = 0, pending, pulse, timer, conflict, completing = false;
let unconfirmed = null;
let dirty = false, deviceAvailable = true, saveDue = 0;
let checking, paused = false, detached = false, retryState = false, staleObserver = false, clockStamp = 0;
const active = () => attempt && !attempt.finished && !detached;
const editable = () => active() && !paused && !completing && !unconfirmed;
const fields = [];
// Only changes in the three answer fields. No keyboard or clipboard reads.
let edits=[], previous=[], weight=0;
const at=()=>Math.round(Date.now()+offset);
function track(i,kind,selection){
  const before=previous[i]??"", after=fields[i].value;
  let l=0,r=0;
  if(selection&&kind==="paste"&&after.startsWith(before.slice(0,selection[0]))&&after.endsWith(before.slice(selection[1]))&&after.length>=selection[0]+before.length-selection[1]){
    l=selection[0];r=before.length-selection[1];
  }else{
    while(l<before.length&&l<after.length&&before[l]===after[l])l++;
    while(r<before.length-l&&r<after.length-l&&before[before.length-1-r]===after[after.length-1-r])r++;
  }
  const inserted=after.slice(l,after.length-r);
  const change=[at(),kind,l,before.length-r-l,inserted];
  weight+=JSON.stringify(change).length+1;
  edits.push(change);
  previous[i]=after;
  if(weight>30000 && new TextEncoder().encode(JSON.stringify(edits)).length>96000) {
    edits=[[at(),"gap",0,0,after]];weight=after.length+50;
  }
}
const status = message => { $("status").textContent = message; };
const values = () => fields.map(field => field.value);
const same = (left,right) => JSON.stringify(left) === JSON.stringify(right);
const key = () => window.examDraftPrefix + attempt.id + "/" + attempt.ticket.id;

async function post(path, body) {
  const batch=body.answers&&edits.length?edits.slice():null;
  if(batch)body.edits=JSON.stringify(batch);
  const res = await window.examRequest(path, {method: "POST", body: JSON.stringify(body)});
  const data = await res.json();
  if (!res.ok) {
    if(res.status===401){
      sessionActive=false;
      if (active()) detach("Сессия истекла. Скопируйте правки перед повторным входом.");
      else $("start").disabled=true;
    }
    const error = Error(data.error || "Действие недоступно.");
    error.status = res.status;
    throw error;
  }
  if(batch&&batch[0]===edits[0]){edits.splice(0,batch.length);weight=JSON.stringify(edits).length;}
  return data;
}

function draft() {
  try {return JSON.parse(localStorage.getItem(key()));} catch {return null;}
}
function remember() {
  try {
    localStorage.setItem(key(), JSON.stringify({rev:attempt.rev, base:attempt.answers, answers:values(),edits}));
    deviceAvailable = true;
  } catch {deviceAvailable = false;}
}
function forget() { try {localStorage.removeItem(key());} catch {} }
function reportError(error) {
  if (!active()) return;
  retryState=true;
  if (error.status === 409) {
    status("Проверяем состояние билета…");
    syncState();
  } else {
    status(deviceAvailable ? "Нет подтверждения сервера. Черновик сохранён в этом браузере. Повторите сохранение, когда связь восстановится." :
      "Сервер не подтвердил сохранение, и хранилище браузера недоступно. Скопируйте ответы до закрытия страницы.");
  }
}

async function save(flush = false) {
  if (!active() || paused || unconfirmed || (completing && !flush) || !dirty || conflict || pending) return;
  const answers = values();
  const req = post("/save", {id:attempt.id, rev:attempt.rev, answers});
  pending = req;
  try {
    const saved=await req;
    if (!active() || saved.rev < attempt.rev) return;
    if (saved.id!==attempt.id || saved.ticket.id!==attempt.ticket.id) {
      detach("Билет изменён в другой вкладке. Скопируйте нужные ответы перед обновлением страницы.");
      return;
    }
    updateClock(saved);
    attempt.rev=saved.rev;
    attempt.answers=saved.answers;
    dirty = edits.length>0 || !same(values(), attempt.answers);
    if (dirty) {remember(); queueSave();} else {forget(); status("Черновик сохранён на сервере.");}
  } catch (error) {reportError(error);}
  finally {pending = null;}
}

function queueSave(){
  if(saveDue>Date.now())return;
  clearTimeout(timer);
  saveDue=Date.now()+1800;
  timer=setTimeout(()=>{saveDue=0;save();},1800);
}
function edit() {
  dirty = true;
  remember();
  status(deviceAvailable ? "Черновик на устройстве. Идёт сохранение на сервер…" : "Хранилище браузера недоступно. Идёт сохранение на сервер…");
  queueSave();
}

let totalLeaves=0, notifiedLeaves=0;
function visibilityWarning(leaves) {
  totalLeaves=Math.max(totalLeaves,leaves||0);
  if (!active() || document.visibilityState!=="visible" || totalLeaves<=notifiedLeaves) return;
  notifiedLeaves=totalLeaves;
  $("visibilityMessage").textContent=totalLeaves===1?
    "Страница экзамена была скрыта. Событие отмечено без штрафа. Продолжайте работу в этой вкладке.":
    "Скрытий страницы за экзамен — "+totalLeaves+". Сообщите преподавателю о повторном скрытии. Автоматического штрафа нет.";
  $("visibilityNote").hidden=false;
}
$("dismissNotice").onclick=()=>{$("visibilityNote").hidden=true;};
async function observe(reason) {
  if (!observer || !active()) return;
  const event = {id:attempt.id, observer, seq:++seq, state:document.visibilityState, reason};
  try {
    const response=await window.examRequest("/observe", {method:"POST", body:JSON.stringify(event), keepalive:true,signal:AbortSignal.timeout(7000)});
    if (reason==="end" || observer!==event.observer || !active()) return;
    if (response.status===409 || response.status===401) return syncState();
    if (!response.ok) throw Error();
    const result=await response.json();
    if (result.stale) {
      observer=null;
      staleObserver=true;
      return syncState();
    }
    if(result.now>=clockStamp && typeof result.group==="string"){
      showStudent({login:$("user").textContent,group:result.group});
    }
    updateClock(result);
    if (retryState || paused) syncState();
  } catch {
    if (active() && reason!=="end") retryState=true;
  }
}

async function startObservations() {
  const id = attempt.id;
  const result = await post("/open", {id});
  if (attempt.id !== id || !active()) return;
  observer = result.observer;
  seq = 0;
  observe("open");
}
document.addEventListener("visibilitychange", ()=>{
  visibilityWarning();
  observe("change");
});
window.addEventListener("pagehide", ()=>observe("end"));
window.addEventListener("pageshow", e=>{if(e.persisted) syncState();});
window.addEventListener("online",syncState);

function updateClock(remote) {
  visibilityWarning(remote.leaves);
  if (!active() || !Number.isFinite(remote.now) || !Number.isFinite(remote.deadline) || remote.now < clockStamp) return;
  clockStamp=remote.now;
  offset=remote.now-Date.now();
  attempt.deadline=remote.deadline;
  attempt.extraMinutes=remote.extraMinutes||0;
  const extra=attempt.extraMinutes;
  const total=Math.round((attempt.deadline-attempt.started)/60000);
  const note=extra ? "Преподаватель добавил "+extra+" мин. Всего на билет "+total+" мин." : "";
  if ($("bonus").textContent!==note) $("bonus").textContent=note;
  $("bonus").hidden=!extra;
  tick();
}

function showStudent({login,group}) {
  const label=group || "Без группы";
  if ($("user").textContent!==login) $("user").textContent=login;
  if ($("studentGroup").textContent!==label) $("studentGroup").textContent=label;
}

// Reconcile the current attempt before sending edits after a disconnect or a conflict.
async function syncState() {
  if (!active() || checking) return;
  checking=true;
  // A state response requested before the failed action cannot confirm its result.
  const expected = unconfirmed;
  try {
    const response=await window.examRequest("/state",{signal:AbortSignal.timeout(6000)});
    if (response.status===401 || response.status===403) {
      sessionActive=false;
      detach(response.status===401 ? "Сессия истекла. Скопируйте правки перед повторным входом." :
        "Допуск не подтверждён. Скопируйте правки и обратитесь к преподавателю.");
      return;
    }
    if (!response.ok) throw Error();
    const state=await response.json();
    if (!active()) return;
    showStudent(state);
    const remote=state.attempt;
    if (!remote || remote.id!==attempt.id || remote.ticket.id!==attempt.ticket.id) {
      detach(unconfirmed?.kind==="swap" && remote?.id===attempt.id
        ? "Замена подтверждена. Обновите страницу, чтобы открыть новый билет."
        : "Билет изменён в другой вкладке. Скопируйте нужные ответы перед обновлением страницы.");
      return;
    }
    if (remote.finished) {
      attempt=remote;
      receipt();
      return;
    }
    if (remote.rev < attempt.rev) {retryState=true;return;}
    updateClock(remote);
    retryState=Boolean(unconfirmed && unconfirmed!==expected);
    if (expected && unconfirmed===expected) {
      unconfirmed=null;
      if (!paused) status(expected.kind==="step"
        ? remote.stage===attempt.stage?"Этап не изменился. Повторите действие.":"Этап подтверждён сервером."
        : expected.kind==="submit"
        ? "Билет ещё не сдан. Проверьте ответы и повторите сдачу."
        : "Билет прежний. Проверьте оставшееся время перед новой заменой.");
      updateControls();
    }
    if (!observer && !staleObserver) await startObservations();
    if (!active() || remote.rev < attempt.rev) return;
    if (remote.rev>attempt.rev) {
      const changed=!same(attempt.answers,remote.answers);
      if(remote.stage!==attempt.stage && dirty && !same(values(),remote.answers)){
        detach("Этап изменился в другой вкладке. Скопируйте несохранённые ответы перед обновлением.");
        $("unsentText").textContent=values().join("\n\n");
        $("unsent").hidden=false;
        return;
      }
      attempt.stage=remote.stage;
      attempt.rev=remote.rev;
      attempt.answers=remote.answers;
      if(same(values(),remote.answers)){dirty=false;edits=[];weight=0;forget();}
      if (changed && !dirty) {fields.forEach((f,i)=>f.value=remote.answers[i]);previous=values();}
      if (dirty && changed && !same(values(),remote.answers)) {
        conflict=true;
        $("conflict").hidden=false;
        status("Есть другая версия ответа. Выберите, какую сохранить.");
      }
    }
    updateControls();
    if (!paused && dirty && !conflict && !pending) save();
  } catch {
    retryState=true;
    if (active() && paused) $("syncNotice").textContent="Нет связи. Сдача не подтверждена. Сохраняем ваши правки до подключения.";
  } finally {checking=false;}
}

function stopTracking() {
  clearInterval(ticker); clearInterval(pulse); clearTimeout(timer); observer = null;
}
function detach(message) {
  if (!active()) return;
  detached=true;
  stopTracking();
  fields.forEach(f=>f.readOnly=true);
  for (const id of ["swap","submit","save","template","keep","restore","step"]) $(id).disabled=true;
  $("syncNotice").hidden=false;
  $("syncNotice").textContent=message;
  $("reload").hidden=false;
  status(message);
}

function addField(label, prompt, code) {
  const card = document.createElement("section");
  card.className = "question";
  const title = document.createElement("h2"); title.textContent = label;
  const p = document.createElement("p"); p.textContent = prompt;
  card.append(title,p);
  if (code) {const pre = document.createElement("pre"); pre.textContent=code; card.append(pre);}
  const field = document.createElement("textarea"); field.id = "answer-"+(fields.length+1);
  field.maxLength=16000;
  if(fields.length===2) field.className="code";
  const name = document.createElement("label"); name.htmlFor=field.id; name.textContent="Ответ "+(fields.length+1);
  const i=fields.length;
  let selection=null;
  field.addEventListener("beforeinput",()=>{selection=[field.selectionStart,field.selectionEnd];});
  field.addEventListener("input",e=>{
    const type=e.inputType||"";
    const kind=type.startsWith("insertFromPaste")?"paste":type==="insertFromDrop"?"drop":
      type==="historyUndo"?"undo":type==="historyRedo"?"redo":type.startsWith("delete")?"delete":"edit";
    track(i,kind,selection);selection=null;edit();
  });
  card.append(name,field); $("questions").append(card); fields.push(field);
}

function receipt() {
  stopTracking();
  unconfirmed=null;
  $("logout").disabled=false;
  const unsent=dirty && fields.length ? values() : draft()?.answers;
  if (Array.isArray(unsent) && !same(unsent,attempt.answers)) {
    $("unsentText").textContent=unsent.map((a,i)=>"Ответ "+(i+1)+"\n"+a).join("\n\n");
    $("unsent").hidden=false;
  } else forget();
  dirty=false;
  $("intro").hidden = $("work").hidden = true; $("done").hidden=false;
  $("receipt").textContent = attempt.ticket.title+" · "+new Date(attempt.finished).toLocaleString("ru-RU")+". Ответы доступны преподавателю." +
    (attempt.forced?" Преподаватель завершил экзамен. Сдан последний сохранённый вариант.":attempt.expired?" Время истекло. Сдан последний сохранённый вариант.":"");
  status("");
}

async function show() {
  $("intro").hidden=true;
  if(attempt.finished) {receipt(); return;}
  $("work").hidden=false;
  totalLeaves=notifiedLeaves=attempt.leaves||0;
  $("name").textContent = attempt.ticket.title;
  addField("1. Объяснить · 2 балла",attempt.ticket.theory);
  addField("2. Разобрать программу · 3 балла","Сначала напишите точный вывод, сохраняя переносы строк. С новой строки объясните ход выполнения.", attempt.ticket.java);
  addField("3. Решить задачу · 5 баллов",attempt.ticket.task+" Для запуска используйте класс Main. В main добавьте две проверки с пояснением в комментарии.");
  const local = draft();
  const recovered = local && Array.isArray(local.answers) && local.answers.length===3 && local.answers.every(a=>typeof a==="string");
  fields.forEach((f,i)=>f.value=recovered ? local.answers[i] : attempt.answers[i]);
  previous=values();
  edits=recovered&&local.rev===attempt.rev&&Array.isArray(local.edits)?local.edits:[];
  weight=JSON.stringify(edits).length;
  dirty = edits.length>0 || !same(values(),attempt.answers);
  conflict = dirty && recovered && local.rev !== attempt.rev && !same(local.base,attempt.answers);
  $("conflict").hidden=!conflict;
  updateClock(attempt);
  updateControls();
  if(conflict) status("В браузере и на сервере есть разные версии ответа.");
  else if(dirty) {status("Восстановлен черновик с этого устройства."); save();}
  else status("Билет открыт. Черновик сохраняется автоматически.");
  ticker=setInterval(tick,250);
  pulse=setInterval(()=>observer && !retryState && !paused ? observe("pulse") : syncState(),4000);
  fields[2].spellcheck=false;
  fields[2].addEventListener("keydown",e=>{if(e.ctrlKey && e.key==="Enter") $("run").click();});
  try {await startObservations();} catch {syncState();}
}

$("restore").onclick=()=>{
  fields.forEach((f,i)=>f.value=attempt.answers[i]); dirty=false; conflict=false;
  edits=[];weight=0;previous=values();
  $("conflict").hidden=true; forget(); updateControls(); status("Загружена версия с сервера.");
};
$("keep").onclick=()=>{edits=[[at(),"gap",0,0,fields[Math.floor(attempt.stage/2)].value]];weight=JSON.stringify(edits).length;conflict=false; $("conflict").hidden=true; updateControls(); edit();};
$("save").onclick=()=>{if(dirty) save(); else status("Последняя версия уже на сервере.");};
function updateControls() {
  if (!active()) return;
  const locked = !editable();
  fields.forEach(f=>f.readOnly=locked);
  for (const id of ["submit","save","template","keep","restore"]) $(id).disabled=locked;
  if(attempt.stage!=null){
    const index=Math.floor(attempt.stage/2), writing=attempt.stage%2===1;
    fields.forEach((field,num)=>{
      field.closest("section").hidden=num!==index;
      field.hidden=field.previousElementSibling.hidden=!writing;
      field.readOnly=locked||!writing||num!==index;
    });
    $("console").hidden=index!==2||!writing;
    $("submit").hidden=attempt.stage!==5;
    $("submit").textContent="Завершить и сдать билет";
    $("step").hidden=attempt.stage===5;
    $("step").disabled=locked||conflict;
    $("step").textContent=writing?"Завершить и перейти к следующему":"Начать задание "+(index+1);
    $("save").hidden=!writing;
    $("stepInfo").hidden=false;
    $("stepInfo").textContent="Задание "+(index+1)+" из 3 · "+(writing?"Преподаватель видит сохранённый текст":"Таймер билета уже идёт");
    $("keep").disabled=locked||fields.some((field,num)=>(!writing||num!==index)&&field.value!==attempt.answers[num]);
    if(conflict && $("keep").disabled){
      $("unsentText").textContent=values().join("\n\n");
      $("unsent").hidden=false;
    }
  }
  $("swap").disabled=locked||conflict||attempt.swaps>=2||attempt.deadline-Date.now()-offset<=300000;
  $("logout").disabled=completing||Boolean(unconfirmed);
  if (!paused) {
    $("syncNotice").hidden=!unconfirmed;
    if (unconfirmed) $("syncNotice").textContent=unconfirmed.kind==="step"?"Сверяем этап с сервером…":unconfirmed.kind==="swap"
      ? "Нет подтверждения замены. Сверяем билет с сервером…"
      : "Нет подтверждения сдачи. Сверяем ответы с сервером…";
  }
}
function setCompleting(value) {
  completing=value;
  if (value) {clearTimeout(timer);saveDue=0;}
  if (!attempt) updateStart();
  else updateControls();
}
function verifyAction(kind) {
  if (!active()) return;
  // Never replay an irreversible action automatically after a lost response.
  unconfirmed={kind};
  retryState=true;
  status("Не закрывайте вкладку. Проверяем состояние на сервере.");
  syncState();
}
$("step").onclick=async()=>{
  if(!editable()||conflict||attempt.stage==null||attempt.stage>=5)return;
  const stage=attempt.stage, field=fields[Math.floor(stage/2)];
  if(stage%2){
    if(!field.value.trim()){status("Сначала напишите ответ.");field.focus();return;}
    if(!await confirmDecision(false)||!editable()||conflict||stage!==attempt.stage)return;
  }
  setCompleting(true);
  try{
    if(pending)await pending;
    if(!active()||paused||conflict||stage!==attempt.stage)return;
    const next=await post("/step",{id:attempt.id,rev:attempt.rev,stage,answers:values()});
    if(!active()||next.rev<attempt.rev)return;
    attempt=next;
    dirty=false;
    forget();
    updateClock(next);
    status(stage%2?"Ответ принят. Можно начинать следующее задание.":"Задание начато. Ответ сохраняется автоматически.");
    $("name").scrollIntoView({block:"center"});
  }catch{verifyAction("step");}
  finally{setCompleting(false);}
  if(editable() && attempt.stage%2)fields[Math.floor(attempt.stage/2)].focus({preventScroll:true});
};
$("submit").onclick=async()=>{
  if (conflict || !editable() ) return;
  const empty=fields.find(f=>!f.value.trim());
  if(empty) {status("Перед сдачей заполните все три ответа."); empty.focus(); return;}
  if(!await confirmDecision(true)||conflict)return;
  tick();
  if (!editable()) return;
  setCompleting(true);
  let sent=false;
  try {
    if (pending) await pending;
    tick();
    if (!active() || paused || conflict) return;
    observe("pulse");
    sent=true;
    attempt=await post("/submit", {id:attempt.id,rev:attempt.rev,answers:values()});
    receipt();
  } catch(error) {
    if (sent) verifyAction("submit");
    else reportError(error);
  } finally {setCompleting(false);}
};
function tick(){
  if (!active()) return;
  const left=Math.max(0,attempt.deadline-Date.now()-offset);
  const seconds=Math.ceil(left/1000);
  $("timer").textContent="Осталось "+[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n=>String(n).padStart(2,"0")).join(":");
  $("swap").textContent="Заменить · −5 мин · осталось "+(2-attempt.swaps);
  $("swap").disabled=attempt.swaps>=2||left<=300000||!editable()||conflict;
  if(paused!==!left){
    paused=!left;
    updateControls();
    if(paused) {
      clearTimeout(timer);
      $("syncNotice").hidden=false;
      $("syncNotice").textContent="Проверяем время и сдачу на сервере…";
      syncState();
    } else if (dirty && !checking) {
      syncState();
    }
  }
}
$("swap").onclick=async()=>{
  if(!editable()||conflict||!confirm("Получить другой билет? Текущие ответы останутся в истории. Вернуться к ним нельзя. Время уменьшится на 5 минут."))return;
  tick();
  if (!editable() || $("swap").disabled) return;
  setCompleting(true);
  let sent=false, replaced=false;
  try {
    if(pending) await pending;
    if(dirty) await save(true);
    tick();
    if(dirty||conflict||!active()||paused)return;
    if(attempt.deadline-Date.now()-offset<=300000) {
      status("До конца осталось пять минут или меньше. Продолжайте текущий билет.");
      return;
    }
    sent=true;
    await post("/swap",{id:attempt.id,rev:attempt.rev});
    replaced=true;
    forget();
    location.reload();
  } catch(e) {
    if (sent) verifyAction("swap");
    else reportError(e);
  } finally {if (!replaced) setCompleting(false);}
};
$("template").onclick=()=>{
  if(!editable()||fields[2].value.trim()){ $("output").textContent="Каркас можно вставить только в пустой редактор.";return;}
  fields[2].value=attempt.starter;track(2,"template");edit();fields[2].focus();
};
$("run").onclick=async()=>{
  const code=fields[2].value;
  if(!code.trim()){ $("output").textContent="Введите код или вставьте каркас Main.java.";return;}
  $("run").disabled=true; $("output").textContent="Запускаем Java…";
  try{
    const r=await studentJava.run(code,$("stdin").value);
    $("output").textContent=(fields[2].value!==code?"Код изменился после запуска. ":"")+(r.ok?"Вывод программы":"Ошибка запуска")+String.fromCharCode(10)+(r.output||"Программа ничего не вывела.");
  }catch{$("output").textContent="Среда Java недоступна. Ваш ответ можно сохранить.";}
  finally{$("run").disabled=false;}
};
$("logout").onclick=async()=>{
  if (completing || unconfirmed || starting) return;
  if (dirty && (paused || conflict || detached)) {
    status("Остались несохранённые ответы. Скопируйте их перед выходом.");
    return;
  }
  setCompleting(true);
  try {
    if(pending)await pending;
    if(dirty)await save(true);
    if(!dirty)await window.leaveExam();
  } catch {status("Выход не подтверждён. Проверьте связь и сохранение ответов.");}
  finally {setCompleting(false);}
};
let gateTimer, gateRequest, gateMode, starting = false;
function updateStart() {
  $("start").disabled = !!attempt || starting || completing || gateMode !== "ready" || !$("ack").checked;
}
function setGate(mode) {
  if (gateMode !== mode) {
    gateMode = mode;
    const [title, note] = {
      waiting: ["Ожидаем старта экзамена", "Когда преподаватель откроет экзамен, здесь можно будет получить билет. Страница обновится сама."],
      closed: ["Экзамен завершён", "Преподаватель завершил экзамен. Выдача билетов закрыта."],
      missing: ["Расписание не найдено", "Попросите преподавателя проверить вашу группу и время выдачи билетов."],
      approval: ["Ожидаем допуска", "Преподаватель должен подтвердить вашу группу. После подтверждения страница обновится сама."],
      early: ["Выдача билетов ещё не началась", "Дождитесь времени выдачи и запуска экзамена преподавателем."],
      late: ["Выдача билетов закончилась", "Если вы не успели получить билет, обратитесь к преподавателю."],
      ready: ["Экзамен открыт", "Подтвердите ознакомление с условиями и нажмите «Получить случайный билет». Тогда начнётся отсчёт 90 минут."],
      offline: ["Связь с сервером потеряна", "Проверяем доступ к экзамену. Страница обновится, когда связь восстановится."]
    }[mode];
    $("gateTitle").textContent = title;
    $("gateNote").textContent = note;
  }
  updateStart();
}
function showAccess(state) {
  const slot=state.schedule;
  $("mySchedule").hidden=!state.scheduled||!slot;
  if (state.scheduled) {
    if (!slot) return setGate("missing");
    const format=t=>new Date(t).toLocaleString("ru-RU",{timeZone:"Europe/Moscow",dateStyle:"short",timeStyle:"short"});
    const text=slot.group+" · Выдача билетов по Москве · "+format(slot.startsAt)+" — "+format(slot.endsAt)+
      (state.approved?" · Допуск подтверждён":" · Допуск не подтверждён");
    if ($("mySchedule").textContent!==text) $("mySchedule").textContent=text;
    if (slot.closedAt!=null) return setGate("closed");
    if (state.now>=slot.endsAt) return setGate("late");
    if (!state.approved) return setGate("approval");
    if (state.now<slot.startsAt) return setGate("early");
  }
  setGate(state.closedAt!=null?"closed":state.openedAt!=null?"ready":"waiting");
}
function stopWaiting() {
  clearTimeout(gateTimer);
  gateRequest?.abort();
  gateRequest = null;
}
$("ack").onchange=updateStart;
$("start").onclick=async()=>{
  if(!$("intro").textContent.includes("История работы.")){
    status("Обновите страницу для ознакомления с новыми правилами.");return;
  }
  if ($("start").disabled) return;
  starting=true;
  stopWaiting();
  updateStart();
  try {
    attempt=await post("/start",{ack:$("ack").checked,stepwise:true,notice:1});
    await show();
  } catch (error) {
    if (error.status===401) return;
    starting=false;
    setGate("offline");
    status("Получение билета не подтверждено. Проверяем состояние попытки…");
    checkGate();
  }
};
$("reload").onclick=()=>location.reload();
async function checkGate() {
  if (!sessionActive || attempt || starting || gateRequest) return;
  clearTimeout(gateTimer);
  const request = new AbortController();
  gateRequest = request;
  const timeout = setTimeout(()=>request.abort(),6000);
  try {
    const response=await window.examRequest("/state",{signal:request.signal});
    if (request!==gateRequest) return;
    if (response.status===401) {
      sessionActive=false;
      $("session").hidden=$("intro").hidden=true;
      status("");
      return;
    }
    if (!response.ok) throw Error();
    const state=await response.json();
    if (request!==gateRequest) return;
    $("session").hidden=false;
    showStudent(state);
    if ($("status").textContent) status("");
    attempt=state.attempt;
    if (attempt) {
      await show();
    } else {
      $("intro").hidden=false;
      showAccess(state);
    }
  } catch {
    if (request!==gateRequest) return;
    if (attempt) {
      status("Не удалось открыть билет. Обновите страницу.");
      $("reload").hidden=false;
    } else {
      setGate("offline");
      if ($("intro").hidden) status("Нет связи с сервером. Повторяем подключение…");
    }
  } finally {
    clearTimeout(timeout);
    if (request===gateRequest) {
      gateRequest=null;
      if (sessionActive && !attempt && !starting) gateTimer=setTimeout(checkGate,2000);
    }
  }
}
window.addEventListener("online",checkGate);
window.addEventListener("offline",checkGate);
document.addEventListener("visibilitychange",()=>{if(!document.hidden) checkGate();});
checkGate();
