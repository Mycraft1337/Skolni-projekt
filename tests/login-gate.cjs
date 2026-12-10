const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const { webcrypto } = require('node:crypto');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
async function boot(anonymous, author = false) {
  const dom = new JSDOM(read('index.html'), { url: 'https://example.test/', runScripts: 'outside-only', virtualConsole: new VirtualConsole() });
  const w = dom.window, d = w.document;
  w.localStorage.setItem('mindtrack.auth.v2', 'test session');
  w.localStorage.setItem('mindtrack.state.v2.old', 'test data');
  w.sessionStorage.setItem('mindtrack.drafts.v4.old', 'test draft');
  w.localStorage.setItem('another-app', 'keep');
  const get = id => d.getElementById(id);
  Object.defineProperty(w.navigator,'serviceWorker',{value:new w.EventTarget()});
  w.eval(read('core.js'));
  const loader = d.querySelector('script[data-app]');
  Object.defineProperty(d, 'currentScript', { value: loader });
  Object.defineProperty(w, 'crypto', { value: webcrypto });
  w.TextEncoder = TextEncoder;
  let session = anonymous ? { user: { id: 'existing', is_anonymous: true } } : null;
  let registration, signOut;
  const answers=[];
  w.MindTrackCloud = class {
    async clientReady() {
      return {
        async rpc(name,args){assert.equal(name,'mindtrack_answer_gender');assert.equal(args.p_owner,'existing');answers.push(args.p_answer);return {error:null};},
        auth: {
        onAuthStateChange(callback) { signOut = () => callback('SIGNED_OUT', null); },
        getSession: async () => ({ data: { session } }),
        signInWithPassword: async ({email,password}) => {
          if (password !== 'example-password') return { error: Error('invalid') };
          session = { user: { id: 'existing', email, is_anonymous: false, app_metadata: { mindtrack_author: author } }, expires_at: Date.now()/1000 + 300 };
          return { data: { session } };
        }
      } };
    }
    async account(action, payload) { registration = { action, ...payload }; }
    async identify() { throw Error('unreachable network'); }
  };
  const append = d.body.appendChild.bind(d.body);
  d.body.appendChild = node => { append(node); if (node.tagName==='SCRIPT') node.onload(); return node; };
  await w.eval(read('login.js'));
  assert.equal(get('participantApp').hidden, true);
  assert.equal(get('authorOverviewLink').hidden, true);
  assert.equal(w.localStorage.getItem('mindtrack.auth.v2'), null);
  assert.equal(w.localStorage.getItem('mindtrack.state.v2.old'), null);
  assert.equal(w.sessionStorage.getItem('mindtrack.drafts.v4.old'), null);
  assert.equal(w.localStorage.getItem('another-app'), 'keep');
  assert.equal(d.querySelector('script[src*="app.js"]'), null);
  w.localStorage.setItem('mindtrack.owner.existing','existing');
  const submit = async (password, answer) => {
    get('studyGender').value = answer;
    get('loginName').value = 'Test_Name';
    get('loginPassword').value = password;
    await get('accountForm').onsubmit({ preventDefault() {} });
  };
  return { w, get, submit, answers, signOut: () => signOut(), registration: () => registration };
}
(async () => {
  const fresh = await boot(false);
  assert.equal(fresh.get('studyGender').form, fresh.get('accountForm'));
  assert.equal(fresh.get('signupGender').hidden, true);
  assert.equal(fresh.get('studyGender').disabled, true);
  fresh.w.navigator.serviceWorker.dispatchEvent(new fresh.w.MessageEvent('message',{
    data:{type:'mindtrack-open',period:'morning',day:'2026-03-15'}
  }));
  assert.equal(fresh.w.location.search,'?checkin=morning&day=2026-03-15');
  await fresh.submit('incorrect', '');
  assert.deepEqual(fresh.answers, []);
  assert.equal(fresh.get('participantApp').hidden, true);
  assert.match(fresh.get('accountStatus').textContent, /nezdařilo/);
  fresh.get('switchAccountMode').click();
  assert.equal(fresh.get('signupGender').hidden, false);
  assert.equal(fresh.get('studyGender').validity.valueMissing, true);
  await fresh.submit('example-password', '');
  assert.equal(fresh.registration(), undefined);
  await fresh.submit('example-password', 'girl');
  assert.equal(fresh.registration().action, 'register');
  assert.match(fresh.registration().email, /^[a-f0-9]{64}@login\.mindtrack\.invalid$/);
  assert.equal(fresh.registration().studyGender, 'girl');
  assert.deepEqual(fresh.answers, []);
  assert.equal(fresh.get('participantApp').hidden, false);
  assert.equal(fresh.get('authorOverviewLink').hidden, true);
  fresh.w.close();

  const author = await boot(false, true);
  author.get('switchAccountMode').click();
  author.get('studyGender').value = 'girl';
  author.get('switchAccountMode').click();
  assert.equal(author.get('studyGender').value, '');
  assert.equal(author.get('signupGender').hidden, true);
  await author.submit('example-password', '');
  assert.deepEqual(author.answers, []);
  assert.equal(author.w.mindtrackAccount.offerReminderSetup, true);
  assert.equal(author.get('participantApp').hidden,false);
  assert.equal(author.get('authorOverviewLink').hidden, false);
  author.signOut();
  assert.equal(author.get('accountGate').hidden, true);
  assert.equal(author.get('participantApp').hidden, true);
  author.w.close();

  const retry = await boot(false);
  retry.get('switchAccountMode').click();
  await retry.submit('wrong-first-password', 'boy');
  assert.equal(retry.get('signupGender').hidden, true);
  assert.deepEqual(retry.answers, []);
  await retry.submit('example-password', '');
  assert.equal(retry.registration().studyGender, 'boy');
  assert.deepEqual(retry.answers, []);
  retry.w.close();

  const legacy = await boot(true);
  assert.equal(legacy.get('signupHint').hidden, false);
  await legacy.submit('example-password', 'undisclosed');
  assert.equal(legacy.registration().action, 'upgrade');
  assert.equal(legacy.registration().studyGender, 'undisclosed');
  assert.deepEqual(legacy.answers, []);
  assert.equal(legacy.w.mindtrackAccount.userId, 'existing');
  legacy.w.close();
  console.log('Login gate: passed (signed out, refused password, nickname signup, legacy session upgrade)');
})().catch(error => { console.error(error); process.exitCode = 1; });
