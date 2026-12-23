const get=id=>document.getElementById(id);
const domain="https://ksp-java-room-dec26.gememastervladimir.chatgpt.site";
const demo=location.search==="?rehearsal";
const params=new URLSearchParams(location.hash.slice(1));
const join=get("join"),remote=get("remote"),entry=get("entry");
if(get("studyLinks"))get("studyLinks").hidden=false;
entry.hidden=true;
const store="java-classroom-target-v1";
const allowedAddress=raw=>{
  const m=String(raw).trim().match(/^(?:http:\/\/)?(\d{1,3}(?:\.\d{1,3}){3})(?::8857)?\/?$/);
  if(!m)return "";
  const parts=m[1].split(".").map(Number);
  if(parts.some(n=>n>255)||parts.join(".")!==m[1])return "";
  const [a,b]=parts;
  return a===10||a===192&&b===168||a===172&&b>=16&&b<=31||m[1]==="127.0.0.1"?"http://"+m[1]+":8857":"";
};
let checking;
async function online(){
  if(checking)checking.abort();
  const controller=checking=new AbortController();
  const timer=setTimeout(()=>controller.abort(),9000);
  get("retry").hidden=get("internet").hidden=true;
  get("notice").textContent="Проверяем связь с онлайн-экзаменом…";
  try{
    const r=await fetch(domain+"/api/ready",{signal:controller.signal,cache:"no-store",redirect:"error",credentials:"omit",headers:demo?{"X-Rehearsal":"1"}:{}});
    if(!r.ok||(await r.json()).service!=="java-2026")throw Error();
    if(controller.signal.aborted||remote.hidden)return;
    get("notice").textContent="Онлайн-вход доступен по 8 цифрам или полному коду.";
    get("internet").hidden=false;
    if(demo||location.hash==="#online"||sessionStorage.getItem("ksp-java-v1-exam"))startOnline();
  }catch{
    get("notice").textContent="Вход по онлайн-коду пока недоступен. Если у вас код из 10 знаков, используйте вход в аудитории.";
    get("retry").hidden=false;
  }finally{clearTimeout(timer)}
}
function startOnline(){
  remote.hidden=join.hidden=true;
  entry.hidden=false;
  sessionStorage.removeItem(store);
  import("./online.js?pin=2").catch(()=>entry.textContent="Не удалось загрузить форму. Обновите страницу.");
}
get("retry").onclick=online;
get("internet").onclick=startOnline;
async function connect(raw,ref=""){
  const address=allowedAddress(raw),notice=get("network"),link=get("direct");
  link.hidden=true;
  if(!address){notice.textContent="Укажите местный адрес преподавателя. Например, 192.168.1.10.";return;}
  if(ref&&!/^[a-f0-9]{16}$/.test(ref)){notice.textContent="Проверьте ссылку преподавателя.";return;}
  get("connect").querySelector("button").disabled=true;
  notice.textContent="Подключаемся к компьютеру преподавателя…";
  try{
    const r=await fetch(address+"/api/room",{cache:"no-store",credentials:"omit",headers:{"X-Exam":"1"},redirect:"error",referrerPolicy:"no-referrer",signal:AbortSignal.timeout(9000)});
    const room=await r.json();
    if(!r.ok||room.service!=="java-classroom-v1"||!/^[a-f0-9]{16}$/.test(room.reference))throw Error();
    if(ref&&ref!==room.reference){notice.textContent="Адрес ведёт к другому компьютеру. Запросите актуальную ссылку.";return;}
    const reference=room.reference;
    sessionStorage.setItem(store,JSON.stringify({address,reference}));
    join.hidden=remote.hidden=true;
    await local(address,reference);
  }catch{
    notice.textContent="Связь не подтверждена. Сверьте адрес с преподавателем и подключение к сети аудитории. Если браузер блокирует соединение, откройте страницу напрямую.";
    link.href=address+"/";link.hidden=false;
  }finally{get("connect").querySelector("button").disabled=false;}
}
async function local(address,reference){
  const form=get("loginForm"),storage=store+"/"+reference;
  const message=text=>{entry.textContent=text;entry.hidden=false;};
  form.querySelector("h2").textContent="Вход в аудитории";
  form.querySelector("p").textContent="Компьютер преподавателя "+address+". Сверьте адрес. Введите код из 10 знаков. Работы сохраняются на этом компьютере по локальной сети без шифрования. При повторном входе достаточно кода.";
  const code=form.elements.code;
  code.maxLength=14;code.placeholder="XXXXX-XXXXX";
  window.examMessage=message;
  window.examRequest=async(path,opt={})=>{
    const token=sessionStorage.getItem(storage);
    const headers={"X-Exam":"1","X-Classroom":reference,"Content-Type":"application/json"};
    if(token)headers.Authorization="Bearer "+token;
    const r=await fetch(address+"/api"+path,{signal:AbortSignal.timeout(18000),...opt,headers,cache:"no-store",credentials:"omit",referrerPolicy:"no-referrer",redirect:"error"});
    if(r.status===401){sessionStorage.removeItem(storage);message("Сеанс завершён. Сохраните свой текст и войдите повторно.");}
    return r;
  };
  window.leaveExam=async()=>{
    const r=await window.examRequest("/logout",{method:"POST"});
    if(!r.ok&&r.status!==401)throw Error();
    sessionStorage.removeItem(storage);
    sessionStorage.removeItem(store);
    location.replace(location.pathname);
  };
  async function begin(){
    const r=await window.examRequest("/eligibility");
    if(!r.ok)throw Error();
    const info=await r.json();
    window.examDraftPrefix=storage+"/"+info.login+"/";
    entry.hidden=form.hidden=true;
    const script=document.createElement("script");script.src="./app.js?pin=2";
    script.onerror=()=>message("Обновите страницу для загрузки билета.");
    document.head.append(script);
  }
  if(sessionStorage.getItem(storage)){
    try{return await begin()}catch{message("Не удалось восстановить сеанс. Проверьте связь и повторите вход.");}
  }
  form.hidden=false;
  form.onsubmit=async e=>{
    e.preventDefault();
    const btn=form.querySelector("button");btn.disabled=true;
    try{
      const data=Object.fromEntries(new FormData(form));
      if(!/^[a-f0-9]{10}$/i.test(data.code.replace(/[-\s]/g,"")))return message("Для этого входа нужен код из 10 знаков.");
      const r=await window.examRequest("/login",{method:"POST",body:JSON.stringify(data)});
      const value=await r.json();
      if(!r.ok)return message(value.error||"Проверьте код.");
      sessionStorage.setItem(storage,value.token);form.reset();
      await begin();
    }catch{message("Нет связи с преподавателем. Проверьте подключение и повторите вход.");}
    finally{btn.disabled=false;}
  };
}
get("connect").onsubmit=e=>{e.preventDefault();connect(get("connect").elements.address.value);};
if(demo)join.hidden=true;
let saved;
try{saved=JSON.parse(sessionStorage.getItem(store));}catch{}
if(!demo&&location.hash!=="#online"&&(params.has("room")||saved?.address)){
  get("connect").elements.address.value=params.get("room")||saved.address;
  await connect(get("connect").elements.address.value,params.get("ref")||(!params.has("room")&&saved?.reference)||"");
}
if(!remote.hidden)online();
