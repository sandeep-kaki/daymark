export async function installUpdates() {
  if (!('serviceWorker' in navigator) || document.querySelector('meta[name="daymark-preview"]'))
    return;
  const registration = await navigator.serviceWorker.register('./sw.js', {
    updateViaCache: 'none',
  });
  const notice = document.querySelector('#app-update');
  function ready() {
    if (!registration.waiting || !navigator.serviceWorker.controller) return;
    notice.hidden = false;
    notice.querySelector('button').onclick = () => {
      navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), {
        once: true,
      });
      registration.waiting?.postMessage('activate-update');
    };
  }
  function observe(worker) {
    worker?.addEventListener('statechange', ready);
  }
  registration.addEventListener('updatefound', () => observe(registration.installing));
  let lastCheck = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastCheck >= 60_000) {
      lastCheck = Date.now();
      registration.update().catch(() => {});
    }
  });
  observe(registration.installing);
  ready();
}
