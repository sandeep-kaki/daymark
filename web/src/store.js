import { emptyState, applyCommand, validateState, elapsedMs, dayKey, uid } from './domain.js';
const DB_NAME = 'daymark-web',
  STORE = 'workspace';
let database, current, channel;
let workspaceKey = 'main';
let damaged;
export const damagedWorkspace = () => damaged;
export async function recoverFromBackup(data) {
  validateState(data);
  await change((stored) => {
    if (JSON.stringify(stored) !== JSON.stringify(damaged))
      throw Error('The workspace changed. Reload before restoring.');
    return transferred(data, Number.isInteger(stored?.revision) ? stored.revision + 1 : 1);
  }, 'Before recovery');
}
export const draftPrefix = () =>
  workspaceKey === 'main' ? 'daymark-draft-' : 'daymark-account-draft:' + workspaceKey + ':';
const listeners = new Set();
export const snapshot = () => current;
export const subscribe = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
function notify(state) {
  if (current && state.revision < current.revision) return;
  current = state;
  listeners.forEach((fn) => fn(state));
}
// Stored separately so bookkeeping and running timers never become cloud records.
function writeDevice(tx, state) {
  const { focus, preferences, tasks } = state,
    { reminderDays, dismissedDay, ...sharedPrefs } = preferences;
  const delivery = tasks.filter((t) => t.deliveredKey).map((t) => [t.id, t.deliveredKey]);
  tx.objectStore('device').put({ focus, delivery, reminderDays, dismissedDay }, workspaceKey);
  tx.objectStore(STORE).put(
    {
      ...state,
      focus: null,
      preferences: sharedPrefs,
      tasks: tasks.map(({ deliveredKey, ...rest }) => rest),
    },
    workspaceKey,
  );
}
function hydrate(raw, device) {
  if (raw === undefined) return emptyState();
  if (!device || !raw || !Array.isArray(raw.tasks) || !raw.preferences) return raw;
  const keys = new Map(device.delivery || []);
  return {
    ...raw,
    focus: device.focus ?? null,
    preferences: {
      ...raw.preferences,
      ...(device.reminderDays !== undefined ? { reminderDays: device.reminderDays } : {}),
      ...(device.dismissedDay !== undefined ? { dismissedDay: device.dismissedDay } : {}),
    },
    tasks: raw.tasks.map((t) => (t && keys.has(t.id) ? { ...t, deliveredKey: keys.get(t.id) } : t)),
  };
}
function read(key = workspaceKey) {
  return new Promise((resolve, reject) => {
    const tx = database.transaction([STORE, 'device']),
      raw = tx.objectStore(STORE).get(key),
      device = tx.objectStore('device').get(key);
    tx.oncomplete = () => resolve(hydrate(raw.result, device.result));
    tx.onabort = () => reject(tx.error);
  });
}
// Paint a previously used workspace while Firebase checks the saved session.
// The preview never starts listeners or writes to IndexedDB.
export function cachedPreview(accountId) {
  return new Promise((resolve) => {
    const request = indexedDB.open(DB_NAME);
    request.onupgradeneeded = () => request.transaction.abort();
    request.onerror = () => resolve(null);
    request.onsuccess = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.close();
        resolve(null);
        return;
      }
      const tx = db.transaction(STORE),
        record = tx.objectStore(STORE).get('account:' + accountId);
      tx.oncomplete = () => {
        db.close();
        try {
          resolve(record.result ? validateState(record.result) : null);
        } catch {
          resolve(null);
        }
      };
      tx.onabort = () => {
        db.close();
        resolve(null);
      };
    };
  });
}
export async function openStore(accountId = null) {
  workspaceKey = accountId ? 'account:' + accountId : 'main';
  if (!globalThis.indexedDB)
    throw new Error(
      'This browser cannot save your workspace. Please use a browser with local storage enabled.',
    );
  database = await new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 3);
    req.onupgradeneeded = () => {
      for (const name of [STORE, 'history', 'device'])
        if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Close other Daymark tabs, then try again.'));
  });
  database.onversionchange = () => database.close();
  const raw = await read();
  try {
    current = validateState(raw);
  } catch (err) {
    damaged = raw;
    throw err;
  }
  // Fail visibly before accepting edits if the browser denies actual writes.
  await change((s) => s);
  if ('BroadcastChannel' in globalThis) {
    channel = new BroadcastChannel('daymark-updates:' + workspaceKey);
    channel.onmessage = () =>
      read()
        .then(notify)
        .catch(() => {});
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible')
      read()
        .then(notify)
        .catch(() => {});
  });
  return current;
}
function keepSnapshot(tx, state, reason) {
  const history = tx.objectStore('history'),
    key = workspaceKey,
    now = new Date(),
    day = dayKey(now);
  function save() {
    const req = history.get(key);
    req.onsuccess = () =>
      history.put(
        [{ id: uid(), day, at: now.toISOString(), reason, state }, ...(req.result || [])].slice(
          0,
          5,
        ),
        key,
      );
  }
  if (reason !== 'Daily') {
    save();
    return;
  }
  const marker = 'day:' + key,
    check = history.get(marker);
  check.onsuccess = () => {
    if (check.result !== day) {
      history.put(day, marker);
      save();
    }
  };
}
export async function snapshots() {
  return new Promise((resolve, reject) => {
    const req = database.transaction('history').objectStore('history').get(workspaceKey);
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}
function change(transform, reason = 'Daily') {
  return new Promise((resolve, reject) => {
    let next, failure, modified;
    const tx = database.transaction([STORE, 'history', 'device'], 'readwrite'),
      store = tx.objectStore(STORE),
      req = store.get(workspaceKey),
      device = tx.objectStore('device').get(workspaceKey);
    device.onsuccess = () => {
      try {
        const old = hydrate(req.result, device.result);
        next = transform(old);
        modified = next !== old;
        if (next !== old)
          keepSnapshot(tx, reason === 'Daily' && !old.revision ? next : old, reason);
        if (modified || !device.result) writeDevice(tx, next);
      } catch (error) {
        failure = error;
        tx.abort();
      }
    };
    tx.oncomplete = () => {
      if (modified) {
        notify(next);
        channel?.postMessage(next.revision);
      }
      resolve(next);
    };
    tx.onabort = () =>
      reject(
        failure ||
          tx.error ||
          new Error('Your change could not be saved. Your previous data is still intact.'),
      );
    tx.onerror = () => {
      failure = tx.error;
    };
  });
}
export const dispatch = (command) => change((s) => applyCommand(s, command));
let pipUndo;
export function canUndoPip(id) {
  return (
    pipUndo?.workspace === workspaceKey &&
    (id ? pipUndo.id === id : pipUndo.source === 'pip') &&
    current?.revision === pipUndo.revision &&
    current.commands?.at(-1) === pipUndo.id
  );
}
export async function savePipBatch(commands, expectedRevision, id, source = 'pip') {
  if (!commands.length || (source !== 'voice' && commands.length > 42))
    throw Error('Choose at least one change to save.');
  let before;
  const result = await change((state) => {
    if (state.commands?.includes(id)) return state;
    if (state.revision !== expectedRevision)
      throw Error('Your workspace changed. Return to your note and review a fresh preview.');
    before = state;
    const now = new Date();
    const next = commands.reduce((draft, command) => applyCommand(draft, command, now), state);
    const saved = {
      ...next,
      revision: state.revision + 1,
      commands: [...(state.commands || []).slice(-999), id],
    };
    return validateState(saved);
  });
  if (before) pipUndo = { workspace: workspaceKey, revision: result.revision, id, before, source };
  return result;
}
export async function undoPipBatch(id) {
  const saved = pipUndo;
  await change((state) => {
    if (
      !saved ||
      saved.workspace !== workspaceKey ||
      state.revision !== saved.revision ||
      state.commands?.at(-1) !== saved.id
    )
      throw Error('Your workspace has changed since this update.');
    return { ...saved.before, revision: state.revision + 1, commands: state.commands };
  });
  pipUndo = null;
}
export const deviceWorkspace = () => read('main');
export function readCheckpoint() {
  return new Promise((resolve, reject) => {
    const tx = database.transaction([STORE, 'device']),
      store = tx.objectStore(STORE),
      device = tx.objectStore('device').get(workspaceKey);
    const state = store.get(workspaceKey),
      meta = store.get('sync:' + workspaceKey);
    tx.oncomplete = () =>
      resolve({ local: hydrate(state.result, device.result), meta: meta.result || null });
    tx.onabort = () => reject(tx.error);
  });
}
export function checkpoint(expected, remote, generation, changed, resolving = false) {
  return new Promise((resolve, reject) => {
    const tx = database.transaction([STORE, 'history', 'device'], 'readwrite'),
      store = tx.objectStore(STORE);
    const state = store.get(workspaceKey),
      meta = store.get('sync:' + workspaceKey);
    let committed, updated;
    meta.onsuccess = () => {
      if (
        state.result?.revision !== expected.local.revision ||
        meta.result?.generation !== expected.meta?.generation
      )
        return;
      updated = changed ? { ...remote, revision: state.result.revision + 1 } : state.result;
      if (changed || resolving)
        keepSnapshot(tx, expected.local, resolving ? 'Before conflict resolution' : 'Daily');
      if (changed) writeDevice(tx, updated);
      store.put(
        {
          generation,
          base: {
            ...remote,
            focus: null,
            preferences: Object.fromEntries(
              Object.entries(remote.preferences).filter(
                ([key]) => !['reminderDays', 'dismissedDay'].includes(key),
              ),
            ),
            tasks: remote.tasks.map(({ deliveredKey, ...task }) => task),
          },
        },
        'sync:' + workspaceKey,
      );
      committed = true;
    };
    tx.oncomplete = () => {
      if (committed && changed) {
        notify(updated);
        channel?.postMessage(updated.revision);
      }
      resolve(!!committed);
    };
    tx.onabort = () => reject(tx.error);
  });
}
function transferred(data, revision) {
  const next = structuredClone(data);
  next.revision = revision;
  if (next.focus) {
    next.focus.running = false;
    next.focus.resumedAt = Date.now();
  }
  // Transfer a plan without activating alerts on the receiving device.
  next.preferences.prepTime = '';
  next.preferences.morningTime = '';
  next.preferences.reminderDays = [];
  next.tasks.forEach((task) => {
    if (task.remind) {
      task.remind = false;
      task.reminderKey = '';
    }
  });
  return next;
}
export function replaceWorkspace(data, expectedRevision, reason = 'Before restore') {
  validateState(data);
  return change((old) => {
    if (old.revision !== expectedRevision)
      throw new Error('Your workspace changed in another tab. Review it and try again.');
    return transferred(data, old.revision + 1);
  }, reason);
}
export function exportWorkspace() {
  const copy = structuredClone(current);
  if (copy.focus) {
    copy.focus.elapsedMs = elapsedMs(copy.focus);
    copy.focus.running = false;
  }
  return JSON.stringify(copy, null, 2);
}
