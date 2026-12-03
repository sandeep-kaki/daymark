import test from 'node:test';
import assert from 'node:assert/strict';
import {applyCommand,emptyState,validateState,compactHistory} from '../src/domain.js';
import {encodeParts,reconcile,withDeviceState,contents,SyncConflict} from '../src/sync-model.js';
import {parseCapture,periodInsights,searchWorkspace} from '../src/planning.js';
import {daily} from '../src/views.js';
const day='2026-01-31',at=new Date(day+'T12:00:00Z');
const apply=(s,type,data={})=>applyCommand(s,{type,...data},at);
const seeded=()=>apply(emptyState(),'task.save',{title:'Learn scales',date:day,estimate:20,repeat:'monthly'});
test('scheduling suffixes respect prose, the selected day and the inbox',()=>{
 assert.deepEqual(parseCapture('Write notes fri 5pm 45m',day,'2026-01-29'),{title:'Write notes',date:'2026-01-30',time:'17:00',estimate:45});
 assert.equal(parseCapture('Read inbox','',day).date,'');assert.equal(parseCapture('Meet tomorrow morning',day,day).title,'Meet tomorrow morning');
 assert.equal(parseCapture('Read tomorrow',day,day).date,'2026-02-01');
});
test('monthly and weekday series generate one stable record on independent devices',()=>{
 const state=seeded(),visit={type:'series.visit',day:'2026-02-28'};
 const left=applyCommand(state,visit,new Date(0)),right=applyCommand(state,visit,new Date(10000));
 assert.deepEqual(left,right);assert.equal(left.tasks.length,2);assert.equal(applyCommand(left,visit),left);validateState(reconcile(state,left,right));
 const weekday=apply(state,'task.save',{...state.tasks[0],repeat:'weekdays'});
 assert.equal(apply(weekday,'series.visit',{day:'2026-02-01'}),weekday);assert.equal(apply(weekday,'series.visit',{day:'2026-02-02'}).tasks.length,2);
});
test('independent fields commute, true conflicts accept per-record choices, timer and receipts stay local',()=>{
 const base=seeded();
 for(const [a,b] of [['definition','notes'],['cue','preparation'],['fallback','deadline']]){
  const l=structuredClone(base),r=structuredClone(base);l.tasks[0][a]='one';r.tasks[0][b]=b==='deadline'?day:'two';
  const x=reconcile(base,l,r);assert.deepEqual(reconcile(base,r,l),x);assert.deepEqual(contents(reconcile(base,x,x)),contents(x));
 }
 const l=structuredClone(base),r=structuredClone(base);l.tasks[0].title='Left';r.tasks[0].title='Right';r.tasks[0].notes='Preserve this';
 assert.throws(()=>reconcile(base,l,r),SyncConflict);
 const resolved=reconcile(base,l,r,new Map([['tasks/'+base.tasks[0].id,'device']]));
 assert.equal(resolved.tasks[0].title,'Left');assert.equal(resolved.tasks[0].notes,'Preserve this');
 const timer=apply(base,'focus.start',{id:base.tasks[0].id});timer.preferences.dismissedDay=day;
 assert.equal(contents(timer).focus,null);assert(!('dismissedDay' in contents(timer).preferences));assert.deepEqual(withDeviceState(resolved,timer).focus,timer.focus);
});
test('goal and milestone deletion detach links and routine deletion cleans logs',()=>{
 let s=apply(emptyState(),'goal.save',{title:'Music',why:'Practise regularly'});const goalId=s.goals[0].id;
 s=apply(s,'milestone.add',{goalId,title:'One song',week:day});const milestoneId=s.goals[0].milestones[0].id;
 s=apply(s,'task.save',{title:'Try a scale',goalId,milestoneId});s=apply(s,'milestone.archive',{id:milestoneId,goalId});assert(s.goals[0].milestones[0].archived);
 s=apply(s,'milestone.delete',{id:milestoneId,goalId});assert.equal(s.tasks[0].milestoneId,'');
 s=apply(s,'routine.save',{title:'Play',kind:'check',period:'daily',goalId});const id=s.routines[0].id;s=apply(s,'routine.log',{id,day});s=apply(s,'routine.archive',{id});assert(s.routines[0].archived);
 s=apply(s,'goal.delete',{id:goalId});s=apply(s,'routine.delete',{id});validateState(s);assert.equal(s.tasks[0].goalId,'');assert.equal(s.logs.length,0);
});
test('period insights distinguish measured work and estimated time and prefill a specific experiment',()=>{
 let s=seeded();const id=s.tasks[0].id;s=apply(s,'focus.start',{id});s=apply(s,'focus.finish',{minutes:25});s=apply(s,'task.toggle',{id,status:'done'});
 const insight=periodInsights(s,day,day);assert.equal(insight.completed,1);assert.equal(insight.estimated,20);assert.equal(insight.focused,25);assert.equal(insight.sample,1);assert(insight.experiment.includes('room'));
 assert(searchWorkspace(s,'learn').some(r=>r.id===id));s=apply(s,'trash.move',{id,collection:'tasks'});assert(!searchWorkspace(s,'learn').some(r=>r.action==='edit'));
});
test('history compaction retains written evidence, command IDs stay bounded and 5000 events fit the cloud payload',()=>{
 const s=seeded();s.commands=Array.from({length:1200},(_,i)=>'old-'+i);
 const event=s.activities[0];s.activities=Array.from({length:5000},(_,i)=>({...event,id:'event-'+i}));
 const measured=performance.now();daily(s,day,false,null);const elapsed=performance.now()-measured;assert(elapsed<100,'Today rendering took '+elapsed+' ms');assert(encodeParts(s).length<70);
 s.activities.push({...event,kind:'unexpected work',id:'evidence',detail:'Keep my note'});
 const next=compactHistory(s,'2026-11-26');assert.equal(next.activities.length,2);assert(next.activities.some(a=>a.detail==='Keep my note'));validateState(next);
 assert.equal(applyCommand(s,{type:'preferences',commandId:'new'}).commands.length,1000);
});
test('finish and switch is atomic on a bad destination and keeps completed session evidence',()=>{
 let s=seeded();s=apply(s,'task.save',{title:'Second task'});s=apply(s,'focus.start',{id:s.tasks[0].id});const f=s.focus;
 assert.throws(()=>apply(s,'focus.switch',{focusId:f.id,id:'missing'}));assert.equal(s.focus.id,f.id);
 const next=applyCommand(s,{type:'focus.switch',focusId:f.id,id:s.tasks[1].id},new Date(+at+60000));assert.equal(next.sessions[0].minutes,1);assert.equal(next.focus.taskId,s.tasks[1].id);
});

test('calendar requests only the chosen local day and reads the next page without storing descriptions',async()=>{
 const {readCalendarDay}=await import('../src/calendar-overlay.js');const requests=[];
 const events=await readCalendarDay('fixture',day,async(url,options)=>{requests.push(new URL(url));assert.equal(options.headers.Authorization,'Bearer fixture');return {ok:true,json:async()=>requests.length===1?{nextPageToken:'next',items:[{summary:'Planning',start:{date:day}}]}:{items:[{start:{date:day}}]}};});
 assert.equal(requests.length,2);assert.equal(requests[1].searchParams.get('pageToken'),'next');assert.equal(requests[0].searchParams.get('timeMin'),new Date(day+'T00:00').toISOString());assert.equal(events[0].time,'All day');assert.equal(events[1].title,'Busy');
});
