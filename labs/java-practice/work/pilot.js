"use strict";
(() => {
  const config = window.studentConfig;
  const settings = window.textbookConfig;
  const enabled = () => settings?.javaPilot === true || settings?.javaPractice?.enabled === true;
  if (!enabled() || !window.supabase?.createClient || !settings.url || !settings.publishableKey) return;
  const client = window.supabase.createClient(settings.url, settings.publishableKey, {
    auth: {storageKey:"textbook-account-session", detectSessionInUrl:false}
  });
  let accountId, opening, initialized=false;
  function accountChanged(id) {
    if(initialized && id!==accountId) {
      // Hide the workspace immediately on sign-out or an account switch on a shared device.
      initialized=false;
      document.getElementById("student").hidden=true;
      location.reload();
    }
  }
  client.auth.onAuthStateChange((_event,session)=>accountChanged(session?.user?.id ?? null));
  window.addEventListener("pageshow",event=>{if(event.persisted) location.reload();});
  async function sessionForAccount() {
    if(!enabled() || !initialized || !accountId) throw new Error("Сдача недоступна. Проверь вход в личном кабинете.");
    const {data,error}=await client.auth.getSession();
    const session=data?.session;
    if(error || !session || session.user.id!==accountId || !initialized)
      throw new Error("Войди в тот же аккаунт, чтобы продолжить.");
    return session;
  }
  async function identify() {
    const {data,error}=await client.auth.getSession();
    if(error) throw new Error("Не удалось проверить вход. Обнови страницу.");
    const session=data?.session;
    if (!session) return null;
    const current=await client.auth.getUser(session.access_token);
    const user=current.data?.user;
    if(current.error || !user || user.is_anonymous || user.id!==session.user.id)
      throw new Error("Не удалось подтвердить вход. Войди в личный кабинет и вернись к заданию.");
    if(!user.email_confirmed_at) throw new Error("Подтверди почту, затем снова войди в личный кабинет.");
    if(settings.javaPilot===true) {
      const allowed=await import("../../account/pilot-access.js")
        .then(access=>access.allowed(client,"student")).catch(()=>false);
      if(!allowed) throw new Error("Сдача доступна только участникам репетиции. Задания можно решать без записи.");
    }
    const membership=await client.from("textbook_memberships").select("group_id").eq("user_id",user.id).limit(1);
    if(membership.error) throw new Error("Не удалось проверить группу. Обнови страницу или попробуй позже.");
    if(!membership.data?.length) throw new Error("Чтобы сдать работу, вступи в группу в личном кабинете.");
    accountId=user.id;
    initialized=true;
    await sessionForAccount();
    return accountId;
  }
  async function startStorage() {
    await sessionForAccount();
    if(opening) return opening;
    opening=new Promise((resolve,reject)=>{
      const req=indexedDB.open("it-textbook-java-work-"+accountId,1);
      req.onupgradeneeded=()=>{
        const attempts=req.result.createObjectStore("attempts",{keyPath:"id"});
        attempts.createIndex("delivery","delivery");
      };
      req.onsuccess=()=>resolve(req.result);
      req.onerror=()=>reject(new Error("Браузер не разрешил сохранять черновики на устройстве."));
    });
    return opening;
  }
  // Pin the token to the identified student. Never queue one account's history under another account.
  async function rpc(name,payload) {
    const session=await sessionForAccount();
    let response;
    try {
      response=await fetch(settings.url+"/rest/v1/rpc/"+name,{
        method:"POST",headers:{apikey:settings.publishableKey,Authorization:"Bearer "+session.access_token,"Content-Type":"application/json"},
        body:JSON.stringify(payload),signal:AbortSignal.timeout(30000)
      });
    } catch {throw new Error("Не удалось связаться с журналом. Можно повторить отправку.");}
    if(!response.ok) {
      const detail=await response.json().catch(()=>({}));
      const code=detail.message;
      let message="Журнал не принял данные. Повтори попытку или сообщи преподавателю.";
      if(code?.includes("GROUP_REQUIRED")) message="Вступи в группу в личном кабинете и повтори отправку.";
      if(response.status===401) message="Сеанс истёк. Войди в тот же аккаунт и повтори отправку.";
      if(code?.includes("ATTEMPT_CONFLICT")) message="В журнале уже есть другая версия этой попытки. Сообщи преподавателю.";
      if(code?.includes("INVALID_JAVA")) message="Не удалось проверить историю попытки. Черновик сохранён. Обратись к преподавателю.";
      throw Object.assign(new Error(message), {code});
    }
    // PostgREST may return an empty response for a null scalar.
    const raw=await response.text();
    return raw ? JSON.parse(raw) : null;
  }
  async function access(mode, operation) {
    if(!opening) throw new Error("Войдите в личный кабинет.");
    const db=await opening;
    return new Promise((resolve,reject)=>{
      const tx=db.transaction("attempts",mode), store=tx.objectStore("attempts");
      let result, failure;
      const finish=value=>{result=value;};
      const fail=error=>{failure=error;tx.abort();};
      tx.oncomplete=()=>resolve(result);
      tx.onabort=()=>reject(failure||tx.error||new Error("Не удалось сохранить попытку."));
      operation(store,finish,fail);
    });
  }
  function change(row,e) {
    if(!e || !Number.isSafeInteger(e.ms) || e.ms<0 || e.ms<(row.events.at(-1)?.ms||0))
      throw new Error("Повреждена временная шкала.");
    if(e.kind==="edit" || e.kind==="paste") {
      const a=Array.from(row.code);
      if(!Number.isInteger(e.at)||!Number.isInteger(e.drop)||e.at<0||e.drop<0||e.at+e.drop>a.length||typeof e.text!=="string")
        throw new Error("Повреждена правка.");
      row.code=a.slice(0,e.at).join("")+e.text+a.slice(e.at+e.drop).join("");
      if(row.code.length>65536) throw new Error("Слишком большой файл Java.");
    } else if(!["hint","copy","run","result"].includes(e.kind)) throw new Error("Неизвестный тип события.");
    row.events.push(e); row.revision++;
  }
  function get(id) {
    return access("readonly",(s,done,fail)=>{const r=s.get(id);r.onsuccess=()=>r.result?done(r.result):fail(new Error("Попытка не найдена в этом браузере."));});
  }
  function newRow(exercise) {
    const task=config.exercises.find(s=>s.id===exercise);
    if(!task) throw new Error("Неизвестное задание.");
    const starter=task.starter;
    return {id:crypto.randomUUID(), started:Date.now(), submitted:null, exercise,starter,code:starter,revision:0,events:[]};
  }
  function save(id,batch,submit) {
    return access("readwrite",(s,done,fail)=>{
      const r=s.get(id);
      r.onsuccess=()=>{
        try {
          const row=r.result;
          if(!row || batch.base>row.revision) throw new Error("Версия черновика изменилась.");
          batch.events.forEach((e,i)=>{
            const seq=batch.base+i;
            if(seq<row.revision){
              if(JSON.stringify(row.events[seq])!==JSON.stringify(e)) throw new Error("Попытка изменена в другом окне.");
            } else {
              if(row.finished) throw new Error("Эта версия уже подготовлена к отправке.");
              change(row,e);
            }
          });
          if(row.revision!==batch.base+batch.events.length) throw new Error("Обновите страницу для синхронизации черновика.");
          if(submit && !row.finished) {
            const last=row.events.at(-1);
            if(last?.kind!=="result" || !last.ok || !last.checked) throw new Error("Сначала проверьте решение.");
            row.finished=Math.max(Date.now(),row.started+last.ms);
            row.delivery="pending";
          }
          s.put(row);done({revision:row.revision,finished:row.finished,submitted:row.submitted});
        } catch(e) {fail(e);}
      };
    });
  }
  const inFlight=new Map();
  async function deliver(id) {
    if(inFlight.has(id)) return inFlight.get(id);
    const job=sendAttempt(id);
    inFlight.set(id,job);
    try {return await job;} finally {inFlight.delete(id);}
  }
  async function sendAttempt(id) {
    const row=await get(id);
    if(row.submitted) return {submitted:row.submitted};
    if(!row.finished) throw new Error("Сначала проверьте решение.");
    const {exercise,starter,code,started,events}=row;
    const result=await rpc("textbook_submit_java",{
      p_attempt:{id,exercise,starter,code,started,submitted:row.finished,events}
    });
    if(result!==id) throw new Error("Журнал не подтвердил получение работы. Повтори отправку.");
    row.submitted=row.finished;
    row.delivery="sent";
    await access("readwrite",(s,done)=>{s.put(row);done();});
    window.dispatchEvent(new CustomEvent("java-work-delivered",{detail:{id,submitted:row.submitted}}));
    return {submitted:row.submitted};
  }
  async function run(source,input="") {
    const result=await window.studentJava.run(source,input);
    if(!result.ok && /^(?:Дождитесь окончания|Не удалось загрузить|Браузер не смог|Не удалось передать|Не удалось запустить)/.test(result.output))
      throw new Error(result.output);
    return result;
  }
  async function request(path,body) {
    if(path==="/api/exercises") return config.exercises;
    if(path==="/api/format"){
      try {const {formatJava}=await import("../format.mjs");return {code:await formatJava(body.code)};}
      catch {throw new Error("Не удалось отформатировать код. Проверьте синтаксис.");}
    }
    if(path==="/api/attempts"){
      if(body){const row=newRow(body.exercise);return access("readwrite",(s,done)=>{s.add(row);done(row);});}
      throw new Error("Задание не выбрано.");
    }
    const [, , ,id,action]=path.split("/");
    if(!action) return get(id);
    if(action==="events" || action==="finish") return save(id,body,action==="finish");
    if(action==="submit") return deliver(id);
    if(action==="run" || action==="check-run") {
      const row=await get(id);
      if(row.finished||row.revision!==body.revision) throw new Error("Версия запуска устарела.");
      return run(action==="check-run" ? body.sample : row.code,body.stdin);
    }
    throw new Error("Неизвестное действие.");
  }
  window.javaPilot={
    request,identify,startStorage,runAdaptiveJava:run,
    adaptive:p_request=>rpc("textbook_java_adaptive",{p_request}),
    learning:p_request=>rpc("textbook_java_learning_student",{p_request})
  };
})();
