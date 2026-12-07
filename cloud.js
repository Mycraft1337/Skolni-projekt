/* Supabase adapter. Only a public key belongs in config.js. RLS owns authorization. */
(function(root) {
  const AUTH_STORAGE_KEY='mindtrack.auth.v3';
  class MindTrackCloud {
    constructor(config, factory) { this.config=config; this.factory=factory; this.client=null; this.userId=null; }
    get hasSavedSession() { return Boolean(root.localStorage.getItem(AUTH_STORAGE_KEY)); }
    async clientReady() {
      if (!this.config.enabled) throw Error('Sdílení čeká na dokončení nastavení Supabase. Záznamy zatím zůstávají v tomto prohlížeči.');
      if (!this.client) {
        if (!this.factory) {
          this.factory=root.supabase.createClient;
        }
        this.client=this.factory(this.config.url,this.config.publishableKey,{
          auth:{persistSession:true,autoRefreshToken:true,storageKey:AUTH_STORAGE_KEY},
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
    async enroll() {
      const current=await this.client.from('mindtrack_participants').select('user_id').eq('user_id',this.userId).maybeSingle();
      if(current.error) throw current.error;
      if(!current.data) {const r=await this.client.from('mindtrack_participants').insert({user_id:this.userId,consent_version:'2026-11-v3-auto-notice'});if(r.error)throw r.error;}
    }
    async upload(entries, deleted) {
      // Tombstones remain locally until the entire operation succeeds; retries are idempotent.
      for(const day of deleted) {const r=await this.client.from('mindtrack_entries').delete().eq('user_id',this.userId).eq('day',day);if(r.error)throw r.error;}
      const core=root.MindTrackCore, saved=[];
      for(const entry of entries){
        const parts=entry.changedParts||core.presentParts(entry);
        // Postgres uses the supplied row on INSERT, even with partial-update flags.
        const record=core.row(core.copyParts({},entry,parts),this.userId);
        const result=await this.client.rpc('mindtrack_save_entry',{p_record:record,p_parts:parts});
        if(result.error)throw result.error;
        const row=Array.isArray(result.data)?result.data[0]:result.data;
        if(!row?.day)throw Error('Server nevrátil potvrzení zápisu.');
        saved.push(core.fromRow(row));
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
          rows.push(root.MindTrackCore.fromRow(row));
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
