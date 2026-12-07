const assert = require('node:assert/strict');
global.MindTrackCore = require('../core.js');
const Cloud = require('../cloud.js');
(async () => {
  const cloud = new Cloud({});
  cloud.userId = 'participant';
  let row = {day:'2026-05-04',entry_id:'original',social_minutes:60,mood:2};
  let filter = {}, patch;
  const query = {
    update(values) { patch=values; filter={}; return this; },
    eq(key,value) { filter[key]=value; return this; },
    select() { return this; },
    async maybeSingle() {
      if(row?.entry_id!==filter.entry_id)return {data:null};
      Object.assign(row,patch);return {data:row};
    }
  };
  cloud.client = {from:()=>query};
  const edit = {date:row.day,remoteId:'original',socialMinutes:120,mood:4,
    changedParts:['evening'],changedFields:['socialMinutes'],dirty:true};
  const [saved]=await cloud.upload([edit],[]);
  assert.equal(saved.socialMinutes,120);
  assert.equal(saved.mood,2);
  assert.equal(filter.user_id,cloud.userId);
  assert.equal(filter.day,edit.date);
  assert.equal(Object.hasOwn(patch,'mood'),false);
  for(const replacement of [null,{...row,entry_id:'recreated',social_minutes:30}]){
    row=replacement;
    assert.deepEqual(await cloud.upload([edit],[]),[{date:edit.date,deletedRemotely:true}]);
    if(row)assert.equal(row.social_minutes,30);
  }
  console.log('Cross-device edits: passed');
})().catch(err=>{console.error(err);process.exit(1);});
