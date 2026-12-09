const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const flush = () => new Promise(resolve => setImmediate(resolve));

(async () => {
  const {window:w} = new JSDOM(read('index.html'),{url:'https://example.test/',runScripts:'outside-only'});
  w.scrollTo = () => {};
  w.confirm = () => true;
  w.navigator.locks = require('./test-locks.js')();
  w.localStorage.setItem('mindtrack.guide.v1','done');
  const get = id => w.document.getElementById(id);
  const key = 'mindtrack.state.v2.test';
  const state = () => JSON.parse(w.localStorage.getItem(key));
  w.eval(read('core.js'));
  const core = w.MindTrackCore, yesterday = core.yesterday();
  const entry = {schemaVersion:4,date:yesterday,socialMinutes:65,mood:3};
  let remote = [entry], release, calls=0;
  let delay = new Promise(resolve => { release = resolve; });
  const cloud = {
    userId:'test', identify:async()=>{}, enroll:async()=>{}, upload:async()=>[],
    async load(versions) {
      await delay;
      if(versions)for(const e of remote)versions[e.date]='current';
      return remote.map(e=>({...e}));
    },
    async withdraw(versions) {
      const newer = remote[1];
      assert.equal(versions[newer.date],'current');
      assert.equal(state().entries.find(e=>e.date===newer.date).mood,newer.mood);
      calls++;
      if(calls===1){newer.mood=5;throw Error('changed elsewhere');}
      remote=[];
    }
  };
  w.mindtrackAccount={userId:'test',ownerId:'test',cloud};
  w.eval(['reminders.js','extras.js','app.js'].map(read).join('\n'));
  w.home(yesterday);
  get('eveningChoice').click();
  const mood = w.document.querySelector('input[name=mood][value="2"]');
  mood.click();release();await flush();
  assert.equal(get('socialH').value,'1');
  assert.equal(get('socialM').value,'5');
  assert.ok(mood.checked);
  get('cancelEntry').click();

  remote.push({...entry,date:core.shiftDay(yesterday,-1),mood:4});
  await get('withdrawSharing').onclick();
  assert.equal(remote.length,2);
  assert.match(get('cloudError').textContent,/changed elsewhere/);
  await get('withdrawSharing').onclick();
  assert.equal(remote.length,0);
  assert.equal(state().entries[1].mood,5);
  await get('syncNow').onclick();
  assert.equal(state().entries.length,2);

  const draft = 'mindtrack.drafts.v4.test.';
  w.localStorage.setItem(draft+core.today()+':morning','{"sleepH":"7"}');
  await w.deleteDays(yesterday);
  assert.equal(JSON.parse(w.localStorage.getItem(draft+yesterday+':evening')),null);
  assert.equal(JSON.parse(w.localStorage.getItem(draft+core.today()+':morning')),null);

  const actualToday=core.today, tomorrow=core.shiftDay(actualToday(),1);
  w.home();core.today=()=>tomorrow;get('morningChoice').click();
  assert.equal(get('date').value,tomorrow);
  const opened=w.history.state.mindtrack;
  assert.equal(opened.day,tomorrow);
  w.navigate('history');core.today=()=>core.shiftDay(tomorrow,1);
  assert.ok(w.restoreRoute(opened));
  assert.equal(get('date').value,tomorrow);
  assert.equal(get('entryForm').hidden,false);
  assert.equal(get('importJson').hidden,false);
  w.home(yesterday);
  w.updateDay();assert.equal(get('date').value,yesterday);
  get('historyMonth').value='2020-01';w.renderCalendar();
  assert.ok(w.document.querySelector('[data-calendar="2020-01-01"]').disabled);
  assert.ok(!w.document.querySelector('[data-calendar="2020-01-02"]').disabled);
  get('historyMonth').value='2019-12';w.renderCalendar();
  assert.equal(get('calendar').children.length,0);
  core.today=()=> '2026-12-31';w.updateDay();
  get('historyMonth').value='2026-12';
  core.today=()=> '2027-01-01';w.updateDay();
  assert.equal(get('historyMonth').value,'2027-01');
  assert.ok(w.document.querySelector('[data-calendar="2027-01-01"]'));
  get('historyMonth').value='2026-11';
  core.today=()=> '2027-02-01';w.updateDay();
  assert.equal(get('historyMonth').value,'2026-11');
  for(const year of ['2025','2026']){
    assert.ok(w.entryRow({...entry,date:year+'-11-29'}).includes('29. 11. '+year+'<'));
  }
  core.today=actualToday;w.updateDay();
  // Keep the queued delete even if the participant starts the same day again offline.
  await flush();
  cloud.identify=cloud.upload=async()=>{throw Error('offline');};
  await w.changeState(()=>w.putParts(entry,['evening'],undefined,{...entry,remoteId:'old-server-row'}));
  await w.deleteDays(yesterday);
  await flush();
  await w.changeState(()=>w.putParts({...entry,mood:2},['evening']));
  assert.ok(state().deleted.includes(yesterday));
  assert.equal(state().deletionIds[yesterday],'old-server-row');
  assert.equal(state().entries.find(e=>e.date===yesterday).remoteId,null);
  await flush();
  w.close();
  console.log('Diary lifecycle: passed');
})().catch(err=>{console.error(err);process.exit(1);});
