/* Supabase adapter. Only a public key belongs in config.js. RLS owns authorization. */
(function(root) {
  const AUTH_STORAGE_KEY='mindtrack.auth.v3';
  class MindTrackCloud {
    constructor(config, factory) { this.config=config; this.factory=factory; this.client=null; this.userId=null;
      const generation=root.localStorage?.getItem('mindtrack.auth.generation');
      this.storageKey=generation ? AUTH_STORAGE_KEY+'.'+generation : AUTH_STORAGE_KEY; }
    get hasSavedSession() { return Boolean(root.localStorage.getItem(this.storageKey)); }
    async clientReady() {
      if (!this.config.enabled) throw Error('Sdílení čeká na dokončení nastavení Supabase. Záznamy zatím zůstávají v tomto prohlížeči.');
      if (!this.client) {
        if (!this.factory) {
          this.factory=root.supabase.createClient;
        }
        this.client=this.factory(this.config.url,this.config.publishableKey,{
          auth:{persistSession:true,autoRefreshToken:true,storageKey:this.storageKey},
          global:{fetch:(input, options)=>{
            // A queued request from an old tab must never use a newly signed-in account.
            const expected=root.mindtrackAccount?.userId;
            const path=new URL(typeof input==='string'?input:input.url||input).pathname;
            if(expected && (path.startsWith('/rest/v1/')||path.startsWith('/functions/v1/'))){
              const token=new Headers(options?.headers).get('authorization')?.split(' ')[1];
              const payload=token?.split('.')[1];
              const subject=payload&&JSON.parse(atob(payload.replace(/-/g,'+').replace(/_/g,'/'))).sub;
              if(subject!==expected)throw Error('Přihlášení se změnilo. Obnov stránku.');
            }
            return root.fetch(input,options);
          }}
        });
      }
      return this.client;
    }
    signOutDevice() {
      const storage=root.localStorage;
      const previous=storage.getItem(this.storageKey);
      storage.setItem('mindtrack.auth.generation',crypto.randomUUID());
      storage.removeItem(this.storageKey);
      storage.removeItem(this.storageKey+'-code-verifier');
      // Revoke this device's session online when possible. The new storage
      // generation immediately isolates late refreshes from older tabs.
      let session;
      try {session=JSON.parse(previous);} catch {return;}
      if(session?.access_token)root.fetch(this.config.url+'/auth/v1/logout?scope=local',{
        method:'POST',keepalive:true,headers:{apikey:this.config.publishableKey,Authorization:'Bearer '+session.access_token}
      }).catch(()=>{});
    }
    async identify(expectedId) {
      if(this.identifying)await this.identifying;
      this.identifying=this.identifyOnce(expectedId);
      try{return await this.identifying;}finally{this.identifying=null;}
    }
    async identifyOnce(expectedId) {
      const client=await this.clientReady();
      let {data,error}=await client.auth.getSession(); if(error) throw error;
      const session=data.session;
      if(!session?.user || session.user.is_anonymous!==false) throw Error('Pro otevření zápisů se přihlas.');
      const resolved=await client.rpc('mindtrack_owner');if(resolved.error)throw resolved.error;const owner=resolved.data||session?.user?.id;
      if(!session?.user?.id || (expectedId && owner!==expectedId)) throw Error('Přihlášení neodpovídá účastníkovi v tomto prohlížeči.');
      this.userId=owner;return this.userId;
    }
    async upload(entries, deleted, deletionIds={}, cancelled={}) {
      for(const [request,day] of Object.entries(cancelled)){
        const {error}=await this.client.rpc('mindtrack_initial_save',{p_request:request,p_day:day});
        if(error)throw error;
      }
      for(const day of deleted){
        let remove=this.client.from('mindtrack_entries').delete().eq('user_id',this.userId).eq('day',day);
        const id=deletionIds[day];
        if(!id)continue; // Older queues may have discarded an unconfirmed local entry.
        if(id!=='legacy')remove=remove.eq('entry_id',id);
        const {error}=await remove;
        if(error)throw error;
      }
      const core=root.MindTrackCore, saved=[];
      for(const entry of entries){
        const parts=entry.changedParts||core.presentParts(entry);
        const record=core.row(core.copyParts({},entry,parts),this.userId);
        const identity=core.remoteIdentity(entry);
        let result;
        if(identity){
          const patch={};
          for(const field of entry.changedFields||core.answerFields(parts)){
            const column=core.answerColumns[field];
            patch[column]=record[column];
          }
          for(const part of parts)patch[part+'_recorded_at']=record[part+'_recorded_at'];
          let update=this.client.from('mindtrack_entries').update(patch).eq('user_id',this.userId).eq('day',entry.date);
          if(identity!=='legacy')update=update.eq('entry_id',identity);
          result=await update.select('*').maybeSingle();
          if(!result.error&&!result.data){
            saved.push({date:entry.date,deletedRemotely:true});
            continue;
          }
        }else{
          const first=entry.firstWrite;
          const initial=core.row(core.copyParts({},first.values,first.parts),this.userId);
          result=await this.client.rpc('mindtrack_initial_save',{
            p_request:first.id,p_day:entry.date,p_record:initial,p_parts:first.parts
          });
          if(!result.error&&Array.isArray(result.data)&&!result.data.length){
            saved.push({date:entry.date,deletedRemotely:true});
            continue;
          }
        }
        if(result.error)throw result.error;
        const row=Array.isArray(result.data)?result.data[0]:result.data;
        if(!row?.day)throw Error('Server nevrátil potvrzení zápisu.');
        saved.push({...core.fromRow(row),remoteId:row.entry_id||'legacy'});
      }
      return saved;
    }
    async load(versions) {
      const rows = [];
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await this.client.from('mindtrack_entries').select('*')
          .eq('user_id',this.userId).order('day').range(offset,offset+499);
        if (error) throw error;
        for (const row of data) {
          if (versions) versions[row.day] = row.updated_at;
          rows.push({...root.MindTrackCore.fromRow(row),remoteId:row.entry_id||'legacy'});
        }
        if (data.length < 500) return rows;
      }
    }
    async account(action,extra={}){const r=await this.client.functions.invoke('mindtrack-account',{body:{action,...extra}});if(r.error){let msg;try{msg=(await r.error.context.json()).error;}catch{}throw Error(msg||'Připojení se nepodařilo.');}if(r.data.error)throw Error(r.data.error);return r.data;}
    async withdraw(versions) {
      const { data, error } = await this.client.rpc('mindtrack_withdraw_snapshot', {p_versions:versions});
      if (error) throw error;
      if (data !== true) throw Error('Zápisy se mezitím změnily na jiném zařízení. Zopakuj smazání pro aktuální kopii.');
    }
  }
  root.MindTrackCloud=MindTrackCloud;
  if(typeof module!=='undefined' && module.exports) module.exports=MindTrackCloud;
})(globalThis);
