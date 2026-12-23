import {identity} from "./secure.js";
const apiBase=location.hostname==="chernoknipnick.github.io"?"https://ksp-java-room-dec26.gememastervladimir.chatgpt.site":"";
const demo=location.search==="?rehearsal";
const storage="ksp-java-v1-"+(demo?"test":"exam");
const entry=document.getElementById("entry"), form=document.getElementById("loginForm");
const message=text=>{entry.textContent=text;entry.hidden=false;};
const base=new URL(import.meta.url);
let session,box,ticket;
if(demo)document.querySelector(".eyebrow").textContent="Репетиция · данные отдельно";
window.examMessage=message;
async function decode(a){
  if(!a?.ticket||!Array.isArray(a.answers))return;
  ticket=a.ticket.id;
  a.answers=await Promise.all(a.answers.map((x,i)=>box.open(x,a.id+"/"+ticket+"/"+i)));
}
window.examRequest=async(path,opt={})=>{
  const headers={"Content-Type":"application/json","X-Exam":"1"};
  if(demo)headers["X-Rehearsal"]="1";
  if(session?.token)headers.Authorization="Bearer "+session.token;
  let body=opt.body;
  if(body&&["/save","/step","/submit"].includes(path)){
    const input=JSON.parse(body);
    if(input.edits)input.edits=await box.seal(input.edits,input.id+"/"+ticket+"/edits");
    input.answers=await Promise.all(input.answers.map((x,i)=>box.seal(x,input.id+"/"+ticket+"/"+i)));
    body=JSON.stringify(input);
  }
  const r=await fetch(apiBase+"/api"+path,{signal:AbortSignal.timeout(18000),...opt,body,headers,cache:"no-store",credentials:"omit",referrerPolicy:"no-referrer",redirect:"error"});
  if(r.status===401){
    sessionStorage.removeItem(storage);
    message("Сеанс завершён. Скопируйте несохранённый текст и войдите повторно.");
  }
  if(!r.ok||!["/state","/start","/step","/save","/submit"].includes(path))return r;
  const data=await r.json();
  await decode(path==="/state"?data.attempt:data);
  return Response.json(data);
};
window.leaveExam=async()=>{
  const r=await window.examRequest("/logout",{method:"POST"});
  if(!r.ok&&r.status!==401)throw Error();
  sessionStorage.removeItem(storage);
  location.reload();
};
async function begin(){
  box=await identity(session.code);
  const r=await window.examRequest("/eligibility");
  if(r.status===401){session=null;return login()}
  if(!r.ok)throw Error();
  const info=await r.json();
  window.examDraftPrefix=storage+"/"+info.login+"/";
  entry.hidden=true;form.hidden=true;
  const main=document.createElement("script");main.src=new URL("./app.js"+base.search,base);
  main.onerror=()=>message("Обновите страницу для загрузки билета.");
  document.head.append(main);
}
function login(){
  const study=document.getElementById("studyLinks");
  if(study)study.hidden=false;
  form.hidden=false;entry.hidden=true;
  form.onsubmit=async e=>{
    e.preventDefault();
    const button=form.querySelector("button");
    button.disabled=true;
    try{
      const data=Object.fromEntries(new FormData(form));
      const name=data.name.trim().replace(/\s+/gu," ");
      if(name&&!/^[\p{L} .’'-]{2,80}$/u.test(name))return message("Проверьте фамилию и имя.");
      const clean=data.code.replace(/[-\s]/g,"");
      if(/^\d{8}$/.test(clean)){
        message("Проверяем код…");
        const {shortAccess}=await import("./pass.js");
        const pass=await shortAccess(clean,demo?"test":"exam");
        const res=await window.examRequest("/pass",{method:"POST",body:JSON.stringify({tag:pass.tag})});
        const reply=await res.json();
        if(!res.ok)return message(reply.error||"Проверьте код.");
        data.code=await pass.read(reply.box);
      }else if(!/^[a-f0-9]{20}$/i.test(clean))return message("Нужны 8 цифр или полный код из 20 знаков.");
      box=await identity(data.code);
      const r=await window.examRequest("/login",{method:"POST",body:JSON.stringify({name:await box.seal(name,"name"),code:box.proof})});
      const result=await r.json();
      if(!r.ok)return message(result.error||"Вход не подтверждён.");
      session={code:data.code,token:result.token};
      sessionStorage.setItem(storage,JSON.stringify(session));
      form.reset();
      await begin();
    }catch{message("Нет связи с сервером. Проверьте подключение и повторите вход.");}
    finally{button.disabled=false;}
  };
}
async function boot(){
  try{
    session=JSON.parse(sessionStorage.getItem(storage));
    if(session?.token)return await begin();
    login();
  }catch{message("Не удалось восстановить сеанс. Обновите страницу после восстановления связи.");}
}
boot();
