function renderCalendar(){
 const month=document.getElementById('historyMonth').value;if(!/^\d{4}-\d{2}$/.test(month))return;
 const first=new Date(month+'-01T12:00:00'),count=new Date(first.getFullYear(),first.getMonth()+1,0).getDate();
 const cells=Array.from({length:(first.getDay()+6)%7},()=>'<span></span>');
 for(let n=1;n<=count;n++){
  const day=month+'-'+String(n).padStart(2,'0'),morning=entries.find(e=>e.date===C.shiftDay(day,-1)),evening=entries.find(e=>e.date===day),future=day>C.today();
  cells.push(`<button type="button" data-calendar="${day}" ${future?'disabled':''}><strong>${n}</strong><span>Ráno ${C.hasMorning(morning)?'✓':'—'}</span><span>Večer ${C.hasEvening(evening)?'✓':'—'}</span></button>`);
 }
 $('calendar').innerHTML=['Po','Út','St','Čt','Pá','So','Ne'].map(d=>'<strong>'+d+'</strong>').join('')+cells.join('');
 document.querySelectorAll('[data-calendar]').forEach(b=>b.onclick=()=>home(b.dataset.calendar));
}
function initExtras(){
 $('historyMonth').value=C.today().slice(0,7);$('historyMonth').onchange=renderCalendar;renderCalendar();
 $('showGuide').onclick=()=>$('guideDialog').showModal();$('closeGuide').onclick=()=>{localStorage.setItem('mindtrack.guide.v1','done');$('guideDialog').close();};
 if(!localStorage.getItem('mindtrack.guide.v1'))$('guideDialog').showModal();
 $('recoverySettings').onclick=()=>{
  $('createRecovery').hidden=!state.ownerId&&!cloud.hasSavedSession;
  $('recoveryMessage').textContent='';
  $('recoveryDialog').showModal();
 };
 $('recoverySetup').onclick=()=>$('recoverySettings').click();
 $('guideRecover').onclick=()=>{$('closeGuide').click();$('recoverySettings').click();};
 $('closeRecovery').onclick=()=>{if(!busy)$('recoveryDialog').close();};
 $('recoveryDialog').oncancel=event=>{if(busy)event.preventDefault();};
 $('recoveryDialog').onclose=()=>{
  $('recoveryInput').value='';$('recoveryOutput').value='';
  $('recoveryOutputLabel').hidden=$('confirmRecoverySaved').hidden=true;
 };
 $('createRecovery').onclick=async()=>{
  if(syncing||busy){$('recoveryMessage').textContent='Počkej na dokončení odesílání.';return;}
  if(!confirm('Vytvořit nový kód? Dříve uložený obnovovací kód přestane fungovat.'))return;
  busy=true;
  try{
   await cloud.identify(state.ownerId);state.ownerId=cloud.userId;
   const r=await cloud.account('create-code');
   state.recoverySaved=false;$('recoveryOutput').value=r.code;saveEntries();
   $('recoveryOutputLabel').hidden=$('confirmRecoverySaved').hidden=false;
   $('recoveryMessage').textContent='Kód si bezpečně ulož. Po zavření ho již nezobrazíme.';
  }
  catch(e){$('recoveryMessage').textContent=e.message;}finally{busy=false;sync();}
 };
 $('confirmRecoverySaved').onclick=()=>{
  state.recoverySaved=true;saveEntries();$('recoveryDialog').close();
 };
 $('loadCloud').onclick=async()=>{$('recoveryMessage').textContent=await restoreCloud();};
 $('recoverForm').onsubmit=async event=>{
  event.preventDefault();if(syncing||busy){$('recoveryMessage').textContent='Počkej na dokončení odesílání.';return;}
  if((entries.length||Object.keys(readDrafts()).length)&&!confirm('Při obnovení stejné účasti zůstanou rozepsané odpovědi a čekající změny zachované. Obnovení jiné účasti nahradí místní data. Uložené zápisy si můžeš předem stáhnout v Historii jako zálohu JSON. Pokračovat?'))return;
  busy=true;$('recoveryMessage').textContent='Načítám odeslanou historii…';
  let recovered=false,sameOwner=false;
  try{
   await cloud.identify();
   const r=await cloud.account('recover',{code:$('recoveryInput').value.trim()});
   // The server has authorized this device; fetch before replacing local data.
   cloud.userId=r.ownerId;const restored=await cloud.load();
   sameOwner=state.ownerId===r.ownerId;
   if(sameOwner)entries=mergeCloudHistory(restored);
   else{
    entries=restored.map(e=>({...e,dirty:false}));state.deleted=[];state.deletionVersions={};
    localStorage.removeItem(DRAFT_KEY);sessionStorage.removeItem(DRAFT_KEY);
   }
   state.ownerId=r.ownerId;state.recoverySaved=true;saveEntries();recovered=true;
   $('recoveryInput').value='';$('recoveryMessage').textContent='Účast a odeslaná historie byly obnoveny. Připomínky zapni znovu na tomto zařízení.';status('Odeslaná historie byla načtena.');refreshStatus();
  }catch(e){$('recoveryMessage').textContent=e.message;}
  finally{busy=false;if(recovered){if(!sameOwner)home($('date').value);sync();}}
 };
}
