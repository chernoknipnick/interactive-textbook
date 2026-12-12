// The weekly check belongs to the first response, even after another IDE attempt has begun.
(() => {
  "use strict";
  const query = new URLSearchParams(location.search);
  const placement = document.querySelector("#student .statebar");
  if (!placement) return;
  const requestedAttempt = query.get("repeat")?.toLowerCase();
  let followLink = Boolean(requestedAttempt);

  const panel = document.createElement("section");
  panel.className = "card";
  panel.id = "learning-retention";
  panel.setAttribute("aria-labelledby","weekly-title");
  panel.innerHTML = `
    <header class="weekly-heading">
      <h2 id="weekly-title">Проверка через неделю</h2>
      <button type="button" class="quiet weekly-refresh">Обновить</button>
    </header>
    <p class="weekly-status" role="status" tabindex="-1"></p>
    <div class="weekly-entries"></div>`;
  const style = document.createElement("style");
  style.textContent = `
    #learning-retention {margin:14px 0; min-width:0; border-inline-start:4px solid var(--teal); color:var(--text); scroll-margin-top:12px}
    #learning-retention .weekly-heading {display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; position:static; background:transparent; color:inherit; border:0}
    #learning-retention h2 {margin:0; font-size:clamp(1.15rem, 3vw, 1.4rem)}
    #learning-retention h3 {margin:0 0 3px; font-size:1.04rem}
    #learning-retention article {margin:10px 0 0; border-block-start:1px solid var(--line); padding-top:10px}
    #learning-retention article[aria-current="true"] {border-inline-start:3px solid var(--teal); padding-inline-start:10px; scroll-margin-block-start:12px}
    #learning-retention p {margin:6px 0; max-width:76ch; line-height:1.5}
    #learning-retention .weekly-meta {font-size:.95rem; color:var(--muted)}
    #learning-retention :is(p:empty,[hidden]) {display:none!important}
    #learning-retention fieldset {border:0; min-width:0; padding:0; margin:9px 0 0}
    #learning-retention legend {font-weight:600; padding:0; margin-bottom:8px; max-width:72ch; line-height:1.45}
    #learning-retention label {display:block; font-size:1rem}
    #learning-retention .weekly-answer {display:flex; flex-wrap:wrap; align-items:center; gap:8px; margin:4px 0}
    #learning-retention input {min-height:44px; width:min(100%,9rem); border:1px solid var(--muted); border-radius:6px; padding:5px 10px; font:inherit}
    #learning-retention button {min-height:44px; max-width:100%}
    #learning-retention :is(button,input):focus-visible {outline:3px solid var(--teal); outline-offset:2px}
  `;
  document.head.append(style);
  placement.after(panel);
  const list = panel.querySelector(".weekly-entries");
  const status = panel.querySelector(".weekly-status");
  const refresh = panel.querySelector(".weekly-refresh");
  const date = new Intl.DateTimeFormat("ru-RU", {dateStyle:"medium",timeStyle:"short",timeZone:"Europe/Moscow"});
  const when = value => date.format(new Date(value))+" МСК";
  function node(tag, value, cls) {
    const element = document.createElement(tag);
    if (value !== undefined) element.textContent=value;
    if (cls) element.className=cls;
    return element;
  }
  const post=data=>window.javaPilot.learning(data);
  let version=0, lastRead=0, timer;
  let saved=[];
  function article(row) {
    const item=node("article");
    item.dataset.attempt=row.id;
    item.dataset.state=row.delayed_status;
    if (row.id===requestedAttempt) item.setAttribute("aria-current","true");
    const stateTitle={ready:"Можно решать",waiting:"Ожидает срока",completed:"Ответ сохранён"};
    item.append(node("h3",stateTitle[row.delayed_status]));
    item.append(node("p","Первый ответ — "+when(row.transfer_at)+".","weekly-meta"));
    if (row.delayed_status==="waiting") {
      const opens=node("p","Новая задача откроется "+when(row.delayed_due_at)+".");
      opens.tabIndex=-1;
      item.append(opens);
      return item;
    }
    if (row.delayed_status==="completed") {
      const result=node("p","Твой ответ — "+row.delayed_answer+" ₽. "+(row.delayed_correct ? "Верно." : "Ответ неверный."));
      result.dataset.result="delayed"; result.tabIndex=-1;
      item.append(node("p",row.delayed_prompt),result,node("p","Ответ отправлен "+when(row.delayed_at)+".","weekly-meta"));
      return item;
    }
    const form=node("form");
    const fieldset=node("fieldset");
    const label=node("label","Твой ответ, ₽");
    const input=node("input");
    input.id="weekly-price-"+row.id; label.htmlFor=input.id;
    input.type="number"; input.name="delayed_answer"; input.inputMode="numeric";
    input.min="0"; input.max="999999"; input.step="1"; input.required=true; input.autocomplete="off";
    const submit=node("button","Отправить ответ","primary"); submit.type="submit";
    const answer=node("div",undefined,"weekly-answer"); answer.append(input,submit);
    const note=node("p"); note.setAttribute("role","status");
    fieldset.append(node("legend",row.delayed_prompt),label,answer);
    form.append(fieldset,node("p","Реши самостоятельно. Преподаватель увидит первый отправленный ответ. Запись редактора для этого не нужна.","weekly-meta"),note);
    item.append(form);
    form.onsubmit=async event=>{
      event.preventDefault();
      if (fieldset.disabled || !form.reportValidity() || !Number.isSafeInteger(input.valueAsNumber)) return;
      fieldset.disabled=true; note.textContent="Сохраняем ответ…";
      try {
        const updated=await post({action:"delayed",attempt:row.id,delayed_answer:input.valueAsNumber});
        if (updated?.id!==row.id || updated.delayed_status!=="completed") throw Error();
        ++version;
        const next=saved.map(prior=>prior.id===row.id ? updated : prior);
        render(next);
        list.querySelector('[data-attempt="'+row.id+'"] [data-result="delayed"]')?.focus({preventScroll:true});
        // A first assessment saved in another tab may have created another waiting review.
        await load();
      } catch {
        note.textContent="Не удалось подтвердить отправку. Обнови проверку, чтобы увидеть сохранённый результат.";
        fieldset.disabled=false;
        await load();
      }
    };
    return item;
  }
  function render(rows) {
    const order={ready:0,waiting:1,completed:2};
    saved=rows.filter(row=>Object.hasOwn(order,row.delayed_status) && row.transfer_at && row.delayed_due_at)
      .sort((a,b)=>order[a.delayed_status]-order[b.delayed_status] ||
        Date.parse(a.delayed_due_at)-Date.parse(b.delayed_due_at));
    const existing=new Map(Array.from(list.children,item=>[item.dataset.attempt,item]));
    let completedNow=false;
    for (const [index,row] of saved.entries()) {
      const key=JSON.stringify([row.transfer_at,row.delayed_status,row.delayed_due_at,row.delayed_at,row.delayed_answer,
        row.delayed_correct,row.delayed_prompt]);
      let item=existing.get(row.id);
      if (item?.dataset.state==="ready" && row.delayed_status==="completed") completedNow=true;
      if (item?.dataset.signature!==key) {
        const next=article(row); next.dataset.signature=key;
        if (item) item.replaceWith(next);
        item=next;
      }
      if (list.children[index]!==item) list.insertBefore(item,list.children[index]||null);
      existing.delete(row.id);
    }
    for (const orphan of existing.values()) orphan.remove();
    const requested = list.querySelector('article[aria-current="true"]');
    status.textContent=requestedAttempt && !requested ? "Проверка по ссылке недоступна для этого ученика." :
      saved.length ? "" : "После первого ответа про библиотеку здесь появится дата следующей проверки.";
    if (followLink) {
      followLink=false;
      const target=requested?.querySelector('input, [tabindex="-1"]') || status;
      target.focus({preventScroll:true});
      (requested || status).scrollIntoView({block:"start",behavior:"instant"});
    }
    schedule();
    if (completedNow) notifyAccount("completed");
  }
  function notifyAccount(message) {
    if (typeof BroadcastChannel!=="function") return;
    try {
      const notices=new BroadcastChannel("lr2-weekly");
      try { notices.postMessage(message); } finally { notices.close(); }
    } catch { /* The account also refreshes when the learner returns to its tab. */ }
  }
  function schedule() {
    clearTimeout(timer);
    const due=saved.reduce((first,row)=>row.delayed_status==="waiting"
      ? Math.min(first,Date.parse(row.delayed_due_at)) : first, Infinity);
    if (Number.isFinite(due) && !document.hidden) {
      const delay=due-Date.now();
      timer=setTimeout(load,delay>0 ? Math.min(delay+500,3600000) : 30000);
    }
  }
  async function load() {
    const token=++version;
    lastRead=Date.now();
    refresh.disabled=true;
    if (!list.childElementCount) status.textContent="Загружаем расписание проверки…";
    try {
      const rows=await post({action:"weekly_list"});
      if (!Array.isArray(rows)) throw Error();
      if (token===version) render(rows);
    } catch {
      if (token===version) status.textContent="Расписание проверки недоступно. Нажми «Обновить», чтобы попробовать снова.";
    } finally {if (token===version) refresh.disabled=false;}
  }
  refresh.onclick=load;
  document.addEventListener("lr2-first-answer-saved",()=>{notifyAccount("scheduled"); load();});
  document.addEventListener("visibilitychange",()=>{
    if (document.hidden) clearTimeout(timer);
    else if (Date.now()-lastRead>5000 || saved.some(row=>row.delayed_status==="waiting" && Date.parse(row.delayed_due_at)<=Date.now())) load();
    else schedule();
  });
  window.addEventListener("pageshow",event=>{if (event.persisted && Date.now()-lastRead>1000) load();});
  load();
})();
