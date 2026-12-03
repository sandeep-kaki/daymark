import { snapshot, subscribe, readCheckpoint, checkpoint, deviceWorkspace } from './store.js';
import {
  baseline,
  contents,
  withDeviceState,
  equivalent,
  reconcile,
  SyncConflict,
  encodeParts,
  decodeParts,
} from './sync-model.js';

const modeKey = 'daymark-sync-account';
let config = {},
  sdk,
  auth,
  db,
  active = null,
  copyOnFirstUse = false;
let timer,
  running = false,
  again = false,
  retry = 2000,
  unsubscribe,
  removeStoreListener;
let status = 'Saved on this device',
  conflict = null,
  override = null;
const eventName = 'daymark-sync-status';
export const account = () => active;
export const configured = () =>
  !!(config.apiKey && config.authDomain && config.projectId && config.appId);
export const syncStatus = () => status;
export const hasConflict = () => !!conflict;
export const conflictRecord = () => conflict?.label || '';
function setStatus(value) {
  if (status !== value) {
    status = value;
    window.dispatchEvent(new Event(eventName));
  }
}
function schedule(delay = 350) {
  clearTimeout(timer);
  timer = setTimeout(sync, delay);
}
let sdkPromise,
  redirectNeeded = false,
  cloudStartupMessage = '';
export const startupMessage = () => cloudStartupMessage;
export const needsRedirect = () => redirectNeeded;
export const rememberedAccount = () =>
  localStorage.getItem(modeKey) || sessionStorage.getItem('daymark-redirect');
export function cachedAccountKey() {
  const uid = localStorage.getItem(modeKey),
    project = localStorage.getItem('daymark-last-project');
  return uid && project && !sessionStorage.getItem('daymark-redirect') ? project + ':' + uid : null;
}
export function preloadAccount() {
  if (!configured()) return Promise.resolve();
  return (sdkPromise ??= import('../vendor/firebase.js')
    .then((module) => {
      const app = module.initializeApp(config);
      const key = document.querySelector('meta[name="daymark-app-check"]')?.content;
      if (key)
        module.initializeAppCheck(app, {
          provider: new module.ReCaptchaEnterpriseProvider(key),
          isTokenAutoRefreshEnabled: true,
        });
      auth = module.getAuth(app);
      db = module.getFirestore(app);
      sdk = module;
    })
    .catch((err) => {
      sdkPromise = undefined;
      throw err;
    }));
}
const provider = () => {
  const p = new sdk.GoogleAuthProvider();
  p.setCustomParameters({ prompt: 'select_account' });
  return p;
};
function remember(user, copy) {
  if (copy) sessionStorage.setItem('daymark-seed-account', user.uid);
  else sessionStorage.removeItem('daymark-seed-account');
  localStorage.setItem(modeKey, user.uid);
}
export async function initializeAccount() {
  let chosen = localStorage.getItem(modeKey);
  window.addEventListener('storage', (event) => {
    if (event.key === modeKey) location.reload();
  });
  try {
    const response = await fetch(new URL('../firebase-config.json', import.meta.url));
    if (response.ok) config = await response.json();
    window.dispatchEvent(new Event(eventName));
    if (!rememberedAccount()) return null;
    if (!configured()) throw Error();
    await preloadAccount();
    if (sessionStorage.getItem('daymark-redirect')) {
      const copy = sessionStorage.getItem('daymark-redirect') === 'copy',
        result = await sdk.getRedirectResult(auth);
      sessionStorage.removeItem('daymark-redirect');
      if (result?.user) {
        remember(result.user, copy);
        chosen = result.user.uid;
      } else
        cloudStartupMessage = 'Google sign-in did not finish. Open Account to retry with a pop-up.';
    }
    await auth.authStateReady();
    if (!chosen || chosen !== auth.currentUser?.uid) {
      localStorage.removeItem(modeKey);
      return null;
    }
  } catch {
    cloudStartupMessage =
      'Google sync is unavailable. Your device-only workspace is open. Reload to retry your account.';
    return null;
  }
  active = auth.currentUser;
  copyOnFirstUse = sessionStorage.getItem('daymark-seed-account') === active.uid;
  sdk.onAuthStateChanged(auth, (user) => {
    if (user?.uid !== active?.uid) location.reload();
  });
  localStorage.setItem('daymark-last-project', config.projectId);
  return config.projectId + ':' + active.uid;
}
export async function connect(copy) {
  if (!configured()) throw Error('Google sign-in is awaiting Firebase setup.');
  if (!sdk) {
    await preloadAccount();
    throw Error('Google sign-in is ready. Select Sign in with Google again.');
  }
  let result;
  try {
    result = await sdk.signInWithPopup(auth, provider());
  } catch (err) {
    if (
      err.code === 'auth/popup-blocked' ||
      err.code === 'auth/operation-not-supported-in-this-environment'
    ) {
      redirectNeeded = true;
      throw Error(
        'The browser blocked the Google window. Allow pop-ups here or continue in this tab.',
      );
    }
    throw err;
  }
  remember(result.user, copy);
  location.reload();
  return 'workspace-switch';
}
export async function redirectConnect(copy) {
  if (!sdk) throw Error('Open Account to prepare Google sign-in.');
  sessionStorage.setItem('daymark-redirect', copy ? 'copy' : 'empty');
  try {
    await sdk.signInWithRedirect(auth, provider());
  } catch (err) {
    sessionStorage.removeItem('daymark-redirect');
    throw err;
  }
}
let calendarGrant;
export async function calendarToken() {
  if (!active || !sdk) throw Error('Sign into Daymark with Google in Account first.');
  if (calendarGrant?.uid === active.uid && calendarGrant.until > Date.now())
    return calendarGrant.token;
  const calendarProvider = new sdk.GoogleAuthProvider();
  calendarProvider.addScope('https://www.googleapis.com/auth/calendar.events.readonly');
  calendarProvider.setCustomParameters({ login_hint: active.email, prompt: 'consent' });
  const result = await sdk.reauthenticateWithPopup(active, calendarProvider);
  const token = sdk.GoogleAuthProvider.credentialFromResult(result)?.accessToken;
  if (!token || result.user.uid !== active.uid) throw Error('Calendar permission was not granted.');
  calendarGrant = { token, uid: active.uid, until: Date.now() + 45 * 60 * 1000 };
  return token;
}
export async function disconnect() {
  clearTimeout(timer);
  unsubscribe?.();
  removeStoreListener?.();
  await sdk.signOut(auth);
  localStorage.removeItem(modeKey);
  sessionStorage.removeItem('daymark-seed-account');
  location.reload();
  return 'workspace-switch';
}
const head = () => sdk.doc(db, 'users', active.uid, 'daymark', 'workspace');
const piece = (i) => sdk.doc(head(), 'parts', String(i));
function header(snap) {
  if (!snap.exists()) return { generation: null, count: 0 };
  const h = snap.data();
  if (
    h.version !== 1 ||
    typeof h.generation !== 'string' ||
    !Number.isInteger(h.count) ||
    h.count < 1 ||
    h.count > 80
  )
    throw Error('Unrecognized cloud workspace format. Sync paused.');
  return h;
}
export function startSync() {
  if (!active) return;
  setStatus('Checking saved workspace…');
  removeStoreListener = subscribe(() => {
    setStatus('Saved on device · syncing…');
    schedule();
  });
  unsubscribe = sdk.onSnapshot(
    head(),
    (snap) => {
      if (!snap.metadata.fromCache) schedule();
    },
    () => schedule(),
  );
  window.addEventListener('online', () => schedule(0));
  window.addEventListener('offline', () => setStatus('Offline · changes saved on this device'));
  window.addEventListener('focus', () => schedule(0));
  schedule(0);
}
async function sync() {
  if (!active || auth.currentUser?.uid !== active.uid) return;
  if (running) {
    again = true;
    return;
  }
  if (!navigator.onLine) {
    setStatus('Offline · changes saved on this device');
    return;
  }
  running = true;
  try {
    const expected = await readCheckpoint();
    const base = expected.meta?.base || baseline();
    const seed = copyOnFirstUse && !expected.meta ? await deviceWorkspace() : null;
    const result = await sdk.runTransaction(db, async (tx) => {
      const h = header(await tx.get(head()));
      const remote =
        h.generation === expected.meta?.generation
          ? base
          : h.count
            ? decodeParts(
                await Promise.all(
                  Array.from({ length: h.count }, async (_, i) => {
                    const snap = await tx.get(piece(i));
                    if (!snap.exists() || snap.data().generation !== h.generation)
                      throw Error('Cloud workspace is incomplete. Sync paused.');
                    return snap.data().text;
                  }),
                ),
              )
            : baseline();
      let next;
      try {
        if (
          override?.whole &&
          override.revision === expected.local.revision &&
          override.generation === h.generation
        )
          next = contents(override.whole === 'cloud' ? remote : expected.local);
        else {
          const local =
            seed && !h.count ? reconcile(baseline(), seed, expected.local) : expected.local;
          const choices =
            override?.revision === expected.local.revision && override.generation === h.generation
              ? override.choices
              : undefined;
          next = reconcile(base, local, remote, choices);
        }
      } catch (err) {
        if (err instanceof SyncConflict)
          conflict = {
            revision: expected.local.revision,
            generation: h.generation,
            record: err.record,
            label: err.label,
          };
        throw err;
      }
      if (h.count && equivalent(remote, next)) return { state: remote, generation: h.generation };
      const parts = encodeParts(next),
        generation = crypto.randomUUID();
      tx.set(head(), { version: 1, generation, count: parts.length });
      parts.forEach((text, i) => tx.set(piece(i), { generation, text }));
      for (let i = parts.length; i < h.count; i++) tx.delete(piece(i));
      return { state: next, generation, writes: 1 + Math.max(parts.length, h.count) };
    });
    if (result.writes) sessionStorage.setItem('daymark-sync-writes', String(result.writes));
    const changed = !equivalent(expected.local, result.state);
    if (
      !(await checkpoint(
        expected,
        withDeviceState(result.state, expected.local),
        result.generation,
        changed,
        !!override,
      ))
    ) {
      again = true;
      return;
    }
    copyOnFirstUse = false;
    sessionStorage.removeItem('daymark-seed-account');
    conflict = null;
    override = null;
    retry = 2000;
    setStatus('Synced with Google');
  } catch (err) {
    if (err instanceof SyncConflict) {
      setStatus('Sync paused · review conflicting changes in Account');
    } else if (err.code === 'permission-denied') {
      setStatus('Sync paused · check pilot invitation and Firebase permissions');
    } else if (!err.code && err.message?.includes('workspace')) {
      setStatus(err.message);
    } else {
      setStatus('Saved on device · waiting to sync');
      schedule(retry);
      retry = Math.min(60000, retry * 2);
    }
  } finally {
    running = false;
    if (again) {
      again = false;
      schedule();
    }
  }
}
export function resolveConflict(choice) {
  if (!conflict || snapshot().revision !== conflict.revision) {
    schedule(0);
    throw Error('The workspace changed. Review the latest sync status.');
  }
  const choices = new Map(
    override?.revision === conflict.revision && override.generation === conflict.generation
      ? override.choices
      : [],
  );
  if (conflict.record) choices.set(conflict.record, choice);
  override = { ...conflict, choices, whole: conflict.record ? '' : choice };
  schedule(0);
}
