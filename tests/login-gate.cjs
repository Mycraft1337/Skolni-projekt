const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { webcrypto } = require('node:crypto');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
async function boot(anonymous) {
  const dom = new JSDOM(read('index.html'), { url: 'https://example.test/', runScripts: 'outside-only' });
  const w = dom.window, d = w.document;
  const get = id => d.getElementById(id);
  const loader = d.querySelector('script[data-app]');
  Object.defineProperty(d, 'currentScript', { value: loader });
  Object.defineProperty(w, 'crypto', { value: webcrypto });
  w.TextEncoder = TextEncoder;
  let session = anonymous ? { user: { id: 'existing', is_anonymous: true } } : null;
  let registration;
  w.MindTrackCloud = class {
    async clientReady() {
      return { auth: {
        onAuthStateChange() {},
        getSession: async () => ({ data: { session } }),
        signInWithPassword: async ({password}) => {
          if (password !== 'example-password') return { error: Error('invalid') };
          session = { user: { id: 'existing', is_anonymous: false }, expires_at: Date.now()/1000 + 300 };
          return { data: { session } };
        }
      } };
    }
    async account(action, payload) { registration = { action, ...payload }; }
    async identify() { return 'existing'; }
  };
  const append = d.body.appendChild.bind(d.body);
  d.body.appendChild = node => { append(node); if (node.tagName==='SCRIPT') node.onload(); return node; };
  await w.eval(read('login.js'));
  assert.equal(get('participantApp').hidden, true);
  assert.equal(d.querySelector('script[src*="app.js"]'), null);
  const submit = async password => {
    get('loginName').value = 'Test_Name';
    get('loginPassword').value = password;
    await get('accountForm').onsubmit({ preventDefault() {} });
  };
  return { w, get, submit, registration: () => registration };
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
  assert.equal(fresh.get('participantApp').hidden, false);
  fresh.w.close();

  const legacy = await boot(true);
  assert.equal(legacy.get('signupHint').hidden, false);
  await legacy.submit('example-password');
  assert.equal(legacy.registration().action, 'upgrade');
  assert.equal(legacy.w.mindtrackAccount.userId, 'existing');
  legacy.w.close();
  console.log('Login gate: passed (signed out, refused password, nickname signup, legacy session upgrade)');
})().catch(error => { console.error(error); process.exitCode = 1; });
