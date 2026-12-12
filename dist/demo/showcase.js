// Auth checks only the reviewer sign-in. There are no live data adapters on these pages.
(() => {
  "use strict";
  const script=document.currentScript;
  const page=script.dataset.page;
  const base=new URL("./",script.src);
  const version=new URL(script.src).search;
  const account=new URL("account/#overview",base);
  const key="textbook-showcase-auth";
  const el=id=>document.getElementById(id);
  const allowed=user=>user?.app_metadata?.textbook_showcase==="reviewer-v1" && !!user.email_confirmed_at;
  const reset=()=>{
    sessionStorage.removeItem("textbook-showcase-data");
    sessionStorage.removeItem("textbook-showcase-exam");
    sessionStorage.removeItem("textbook-showcase-view");
    sessionStorage.removeItem("textbook-showcase-mode");
  };
  const load=path=>new Promise((resolve,reject)=>{
    const part=document.createElement("script");
    part.src=new URL(path+version,base).href;
    part.onload=resolve;
    part.onerror=reject;
    document.body.append(part);
  });
  const failure=()=>{
    const msg=el("demo-status")||el("entry")||el("notice");
    if(el("loading"))el("loading").hidden=true;
    msg.hidden=false;
    msg.textContent="Не удалось открыть демоверсию. Проверьте соединение и обновите страницу.";
  };
  async function boot(){
    const {url,publishableKey}=window.textbookConfig;
    const {auth}=window.supabase.createClient(url,publishableKey,{
      auth:{storageKey:key,storage:sessionStorage,detectSessionInUrl:false}
    });
    // Even if the example is reloaded, its UI must never inherit the real client.
    window.supabase=undefined;
    window.textbookConfig=undefined;
    const logout=async()=>{
      try{await auth.signOut({scope:"local"});}
      finally{
        sessionStorage.removeItem(key);
        reset();
        location.replace(base.href);
      }
    };
    if(page==="login"){
      el("demo-form").onsubmit=async e=>{
        e.preventDefault();
        const button=el("demo-enter"), msg=el("demo-status");
        const login=el("demo-login").value.trim().toLowerCase();
        if(button.disabled)return;
        if(!/^expert-[a-f0-9]{8}$/.test(login)){
          msg.textContent="Укажите отдельный логин для демонстрации.";
          return;
        }
        button.disabled=true;
        msg.textContent="Проверяем доступ…";
        try{
          const {data,error}=await auth.signInWithPassword({
            email:login+"@example.com",password:el("demo-password").value
          });
          el("demo-password").value="";
          if(error || !allowed(data.user)){
            if(!error)await auth.signOut({scope:"local"});
            msg.textContent=error?.status===429?"Слишком много попыток. Попробуйте позже.":"Проверьте логин и пароль от демоверсии.";
            return;
          }
          reset();
          location.replace(account.href);
        }catch{failure();}
        finally{button.disabled=false;}
      };
      el("demo-enter").disabled=false;
      return;
    }
    const {data:session}=await auth.getSession();
    if(!session.session){location.replace(base.href);return;}
    const {data:identity,error}=await auth.getUser();
    if(error && (!error.status || error.status>=500)){failure();return;}
    if(error || !allowed(identity.user)){await logout();return;}
    window.addEventListener("pageshow",e=>{if(e.persisted)location.reload();});
    el("reset-showcase").onclick=()=>{
      if(!confirm("Вернуть демонстрационные группы, работы и оценки в исходное состояние?"))return;
      reset();
      if(location.pathname===account.pathname){
        history.replaceState(null,"",account.href);
        location.reload();
      }else location.replace(account.href);
    };
    await load("data.js");
    const data=window.createShowcaseData();
    if(page==="teacher"){
      await load("../java-exam/teacher/demo-exam.js");
      window.examRequest=window.createDemoExam(data);
      window.leaveExam=logout;
      window.examMessage=message=>{el("entry").textContent=message;el("entry").hidden=false;};
      el("entry").hidden=true;
      await load("../java-exam/teacher/app.js");
    }else if(page==="account"){
      if(location.search || location.hash==="#java-exam")history.replaceState(null,"",account.href);
      await load("../account/demo-labs.js");
      const adapter=window.createShowcaseClient(data,logout);
      window.textbookConfig={javaPilot:true,url:base.origin,publishableKey:"showcase"};
      window.supabase={createClient:()=>adapter};
      for(const path of ["admin.js","exam.js","account.js"])await load("../account/"+path);
    }
  }
  boot().catch(failure);
})();
