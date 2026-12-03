import test from 'node:test';
import assert from 'node:assert/strict';
import {applyCommand,emptyState,validateState} from '../src/domain.js';
import {recoverWorkspace} from '../src/recovery.js';
test('safe mode quarantines a broken task and orphan log and keeps the original',()=>{
  const raw=applyCommand(emptyState(),{type:'task.save',title:'Keep me'});
  raw.tasks.push({...raw.tasks[0],id:'broken',date:'yesterday'});
  raw.logs.push({id:'orphan',routineId:'missing'});
  const {state,quarantine}=recoverWorkspace(raw);
  assert.equal(state.tasks[0].title,'Keep me');assert.equal(state.tasks.length,1);
  assert.equal(raw.tasks.length,2);assert.equal(state.logs.length,0);assert.equal(quarantine.length,2);
});
test('trash restores within thirty days and purges expired tasks and notes',()=>{
  const start=new Date('2026-11-01T12:00:00'), later=new Date('2026-12-02T12:00:00');
  let s=applyCommand(emptyState(),{type:'task.save',title:'A'},start);
  s=applyCommand(s,{type:'note.save',kind:'entry',body:'B'},start);
  for(const collection of ['tasks','notes']){
    const id=s[collection][0].id;
    s=applyCommand(s,{type:'trash.move',collection,id},start);
    assert.equal(applyCommand(s,{type:'trash.restore',collection,id},start)[collection][0].trashedAt,undefined);
  }
  s=validateState(applyCommand(s,{type:'trash.purge'},later));assert.equal(s.tasks.length+s.notes.length,0);
});
