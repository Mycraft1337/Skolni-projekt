const assert = require('node:assert/strict');
global.MindTrackCore = require('../core.js');
const Cloud = require('../cloud.js');
(async () => {
  const cloud = new Cloud({});
  cloud.userId = 'participant';
  let row = {day:'2026-05-04',entry_id:'original',social_minutes:60,mood:2};
  const edit = {date:row.day,remoteId:'original',socialMinutes:120,mood:4,dirty:true};
  edit.editWrite={id:'first-edit',values:{...edit},parts:['evening'],fields:['socialMinutes']};
  const applied=new Set();
  cloud.client = {async rpc(name,args){
    assert.equal(name,'mindtrack_edit_entry');
    assert.equal(args.p_day,edit.date);
    assert.equal(args.p_entry,'original');
    assert.equal(args.p_request,edit.editWrite.id);
    assert.equal(Object.hasOwn(args.p_patch,'mood'),false);
    if(row?.entry_id!==args.p_entry)return {data:[]};
    if(!applied.has(args.p_request)){
      applied.add(args.p_request);
      Object.assign(row,args.p_patch);
    }
    return {data:[row]};
  }};
  edit.socialMinutes=180; // Another local change while the original request is outstanding.
  const [saved]=await cloud.upload([edit],[]);
  assert.equal(saved.socialMinutes,120);
  assert.equal(saved.mood,2);
  row.social_minutes=90;
  assert.equal((await cloud.upload([edit],[]))[0].socialMinutes,90);
  for(const replacement of [null,{...row,entry_id:'recreated',social_minutes:30}]){
    row=replacement;
    assert.deepEqual(await cloud.upload([edit],[]),[{date:edit.date,deletedRemotely:true}]);
    if(row)assert.equal(row.social_minutes,30);
  }
  console.log('Cross-device edits: passed');
})().catch(err=>{console.error(err);process.exit(1);});
