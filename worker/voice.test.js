import test from 'node:test';
import assert from 'node:assert/strict';
import {handler} from './index.js';
const origin='https://daymark.example';
const limiter={limit:async()=>({success:true})};
const env={APP_ORIGIN:origin,FIREBASE_PROJECT:'fixture',GROQ_API_KEY:'fixture',PILOT_UIDS:'member',USER_LIMIT:limiter,APP_LIMIT:limiter,PILOT_QUOTA:{idFromName:k=>k,get:()=>({fetch:async()=>new Response(null,{status:204})})}};
const clear={intent:'create',title:'Read the book',date:'2026-12-03',time:'',priority:true,question:''};
async function run({text='Read today as my priority',mode='task',uid='member',type='audio/webm',status=200,parsed=clear,size=8,segments}={}) {
  const calls=[];
  const handle=handler({verify:async()=>uid,call:async(url,options)=>{
    calls.push(url);
    if(url.endsWith('/transcriptions')){
      assert.equal(options.body.get('file').size,size);
      return Response.json({text,segments},{status});
    }
    return Response.json({choices:[{message:{content:JSON.stringify(parsed)}}]});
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
test('voice resolves one priority and uses just transcription for journal and simple commands',async()=>{
  assert.deepEqual((await run()).data.proposal,clear);
  const j=await run({text:'Journal entry. I must read tomorrow.'});
  assert.equal(j.calls,1);assert.deepEqual(j.data,{mode:'journal',transcript:'I must read tomorrow.'});
  const plain=await run({text:'Add a task Read a chapter tomorrow.'});
  assert.equal(plain.data.proposal.date,'2026-12-04');assert.equal(plain.calls,1);
  const correction=await run({text:'Friday, actually Saturday.',parsed:{...clear,date:'2026-12-05'}});
  assert.equal(correction.data.proposal.date,'2026-12-05');
});
test('preserves the transcript if interpretation is invalid; rejects silence or exhausted transcription quota',async()=>{
  assert.equal((await run({status:429})).status,429);
  assert.equal((await run({segments:[{no_speech_prob:.99}]})).status,422);
  const invalid=await run({parsed:{...clear,date:'2026-02-31'}});
  assert.equal(invalid.data.proposal,null);assert.ok(invalid.data.transcript);
});
test('spoken capture distinguishes a high-priority task from journal dictation',async()=>{
  const text='Hey, I have a high priority task that is Complete the document to send to manager.';
  const parsed={...clear,title:'Complete the document to send to my manager',journalBody:''};
  const task=await run({text,parsed,mode:'journal'});
  assert.equal(task.calls,2);assert.equal(task.data.proposal.title,parsed.title);assert.equal(task.data.proposal.priority,true);
  const entry='The meeting went better than I expected.';
  const direct=await run({text:'Save this to my journal: '+entry});
  assert.equal(direct.calls,1);assert.equal(direct.data.transcript,entry);
  const model=await run({text:'Can you put this in my diary? '+entry,parsed:{...clear,intent:'journal',journalBody:entry}});
  assert.deepEqual(model.data,{mode:'journal',transcript:entry});
  const changed=await run({text:entry,parsed:{...clear,intent:'journal',journalBody:'The meeting was great.'}});
  assert.equal(changed.data.review,true);assert.equal(changed.data.transcript,entry);
  assert.equal((await run({text:'Journal entry.'})).status,422);
});
