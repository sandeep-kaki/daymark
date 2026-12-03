import test from 'node:test';
import assert from 'node:assert/strict';
import {handler} from './index.js';
test('only an invited identity can send an approved preview to the provider',async()=>{
 const origin='https://pilot.example',budget={limit:async()=>({success:true})};
 const env={APP_ORIGIN:origin,PILOT_UIDS:'friend',GROQ_API_KEY:'fixture',USER_LIMIT:budget,APP_LIMIT:budget,PILOT_QUOTA:{idFromName:()=>1,get:()=>({fetch:async()=>new Response(null,{status:204})})}};
 const request=()=>new Request('https://worker.example/preview',{method:'POST',headers:{Origin:origin,Authorization:'Bearer fixture'},body:JSON.stringify({mode:'plan',day:'2026-11-26',note:'Draft a plan',items:[]})});
 let count=0;const call=async()=>{count++;return Response.json({choices:[{message:{content:'{"rows":[]}'}}]});};
 for(const [uid,expected] of [['outside',403],['friend',200]]){
  const result=await handler({verify:async()=>uid,call})(request(),env);assert.equal(result.status,expected);
 }
 assert.equal(count,1);
});
