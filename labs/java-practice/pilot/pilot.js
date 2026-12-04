"use strict";
(() => {
  const config = window.pilotConfig;
  const expired = () => Date.now() >= Date.parse(config.until);
  const close = () => location.replace("../#java");
  if (expired()) {close(); return;}
  setTimeout(close, Math.min(2147483647, Date.parse(config.until)-Date.now()));
  document.addEventListener("visibilitychange",()=>{if(expired()) close();});

  const reviewMode=new URLSearchParams(location.search).get("role")==="teacher";
  let client, ownerId;
  async function requireOwner() {
    if(!reviewMode) throw new Error("Требуется вход администратора.");
    if(!client) {
      client=window.supabase.createClient(window.textbookConfig.url,window.textbookConfig.publishableKey,
        {auth:{storageKey:"textbook-account-session"}});
      client.auth.onAuthStateChange((_event,session)=>{
        if(ownerId && session?.user?.id!==ownerId) location.replace("../account/");
      });
    }
    const {data:auth,error}=await client.auth.getUser();
    if(error || !auth.user) throw new Error("Требуется вход администратора.");
    const role=await client.from("textbook_administrators").select("user_id").eq("user_id",auth.user.id).maybeSingle();
    if(role.error || role.data?.user_id!==auth.user.id) throw new Error("Требуется доступ администратора.");
    ownerId=auth.user.id;
  }
  async function guardReview() {
    document.getElementById("teacher").hidden=true;
    try {
      await requireOwner();
      if(!document.hidden) document.getElementById("teacher").hidden=false;
      return true;
    } catch {location.replace("../account/");return false;}
  }
  if(reviewMode) {
    document.addEventListener("visibilitychange",()=>{
      if(document.hidden) document.getElementById("teacher").hidden=true;
      else guardReview();
    });
    window.addEventListener("pagehide",()=>{document.getElementById("teacher").hidden=true;});
    window.addEventListener("pageshow",e=>{if(e.persisted) guardReview();});
  }

  const opening = new Promise((resolve,reject)=>{
    const req=indexedDB.open("it-textbook-java-pilot-"+config.until,1);
    req.onupgradeneeded=()=>req.result.createObjectStore("attempts",{keyPath:"id"});
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(new Error("Браузер не разрешил сохранять попытки на устройстве."));
  });
  async function access(mode, operation) {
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
  function newRow(exercise="temperature", starter) {
    const task=config.exercises.find(s=>s.id===exercise);
    if(!task && exercise!=="temperature") throw new Error("Неизвестное задание.");
    starter=starter ?? task?.starter ?? config.starter;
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
              if(row.submitted) throw new Error("Работа уже сдана.");
              change(row,e);
            }
          });
          if(row.revision!==batch.base+batch.events.length) throw new Error("Обновите страницу для синхронизации черновика.");
          if(submit && !row.submitted) row.submitted=Date.now();
          s.put(row);done({revision:row.revision,submitted:row.submitted});
        } catch(e) {fail(e);}
      };
    });
  }
  let binaries;
  async function runtime(){
    if(!binaries) binaries=Promise.all(["jdk.zip","runner.core.wasm","runner.core2.wasm","runner.core3.wasm"].map(async name=>{
      const response=await fetch("./runtime/"+name);
      if(!response.ok) throw new Error("Не удалось загрузить Java 21. Повторите запуск.");
      return [name,new Uint8Array(await response.arrayBuffer())];
    })).catch(e=>{binaries=null;throw e;});
    return binaries;
  }
  function withInput(source,input) {
    // The browser JVM closes native stdin. Install the supplied bytes before Main's static fields initialize.
    // Mask comments and literals without moving offsets or changing the student's line numbers.
    const masked=source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"""[\s\S]*?"""|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, s=>" ".repeat(s.length));
    const decl=/\bclass\s+Main\b[^{};]*\{/.exec(masked);
    if(!decl) return source;
    const at=decl.index+decl[0].length;
    const raw=Array.from(new TextEncoder().encode(input+"\n"),b=>b>127?b-256:b).join(",");
    return source.slice(0,at)+" static {java.lang.System.setIn(new java.io.ByteArrayInputStream(new byte[]{"+raw+"}));} "+source.slice(at);
  }
  async function run(source,input,showPhase=true) {
    const status=document.getElementById("stdout");
    if(showPhase) status.textContent="Загружается Java 21. При первом запуске — около 23 МБ…";
    const assets=await runtime();
    if(expired()) throw new Error("Суточная проба завершена.");
    const worker=new Worker("./runtime/runner.worker.js",{type:"module"});
    return new Promise(resolve=>{
      let output="", timer;
      function finish(ok,message) {
        clearTimeout(timer);worker.terminate();
        resolve({ok,output:output+(message?(output?"\n":"")+message:"")});
      }
      function timeout(ms) {clearTimeout(timer);timer=setTimeout(()=>finish(false,"Превышено время выполнения."),ms);}
      timeout(150000);
      worker.onerror=()=>finish(false,"Браузер не смог запустить среду Java.");
      worker.onmessage=({data:e})=>{
        if(e.type==="phase") {
          if(showPhase) status.textContent=e.phase==="running"?"Программа выполняется…":"Компиляция в браузере…";
          if(e.phase==="running") timeout(20000);
        } else if(e.type==="output"){
          output+=e.text;
          if(output.length>10000){output=output.slice(0,10000);finish(false,"Достигнут предел вывода.");}
        } else if(e.type==="done") finish(!e.exitCode);
        else if(e.type==="error") finish(false,e.reported && output?"":e.message);
      };
      worker.postMessage({request:{id:1,action:"run",language:"java",javaVersion:21,scalaVersion:"3",className:"Main",source:withInput(source,input)},assets});
    });
  }
  async function request(path,body) {
    if(expired()){close();throw new Error("Проба завершена.");}
    if(path==="/api/exercises") return config.exercises;
    if(path==="/api/exercise") return {starter:config.starter};
    if(path==="/api/format"){
      try {const {formatJava}=await import("./format.mjs");return {code:await formatJava(body.code)};}
      catch {throw new Error("Не удалось отформатировать код. Проверьте синтаксис.");}
    }
    if(path==="/api/attempts"){
      if(body){const row=newRow(body.exercise);return access("readwrite",(s,done)=>{s.add(row);done(row);});}
      await requireOwner();
      return access("readonly",(s,done)=>{const r=s.getAll();r.onsuccess=()=>done(r.result.sort((a,b)=>b.started-a.started));});
    }
    const [, , ,id,action]=path.split("/");
    if(!action) {if(reviewMode) await requireOwner();return get(id);}
    if(action==="events"||action==="submit") return save(id,body,action==="submit");
    if(action==="run" || action==="check-run") {
      const row=await get(id);
      if(row.submitted||row.revision!==body.revision) throw new Error("Версия запуска устарела.");
      return run(action==="check-run" ? body.sample : row.code,body.stdin,action==="run");
    }
    throw new Error("Неизвестное действие.");
  }
  function onImport(refresh) {
    const file=document.getElementById("importFile"),status=document.getElementById("teacherState");
    document.getElementById("importAttempt").onclick=()=>file.click();
    file.onchange=async()=>{
      try {
        await requireOwner();
        const f=file.files[0];if(!f)return;
        if(f.size>4_000_000) throw Error();
        const doc=JSON.parse(await f.text()), a=doc.attempt;
        if(doc.format!=="java-pilot-1"||!Array.isArray(a.events)||a.events.length>40000||!Number.isSafeInteger(a.started)||!Number.isSafeInteger(a.submitted)||a.submitted<a.started) throw Error();
        if(typeof a.starter!=="string" || a.starter.length>65536) throw Error();
        const row=newRow(a.exercise ?? "temperature",a.starter);row.started=a.started;row.submitted=a.submitted;
        for(const e of a.events) change(row,e);
        if(row.code!==a.code) throw Error();
        await access("readwrite",(s,done)=>{s.put(row);done();});
        location.hash=row.id;await refresh();
      }catch {status.textContent="Не удалось открыть этот файл попытки.";}finally {file.value="";}
    };
  }
  window.javaPilot={request,onImport,guardReview};
})();
