const enc=new TextEncoder(), dec=new TextDecoder();
export async function identity(code) {
  const clean=code.toUpperCase().replace(/[-\s]/g,"");
  if(!/^[A-F0-9]{20}$/.test(clean))throw Error("Проверьте код. Для онлайн-входа нужен код из 20 знаков.");
  const derive=tag=>crypto.subtle.digest("SHA-256",enc.encode("exam-v1/"+tag+"/"+clean));
  const proof=Array.from(new Uint8Array(await derive("access")),b=>b.toString(16).padStart(2,"0")).join("").toUpperCase();
  const key=await crypto.subtle.importKey("raw",await derive("work"),"AES-GCM",false,["encrypt","decrypt"]);
  const cache=new Map();
  async function seal(value,field){
    if(!value.trim())return "";
    const old=cache.get(field);
    if(old?.value===value)return old.box;
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const data=new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:enc.encode(field)},key,enc.encode(value)));
    const full=new Uint8Array(12+data.length);
    full.set(iv);full.set(data,12);
    let s="";
    for(let i=0;i<full.length;i+=4096)s+=String.fromCharCode(...full.subarray(i,i+4096));
    const box="v1."+btoa(s);
    cache.set(field,{value,box});
    return box;
  }
  async function open(box,field){
    if(!box)return "";
    if(!box.startsWith("v1."))throw Error("Неверная запись");
    const old=cache.get(field);
    if(old?.box===box)return old.value;
    const data=Uint8Array.from(atob(box.slice(3)),c=>c.charCodeAt(0));
    const value=dec.decode(await crypto.subtle.decrypt({name:"AES-GCM",iv:data.slice(0,12),additionalData:enc.encode(field)},key,data.slice(12)));
    cache.set(field,{value,box});
    return value;
  }
  return {proof,seal,open};
}
