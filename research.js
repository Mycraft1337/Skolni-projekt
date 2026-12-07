(async()=>{
 const $=id=>document.getElementById(id),C=MindTrackCore;
 const cloud=new MindTrackCloud(window.MINDTRACK_CONFIG);
 const client=await cloud.clientReady();
 let rows=[],people=[],generation=0,authorId=null;

 function clear(){
  generation++; rows=[];people=[];authorId=null;
  $('researchContent').hidden=true;$('authorPanel').hidden=true;
  $('researchRows').replaceChildren();$('researchSummary').textContent='';
 }
 function leave(){clear();location.replace('./');}

 async function pages(table,request){
  const all=[];
  for(let offset=0;request===generation;offset+=500){
   const {data,error}=await client.functions.invoke('mindtrack-account',{body:{action:'research',table,offset}});
   if(request!==generation)return [];
   if(error){
    if([401,403].includes(error.context?.status))leave();
    throw Error('Přehled se nepodařilo načíst. Zkus to znovu.');
   }
   all.push(...data.rows);
   if(data.rows.length<500)break;
  }
  return all;
 }
 function render(){
  const n=Number($('researchRange').value),end=C.yesterday(),start=C.shiftDay(end,1-n);
  $('researchSummary').textContent=people.length+' účastníků · '+rows.length+' řádků celkem · období '+start+' až '+end;
  const index=new Map(rows.map(r=>[r.user_id+':'+r.day,r]));$('researchRows').replaceChildren();
  for(const p of people){let complete=0,missingMorning=0,missingEvening=0;const joined=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Prague',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(p.consent_at));
   for(let d=start;d<=end;d=C.shiftDay(d,1)){const r=index.get(p.user_id+':'+d);const m=r?.sleep_hours!=null,e=r?.social_minutes!=null;if(m&&e)complete++;if(d>=joined){if(!m)missingMorning++;if(!e)missingEvening++;}}
   const tr=document.createElement('tr');for(const v of [p.user_id,complete,missingMorning,missingEvening]){const td=document.createElement('td');td.textContent=v;tr.append(td);}$('researchRows').append(tr);
  }
 }
 async function load(){
  const request=++generation;
  $('researchStatus').textContent='Načítám…';$('researchContent').hidden=true;
  $('researchRefresh').disabled=true;
  try{
   const result=await Promise.all([pages('participants',request),pages('entries',request)]);
   if(request!==generation)return;
   [people,rows]=result;render();$('researchContent').hidden=false;
   $('researchStatus').textContent='Načteno '+new Date().toLocaleString('cs-CZ');
  }catch(error){if(request===generation)$('researchStatus').textContent=error.message;}
  finally{if(request===generation)$('researchRefresh').disabled=false;}
 }
 $('researchRange').onchange=render;
 $('researchRefresh').onclick=load;
 $('researchExport').onclick=()=>{const fields=['user_id','day','social_minutes','mood','sleep_minutes','sleep_quality','before_bed','bed_minutes','morning_recorded_at','evening_recorded_at','morning_received_at','evening_received_at'];const csv='\uFEFF'+[fields.join(';'),...rows.map(r=>fields.map(k=>'"'+String(r[k]??'').replace(/"/g,'""')+'"').join(';'))].join('\r\n');const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='mindtrack-vyzkum.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
 const isAuthor=session=>session?.user?.is_anonymous===false && session.user.app_metadata?.mindtrack_author===true;
 client.auth.onAuthStateChange((_event,session)=>{
  if(authorId&&(!isAuthor(session)||session.user.id!==authorId))leave();
 });
 window.addEventListener('storage',event=>{if(event.key==='mindtrack.auth.generation')leave();});
 window.addEventListener('pagehide',clear);
 window.addEventListener('pageshow',event=>{if(event.persisted)location.reload();});
 const {data,error}=await client.auth.getSession();
 if(error||!isAuthor(data.session))return leave();
 authorId=data.session.user.id;$('authorPanel').hidden=false;
 await load();
})();
