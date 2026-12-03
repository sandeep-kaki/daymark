// Exercise the real recorder, IndexedDB and controls with a synthetic microphone and a fixture Worker.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const path=require('node:path');
const origin='http://127.0.0.1:4211';
(async()=>{
 const server=spawn(process.execPath,['scripts/serve.mjs'],{cwd:path.resolve(__dirname,'..'),env:{...process.env,PORT:'4211',DAYMARK_SERVE_DIST:'0'},windowsHide:true});
 let browser;
 try{
  await once(server.stdout,'data');
  browser=await chromium.launch({executablePath:process.env.DAYMARK_CHROMIUM||undefined,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
  const context=await browser.newContext({viewport:{width:390,height:844},permissions:['microphone'],serviceWorkers:'block'});
  const page=await context.newPage();page.setDefaultTimeout(8000);
  // Replace only the identity presented to the offline test Worker. No real account or provider access.
  await page.route('**/src/voice.js',async route=>{
    const original=await route.fetch();
    await route.fulfill({response:original,body:(await original.text()).replace("import { account } from './cloud.js';","const account=()=>({getIdToken:async()=>'fixture'});")});
  });
  let reply, status=200, calls=0;
  await page.route('**/voice?*',async route=>{
    assert.ok(route.request().postDataBuffer().length>0);
    assert.equal(route.request().headers().authorization,'Bearer fixture');calls++;
    await route.fulfill({status,json:reply});
  });
  const click=(scope,name)=>scope.getByRole('button',{name,exact:true}).click();
  const sheet=page.locator('#voice-sheet'), toast=page.locator('#toast');
  const workspace=()=>page.evaluate(async()=>(await import('./src/store.js')).snapshot());
  const connect=()=>page.evaluate(()=>document.querySelector('meta[name="daymark-pip-endpoint"]').content=location.origin+'/preview');
  async function record(first=false){
    await click(page,'Speak');if(first)await click(sheet,'Allow and record');
    await sheet.getByRole('heading',{name:'Listening'}).waitFor();
    // Wait for an audio chunk from the actual browser recorder.
    await page.waitForTimeout(1100);await click(sheet,'Finish');
  }
  await page.goto(origin);await click(page,'Skip for now');await connect();
  const day=await page.evaluate(async()=>(await import('./src/domain.js')).dayKey());
  const proposal={intent:'create',title:'Read the book',date:day,time:'',priority:true,question:''};
  reply={mode:'task',transcript:'Log reading as my priority today.',proposal};
  await record(true);await sheet.waitFor({state:'hidden'});
  assert.equal((await workspace()).tasks.filter(x=>x.priority).length,1);
  reply={...reply,proposal:{...proposal,title:'Call Priya'}};
  await record();await sheet.getByRole('heading',{name:'Change daily priority?'}).waitFor();await click(sheet,'Set priority');
  await sheet.waitFor({state:'hidden'});assert.equal((await workspace()).tasks.find(x=>x.priority).title,'Call Priya');
  await click(toast,'Undo');await toast.getByText('Voice capture undone.').waitFor();assert.equal((await workspace()).tasks.find(x=>x.priority).title,'Read the book');
  await page.locator('.phone-tabs a[href="#Journal"]').click();
  reply={mode:'journal',transcript:'Tomorrow I will read a chapter.'};
  await record();await sheet.getByLabel('Your entry').fill('Tomorrow I will read a second chapter.');
  assert.equal((await workspace()).notes.length,0);
  await click(sheet,'Save entry');await sheet.waitFor({state:'hidden'});
  await page.reload();await page.getByText('Tomorrow I will read a second chapter.',{exact:true}).first().waitFor();
  assert.equal((await workspace()).tasks.length,1);await connect();
  const before=calls;await click(page,'Speak');await click(sheet,'Cancel');assert.equal(calls,before);
  await page.locator('.phone-tabs a[href="#Today"]').click();
  status=429;await record();await sheet.getByText(/free voice limit/).waitFor();
  await sheet.getByLabel('Task',{exact:true}).fill('Continue offline');await click(sheet,'Save task');await sheet.waitFor({state:'hidden'});
  assert.equal((await workspace()).tasks.length,2);
  console.log('PASS browser recording, consent, immediate save, priority conflict, Undo, journal review and reload, cancellation and quota fallback.');
 }finally{await browser?.close();server.kill();}
})().catch(err=>{console.error(err);process.exitCode=1;});
