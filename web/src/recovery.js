import { emptyState, validateState, parseBackup } from './domain.js';
import { esc } from './ui.js';

// Use the normal validator for every admitted record, in dependency order.
// The original database value is retained for export and for a later repair.
export function recoverWorkspace(raw) {
  if (raw?.version !== 1) throw Error('This workspace version needs a compatible backup.');
  const state = emptyState(),
    quarantine = [];
  function admit(key, value) {
    const candidate = { ...state, [key]: value };
    try {
      validateState(candidate);
      Object.assign(state, candidate);
      return true;
    } catch {
      return false;
    }
  }
  for (const key of ['preferences', 'days', 'sample', 'revision', 'commands']) {
    if (raw[key] !== undefined && !admit(key, raw[key])) quarantine.push(key);
  }
  for (const key of ['goals', 'routines', 'tasks', 'logs', 'sessions', 'notes', 'activities']) {
    if (!Array.isArray(raw[key])) {
      quarantine.push(key);
      continue;
    }
    if (admit(key, raw[key])) continue;
    raw[key].forEach((record, index) => {
      if (!admit(key, [...state[key], record])) quarantine.push(key + ' #' + (index + 1));
    });
  }
  if (raw.focus && !admit('focus', raw.focus)) quarantine.push('focus');
  state.focus = null;
  return { state: validateState(state), quarantine };
}

export function recoveryScreen(root, raw, restore) {
  function download(name, data) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  }
  root.innerHTML =
    '<main><article class="panel"><h1>Recover your workspace</h1><p>Some saved records could not be opened. Your original data is available below.</p><div class="actions"><button data-raw>Download raw data</button><button data-safe>Open in safe mode</button></div><div data-recovered></div><label class="field">Restore a Daymark backup<input type="file" accept=".json" data-backup></label><p role="alert"></p></article></main>';
  const alert = root.querySelector('[role=alert]');
  root.querySelector('[data-raw]').onclick = () => download('daymark-original.json', raw);
  root.querySelector('[data-safe]').onclick = () => {
    try {
      const { state, quarantine } = recoverWorkspace(raw),
        panel = root.querySelector('[data-recovered]');
      panel.innerHTML =
        '<h2>Safe mode</h2><p>Read-only · ' +
        quarantine.length +
        ' records or settings set aside. Download the original to keep every record.</p><details><summary>Set aside</summary>' +
        quarantine.map(esc).join(', ') +
        '</details>' +
        ['tasks', 'notes', 'goals', 'routines', 'activities', 'logs', 'sessions']
          .map(
            (key) =>
              '<details><summary>' +
              key +
              ' (' +
              state[key].length +
              ')</summary>' +
              state[key]
                .map((r) => '<p>' + esc(r.title || r.body || r.label || r.day) + '</p>')
                .join('') +
              '</details>',
          )
          .join('') +
        '<button data-copy>Download recovered backup</button>';
      panel.querySelector('[data-copy]').onclick = () =>
        download('daymark-recovered.json', {
          format: 'daymark-workspace',
          schemaVersion: 1,
          payload: state,
        });
    } catch (err) {
      alert.textContent = err.message;
    }
  };
  root.querySelector('[data-backup]').onchange = async (ev) => {
    try {
      const file = ev.target.files[0];
      if (!file) return;
      if (file.size > 10485760) throw Error('Choose a backup smaller than 10 MB.');
      const state = parseBackup(await file.text());
      if (!confirm('Restore this backup over the damaged workspace?')) return;
      await restore(state);
      location.reload();
    } catch (err) {
      alert.textContent = err.message;
    }
  };
}
