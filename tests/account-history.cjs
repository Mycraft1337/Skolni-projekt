const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const stateKey = 'mindtrack.state.v2.test';
const authKey = 'mindtrack.auth.v3';
const draftKey = 'mindtrack.drafts.v4.test';
const ownerId = 'original-owner';
const remote = [
  { user_id: ownerId, day: '2026-03-01', social_minutes: 75, mood: 3 },
  { user_id: ownerId, day: '2026-03-02', social_minutes: 50, mood: 4 }
];
const localDraft = JSON.stringify({ '2026-03-03:morning': { sleepH: '7' } });

function boot({ saved, hasSession = false, draft, failNextLoad = false } = {}) {
  const dom = new JSDOM(read('index.html'), { url: 'https://example.test/', runScripts: 'outside-only' });
  const w = dom.window;
  const get = id => w.document.getElementById(id);
  const state = () => JSON.parse(w.localStorage.getItem(stateKey));
  const session = { user: { id: 'test', is_anonymous: false } };
  const canonical = hasSession || saved ? ownerId : 'test';
  if (saved) w.localStorage.setItem(stateKey, JSON.stringify(saved));
  if (hasSession) w.localStorage.setItem(authKey, JSON.stringify(session));
  if (draft) w.localStorage.setItem(draftKey, draft);
  w.navigator.locks=require('./test-locks.js')();w.scrollTo = () => {};
  w.confirm = () => true;
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  w.HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new w.Event('close'));
  };
  w.MINDTRACK_CONFIG = { enabled: true };
  w.supabase = { createClient: () => ({
    auth: {
      getSession: async () => ({ data: { session } }),

    },
    rpc: async name => {
      assert.equal(name, 'mindtrack_owner');
      return { data: canonical };
    },
    from: table => {
      assert.equal(table, 'mindtrack_entries');
      return { select: () => ({ eq: (column, id) => {
        assert.equal(column, 'user_id');
        assert.equal(id, canonical);
        return { order: () => ({ range: async () => {
          if (failNextLoad) {
            failNextLoad = false;
            return { error: Error('Offline') };
          }
          return { data: canonical === ownerId ? remote : [] };
        } }) };
      } }) };
    }
  }) };
  w.eval(read('cloud.js'));
  w.mindtrackAccount = { userId: 'test', ownerId: canonical, cloud: new w.MindTrackCloud(w.MINDTRACK_CONFIG) };
  w.eval(['core.js', 'reminders.js', 'extras.js', 'app.js'].map(read).join('\n'));
  return { w, get, state };
}

(async () => {
  const cachedSession = boot({ hasSession: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(cachedSession.state().ownerId, ownerId);
  assert.equal(cachedSession.state().entries.length, 2);
  cachedSession.get('closeGuide').click();
  cachedSession.get('accountHelp').click();
  assert.equal(cachedSession.get('accountHelpDialog').open, true);
  cachedSession.get('closeAccountHelp').click();
  assert.equal(cachedSession.get('accountHelpDialog').open, false);
  cachedSession.w.close();

  const localEdit = { schemaVersion: 4, date: '2026-03-01', socialMinutes: 45, mood: 2, dirty: true };
  const existing = boot({
    saved: { ownerId, consent: false, entries: [localEdit], deleted: ['2026-03-02'] },
    draft: localDraft,
    failNextLoad: true
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(existing.get('syncStatus').textContent, /Zkontroluj připojení/);
  assert.deepEqual(existing.state().entries, [localEdit]);
  assert.equal(existing.w.localStorage.getItem(draftKey), localDraft);
  await existing.w.restoreCloud();
  const migrated=existing.state();
  assert.equal(migrated.entries.length,1);
  assert.equal(migrated.entries[0].socialMinutes,45);
  assert.deepEqual(migrated.entries[0].localParts,['evening']);
  assert.equal(migrated.entries[0].dirty,false);
  assert.deepEqual(migrated.deleted,[]);
  assert.deepEqual(migrated.hiddenDates,['2026-03-02']);
  assert.equal(existing.w.localStorage.getItem(draftKey), localDraft);
  existing.w.close();

  console.log('Account history: passed (returning login, help dialog, retry, pending edits and deletions, drafts)');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
