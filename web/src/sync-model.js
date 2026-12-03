import { emptyState, validateState } from './domain.js';

const collections = new Set([
  'tasks',
  'goals',
  'routines',
  'logs',
  'notes',
  'activities',
  'sessions',
]);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export function contents(state) {
  const { reminderDays, dismissedDay, ...preferences } = state.preferences;
  return {
    ...state,
    ...(state.commands ? { commands: state.commands.slice(-1000) } : {}),
    revision: 0,
    focus: null,
    preferences,
    tasks: state.tasks.map(({ deliveredKey, ...task }) => task),
  };
}
export function withDeviceState(remote, local) {
  const next = contents(remote),
    index = new Map(local.tasks.map((t) => [t.id, t]));
  for (const key of ['reminderDays', 'dismissedDay'])
    if (local.preferences[key] !== undefined) next.preferences[key] = local.preferences[key];
  for (const task of next.tasks) {
    const prior = index.get(task.id);
    if (prior?.deliveredKey === task.reminderKey && task.reminderKey)
      task.deliveredKey = task.reminderKey;
  }
  if (next.tasks.some((t) => t.id === local.focus?.taskId && !t.archived && t.status !== 'done'))
    next.focus = local.focus;
  return next;
}
export function equivalent(a, b) {
  return same(contents(a), contents(b));
}

export class SyncConflict extends Error {
  constructor(message, record = '', label = '') {
    super(message);
    this.record = record;
    this.label = label;
  }
}
function choose(base, local, remote) {
  if (same(local, remote) || same(base, remote)) return local;
  if (same(base, local)) return remote;
  throw new SyncConflict('Both devices changed the same record.');
}
function mergeKeys(base, local, remote, group, choices) {
  const result = {};
  for (const key of new Set([
    ...Object.keys(base),
    ...Object.keys(local),
    ...Object.keys(remote),
  ])) {
    const record = group + '/' + key;
    let value;
    try {
      if (group === 'days' && base[key] && local[key] && remote[key])
        value = mergeKeys(base[key], local[key], remote[key], record, choices);
      else value = choose(base[key], local[key], remote[key]);
    } catch (err) {
      if (err.record) throw err;
      if (!choices.has(record))
        throw new SyncConflict('Both devices edited this setting.', record, group + ' · ' + key);
      value = choices.get(record) === 'device' ? local[key] : remote[key];
    }
    if (value !== undefined)
      Object.defineProperty(result, key, {
        value,
        enumerable: true,
        configurable: true,
        writable: true,
      });
  }
  return result;
}
function mergeCommands(base, local, remote) {
  const old = new Set(base),
    seen = new Set([...local, ...remote]),
    added = new Map();
  for (const list of [local, remote])
    list.forEach((id, i) => {
      if (!old.has(id)) added.set(id, Math.min(added.get(id) ?? Infinity, list.length - i));
    });
  return [
    ...base.filter((id) => seen.has(id)),
    ...[...added].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([id]) => id),
  ].slice(-1000);
}
function records(key, base, local, remote, choices) {
  const index = (items) => new Map(items.map((item) => [item.id, item]));
  const [b, l, r] = [base, local, remote].map(index),
    out = [];
  for (const id of new Set([
    ...b.keys(),
    ...[...new Set([...l.keys(), ...r.keys()])]
      .filter((id) => !b.has(id))
      .sort(
        (a, c) =>
          String((l.get(a) || r.get(a)).at || (l.get(a) || r.get(a)).createdAt || '').localeCompare(
            String((l.get(c) || r.get(c)).at || (l.get(c) || r.get(c)).createdAt || ''),
          ) || a.localeCompare(c),
      ),
  ])) {
    const before = b.get(id),
      left = l.get(id),
      right = r.get(id),
      record = key + '/' + id;
    let value;
    try {
      if (before && left && right) {
        value = Object.create(null);
        for (const field of new Set([
          ...Object.keys(before),
          ...Object.keys(left),
          ...Object.keys(right),
        ])) {
          let v;
          if (key === 'activities' && field === 'rollupIds')
            v = [...new Set([...(left[field] || [id]), ...(right[field] || [id])])].sort();
          else if (field === 'updatedAt')
            v = [left[field], right[field]].filter(Boolean).sort().at(-1);
          else if (field === 'revision' && key === 'notes')
            v = Math.max(left[field] || 0, right[field] || 0);
          else {
            try {
              v = choose(before[field], left[field], right[field]);
            } catch (err) {
              if (!choices.has(record)) throw err;
              v = choices.get(record) === 'device' ? left[field] : right[field];
            }
          }
          if (v !== undefined) value[field] = v;
        }
      } else {
        try {
          value = choose(before, left, right);
        } catch (err) {
          if (!choices.has(record)) throw err;
          value = choices.get(record) === 'device' ? left : right;
        }
      }
    } catch {
      throw new SyncConflict(
        'Both devices changed this record.',
        record,
        left?.title || right?.title || key + ' record',
      );
    }
    if (value !== undefined) out.push(value);
  }
  return out;
}
export function reconcile(base, local, remote, choices = new Map()) {
  [base, local, remote] = [base, local, remote].map(contents);
  if (equivalent(base, remote)) return contents(local);
  if (equivalent(base, local) || equivalent(local, remote)) return contents(remote);
  const merged = {};
  for (const key of new Set([
    ...Object.keys(base),
    ...Object.keys(local),
    ...Object.keys(remote),
  ])) {
    if (key === 'revision') {
      merged.revision = 0;
      continue;
    }
    if (collections.has(key))
      merged[key] = records(key, base[key], local[key], remote[key], choices);
    else if (key === 'preferences' || key === 'days')
      merged[key] = mergeKeys(base[key] || {}, local[key] || {}, remote[key] || {}, key, choices);
    else if (key === 'commands')
      merged[key] = mergeCommands(base.commands || [], local.commands || [], remote.commands || []);
    else merged[key] = choose(base[key], local[key], remote[key]);
  }
  try {
    return validateState(merged);
  } catch {
    throw new SyncConflict('These changes need a choice to keep the workspace consistent.');
  }
}

// Split by Unicode character, bounded below Firestore's per-document byte limit.
export function encodeParts(state) {
  const json = JSON.stringify(contents(validateState(state)));
  if (new TextEncoder().encode(json).length > 8 * 1024 * 1024)
    throw Error(
      'Cloud workspace exceeds the 8 MiB sync limit. Your changes remain on this device.',
    );
  const parts = [];
  let part = '',
    bytes = 0;
  for (const character of json) {
    const code = character.codePointAt(0);
    const width = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    if (bytes + width > 120000) {
      parts.push(part);
      part = '';
      bytes = 0;
    }
    part += character;
    bytes += width;
  }
  if (part) parts.push(part);
  return parts;
}
export function decodeParts(parts) {
  return validateState(JSON.parse(parts.join('')));
}
export const baseline = () => contents(emptyState());
