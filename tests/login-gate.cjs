const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const { webcrypto } = require('node:crypto');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
async function boot(anonymous, author = false, gender = null) {
  const dom = new JSDOM(read('index.html'), { url: 'https://example.test/', runScripts: 'outside-only', virtualConsole: new VirtualConsole() });
  const w = dom.window, d = w.document;
  w.localStorage.setItem('mindtrack.auth.v2', 'test session');
  w.localStorage.setItem('mindtrack.state.v2.old', 'test data');
  w.sessionStorage.setItem('mindtrack.drafts.v4.old', 'test draft');
  w.localStorage.setItem('another-app', 'keep');
  const get = id => d.getElementById(id);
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
        from(table){assert.equal(table,'mindtrack_participants');return {select:()=>({eq:()=>({maybeSingle:async()=>({data:gender?{study_gender:gender}:null})})})};},
        async rpc(name,args){assert.equal(name,'mindtrack_answer_gender');assert.equal(args.p_owner,'existing');gender=args.p_answer;answers.push(gender);return {error:null};},
        auth: {
        onAuthStateChange(callback) { signOut = () => callback('SIGNED_OUT', null); },
        getSession: async () => ({ data: { session } }),
        signInWithPassword: async ({password}) => {
          if (password !== 'example-password') return { error: Error('invalid') };
          session = { user: { id: 'existing', is_anonymous: false, app_metadata: { mindtrack_author: author } }, expires_at: Date.now()/1000 + 300 };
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
  const submit = async password => {
    get('loginName').value = 'Test_Name';
    get('loginPassword').value = password;
    await get('accountForm').onsubmit({ preventDefault() {} });
  };
  return { w, get, submit, answers, signOut: () => signOut(), registration: () => registration };
}
(async () => {
  const fresh = await boot(false);
  await fresh.submit('incorrect');
  assert.equal(fresh.get('participantApp').hidden, true);
  assert.match(fresh.get('accountStatus').textContent, /nezdařilo/);
  fresh.get('switchAccountMode').click();
  await fresh.submit('example-password');
  assert.equal(fresh.registration().action, 'register');
  assert.match(fresh.registration().email, /^[a-f0-9]{64}@login\.mindtrack\.invalid$/);
  assert.equal(fresh.get('participantApp').hidden,true);
  assert.equal(fresh.get('genderStep').hidden,false);
  assert.equal(fresh.get('studyGender').value,'');
  fresh.get('studyGender').value='girl';
  await fresh.get('genderStep').onsubmit({preventDefault(){}});
  assert.deepEqual(fresh.answers,['girl']);
  assert.equal(fresh.get('participantApp').hidden, false);
  assert.equal(fresh.get('authorOverviewLink').hidden, true);
  fresh.w.close();

  const author = await boot(false, true,'boy');
  await author.submit('example-password');
  assert.equal(author.get('genderStep').hidden,true);
  assert.equal(author.get('participantApp').hidden,false);
  assert.equal(author.get('authorOverviewLink').hidden, false);
  author.signOut();
  assert.equal(author.get('accountGate').hidden, true);
  assert.equal(author.get('participantApp').hidden, true);
  author.w.close();

  const legacy = await boot(true);
  assert.equal(legacy.get('signupHint').hidden, false);
  await legacy.submit('example-password');
  assert.equal(legacy.registration().action, 'upgrade');
  legacy.get('studyGender').value='undisclosed';
  await legacy.get('genderStep').onsubmit({preventDefault(){}});
  assert.deepEqual(legacy.answers,['undisclosed']);
  assert.equal(legacy.w.mindtrackAccount.userId, 'existing');
  legacy.w.close();
  console.log('Login gate: passed (signed out, refused password, nickname signup, legacy session upgrade)');
})().catch(error => { console.error(error); process.exitCode = 1; });
