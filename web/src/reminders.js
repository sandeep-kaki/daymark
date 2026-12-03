import { dayKey, elapsedMs, dueReminders } from './domain.js';
import { dispatch } from './store.js';
import { updateFocusClock } from './focus-clock.js';
export function startReminders({ s, flash, cmd, render, dialog }) {
  let lastDay = dayKey();
  async function tick() {
    updateFocusClock(s(), flash);
    const today = dayKey();
    if (lastDay !== today && s()) {
      lastDay = today;
      await dispatch({ type: 'history.compact' });
      await cmd('trash.purge');
      if (!dialog.open) render();
    }
    const f = s()?.focus,
      clock = document.querySelector('#elapsed');
    if (clock && f)
      clock.textContent =
        Math.floor(elapsedMs(f) / 60000) +
        ' min ' +
        (Math.floor(elapsedMs(f) / 1000) % 60) +
        ' sec elapsed · ' +
        Math.max(0, Math.ceil((f.targetMinutes || 25) - elapsedMs(f) / 60000)) +
        ' min remaining';
    if (!s() || document.hidden || dialog.open || checkingReminders) return;
    const due = dueReminders(s(), new Date(), { graceMinutes: 15 });
    if (!due.length) return;
    checkingReminders = true;
    try {
      await cmd('reminders.deliver', { expectedRevision: s().revision });
      flash(
        due.length === 1
          ? due[0].message
          : due.length + ' reminders while you were away: ' + due.map((r) => r.message).join(' · '),
      );
    } catch {
      /* A concurrent edit is rechecked on the next tick. */
    } finally {
      checkingReminders = false;
    }
  }
  let checkingReminders = false;
  window.addEventListener('focus', tick);
  document.addEventListener('visibilitychange', tick);
  setInterval(tick, 1000);
}
