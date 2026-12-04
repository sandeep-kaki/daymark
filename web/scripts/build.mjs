import {build} from 'esbuild';
import {cp,mkdir,readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
process.chdir(root);
await mkdir('vendor',{recursive:true});
await build({entryPoints:['cloud/firebase-entry.js'],outfile:'vendor/firebase.js',bundle:true,format:'esm',minify:true,legalComments:'inline',target:'es2022'});
const files=['index.html','styles.css','icon.svg','appearance.css','glass.css','src/voice.js','src/appearance.js','src/pip.js','src/pip-model.js','src/pip-assistant.js','src/plan-calendar.js','src/planning.js','src/reminders.js','src/navigation.js','src/glass-optics.js','src/settings.js','src/guide.js','src/forms.js','src/updates.js','src/focus-clock.js','src/focus-notifications.js','src/calendar-overlay.js','icon-180.png','icon-192.png','pip-notification.png','icon-512.png','icon-maskable.png','fonts/dm-sans.ttf','fonts/OFL.txt','manifest.webmanifest','src/app.js','src/cloud.js','src/recovery.js','src/domain.js','src/store.js','src/views.js','src/ui.js','src/sync-model.js','vendor/firebase.js'];
const preview=process.argv.includes('--expo-preview');
const output=new URL(preview?'../../expo-preview/dist/':'../dist/',import.meta.url);
await mkdir(output,{recursive:true});
for(const f of files){const dest=new URL(f,output);await mkdir(new URL('./',dest),{recursive:true});await cp(f,dest);}
const config=JSON.parse(process.env.DAYMARK_FIREBASE_CONFIG||await readFile('firebase-config.json','utf8'));
if(process.env.REQUIRE_CLOUD==='1'||Object.keys(config).length){
  for(const key of ['apiKey','authDomain','projectId','appId'])if(typeof config[key]!=='string'||!config[key].trim())throw Error('Missing public Firebase setting: '+key);
  for(const key of Object.keys(config))if(!['apiKey','authDomain','projectId','appId','messagingSenderId','storageBucket','measurementId','databaseURL'].includes(key))throw Error('Only public Firebase web configuration is accepted.');
}
await writeFile(new URL('firebase-config.json',output),JSON.stringify(config));
const hash=createHash('sha256').update(JSON.stringify(config));
if(process.env.DAYMARK_PIP_ENDPOINT){
  const endpoint=new URL(process.env.DAYMARK_PIP_ENDPOINT);
  if(endpoint.protocol!=='https:'||endpoint.username||endpoint.password||endpoint.search||endpoint.hash||endpoint.pathname!=='/preview')throw Error('Use the public HTTPS Worker URL ending in /preview.');
  const index=new URL('index.html',output);
  await writeFile(index,(await readFile(index,'utf8')).replace('name="daymark-pip-endpoint" content=""','name="daymark-pip-endpoint" content="'+endpoint.href+'"'));
  hash.update(endpoint.href);
}
const bundle=await build({stdin:{contents:"import './src/app.js';export {snapshot,dispatch} from './src/store.js';export {account} from './src/cloud.js';",resolveDir:root},bundle:true,write:false,format:'esm',target:'es2022',external:['../vendor/firebase.js'],minify:true});
const js=bundle.outputFiles[0].contents,entry='daymark-'+createHash('sha256').update(js).digest('hex').slice(0,16)+'.js';
await writeFile(new URL('src/'+entry,output),js);
for(const [file,exports] of [['store','snapshot,dispatch'],['cloud','account']])await writeFile(new URL('src/'+file+'.js',output),'export {'+exports+"} from './"+entry+"';");
let html=(await readFile(new URL('index.html',output),'utf8')).replace('./src/app.js','./src/'+entry);
if(preview)html=html.replace('<head>','<head><meta name="daymark-preview" content="expo">');
if(process.env.DAYMARK_CALENDAR_ENABLED==='1')html=html.replace('name="daymark-calendar" content="disabled"','name="daymark-calendar" content="enabled"');
const appCheck=process.env.DAYMARK_APP_CHECK_SITE_KEY||'';
if(appCheck&&!/^[A-Za-z0-9_-]+$/.test(appCheck))throw Error('Invalid App Check public site key.');
html=html.replace('name="daymark-app-check" content=""','name="daymark-app-check" content="'+appCheck+'"');
const proxy=process.env.DAYMARK_PIP_ENDPOINT?new URL(process.env.DAYMARK_PIP_ENDPOINT).origin:'';
const csp=["default-src 'self'","script-src 'self' https://apis.google.com"+(appCheck?' https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/':''),"style-src 'self' 'unsafe-inline'","connect-src 'self' https://*.googleapis.com https://*.firebaseapp.com "+proxy+(appCheck?' https://www.google.com/recaptcha/':''),"frame-src 'self' https://*.firebaseapp.com https://accounts.google.com https://www.google.com","img-src 'self' data: https://www.gstatic.com","font-src 'self'","object-src 'none'","base-uri 'self'","form-action 'self'"].join('; ');
html=html.replace('<meta charset="UTF-8">','<meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="'+csp+'">');
await writeFile(new URL('index.html',output),html);
hash.update(html);hash.update(js);
for(const f of [...files,'sw.js'])hash.update(await readFile(f));
const sw=(await readFile('sw.js','utf8')).replace("'v2.0.0'",JSON.stringify(hash.digest('hex').slice(0,20))).replace(/'\.\/src\/[^']+\.js',?/g,'').replace("const assets=[","const assets=['./src/"+entry+"',");
await writeFile(new URL('sw.js',output),sw);
if(preview)await writeFile(new URL('revision.json',output),JSON.stringify({revision:createHash('sha256').update(sw).digest('hex').slice(0,16)}));
console.log('Built static site in '+(preview?'expo-preview/dist':'web/dist')+' ('+(config.projectId?'Google sync enabled':'local-only')+').');
