import { parseCapture, repeatRules } from './planning.js';
import { dayKey } from './domain.js';
import { draftPrefix } from './store.js';
import { field, textarea, select, button as b, esc as e, goalSelect } from './ui.js';
export function createForms({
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
  reviewDate,
}) {
  function detailGroup(label, body) {
    return '<details class="task-detail"><summary>' + e(label) + '</summary>' + body + '</details>';
  }
  function taskForm(id = '', date = '', primary = false) {
    const t = task(id) || {};
    form(
      id ? 'Task details' : primary ? 'Choose your priority' : 'New task',
      field('Title', 'title', t.title, 'text', required) +
        field('Planned day', 'date', t.date ?? date, 'date', primary ? 'required' : '') +
        (primary ? field('First action', 'firstStep', t.firstStep) : '') +
        '<div class="detail-options">' +
        detailGroup(
          'First step',
          (primary ? '' : field('First action', 'firstStep', t.firstStep)) +
            textarea('Done when…', 'definition', t.definition) +
            field('I’ll start when…', 'cue', t.cue) +
            field('If I get stuck…', 'fallback', t.fallback) +
            field('Preparation', 'preparation', t.preparation),
        ) +
        detailGroup(
          'Time and repeat',
          field('Estimated minutes', 'estimate', t.estimate, 'number', number) +
            field('Start time', 'time', t.time, 'time') +
            select(
              'Remind at start while open',
              'remind',
              choices(['No', 'Yes']),
              t.remind ? 'Yes' : 'No',
            ) +
            field('Deadline', 'deadline', t.deadline, 'date') +
            (t.seriesId
              ? ''
              : select(
                  'Repeat',
                  'repeat',
                  [['', 'Does not repeat'], ...choices(repeatRules)],
                  t.repeat,
                )),
        ) +
        detailGroup(
          'Goal',
          goalSelect(s(), t.goalId) +
            select(
              'Milestone · optional',
              'milestoneId',
              [
                ['', 'No milestone'],
                ...s().goals.flatMap((g) =>
                  g.milestones
                    .filter((m) => !m.archived || m.id === t.milestoneId)
                    .map((m) => [m.id, g.title + ' · ' + m.title]),
                ),
              ],
              t.milestoneId,
            ),
        ) +
        detailGroup('Notes', textarea('Notes', 'notes', t.notes)) +
        '</div>',
      async (data) => {
        const next = await guarded('task.save', {
          ...data,
          ...(!id ? parseCapture(data.title, data.date) : {}),
          ...(data.time ? { time: data.time } : {}),
          ...(data.estimate ? { estimate: data.estimate } : {}),
          id,
          primary,
          remind: data.remind === 'Yes',
        });
        if (!id) {
          rememberCue(next.tasks.at(-1).id);
          render();
          gesture('listen');
        }
      },
      primary ? 'Save priority' : 'Save task',
      id
        ? `<div class="actions tools">${!t.archived && t.status !== 'done' ? b('Start', 'start', id) + b('Focus', 'focus-start', id) + b('Make priority', 'promote', id) + b('I’m stuck', 'stuck', id) : ''}${b(t.archived ? 'Restore' : 'Archive', 'archive', id)}${b('Delete', 'delete-task', id)}</div>`
        : '',
    );
  }
  function noteForm(id, kind = 'entry', suggestion = '') {
    const n = s().notes.find((x) => x.id === id) || {};
    const key = draftPrefix() + (id || kind);
    let draft = {};
    try {
      draft = JSON.parse(localStorage.getItem(key) || '{}');
    } catch {}
    form(
      id ? 'Edit entry' : kind === 'review' ? 'Record an adjustment' : 'Write an entry',
      textarea(
        'Your entry',
        'body',
        draft.body ?? n.body ?? suggestion,
        'required maxlength="20000"',
      ) +
        field(
          'Day',
          'day',
          draft.day || n.day || (kind === 'review' ? reviewDate() : dayKey()),
          'date',
          'required',
        ) +
        select(
          'Category',
          'kind',
          choices(['entry', 'win', 'lesson', 'idea', 'review']),
          draft.kind || n.kind || kind,
        ) +
        goalSelect(s(), draft.goalId ?? n.goalId),
      async (data) => {
        await guarded('note.save', { ...data, id });
        localStorage.removeItem(key);
      },
      'Save entry',
      id ? b('Delete entry', 'delete-note', id) : '',
    );
    dialog.querySelector('form').oninput = (ev) => {
      try {
        localStorage.setItem(
          key,
          JSON.stringify(Object.fromEntries(new FormData(ev.currentTarget))),
        );
      } catch {
        dialog.querySelector('[role=alert]').textContent =
          'Draft recovery unavailable. Save this entry before leaving.';
      }
    };
  }
  function routines(id) {
    const r = s().routines.find((r) => r.id === id) || {};
    form(
      id ? 'Edit routine' : 'New routine',
      field('Routine', 'title', r.title, 'text', required) +
        select('Measure', 'kind', choices(['count', 'minutes', 'check']), r.kind) +
        select('Frequency', 'period', choices(['daily', 'weekly']), r.period) +
        field('Target per period', 'target', r.target || 1, 'number', 'required min="1"') +
        field('Standard amount', 'step', r.step || 1, 'number', 'required min="1"') +
        field('Minimum version', 'minimum', r.minimum) +
        field('Unit', 'unit', r.unit || 'times') +
        field('Cue', 'cue', r.cue) +
        `<fieldset><legend>Scheduled weekdays (optional)</legend>${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d, i) => `<label><input type="checkbox" name="w${i}" ${r.weekdays?.includes(i) ? 'checked' : ''}>${d}</label>`).join('')}</fieldset>` +
        goalSelect(s(), r.goalId),
      (data) =>
        guarded('routine.save', {
          ...data,
          id,
          weekdays: [0, 1, 2, 3, 4, 5, 6].filter((i) => data['w' + i]),
        }),
      'Save routine',
      id
        ? b(r.paused ? 'Resume routine' : 'Pause routine', 'routine-pause', id) +
            b(r.archived ? 'Restore routine' : 'Archive routine', 'routine-archive', id) +
            b('Delete routine', 'routine-delete', id)
        : '',
    );
  }
  return { taskForm, noteForm, routines };
}
