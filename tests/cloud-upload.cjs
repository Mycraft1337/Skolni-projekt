const assert = require('node:assert/strict');
global.MindTrackCore = require('../core.js');
const Cloud = require('../cloud.js');

(async () => {
  const cloud = new Cloud({});
  cloud.userId = 'owner';
  const date = '2026-01-01', id = 'stable-request';
  const initial = {schemaVersion:4,date,sleepHours:8,sleepQuality:4,beforeBed:false,socialMinutes:45,mood:3};
  const firstWrite = {id,values:initial,parts:['morning'],fields:['sleepHours','sleepQuality','beforeBed']};
  const pending = {...initial,sleepHours:9,changedParts:['morning'],firstWrite};
  let calls = 0;
  cloud.client = {rpc:async (name,args) => {
    assert.equal(name,'mindtrack_initial_save');
    assert.equal(args.p_request,id);
    assert.equal(args.p_day,date);
    if(!args.p_record)return {data:[]};
    assert.deepEqual(args.p_parts,['morning']);
    assert.equal(args.p_record.sleep_hours,8);
    assert.equal(args.p_record.social_minutes,null);
    calls++;
    return {data:calls===1?[{...args.p_record,entry_id:'saved-row',morning_received_at:'2026-01-02T08:00:00Z'}]:[]};
  }};
  const [saved]=await cloud.upload([pending],[]);
  assert.equal(saved.remoteId,'saved-row');
  assert.equal(saved.morningReceivedAt,'2026-01-02T08:00:00Z');
  assert.deepEqual(await cloud.upload([pending],[]),[{date,deletedRemotely:true}]);
  await cloud.upload([],[],{},{[id]:date});
  console.log('Cloud upload: passed (stable first save, replay, scoped discard)');
})().catch(err=>{console.error(err);process.exit(1);});
