import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyState,applyCommand,dueReminders} from '../src/domain.js';
const at=t=>new Date('2026-11-25T'+t);
test('reminders catch up for fifteen minutes and honor delivery and edits',()=>{
  const s=applyCommand(emptyState(),{type:'task.save',title:'Call',date:'2026-11-25',time:'09:00',estimate:20,remind:true},at('08:30'));
  const id=s.tasks[0].id;
  for(const [time,count] of [['08:59',0],['09:00',1],['09:10',1],['09:20',0]])
    assert.equal(dueReminders(s,at(time)).length,count);
  const delivered=applyCommand(s,{type:'reminders.deliver'},at('09:10'));
  assert.equal(dueReminders(delivered,at('09:11')).length,0);
  assert.equal(dueReminders(applyCommand(s,{type:'task.toggle',id,status:'done'}),at('09:10')).length,0);
  assert.equal(dueReminders(applyCommand(s,{...s.tasks[0],type:'task.save',time:'10:00'}),at('09:10')).length,0);
});
test('morning and prep use the scheduled occurrence, including two simultaneous prompts',()=>{
  const s=emptyState();Object.assign(s.preferences,{morningTime:'09:00',prepTime:'09:00'});
  assert.equal(dueReminders(s,at('09:10')).length,2);
  assert.deepEqual(dueReminders(applyCommand(s,{type:'reminders.deliver'},at('09:10')),at('09:11')),[]);
});
