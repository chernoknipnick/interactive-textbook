"use strict";
(() => {
const $ = id => document.getElementById(id);
const api = (path, body) => window.javaPilot.request(path, body);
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
  const requested=new URLSearchParams(location.search).get("task");
  const tasks=window.studentConfig?.exercises || [];
  const task=tasks.find(t=>t.id===requested) || tasks[0];
  const free=new URL("./",document.baseURI);
  if(task) free.searchParams.set("task",task.id);
  for (const id of ["freePractice","freeChoice","freeGate"]) $(id).href=free.href;
  if(window.textbookConfig?.javaPilot!==true && window.textbookConfig?.javaPractice?.enabled!==true) {
    $("gateStatus").textContent="Сдача в журнал пока закрыта. После входа можно тренироваться без записи.";
    $("signIn").classList.remove("primary");
    $("freeGate").className="btn primary";
    return;
  }
  if(!window.javaPilot || !task || !window.studentJava || !window.createJavaEditor) {
    $("gateStatus").textContent="Не удалось загрузить практикум. Обнови страницу или открой свободный режим.";
    return;
  }
  const accountId=await window.javaPilot.identify();
  if(!accountId) {
    $("signIn").href="../account/?work="+encodeURIComponent(task.id);
    $("signIn").textContent="Войти или зарегистрироваться";
    $("gateStatus").textContent="Для выполнения ЛР нужен вход. Для сдачи дополнительно нужны группа и допуск преподавателя.";
    return;
  }
  const prefix="textbook-java-work/"+accountId+"/";
  const activeKey=prefix+"active/"+task.id;
  const hints=task.hints;
  const examples=task.id==="lr2-range" ? [["9","OUT"],["15","IN"],["21","OUT"]] : task.examples;
  const picker=$("exercisePicker");
  function taskUrl(id) {
    const url=new URL(location.href);
    url.search=""; url.hash="";
    url.searchParams.set("task",id);
    return url.href;
  }
  for(const lab of [1,2]) {
    const group=document.createElement("optgroup");group.label="Лабораторная "+lab+" · вариант 1";
    for(const t of tasks.filter(t=>t.lab===lab)) group.append(new Option("ЛР"+lab+" · "+t.title,t.id));
    picker.append(group);
  }
  picker.value=task.id;
  picker.disabled=false;
  picker.onchange=()=>location.assign(taskUrl(picker.value));
  document.title=task.title+" · Сдача ЛР"+task.lab+" · Java";
  const index=tasks.indexOf(task);
  const following=tasks[index+1];
  if(task) {
    document.querySelector("#student h1").textContent=task.title;
    document.querySelector("#student .eyebrow").textContent="ЛР"+task.lab+" · Вариант 1 · Задание "+task.number+" · Шаг "+(index+1)+" из "+tasks.length;
    $("instruction").textContent=task.instruction;
    const source=$("labSource");source.hidden=false;
    const article="java/work-lab0"+task.lab+".html";
    source.href="../"+article;
    source.textContent="Открыть ЛР"+task.lab+" целиком ↗";
    const table=document.querySelector("#assignment table"), body=table.tBodies[0];
    body.replaceChildren();
    table.tHead.rows[0].cells[0].hidden=!task.readsInput;
    for(const [input,output] of examples){
      const row=body.insertRow();
      if(task.readsInput) row.insertCell().textContent=input;
      row.insertCell().textContent=output;
    }
    $("inputPanel").hidden=!task.readsInput;
    $("inputPanel").parentElement.classList.toggle("output-only",!task.readsInput);
    $("stdin").value=examples[0][0];
    if(following) {
      $("nextTask").href=taskUrl(following.id);
      if(following.lab!==task.lab) $("nextTask").textContent="Перейти к ЛР"+following.lab+" →";
    }
  }
  const host=$("code"), state=$("saveState");
  $("student").hidden=false;
  $("gate").hidden=true;
  const consent=$("consent");
  consent.checked=false;
  let previous;
  try { previous=localStorage.getItem(activeKey); }
  catch {
    state.textContent="Браузер блокирует сохранение черновика. Разреши хранение данных или выбери свободный режим.";
    return;
  }
  if(previous) {
    $("start").textContent="Продолжить работу";
    state.textContent="На этом устройстве есть сохранённая попытка.";
  }
  if(task.id==="lr2-range") {
    $("adaptiveNotice").hidden=false;
    // The weekly exercise is independent of today's editor and never starts a recording.
    import("./retention-student.js").catch(()=>{state.textContent="Расписание проверки недоступно. Обнови страницу.";});
  }
  consent.onchange=()=>{$("start").disabled=!consent.checked;};
  $("start").onclick=async()=>{
    if(!consent.checked || $("start").disabled) return;
    $("start").disabled=consent.disabled=picker.disabled=true;
    state.textContent="Загружаем редактор…";
    try {
      await window.javaPilot.startStorage();
      if(previous && localStorage.getItem(activeKey)!==previous) throw new Error("Черновик изменился в другой вкладке.");
      await activate();
    } catch (error) {
      state.textContent=(error.message || "Редактор не загрузился.")+" Обнови страницу, чтобы повторить.";
      $("start").hidden=true;
      $("editorPane").hidden=$("consolePane").hidden=$("permission").hidden=true;
      picker.disabled=false;
      $("studentState").textContent="Запись выключена";
    }
  };
  async function activate() {
    $("editorPane").hidden=$("consolePane").hidden=false;
    const editor=await createJavaEditor(host);
    const model=editor.getModel();
    let adaptiveRoute=null;
    if(task.id==="lr2-range") {
      try {
        await import("./learning-student.js");
        const {createRangeRoute}=await import("./adaptive-range.mjs");
        adaptiveRoute=createRangeRoute({
          accountId,execute:window.javaPilot.runAdaptiveJava,
          nextTaskUrl:$("nextTask").getAttribute("href"),
          backToCode:()=>{
            showEditor();host.scrollIntoView({block:"center"});editor.focus();
          }
        });
      } catch {
        $("assignment").before($("adaptiveNotice"));
        $("adaptiveNotice").textContent="Маршрут временно недоступен. Основную задачу можно решать и сдавать.";
      }
    }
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
    const finalStatus="Работа и история решения получены журналом преподавателя.";
    let item=null, rev=0, pending=[], last="", hintCount=0, saving=null, busy=false, latestMs=0, consoleText="", release=null;
    let verified=false, lastEvent=null, sealing=false;
    function observeVerification(event) {
      lastEvent=event;
      if(event.kind==="edit" || event.kind==="paste") verified=false;
      if(event.kind==="result" && event.checked) verified=event.ok===true;
    }
    function paint() {
      painting=true;
      try {model.setValue(last);diagnostics();} finally {painting=false;}
    }
    function showVerified() {
      const status=$("checkStatus");
      status.hidden=false;
      status.dataset.state="pass";
      status.textContent=following
        ? "Проверка пройдена. Работа ещё не сдана.\nНажми «Сдать решение». После отправки появится кнопка перехода к следующему заданию."
        : "Проверка пройдена. Работа ещё не сдана.\nНажми «Сдать решение», чтобы отправить последнее задание преподавателю.";
    }
    function showSubmitted() {
      const status=$("checkStatus");
      status.hidden=false;
      status.dataset.state="pass";
      status.textContent=following
        ? "Работа сдана. Дальше — ЛР"+following.lab+", шаг "+(index+2)+" из "+tasks.length+".\n«"+following.title+"»"
        : "Последнее задание ЛР"+task.lab+" сдано.\nПреподаватель получил решение. Можно вернуться к списку работ.";
    }
    function focusAction(button) {
      button.focus({preventScroll:true});
      $("solutionActions").scrollIntoView({block:"nearest"});
    }
    function controls() {
      const unsent=item && !item.submitted;
      const active=unsent && !item.finished;
      picker.disabled=busy;
      $("solutionActions").hidden=!item;
      $("student").toggleAttribute("data-submitted",Boolean(item?.submitted));
      $("nextTask").hidden=!item?.submitted || !following;
      $("finishTasks").hidden=!item?.submitted || Boolean(following);
      editor.updateOptions({readOnly:!active || busy});
      $("pause").hidden=!active;
      $("pause").disabled=busy;
      $("newAttempt").hidden=!item?.submitted;
      $("checkSolution").hidden=!active || verified;
      $("checkSolution").disabled=busy;
      $("submit").hidden=!unsent || (!verified && !item.finished);
      $("submit").textContent=item?.finished ? "Повторить отправку" : "Сдать решение";
      $("submit").disabled=busy;
      $("formatCode").disabled=!active || busy;
      $("hint").disabled=!active || busy || hintCount>=hints.length;
      $("run").disabled=$("stdin").disabled=!active || busy;
      $("studentState").textContent=item?.submitted?"Работа сдана":item?.finished?"Ожидает отправки":active?"Идёт запись решения":"Запись выключена";
    }
    function persist() {
      try {
        localStorage.setItem(prefix+item.id,JSON.stringify({rev,pending}));
      } catch { state.textContent="Память браузера недоступна. Дождись сохранения черновика перед закрытием."; }
    }
    function record(kind, fields={}) {
      latestMs=Math.max(latestMs,Date.now()-item.started,0);
      const entry={kind,ms:latestMs,...fields};
      observeVerification(entry);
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
      observeVerification(e);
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
      if(next.exercise!==task.id) throw new Error("Черновик относится к другому заданию.");
      item=next;
      rev=item.revision;
      last=item.starter;
      hintCount=0;latestMs=0;consoleText="";verified=false;lastEvent=null;
      $("hintText").textContent="";$("stdin").value=examples?.[0][0] ?? "-5";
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
      if(task.id==="lr2-range") {
        $("student").dataset.learningAttempt=id;
      }
      const status=$("checkStatus");
      status.hidden=true;
      if(item.submitted) showSubmitted();
      else if(item.finished) {
        status.hidden=false;
        status.dataset.state="retry";
        status.textContent="Решение осталось в этом браузере. Нажми «Повторить отправку», чтобы сдать его в журнал.";
      } else if(verified) showVerified();
      state.textContent=item.submitted?finalStatus:item.finished?"Проверка пройдена. Работа сохранена и ожидает подтверждения журнала.":"Черновик восстановлен.";
      if(pending.length) await flush();
      if(adaptiveRoute) await adaptiveRoute.open(id);
    }
    $("pause").onclick=async()=>{
      if(busy || !item || item.submitted || item.finished) return;
      busy=true;sealing=true;controls();
      try {
        await flush();
        location.replace(taskUrl(task.id));
      } catch {
        busy=false;sealing=false;controls();
        state.textContent="Черновик не сохранился. Чтобы остановить запись, закрой вкладку. Последние правки могут потеряться.";
      }
    };
    $("newAttempt").onclick=()=>location.replace(taskUrl(task.id));
    host.addEventListener("paste",()=>{
      pastePending=true;
      setTimeout(()=>{pastePending=false;},0);
    },true);
    editor.onDidChangeModelContent(()=>{
      if(painting || !item || item.submitted || item.finished) return;
      const value=model.getValue();
      if(value===last) return;
      if(sealing) {paint();return;}
      $("checkStatus").hidden=true;
      if(new TextEncoder().encode(value).length>65536) {
        paint();state.textContent="Предел редактора — 64 КиБ.";return;
      }
      recentEdit=record(pastePending?"paste":"edit",difference(last,value));
      queueMicrotask(()=>{recentEdit=null;});
      last=value;
      diagnostics();
      controls();
    });
    editor.onDidPaste(()=>{
      if(recentEdit && recentEdit.kind==="edit") {
        recentEdit.kind="paste";
        persist();
      }
    });
    host.addEventListener("copy",()=>{
      if(!item || item.submitted || item.finished || busy) return;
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
    async function checkOrSubmit(submitNow, fromButton=false) {
      if(busy || !item || item.submitted || (submitNow && !verified && !item.finished)) return;
      sealing=submitNow;
      busy=true;controls();
      const version=model.getVersionId(), source=last;
      function ensureCurrent() {
        if(model.getVersionId()!==version || source!==last) {
          throw new Error("Код изменился во время проверки. Проверь текущую версию.");
        }
      }
      try {
        await flush();
        const status=$("checkStatus");
        status.hidden=false;status.dataset.state="pending";
        if(!item.finished && !submitNow) {
          const progress=text=>{status.textContent=text;};
          try {
            await javaChecks.check(task.id,source,
              (sample,stdin)=>api("/api/attempts/"+item.id+"/check-run",{revision:rev,sample,stdin}),progress,
              {diagnoseRange:Boolean(adaptiveRoute)});
          } catch(error) {
            ensureCurrent();
            if(javaChecks.isAnswerError(error)) {
              if(adaptiveRoute && error.boundaries?.includes(10)) {
                error.message="Проверь свой прогноз для числа 10 в блоке «Твой маршрут по ЛР2».";
              }
              record("result",{ok:false,checked:true,output:error.message});
              await flush();
              if(adaptiveRoute && error.boundaries) await adaptiveRoute.offer(item.id,error.boundaries);
            }
            throw error;
          }
          ensureCurrent();
          record("result",{ok:true,output:"Все проверки задания пройдены.",checked:true});
          await flush();
          ensureCurrent();
          showVerified();
          return;
        }
        if(!item.finished) {
          // Runs and hints after a successful check are legitimate timeline events.
          // Finish the immutable payload with the verification for the same unchanged code.
          if(!lastEvent?.checked) {
            record("result",{ok:true,checked:true,output:"Передана версия кода, прошедшая проверку."});
            await flush();
          }
          const saved=await api("/api/attempts/"+item.id+"/finish",{base:rev,events:[]});
          item.finished=saved.finished;
        }
        status.textContent="Проверка пройдена. Отправляем работу в журнал…";
        const result=await api("/api/attempts/"+item.id+"/submit",{base:rev,events:[]});
        item.submitted=result.submitted;
        showSubmitted();
        if(release) {release();release=null;}
        localStorage.removeItem(prefix+item.id);
        state.textContent=finalStatus;
      } catch(e) {
        const status=$("checkStatus");status.hidden=false;status.dataset.state="retry";
        const notice=item.finished ? "Ожидает отправки. " : !submitNow ? "Проверка не завершена. " : "Пока не сдано. ";
        status.textContent=notice+e.message;
        if(item.finished) state.textContent="Проверенная версия сохранена в этом браузере.";
        else state.textContent=javaChecks.isAnswerError(e) ? "Можно исправить код и повторить проверку." : "Результат проверки не получен. Повторите попытку.";
      }
      finally {
        busy=false;sealing=false;controls();
        if(fromButton && item.submitted) focusAction($(following ? "nextTask" : "finishTasks"));
        else if(fromButton && verified && !$("submit").hidden) focusAction($("submit"));
      }
    }
    $("checkSolution").onclick=()=>checkOrSubmit(false,true);
    $("submit").onclick=()=>checkOrSubmit(true,true);
    setInterval(()=>{if(item && !item.submitted && pending.length) flush().catch(()=>state.textContent="Не удалось сохранить черновик. Не закрывай вкладку.");},10000);
    busy=true;
    if (!previous) {
      const attempt=await api("/api/attempts",{exercise:task.id});
      previous=attempt.id;
      localStorage.setItem(activeKey,previous);
    }
    await open(previous);
    $("permission").hidden=true;
    busy=false;
    controls();
    if(!item.finished && !item.submitted) {
      state.textContent=item.events.length ? "Черновик восстановлен. Запись возобновлена." : "История записывается с момента старта.";
      showEditor();
      host.scrollIntoView({block:"center"});
      editor.focus();
    }
    if(item.submitted && localStorage.getItem(activeKey)===item.id) localStorage.removeItem(activeKey);
    window.addEventListener("java-work-delivered",({detail})=>{
        if(item?.id!==detail.id) return;
        item.submitted=detail.submitted;
        if(localStorage.getItem(activeKey)===item.id) localStorage.removeItem(activeKey);
        if(release){release();release=null;}
        localStorage.removeItem(prefix+item.id);
        showSubmitted();
        state.textContent=finalStatus;controls();
      });
      window.addEventListener("java-work-pending",({detail})=>{
        if(item?.id!==detail.id || item.submitted) return;
        state.textContent=detail.message;
      });
    window.addEventListener("online",()=>{
      if(item.finished && !item.submitted && !busy) checkOrSubmit(true);
    });
  }
}
student().catch(error=>{
  $("student").hidden=true;
  $("gate").hidden=false;
  $("gateStatus").textContent=error.message || "Не удалось проверить вход. Открой личный кабинет.";
});
})();
