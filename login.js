(async function () {
  const appSource = document.currentScript.dataset.app;
  const get = id => document.getElementById(id);
  const cloud = new MindTrackCloud(window.MINDTRACK_CONFIG);
  let client, signingUp = false, activeUser = null, expiryTimer;
  let reloading = false;
  const status = message => { get('accountStatus').textContent = message; };

  // The service worker can focus this tab while it still shows the login form.
  navigator.serviceWorker?.addEventListener('message', event => {
    const { type, period, day } = event.data || {};
    if (type !== 'mindtrack-open' || !['morning', 'evening'].includes(period)) return;
    if (!get('participantApp').hidden && window.mindtrackAccount?.openReminder) {
      window.mindtrackAccount.openReminder(period, day);
      return;
    }
    const url = new URL(location.href);
    url.searchParams.set('checkin', period);
    if (MindTrackCore.validDate(day)) url.searchParams.set('day', day);
    else url.searchParams.delete('day');
    history.replaceState(history.state, '', url);
  });

  function setMode(register) {
    signingUp = register;
    get('loginTitle').textContent = register ? 'Vytvoření účtu' : 'Přihlášení';
    get('submitAccount').textContent = register ? 'Vytvořit účet' : 'Přihlásit se';
    get('switchAccountMode').textContent = register ? 'Mám účet – přihlásit se' : 'Vytvořit účet';
    get('signupHint').hidden = !register;
    get('signupGender').hidden = !register;
    get('studyGender').disabled = !register;
    get('studyGender').required = register;
    if (!register) get('studyGender').value = '';
    get('loginPassword').minLength = register ? 10 : 1;
    get('loginPassword').autocomplete = register ? 'new-password' : 'current-password';
    status('');
  }

  function lock() {
    if (reloading) return;
    reloading = true;
    get('participantApp').hidden = true;
    get('authorOverviewLink').hidden = true;
    document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
    get('accountGate').hidden = true;
    location.reload();
  }

  function checkSession(session) {
    if (!activeUser) return;
    if (session?.user?.id !== activeUser || session.user.is_anonymous !== false ||
        session.expires_at * 1000 <= Date.now()) return lock();
    get('authorOverviewLink').hidden = session.user.app_metadata?.mindtrack_author !== true;
    clearTimeout(expiryTimer);
    expiryTimer = setTimeout(async () => {
      const { data } = await client.auth.getSession();
      checkSession(data.session);
    }, session.expires_at * 1000 - Date.now() + 1);
  }

  function migrateLocalHistory(userId, ownerId) {
    let old;
    try { old = JSON.parse(localStorage.getItem('mindtrack.state.v2')); } catch { return; }
    if (!old || old.ownerId !== ownerId || localStorage.getItem('mindtrack.state.v2.' + userId)) return;
    for (const key of ['mindtrack.state.v2','mindtrack.drafts.v4']) {
      const value = localStorage.getItem(key) ?? sessionStorage.getItem(key);
      if (value !== null && localStorage.getItem(key + '.' + userId) === null)
        localStorage.setItem(key + '.' + userId, value);
    }
    for (const key of ['mindtrack.state.v2','mindtrack.drafts.v4']) {
      localStorage.removeItem(key);
      sessionStorage.removeItem(key);
    }
  }

  function clearTestStorage(storage) {
    const marker = 'mindtrack.testReset.20261207';
    if (storage.getItem(marker)) return;
    const legacy = /^mindtrack\.(?:auth\.v2|state\.v2|drafts\.v4|entries\.v1|owner)(?:\.|$)/;
    for (const key of Object.keys(storage)) {
      if (legacy.test(key)) storage.removeItem(key);
    }
    storage.setItem(marker, 'done');
  }

  async function open(session, afterSignIn = false) {
    if (!session || session.user.is_anonymous !== false || session.expires_at * 1000 <= Date.now()) return;
    const userId = session.user.id;
    const pendingKey = 'mindtrack.pendingGender.' + userId;
    // Recover a pending signup from versions up to 6.4.3.
    const signupKey = 'mindtrack.signupGender.' + session.user.email;
    const signupAnswer = sessionStorage.getItem(signupKey);
    if (signupAnswer !== null) {
      sessionStorage.setItem(pendingKey, signupAnswer);
      sessionStorage.removeItem(signupKey);
    }
    const pendingAnswer = sessionStorage.getItem(pendingKey);
    const ownerKey = 'mindtrack.owner.' + userId;
    let ownerId = localStorage.getItem(ownerKey);
    if (!ownerId) {
      ownerId = await cloud.identify();
      localStorage.setItem(ownerKey, ownerId);
    }
    migrateLocalHistory(userId, ownerId);
    const current = await client.auth.getSession();
    if (current.data.session?.user.id !== userId) throw Error('Přihlášení se změnilo. Zkus to znovu.');
    activeUser = userId;
    checkSession(current.data.session);
    if (reloading) return;
    if (pendingAnswer !== null) {
      const { error } = await client.rpc('mindtrack_answer_gender', { p_owner: ownerId, p_answer: pendingAnswer });
      if (error) throw Error('Odpověď se nepodařilo uložit. Zkontroluj připojení a zkus přihlášení znovu.');
      sessionStorage.removeItem(pendingKey);
      if (reloading) return;
    }
    let showDiary;
    const visible = new Promise(resolve => { showDiary = resolve; });
    window.mindtrackAccount = { userId, ownerId, cloud, visible, offerReminderSetup: afterSignIn || pendingAnswer !== null };
    const script = document.createElement('script');
    script.src = appSource;
    await new Promise((resolve, reject) => {
      script.onload = resolve;
      script.onerror = () => reject(Error('Zápisy se nepodařilo načíst. Obnov stránku.'));
      document.body.appendChild(script);
    });
    if (reloading) return;
    get('accountForm').reset();
    get('accountGate').hidden = true;
    get('participantApp').hidden = false;
    showDiary();
  }

  async function alias(name) {
    const bytes = new TextEncoder().encode('mindtrack-login-v1:' + name.trim().toLowerCase());
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return Array.from(digest, b => b.toString(16).padStart(2, '0')).join('') + '@login.mindtrack.invalid';
  }

  get('switchAccountMode').onclick = () => setMode(!signingUp);
  get('logout').onclick = () => { cloud.signOutDevice(); lock(); };
  window.addEventListener('storage',event=>{
    if(event.key==='mindtrack.auth.generation')lock();
  });

  get('accountForm').onsubmit = async event => {
    event.preventDefault();
    const field = get('studyGender');
    if (signingUp && !field.reportValidity()) return;
    const answer = signingUp ? field.value : null;
    get('submitAccount').disabled = get('switchAccountMode').disabled = true;
    try {
      client = await cloud.clientReady();
      const email = await alias(get('loginName').value);
      const password = get('loginPassword').value;
      if (signingUp) {
        const { data, error } = await client.auth.getSession();
        if (error) throw error;
        const action = data.session?.user.is_anonymous ? 'upgrade' : 'register';
        await cloud.account(action, { email, password, studyGender: answer });
        setMode(false);
      }
      const result = await client.auth.signInWithPassword({ email, password });
      if (result.error) throw Error('Přihlášení se nezdařilo. Zkontroluj přezdívku a heslo nebo zkus připojení znovu.');
      await open(result.data.session, true);
    } catch (error) { status(error.message); }
    finally { get('submitAccount').disabled = get('switchAccountMode').disabled = false; }
  };

  get('submitAccount').disabled = true;
  try {
    clearTestStorage(localStorage);
    clearTestStorage(sessionStorage);
    client = await cloud.clientReady();
    client.auth.onAuthStateChange((_event, session) => checkSession(session));
    window.addEventListener('pageshow', event => { if (event.persisted) lock(); });
    const { data, error } = await client.auth.getSession();
    if (error) throw error;
    if (data.session?.user.is_anonymous) {
      setMode(true);
      status('Vytvoř si účet v tomto prohlížeči a zachováš si své dosavadní zápisy.');
    } else await open(data.session);
  } catch (error) { status(error.message); }
  finally {
    get('submitAccount').disabled = false;
    if (!reloading && get('participantApp').hidden) get('accountGate').hidden = false;
  }
})();
