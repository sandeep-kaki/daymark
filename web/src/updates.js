export async function installUpdates() {
  if (!('serviceWorker' in navigator)) return;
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
  observe(registration.installing);
  ready();
}
