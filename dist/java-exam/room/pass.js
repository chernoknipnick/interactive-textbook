// A temporary PIN only unwraps the existing seat key. Answer encryption is unchanged.
const enc=new TextEncoder();
const binary=s=>Uint8Array.from(atob(s),x=>x.charCodeAt(0));
const encoded=b=>btoa(String.fromCharCode(...new Uint8Array(b)));
export async function shortAccess(pin,room){
  const prefix="java-dec26/"+room+"/";
  const seed=await crypto.subtle.importKey("raw",enc.encode(pin),"PBKDF2",false,["deriveBits"]);
  const bits=new Uint8Array(await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",iterations:210000,salt:enc.encode(prefix)},seed,512));
  const tag=Array.from(bits.slice(0,32),b=>b.toString(16).padStart(2,"0")).join("");
  const key=await crypto.subtle.importKey("raw",bits.slice(32),"AES-GCM",false,["encrypt","decrypt"]);
  const options=iv=>({name:"AES-GCM",iv,additionalData:enc.encode(prefix+tag)});
  return {tag,async wrap(code){
    const iv=crypto.getRandomValues(new Uint8Array(12));
    return encoded(iv)+encoded(await crypto.subtle.encrypt(options(iv),key,enc.encode(code)));
  },async read(value){
    const out=await crypto.subtle.decrypt(options(binary(value.slice(0,16))),key,binary(value.slice(16)));
    const code=new TextDecoder().decode(out);
    if(!/^[A-F0-9]{20}$/.test(code))throw Error();
    return code;
  }};
}
