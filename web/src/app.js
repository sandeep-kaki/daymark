import { openVoice } from './voice.js';
import { showCalendar, clearCalendar } from './calendar-overlay.js';
import { drawer, updatePhoneNav, desktopNav, slideSelection } from './navigation.js';
let lastPage;
import { createForms } from './forms.js';
import { createGuide } from './guide.js';
import { openSettings } from './settings.js';
import { startReminders } from './reminders.js';
import { openFocusRoom, minimizeFocusRoom, toggleChime, updateFocusClock } from './focus-clock.js';
import { toggleFocusNotification } from './focus-notifications.js';
import { installUpdates } from './updates.js';
import { parseCapture, searchWorkspace, occursOn } from './planning.js';
import {
  initializeAccount,
  calendarToken,
  cachedAccountKey,
  preloadAccount,
  needsRedirect,
  redirectConnect,
  startupMessage,
  rememberedAccount,
  startSync,
  account,
  configured,
  syncStatus,
  connect,
  disconnect,
  hasConflict,
  conflictRecord,
  resolveConflict,
} from './cloud.js';
import { recoveryScreen } from './recovery.js';
import {
  canUndoPip,
  damagedWorkspace,
  cachedPreview,
  recoverFromBackup,
  snapshots,
  openStore,
  draftPrefix,
  snapshot,
  dispatch,
  subscribe,
  replaceWorkspace,
  exportWorkspace,
} from './store.js';
import { dayKey, addDays, emptyState, parseBackup, elapsedMs, uid, editTarget } from './domain.js';
import {
  field,
  textarea,
  select,
  button as b,
  icon,
  esc as e,
  goalSelect,
  slideSegment,
} from './ui.js';
import { applyAppearance, setAppearance, toggleMode } from './appearance.js';
import { pipLine } from './pip.js';
import { installCalendar } from './plan-calendar.js';
import { openPip, pickedPipDate, undoPipBatch } from './pip-assistant.js';
import {
  shell,
  screens,
  daily,
  goals,
  journal,
  review,
  taskRow,
  navigationLinks,
} from './views.js';
const root = document.querySelector('#app'),
  dialog = document.querySelector('dialog'),
  toast = document.querySelector('#toast');
let offset = 0,
  planDay = addDays(dayKey(), 1),
  reviewDay = dayKey(),
  period = 'week',
  saving = false,
  submit,
  revision,
  timeout,
  previousFocus;
const page = () => (screens.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'Today');
installCalendar((scope, date) => {
  if (scope.startsWith('pip-')) return pickedPipDate(scope, date);
  if (scope === 'review') reviewDay = date;
  else planDay = date;
  render();
});
const day = () => (page() === 'Plan' ? planDay : addDays(dayKey(), offset));
const s = () => snapshot(),
  task = (id) => s().tasks.find((t) => t.id === id);
let requestedFocus = new URL(location.href).searchParams.get('focus');
function openRequestedFocus() {
  if (!requestedFocus || !s()) return;
  if (s().focus?.id === requestedFocus && !document.querySelector('#focus-room').open) {
    if (document.querySelector('dialog[open]')) return;
    openFocusRoom(s());
  }
  requestedFocus = null;
}
navigator.serviceWorker?.addEventListener('message', (event) => {
  if (event.data?.kind === 'daymark-locate-focus') {
    event.ports[0]?.postMessage(s()?.focus?.id === event.data.id);
    return;
  }
  if (event.data?.kind !== 'daymark-open-focus') return;
  requestedFocus = event.data.id;
  openRequestedFocus();
});
document.addEventListener('close', openRequestedFocus, true);
const cmd = (type, fields = {}) => dispatch({ type, ...fields, commandId: uid() });
let pipCue = null,
  welcomePlayed = false;
function gesture(pose, scope = root) {
  const pet = scope.querySelector('.pip');
  if (!pet) return;
  pet.dataset.pose = pose;
  pet.getAnimations({ subtree: true }).forEach((animation) => {
    animation.cancel();
    animation.play();
  });
}
const quickDrafts = new Map();
function readQuickDraft(key) {
  try {
    return sessionStorage.getItem(key) ?? quickDrafts.get(key) ?? '';
  } catch {
    return quickDrafts.get(key) || '';
  }
}
function writeQuickDraft(key, value) {
  if (value) quickDrafts.set(key, value);
  else quickDrafts.delete(key);
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
  } catch {
    /* Keep drafts through navigation in this tab. */
  }
}
function rememberCue(id) {
  pipCue = { id, day: day(), workspace: draftPrefix() };
}
const limits = { notes: 50, activities: 50, review: 50, reflections: 50, logs: 50 };
let showArchived = false;
function openSearch() {
  form(
    'Search Daymark',
    field('Find tasks, goals, entries or activity', 'query', '', 'search') +
      '<div data-search-results aria-live="polite"></div>',
    null,
  );
  const input = dialog.querySelector('[name=query]'),
    results = dialog.querySelector('[data-search-results]');
  dialog.querySelector('form').oninput = () => {
    const matches = searchWorkspace(s(), input.value);
    results.innerHTML =
      matches.map((x) => b(x.kind + ' · ' + x.label, x.action, x.id)).join('') ||
      (input.value.trim() ? '<p>No matches.</p>' : '');
  };
}
document.addEventListener('keydown', (event) => {
  if (
    event.repeat ||
    event.isComposing ||
    !s() ||
    document.querySelector('dialog[open]') ||
    event.target.closest('input,textarea,select,[contenteditable]')
  )
    return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    taskForm();
    return;
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === '/') {
    event.preventDefault();
    openSearch();
  } else if (event.key.toLowerCase() === 'n') {
    event.preventDefault();
    taskForm();
  }
});
function render() {
  const p = page(),
    state = s();
  applyAppearance(state.preferences.theme);
  const scope = draftPrefix() + 'quick-task:' + day();
  const existing = root.querySelector('.quick-task input');
  const draft = existing?.dataset.scope === scope ? existing.value : readQuickDraft(scope);
  const editing = existing && document.activeElement === existing;
  const cue = pipCue?.workspace === draftPrefix() ? pipCue : null;
  if (
    (p === 'Today' || p === 'Plan') &&
    state.tasks.some(
      (t) =>
        occursOn(t, day()) &&
        !state.tasks.some((x) => x.id === (t.seriesKey || t.id) + '@' + day()),
    )
  )
    dispatch({ type: 'series.visit', day: day() }).catch((err) => flash(err.message));
  const oldPet = lastPage === p ? root.querySelector('.pip') : null;
  const focused = lastPage === p ? document.activeElement?.closest('[data-action]') : null;
  const visible = {
    ...state,
    showArchived,
    limits,
    notes: state.notes.filter((n) => !n.trashedAt),
    tasks: state.tasks.filter((t) => !t.trashedAt),
  };
  const body =
    p === 'Today' || p === 'Plan'
      ? daily(visible, day(), p === 'Plan', cue)
      : p === 'Goals'
        ? goals(visible)
        : p === 'Journal'
          ? journal(visible, limits)
          : review(visible, reviewDay, period, limits);
  const navHadFocus = !!document.activeElement?.closest('.desktop-nav');
  const oldSections = root.querySelector('.section-switch');
  const sectionFocused = oldSections?.contains(document.activeElement);
  const lastLens = oldSections?.querySelector('.segment-lens').getBoundingClientRect();
  const expanded =
    lastPage === p
      ? [...root.querySelectorAll('details[data-module][open]')].map((el) => el.dataset.module)
      : [];
  root.innerHTML = shell(
    p,
    body + (p === 'Today' && offset === 0 ? guideInvitation() + backupNudge() : ''),
  );
  const newPet = root.querySelector('.pip');
  const newSections = root.querySelector('.section-switch');
  if (
    oldSections &&
    newSections &&
    oldSections.getAttribute('aria-label') === newSections.getAttribute('aria-label')
  ) {
    const lens = newSections.querySelector('.segment-lens');
    slideSegment(lens, lastLens);
    if (sectionFocused) newSections.querySelector('[aria-current]')?.focus({ preventScroll: true });
  }
  if (oldPet && newPet) newPet.replaceWith(oldPet);
  if (focused) {
    const elements = [...root.querySelectorAll('[data-action]')];
    (
      elements.find(
        (el) =>
          el.dataset.action === focused.dataset.action && el.dataset.id === focused.dataset.id,
      ) || elements.find((el) => focused.dataset.id && el.dataset.id === focused.dataset.id)
    )?.focus({ preventScroll: true });
  }
  root.querySelectorAll('details[data-module]').forEach((el) => {
    el.open = expanded.includes(el.dataset.module);
  });
  updatePhoneNav(p);
  if (lastPage && lastPage !== p) {
    if (desktopNav.matches) slideSelection(root.querySelector('.desktop-nav'), lastPage, p);
    root.querySelector('article').classList.add('arriving');
    gesture('arrive');
  }
  if (navHadFocus && desktopNav.matches)
    root.querySelector('.desktop-nav a[aria-current]')?.focus({ preventScroll: true });
  lastPage = p;
  const input = root.querySelector('.quick-task input');
  if (input) {
    input.dataset.scope = scope;
    input.value = draft;
    if (editing) input.focus({ preventScroll: true });
  }
  if (p === 'Today' && !welcomePlayed && !state.focus) {
    gesture('welcome');
    welcomePlayed = true;
  }
  updateFocusClock(state, flash);
  showSyncStatus();
}
function showSyncStatus() {
  const label = root.querySelector('[data-cloud-status]');
  if (label) label.textContent = account() ? syncStatus() : 'Device only';
  const panel = dialog.querySelector('[data-sync-panel]');
  if (panel) panel.innerHTML = storagePanel();
}
window.addEventListener('daymark-sync-status', showSyncStatus);
function storagePanel() {
  if (account())
    return (
      '<h3>Google sync</h3><p>' +
      e(account().email || 'Signed in') +
      ' · ' +
      e(syncStatus()) +
      '</p>' +
      (syncStatus().includes('pilot invitation')
        ? '<p>Ask the pilot owner to add your Firebase user ID. Your edits are saved in this browser.</p><code>' +
          e(account().uid) +
          '</code>'
        : '') +
      (hasConflict() ? b('Review conflict', 'cloud-conflict') : '') +
      b('Switch to device only', 'device-only')
    );
  return (
    '<h3>Storage</h3><p>Changes save automatically on this device. Sign in to sync your saved tasks and journal across devices.</p>' +
    (configured()
      ? b('Continue with Google', 'cloud-connect')
      : '<p>Google sync will be available when Firebase is connected.</p>')
  );
}
function flash(msg, action = '') {
  clearTimeout(timeout);
  toast.innerHTML = '<span>' + e(msg) + '</span>' + action;
  toast.classList.add('visible');
  timeout = setTimeout(() => toast.classList.remove('visible'), 6500);
}
let formDirty = false,
  formState,
  conflictGuard;
function close(discard = false) {
  if (formDirty && !discard && !confirm('Discard the changes in this form?')) return;
  formDirty = false;
  if (dialog.open) {
    dialog.close();
    if (history.state?.sheet) history.back();
  }
}
function form(name, fields, handler, label = 'Save', extras = '') {
  if (!dialog.open) {
    previousFocus = document.activeElement;
    history.pushState({ sheet: true }, '', location.href);
  }
  formState = s();
  conflictGuard = undefined;
  retryEdit = false;
  revision = s().revision;
  submit = handler;
  formDirty = false;
  dialog.innerHTML = `<div class="line dialog-heading"><h2 id="dialog-title">${e(name)}</h2><button type="button" class="dialog-close" data-action="close" aria-label="Close">${icon('close')}</button></div><form>${fields}<p role="alert"></p>${handler ? `<button class="primary" type="submit">${e(label)}</button>` : ''}</form>${extras}`;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  const focus =
    dialog.querySelector('input:not([type=hidden]),textarea,select,button[type=submit]') ||
    dialog.querySelector('.dialog-close');
  focus?.focus({ preventScroll: true });
}
dialog.addEventListener('close', () => {
  if (previousFocus?.isConnected) {
    previousFocus.focus();
    return;
  }
  const action = previousFocus?.dataset.action;
  const fallback = action && root.querySelector(`[data-action="${CSS.escape(action)}"]`);
  (fallback || root.querySelector('.priority button,header button'))?.focus();
});
dialog.addEventListener('input', (ev) => {
  if (!ev.target.hasAttribute('data-appearance')) formDirty = !ev.target.closest('form')?.oninput;
});
window.addEventListener('beforeunload', (ev) => {
  if (formDirty) {
    ev.preventDefault();
    ev.returnValue = '';
  }
});
dialog.addEventListener('cancel', (ev) => {
  ev.preventDefault();
  close();
});
window.addEventListener('popstate', () => {
  if (dialog.open) {
    if (formDirty && !confirm('Discard the changes in this form?')) {
      history.pushState({ sheet: true }, '', location.href);
      return;
    }
    formDirty = false;
    dialog.close();
  }
  if (s() && page() === lastPage) render();
});
window.addEventListener('hashchange', () => {
  if (s()) render();
  window.scrollTo(0, 0);
});
dialog.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if (!submit || saving) return;
  saving = true;
  try {
    const result = await submit(Object.fromEntries(new FormData(ev.target)));
    if (result === 'workspace-switch' || result === 'next-form') {
      formDirty = false;
      return;
    }
    close(true);
    flash('Saved');
  } catch (err) {
    const alert = dialog.querySelector('[role=alert]');
    alert.textContent = err.message;
    if (needsRedirect() && dialog.querySelector('[name=copy]'))
      alert.insertAdjacentHTML('beforeend', b('Continue in this tab', 'google-redirect'));
    if (err.editConflict) {
      conflictGuard = err.latest;
      alert.insertAdjacentHTML(
        'beforeend',
        '<div class="actions">' +
          (err.latest ? b('Save mine', 'save-mine') : '') +
          b('Use latest', 'use-latest') +
          '</div>',
      );
    }
  } finally {
    saving = false;
  }
});
const required = 'required maxlength="180"',
  number = 'min="1" max="1440"',
  choices = (arr) => arr.map((x) => [x, x]);
let retryEdit = false;
const guarded = (type, data) => {
  const original = retryEdit ? conflictGuard : editTarget(formState || s(), type, data);
  retryEdit = false;
  return cmd(type, { ...data, editGuard: { type, data, original } });
};
dialog.addEventListener('click', (event) => {
  const button = event.target.closest('[data-action="save-mine"],[data-action="use-latest"]');
  if (!button) return;
  event.stopPropagation();
  if (button.dataset.action === 'use-latest') {
    const origin = previousFocus?.dataset,
      latest = conflictGuard;
    if (origin?.action === 'note' || dialog.querySelector('[name=body]')) {
      if (latest?.id) localStorage.removeItem(draftPrefix() + latest.id);
    }
    if (
      latest?.id &&
      origin &&
      ['edit', 'note', 'goal', 'routine', 'milestone-edit', 'correct-log'].includes(origin.action)
    ) {
      formDirty = false;
      void act(origin.action, latest.id);
      return;
    }
    close(true);
    render();
    return;
  }
  retryEdit = true;
  dialog.querySelector('form').requestSubmit();
});

function download() {
  localStorage.setItem(draftPrefix() + 'backup-seen', 'yes');
  const blob = new Blob(
      [
        JSON.stringify(
          {
            format: 'daymark-workspace',
            schemaVersion: 1,
            exportedAt: new Date().toISOString(),
            payload: JSON.parse(exportWorkspace()),
          },
          null,
          2,
        ),
      ],
      { type: 'application/json' },
    ),
    url = URL.createObjectURL(blob),
    a = document.createElement('a');
  a.href = url;
  a.download = 'daymark-' + dayKey() + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function clearDrafts() {
  for (const k of Object.keys(localStorage))
    if (k.startsWith(draftPrefix())) localStorage.removeItem(k);
  for (const key of new Set([...quickDrafts.keys(), ...Object.keys(sessionStorage)]))
    if (key.startsWith(draftPrefix() + 'quick-task:')) writeQuickDraft(key, '');
}
function mutedSnapshot(item) {
  return (
    '<p>' +
    e(new Date(item.at).toLocaleString()) +
    ' · ' +
    item.state.tasks.length +
    ' tasks · ' +
    item.state.notes.length +
    ' entries. A snapshot of your current workspace will be kept.</p>'
  );
}
function backupNudge() {
  const start = Number(localStorage.getItem(draftPrefix() + 'started') || Date.now());
  if (
    account() ||
    localStorage.getItem(draftPrefix() + 'backup-seen') ||
    (s().revision < 50 && Date.now() - start < 7 * 86400000)
  )
    return '';
  return (
    '<section class="panel"><h2>Back up your plans</h2><p>Google sync keeps a copy across devices. You can also download a backup.</p>' +
    b('Account', 'account') +
    b('Download backup', 'export') +
    b('Dismiss backup reminder', 'backup-dismiss') +
    '</section>'
  );
}
function storageHealth(state) {
  const key = draftPrefix() + 'persist';
  if (!state.tasks.length || localStorage.getItem(key)) return;
  localStorage.setItem(key, 'requested');
  navigator.storage
    ?.persist?.()
    .then((ok) => localStorage.setItem(key, ok ? 'protected' : 'not protected'))
    .catch(() => localStorage.removeItem(key));
}
const { guideInvitation, openGuide, saveGuide, guideState, guideDemo } = createGuide({
  s,
  form,
  dialog,
  gesture,
  guarded,
  render,
  required,
});
const { taskForm, noteForm, routines } = createForms({
  s,
  task,
  form,
  guarded,
  rememberCue,
  render,
  gesture,
  dialog,
  required,
  number,
  choices,
  reviewDate: () => reviewDay,
});
const actions = new Map();
function register(names, handler) {
  for (const name of names) actions.set(name, handler);
}
function savedAction() {
  close();
  flash('Saved');
}
register(['voice'], (id) =>
  openVoice({
    page: page(),
    initialMode: id === 'activity' ? 'activity' : undefined,
    saved({ id, journal, operation, message }) {
      if (id && !journal) rememberCue(id);
      render();
      flash(
        message,
        (id ? b('Edit', journal ? 'note' : 'edit', id) : '') + b('Undo', 'voice-undo', operation),
      );
    },
  }),
);
register(['voice-undo'], async (id) => {
  if (!canUndoPip(id)) throw Error('Your workspace changed. Open the entry to edit it.');
  await undoPipBatch(id);
  render();
  flash('Voice capture undone.');
});
register(['calendar-read'], async () => {
  const selected = planDay;
  await showCalendar(selected, await calendarToken());
  render();
});
register(['calendar-clear'], async () => {
  clearCalendar();
  render();
});
register(['search'], async (id, action) => {
  return openSearch();
});
register(['search-event'], async (id, action) => {
  {
    const event = s().activities.find((a) => a.id === id);
    if (event)
      return form(
        event.label,
        '<p>' + e(event.day + ' · ' + event.kind) + '</p><p>' + e(event.detail || '') + '</p>',
        null,
      );
    return;
  }
});
register(['show-archived'], async (id, action) => {
  showArchived = !showArchived;
  return render();
});
register(['more'], async (id, action) => {
  if (Object.hasOwn(limits, id) || id.startsWith('evidence-')) limits[id] = (limits[id] || 50) + 50;
  return render();
});
register(['suggest-experiment'], async (id, action) => {
  {
    const prompt = root.querySelector('[data-action="suggest-experiment"]').previousElementSibling
      .textContent;
    return noteForm('', 'review', prompt);
  }
});
register(
  [
    'goal-archive',
    'routine-archive',
    'milestone-archive',
    'goal-delete',
    'milestone-delete',
    'routine-delete',
  ],
  async (id, action) => {
    {
      const [family, verb] = action.split('-'),
        goalId =
          family === 'milestone'
            ? s().goals.find((g) => g.milestones.some((m) => m.id === id))?.id
            : '';
      if (verb === 'archive') {
        await cmd(family + '.archive', { id, goalId });
        return savedAction();
      }
      const copy = {
        goal: 'Tasks, journal entries and routines will keep their content. Their goal and milestone links will be cleared.',
        milestone:
          'Linked tasks will remain on their planned days. Their milestone link will be cleared.',
        routine:
          'This will also delete the recorded logs for this routine. Journal activity will remain.',
      };
      return form(
        'Delete ' + family + '?',
        '<p>' + e(copy[family]) + '</p>',
        () => guarded(family + '.delete', { id, goalId }),
        'Delete ' + family,
      );
    }
  },
);
register(['appearance-mode'], async (id, action) => {
  return toggleMode(root.querySelector('.mode-toggle'));
});
register(['appearance-reset'], async (id, action) => {
  setAppearance('reset');
  return;
});
register(['greet-pip'], async (id, action) => {
  {
    const scope = dialog.open ? dialog : root;
    gesture('greet', scope);
    const help = scope.querySelector('.pip-help');
    if (help) {
      help.hidden = !help.hidden;
      scope.querySelector('.pip').setAttribute('aria-expanded', String(!help.hidden));
    } else if (dialog.open)
      dialog.querySelector('input:not([type=hidden]),textarea')?.focus({ preventScroll: true });
    return;
  }
});
register(['guide-demo'], async (id) => guideDemo(Number(id) || 0));
register(['guide-open'], async (id, action) => {
  return openGuide();
});
register(['guide-back'], async (id, action) => {
  return openGuide(guideState().step - 1);
});
register(['guide-skip'], async (id, action) => {
  saveGuide({ hidden: true, done: true });
  close(true);
  return render();
});
register(['guide-pause'], async (id, action) => {
  close(true);
  return render();
});
register(['guide-hide'], async (id, action) => {
  saveGuide({ hidden: true });
  return render();
});
register(['menu'], async (id, action) => {
  drawer.querySelector('nav').innerHTML = navigationLinks(page());
  drawer.showModal();
  return;
});
register(['close'], async (id, action) => {
  return close();
});
register(['today', 'tomorrow'], async (id, action) => {
  offset = Number(action === 'tomorrow');
  return render();
});
register(['new', 'dated', 'edit', 'new-primary'], async (id, action) => {
  return taskForm(
    id,
    action === 'dated' || action === 'new-primary' ? day() : '',
    action === 'new-primary',
  );
});
register(['choose'], async (id, action) => {
  if (!s().tasks.some((t) => !t.archived && t.status !== 'done')) return taskForm('', day(), true);
  return form(
    'Choose one thing',
    b('Create a new priority', 'new-primary') +
      s()
        .tasks.filter((t) => !t.archived && t.status !== 'done')
        .map((t) => b(t.title + ' · ' + (t.date || 'Inbox'), 'pick', t.id))
        .join(''),
    null,
  );
});
register(['pick'], async (id, action) => {
  return taskFormForDay(id);
});
register(['promote'], async (id, action) => {
  await cmd('task.priority', { id });
  return savedAction();
});
register(['all', 'inbox', 'missed'], async (id, action) => {
  return form(
    { all: 'All tasks', inbox: 'Inbox', missed: 'Unfinished from earlier' }[action],
    b('Add task', 'new') +
      (s()
        .tasks.filter(
          (t) =>
            !t.trashedAt &&
            (action === 'all' ||
              (!t.archived &&
                t.status !== 'done' &&
                (action === 'inbox' ? !t.date : t.date && t.date < dayKey()))),
        )
        .map(taskRow)
        .join('') || '<p>No tasks here.</p>'),
    null,
  );
});
register(['complete'], async (id, action) => {
  {
    const commandId = uid();
    const state = await dispatch({ type: 'task.toggle', id, status: 'done', commandId });
    const event = state.activities.find((a) => a.commandId === commandId);
    rememberCue(id);
    render();
    gesture('nod');
    close();
    flash('Task completed', event ? b('Undo', 'undo', event.id) : '');
    return;
  }
});
register(['undo'], async (id, action) => {
  await cmd('task.undo', { eventId: id });
  pipCue = null;
  render();
  return savedAction();
});
register(['reopen'], async (id, action) => {
  await cmd('task.toggle', { id, status: 'open' });
  return savedAction();
});
register(['archive'], async (id, action) => {
  await cmd('task.archive', { id });
  return savedAction();
});
register(['delete-task'], async (id, action) => {
  return form(
    'Move task to Trash?',
    '<p>You can restore it for 30 days.</p>',
    () => guarded('trash.move', { id, collection: 'tasks' }),
    'Move to Trash',
  );
});
register(['rest', 'day-settings'], async (id, action) => {
  return form(
    'Day settings',
    field('Available minutes', 'budget', s().days?.[day()]?.budget, 'number', number) +
      select(
        'Day type',
        'type',
        choices(['Work', 'Rest']),
        action === 'rest' || s().days?.[day()]?.rest ? 'Rest' : 'Work',
      ),
    (data) => guarded('day.save', { day: day(), budget: data.budget, rest: data.type === 'Rest' }),
  );
});
register(['start'], async (id, action) => {
  await cmd('task.start', { id });
  return form(
    'Started',
    `<h3>${e(task(id).title)}</h3><p>${e(task(id).firstStep || 'Take your first step.')}</p>${b('Open focus timer', 'focus-start', id)}${b('Continue without timer', 'close')}`,
    null,
  );
});
register(['stuck'], async (id, action) => {
  return form(
    'What got in the way?',
    pipLine(
      s().preferences.showCompanion !== false,
      'listen',
      task(id)?.firstStep || 'What could you try for two minutes?',
    ) +
      select(
        'Obstacle',
        'reason',
        choices(['Too big', 'Low energy', 'Blocked', 'Interrupted', 'No longer important', 'Skip']),
      ) +
      textarea('Progress or blocker', 'detail', task(id)?.fallback || ''),
    (data) =>
      data.reason === 'Skip'
        ? Promise.resolve()
        : guarded('task.progress', {
            id,
            detail: [data.reason, data.detail].filter(Boolean).join(' · '),
          }),
    'Record partial progress',
    b('Move or change scope', 'edit', id) + b('Drop commitment', 'drop', id),
  );
});
register(['drop'], async (id, action) => {
  await guarded('task.save', { ...task(id), date: '', time: '', remind: false });
  return savedAction();
});
register(['focus-switch'], async (id, action) => {
  const focusId = s().focus?.id;
  minimizeFocusRoom();
  return form(
    'Switch focus task',
    select(
      'Next task',
      'next',
      s()
        .tasks.filter(
          (t) => !t.archived && !t.trashedAt && t.status !== 'done' && t.id !== s().focus?.taskId,
        )
        .map((t) => [t.id, t.title]),
    ) + '<p>Daymark will record this session before starting the next one.</p>',
    async (data) => {
      const next = await guarded('focus.switch', { id: data.next, focusId });
      requestedFocus = next.focus.id;
    },
    'Switch task',
  );
});
register(['focus-start'], async (id, action) => {
  const bounds = document.activeElement?.getBoundingClientRect();
  const origin = bounds && { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
  await cmd('focus.start', { id });
  gesture('focus');
  close(true);
  openFocusRoom(s(), origin);
});
register(['focus-open'], () => {
  const bounds = document.querySelector('#focus-island').getBoundingClientRect();
  openFocusRoom(s(), { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 });
});
register(['focus-minimize'], minimizeFocusRoom);
register(['focus-sound'], toggleChime);
register(['focus-notify'], async () => {
  await toggleFocusNotification(s().focus);
  updateFocusClock(s(), flash);
});
register(['focus.finish'], async (id, action) => {
  if (s().focus && elapsedMs(s().focus) > 86400000) {
    minimizeFocusRoom();
    return form(
      'Finish interrupted session',
      field('Minutes actually worked', 'minutes', '', 'number', 'required min="1" max="1440"'),
      (data) => guarded('focus.finish', data),
      'Record session',
    );
  }
  await cmd(action);
  return savedAction();
});
register(['focus.pause', 'focus.resume', 'focus.extend'], async (id, action) => {
  await cmd(action);
});
register(['dismiss'], async (id, action) => {
  await cmd('preferences', { dismissedDay: dayKey() });
  return savedAction();
});
register(['goal'], async (id, action) => {
  {
    const g = s().goals.find((g) => g.id === id) || {};
    return form(
      'Goal',
      field('Title', 'title', g.title, 'text', required) +
        textarea('Observable outcome', 'why', g.why, 'required') +
        field('Target date', 'date', g.date, 'date'),
      (data) => guarded('goal.save', { ...data, id }),
      'Save',
      id
        ? b(g.archived ? 'Restore goal' : 'Archive goal', 'goal-archive', id) +
            b('Delete goal', 'goal-delete', id)
        : '',
    );
  }
});
register(['goal-state'], async (id, action) => {
  return form(
    'Update goal',
    select(
      'Status',
      'state',
      choices(['active', 'paused', 'achieved']),
      s().goals.find((g) => g.id === id)?.state,
    ) + textarea('Outcome evidence', 'detail'),
    (data) => guarded('goal.state', { ...data, id }),
  );
});
register(['milestone'], async (id, action) => {
  return form(
    'Weekly milestone',
    field('Milestone', 'title', '', 'text', required) +
      field('Week containing', 'week', dayKey(), 'date', 'required'),
    (data) => guarded('milestone.add', { ...data, goalId: id }),
  );
});
register(['milestone-edit'], async (id, action) => {
  {
    const g = s().goals.find((g) => g.milestones.some((m) => m.id === id)),
      m = g.milestones.find((m) => m.id === id);
    return form(
      'Edit milestone',
      field('Milestone', 'title', m.title, 'text', required) +
        field('Week containing', 'week', m.week || dayKey(), 'date', 'required'),
      (data) => guarded('milestone.edit', { ...data, id, goalId: g.id }),
      'Save',
      b(m.archived ? 'Restore milestone' : 'Archive milestone', 'milestone-archive', id) +
        b('Delete milestone', 'milestone-delete', id),
    );
  }
});
register(['milestone-toggle'], async (id, action) => {
  await cmd('milestone.toggle', {
    id,
    goalId: s().goals.find((g) => g.milestones.some((m) => m.id === id)).id,
  });
  return savedAction();
});
register(['work'], async (id, action) => {
  return form(
    'Log work',
    field('What did you do?', 'title', '', 'text', required) +
      field('Day of the work', 'day', dayKey(), 'date', 'required') +
      field('Actual minutes', 'minutes', '', 'number', number) +
      '<details><summary>Time and related task</summary>' +
      field('Started at', 'start', '', 'time') +
      field('Finished at', 'end', '', 'time') +
      select('Related task', 'taskId', [
        ['', 'No task'],
        ...s().tasks.map((t) => [t.id, t.title]),
      ]) +
      '</details>' +
      goalSelect(s()) +
      textarea('Notes', 'detail'),
    (data) => guarded('work.log', data),
  );
});
register(['routine'], async (id, action) => {
  return routines(id);
});
register(['routine-pause'], async (id, action) => {
  await cmd('routine.pause', { id });
  return savedAction();
});
register(['correct-log'], async (id, action) => {
  {
    const l = s().logs.find((x) => x.id === id);
    return form(
      'Correct an earlier log',
      field('Recorded amount', 'value', l.value, 'number', 'required min="1"'),
      (data) => guarded('routine.correct', { ...data, id }),
    );
  }
});
register(['routine-rest'], async (id, action) => {
  await cmd('routine.rest', { id, day: day() });
  return savedAction();
});
register(['log-routine'], async (id, action) => {
  {
    const r = s().routines.find((r) => r.id === id);
    return form(
      r.title,
      field('Day', 'day', day(), 'date', 'required') +
        field('Add amount (' + r.unit + ')', 'value', r.step, 'number', 'required min="1"'),
      (data) => guarded('routine.log', { ...data, id }),
      'Add log',
      b('Rest this day', 'routine-rest', id) +
        s()
          .logs.filter((l) => l.routineId === id)
          .slice(-7)
          .reverse()
          .map((l) =>
            b('Edit ' + l.day + ' · ' + l.value + ' ' + (l.unit || r.unit), 'correct-log', l.id),
          )
          .join(''),
    );
  }
});
register(['note', 'experiment'], async (id, action) => {
  return noteForm(id, action === 'experiment' ? 'review' : 'entry');
});
register(['follow'], async (id, action) => {
  await cmd('note.to-task', { id });
  return savedAction();
});
register(['delete-note'], async (id, action) => {
  return form(
    'Move entry to Trash?',
    '<p>You can restore it for 30 days.</p>',
    async () => {
      await guarded('trash.move', { id, collection: 'notes' });
      localStorage.removeItem(draftPrefix() + id);
    },
    'Delete entry',
  );
});
register(['cloud-connect'], async (id, action) => {
  return form(
    'Use Google sync',
    '<p>Workspace access uses your Google sign-in. The Firebase project owner can technically read synced tasks and journal entries. Offline changes sync when Daymark reconnects. Unfinished journal drafts stay on this device.</p><label><input type="checkbox" name="copy"> Copy this device’s saved records if my Google workspace is new</label>',
    (data) => connect(data.copy === 'on'),
    'Sign in with Google',
  );
});
register(['device-only'], async (id, action) => {
  return form(
    'Switch to device only?',
    '<p>Your separate device workspace will open. Cloud records remain in your account. Any pending changes stay on this browser until you sign back into the same account.</p>',
    disconnect,
    'Sign out',
  );
});
register(['cloud-conflict'], async (id, action) => {
  return form(
    conflictRecord() ? 'Resolve a record' : 'Choose a workspace version',
    (conflictRecord()
      ? '<p>Choose which conflicting fields to keep for ' +
        e(conflictRecord()) +
        '. Independent edits will merge.</p>'
      : '<p>These changes affect linked records. Choose a complete version. A local snapshot will be kept.</p>') +
      b('Download device version', 'export') +
      select('Version to keep', 'choice', [
        ['cloud', 'Use the Google version'],
        ['device', 'Use this device’s version'],
      ]),
    (data) => resolveConflict(data.choice),
    'Use selected version',
  );
});
register(['google-redirect'], async (id, action) => {
  return redirectConnect(dialog.querySelector('[name=copy]')?.checked);
});
register(['privacy'], async (id, action) => {
  return form(
    'Privacy and pilot terms',
    '<p>Daymark is a friends-and-colleagues pilot. Device-only plans and journal entries are saved in this browser. Shared devices may let others using the same browser profile read them.</p><p>Google sync sends saved records to Daymark’s Firebase project under your Google user ID. Its administrator can read them. Unsubmitted entry drafts and running focus timers stay in this browser.</p><p>Optional online Pip previews send the text and context shown in the preview flow to the configured service. You can use local suggestions without connecting.</p><p>Use Settings to download your workspace, restore a snapshot or delete records. Trash lasts 30 days. Deleting a workspace also leaves a recovery snapshot on this browser. Clearing site data removes all local copies and pending changes. Sign out on shared devices.</p><p>Participation is optional. Only add material you have permission to store. For pilot support, contact the person who invited you.</p>',
    null,
  );
});
register(['account'], async (id, action) => {
  preloadAccount().catch(() => {});
  return form(
    'Account',
    '<section data-sync-panel>' +
      storagePanel() +
      '</section>' +
      b('Privacy and pilot terms', 'privacy'),
    null,
  );
});
register(['settings'], async (id, action) => {
  return openSettings({ s, form, guarded, dialog });
});
register(['export'], async (id, action) => {
  return download();
});
register(['snapshots'], async (id, action) => {
  {
    const list = await snapshots();
    return form(
      'Saved snapshots',
      list
        .map((x) => b(x.reason + ' · ' + new Date(x.at).toLocaleString(), 'snapshot-select', x.id))
        .join('') || '<p>No snapshots yet.</p>',
      null,
    );
  }
});
register(['snapshot-select'], async (id, action) => {
  {
    const item = (await snapshots()).find((x) => x.id === id);
    if (item?.reason === 'Before recovery') {
      const link = document.createElement('a'),
        url = URL.createObjectURL(
          new Blob([JSON.stringify(item.state)], { type: 'application/json' }),
        );
      link.href = url;
      link.download = 'daymark-before-recovery.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return;
    }
    if (!item) throw Error('Snapshot expired.');
    return form(
      'Restore snapshot?',
      mutedSnapshot(item),
      () => replaceWorkspace(item.state, revision),
      'Restore snapshot',
    );
  }
});
register(['trash'], async (id, action) => {
  return form(
    'Trash',
    ['tasks', 'notes']
      .flatMap((collection) =>
        s()
          [collection].filter((x) => x.trashedAt)
          .map(
            (x) =>
              '<div class="row"><span class="grow">' +
              e(x.title || x.body.slice(0, 120)) +
              '</span>' +
              b('Restore', 'trash-' + collection, x.id) +
              '</div>',
          ),
      )
      .join('') || '<p>Trash is empty.</p>',
    null,
  );
});
register(['trash-tasks', 'trash-notes'], async (id, action) => {
  await guarded('trash.restore', { id, collection: action.slice(6) });
  return savedAction();
});
register(['backup-dismiss'], async (id, action) => {
  localStorage.setItem(draftPrefix() + 'backup-seen', 'yes');
  render();
  return;
});
register(['wipe'], async (id, action) => {
  return form(
    'Permanently delete workspace?',
    (account()
      ? '<p>Erase this account’s workspace on this device and sync the deletion to Google and your other devices. Downloaded copies remain yours.</p>'
      : '<p>All records and drafts in this device workspace will be removed.</p>') +
      b('Download backup first', 'export') +
      field('Type DELETE to confirm', 'confirm', '', 'text', 'required pattern="DELETE"'),
    async (data) => {
      if (data.confirm !== 'DELETE') throw Error('Type DELETE to confirm.');
      await replaceWorkspace(emptyState(), revision, 'Before deletion');
      clearDrafts();
    },
    'Delete all local data',
  );
});
async function act(action, id) {
  if (action === 'pip-undo') {
    await undoPipBatch();
    close(true);
    flash('Pip save undone');
    return;
  }
  if (
    [
      'pip-plan',
      'pip-change',
      'pip-evening',
      'pip-review',
      'pip-dependencies',
      'pip-lesson',
    ].includes(action)
  ) {
    const mode = action.slice(4);
    return openPip({
      mode,
      day:
        mode === 'review' ? reviewDay : page() === 'Plan' || page() === 'Today' ? day() : dayKey(),
      period,
      lessonId: id,
      form,
      dialog,
      flash,
      close,
    });
  }
  return actions.get(action)?.(id, action);
}
function taskFormForDay(id) {
  taskForm(id, day(), true);
  dialog.querySelector('[name=date]').value = day();
}
document.addEventListener('click', async (ev) => {
  const target = ev.target.closest('[data-action]');
  if (!target || saving) return;
  if (
    dialog.open &&
    formDirty &&
    !['close', 'greet-pip', 'appearance-reset'].includes(target.dataset.action)
  ) {
    if (!confirm('Discard unsaved changes before continuing?')) return;
    formDirty = false;
  }
  saving = true;
  try {
    await act(target.dataset.action, target.dataset.id || '');
  } catch (err) {
    if (dialog.open) dialog.querySelector('[role=alert]').textContent = err.message;
    else if (document.querySelector('#focus-room').open) {
      document.querySelector('#focus-room [data-focus-error]').textContent = err.message;
    } else flash(err.message);
  } finally {
    saving = false;
  }
});
root.addEventListener('input', (ev) => {
  if (ev.target.matches('.quick-task input')) {
    writeQuickDraft(ev.target.dataset.scope, ev.target.value);
    if (ev.target.value.length === 1) gesture('listen');
  }
});
root.addEventListener('submit', async (ev) => {
  if (!ev.target.matches('.quick-task')) return;
  ev.preventDefault();
  if (saving) return;
  const input = ev.target.elements.title,
    title = input.value.trim();
  if (!title) {
    input.focus();
    return;
  }
  saving = true;
  const submittedScope = input.dataset.scope,
    submittedValue = input.value;
  try {
    const next = await cmd('task.save', parseCapture(title, day()));
    rememberCue(next.tasks.at(-1).id);
    render();
    const field = root.querySelector('.quick-task input');
    if (readQuickDraft(submittedScope) === submittedValue) {
      writeQuickDraft(submittedScope, '');
      if (field?.dataset.scope === submittedScope) {
        field.value = '';
        field.focus({ preventScroll: true });
      }
    }
    gesture('listen');
    flash('Task added');
  } catch (err) {
    flash(err.message);
  } finally {
    saving = false;
  }
});
document.addEventListener('change', async (ev) => {
  const el = ev.target;
  if (el.dataset.appearance) {
    try {
      setAppearance(el.dataset.appearance, el.value);
    } catch {
      applyAppearance();
      flash('Could not save the appearance on this device.');
    }
    return;
  }
  if (el.name === 'review-period') {
    period = el.value;
    render();
    root.querySelector('[name=review-period]:checked')?.focus({ preventScroll: true });
  }
  if (el.id === 'restore-file' && el.files[0]) {
    try {
      if (el.files[0].size > 10485760) throw Error('Choose a backup smaller than 10 MB.');
      const data = parseBackup(await el.files[0].text());
      form(
        'Replace this workspace?',
        `<p>Incoming backup: ${data.tasks.length} tasks, ${data.goals.length} goals and ${data.notes.length} entries. Restored timers will be paused.</p>` +
          b('Download current workspace', 'export'),
        async () => {
          await replaceWorkspace(data, revision);
          clearDrafts();
        },
        'Replace workspace',
      );
    } catch (err) {
      dialog.querySelector('[role=alert]').textContent = err.message;
    }
  }
});
try {
  const selected = rememberedAccount(),
    authReady = initializeAccount();
  const previous = cachedAccountKey();
  let checking = true;
  if (previous)
    cachedPreview(previous)
      .then((cached) => {
        if (!checking || !cached) return;
        applyAppearance(cached.preferences.theme);
        root.inert = true;
        root.setAttribute('aria-busy', 'true');
        const local = {
          ...cached,
          tasks: cached.tasks.filter((t) => !t.trashedAt),
          notes: cached.notes.filter((n) => !n.trashedAt),
        };
        const route = page();
        const body =
          route === 'Goals'
            ? goals(local)
            : route === 'Journal'
              ? journal(local, limits)
              : route === 'Review'
                ? review(local, reviewDay, period, limits)
                : daily(local, day(), route === 'Plan', null);
        root.innerHTML = shell(route, '<p class="coach">Opening your saved account…</p>' + body);
      })
      .catch(() => {});
  const workspace = selected ? await authReady : null;
  checking = false;
  root.inert = false;
  root.removeAttribute('aria-busy');
  await openStore(workspace);
  if (!localStorage.getItem(draftPrefix() + 'started'))
    localStorage.setItem(draftPrefix() + 'started', Date.now());
  await dispatch({ type: 'history.compact' });
  await cmd('trash.purge');
  subscribe((state) => {
    storageHealth(state);
    render();
  });
  render();
  const shortcut = new URL(location.href).searchParams.get('action');
  if (requestedFocus) {
    const url = new URL(location.href);
    url.searchParams.delete('focus');
    history.replaceState(history.state, '', url);
    openRequestedFocus();
  }
  if (shortcut) {
    const url = new URL(location.href);
    url.searchParams.delete('action');
    history.replaceState(null, '', url);
    if (shortcut === 'capture') taskForm();
    if (shortcut === 'tomorrow') {
      planDay = addDays(dayKey(), 1);
      location.hash = 'Plan';
      render();
    }
  } else if (page() === 'Today' && !account() && !s().revision && !Object.keys(guideState()).length)
    openGuide(0);
  authReady.then(() => {
    if (startupMessage()) {
      const message = document.createElement('p');
      message.className = 'coach';
      message.textContent = startupMessage();
      document.querySelector('#app').before(message);
    }
    startSync();
  });
  startReminders({ s, flash, cmd, render, dialog });
  installUpdates().catch(() => flash('Offline loading is unavailable in this browser.'));
} catch (err) {
  if (damagedWorkspace() !== undefined) recoveryScreen(root, damagedWorkspace(), recoverFromBackup);
  else
    root.innerHTML =
      '<main><h1>Workspace unavailable</h1><p>' +
      e(err.message) +
      '</p><a href="">Try again</a></main>';
}
