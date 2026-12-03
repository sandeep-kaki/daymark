import { appearanceSettings } from './appearance.js';
import { account } from './cloud.js';
import { field, button as b } from './ui.js';
export function openSettings({ s, form, guarded, dialog }) {
  const p = s().preferences;
  const options = ['off', 'gentle', 'direct']
    .map(
      (value) =>
        `<label><input type="radio" name="coach" value="${value}" ${(p.coach || 'gentle') === value ? 'checked' : ''}>${value[0].toUpperCase() + value.slice(1)}</label>`,
    )
    .join('');
  const toggle = (name, label, checked) =>
    `<label class="preference-toggle">${label}<input type="checkbox" name="${name}" ${checked ? 'checked' : ''}></label>`;
  form(
    'Settings',
    appearanceSettings() +
      '<details class="module-fold"><summary>Pip and coaching</summary><fieldset class="appearance-group"><legend>Coach</legend>' +
      options +
      '</fieldset>' +
      toggle('pipWishesInbox', 'Keep “I’d like to” ideas unscheduled', !!p.pipWishesInbox) +
      toggle('showCompanion', 'Show the rabbit companion', p.showCompanion !== false) +
      '</details><details class="module-fold"><summary>Today display</summary>' +
      toggle('showTomorrow', 'Show tomorrow shortcut', p.showTomorrow) +
      toggle('showRoutines', 'Show routines on Today', p.showRoutines) +
      '</details>' +
      '<details><summary>In-app reminders</summary><p>Leave the time blank to turn a reminder off. Reminders appear while Daymark is open.</p>' +
      field('Preparation', 'prepTime', p.prepTime, 'time') +
      field('Morning', 'morningTime', p.morningTime, 'time') +
      field('Quiet hours start', 'quietStart', p.quietStart || '22:00', 'time') +
      field('Quiet hours end', 'quietEnd', p.quietEnd || '07:00', 'time') +
      '</details>',
    (data) =>
      guarded('preferences', {
        ...data,
        pipWishesInbox: data.pipWishesInbox === 'on',
        showCompanion: data.showCompanion === 'on',
        showTomorrow: data.showTomorrow === 'on',
        showRoutines: data.showRoutines === 'on',
      }),
    'Save settings',
    '<p id="storage-health">Checking device storage…</p>' +
      b('Saved snapshots', 'snapshots') +
      b('Trash', 'trash') +
      '<hr>' +
      b('First-day guide', 'guide-open') +
      '<details><summary>File transfer and deletion</summary>' +
      b('Download backup', 'export') +
      '<label class="field">Restore a backup<input type="file" id="restore-file" accept=".json,application/json"></label>' +
      b('Delete workspace', 'wipe') +
      '</details>',
  );
  const status = dialog.querySelector('#storage-health');
  (async () => {
    const protectedStore = await navigator.storage?.persisted?.().catch(() => false);
    const size = new Blob([JSON.stringify(s())]).size;
    status.textContent =
      'Device storage · ' +
      (protectedStore ? 'protected' : 'not protected') +
      ' · ' +
      Math.ceil(size / 1024) +
      ' KB' +
      (account() && sessionStorage.getItem('daymark-sync-writes')
        ? ' · Last upload: ' + sessionStorage.getItem('daymark-sync-writes') + ' document writes'
        : '');
  })();
}
