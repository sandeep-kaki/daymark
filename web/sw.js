self.addEventListener('message',event=>{if(event.data==='activate-update')event.waitUntil(self.skipWaiting());});
self.addEventListener('notificationclick', event => {
  const data = event.notification.data;
  if (data?.kind !== 'daymark-focus' || typeof data.id !== 'string') return;
  event.waitUntil((async () => {
    const scope = self.registration.scope;
    const windows = (await self.clients.matchAll({ type: 'window' })).filter(client => client.url.startsWith(scope));
    const matches = await Promise.all(windows.map(client => new Promise(resolve => {
      const channel = new MessageChannel();
      const finish = value => { clearTimeout(timeout); channel.port1.close(); resolve(value); };
      const timeout = setTimeout(() => finish(false), 450);
      channel.port1.onmessage = event => finish(event.data === true);
      try { client.postMessage({ kind: 'daymark-locate-focus', id: data.id }, [channel.port2]); }
      catch { finish(false); }
    })));
    const target = windows[matches.indexOf(true)];
    if (target) {
      try {
        await target.focus();
        target.postMessage({ kind: 'daymark-open-focus', id: data.id });
        return;
      } catch { /* A window can close between lookup and activation. */ }
    }
    const url = new URL('./', scope);
    url.searchParams.set('focus', data.id);
    await self.clients.openWindow(url.href);
  })());
});
const scopePrefix='daymark-shell-'+encodeURIComponent(self.registration.scope)+'-';
const cacheName=scopePrefix+'v2.0.0';
const assets=['./','./index.html','./styles.css','./manifest.webmanifest','./icon.svg','./appearance.css','./glass.css','./src/voice.js','./src/appearance.js','./src/pip.js','./src/pip-model.js','./src/pip-assistant.js','./src/plan-calendar.js','./src/planning.js','./src/reminders.js','./src/navigation.js','./src/glass-optics.js','./src/settings.js','./src/guide.js','./src/forms.js','./src/updates.js','./src/focus-clock.js','./src/focus-notifications.js','./src/calendar-overlay.js','./icon-180.png','./icon-192.png','./pip-notification.png','./icon-512.png','./icon-maskable.png','./fonts/dm-sans.ttf','./src/app.js','./src/recovery.js','./src/domain.js','./src/store.js','./src/ui.js','./src/views.js','./src/cloud.js','./src/sync-model.js','./firebase-config.json'];
self.addEventListener('install',event=>event.waitUntil((async()=>{const cache=await caches.open(cacheName);await cache.addAll(assets.map(path=>new Request(new URL(path,self.registration.scope),{cache:'reload'})));})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{for(const key of await caches.keys())if(key.startsWith('daymark-shell-') && key.startsWith(scopePrefix)&&key!==cacheName)await caches.delete(key);await self.clients.claim();})()));
self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET'||new URL(event.request.url).origin!==location.origin)return;
  event.respondWith((async()=>{
    const cache=await caches.open(cacheName);
    if(event.request.url===new URL('firebase-config.json',self.registration.scope).href){
      try{
        const response=await fetch(event.request,{cache:'no-cache'});
        if(response.ok){await cache.put(event.request,response.clone());return response;}
      }catch{/* Use the installed configuration offline. */}
    }
    if(event.request.url===new URL('vendor/firebase.js',self.registration.scope).href){
      const saved=await cache.match(event.request);if(saved)return saved;
      const response=await fetch(event.request);if(response.ok)await cache.put(event.request,response.clone());return response;
    }
    return await cache.match(event.request.mode==='navigate'?'./index.html':event.request)||fetch(event.request);
  })());
});
