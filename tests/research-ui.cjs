const { JSDOM, VirtualConsole } = require('jsdom');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

async function boot(session, withAdminEntry = false) {
  const dom = new JSDOM(read('research.html'), {
    url: 'https://example.test/research.html', runScripts: 'outside-only', virtualConsole: new VirtualConsole()
  });
  const w = dom.window, calls = [];
  let onAuthChange;
  w.eval(read('core.js'));
  w.MindTrackCloud = class {
    async identify() { return 'author-diary-id'; }
    async clientReady() {
      return {
        auth: {
          getSession: async () => ({ data: { session } }),
          onAuthStateChange: cb => { onAuthChange = cb; }
        },
        functions: { invoke: async (name, { body }) => {
          const table=name==='mindtrack-study-participants'?'participants':body.table;
          if(table==='entries'){assert.equal(name,'mindtrack-account');assert.equal(body.action,'research');}
          else assert.equal(name,'mindtrack-study-participants');
          calls.push(table);
          const day = w.MindTrackCore.yesterday();
          const row = table === 'participants' ? { user_id: 'test', consent_at: w.MindTrackCore.today() + 'T09:00:00Z' } :
            { user_id: 'test', day, social_minutes: 60, mood: 3, sleep_hours: 8, sleep_quality: 4 };
          const rows = withAdminEntry ? [row, {...row, user_id:'author-diary-id'}] : [row];
          if(table==='entries') rows.push({...row, day:w.MindTrackCore.shiftDay(day,-7), sleep_hours:null});
          return { data: { rows } };
        } }
      };
    }
  };
  await w.eval(read('research.js'));
  return { w, get: id => w.document.getElementById(id), calls, signOut: () => onAuthChange('SIGNED_OUT', null) };
}

(async () => {
  for (const session of [null, { user: { id: 'ordinary', is_anonymous: false, user_metadata: { mindtrack_author: true } } }]) {
    const guest = await boot(session);
    assert.equal(guest.get('authorPanel').hidden, true);
    assert.equal(guest.calls.length, 0);
    guest.w.close();
  }
  const session = { user: { id:'author', is_anonymous:false, app_metadata:{mindtrack_author:true} } };
  const author = await boot(session);
  assert.equal(author.get('researchContent').hidden, false);
  assert.deepEqual(author.calls, ['participants', 'entries']);
  assert.deepEqual(Array.from(author.get('researchRows').querySelectorAll('td'), cell => cell.textContent), ['admin','0','0','0','test','1','0','0']);
  assert.match(author.get('researchSummary').textContent, /počet zápisů v období: 1 ·/);
  author.get('researchRange').value='14';
  author.get('researchRange').onchange();
  assert.match(author.get('researchSummary').textContent, /počet zápisů v období: 2 ·/);
  // The study export uses diary dates, including partial check-ins and a genuine zero.
  const day=n=>author.w.MindTrackCore.shiftDay('2024-02-26',n);
  const diary=[0,1,3,4,5,6,7,8,9,10,11].reverse().map(n=>({
    day:day(n),social_minutes:n%2?0:null,sleep_hours:n%2?null:7
  }));
  diary.push({day:day(2),social_minutes:null,sleep_hours:null});
  const first=author.w.firstStudyWeek(diary);
  assert.deepEqual(Array.from(first.days,r=>r.day),[3,4,5,6,7,8,9].map(day));
  const pending=author.w.firstStudyWeek(diary.filter(r=>r.day<=day(6)));
  assert.equal(pending.days.length,0);
  assert.equal(pending.longest,4);
  await author.get('researchRefresh').onclick();
  assert.equal(author.calls.length, 4);
  author.signOut();
  assert.equal(author.get('authorPanel').hidden, true);
  assert.equal(author.get('researchRows').children.length, 0);
  author.w.close();
  const enrolled = await boot(session,true);
  assert.deepEqual(Array.from(enrolled.get('researchRows').querySelectorAll('td'),cell=>cell.textContent),
    ['admin','1','0','0','test','1','0','0']);
  enrolled.w.close();
  console.log('Research overview: passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
