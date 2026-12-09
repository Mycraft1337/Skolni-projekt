function renderCalendar(){
 const month=document.getElementById('historyMonth').value;if(!/^\d{4}-\d{2}$/.test(month) || month < '2020-01' || month > C.today().slice(0,7)){ $('calendar').replaceChildren();return; }
 const first=new Date(month+'-01T12:00:00'),count=new Date(first.getFullYear(),first.getMonth()+1,0).getDate();
 const cells=Array.from({length:(first.getDay()+6)%7},()=>'<span></span>');
 for(let n=1;n<=count;n++){
  const day=month+'-'+String(n).padStart(2,'0'),morning=entries.find(e=>e.date===C.shiftDay(day,-1)),evening=entries.find(e=>e.date===day),unavailable=day>C.today()||day<'2020-01-02';
  cells.push(`<button type="button" data-calendar="${day}" ${unavailable?'disabled':''}><strong>${n}</strong><span>Ráno ${C.hasMorning(morning)?'✓':'—'}</span><span>Večer ${C.hasEvening(evening)?'✓':'—'}</span></button>`);
 }
 $('calendar').innerHTML=['Po','Út','St','Čt','Pá','So','Ne'].map(d=>'<strong>'+d+'</strong>').join('')+cells.join('');
 document.querySelectorAll('[data-calendar]').forEach(b=>b.onclick=()=>navigate('entry',b.dataset.calendar));
}
function initExtras(){
 $('historyMonth').min='2020-01';$('historyMonth').max=$('historyMonth').value=C.today().slice(0,7);$('historyMonth').onchange=renderCalendar;renderCalendar();
 $('showGuide').onclick=()=>$('guideDialog').showModal();$('closeGuide').onclick=()=>$('guideDialog').close();
 const offerKey='mindtrack.reminderOffer.v1.'+window.mindtrackAccount.userId;
 const offer=$('reminderOffer');
 function offerReminders(){
  if(!window.mindtrackAccount.offerReminderSetup||localStorage.getItem(offerKey))return;
  offer.addEventListener('close',()=>{
   // Signing out also closes open dialogs. Handle only a participant's choice.
   if(!offer.returnValue)return;
   localStorage.setItem(offerKey,'done');
   if(offer.returnValue==='setup')$('reminderSettings').click();
  },{once:true});
  offer.oncancel=event=>{event.preventDefault();offer.close('later');};
  offer.showModal();
 }
 if(!localStorage.getItem('mindtrack.guide.v1')){
  $('guideDialog').addEventListener('close',()=>{
   if($('participantApp').hidden)return;
   localStorage.setItem('mindtrack.guide.v1','done');
   offerReminders();
  },{once:true});
  $('guideDialog').showModal();
 }else offerReminders();
 $('accountHelp').onclick=()=>$('accountHelpDialog').showModal();
 $('closeAccountHelp').onclick=()=>$('accountHelpDialog').close();
}
