const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const stateKey = 'mindtrack.state.v2.test';
const authKey = 'mindtrack.auth.v2';
const draftKey = 'mindtrack.drafts.v4.test';
const ownerId = 'original-owner';
const recoveryCode = 'a'.repeat(64);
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
  let canonical = hasSession || saved ? ownerId : 'test';
  let newSessions = 0;
  let codesCreated = 0;
  if (saved) w.localStorage.setItem(stateKey, JSON.stringify(saved));
  if (hasSession) w.localStorage.setItem(authKey, JSON.stringify(session));
  if (draft) w.localStorage.setItem(draftKey, draft);
  w.scrollTo = () => {};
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
    },
    functions: { invoke: async (name, { body }) => {
      assert.equal(name, 'mindtrack-account');
      if (body.action === 'create-code') {
        codesCreated++;
        return { data: { code: recoveryCode } };
      }
      assert.equal(body.action, 'recover');
      assert.equal(body.code, recoveryCode);
      canonical = ownerId;
      return { data: { ownerId } };
    } }
  }) };
  w.eval(read('cloud.js'));
  w.mindtrackAccount = { userId: 'test', ownerId: canonical, cloud: new w.MindTrackCloud(w.MINDTRACK_CONFIG) };
  w.eval(['core.js', 'reminders.js', 'extras.js', 'app.js'].map(read).join('\n'));
  const recover = async () => {
    get('recoveryInput').value = recoveryCode;
    await get('recoverForm').onsubmit({ preventDefault() {} });
  };
  return { w, get, state, recover, newSessions: () => newSessions, codesCreated: () => codesCreated };
}

(async () => {
  const cachedSession = boot({ hasSession: true });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(cachedSession.state().ownerId, ownerId);
  assert.equal(cachedSession.state().entries.length, 2);
  assert.equal(cachedSession.newSessions(), 0);
  assert.equal(cachedSession.get('recoverySetup').hidden, false);
  cachedSession.get('closeGuide').click();
  cachedSession.get('recoverySetup').click();
  await cachedSession.get('createRecovery').onclick();
  assert.equal(cachedSession.codesCreated(), 1);
  assert.equal(cachedSession.get('recoveryOutput').value, recoveryCode);
  cachedSession.get('confirmRecoverySaved').click();
  assert.equal(cachedSession.get('recoverySetup').hidden, true);
  assert.equal(cachedSession.get('recoveryOutput').value, '');
  assert.equal(cachedSession.w.localStorage.getItem(stateKey).includes(recoveryCode), false);
  cachedSession.w.close();

  const newBrowser = boot();
  await new Promise(resolve => setImmediate(resolve));
  newBrowser.get('guideRecover').click();
  assert.equal(newBrowser.get('recoveryDialog').open, true);
  assert.equal(newBrowser.get('createRecovery').hidden, false);
  await newBrowser.recover();
  assert.equal(newBrowser.newSessions(), 0);
  assert.equal(newBrowser.state().ownerId, ownerId);
  assert.equal(newBrowser.state().entries.length, 2);
  newBrowser.w.close();

  const localEdit = { schemaVersion: 4, date: '2026-03-01', socialMinutes: 45, mood: 2, dirty: true };
  const existing = boot({
    saved: { ownerId, consent: false, entries: [localEdit], deleted: ['2026-03-02'] },
    draft: localDraft,
    failNextLoad: true
  });
  existing.get('recoverySettings').click();
  await existing.recover();
  assert.match(existing.get('recoveryMessage').textContent, /Offline/);
  assert.deepEqual(existing.state().entries, [localEdit]);
  assert.equal(existing.w.localStorage.getItem(draftKey), localDraft);
  await existing.recover();
  assert.deepEqual(existing.state().entries, [localEdit]);
  assert.deepEqual(existing.state().deleted, ['2026-03-02']);
  assert.equal(existing.state().consent, false);
  assert.equal(existing.w.localStorage.getItem(draftKey), localDraft);
  assert.equal(existing.newSessions(), 0);
  existing.w.close();

  console.log('Recovery UI: passed (cached login, new browser, recovery setup, retry, pending edits and deletions, drafts)');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
