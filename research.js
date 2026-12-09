function firstStudyWeek(entries){
 const dated=entries.filter(row=>row.social_minutes!=null||row.sleep_hours!=null)
   .sort((a,b)=>a.day.localeCompare(b.day));
 let run=[],longest=0;
 for(const row of dated){
  if(run.length&&row.day!==MindTrackCore.shiftDay(run[run.length-1].day,1))run=[];
  run.push(row);
  longest=Math.max(longest,run.length);
  if(run.length===7)return {days:run,longest};
 }
 return {days:[],longest};
}

(async()=>{
 const $=id=>document.getElementById(id),C=MindTrackCore;
 const cloud=new MindTrackCloud(window.MINDTRACK_CONFIG);
 const client=await cloud.clientReady();
 let rows=[],people=[],generation=0,authorId=null,ownerId=null;

 function clear(){
  generation++; rows=[];people=[];authorId=null;ownerId=null;
  $('researchContent').hidden=true;$('authorPanel').hidden=true;
  $('researchRows').replaceChildren();$('researchSummary').textContent='';
 }
 function leave(){clear();location.replace('./');}

 async function pages(table,request){
  const all=[];
  for(let offset=0;request===generation;offset+=500){
   const {data,error}=table==='participants'
    ?await client.functions.invoke('mindtrack-study-participants',{body:{offset}})
    :await client.functions.invoke('mindtrack-account',{body:{action:'research',table,offset}});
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
 const overviewHeaders=['Kód účastníka','Úplné dvojice','Chybí spánek','Chybí večer'];
 const responseColumns=[
  ['user_id','Kód účastníka',40],['day','Den zápisu',16],
  ['social_minutes','Čas na sítích (min)',23],['mood','Nálada (1–5)',18],
  ['sleep_minutes','Následující spánek (min)',29],['sleep_quality','Kvalita spánku (1–5)',24],
  ['before_bed','Sítě před spaním',22],['bed_minutes','Starší zápis před spaním (min)',35],
  ['morning_recorded_at','Ráno zapsáno (UTC)',25],['evening_recorded_at','Večer zapsáno (UTC)',25],
  ['morning_received_at','Ráno přijato (UTC)',25],['evening_received_at','Večer přijato (UTC)',25]
 ];
 const pragueDate=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Prague',year:'numeric',month:'2-digit',day:'2-digit'});
 function overview(){
  const period=Number($('researchRange').value),end=C.yesterday(),start=C.shiftDay(end,1-period);
  const periodRows=rows.filter(row=>row.day>=start&&row.day<=end);
  const index=new Map(periodRows.map(row=>[row.user_id+':'+row.day,row]));
  const admin=people.find(person=>person.user_id===ownerId);
  const ordered=[admin||{user_id:ownerId},...people.filter(person=>person.user_id!==ownerId)];
  const data=ordered.map(person=>{
   const joined=person.consent_at?pragueDate.format(new Date(person.consent_at)):null;
   let complete=0,missingMorning=0,missingEvening=0;
   for(let day=start;day<=end;day=C.shiftDay(day,1)){
    const row=index.get(person.user_id+':'+day);
    const morning=row?.sleep_hours!=null,evening=row?.social_minutes!=null;
    if(morning&&evening)complete++;
    if(joined&&day>=joined){if(!morning)missingMorning++;if(!evening)missingEvening++;}
   }
   return [person.user_id===ownerId?'admin':person.user_id,complete,missingMorning,missingEvening];
  });
  return {data,start,end,period,entryCount:periodRows.length};
 }
 function render(){
  const {data,start,end,entryCount}=overview();
  $('researchSummary').textContent='Počet zapojených účastníků: '+people.length+' · počet zápisů v období: '+entryCount+' · období '+start+' až '+end;
  const body=$('researchRows');body.replaceChildren();
  for(const values of data){
   const tr=document.createElement('tr');
   for(const value of values){const td=document.createElement('td');td.textContent=value;tr.append(td);}
   body.append(tr);
  }
 }
 function addSheet(workbook,name,columns){
  const sheet=workbook.addWorksheet(name,{views:[{state:'frozen',ySplit:1}]});
  sheet.columns=columns.map(([label,width])=>({header:label,width}));
  sheet.getRow(1).eachCell(cell=>{
   cell.font={bold:true,color:{argb:'FFFFFFFF'}};
   cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF423485'}};
  });
  return sheet;
 }
 function responseValue(row,key){
  const value=row[key];
  if(value==null)return null;
  if(key==='user_id')return value===ownerId?'admin':value;
  if(key==='day')return new Date(value+'T00:00:00Z');
  if(key.endsWith('_at'))return new Date(value);
  if(key==='before_bed')return value?'Ano':'Ne';
  return Number(value);
 }
 const genderLabels={boy:'Kluk',girl:'Holka',undisclosed:'Nechci uvést'};
 function genderLabel(person){return genderLabels[person?.study_gender]??null;}
 function studyExport(workbook,genders){
  const summary=addSheet(workbook,'Přehled studie',[
   ['Kód účastníka',40],['Stav',24],['Řada dní (max. 7)',22],
   ['Od',16],['Do',16],['Úplné dvojice',19],['Pohlaví (dobrovolné)',24]
  ]);
  const byPerson=new Map([[ownerId,[]]]);
  for(const person of people)if(!byPerson.has(person.user_id))byPerson.set(person.user_id,[]);
  for(const row of rows){
   if(!byPerson.has(row.user_id))byPerson.set(row.user_id,[]);
   byPerson.get(row.user_id).push(row);
  }
  const responses=[];
  for(const [id,entries] of byPerson){
   const {days,longest}=firstStudyWeek(entries);
   const name=id===ownerId?'admin':id;
   if(!days.length){
    summary.addRow([name,'Čeká na 7 dní',longest,null,null,null,genders.get(id)]);
    continue;
   }
   const complete=days.filter(row=>row.social_minutes!=null&&row.sleep_hours!=null).length;
   const result=summary.addRow([name,'Zařazeno',7,responseValue(days[0],'day'),responseValue(days[6],'day'),complete,genders.get(id)]);
   result.getCell(4).numFmt=result.getCell(5).numFmt='dd.mm.yyyy';
   responses.push(...days);
  }
  return responses;
 }
 function fullExport(workbook,genders){
  const {data,period}=overview();
  const summary=addSheet(workbook,'Přehled – '+period+' dní',[...overviewHeaders,'Pohlaví (dobrovolné)'].map((label,i)=>[label,i===0?40:24]));
  for(const row of data)summary.addRow([...row,genders.get(row[0]==='admin'?ownerId:row[0])]);
  return [...rows.filter(r=>r.user_id===ownerId),...rows.filter(r=>r.user_id!==ownerId)];
 }
 async function exportWorkbook(study){
  const request=generation,button=$(study?'studyExport':'researchExport');
  if(!authorId||$('researchContent').hidden||button.disabled)return;
  button.disabled=true;
  try{
   await import('./vendor/exceljs-4.4.0.min.js');
   if(request!==generation||!authorId)return;
   const workbook=new window.ExcelJS.Workbook();
   const genders=new Map(people.map(person=>[person.user_id,genderLabel(person)]));
   const ordered=study?studyExport(workbook,genders):fullExport(workbook,genders);
   const responses=addSheet(workbook,study?'Odpovědi za 7 dní':'Všechny odpovědi',[...responseColumns.map(([,label,width])=>[label,width]),['Pohlaví (dobrovolné)',24]]);
   for(const row of ordered){
    const added=responses.addRow([...responseColumns.map(([key])=>responseValue(row,key)),genders.get(row.user_id)]);
    responseColumns.forEach(([key],i)=>{
     if(row[key]==null)return;
     if(key==='day')added.getCell(i+1).numFmt='dd.mm.yyyy';
     if(key.endsWith('_at'))added.getCell(i+1).numFmt='dd.mm.yyyy hh:mm:ss';
    });
   }
   const bytes=await workbook.xlsx.writeBuffer();
   if(request!==generation||!authorId)return;
   const blob=new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
   const url=URL.createObjectURL(blob),link=document.createElement('a');
   link.href=url;link.download=study?'mindtrack-studie-7-dni.xlsx':'mindtrack-vyzkum.xlsx';link.click();
   setTimeout(()=>URL.revokeObjectURL(url),1000);
  }catch{if(request===generation)$('researchStatus').textContent='Excel se nepodařilo vytvořit. Zkus stažení znovu.';}
  finally{button.disabled=false;}
 }
 async function load(){
  const request=++generation;
  $('researchStatus').textContent='Načítám…';$('researchContent').hidden=true;
  $('researchRefresh').disabled=true;
  try{
   const result=await Promise.all([pages('participants',request),pages('entries',request),cloud.identify()]);
   if(request!==generation)return;
   [people,rows,ownerId]=result;render();$('researchContent').hidden=false;
   $('researchStatus').textContent='Načteno '+new Date().toLocaleString('cs-CZ');
  }catch(error){if(request===generation)$('researchStatus').textContent=error.message;}
  finally{if(request===generation)$('researchRefresh').disabled=false;}
 }
 $('researchRange').onchange=render;
 $('researchRefresh').onclick=load;
 $('studyExport').onclick=()=>exportWorkbook(true);
 $('researchExport').onclick=()=>exportWorkbook(false);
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
