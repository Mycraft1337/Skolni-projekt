const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { JSDOM } = require('jsdom');
const locks = require('./test-locks.js')();
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const key = 'mindtrack.state.v2.test';
const values = new Map(), uploads = [];
const remote = new Map();
const storage = {
  getItem: name => values.get(name) ?? null,
  setItem: (name, value) => values.set(name, value),
  removeItem: name => values.delete(name)
};
const state = () => JSON.parse(storage.getItem(key));
const tick = () => new Promise(resolve => setImmediate(resolve));
let connected = false;
function tab() {
  const { window: w } = new JSDOM(read('index.html'), { url:'https://example.test/', runScripts:'outside-only' });
  Object.defineProperty(w, 'localStorage', { value:storage });
  w.navigator.locks = locks;
  w.scrollTo = () => {};
  w.mindtrackAccount = { userId:'test', ownerId:'owner', cloud:{
    userId:'owner', identify:async()=>{}, enroll:async()=>{}, load:async()=>[...remote.values()],
    upload:async batch=>{
      if(!connected)throw Error('offline fixture');
      uploads.push(...batch);
      for(const entry of batch)remote.set(entry.date,{...entry,dirty:false});
      return batch;
    }
  } };
  w.eval(['core.js','reminders.js','extras.js','app.js'].map(read).join('\n'));
  const get = id=>w.document.getElementById(id);
  async function save(day, period) {
    get('date').value = day;
    get(period+'Choice').click();
    const prefix = period==='morning'?'sleep':'social';
    get(prefix+'H').value = '1';
    get(prefix+'M').value = '0';
    const radio = period==='morning'?'sleepQuality':'mood';
    w.document.querySelector('input[name="'+radio+'"][value="4"]').checked=true;
    if(period==='morning')w.document.querySelector('input[name="beforeBed"][value="no"]').checked=true;
    await get('entryForm').onsubmit({target:get('entryForm'),preventDefault(){}});
  }
  return { w, get, save };
}
(async()=>{
  storage.setItem('mindtrack.guide.v1','done');
  const a=tab(), b=tab();
  await tick();
  await Promise.all([a.save('2026-03-01','evening'),b.save('2026-03-02','evening')]);
  await tick();
  assert.equal(state().entries.length,2);
  await Promise.all([a.save('2026-03-04','morning'),b.save('2026-03-03','evening')]);
  await tick();
  const day=state().entries.find(e=>e.date==='2026-03-03');
  assert.equal(day.sleepHours,1);assert.equal(day.socialMinutes,60);
  assert.deepEqual(day.changedParts.sort(),['evening','morning']);
  remote.set('2026-03-05',{schemaVersion:4,date:'2026-03-05',socialMinutes:45,mood:2});
  connected=true;
  await a.get('syncNow').onclick();
  assert.equal(uploads.length,3);
  assert.equal(state().entries.length,4);
  assert.ok(state().entries.some(e=>e.date==='2026-03-05'));
  assert.ok(state().entries.every(e=>!e.dirty));
  // Saving an independent correction must leave the other tab's unfinished minutes intact.
  for(const tab of [a,b]){tab.w.home('2026-03-03');tab.get('eveningChoice').click();}
  b.get('socialMWheel').move(1);
  a.w.document.querySelector('input[name=mood][value="5"]').click();
  await a.get('entryForm').onsubmit({target:a.get('entryForm'),preventDefault(){}});
  b.w.openForm('evening');
  assert.equal(b.get('socialM').value,'1');
  await tick();
  a.w.close();b.w.close();
  console.log('Concurrent check-ins: passed (two offline tabs, different dates, both halves, reconnect)');
})().catch(error=>{console.error(error);process.exit(1);});
