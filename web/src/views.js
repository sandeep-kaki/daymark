import { calendarPanel } from './calendar-overlay.js';
import { periodInsights } from './planning.js';
import { pip, pipLine, pipAction } from './pip.js';
import { dayKey, addDays, weekStart, routineProgress, elapsedMs } from './domain.js';
import { esc as e, button as b, icon, displayDate, empty } from './ui.js';
export const screens = ['Today', 'Plan', 'Goals', 'Journal', 'Review'];
export const destinations = ['Today', 'Plan', 'Journal'];
export const parentPage = (page) => ({ Goals: 'Plan', Review: 'Journal' })[page] || page;
const symbols = ['sunrise', 'agenda', 'notebook'];
export function navigationLinks(page) {
  return destinations
    .map(
      (p, i) =>
        `<a href="#${p}" ${p === parentPage(page) ? 'aria-current="page"' : ''}>${icon(symbols[i])}${p}</a>`,
    )
    .join('');
}
export function shell(page, body) {
  const family = parentPage(page);
  const siblings =
    family === 'Plan' ? ['Plan', 'Goals'] : family === 'Journal' ? ['Journal', 'Review'] : [];
  const sections = siblings.length
    ? '<nav class="section-switch" aria-label="' +
      family +
      ' sections"><span class="segment-lens" aria-hidden="true"></span>' +
      siblings
        .map(
          (name) =>
            '<a href="#' +
            name +
            '"' +
            (page === name ? ' aria-current="page"' : '') +
            '>' +
            name +
            '</a>',
        )
        .join('') +
      '</nav>'
    : '';
  const nextMode = document.documentElement.style.colorScheme === 'dark' ? 'light' : 'dark';
  return `
  <header>
   <div class="masthead">
    <button type="button" class="menu-button quiet" data-action="menu" aria-label="Open navigation" aria-haspopup="dialog" aria-controls="navigation">${icon('menu')}</button>
    <span class="wordmark">Daymark</span><span class="current-page">${e(page)}</span>
    <nav class="desktop-nav" aria-label="Main navigation">${navigationLinks(page)}</nav>
   </div>
   <div class="account-tools"><button type="button" class="speak-action" data-action="voice" aria-haspopup="dialog">${icon('mic')} Speak</button><button type="button" class="quiet" data-action="search" aria-label="Search Daymark" title="Search Daymark (/)">${icon('search')}</button>
    <button class="quiet account-button" type="button" data-action="account" aria-label="Account" title="Account and sync">${icon('account')}<span class="account-label">Account</span><small data-cloud-status></small></button>
    <button class="quiet mode-toggle" type="button" data-action="appearance-mode" aria-label="Switch to ${nextMode} mode" title="Switch to ${nextMode} mode">${icon(nextMode === 'dark' ? 'moon' : 'sun')}</button>
    <button class="quiet" type="button" data-action="settings" aria-label="Settings">${icon('settings')}<span class="settings-label">Settings</span></button>
   </div>
  </header>
  <main><article>${sections}${body}</article>
 </main>`;
}
const title = (label, heading, actions = '') =>
  `<section class="heading"><div><small>${e(label)}</small><h1>${e(heading)}</h1></div><div class="actions">${actions}</div></section>`;
const section = (name, body, action = '') =>
  `<section class="panel"><div class="line"><h2>${e(name)}</h2>${action}</div>${body}</section>`;
const fold = (name, content) =>
  `<details class="module-fold" data-module="${e(name)}"><summary>${e(name)}</summary><div class="module-body">${content}</div></details>`;
const muted = (s) => `<p class="muted">${e(s)}</p>`;
export function taskRow(t) {
  const done = t.status === 'done';
  return `<div class="row checklist-row"><button class="task-check" ${t.archived ? '' : `role="checkbox" aria-checked="${done}"`} data-action="${t.archived ? 'edit' : done ? 'reopen' : 'complete'}" data-id="${e(t.id)}" aria-label="${e((t.archived ? 'Edit ' : done ? 'Reopen ' : 'Complete ') + t.title)}"><span aria-hidden="true">${done ? icon('check') : ''}</span></button><button class="item" data-action="edit" data-id="${e(t.id)}"><strong>${e(t.title)}</strong><small>${e([t.archived ? 'Archived' : t.status === 'partial' ? 'Partial progress' : done ? (t.handledByOther ? 'Handled by someone else' : 'Completed') : t.date ? displayDate(t.date) : 'Inbox', t.time, t.estimate ? t.estimate + ' min estimated' : ''].filter(Boolean).join(' · '))}</small></button></div>`;
}
function routines(s, day, manage) {
  return (
    s.routines
      .filter(
        (r) =>
          (manage ? s.showArchived || !r.archived : !r.archived) &&
          (manage ||
            (!r.paused &&
              (!r.weekdays?.length || r.weekdays.includes(new Date(day + 'T12:00').getDay())))),
      )
      .map((r) => {
        const p = routineProgress(s, r, day);
        return `<div class="row"><div class="grow"><strong>${e(r.title)}</strong><small>${r.archived ? 'Archived · ' : r.paused ? 'Paused · ' : r.restDays?.includes(day) ? 'Rest · ' : ''}${p.value} / ${r.target} ${e(r.unit)} · ${r.period}${r.minimum ? ' · Minimum ' + e(r.minimum) : ''}</small></div>${!r.paused && !r.archived ? b('Log', 'log-routine', r.id) : ''}${manage ? b('Edit', 'routine', r.id) : ''}</div>`;
      })
      .join('') || muted('No routines scheduled.')
  );
}
function calendarButton(scope, day, label, text, period = 'day') {
  return `<button type="button" class="plan-picker" data-calendar="${scope}" data-day-value="${day}" data-unit="${period}" aria-haspopup="dialog" aria-controls="daymark-calendar" aria-label="${e(label + ' ' + text)}">${icon('plan')}<span>${e(text)}</span>${icon('chevron', 'picker-caret')}</button>`;
}
export function daily(s, day, plan, cue) {
  const today = dayKey(),
    tasks = s.tasks.filter((t) => t.date === day && !t.archived),
    p = tasks.find((t) => t.priority && t.status !== 'done'),
    d = s.days?.[day] || {};
  const open = tasks.filter((t) => t.status !== 'done'),
    known = open.reduce((n, t) => n + (t.estimate || 0), 0),
    unknown = open.filter((t) => !t.estimate).length;
  const blocks = open.filter((t) => t.time).sort((a, b) => a.time.localeCompare(b.time));
  const start = (t) => +t.time.slice(0, 2) * 60 + +t.time.slice(3);
  const overlap = blocks.some((t, i) =>
    blocks.slice(0, i).some((a) => start(a) + a.estimate > start(t)),
  );
  const planActions = plan ? b('Add task', 'dated', '', 'primary', 'plus') : '';
  let body =
    (plan ? '' : '<section class="morning-panel">') +
    title(
      displayDate(day, { weekday: 'long', month: 'long', day: 'numeric' }),
      plan ? 'Plan your day' : day === today ? 'Your morning.' : 'Tomorrow',
      planActions,
    );
  if (plan)
    body += pipLine(
      s.preferences.showCompanion !== false,
      'listen',
      open.length
        ? `You have ${open.length} open ${open.length === 1 ? 'task' : 'tasks'} planned. Make room for the first one.`
        : 'What could you set up now to make this day easier?',
      'Plan',
    );
  body += plan
    ? `<div class="date">${calendarButton('plan', day, 'Plan for', displayDate(day, { month: 'short', day: 'numeric', year: 'numeric' }))}</div>`
    : `<div class="switch">${b('Today', 'today', '', day === today ? 'selected' : 'quiet')}${s.preferences.showTomorrow ? b('Tomorrow', 'tomorrow', '', day === today ? 'quiet' : 'selected') : ''}</div>`;
  if (!plan)
    body +=
      '<form class="quick-task"><input name="title" required maxlength="180" aria-label="New task for this day" placeholder="What matters ' +
      (day === today ? 'today' : 'tomorrow') +
      '?"><button class="primary" type="submit">Add</button></form>';
  if (!plan)
    body += fold(
      'Task options',
      '<div class="actions">' +
        b('Capture task', 'new') +
        b('Plan with Pip', 'pip-plan', '', 'quiet', 'spark') +
        (day === today && open.length ? b('My day changed', 'pip-change', '', 'quiet') : '') +
        '</div>',
    );
  if (plan)
    body += fold(
      'Planning tools',
      '<div class="actions">' +
        b('Day settings', 'day-settings') +
        b('Check my plan', 'pip-dependencies', '', 'quiet', 'spark') +
        '</div>',
    );
  const completedIds = new Set(tasks.filter((t) => t.status === 'done').map((t) => t.id));
  const finished =
    !plan &&
    !p &&
    !d.rest &&
    s.activities.findLast(
      (a) =>
        a.kind === 'completed' &&
        a.previous?.priority &&
        a.day === day &&
        completedIds.has(a.entityId),
    );
  const captured = cue?.day === day ? s.tasks.find((t) => t.id === cue.id && !t.archived) : null;
  const next = !plan && !p && !d.rest && !finished ? open[0] : null;
  const heading =
    p?.title ||
    next?.title ||
    (d.rest
      ? 'Rest day'
      : finished
        ? finished.label
        : plan
          ? 'What would make this day meaningful?'
          : 'Choose one thing that matters.');
  const label = finished ? 'Priority completed' : next ? 'Up next' : 'Daily priority';
  const companion = !plan && s.preferences.showCompanion !== false;
  const message = s.focus
    ? s.focus.running
      ? 'One task for this session.'
      : 'Take your time. Resume when you’re ready.'
    : captured?.status === 'done'
      ? 'What helped you finish this one?'
      : captured?.firstStep ||
        p?.firstStep ||
        next?.firstStep ||
        (finished
          ? 'What helped you finish this one?'
          : d.rest
            ? 'Leave room for a slower day.'
            : 'Add one thing you’d like to do today.');
  const showCue =
    !plan && (companion || s.preferences.coach !== 'off' || p?.firstStep || next?.firstStep);
  const caption = s.focus
    ? 'Focus'
    : captured?.status === 'done'
      ? 'Reflection'
      : captured && captured.id !== (p || next)?.id
        ? 'First step · ' + captured.title
        : p || next
          ? 'First step'
          : finished
            ? 'Reflection'
            : 'Pip';
  const guidance = showCue
    ? `<div class="pip-guidance"><div><small>${e(caption === 'Pip' && !companion ? 'Today' : caption)}</small><p class="pip-message">${e(message)}</p>${companion ? pipAction('Today') : ''}${captured && !finished && captured.status === 'done' ? b('Write a reflection', 'note') : ''}</div></div>`
    : '';
  let actions;
  if (p) {
    actions =
      b('Start', 'start', p.id, 'primary', 'play') +
      b('Complete', 'complete', p.id, 'secondary', 'check') +
      b('I’m stuck', 'stuck', p.id) +
      b('Edit', 'edit', p.id);
  } else if (next) {
    actions =
      b('Start', 'start', next.id, 'primary', 'play') +
      b('Choose one thing', 'choose', '', 'quiet', 'star');
  } else if (finished) {
    actions =
      b('Write a reflection', 'note', '', 'primary', 'journal') +
      b('Choose another priority', 'choose');
  } else {
    actions =
      b('Choose one thing', 'choose', '', 'primary', 'plus') +
      (d.rest ? '' : b('Rest day', 'rest'));
  }
  body += `<section class="priority ${companion ? 'pip-perch' : ''}"><div class="priority-copy"><small>${icon(finished ? 'check' : 'star')} ${label}</small><h2>${e(heading)}</h2>${p?.definition ? muted('Done when · ' + p.definition) : ''}${plan && p?.firstStep ? `<div class="first"><small>First step</small>${e(p.firstStep)}</div>` : ''}<div class="actions">${actions}</div>${guidance}</div>${companion ? pip(s.focus ? 'focus' : 'rest') : ''}</section>`;
  if (!d.rest && s.preferences.coach !== 'off' && s.preferences.dismissedDay !== today) {
    const deferrals = p
      ? s.activities.filter(
          (a) =>
            a.kind === 'rescheduled' &&
            a.entityId === p.id &&
            a.day >= addDays(today, -6) &&
            a.day <= today,
        ).length
      : 0;
    const prompt =
      d.budget && known > d.budget
        ? 'Your plan exceeds your time budget.'
        : deferrals >= 2
          ? 'You moved this priority twice this week. Would a smaller commitment fit?'
          : p && !p.firstStep
            ? s.preferences.coach === 'direct'
              ? 'Choose your first action.'
              : 'A first step could make this easier to start.'
            : null;
    if (prompt)
      body += `<div class="coach">${icon('spark')}<span>${prompt}</span>${b(p ? 'Adjust task' : 'Adjust budget', p ? 'edit' : 'day-settings', p?.id)}${b('Dismiss', 'dismiss')}</div>`;
  }
  if (overlap) body += muted('Two planned time blocks overlap. Edit a task to adjust its start.');
  const supporting = tasks.filter((t) => t !== p);
  if ((plan && open.length) || supporting.length) {
    const budget = plan
      ? muted(
          `${known} min estimated${d.budget ? ' / ' + d.budget + ' available' : ''}${unknown ? ' · ' + unknown + ' without estimates' : ''}`,
        )
      : '';
    body += section(
      'Day checklist',
      budget + (supporting.map(taskRow).join('') || muted('No supporting tasks for this day.')),
    );
  }
  if (!plan) body += '</section>';
  if (!plan && s.focus) {
    const f = s.focus;
    body += section(
      'Focus',
      `<strong>${e(s.tasks.find((t) => t.id === f.taskId)?.title)}</strong><p>${e(s.tasks.find((t) => t.id === f.taskId)?.firstStep)}</p><p><time id="elapsed">${Math.floor(elapsedMs(f) / 60000)} min elapsed</time> · ${f.running ? 'Running' : 'Paused'}</p>${b(f.running ? 'Pause' : 'Resume', f.running ? 'focus.pause' : 'focus.resume')}${b('Extend 5 min', 'focus.extend')}${b('Finish session', 'focus.finish')}${b('Complete', 'complete', f.taskId)}`,
    );
  }
  const weekday = new Date(day + 'T12:00').getDay();
  if (
    !plan &&
    s.preferences.showRoutines &&
    s.routines.some(
      (r) => !r.paused && !r.archived && (!r.weekdays?.length || r.weekdays.includes(weekday)),
    )
  )
    body += section('Routines', routines(s, day, false));
  if (plan)
    return (
      body +
      calendarPanel(day) +
      fold(
        'Routines',
        b('New routine', 'routine') +
          b(s.showArchived ? 'Hide archived' : 'Show archived', 'show-archived') +
          routines(s, day, true),
      ) +
      fold(
        'Task library',
        `<div class="actions">${b('Inbox', 'inbox')}${b('All tasks', 'all')}${b('Unfinished from earlier', 'missed')}</div>`,
      )
    );
  return body;
}
export function goals(s) {
  return (
    title(
      'Longer-term direction',
      'Goals',
      s.goals.length ? b('New goal', 'goal', '', 'primary', 'plus') : '',
    ) +
    pipLine(
      s.preferences.showCompanion !== false,
      'rest',
      s.goals.length
        ? 'Which milestone would move a goal forward this week?'
        : 'Pick one outcome you’d be proud to reach.',
      'Goals',
    ) +
    (s.goals.some((g) => g.archived || g.milestones.some((m) => m.archived))
      ? b(s.showArchived ? 'Hide archived' : 'Show archived', 'show-archived')
      : '') +
    (s.goals
      .filter((g) => s.showArchived || !g.archived)
      .map((g) =>
        section(
          g.title,
          muted(g.why) +
            muted(
              [g.archived ? 'Archived' : g.state || 'active', g.date].filter(Boolean).join(' · '),
            ) +
            g.milestones
              .filter((m) => s.showArchived || !m.archived)
              .map(
                (m) =>
                  `<div class="row"><span class="grow">${e(m.title)}${m.week ? muted('Week of ' + displayDate(m.week)) : ''}</span>${b('Revise', 'milestone-edit', m.id)}${b(m.done ? 'Achieved' : 'Mark achieved', 'milestone-toggle', m.id)}</div>`,
              )
              .join('') +
            `<div class="actions">${b('Add milestone', 'milestone', g.id)}</div>${fold('Manage goal · ' + g.title, b('Edit goal', 'goal', g.id) + b('Update status', 'goal-state', g.id))}` +
            evidence(s, g.id),
        ),
      )
      .join('') ||
      empty(
        'What would you like to work toward?',
        'Choose an outcome you’ll recognize when it happens.',
        'goal',
        'New goal',
        'goal',
      ))
  );
}
function evidence(s, id) {
  const key = 'evidence-' + id;
  const facts = s.activities.filter(
    (a) => a.goalId === id || s.tasks.some((t) => t.id === a.entityId && t.goalId === id),
  );
  return facts.length
    ? '<details data-module="' +
        e(key) +
        '"><summary>Linked activity (' +
        facts.length +
        ')</summary>' +
        grouped(facts, fact, s.limits?.[key] || 50, key) +
        '</details>'
    : '';
}
function fact(a) {
  return `<div class="record"><small>${e(displayDate(a.day))} · ${e(a.kind)}${a.rollupIds?.length ? ' ×' + a.rollupIds.length : ''}</small><strong>${e(a.label)}</strong>${a.detail ? muted(a.detail) : ''}${a.from !== undefined ? muted((a.from || 'Inbox') + ' → ' + (a.to || 'Inbox')) : ''}${a.original ? muted('Previous scope · ' + a.original + ' ' + (a.previousDefinition || '')) : ''}${a.minutes ? muted(a.minutes + ' min worked') : ''}</div>`;
}
function note(n) {
  const original =
    n.voiceTranscript && n.voiceTranscript !== n.body
      ? '<details><summary>Original dictation</summary><p>' +
        e(n.voiceTranscript) +
        '</p></details>'
      : '';
  return `<div class="record"><small>${e(displayDate(n.day))} · ${e(n.kind)}</small><p>${e(n.body)}</p>${original}<div class="actions">${b('Edit', 'note', n.id)}${n.kind === 'lesson' ? b('Practise this lesson', 'pip-lesson', n.id) : ''}${!n.convertedTaskId ? b('Create follow-up', 'follow', n.id) : ''}</div></div>`;
}
function grouped(items, render, limit, key) {
  const sorted = [...items].reverse().sort((a, b) => b.day.localeCompare(a.day));
  let last = '';
  return (
    sorted
      .slice(0, limit)
      .map((item) => {
        const heading =
          item.day === last
            ? ''
            : '<h3>' +
              e(
                displayDate(item.day, {
                  weekday: 'short',
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                }),
              ) +
              '</h3>';
        last = item.day;
        return heading + render(item);
      })
      .join('') + (sorted.length > limit ? b('Load more', 'more', key) : '')
  );
}
export function journal(s, limits) {
  return (
    title(
      'Activity and reflection',
      'Journal',
      b('Write an entry', 'note', '', 'primary', 'plus'),
    ) +
    (s.preferences.showCompanion === false
      ? ''
      : pipLine(true, 'rest', 'What would you like to remember about today?', 'Journal')) +
    section(
      'Your writing',
      grouped(s.notes, note, limits.notes, 'notes') || muted('Your entries will appear here.'),
      b('Evening check-in', 'pip-evening', '', 'quiet', 'spark'),
    ) +
    section(
      'Activity',
      s.activities.length
        ? fold(
            'Activity history (' + s.activities.length + ')',
            grouped(s.activities, fact, limits.activities, 'activities'),
          )
        : '',
      '<div class="actions">' +
        b('Log work', 'work') +
        b('Dictate activity', 'voice', 'activity', 'quiet', 'mic') +
        '</div>',
    )
  );
}
export function review(s, day, period, limits) {
  const from =
      period === 'week' ? weekStart(day) : period === 'month' ? day.slice(0, 7) + '-01' : day,
    to =
      period === 'week'
        ? addDays(from, 6)
        : period === 'month'
          ? dayKey(new Date(+day.slice(0, 4), +day.slice(5, 7), 0))
          : day;
  const within = (x) => x.day >= from && x.day <= to;
  const records = s.activities.filter(within).reverse();
  const history = grouped(records.slice().reverse(), fact, limits.review, 'review');
  const insight = periodInsights(s, from, to);
  const summary = section(
    'Your period at a glance',
    muted(
      insight.completed +
        ' of ' +
        insight.planned +
        ' planned tasks completed · ' +
        insight.carry +
        ' carried forward · ' +
        insight.milestoneCount +
        ' milestones reached',
    ) +
      (insight.mostMoved.length
        ? muted(
            'Moved most often · ' +
              insight.mostMoved.map((x) => x.title + ' (' + x.count + ')').join(', '),
          )
        : '') +
      (insight.sample
        ? muted(
            'For ' +
              insight.sample +
              ' completed timed tasks: ' +
              insight.estimated +
              ' min estimated, ' +
              Math.round(insight.focused) +
              ' min recorded. Focus time covers timer sessions only.',
          )
        : '') +
      (insight.minutesByGoal.length
        ? muted(
            insight.minutesByGoal
              .map((g) => g.name + ' · ' + g.minutes + ' min focused')
              .join(' / '),
          )
        : '') +
      muted(insight.experiment) +
      b('Try this experiment', 'suggest-experiment'),
  );
  const dateText =
    period === 'week'
      ? new Intl.DateTimeFormat(undefined, {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
        }).formatRange(new Date(from + 'T12:00'), new Date(to + 'T12:00'))
      : displayDate(
          day,
          period === 'month'
            ? { month: 'long', year: 'numeric' }
            : { month: 'short', day: 'numeric', year: 'numeric' },
        );
  const periods = ['day', 'week', 'month']
    .map(
      (unit) =>
        `<label><input type="radio" name="review-period" value="${unit}" ${unit === period ? 'checked' : ''}><span>${unit[0].toUpperCase() + unit.slice(1)}</span></label>`,
    )
    .join('');
  return (
    title('Look back', 'Review') +
    `<div class="switch review-controls"><fieldset class="review-period"><legend class="visually-hidden">Review period</legend>${periods}</fieldset>${calendarButton('review', day, 'Review ' + period, dateText, period)}</div>` +
    summary +
    pipLine(
      s.preferences.showCompanion !== false,
      'rest',
      s.activities.some((a) => a.kind === 'completed' && within(a))
        ? 'Completed this period · ' +
            s.activities.findLast((a) => a.kind === 'completed' && within(a)).label
        : 'What worked this period that you’d like to repeat?',
      'Review',
    ) +
    section(
      'Activity · ' + displayDate(from) + ' – ' + displayDate(to),
      history || muted('No recorded activity for this period.'),
      records.length ? b('What moved forward?', 'pip-review', '', 'quiet', 'spark') : '',
    ) +
    (s.goals.length
      ? fold(
          'Goals and milestones',
          s.goals
            .map(
              (g) =>
                `<div class="record"><strong>${e(g.title)}</strong>${muted(g.milestones.map((m) => (m.done ? '✓ ' : '○ ') + m.title).join(' · ') || 'No milestones yet')}${evidence({ ...s, activities: s.activities.filter(within) }, g.id)}</div>`,
            )
            .join(''),
        )
      : '') +
    (s.logs.some(within) || s.sessions.some(within)
      ? fold(
          'Routine and focus logs',
          grouped(
            [...s.logs, ...s.sessions].filter(within),
            (entry) => {
              if (!entry.routineId) return muted('Focus · ' + entry.minutes + ' min');
              const routine = s.routines.find((r) => r.id === entry.routineId);
              return muted(
                routine.title + ' · ' + entry.value + ' ' + (entry.unit || routine.unit),
              );
            },
            limits.logs,
            'logs',
          ),
        )
      : '') +
    section(
      'Reflections',
      grouped(s.notes.filter(within), note, limits.reflections, 'reflections'),
      b(period === 'month' ? 'Reassess a goal' : 'Record an experiment', 'experiment'),
    )
  );
}
