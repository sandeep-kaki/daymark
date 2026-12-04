const { chromium }=require('playwright');
const { AxeBuilder }=require('@axe-core/playwright');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const path=require('node:path');
const fs=require('node:fs/promises');
const root=path.join(__dirname,'..');
const fixtures=path.join(__dirname,'fixtures','screens');

// On a blank backdrop an opaque dock can pass every ordinary screenshot check.
async function checkDarkDockBackdrop(page) {
  await page.locator('.phone-track a[href="#Plan"]').click();
  const library = page.locator('details[data-module="Task library"]');
  await library.locator('summary').click();
  const track = page.locator('.phone-track');
  const bounds = await track.boundingBox();
  await library.locator('button').first().evaluate((button, center) => {
    const row = button.getBoundingClientRect();
    window.scrollBy(0, row.top + row.height / 2 - center);
  }, bounds.y + bounds.height / 2);
  const shown = await track.screenshot();
  await library.evaluate(el => { el.style.visibility = 'hidden'; });
  const hidden = await track.screenshot();
  await library.evaluate(el => { el.style.visibility = ''; });
  const changed = await page.evaluate(async images => {
    async function pixels(base64) {
      const image = new Image();
      image.src = 'data:image/png;base64,' + base64;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, image.width, image.height);
    }
    const [a, b] = await Promise.all(images.map(pixels));
    // The first two library buttons cross Today and the selected Plan lens.
    return [0, 1].map(tab => {
      let count = 0;
      for (let y = 10; y < a.height - 10; y++) {
        for (let x = Math.ceil(tab * a.width / 3) + 10; x < (tab + 1) * a.width / 3 - 10; x++) {
          const i = 4 * (y * a.width + x);
          if (Math.abs(a.data[i] - b.data[i]) >= 8) count++;
        }
      }
      return count;
    });
  }, [shown, hidden].map(buffer => buffer.toString('base64')));
  assert(changed.every(count => count >= 16), 'Scrolling content should show through the dark dock and selected tab: ' + changed);
}
(async()=>{
 const server=spawn(process.execPath,['scripts/serve.mjs'],{cwd:root,env:{...process.env,PORT:'4203',DAYMARK_SERVE_DIST:'1'},windowsHide:true});let browser;
 try{
 await once(server.stdout,'data');
 browser=await chromium.launch({executablePath:process.env.DAYMARK_CHROMIUM||undefined,headless:true});
 const context=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce',timezoneId:'UTC',locale:'en-US'});
 const p=await context.newPage();await p.clock.setFixedTime(new Date('2026-11-25T09:00:00Z'));
 await p.goto('http://127.0.0.1:4203/');await p.getByRole('button',{name:'Skip for now'}).click();
 const visualChanges=[];
 for(const theme of ['light','dark']){
   await p.emulateMedia({colorScheme:theme});await p.waitForFunction(theme=>document.documentElement.style.colorScheme===theme,theme);
   for(const screen of ['Today','Plan','Goals','Journal','Review']){
     const primary=({Goals:'Plan',Review:'Journal'})[screen]||screen;await p.locator('.phone-tabs a[href="#'+primary+'"]').click();if(screen!==primary)await p.locator('.section-switch a[href="#'+screen+'"]').click();await p.locator('.current-page').filter({hasText:screen}).waitFor({state:'attached'});
     await p.evaluate(async()=>{await document.fonts.ready;document.activeElement.blur();window.scrollTo(0,0);});
     const findings=await new AxeBuilder({page:p}).withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();
     assert.deepEqual(findings.violations.map(v=>[v.id,v.nodes.map(n=>n.target)]),[],screen+' '+theme+' accessibility');
     const actual=await p.screenshot({animations:'disabled'}),file=path.join(fixtures,theme+'-'+screen+'.png');
     if(process.env.DAYMARK_SCREENSHOTS){await fs.mkdir(process.env.DAYMARK_SCREENSHOTS,{recursive:true});await fs.writeFile(path.join(process.env.DAYMARK_SCREENSHOTS,theme+'-'+screen+'.png'),actual);}
     if(process.env.DAYMARK_UPDATE_SCREENS==='1'){await fs.mkdir(fixtures,{recursive:true});await fs.writeFile(file,actual);continue;}
     const baseline=await fs.readFile(file);
     const diff=await p.evaluate(async([a,b])=>{
       async function sample(data){const image=new Image();image.src='data:image/png;base64,'+data;await image.decode();const canvas=document.createElement('canvas');canvas.width=78;canvas.height=169;const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0,78,169);return ctx.getImageData(0,0,78,169).data;}
       const [left,right]=await Promise.all([a,b].map(sample));let changed=0;
       for(let i=0;i<left.length;i+=4)if(Math.max(...[0,1,2].map(k=>Math.abs(left[i+k]-right[i+k])))>28)changed++;
       return changed/(left.length/4);
     },[baseline.toString('base64'),actual.toString('base64')]);
     if(diff>=0.045)visualChanges.push(screen+' '+theme+' '+(diff*100).toFixed(1)+'%');
   }
 }
 await checkDarkDockBackdrop(p);
 await p.getByRole('button',{name:'Settings',exact:true}).click();
 for(const theme of ['Light','Dark']){
  await p.getByRole('radio',{name:theme,exact:true}).check();
  for(const palette of ['Garnet','Oat & Moss','Mist & Indigo','Apricot & Clay']){
    await p.getByRole('radio',{name:palette,exact:true}).check();
    const ratios=await p.evaluate(()=>{
      const css=getComputedStyle(document.documentElement);
      function luminance(role){const hex=css.getPropertyValue('--'+role).trim();const rgb=hex.slice(1).match(/../g).map(x=>parseInt(x,16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;}
      return [['ink','bg'],['dim','paper'],['brand','tint'],['on-brand','brand']].map(([a,b])=>{const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);});
    });
    assert(ratios.every(v=>v>=4.5),palette+' '+theme+' contrast '+ratios.join(', '));
  }
 }
 console.log('Passed automated accessibility checks for all destinations and palettes.');
 assert.equal(visualChanges.length,0,'Changes against reference screenshots: '+visualChanges.join(', '));
 console.log('PASS five destinations in both modes, mobile screenshots and WCAG A/AA automated checks.');
 }finally{await browser?.close();server.kill();}
})().catch(err=>{console.error(err);process.exitCode=1;});
