import { snapshot, draftPrefix, savePipBatch, undoPipBatch, canUndoPip } from './store.js';
import { account } from './cloud.js';
import { dayKey, addDays, uid } from './domain.js';
import { esc as e, field, textarea, button, displayDate } from './ui.js';
import {
  purposes,
  localPreview,
  validatePreview,
  periodRange,
  MAX_CONTEXT,
  MAX_NOTE,
} from './pip-model.js';

const help = {
  plan: 'What would you like to do? Include a day or a deadline if it matters.',
  change: 'What changed, and what would you like to protect?',
  evening: 'What happened today? Your original words will go in Journal.',
  review: 'Choose the activity you want to look back on.',
  dependencies: 'Check for work scheduled after a deadline, or ask cloud AI about dependencies.',
  lesson: 'Where would you like to try this lesson?',
};
const choice = (name, val, label, checked) =>
  '<label class="pip-choice"><input type="radio" name="' +
  name +
  '" value="' +
  e(val) +
  '" ' +
  (checked ? 'checked' : '') +
  '><span>' +
  e(label) +
  '</span></label>';
const check = (name, label, on) =>
  '<label class="pip-check"><input type="checkbox" name="' +
  name +
  '" ' +
  (on ? 'checked' : '') +
  '><span>' +
  e(label) +
  '</span></label>';
const endpoint = () => document.querySelector('meta[name="daymark-pip-endpoint"]')?.content || '';
const dayLabel = (d) => displayDate(d, { month: 'short', day: 'numeric', year: 'numeric' });
function dateField(name, label, value, day) {
  return (
    '<div class="pip-date"><small>' +
    label +
    '</small><input type="hidden" name="' +
    name +
    '" value="' +
    e(value) +
    '"><button type="button" data-calendar="pip-' +
    name +
    '" data-unit="day" data-day-value="' +
    e(value || day) +
    '" aria-label="' +
    label +
    '">' +
    e(value ? dayLabel(value) : 'Choose date') +
    '</button><button type="button" class="quiet" data-clear-date="' +
    name +
    '" aria-label="Clear ' +
    label +
    '">Clear</button></div>'
  );
}
export function pickedPipDate(scope, value) {
  const input = document.querySelector('#dialog input[name="' + CSS.escape(scope.slice(4)) + '"]');
  if (!input) return;
  input.value = value;
  const b = input.nextElementSibling;
  b.dataset.dayValue = value || dayKey();
  b.textContent = value ? dayLabel(value) : 'Choose date';
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
function candidates(mode, state, day, period, lessonId) {
  if (mode === 'plan') return [];
  if (mode === 'review') {
    const [start, end] = periodRange(day, period);
    return state.activities
      .filter((a) => a.day >= start && a.day <= end)
      .slice()
      .reverse()
      .map((a) => ({
        id: a.id,
        title: (a.kind + ' · ' + a.label + (a.detail ? ' · ' + a.detail : '')).slice(0, 500),
        date: a.day,
        deadline: '',
        record: a,
      }));
  }
  if (mode === 'lesson')
    return state.notes
      .filter((n) => !n.trashedAt && n.id === lessonId && n.kind === 'lesson')
      .map((n) => ({ id: n.id, title: n.body.slice(0, 500), date: n.day, deadline: '' }));
  return state.tasks
    .filter((t) => !t.archived && t.status !== 'done')
    .sort(
      (a, b) =>
        Number(b.date === day) - Number(a.date === day) || Number(b.priority) - Number(a.priority),
    );
}

async function cloudRows(request, signal) {
  const user = account();
  if (!user || !endpoint())
    throw Error('Cloud Pip is unavailable. Choose On this device to continue.');
  let res;
  try {
    res = await fetch(endpoint(), {
      method: 'POST',
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + (await user.getIdToken()),
      },
      body: JSON.stringify(request),
    });
  } catch {
    throw Error(
      'Cloud Pip could not connect. Your note is here. Choose On this device or try again.',
    );
  }
  if (!res.ok)
    throw Error(
      res.status === 429
        ? 'Cloud Pip is busy. Keep your draft and try again, or choose On this device.'
        : 'Cloud Pip is unavailable. Your draft is here. Try On this device.',
    );
  return validatePreview(request, await res.json());
}

export function openPip({ mode, day, period = 'week', lessonId, form, dialog, flash, close }) {
  const source =
    mode === 'review'
      ? 'Selected activity'
      : mode === 'lesson'
        ? 'Selected lesson'
        : 'Selected tasks';
  const key = draftPrefix() + 'pip:' + mode + ':' + day + (lessonId ? ':' + lessonId : '');
  const read = () => {
    try {
      return localStorage.getItem(key) || '';
    } catch {
      return '';
    }
  };
  function remember(note) {
    try {
      if (note) localStorage.setItem(key, note);
      else localStorage.removeItem(key);
    } catch {
      /* The open sheet still holds the text. */
    }
  }
  function compose(text = read(), previous) {
    const state = snapshot(),
      pool = candidates(mode, state, day, period, lessonId);
    const enabled = Boolean(endpoint() && account());
    let items = pool.length
      ? '<details class="pip-context" ' +
        (mode === 'review' || mode === 'lesson' ? 'open' : '') +
        '><summary>' +
        source +
        '</summary>' +
        pool
          .map((x, i) =>
            check(
              'item' + i,
              x.title,
              previous ? previous.has(x.id) : i < (mode === 'review' ? 10 : 6),
            ),
          )
          .join('') +
        '</details>'
      : '';
    const optional = ['review', 'dependencies'].includes(mode);
    const prompt = textarea(
      optional ? 'Question (optional)' : mode === 'lesson' ? 'Situation' : 'Your note',
      'note',
      text,
      'maxlength="' + MAX_NOTE + '" ' + (optional ? '' : 'required') + ' rows="3"',
    );
    const engine = enabled
      ? '<fieldset class="pip-options"><legend>Process this preview</legend>' +
        choice('engine', 'local', 'On this device', true) +
        choice('engine', 'cloud', 'Use Groq once', false) +
        '</fieldset><small>Cloud sends this note and the checked records to Groq.</small>'
      : '<small>On-device preview · Edit the suggestions before saving.</small>';
    const undo = canUndoPip() ? button('Undo last Pip save', 'pip-undo', '', 'quiet') : '';
    form(
      purposes[mode],
      '<p>' + e(help[mode]) + '</p>' + prompt + items + engine,
      async (data) => {
        const selected = pool.filter((x, i) => data['item' + i] === 'on');
        if (selected.length > MAX_CONTEXT)
          throw Error('Select up to ' + MAX_CONTEXT + ' records for this preview.');
        const note = data.note.trim();
        const req = {
          mode,
          day,
          note,
          items: selected.map((x, i) => ({
            ref: String(i + 1),
            title: x.title,
            date: x.date || '',
            deadline: x.deadline || '',
          })),
        };
        const revision = state.revision;
        const controller = new AbortController(),
          expire = setTimeout(() => controller.abort(), 26000);
        const stop = () => controller.abort();
        dialog.addEventListener('close', stop, { once: true });
        const submitBtn = dialog.querySelector('[type=submit]');
        submitBtn.disabled = true;
        submitBtn.textContent = 'Preparing preview…';
        let rows;
        try {
          rows =
            data.engine === 'cloud'
              ? await cloudRows(req, controller.signal)
              : localPreview(req, state.preferences.pipWishesInbox);
        } finally {
          clearTimeout(expire);
          dialog.removeEventListener('close', stop);
          submitBtn.disabled = false;
          submitBtn.textContent = 'Review preview';
        }
        if (!dialog.open || controller.signal.aborted) return 'next-form';
        if (state.preferences.pipWishesInbox)
          rows = rows.map((row) =>
            row.action === 'create' && /\bi(?:['’]d| would) like\b/i.test(row.quote)
              ? { ...row, date: '' }
              : row,
          );
        preview(req, selected, rows, revision);
        return 'next-form';
      },
      'Review preview',
      undo,
    );
    const input = dialog.querySelector('[name=note]');
    input.oninput = () => remember(input.value);
  }
  function preview(req, selected, rows, revision) {
    const lookup = (ref) => selected[Number(ref) - 1];
    const back = () => compose(req.note, new Set(selected.map((x) => x.id)));
    const insights = ['review', 'lesson', 'dependencies'].includes(mode);
    if (insights) {
      const facts = rows
        .map((r) => {
          const item = lookup(r.ref),
            record = item.record;
          const detail = record
            ? '<details><summary>View source activity</summary><p>' +
              e(record.label) +
              '</p><small>' +
              e(dayLabel(record.day)) +
              ' · ' +
              e(record.kind) +
              '</small>' +
              (record.detail ? '<p>' + e(record.detail) + '</p>' : '') +
              '</details>'
            : '<small>' + e(item.title) + '</small>';
          return (
            '<div class="pip-proposal"><strong>' + e(r.title) + '</strong>' + detail + '</div>'
          );
        })
        .join('');
      const empty =
        mode === 'dependencies'
          ? 'No conflict found in the selected records.'
          : mode === 'lesson'
            ? 'Select a lesson to practise.'
            : 'No activity selected for this period.';
      const answer =
        mode === 'lesson' && rows.length
          ? textarea('Your answer', 'answer', '', 'required maxlength="180"')
          : '';
      form(
        purposes[mode],
        (facts || '<p>' + empty + '</p>') + answer,
        answer
          ? async (data) => {
              await savePipBatch(
                [
                  {
                    type: 'task.save',
                    title: data.answer,
                    date: day,
                    notes: 'From my lesson: ' + selected[0].title,
                  },
                ],
                revision,
                uid(),
              );
              remember('');
            }
          : null,
        'Add my answer to Today',
        '<button type="button" data-pip-back>Back</button>',
      );
      dialog.querySelector('[data-pip-back]').onclick = back;
      return;
    }
    const suggestions = new Map(rows.filter((r) => r.ref).map((r) => [r.ref, r]));
    // Keep every chosen task editable, including those for which the model abstained.
    const entries = [
      ...rows.filter((r) => r.action === 'create'),
      ...req.items.map(
        (x) => suggestions.get(x.ref) || { ...x, action: 'keep', quote: '', title: x.title },
      ),
    ];
    if (mode === 'change' && !entries.some((r) => r.action === 'create'))
      entries.unshift({ action: 'create', ref: '', title: '', quote: '', date: day, deadline: '' });
    const body = entries
      .map((r, i) => {
        if (r.action === 'create')
          return (
            '<fieldset class="pip-proposal"><legend>New task</legend>' +
            field('Title', 'title' + i, r.title, 'text', 'maxlength="180"') +
            (r.quote ? '<small>“' + e(r.quote) + '”</small>' : '') +
            check('use' + i, 'Add this task', !!r.title) +
            '<details><summary data-schedule="' +
            i +
            '">Schedule and priority</summary><div class="pip-dates">' +
            dateField('date' + i, 'Plan date', r.date, day) +
            dateField('due' + i, 'Deadline', r.deadline, day) +
            '</div>' +
            check('priority' + i, 'Make daily priority', false) +
            '</details></fieldset>'
          );
        const opts =
          mode === 'change'
            ? [
                ['keep', 'Protect / keep'],
                ['move', 'Move'],
              ]
            : [
                ['keep', 'Unchanged'],
                ['partial', 'In progress'],
                ['done', 'I finished it'],
                ['other', 'Handled by someone else'],
              ];
        return (
          '<fieldset class="pip-proposal"><legend>' +
          e(lookup(r.ref).title) +
          '</legend>' +
          (r.quote && r.quote !== lookup(r.ref).title
            ? '<small>“' + e(r.quote) + '”</small>'
            : '') +
          '<div class="pip-options">' +
          opts.map(([v, l]) => choice('status' + i, v, l, v === r.action)).join('') +
          '</div>' +
          (mode === 'change'
            ? '<div data-move-date="' +
              i +
              '">' +
              dateField(
                'date' + i,
                'Move to',
                r.action === 'move' ? r.date : addDays(day, 1),
                day,
              ) +
              '</div>'
            : '') +
          '</fieldset>'
        );
      })
      .join('');
    const wish = /\bi(?:['’]d| would) like\b/i.test(req.note) && mode === 'plan';
    form(
      mode === 'evening'
        ? 'Does this match your day?'
        : mode === 'change'
          ? 'Review the revised plan'
          : 'Your plan',
      '<blockquote class="pip-note">' +
        e(req.note) +
        '</blockquote>' +
        body +
        (!body && mode === 'plan'
          ? '<p>No tasks found. Go back and enter one short action per line.</p>'
          : '') +
        (wish
          ? check(
              'wishes',
              'Remember to leave “I’d like to” ideas unscheduled',
              snapshot().preferences.pipWishesInbox,
            )
          : '') +
        (mode === 'change' ? '<p class="muted" data-plan-impact aria-live="polite"></p>' : '') +
        (mode === 'evening' ? '<small>Your original note will be saved in Journal.</small>' : ''),
      async (data) => {
        if (day !== dayKey() && mode === 'evening')
          throw Error('The date changed. Reopen the check-in to record the right day.');
        const commands = [],
          priorities = new Set();
        entries.forEach((r, i) => {
          if (r.action === 'create') {
            if (data['use' + i] !== 'on') return;
            const date = data['date' + i] || '',
              primary = data['priority' + i] === 'on';
            if (primary && (!date || priorities.has(date)))
              throw Error('Choose one priority per planned day.');
            if (date && data['due' + i] && date > data['due' + i])
              throw Error('The plan date falls after the deadline. Adjust the dates to continue.');
            if (primary) priorities.add(date);
            commands.push({
              type: 'task.save',
              title: data['title' + i],
              date,
              deadline: data['due' + i] || '',
              primary,
            });
            return;
          }
          const item = lookup(r.ref),
            status = data['status' + i];
          if (status === 'move') {
            const date = data['date' + i];
            if (!date) throw Error('Choose a date for the moved task.');
            if (item.deadline && date > item.deadline)
              throw Error('The move would put “' + item.title + '” after its deadline.');
            if (date !== item.date)
              commands.push({ ...item, type: 'task.save', id: item.id, date });
          } else if (status === 'partial')
            commands.push({ type: 'task.progress', id: item.id, detail: r.quote || '' });
          else if (status === 'done' || status === 'other')
            commands.push({
              type: 'task.toggle',
              id: item.id,
              status: 'done',
              handledByOther: status === 'other',
            });
        });
        if (mode === 'evening' || mode === 'change')
          commands.push({
            type: 'note.save',
            kind: mode === 'evening' ? 'entry' : 'review',
            day,
            body: req.note,
          });
        if (wish && !!snapshot().preferences.pipWishesInbox !== (data.wishes === 'on'))
          commands.push({ type: 'preferences', pipWishesInbox: data.wishes === 'on' });
        if (!commands.length) throw Error('Choose a task to add, or go back to edit your note.');
        await savePipBatch(commands, revision, uid());
        remember('');
        close(true);
        flash(
          mode === 'evening' ? 'Evening saved in Journal' : 'Plan saved',
          button('Undo', 'pip-undo'),
        );
        return 'next-form';
      },
      mode === 'evening' ? 'Save evening' : 'Apply plan',
      '<button type="button" data-pip-back>Back to note</button>',
    );
    dialog.querySelector('[data-pip-back]').onclick = back;
    const previewForm = dialog.querySelector('form');
    function updateDetails() {
      const data = new FormData(previewForm);
      for (const label of previewForm.querySelectorAll('[data-schedule]')) {
        const i = label.dataset.schedule,
          date = data.get('date' + i),
          due = data.get('due' + i);
        label.textContent =
          [
            date ? 'Planned ' + dayLabel(date) : '',
            due ? 'Due ' + dayLabel(due) : '',
            data.has('priority' + i) ? 'Priority' : '',
          ]
            .filter(Boolean)
            .join(' · ') || 'Schedule and priority';
      }
      for (const group of previewForm.querySelectorAll('[data-move-date]'))
        group.hidden = data.get('status' + group.dataset.moveDate) !== 'move';
    }
    previewForm.addEventListener('input', updateDetails);
    updateDetails();
    dialog
      .querySelectorAll('[data-clear-date]')
      .forEach((b) => (b.onclick = () => pickedPipDate('pip-' + b.dataset.clearDate, '')));
    if (mode === 'change') {
      const impact = dialog.querySelector('[data-plan-impact]');
      const summarize = () => {
        const data = new FormData(dialog.querySelector('form')),
          moves = new Map();
        entries.forEach((r, i) => {
          if (data.get('status' + i) === 'move') moves.set(lookup(r.ref).id, data.get('date' + i));
        });
        const days = new Set([day, ...moves.values()]);
        const lines = [];
        for (const d of days) {
          if (!d) continue;
          const tasks = snapshot().tasks.filter(
            (t) => !t.archived && t.status !== 'done' && (moves.get(t.id) ?? t.date) === d,
          );
          const known = tasks.reduce((n, t) => n + (t.estimate || 0), 0),
            budget = snapshot().days?.[d]?.budget;
          const blocks = tasks
            .filter((t) => t.time)
            .map((t) => {
              const [h, m] = t.time.split(':').map(Number);
              return [60 * h + m, 60 * h + m + t.estimate];
            })
            .sort((a, b) => a[0] - b[0]);
          const overlap = blocks.some((block, i) => i > 0 && block[0] < blocks[i - 1][1]);
          const extra = entries.filter(
            (r, i) => r.action === 'create' && data.has('use' + i) && data.get('date' + i) === d,
          ).length;
          const unknown = tasks.filter((t) => !t.estimate).length + extra;
          lines.push(
            dayLabel(d) +
              ' · ' +
              known +
              ' min estimated' +
              (budget ? ' of ' + budget + ' available' : '') +
              (unknown ? ' · ' + unknown + ' without estimates' : '') +
              (overlap ? ' · Overlapping time blocks' : ''),
          );
        }
        impact.textContent = lines.join(' / ');
      };
      dialog.querySelector('form').addEventListener('input', summarize);
      summarize();
    }
  }
  compose();
}
export { undoPipBatch };
