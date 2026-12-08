import {createClient} from 'npm:@supabase/supabase-js@2.49.8';

const db=createClient(Deno.env.get('SUPABASE_URL'),Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),{
  auth:{persistSession:false}
});
const headers={
  'Access-Control-Allow-Origin':'https://mycraft1337.github.io',
  'Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info',
  'Content-Type':'application/json','Cache-Control':'no-store'
};
const reply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers});

Deno.serve(async req=>{
  if(req.method==='OPTIONS')return reply({});
  if(req.method!=='POST')return reply({error:'Method'},405);
  const token=req.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  if(!token)return reply({error:'Přihlášení chybí.'},401);
  try{
    const {data:{user},error}=await db.auth.getUser(token);
    if(error||user?.is_anonymous!==false)return reply({error:'Přihlášení není platné.'},401);
    if(user.app_metadata?.mindtrack_author!==true)return reply({error:'Pouze pro autora.'},403);
    const {offset}=await req.json();
    if(!Number.isSafeInteger(offset)||offset<0||offset>1000000)return reply({error:'Rozsah'},400);
    const result=await db.from('mindtrack_participants').select('user_id,consent_at,study_gender')
      .order('user_id').range(offset,offset+499);
    if(result.error)throw result.error;
    return reply({rows:result.data});
  }catch{return reply({error:'Přehled se nepodařilo načíst.'},500);}
});
