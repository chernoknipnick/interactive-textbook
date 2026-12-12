// Private Supabase Edge Function. Deploy only the function folder, never on Pages.
import {createClient} from 'npm:@supabase/supabase-js@2';
import {exchange} from './gateway.mjs';
import materials from './materials.json' with {type:"json"};
const origin=Deno.env.get('EXAM_ORIGIN');
const owner_id=Deno.env.get('EXAM_OWNER_ID');
const url=Deno.env.get("SUPABASE_URL")!;
const secret=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db=createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false}});
Deno.serve(async req=>{
  if(!origin||!owner_id||req.headers.get("origin")!==origin)return new Response(null,{status:403});
  const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"GET,POST,OPTIONS",
    "Access-Control-Allow-Headers":"authorization,apikey,content-type","Vary":"Origin","Cache-Control":"no-store"};
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
  const reply=(status:number,obj:unknown)=>Response.json(obj,{status,headers});
  const parts=new URL(req.url).pathname.split("/");
  if(parts.at(-2)!=="java-exam")return reply(404,{});
  const path="/"+parts.at(-1),method=req.method;
  try{
    const token=req.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
    if(!token)return reply(401,{});
    const {data:{user},error}=await db.auth.getUser(token);
    if(error||!user?.email_confirmed_at||user.is_anonymous)return reply(401,{});
    const raw=method==="POST"?await req.text():"{}";
    if(raw.length>320000)return reply(413,{});
    const body=JSON.parse(raw);
    const read=async()=>{
      if(method==="GET" && (path==="/desk" || path==="/pending" ||
          (path==="/state" && user.id===owner_id))){
        const {data,error}=await db.rpc("java_exam_poll",{who:user.id,owner_id,view_name:path});
        if(error)throw Error();
        if(!data)throw Object.assign(Error("Только преподаватель."),{status:403});
        return data;
      }
      const {data,error}=await db.rpc("java_exam_read",{who:user.id,owner_id,initializing:path==="/eligibility"&&method==="GET"});
      if(error)throw Error();
      return data;
    };
    const write=async(patch:Record<string,unknown>)=>{
      const {data,error}=await db.rpc("java_exam_write",patch);
      if(error?.code==="40001")return false;
      if(error)throw Error();
      return data;
    };
    return reply(200,await exchange({read,write,method,path,body,materials}));
  }catch(error){
    if(error instanceof SyntaxError)return reply(400,{});
    if(error instanceof Error&&"status" in error&&[400,401,403,404,405,409].includes(Number(error.status)))
      return reply(Number(error.status),{error:error.message});
    return reply(503,{error:"Сервис экзамена временно недоступен."});
  }
});
