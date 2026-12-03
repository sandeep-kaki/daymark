import { draftPrefix } from './store.js';

// Opt-in belongs to this session on this device. A new session starts quietly.
const preferenceKey = () => draftPrefix() + 'focus-notification';
const tagFor = (id) => 'daymark-focus-' + id;
let signature = '';
let pending = Promise.resolve();
let feedback = '';

function supported() {
  return (
    'Notification' in window &&
    'serviceWorker' in navigator &&
    typeof window.ServiceWorkerRegistration?.prototype.showNotification === 'function'
  );
}

function queue(operation) {
  pending = pending.then(operation).catch(() => {
    feedback = 'Daymark could not update this notification. You can still use the timer here.';
  });
}

function remove(id) {
  queue(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    for (const note of (await reg?.getNotifications({ tag: tagFor(id) })) || []) note.close();
  });
}

export async function toggleFocusNotification(focus) {
  if (!focus || !supported()) return;
  const key = preferenceKey();
  feedback = '';
  if (localStorage.getItem(key) === focus.id) {
    localStorage.removeItem(key);
    signature = '';
    remove(focus.id);
    return;
  }
  const permission =
    Notification.permission === 'default'
      ? await Notification.requestPermission()
      : Notification.permission;
  if (permission !== 'granted') {
    feedback =
      permission === 'denied'
        ? 'Notifications are blocked in this browser’s site settings.'
        : 'You can enable notifications later during this session.';
    return;
  }
  if (await navigator.serviceWorker.getRegistration()) {
    localStorage.setItem(key, focus.id);
    signature = '';
    feedback =
      'Your device controls lock-screen visibility. Updates can pause while Daymark sleeps.';
  } else feedback = 'Offline support is starting. Try enabling the notification again in a moment.';
}

export function updateFocusNotification(focus, elapsed, target, hasPip) {
  const control = document.querySelector('[data-action="focus-notify"]');
  if (!supported()) {
    control.hidden = true;
    if (focus) {
      const message = document.querySelector('[data-focus-feedback]');
      if (!message.textContent)
        message.textContent = 'This browser supports the in-app timer only.';
    }
    return;
  }
  const key = preferenceKey();
  const id = localStorage.getItem(key);
  if (id && (id !== focus?.id || Notification.permission !== 'granted')) {
    localStorage.removeItem(key);
    remove(id);
    signature = '';
    feedback = '';
  }
  if (!focus) return;
  const enabled = localStorage.getItem(key) === focus.id;
  control.textContent = enabled ? 'Hide timer notification' : 'Show timer notification';
  control.setAttribute('aria-pressed', String(enabled));
  const message = document.querySelector('[data-focus-feedback]');
  if (message.textContent !== feedback) message.textContent = feedback;
  if (!enabled) return;
  const minutes = Math.min(target, Math.floor(elapsed / 60000));
  const done = elapsed >= target * 60000;
  const next = [id, minutes, target, focus.running, focus.resumedAt, hasPip].join('/');
  if (signature === next) return;
  signature = next;
  const blocks = Math.floor((minutes / target) * 10);
  const status = done
    ? 'Focus target reached'
    : focus.running
      ? 'Focus in progress'
      : 'Focus paused';
  const end = new Date(focus.resumedAt + target * 60000 - focus.elapsedMs);
  const detail =
    focus.running && !done
      ? ' · Target ' + end.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
      : '';
  queue(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg?.active || localStorage.getItem(key) !== id) {
      if (!reg?.active && signature === next) signature = '';
      return;
    }
    await reg.showNotification((hasPip ? '🐇 ' : '') + status, {
      body:
        '▰'.repeat(blocks) +
        '▱'.repeat(10 - blocks) +
        '\n' +
        minutes +
        ' of ' +
        target +
        ' min' +
        detail,
      tag: tagFor(id),
      icon: new URL(hasPip ? 'pip-notification.png' : 'icon-192.png', reg.scope).href,
      silent: true,
      data: { kind: 'daymark-focus', id },
    });
  });
}
