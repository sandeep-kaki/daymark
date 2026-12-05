import test from 'node:test';
import assert from 'node:assert/strict';
import {handler} from './index.js';
const origin='https://daymark.example';
const limiter={limit:async()=>({success:true})};
const env={APP_ORIGIN:origin,FIREBASE_PROJECT:'fixture',GROQ_API_KEY:'fixture',PILOT_UIDS:'member',USER_LIMIT:limiter,APP_LIMIT:limiter,PILOT_QUOTA:{idFromName:k=>k,get:()=>({fetch:async()=>new Response(null,{status:204})})}};
const clear={intent:'create',title:'Read the book',date:'2026-12-03',time:'',priority:true,question:''};
const list=(...tasks)=>({kind:'tasks',tasks,journalParts:[],activities:[],question:''});
const journal=(source,clean=source)=>({...list(),kind:'journal',journalParts:[{source,clean}]});
async function run({text='Read today as my priority',mode='task',uid='member',type='audio/webm',status=200,parsed=list(clear),size=8,segments,finish='stop'}={}) {
  const calls=[];
  const handle=handler({verify:async()=>uid,call:async(url,options)=>{
    calls.push(url);
    if(url.endsWith('/transcriptions')){
      assert.equal(options.body.get('file').size,size);
      return Response.json({text,segments},{status});
    }
    const request=JSON.parse(options.body);
    assert.equal(request.model,'openai/gpt-oss-120b');
    assert.equal(request.response_format.json_schema.strict,true);
    assert.ok(text.endsWith(JSON.parse(request.messages[1].content).transcript));
    return Response.json({choices:[{finish_reason:finish,message:{content:JSON.stringify(parsed)}}]});
  }});
  const response=await handle(new Request('https://worker.example/voice?day=2026-12-03&mode='+mode,{
    method:'POST',headers:{Origin:origin,Authorization:'Bearer fixture','Content-Type':type},body:new Uint8Array(size)
  }),env);
  return {status:response.status,data:await response.json(),calls:calls.length};
}
test('voice protects the model calls with membership, media validation and a bounded upload',async()=>{
  for(const [args,status] of [[{uid:'other'},403],[{type:'text/plain'},400],[{size:0},400],[{size:3*1024*1024+1},413]]){
    const r=await run(args);assert.equal(r.status,status);assert.equal(r.calls,0);
  }
});
test('voice resolves one priority and interprets explicit journal entries',async()=>{
  assert.deepEqual((await run()).data.proposal,clear);
  const j=await run({text:'Journal entry. I must read tomorrow.',parsed:journal('I must read tomorrow.')});
  assert.equal(j.calls,2);assert.equal(j.data.body,'I must read tomorrow.');
  const plain=await run({text:'Add a task Read a chapter tomorrow.',parsed:list({...clear,date:'2026-12-04'})});
  assert.equal(plain.data.proposal.date,'2026-12-04');assert.equal(plain.calls,2);
  const correction=await run({text:'Friday, actually Saturday.',parsed:list({...clear,date:'2026-12-05'})});
  assert.equal(correction.data.proposal.date,'2026-12-05');
});
test('preserves the transcript if interpretation is invalid; rejects silence or exhausted transcription quota',async()=>{
  assert.equal((await run({status:429})).status,429);
  assert.equal((await run({segments:[{no_speech_prob:.99}]})).status,422);
  const invalid=await run({parsed:list({...clear,date:'2026-02-31'})});
  assert.equal(invalid.data.proposal,null);assert.ok(invalid.data.transcript);
});
test('spoken capture distinguishes a high-priority task from journal dictation',async()=>{
  const text='Hey, I have a high priority task that is Complete the document to send to manager.';
  const parsed={...clear,title:'Complete the document to send to my manager'};
  const task=await run({text,parsed:list(parsed),mode:'journal'});
  assert.equal(task.calls,2);assert.equal(task.data.proposal.title,parsed.title);assert.equal(task.data.proposal.priority,true);
  const entry='The meeting went better than I expected.';
  const direct=await run({text:'Save this to my journal: '+entry,parsed:journal(entry)});
  assert.equal(direct.calls,2);assert.equal(direct.data.body,entry);
  const source='Yesterday I go to PMC at 2 and met Arun. I am happy but still worried about Monday.';
  const polished='Yesterday I went to PMC at 2 and met Arun. I am happy, but still worried about Monday.';
  const model=await run({text:source,mode:'journal',parsed:journal(source,polished)});
  assert.deepEqual(model.data,{mode:'journal',transcript:source,body:polished});
  const negative='I did not finish the PMC cases on Monday.';
  assert.equal((await run({text:negative,mode:'journal',parsed:journal(negative,'I finished the PMC cases on Monday.')})).data.review,true);
  for(const p of [journal(source.split('.')[0],polished),journal(source,polished.replace('2','5'))]){
    const result=await run({text:source,mode:'journal',parsed:p});
    assert.deepEqual(result.data,{mode:'journal',transcript:source,review:true});
  }
  const changed=await run({text:entry,parsed:journal('The meeting was great.')});
  assert.equal(changed.data.review,true);assert.equal(changed.data.transcript,entry);
  assert.equal((await run({text:'Journal entry.'})).status,422);
});
test('activity mode preserves completed work dates and durations and rejects a partly invalid list',async()=>{
  const text='Yesterday I was helping with PMC for 20 minutes. Today I checked the draft.';
  const activities=[{title:'Helped with PMC',day:'2026-12-02',minutes:20,start:'',end:'',detail:''},{title:'Checked the draft',day:clear.date,minutes:0,start:'',end:'',detail:''}];
  const parsed={...list(),kind:'activity',activities};
  const response=await run({mode:'activity',text,parsed});
  assert.deepEqual(response.data,{mode:'activity',transcript:text,activities});
  assert.equal((await run({mode:'activity',text,parsed:{...parsed,activities:[activities[0],{...activities[1],minutes:-5}]}})).data.review,true);
});
test('returns the whole ordered list and rejects malformed or truncated batches as a unit',async()=>{
  const text='We have three tasks. Complete the cases given by the PMC, prepare a mail and send it to the manager applying for leave, and the third task is to build a first prototype.';
  const tasks=['Complete the cases given by the PMC','Write and send a leave request to the manager','Build a first prototype'].map(title=>({...clear,title,priority:false}));
  const multiple=await run({text,parsed:list(...tasks)});
  assert.deepEqual(multiple.data.proposals,tasks);
  assert.equal(multiple.calls,2);
  assert.deepEqual((await run({text,mode:'journal',parsed:list(...tasks)})).data.proposals,tasks);
  for (const args of [{parsed:list(...tasks,{...clear,time:'31:10'})},{parsed:list(...tasks),finish:'length'}]){
    const result=await run({text,...args});
    assert.deepEqual(result.data,{mode:'task',transcript:text,proposal:null});
  }
});
