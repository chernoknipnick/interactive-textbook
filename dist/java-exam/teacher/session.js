// Load only after config and the textbook's local Supabase SDK.
(() => {
  const script = document.currentScript;
  const teacher = script.dataset.role==="teacher";
  const config=window.textbookConfig;
  const endpoint=config?.javaPilot===true ? config.javaPilotApi : config?.javaExam?.api;
  const account=new URL(teacher?"../../account/":"../account/",location.href);
  function message(text){
    const p=document.getElementById("entry");
    p.hidden=false;p.textContent=text+" ";
    const a=document.createElement("a");a.href=account;a.textContent="В личный кабинет";p.append(a);
  }
  window.examMessage=message;
  async function start(){
    if(!endpoint||endpoint!==new URL("/functions/v1/java-exam",config.url).href||
       !endpoint.startsWith("https://")||location.protocol!=="https:"){
      message("Экзамен пока не подключён.");return;
    }
    const client=window.supabase.createClient(config.url,config.publishableKey,{
      auth:{storageKey:"textbook-account-session"}
    });
    const first=(await client.auth.getSession()).data.session;
    if(!first){message("Войдите через учебник.");return;}
    const owner=first.user.id;
    if(config.javaPilot===true){
      const allowed=await import(new URL("pilot-access.js",account).href)
        .then(access=>access.allowed(client,teacher?"admin":"student")).catch(()=>false);
      if(!allowed){message("Экзамен доступен только участникам репетиции.");return;}
    }
    // Keep an unacknowledged draft distinct from other students on this device.
    if(!teacher) window.examDraftPrefix="java-exam-v1/"+owner+"/";
    client.auth.onAuthStateChange((_event,session)=>{
      if(session?.user?.id!==owner)location.replace(account);
    });
    window.examRequest=async(path,options={})=>{
      if(!/^\/[a-z]+$/.test(path))throw Error();
      const session=(await client.auth.getSession()).data.session;
      if(!session||session.user.id!==owner){location.replace(account);throw Error();}
      const response=await fetch(endpoint+path,{signal:AbortSignal.timeout(20000),...options,cache:"no-store",credentials:"omit",
        redirect:"error",referrerPolicy:"no-referrer",headers:{
          "Content-Type":"application/json",apikey:config.publishableKey,
          Authorization:"Bearer "+session.access_token
        }});
      if(response.status===401){message("Сессия истекла. Войдите в учебник повторно.");}
      return response;
    };
    const res=await window.examRequest("/eligibility");
    if(!res.ok){message("Доступ не подтверждён. Повторите вход через кабинет.");return;}
    const info=await res.json();
    if(teacher?info.admin!==true:(!info.admitted||info.admin||(info.closed && !info.completed))){
      message("Сверьте допуск и расписание в кабинете.");return;
    }
    window.leaveExam=async()=>{
      await client.auth.signOut({scope:"local"});
      location.replace(account);
    };
    document.getElementById("entry").hidden=true;
    const main=document.createElement("script");main.src="app.js"+new URL(script.src).search;
    main.onerror=()=>message("Не удалось загрузить экзамен. Проверьте подключение и обновите страницу.");
    document.head.append(main);
  }
  start().catch(()=>message("Не удалось открыть экзамен. Проверьте подключение."));
})();
