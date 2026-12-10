const C=MindTrackCore, $=id=>document.getElementById(id), KEY='mindtrack.state.v2.'+window.mindtrackAccount.userId;
const cloud=window.mindtrackAccount.cloud;
let state, entries, toastTimer, busy=false, syncing=false, retryTimer, rangeDays=7;

function readState(){
 let saved;
 try{saved=JSON.parse(localStorage.getItem(KEY));}catch{}
 state=(Array.isArray(saved?.entries)?saved:null)||{entries:[],deleted:[],ownerId:window.mindtrackAccount.ownerId};
 entries=state.entries;
 // Records saved while sharing was paused must never enter the new upload queue.
 if(state.consent===false){
  for(const entry of entries){
   entry.keepIfMissing=true;
   if(entry.dirty||entry.localOnly)entry.localParts=entry.changedParts||C.presentParts(entry);
   entry.dirty=false;
   delete entry.changedParts;
  }
  state.hiddenDates=state.deleted;
  state.deleted=[];
 }
 delete state.consent;
 for(const entry of entries){
  // Older clients removed the day from the queue but retained its deletion ID.
  if(entry.dirty&&!C.remoteIdentity(entry)&&state.deletionIds?.[entry.date]&&!state.deleted.includes(entry.date))
   state.deleted.push(entry.date);
  if(entry.localOnly){
   entry.localParts=C.presentParts(entry);
   delete entry.localOnly;
  }
 }
}
readState();

// On browsers without Web Locks, exclusive IndexedDB transactions provide
// the same ordering. Separate databases let local edits proceed during uploads.
const lockDatabases={};
async function lock(name, action){
 if(navigator.locks)return navigator.locks.request(KEY+'.'+name,action);
 if(!lockDatabases[name]){
  lockDatabases[name]=new Promise((resolve,reject)=>{
   const open=indexedDB.open(KEY+'.lock.'+name,1);
   open.onupgradeneeded=()=>open.result.createObjectStore(name);
   open.onsuccess=()=>resolve(open.result);
   open.onerror=()=>reject(open.error);
  }).catch(error=>{delete lockDatabases[name];throw error;});
 }
 const db=await lockDatabases[name];
 return new Promise((resolve,reject)=>{
  const tx=db.transaction(name,'readwrite'), store=tx.objectStore(name);
  let done=false,result,failure;
  // Keep the transaction active across asynchronous work. Start only after
  // its first request succeeds, when this tab actually holds the lock.
  const keepAlive=()=>{if(!done)store.get(0).onsuccess=keepAlive;};
  store.get(0).onsuccess=()=>{
   keepAlive();
   Promise.resolve().then(action).then(value=>{result=value;done=true;},error=>{failure=error;done=true;});
  };
  tx.oncomplete=()=>failure?reject(failure):resolve(result);
  tx.onabort=()=>reject(tx.error||Error('Ukládání bylo přerušeno.'));
 });
}

function persistState() {
 entries.sort((a,b)=>b.date.localeCompare(a.date));
 state.entries=entries;
 localStorage.setItem(KEY,JSON.stringify(state));
}

function changeState(action){
 return lock('state',async()=>{
  readState();
  try{
   await action();
   persistState();
  }catch(error){readState();throw error;}
 });
}
window.addEventListener('storage',event=>{
 if(event.key===KEY){readState();refreshStatus();if(hasPending()&&!retryTimer)sync();}
});

function status(message){$('syncStatus').textContent=message;}
function entrySyncLabel(e,part){
 if(part ? C.pendingParts(e).includes(part) : e.dirty)return 'Čeká na odeslání';
 if(part ? e.localParts?.includes(part) : e.localParts?.length){
  return !part && e.localParts.length<C.presentParts(e).length ? 'Částečně v zařízení' : 'Uloženo v zařízení';
 }
 return 'Odesláno';
}
function refreshStatus(){renderDashboard();renderHistory();if(C.validDate($('date').value))updateChoices();}
function queueDelete(day){
 const entry=entries.find(item=>item.date===day);
 const identity=C.remoteIdentity(entry);
 if(!identity){
  if(entry?.firstWrite){
   state.cancelledWrites=state.cancelledWrites||{};
   state.cancelledWrites[entry.firstWrite.id]=day;
  }
  return;
 }
 state.deleted=[...new Set([...state.deleted,day])];
 state.deletionVersions=state.deletionVersions||{};
 state.deletionVersions[day]=crypto.randomUUID();
 state.deletionIds=state.deletionIds||{};
 state.deletionIds[day]=identity;
}
function hasPending(){return entries.some(e=>e.dirty)||state.deleted.length>0||Object.keys(state.cancelledWrites||{}).length>0;}

function overlayLocal(remote, local, fields){
 const privateParts=local.localParts||[];
 const pending=C.pendingParts(local).filter(part=>C.answerFields([part]).some(k=>fields.includes(k)));
 const result=C.copyParts(remote||{},local,privateParts);
 for(const key of fields)result[key]=local[key];
 for(const part of pending)result[part+'RecordedAt']=local[part+'RecordedAt'];
 result.schemaVersion=result.bedMinutes!=null?2:4;
 return {...result,remoteId:C.remoteIdentity(remote)||C.remoteIdentity(local),dirty:pending.length>0,
   changedFields:fields,changedParts:pending,localParts:privateParts};
}

async function uploadPending(){
 readState();
 if(!hasPending())return;
 status('Odesílám změny…');
 await cloud.identify(state.ownerId);
 let batch,deleted,versions,ids,cancelled;
 await changeState(()=>{
  batch=entries.filter(e=>e.dirty && !(state.deleted.includes(e.date)&&state.deletionIds?.[e.date]==='legacy'));
  for(const entry of batch){
   const key=C.remoteIdentity(entry)?'editWrite':'firstWrite';
   if(!entry[key]){
    entry[key]={id:crypto.randomUUID(),values:C.clean(entry),parts:C.pendingParts(entry),fields:C.pendingFields(entry)};
   }
  }
  deleted=[...state.deleted];versions={...state.deletionVersions};
  ids={...state.deletionIds};cancelled={...state.cancelledWrites};
 });
 const saved=await cloud.upload(batch,deleted,ids,cancelled)||[];
 await changeState(()=>{
  state.ownerId=cloud.userId;
  for(const sent of batch){
   const index=entries.findIndex(e=>e.date===sent.date);
   if(index<0)continue;
   const current=entries[index],reply=saved.find(e=>e.date===sent.date);
   const key=sent.editWrite?'editWrite':'firstWrite';
   const write=sent[key];
   if(write && write.id!==current[key]?.id)continue;
   if(reply?.deletedRemotely){
    if(C.remoteIdentity(current)!==C.remoteIdentity(sent))continue;
    if(current.localParts?.length){
     entries[index]={...C.copyParts({},current,current.localParts),remoteId:null,localParts:current.localParts};
    }else entries.splice(index,1);
    $('syncConflict').hidden=false;
    continue;
   }
   const sentFields=write?.fields||C.pendingFields(sent);
   const sentValues=write?.values||sent;
   const stillPending=C.pendingFields(current).filter(field=>!sentFields.includes(field)||current[field]!==sentValues[field]);
   entries[index]=overlayLocal(reply||sent,current,stillPending);
  }
  for(const id of Object.keys(cancelled))delete state.cancelledWrites[id];
  for(const day of deleted){
   if(state.deletionVersions?.[day]!==versions[day])continue;
   state.deleted=state.deleted.filter(value=>value!==day);
   if(state.deletionIds)delete state.deletionIds[day];
   if(state.deletionVersions)delete state.deletionVersions[day];
  }
 });
 status('Změny byly odeslány.');
}

async function sync(){
 if(syncing||busy)return;
 syncing=true;
 clearTimeout(retryTimer);retryTimer=null;
 try{
  await lock('cloud',uploadPending);
 }catch(error){
  status('Změny jsou uložené v zařízení. Odeslání se automaticky zkusí znovu.');
  retryTimer=setTimeout(sync,30000);
 }finally{
  syncing=false;refreshStatus();
  if(hasPending()&&!retryTimer)queueMicrotask(sync);
 }
}

function mergeHistory(remote) {
 const history=new Map(remote.map(e=>[e.date,e]));
 for(const day of [...state.deleted,...(state.hiddenDates||[])])history.delete(day);
 for(const entry of entries){
  if(entry.keepIfMissing&&!history.has(entry.date)){entry.localParts=C.presentParts(entry);entry.remoteId=null;}
  if(entry.dirty||entry.localParts?.length){
   const merged=overlayLocal(history.get(entry.date),entry,C.pendingFields(entry));
   if(entry.firstWrite||entry.editWrite)Object.assign(merged,{firstWrite:entry.firstWrite,editWrite:entry.editWrite,remoteId:C.remoteIdentity(entry)});
   history.set(entry.date,merged);
  }
 }
 entries=[...history.values()];state.ownerId=cloud.userId;
}

async function restoreCloud(){
 if(busy)return;
 try{
  await lock('cloud',async()=>{
   readState();
   while(hasPending())await uploadPending();
   await cloud.identify(state.ownerId);
   const remote=await cloud.load();
   await changeState(()=>mergeHistory(remote));
   if(activePeriod&&!$('entryForm').hidden)openForm(activePeriod);
   status('Odeslaná historie byla načtena.');
  });
 }catch(error){status(hasPending()?'Změny jsou uložené v zařízení. Odeslání se automaticky zkusí znovu.':'Historii se nepodařilo načíst. Zkontroluj připojení a zkus to znovu.');}
 refreshStatus();
 if(hasPending()&&!retryTimer)sync();
}
function available(){if(busy){showToast('Počkej na dokončení odesílání.');return false;}return true;}
function showView(name){document.querySelectorAll('.view').forEach(v=>v.classList.toggle('active',v.id===name+'View'));document.querySelectorAll('.nav-item').forEach(b=>b.classList.toggle('active',b.dataset.view===name));if(name==='dashboard')renderDashboard();if(name==='history')renderHistory();window.scrollTo(0,0);}
let formBase=null;
let activePeriod=null, followsToday=true, displayedToday=C.today();
const DRAFT_KEY='mindtrack.drafts.v4.'+window.mindtrackAccount.userId;
try{if(!localStorage.getItem(DRAFT_KEY)&&sessionStorage.getItem(DRAFT_KEY))localStorage.setItem(DRAFT_KEY,sessionStorage.getItem(DRAFT_KEY));}catch{}
function draftKey(){return $('date').value+':'+activePeriod;}
function sharedDraft(key){
 const saved=localStorage.getItem(DRAFT_KEY+'.'+key);
 return saved!==null?JSON.parse(saved):JSON.parse(localStorage.getItem(DRAFT_KEY)||'{}')[key];
}
function draftGeneration(key){
 return (localStorage.getItem(DRAFT_KEY+'.reset')||'')+'/'+(localStorage.getItem(DRAFT_KEY+'.reset.'+key)||'');
}
function tabDraft(key){
 const draft=JSON.parse(sessionStorage.getItem(DRAFT_KEY+'.'+key)||'null');
 return draft?.generation===draftGeneration(key)?draft.fields:{};
}
function readDraft(key){
 try{return {...sharedDraft(key),...tabDraft(key)};}catch{return {};}
}
function saveDraftField(key,name,value){
 const slot=DRAFT_KEY+'.'+key;
 sessionStorage.setItem(slot,JSON.stringify({generation:draftGeneration(key),fields:{...tabDraft(key),[name]:value}}));
 localStorage.setItem(slot,JSON.stringify({...sharedDraft(key),[name]:value}));
}
function clearSubmittedDraft(key,form){
 const slot=DRAFT_KEY+'.'+key;
 const remaining=fields=>Object.fromEntries(Object.entries(fields||{}).filter(([name,value])=>form.get(name)!==value));
 const shared=remaining(sharedDraft(key));
 localStorage.setItem(slot,JSON.stringify(Object.keys(shared).length?shared:null));
 const own=remaining(tabDraft(key));
 if(Object.keys(own).length)sessionStorage.setItem(slot,JSON.stringify({generation:draftGeneration(key),fields:own}));
 else sessionStorage.removeItem(slot);
}
function discardDraft(key){
 const slot=DRAFT_KEY+'.'+key;
 localStorage.setItem(DRAFT_KEY+'.reset.'+key,crypto.randomUUID());
 localStorage.setItem(slot,'null');
 sessionStorage.removeItem(slot);
}
function home(day, follow=day===undefined){
 if(!available())return;
 followsToday=follow;activePeriod=null;showView('entry');$('entryForm').hidden=true;
 $('date').max=C.today();$('date').value=day??C.today();
 updateChoices();
}
function navigate(view,day,period,mode='push'){
 if(!available())return;
 if(view==='entry'){
  home(day);
  if(period){
   openForm(period);
   const form=$('entryForm');
   form.focus({preventScroll:true});
   form.scrollIntoView?.({block:'start'});
  }
 }else showView(view);
 const route={user:window.mindtrackAccount.userId,view,day:period?$('date').value:day??null,period:period??null};
 const previous=history.state?.mindtrack;
 if(mode==='restore'||(mode==='push'&&JSON.stringify(previous)===JSON.stringify(route)))return;
 const parent=mode==='replace'?history.state?.parent:previous;
 if(mode==='replace'&&previous?.period&&parent?.user===route.user&&parent.view==='entry'&&!parent.period&&
    (parent.day??C.today())===(route.day??C.today())){
  history.back();
  return;
 }
 history[mode==='replace'?'replaceState':'pushState']({mindtrack:route,parent},'');
}
function restoreRoute(route){
 if(route?.user!==window.mindtrackAccount.userId)return false;
 if(!['entry','dashboard','history'].includes(route.view))return false;
 navigate(route.view,route.day??undefined,route.period,'restore');
 return true;
}
window.addEventListener('popstate',event=>{
 if(!restoreRoute(event.state?.mindtrack))navigate('entry',undefined,null,'replace');
});

function updateDay(){
 const today=C.today();
 if(today===displayedToday)return;
 displayedToday=today;
 $('todayLabel').textContent=new Date().toLocaleDateString('cs-CZ');
 $('date').max=today;
 const month=$('historyMonth');
 const wasCurrent=month.value===month.max;
 month.max=today.slice(0,7);
 if(wasCurrent)month.value=month.max;
 if(followsToday&&!activePeriod)$('date').value=today;
 refreshStatus();
}
function scheduleMidnight(){
 const next=new Date();next.setHours(24,0,0,0);
 setTimeout(()=>{updateDay();scheduleMidnight();},next.getTime()-Date.now()+1);
}
window.addEventListener('focus',updateDay);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)updateDay();});
scheduleMidnight();

function updateChoices(){
 const day=$('date').value;
 for(const period of ['morning','evening']){
   const key=period==='morning'?C.shiftDay(day,-1):day;
   const record=entries.find(e=>e.date===key);
   const done=period==='morning'?C.hasMorning(record):C.hasEvening(record);
   $(period+'Status').textContent=(done?'✓ Vyplněno · upravit':'Nevyplněno · otevřít')+' · '+(done?entrySyncLabel(record,period)+' · ':'')+(period==='morning'?'noc '+formatDate(key)+' → '+formatDate(day):formatDate(day));
   $(period+'Choice').setAttribute('aria-expanded',String(activePeriod===period));
 }
}
function openForm(period){
 if(!available())return;
 updateDay();
 activePeriod=period;
 const key=period==='morning'?C.shiftDay($('date').value,-1):$('date').value;
 const entry=entries.find(e=>e.date===key);
 formBase=entry?{...entry}:null;
 $('entryForm').reset();$('entryForm').hidden=false;$('formMessage').textContent='';
 for(const [selector,enabled] of [['.day-block',period==='evening'],['.night-block',period==='morning']]){
   const block=document.querySelector(selector);block.hidden=!enabled;
   block.querySelectorAll('input,button').forEach(el=>el.disabled=!enabled);
 }
 for(const [prefix,total] of [['social',entry?.socialMinutes],['sleep',entry?.sleepHours==null?null:Math.round(entry.sleepHours*60)]]){
   $(prefix+'H').value=total==null?'':Math.floor(total/60);$(prefix+'M').value=total==null?'':total%60;
 }
 for(const name of ['sleepQuality','mood']){const el=document.querySelector(`input[name="${name}"][value="${entry?.[name]}"]`);if(el)el.checked=true;}
 if(typeof entry?.beforeBed==='boolean')document.querySelector(`input[name="beforeBed"][value="${entry.beforeBed?'yes':'no'}"]`).checked=true;
 $('oldEvening').hidden=entry?.schemaVersion!==2;
 const draft=readDraft(draftKey());
 if(draft)for(const [name,value]of Object.entries(draft)){for(const el of document.getElementsByName(name)){if(el.type==='radio')el.checked=el.value===value;else el.value=value;}}
 updatePeriodLabels();updateChoices();refreshWheels();
}
const moodFormat=new Intl.NumberFormat('cs-CZ',{minimumFractionDigits:1,maximumFractionDigits:1});
const czechPlurals=new Intl.PluralRules('cs-CZ');
function counted(n,one,few,many){
 const form=czechPlurals.select(n);
 return n+' '+(form==='one'?one:form==='few'?few:many);
}
function recordCount(n){return counted(n,'záznam','záznamy','záznamů');}
function renderDashboard(){const list=recentDays();for(const [id,key,formatter] of [['avgSocial','socialMinutes',minutesLabel],['avgSleep','sleepHours',hoursLabel],['avgMood','mood',v=>moodFormat.format(v)+' / 5']]){const v=average(list,key);$(id).textContent=v===null?'—':formatter(v);}$('entryCount').textContent=list.filter(e=>C.hasMorning(e)&&C.hasEvening(e)).length;for(const [id,key] of [['socialCount','socialMinutes'],['sleepCount','sleepHours'],['moodCount','mood']])$(id).textContent=counted(list.filter(e=>e[key]!=null).length,'odpověď','odpovědi','odpovědí');$('trendChart').innerHTML=makeChart(list);renderInsights(list);$('recentEntries').innerHTML=entries.slice(0,4).map(entryRow).join('')||'Zatím nejsou záznamy.';wireRows();}
function entryRow(e){return `<div class="entry-row"><div>${esc(formatDate(e.date,{day:"numeric",month:"numeric",year:"numeric"}))}<small class="entry-sub">Den a následující noc · ${entrySyncLabel(e)}</small></div><div>${e.socialMinutes==null?'—':minutesLabel(e.socialMinutes)}<small> na sítích</small></div><div>${e.sleepHours==null?'—':hoursLabel(e.sleepHours)}<small> spánek${e.sleepQuality==null?'':` (${e.sleepQuality}/5)`}</small></div><div>Nálada ${e.mood==null?'—':e.mood+'/5'}</div><div class="row-actions"><button class="text-button" data-edit="${esc(e.date)}" data-period="evening">Večer</button><button class="text-button" data-edit="${esc(e.date)}" data-period="morning" ${e.date>=C.today()?'disabled title="Zapiš až následující ráno"':''}>Noc / ráno</button><button class="icon-button" data-delete="${esc(e.date)}" aria-label="Smazat">×</button></div></div>`;}
function renderHistory(){renderCalendar();$('historyCount').textContent=recordCount(entries.length);$('historyEntries').innerHTML=entries.map(entryRow).join('')||'Zatím nejsou záznamy.';wireRows();}
function wireRows(){
 document.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>{
  navigate('entry',b.dataset.period==='morning'?C.shiftDay(b.dataset.edit,1):b.dataset.edit,b.dataset.period);
 });
 document.querySelectorAll('[data-delete]').forEach(b=>b.onclick=()=>deleteDays(b.dataset.delete));
}
async function deleteDays(day){
 if(!available()||!confirm(day?'Smazat tento den v zařízení i v databázi projektu?':'Smazat všechny zobrazené dny v zařízení i v databázi projektu?'))return;
 const days=day?[day]:entries.map(e=>e.date);
 try{
  await changeState(()=>{
   for(const date of days){
    queueDelete(date);
    discardDraft(date+':evening');
    discardDraft(C.shiftDay(date,1)+':morning');
   }
   if(!day){
    for(const storage of [localStorage,sessionStorage]){
     for(const key of Object.keys(storage)){
      if(key===DRAFT_KEY||key.startsWith(DRAFT_KEY+'.'))storage.removeItem(key);
     }
    }
    localStorage.setItem(DRAFT_KEY+'.reset',crypto.randomUUID());
   }
   entries=entries.filter(e=>!days.includes(e.date));
  });
  refreshStatus();sync();
 }catch(error){showToast(error.message);}
}
function putParts(record,parts,fields=C.answerFields(parts),base=null){
 const old=entries.find(e=>e.date===record.date);
 const changedParts=[...new Set([...(old?C.pendingParts(old):[]),...parts])];
 const changedFields=[...new Set([...(old?C.pendingFields(old):[]),...fields])];
 const localParts=(old?.keepIfMissing?C.presentParts(old):(old?.localParts||[])).filter(part=>!parts.includes(part));
 const updated={...(old||base),date:record.date};
 for(const field of fields)updated[field]=record[field];
 for(const part of parts)updated[part+'RecordedAt']=record[part+'RecordedAt'];
 updated.schemaVersion=updated.bedMinutes!=null?2:4;
 entries=entries.filter(e=>e.date!==record.date);
 entries.push({...C.clean(updated),firstWrite:old?.firstWrite,editWrite:old?.editWrite,remoteId:C.remoteIdentity(base)||C.remoteIdentity(old),dirty:true,changedFields,changedParts,localParts});
 // Keep a pending deletion ahead of the replacement's first upload.
 state.hiddenDates=state.hiddenDates?.filter(day=>day!==record.date);
}
function downloadBlob(content,name,type){const url=URL.createObjectURL(new Blob([content],{type}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function formatDate(iso, options={day:"numeric",month:"short"}) {
  return new Date(`${iso}T12:00:00`).toLocaleDateString("cs-CZ", options);
}
function minutesLabel(value) {
  const m = Math.round(Number(value)||0);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m/60), rest = m%60;
  return rest ? `${h} h ${rest} min` : `${h} h`;
}
function hoursLabel(value) {return minutesLabel(Number(value)*60);}
function unusedHoursLabel(value) {
  const h = Number(value)||0;
  const whole = Math.floor(h), mins = Math.round((h-whole)*60);
  return mins ? `${whole} h ${mins} min` : `${whole} h`;
}
function average(arr, key) {
  const vals = arr.filter(e=>e[key]!=null).map(e=>Number(e[key])).filter(Number.isFinite);
  return vals.length ? vals.reduce((a,b)=>a+b,0)/vals.length : null;
}
function recentDays(n=rangeDays) {
  const end=C.yesterday(), d=new Date(end+'T12:00:00');d.setDate(d.getDate()-(n-1));
  return entries.filter(e=>e.date>=C.dateISO(d) && e.date<=end);
}
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
function showToast(message) {
  const el=$("toast"); el.textContent=message; el.classList.add("show");
  clearTimeout(toastTimer); toastTimer=setTimeout(()=>el.classList.remove("show"),2600);
}


function makeChart(list) {
  if(!list.length){
    let message='Přidej svůj první denní záznam.';
    if(entries.some(entry=>entry.date===C.today()))message='Dnešní zápis je uložený. V grafu se zobrazí zítra.';
    else if(entries.length)message='Ve vybraném období nemáš žádné zápisy.';
    return '<div class="empty-state">'+message+'</div>';
  }
  const days=[];
  for(let i=rangeDays-1;i>=0;i--){const d=new Date();d.setHours(0,0,0,0);d.setDate(d.getDate()-1-i);const iso=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;days.push({iso,label:d.toLocaleDateString("cs-CZ",rangeDays>7?{day:"numeric",month:"numeric"}:{weekday:"short"}),entry:list.find(e=>e.date===iso)});}
  const W=$('trendChart').clientWidth||620,H=210,left=38,right=24,top=16,bottom=32,plotW=W-left-right,plotH=H-top-bottom;
  const x=i=>left+(days.length===1?plotW/2:i*plotW/(rangeDays-1));
  const y=v=>top+plotH-(v/24)*plotH;
  let svg=`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Graf času na sociálních sítích a délky spánku za vybrané období">`;
  [0,6,12,18,24].forEach(v=>{svg+=`<line x1="${left}" y1="${y(v)}" x2="${W-right}" y2="${y(v)}" stroke="#edf0f6" stroke-width="1"/><text x="${left-10}" y="${y(v)+4}" fill="#586579" font-size="12" text-anchor="end">${v} h</text>`;});
  // Break lines where dates are missing.
  const segments=key=>{let out=[],cur=[];days.forEach((d,i)=>{if(d.entry && d.entry[key]!=null)cur.push([x(i),y(Math.min(24,Number(d.entry[key])*(key==="socialMinutes"?1/60:1)))]);else if(cur.length){out.push(cur);cur=[];}});if(cur.length)out.push(cur);return out;};
  segments("socialMinutes").forEach(seg=>{svg+=`<polyline fill="none" stroke="#7967e8" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" points="${seg.map(p=>p.join(",")).join(" ")}"/>`;seg.forEach(p=>svg+=`<circle cx="${p[0]}" cy="${p[1]}" r="4" fill="#7967e8" stroke="#fff" stroke-width="2"/>`);});
  segments("sleepHours").forEach(seg=>{svg+=`<polyline fill="none" stroke="#4698df" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" points="${seg.map(p=>p.join(",")).join(" ")}"/>`;seg.forEach(p=>svg+=`<circle cx="${p[0]}" cy="${p[1]}" r="4" fill="#4698df" stroke="#fff" stroke-width="2"/>`);});
  const tickCount=Math.min(7,days.length,Math.max(2,Math.floor(plotW/(rangeDays>7?54:32))+1));
  const ticks=new Set(Array.from({length:tickCount},(_,i)=>Math.round(i*(days.length-1)/(tickCount-1))));
  days.forEach((d,i)=>{if(!ticks.has(i))return;svg+=`<text x="${x(i)}" y="${H-12}" fill="#586579" font-size="12" text-anchor="middle">${esc(d.label)}</text>`;});
  svg+="</svg>";return svg;
}
if(window.ResizeObserver){
 let chartWidth=0;
 new ResizeObserver(([change])=>{
  const width=change.contentRect.width;
  if(width && width!==chartWidth){chartWidth=width;$('trendChart').innerHTML=makeChart(recentDays());}
 }).observe($('trendChart'));
}
function renderInsights(list) {
  list=list.filter(e=>C.hasMorning(e)&&C.hasEvening(e));
  const insights=[];
  if(list.length<3) insights.push(["✦","Sbírej první data",`Máš ${counted(list.length,'úplnou dvojici','úplné dvojice','úplných dvojic')} den + noc. Po alespoň třech dnech půjde lépe sledovat vlastní vzorce.`]);
  if(list.length>=3) {
    const s=average(list,"socialMinutes"), sl=average(list,"sleepHours"), m=average(list,"mood");
    insights.push(["◷","Čas na sítích",`Z úplných dvojic za vybrané období máš průměr ${minutesLabel(s)} denně. Ber to jako orientační přehled, ne jako dobré nebo špatné skóre.`]);
    insights.push(["☾","Spánek",`Průměrná délka spánku v záznamech je ${hoursLabel(sl)}. Kvalita spánku se může lišit den ode dne.`]);
    insights.push(["☺","Nálada",`Průměrné hodnocení nálady je ${moodFormat.format(m)} z 5. Jednotlivé hodnocení je subjektivní a běžně kolísá.`]);
    if(list.length>=5) {
      const answers=list.filter(e=>typeof e.beforeBed==='boolean'), yes=answers.filter(e=>e.beforeBed).length;
      insights.push(["⌁","Večerní používání",`Počet odpovědí: ${answers.length}. Používání sítí před spaním uvádíš ${yes}×. Starší minutové záznamy se do tohoto počtu nezahrnují.`]);
    }
  }
  $("insights").innerHTML=insights.slice(0,4).map(i=>`<div class="insight-card"><span class="insight-symbol">${i[0]}</span><div><strong>${i[1]}</strong><p>${i[2]}</p></div></div>`).join("");
}

$('appVersion').textContent='v6.4.7';$('todayLabel').textContent=new Date().toLocaleDateString('cs-CZ');$('rangeLabel').textContent='Posledních 7 dokončených dní';$('rangeDays').onchange=()=>{rangeDays=Number($('rangeDays').value);$('rangeLabel').textContent='Posledních '+rangeDays+' dokončených dní';renderDashboard();};
document.querySelectorAll('.nav-item').forEach(b=>b.onclick=()=>navigate(b.dataset.view));
$('topAdd').onclick=$('historyAdd').onclick=()=>navigate('entry');$('viewHistory').onclick=()=>navigate('history');$('cancelEntry').onclick=()=>navigate('entry',followsToday?undefined:$('date').value,null,'replace');
$('date').onchange=()=>{if(!C.validDate($('date').value)||$('date').value>C.today()||$('date').value<'2020-01-02'){$('date').value=C.today();}navigate('entry',$('date').value);};
for(const period of ['morning','evening']){
 $(period+'Choice').onclick=()=>{
  updateDay();
  if(followsToday&&activePeriod&&$('date').value!==C.today())$('date').value=C.today();
  navigate('entry',followsToday&&$('date').value===C.today()?undefined:$('date').value,period);
 };
}
$('entryForm').onsubmit=async e=>{
 e.preventDefault();if(!available()||!activePeriod)return;
 const f=new FormData(e.target),morning=activePeriod==='morning',prefix=morning?'sleep':'social';
 if([prefix+'H',prefix+'M'].some(k=>!f.has(k)||f.get(k)==='')){$('formMessage').textContent='Vyber hodiny i minuty (můžeš zvolit i 0).';return;}
 const day=morning?C.shiftDay($('date').value,-1):$('date').value;
 const old=entries.find(x=>x.date===day);
 const record={schemaVersion:4,date:day,socialMinutes:null,mood:null,sleepHours:null,sleepQuality:null,beforeBed:null,...(old?C.clean(old):{})};
 if(morning){record.schemaVersion=4;delete record.bedMinutes;record.sleepHours=(Number(f.get('sleepH'))*60+Number(f.get('sleepM')))/60;record.sleepQuality=Number(f.get('sleepQuality'));record.beforeBed=f.get('beforeBed')==='yes'?true:f.get('beforeBed')==='no'?false:null;}
 else{record.socialMinutes=Number(f.get('socialH'))*60+Number(f.get('socialM'));record.mood=Number(f.get('mood'));if(old?.schemaVersion!==2)record.schemaVersion=4;}
 const error=C.validate(record);if(error){$('formMessage').textContent=error;return;}
 const part=activePeriod, draft=draftKey(), selectedDay=$('date').value;
 record[part+'RecordedAt']=new Date().toISOString();
 const base=formBase;
 const hasSavedPart=morning?C.hasMorning(base):C.hasEvening(base);
 const fields=C.answerFields([part]).filter(key=>{
  if(!hasSavedPart||base.localParts?.includes(part))return true;
  if(key==='sleepHours')return Math.round(base[key]*60)!==Math.round(record[key]*60);
  return (base[key]??null)!==(record[key]??null);
 });
 try{if(fields.length)await changeState(()=>putParts(record,[part],fields,base));}
 catch(error){$('formMessage').textContent='Zápis se nepodařilo uložit do zařízení. '+error.message;return;}
 clearSubmittedDraft(draft,f);
 if(activePeriod===part&&$('date').value===selectedDay)navigate('entry',followsToday?undefined:selectedDay,null,'replace');
 refreshStatus();showToast(morning?'Ranní zápis uložen.':'Večerní zápis uložen.');sync();
};
$('exportCsv').onclick=()=>downloadBlob(C.csv(entries),'mindtrack-v4.csv','text/csv;charset=utf-8');
const backup=document.createElement('button');backup.className='button button-secondary';backup.textContent='Export JSON';backup.onclick=()=>downloadBlob(JSON.stringify({version:4,entries:entries.map(C.clean)},null,2),'mindtrack-v4.json','application/json');$('exportCsv').parentElement.appendChild(backup);
$('importJson').onchange=async e=>{
 try{
  if(!available())return;
  const file=e.target.files[0];if(!file)return;
  const imported=C.parseBackup(await file.text());
  if(!confirm('Importovat '+recordCount(imported.length)+'? Vyplněné části se uloží a odešlou autorovi projektu.'))return;
  await changeState(()=>{for(const entry of imported)putParts(entry,C.presentParts(entry));});
  refreshStatus();sync();
 }catch(error){showToast(error.message);}finally{e.target.value='';}
};
$('clearAll').onclick=()=>deleteDays();
$('privacySettings').onclick=()=>{
 $('participantCode').textContent=state.ownerId?'Tvůj kód: '+state.ownerId:'';
 $('consentDialog').showModal();
};
$('closePrivacy').onclick=()=>{if(available())$('consentDialog').close();};
$('withdrawSharing').onclick=async()=>{
 if(!available()||!confirm('Smazat všechny odeslané záznamy a vypnout připomínky? Místní kopie zůstane. Další uložené zápisy se znovu odešlou.'))return;
 busy=true;$('cloudError').textContent='';
 try{
  await lock('cloud',()=>changeState(async()=>{
   await cloud.identify(state.ownerId);
   const versions={};
   const remote=await cloud.load(versions);
   mergeHistory(remote);
   // Save the copy before the server may delete anything, including if this
   // tab closes or the successful response is lost. Pending edits stay local.
   for(const entry of entries){
    entry.localParts=[...new Set([...(entry.localParts||[]),...C.pendingParts(entry)])];
    entry.dirty=false;entry.changedParts=[];entry.keepIfMissing=true;delete entry.firstWrite;delete entry.editWrite;
   }
   persistState();
   await cloud.withdraw(versions);
   state.deleted=[];
   for(const entry of entries){entry.localParts=C.presentParts(entry);entry.remoteId=null;delete entry.keepIfMissing;}
  }));
  status('Odeslané záznamy byly smazány.');showToast('Odeslané záznamy byly smazány.');refreshStatus();
 }catch(error){$('cloudError').textContent='Smazání se nepodařilo dokončit. '+error.message;}
 finally{busy=false;}
};
$('syncNow').onclick=restoreCloud;
window.addEventListener('online',restoreCloud);
const legacy=localStorage.getItem('mindtrack.entries.v1.'+window.mindtrackAccount.userId);if(legacy){$('legacyExport').hidden=$('legacyNote').hidden=false;$('legacyExport').onclick=()=>downloadBlob(legacy,'mindtrack-puvodni-v1.json','application/json');}

$('entryForm').addEventListener('input',event=>{
 const field=event.target;
 if(!activePeriod||!field.name||field.disabled)return;
 const key=draftKey();
 saveDraftField(key,field.name,field.value);
});
function updatePeriodLabels(){
 const day=$('date').value,opts={weekday:'long',day:'numeric',month:'numeric'};
 $('dayHeading').textContent='Jaký byl tvůj den?';$('dayDates').textContent=formatDate(day,opts)+' · vyplň večer';
 $('nightHeading').textContent='Jaká byla tvoje noc?';$('nightDates').textContent=formatDate(C.shiftDay(day,-1),opts)+' → '+formatDate(day,opts);
 $('saveCheckin').textContent=activePeriod==='morning'?'Uložit ranní zápis':'Uložit večerní zápis';
}
function initWheels(){
 document.querySelectorAll('.time-wheel').forEach(w=>{
  const input=$(w.dataset.input), isMinutes=input.id.endsWith('M');
  const prefix=input.id.slice(0,-1);
  const allValues=['',...Array.from({length:Number(w.dataset.max)+1},(_,i)=>String(i))];
  const buttons=document.querySelectorAll('[data-wheel="'+input.id+'"]');
  let values;
  function refresh(emit=false){
   const limited=isMinutes && $(prefix+'H').value==='24';
   const next=limited?['0']:allValues;
   if(!values || next.length!==values.length){
    values=next;
    w.innerHTML=values.map((v,i)=>`<div class="time-option" role="option" id="${input.id}Option${i}" data-index="${i}">${v===''?'—':v.padStart(2,'0')}</div>`).join('');
   }
   w.setAttribute('aria-disabled',String(limited));
   buttons.forEach(button=>button.disabled=input.disabled||limited);
   select(Math.max(0,values.indexOf(input.value)),emit);
  }
  function select(index,emit=true,scroll=true){
   const i=Math.max(0,Math.min(values.length-1,index)),changed=input.value!==values[i];
   input.value=values[i];
   w.querySelectorAll('.time-option').forEach((o,j)=>o.setAttribute('aria-selected',String(i===j)));
   w.setAttribute('aria-activedescendant',input.id+'Option'+i);
   if(scroll)w.scrollTop=i*40;
   if(emit&&changed){
    input.dispatchEvent(new Event('input',{bubbles:true}));
    if(!isMinutes)$(prefix+'MWheel').refresh(true);
   }
  }
  w.refresh=refresh;
  w.move=step=>select(values.indexOf(input.value)+step);
  buttons.forEach(button=>button.onclick=()=>w.move(Number(button.dataset.step)));
  w.addEventListener('scroll',()=>{
   if(!input.disabled&&!$('entryForm').hidden&&w.closest('.view').classList.contains('active'))
    select(Math.round(w.scrollTop/40),true,false);
  });
  w.addEventListener('click',event=>{const option=event.target.closest('.time-option');if(option)select(Number(option.dataset.index));});
  w.addEventListener('keydown',event=>{
   const steps={ArrowUp:-1,ArrowDown:1,PageUp:-5,PageDown:5};
   if(event.key in steps){event.preventDefault();w.move(steps[event.key]);}
   else if(event.key==='Home'||event.key==='End'){event.preventDefault();select(event.key==='Home'?1:values.length-1);}
  });
  refresh();
 });
}
function refreshWheels(){document.querySelectorAll('.time-wheel').forEach(w=>w.refresh());}
initWheels();$('formPrivacy').onclick=()=>$('privacySettings').click();
$('homeLink').onclick=event=>{event.preventDefault();navigate('entry');};
renderDashboard();
const reminderController=new MindTrackReminders(cloud,()=>state.ownerId,id=>{state.ownerId=id;});
function openNotification(period,day){if(!['morning','evening'].includes(period))return;if(!C.validDate(day)||day>C.today()||day<'2020-01-02')day=C.today();navigate('entry',day,period);}
function openDiary(){
 window.mindtrackAccount.openReminder=openNotification;
 const url=new URL(location.href);
 const period=url.searchParams.get('checkin'),day=url.searchParams.get('day');
 if(period!==null){
  url.searchParams.delete('checkin');url.searchParams.delete('day');
  history.replaceState(history.state,'',url);
 }
 const restoredRoute=restoreRoute(history.state?.mindtrack);
 if(!restoredRoute)navigate('entry',undefined,null,'replace');
 openNotification(period,day);
 if(hasPending()||state.ownerId||cloud.hasSavedSession)restoreCloud();
 initExtras();
}
if(window.mindtrackAccount.visible)window.mindtrackAccount.visible.then(openDiary);
else openDiary();
if('serviceWorker'in navigator)(async()=>{
 try{const reg=await navigator.serviceWorker.register('./sw.js');const offer=()=>{$('updateNotice').hidden=false;$('applyUpdate').onclick=()=>{if(reg.waiting){reg.waiting.postMessage({type:'activate-update'});}else location.reload();};};if(reg.waiting)offer();reg.addEventListener('updatefound',()=>{const w=reg.installing;w?.addEventListener('statechange',()=>{if(w.state==='installed'&&navigator.serviceWorker.controller)offer();});});navigator.serviceWorker.addEventListener('controllerchange',()=>{if(!$('updateNotice').hidden)location.reload();});await reg.update();}catch{}
})();
