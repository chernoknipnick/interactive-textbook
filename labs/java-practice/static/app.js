"use strict";
const $ = id => document.getElementById(id);
const legacyHints = ["Проверьте граничное значение. При нуле программа должна вывести «Без мороза».", "Сравните temperature с нулём с помощью <. Для второго варианта используйте ветвь else."];
const names = {edit:"Правка", paste:"Вставка", copy:"Копирование", hint:"Подсказка", run:"Запуск", result:"Результат"};
async function api(path, body) {
  if (window.javaPilot) return window.javaPilot.request(path, body);
  const options = body === undefined ? {} : {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(body)};
  const response = await fetch(path, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Запрос не выполнен.");
  return data;
}
function clock(ms) {
  const seconds = Math.floor(ms/1000);
  return String(Math.floor(seconds/60)).padStart(2,"0")+":"+String(seconds%60).padStart(2,"0");
}
function difference(before, after) {
  const a=Array.from(before), b=Array.from(after);
  let start=0, tail=0;
  while(start<a.length && start<b.length && a[start]===b[start]) start++;
  while(tail<a.length-start && tail<b.length-start && a[a.length-1-tail]===b[b.length-1-tail]) tail++;
  return {at:start, drop:a.length-start-tail, text:b.slice(start,b.length-tail).join("")};
}
function apply(code,e) {
  const a=Array.from(code);
  return a.slice(0,e.at).join("") + e.text + a.slice(e.at+e.drop).join("");
}
function runOutput(e) {
  return (e.ok?"Завершено":"Ошибка")+"\n"+(e.output || "(нет вывода)");
}
async function student() {
  const tasks=await api("/api/exercises");
  const prefix=window.javaPilot ? "textbook-java-pilot-"+window.pilotConfig.until+"/" : "java-lab-v1/";
  const legacy=localStorage.getItem(prefix+"active");
  const requested=new URLSearchParams(location.search).get("task");
  const task=tasks.find(t=>t.id===requested) || (requested==="temperature" ? null : tasks[0]);
  const hints=task?.hints ?? legacyHints;
  const activeKey=task ? prefix+"active/"+task.id : prefix+"active";
  const picker=$("exercisePicker");
  function taskUrl(id) {const url=new URL(location.href);url.searchParams.set("task",id);url.hash="";return url.href;}
  for(const lab of [1,2]) {
    const group=document.createElement("optgroup");group.label="Лабораторная "+lab+" · вариант 1";
    for(const t of tasks.filter(t=>t.lab===lab)) group.append(new Option("ЛР"+lab+" · "+t.title,t.id));
    picker.append(group);
  }
  if(legacy || !task) picker.add(new Option("Предыдущее пробное задание · Температура за окном","temperature"));
  picker.value=task?.id ?? "temperature";
  picker.onchange=()=>location.assign(taskUrl(picker.value));
  if(task) {
    const index=tasks.indexOf(task);
    document.querySelector("#student h1").textContent=task.title;
    document.querySelector("#student .eyebrow").textContent="ЛР"+task.lab+" · Вариант 1 · Задание "+task.number+" · Шаг "+(index+1)+" из "+tasks.length;
    $("instruction").textContent=task.instruction;
    $("lesson").hidden=true;
    const source=$("labSource");source.hidden=false;
    const article="java/work-lab0"+task.lab+".html";
    source.href=window.javaPilot ? "../"+article : "https://chernoknipnick.github.io/interactive-textbook/"+article;
    source.textContent="Открыть ЛР"+task.lab+" целиком ↗";
    const table=document.querySelector("#assignment table"), body=table.tBodies[0];
    body.replaceChildren();
    table.tHead.rows[0].cells[0].hidden=!task.readsInput;
    for(const [input,output] of task.examples){
      const row=body.insertRow();
      if(task.readsInput) row.insertCell().textContent=input;
      row.insertCell().textContent=output;
    }
    $("inputPanel").hidden=!task.readsInput;
    $("inputPanel").parentElement.classList.toggle("output-only",!task.readsInput);
    $("stdin").value=task.examples[0][0];
    if(tasks[index+1]) $("nextTask").href=taskUrl(tasks[index+1].id);
  }
  const host=$("code"), state=$("saveState");
  const editor=await createJavaEditor(host);
  const model=editor.getModel();
  let painting=false, pastePending=false, recentEdit=null, firstError=0;
  function showEditor() {
    host.hidden=false;
    $("foldEditor").textContent="Свернуть";
    $("foldEditor").setAttribute("aria-expanded","true");
    editor.layout();
  }
  $("foldEditor").onclick=()=>{
    if(host.hidden) {showEditor();editor.focus();return;}
    host.hidden=true;
    $("foldEditor").textContent="Развернуть";
    $("foldEditor").setAttribute("aria-expanded","false");
  };
  function setExpanded(expanded) {
    const pane=$("editorPane");
    pane.classList.toggle("expanded",expanded);
    document.body.classList.toggle("editor-expanded",expanded);
    $("expandEditor").setAttribute("aria-pressed",String(expanded));
    $("expandEditor").textContent=expanded?"Вернуть размер":"На весь экран";
    $("foldEditor").hidden=expanded;
    showEditor();
  }
  $("expandEditor").onclick=()=>{
    setExpanded(!$("editorPane").classList.contains("expanded"));
    editor.focus();
  };
  document.addEventListener("keydown",event=>{
    if(event.key==="Escape" && $("editorPane").classList.contains("expanded") && !host.querySelector(".find-widget.visible,.suggest-widget.visible,.quick-input-widget:not([style*='display: none'])")) {
      setExpanded(false);
    }
  });
  function action(id) {showEditor();editor.focus();editor.getAction(id)?.run();}
  monaco.languages.registerDocumentFormattingEditProvider("java",{
    async provideDocumentFormattingEdits(doc,_options,token) {
      const version=doc.getVersionId();
      try {
        const result=await api("/api/format",{code:doc.getValue()});
        if(token.isCancellationRequested || version!==doc.getVersionId()) return [];
        return [{range:doc.getFullModelRange(),text:result.code}];
      } catch(error) {state.textContent=error.message;return [];}
    }
  });
  $("formatCode").onclick=()=>action("editor.action.formatDocument");
  $("findCode").onclick=()=>action("actions.find");
  $("commands").onclick=()=>action("editor.action.quickCommand");
  function diagnostics(output="") {
    const errors=[];
    for(const match of output.matchAll(/Main\.java:(\d+): error: ([^\n]+)/g)) {
      const line=Number(match[1]);
      if(line<=model.getLineCount()) errors.push({startLineNumber:line,endLineNumber:line,
        startColumn:model.getLineFirstNonWhitespaceColumn(line)||1,endColumn:model.getLineMaxColumn(line),
        severity:monaco.MarkerSeverity.Error,message:match[2]});
    }
    monaco.editor.setModelMarkers(model,"javac",errors);
    firstError=errors[0]?.startLineNumber||0;
    $("goError").hidden=!firstError;
  }
  $("goError").onclick=()=>{
    showEditor();host.scrollIntoView({block:"center"});
    editor.setPosition({lineNumber:firstError,column:1});
    editor.revealLineInCenter(firstError);editor.focus();
  };
  const finalStatus=window.javaPilot ? "Работа сохранена в этом браузере." : "Финальная версия и история доступны преподавателю.";

  let item=null, rev=0, pending=[], last="", hintCount=0, saving=null, busy=false, latestMs=0, consoleText="", release=null;
  function paint() {
    painting=true;
    try {model.setValue(last);diagnostics();} finally {painting=false;}
  }
  function controls() {
    const active=item && !item.submitted;
    picker.disabled=busy;
    $("nextTask").hidden=!item?.submitted || !$("nextTask").hasAttribute("href");
    editor.updateOptions({readOnly:!active || busy});
    $("start").hidden=!!active;
    $("start").disabled=busy;
    $("start").textContent=item?.submitted?"Новая попытка":"Приступить";
    $("submit").hidden=!active;
    $("submit").disabled=busy;
    $("formatCode").disabled=!active || busy;
    $("hint").disabled=!active || busy || hintCount>=hints.length;
    $("run").disabled=$("stdin").disabled=!active || busy;
    $("viewSubmission").hidden=Boolean(window.javaPilot) || !item?.submitted;
    if(item) $("viewSubmission").href=$("teacherLink").href.split("#")[0]+"#"+item.id;
    $("studentState").textContent=item?.submitted?"Работа сдана":active?"Идёт запись решения":"Тестовая попытка";
  }
  function persist() {
    try {
      localStorage.setItem(prefix+item.id,JSON.stringify({rev,pending}));
    } catch { state.textContent="Память браузера недоступна. Дождитесь сохранения на сервере перед закрытием."; }
  }
  function record(kind, fields={}) {
    latestMs=Math.max(latestMs,Date.now()-item.started,0);
    const entry={kind,ms:latestMs,...fields};
    pending.push(entry);
    state.textContent="Черновик изменён. Ожидает сохранения.";
    persist();
    if(pending.length>=60) queueMicrotask(()=>flush().catch(error=>state.textContent=error.message));
    return entry;
  }
  async function flush() {
    if(saving) return saving;
    saving=(async()=>{
      while(pending.length) {
        const batch=pending.slice(0,64);
        const data=await api("/api/attempts/"+item.id+"/events",{base:rev,events:batch});
        rev=data.revision;
        pending.splice(0,batch.length);
        persist();
      }
      state.textContent="Черновик сохранён на этом компьютере.";
    })();
    try { await saving; } finally { saving=null; }
  }
  function updateFrom(e) {
    latestMs=Math.max(latestMs,e.ms);
    if(e.kind==="edit" || e.kind==="paste") last=apply(last,e);
    if(e.kind==="hint") { hintCount=e.number; $("hintText").textContent=hints[hintCount-1]; }
    if(e.kind==="run") { $("stdin").value=e.input; consoleText="Запуск запрошен."; }
    if(e.kind==="result") consoleText=runOutput(e);
  }
  async function lock(id) {
    if(release) {release();release=null;}
    if(!navigator.locks) return;
    await new Promise((ok,fail)=>{
      navigator.locks.request(prefix+id,{ifAvailable:true},held=>{
        if(!held) {fail(new Error("Эта попытка открыта для редактирования в другом окне."));return;}
        return new Promise(done=>{release=done;ok();});
      }).catch(fail);
    });
  }
  async function open(id) {
    const next=await api("/api/attempts/"+id);
    if(!next.submitted) await lock(id);
    item=next;
    rev=item.revision;
    last=item.starter;
    hintCount=0;latestMs=0;consoleText="";
    $("hintText").textContent="";$("stdin").value=task?.examples[0][0] ?? "-5";
    item.events.forEach(updateFrom);
    pending=[];
    const stored=localStorage.getItem(prefix+id);
    if(stored && !item.submitted) {
      const local=JSON.parse(stored);
      const acknowledged=rev-local.rev;
      if(acknowledged>=0) pending=local.pending.slice(acknowledged);
      pending.forEach(updateFrom);
    }
    $("stdout").textContent=consoleText||"Здесь появится результат запуска.";
    paint();controls();
    const status=$("checkStatus");
    status.hidden=true;
    if(item.submitted && item.events.at(-1)?.checked===true) {
      status.hidden=false;status.dataset.state="pass";status.textContent="Верно! Все проверки пройдены. Работа сдана.";
    }
    state.textContent=item.submitted?finalStatus:"Черновик восстановлен.";
    if(pending.length) await flush();
  }
  $("start").onclick=async()=>{
    busy=true;controls();
    try {
      const a=await api("/api/attempts",{exercise:task?.id ?? "temperature"});
      localStorage.setItem(activeKey,a.id);
      await open(a.id);
      state.textContent="История записывается с момента старта.";
      showEditor();editor.focus();
    } catch(e) {state.textContent=e.message;} finally {busy=false;controls();}
  };
  host.addEventListener("paste",()=>{
    pastePending=true;
    setTimeout(()=>{pastePending=false;},0);
  },true);
  editor.onDidChangeModelContent(()=>{
    if(painting || !item || item.submitted) return;
    const value=model.getValue();
    if(value===last) return;
    $("checkStatus").hidden=true;
    if(new TextEncoder().encode(value).length>65536) {
      paint();state.textContent="Предел редактора — 64 КиБ.";return;
    }
    recentEdit=record(pastePending?"paste":"edit",difference(last,value));
    queueMicrotask(()=>{recentEdit=null;});
    last=value;
    diagnostics();
  });
  editor.onDidPaste(()=>{
    if(recentEdit && recentEdit.kind==="edit") {
      recentEdit.kind="paste";
      persist();
    }
  });
  host.addEventListener("copy",()=>{
    if(!item || item.submitted) return;
    const selection=editor.getSelection();
    const count=selection.isEmpty()?model.getLineLength(selection.startLineNumber):model.getValueLengthInRange(selection);
    record("copy",{count});
  },true);
  editor.addCommand(monaco.KeyCode.F5,()=>{if(!$("run").disabled) $("run").click();});
  editor.addCommand(monaco.KeyMod.CtrlCmd|monaco.KeyCode.KeyS,()=>{
    if(item && !item.submitted) flush().catch(e=>{state.textContent=e.message;});
  });
  $("hint").onclick=()=>{
    $("hintText").textContent=hints[hintCount++];
    record("hint",{number:hintCount}); controls();
  };
  $("run").onclick=async()=>{
    busy=true; controls();
    setExpanded(false);
    $("consolePane").open=true;
    $("consolePane").scrollIntoView({block:"nearest"});
    $("run").textContent="Выполняется…";
    diagnostics();
    const input=$("stdin").value;
    record("run",{input});
    $("stdout").textContent="Компиляция и запуск…";
    try {
      await flush();
      const result=await api("/api/attempts/"+item.id+"/run",{revision:rev,stdin:input});
      record("result",result);$("stdout").textContent=runOutput(result);
      if(!result.ok) diagnostics(result.output);
      await flush();
    } catch(e) {
      $("stdout").textContent=e.message;
      state.textContent="Запуск или сохранение не завершены. Можно повторить.";
    } finally {busy=false;controls();$("run").textContent="▶ Запустить код · F5";}
  };
  $("submit").onclick=async()=>{
    busy=true;controls();
    try {
      await flush();
      const status=$("checkStatus");
      status.hidden=false;status.dataset.state="pending";
      const progress=text=>{status.textContent=text;};
      await javaChecks.check(task?.id ?? "temperature",last,
        (sample,stdin)=>api("/api/attempts/"+item.id+"/check-run",{revision:rev,sample,stdin}),progress);
      record("result",{ok:true,output:"Все проверки задания пройдены.",checked:true});
      await flush();
      const result=await api("/api/attempts/"+item.id+"/submit",{base:rev,events:[]});
      item.submitted=result.submitted;
      status.dataset.state="pass";
      status.textContent=$("nextTask").hasAttribute("href") ? "Верно! Работа сдана. Можно перейти к следующему заданию." : "Верно! Вы завершили последнее задание.";
      if(release) {release();release=null;}
      localStorage.removeItem(prefix+item.id);
      state.textContent=finalStatus;
    } catch(e) {
      const status=$("checkStatus");status.hidden=false;status.dataset.state="retry";
      status.textContent="Пока не сдано. "+e.message;state.textContent="Можно исправить код и повторить проверку.";
    }
    finally {busy=false;controls();}
  };
  setInterval(()=>{if(item && !item.submitted && pending.length) flush().catch(()=>state.textContent="Нет подтверждения сервера. Черновик остаётся в браузере.");},10000);
  const old=localStorage.getItem(activeKey);
  last=task?.starter ?? (await api("/api/exercise")).starter;paint();
  if(old) {
    try {await open(old);}
    catch(e){state.textContent=e.message; if(!item) { $("start").disabled=false; $("start").textContent="Новая попытка"; } }
  } else controls();
}

async function teacher() {
  const tasks=await api("/api/exercises");
  let selected=null, events=[], snapshots=[], pos=0, duration=0, playing=false, frame=0, lastTick=0, selection=0;
  const list=$("attempts"), seek=$("seek");
  function fold(s,e) {
    if(e.kind==="edit" || e.kind==="paste") s.code=apply(s.code,e);
    if(e.kind==="run") {s.input=e.input;s.output="Ввод: "+e.input+"\nЗапуск запрошен.";}
    if(e.kind==="result") s.output="Ввод: "+s.input+"\n"+runOutput(e);
  }
  function stop() {playing=false;cancelAnimationFrame(frame);$("play").textContent="▶ Смотреть";}
  let renderedIndex=-1;
  function draw(ms) {
    pos=Math.max(0,Math.min(ms,duration));seek.value=pos;
    $("clock").textContent=clock(pos)+" / "+clock(duration);
    let lo=0, hi=events.length;
    while(lo<hi) {const mid=(lo+hi)>>1;if(events[mid].ms<=pos) lo=mid+1;else hi=mid;}
    $("eventName").textContent=pos===duration && selected.submitted?"Работа отправлена":lo?names[events[lo-1].kind]:"Начало попытки";
    if(renderedIndex===lo) return lo;
    renderedIndex=lo;
    const snap=snapshots[Math.floor(lo/80)], state={...snap};
    for(let i=snap.i;i<lo;i++) fold(state,events[i]);
    const e=events[lo-1], code=$("replayCode");
    code.replaceChildren();
    if(e && ["edit","paste"].includes(e.kind) && e.text) {
      const chars=Array.from(state.code), n=Array.from(e.text).length, mark=document.createElement("mark");
      mark.textContent=e.text;
      code.append(chars.slice(0,e.at).join(""),mark,chars.slice(e.at+n).join(""));
    } else code.textContent=state.code;

    $("replayConsole").textContent=state.output;
    return lo;
  }
  function tick(t) {
    if(!playing) return;
    let next=pos+(t-lastTick)*Number($("speed").value);lastTick=t;
    const i=draw(next);
    if($("skip").checked && events[i] && events[i].ms-pos>3500) draw(events[i].ms-450);
    else if($("skip").checked && !events[i] && duration-pos>3500) draw(duration-450);
    if(pos>=duration) stop(); else frame=requestAnimationFrame(tick);
  }
  seek.oninput=()=>{stop();draw(Number(seek.value));};
  $("play").onclick=()=>{
    if(playing) {stop();return;}
    if(pos>=duration) draw(0);
    playing=true;lastTick=performance.now();$("play").textContent="Ⅱ Пауза";frame=requestAnimationFrame(tick);
  };
  function marker(ms,label) {
    const b=document.createElement("button");b.textContent=clock(ms)+"  "+label;b.onclick=()=>{stop();draw(ms);};return b;
  }
  async function choose(id) {
    const token=++selection;
    const a=await api("/api/attempts/"+id);
    if(token!==selection) return;
    stop(); renderedIndex=-1;selected=a;events=a.events;location.hash=id;
    for(const b of list.children) {
      if(b.dataset.id===id) b.setAttribute("aria-current","true");else b.removeAttribute("aria-current");
    }
    duration=Math.max(events.at(-1)?.ms||0,a.submitted?a.submitted-a.started:0);
    seek.max=duration||1;seek.step=1;
    const state={code:a.starter,output:"Запусков пока нет."};
    snapshots=[{i:0,...state}];
    const marks=$("marks");marks.replaceChildren(marker(0,"Начало"));
    events.forEach((e,i)=>{
      fold(state,e);
      if((i+1)%80===0) snapshots.push({i:i+1,...state});
      if(e.kind!=="edit") marks.append(marker(e.ms,names[e.kind]));
    });
    if(a.submitted) marks.append(marker(duration,"Сдано"));
    $("empty").hidden=true;$("review").hidden=false;draw(duration);
    $("teacherState").textContent=a.submitted?"Открыта сданная работа.":"Открыт сохранённый черновик. Обновите список, чтобы увидеть новые изменения.";
  }
  async function refresh() {
    const items=await api("/api/attempts");list.replaceChildren();
    for(const [i,a] of items.entries()) {
      const b=document.createElement("button"), detail=document.createElement("small");b.className="attempt";b.dataset.id=a.id;
      const task=tasks.find(t=>t.id===a.exercise);
      b.append(task ? "ЛР"+task.lab+" · "+task.title : "Температура за окном");detail.textContent=(a.submitted?"Сдана":"Черновик")+" · "+new Date(a.started).toLocaleString("ru-RU",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"});b.append(detail);
      b.onclick=()=>choose(a.id).catch(e=>$("teacherState").textContent=e.message);list.append(b);
    }
    if(items.length) await choose(items.find(a=>a.id===location.hash.slice(1))?.id||items[0].id);
  }
  $("refresh").onclick=()=>refresh().catch(e=>$("teacherState").textContent=e.message);
  if(window.javaPilot) window.javaPilot.onImport(refresh);
  await refresh();
}
const reviewing=window.javaPilot ? new URLSearchParams(location.search).get("role")==="teacher" : location.pathname==="/teacher";
async function initPractice() {
  if(reviewing && window.javaPilot) {
    if(!await window.javaPilot.guardReview()) return;
    $("teacherLink").hidden=false;
  } else $(reviewing?"teacher":"student").hidden=false;
  $(reviewing?"teacherLink":"studentLink").setAttribute("aria-current","page");
  await (reviewing?teacher():student());
}
initPractice().catch(e=>$(reviewing?"teacherState":"saveState").textContent=e.message);
