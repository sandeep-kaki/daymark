const http=require('node:http');
const path=require('node:path');
const fs=require('node:fs/promises');
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {AxeBuilder}=require('@axe-core/playwright');
const root=path.resolve(__dirname,'../dist');
(async()=>{
 let release=1;
 const mime={'.js':'text/javascript','.css':'text/css','.webmanifest':'application/manifest+json','.json':'application/json','.html':'text/html','.svg':'image/svg+xml','.png':'image/png','.ttf':'font/ttf'};
 const server=http.createServer(async(req,res)=>{
   const url=new URL(req.url,'http://localhost');const file=path.resolve(root,'.'+(url.pathname==='/'?'/index.html':url.pathname));
   if(!file.startsWith(root+path.sep)){res.writeHead(403);res.end();return;}
   try{let body=await fs.readFile(file);if(url.pathname==='/sw.js')body=body.toString().replace('const cacheName=scopePrefix+','const cacheName=scopePrefix+"fixture-'+release+'-"+');
     res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'});res.end(body);
   }catch{res.writeHead(404);res.end();}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let browser;
 try{
   browser=await chromium.launch({executablePath:process.env.DAYMARK_CHROMIUM||undefined,headless:true});
   const context=await browser.newContext();const p=await context.newPage();
   await p.goto('http://127.0.0.1:'+server.address().port+'/');await p.getByRole('button',{name:'Skip for now'}).click();
   await p.waitForFunction(()=>!!navigator.serviceWorker.controller);
   const cached=()=>p.evaluate(async()=>{const cache=await caches.open((await caches.keys()).find(k=>k.startsWith('daymark-shell')));return (await cache.keys()).map(k=>new URL(k.url).pathname);});
   assert(!(await cached()).includes('/vendor/firebase.js'));
   await p.getByLabel('New task for this day').fill('Keep this draft');
   release=2;await p.evaluate(async()=>(await navigator.serviceWorker.ready).update());
   await p.getByRole('button',{name:'Reload Daymark'}).waitFor();assert.equal(await p.getByLabel('New task for this day').inputValue(),'Keep this draft');
   assert(await p.evaluate(async()=>!!(await navigator.serviceWorker.ready).waiting));
   await Promise.all([p.waitForEvent('domcontentloaded'),p.getByRole('button',{name:'Reload Daymark'}).click()]);
   await p.getByLabel('New task for this day').waitFor();assert.equal(await p.getByLabel('New task for this day').inputValue(),'Keep this draft');
   console.log('PASS local-only install skips Firebase; a waiting update activates only after confirmation and preserves a typed draft.');
   const input=p.getByLabel('New task for this day');
   await input.fill('Sketch the first page');await input.press('Enter');
   await p.getByRole('button',{name:'Start',exact:true}).click();
   await p.getByRole('button',{name:'Open focus timer',exact:true}).click();
   const room=p.locator('#focus-room');
   await room.waitFor();const id=await p.evaluate(async()=>(await import('./src/store.js')).snapshot().focus.id);
   const start=await p.evaluate(async()=>(await import('./src/store.js')).snapshot().focus.resumedAt);
   await room.getByRole('button',{name:'End chime'}).click();
   assert.equal(await room.getByRole('button',{name:'End chime'}).getAttribute('aria-pressed'),'true');
   await p.clock.setFixedTime(new Date(start+7*60000));
   await room.getByText('18:00',{exact:true}).waitFor();
   await room.getByText('7 of 25 minutes').waitFor();
   await p.setViewportSize({width:390,height:844});
   assert(await room.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
   for(const colorScheme of ['dark','light']){
     await p.emulateMedia({colorScheme});
     const audit=await new AxeBuilder({page:p}).include('#focus-room').withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();
     assert.deepEqual(audit.violations.map(v=>v.id),[],colorScheme+' focus room accessibility');
   }
   assert(await room.locator('.focus-ring').isVisible());
   assert(await room.getByRole('button',{name:'Pause',exact:true}).isVisible());
   if(process.env.DAYMARK_FOCUS_PREVIEW)await p.screenshot({path:process.env.DAYMARK_FOCUS_PREVIEW,animations:'disabled'});
   await p.evaluate(id=>navigator.serviceWorker.dispatchEvent(new MessageEvent('message',{
     data:{kind:'daymark-open-focus',id},
   })),id);
   await p.keyboard.press('Escape');await room.waitFor({state:'hidden'});
   await context.setOffline(true);
   await p.goto('http://127.0.0.1:'+server.address().port+'/?focus='+encodeURIComponent(id));
   await room.waitFor();assert.equal(await room.locator('#focus-task').textContent(),'Sketch the first page');
   assert(!new URL(p.url()).searchParams.has('focus'));
   await p.emulateMedia({reducedMotion:'reduce'});assert.equal(await room.evaluate(el=>el.getAnimations({subtree:true}).length),0);
   await p.clock.setFixedTime(new Date(start+25*60000));
   await room.getByText('Target reached',{exact:true}).waitFor();
   await room.getByText('25 of 25 minutes').waitFor();
   await room.getByRole('button',{name:'+5 min'}).click();await room.getByText('5:00',{exact:true}).waitFor();
   await room.getByRole('button',{name:'Finish session'}).click();
   await p.locator('#focus-island').waitFor({state:'hidden'});
   const sessions=await p.evaluate(async()=>(await import(document.querySelector('script[type=module]').src)).snapshot().sessions);
   assert.equal(sessions.at(-1).minutes,25);
   console.log('PASS offline notification deep link, elapsed progress, reduced motion, expiry, extension and saved focus minutes.');
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
})().catch(err=>{console.error(err);process.exitCode=1;});
