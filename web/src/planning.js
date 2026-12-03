import { addDays, dayKey, isDay } from './domain.js';

// Only consume trailing scheduling tokens. Ordinary prose in a title stays intact.
export function parseCapture(raw, defaultDay, today = dayKey()) {
  let title = raw.trim(),
    date = defaultDay,
    time = '',
    estimate = null;
  const days = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  let match;
  while (
    (match =
      /(?:^|\s)(tomorrow|today|inbox|sun|mon|tue|wed|thu|fri|sat|\d{1,4}m|(?:1[0-2]|[1-9])(?::[0-5]\d)?(?:am|pm))$/i.exec(
        title,
      ))
  ) {
    const token = match[1].toLowerCase();
    if (!title.slice(0, match.index).trim()) break;
    if (token === 'inbox') date = '';
    else if (token === 'today' || token === 'tomorrow')
      date = addDays(today, Number(token === 'tomorrow'));
    else if (days.includes(token))
      date = addDays(today, (7 + days.indexOf(token) - new Date(today + 'T12:00').getDay()) % 7);
    else if (/^\d+m$/.test(token)) estimate = parseInt(token);
    else {
      const [h, m] = token.slice(0, -2).split(':');
      time =
        String((Number(h) % 12) + (token.endsWith('pm') ? 12 : 0)).padStart(2, '0') +
        ':' +
        (m || '00');
    }
    title = title.slice(0, match.index).trim();
  }
  return {
    title,
    date: time && !date ? today : date,
    time,
    estimate: estimate ?? (time ? 30 : null),
  };
}

export function periodInsights(state, from, to) {
  const inside = (day) => day >= from && day <= to,
    live = state.tasks.filter((t) => !t.trashedAt);
  const planned = live.filter((t) => !t.unplanned && inside(t.date));
  const completed = planned.filter(
    (t) => t.status === 'done' && inside(t.completedDay) && !t.handledByOther,
  );
  const moved = new Map(),
    minutesByGoal = new Map(),
    byTask = new Map(live.map((t) => [t.id, t]));
  for (const event of state.activities)
    if (event.kind === 'rescheduled' && inside(event.day))
      moved.set(event.entityId, (moved.get(event.entityId) || 0) + 1);
  for (const session of state.sessions.filter((x) => inside(x.day))) {
    const goal = byTask.get(session.taskId)?.goalId || '';
    minutesByGoal.set(goal, (minutesByGoal.get(goal) || 0) + session.minutes);
  }
  const timed = new Map();
  for (const session of state.sessions)
    timed.set(session.taskId, (timed.get(session.taskId) || 0) + session.minutes);
  const comparable = completed.filter((t) => t.estimate && timed.has(t.id));
  const estimated = comparable.reduce((sum, t) => sum + t.estimate, 0),
    focused = comparable.reduce((sum, t) => sum + timed.get(t.id), 0);
  const mostMoved = [...moved]
    .filter(([id]) => byTask.has(id))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([id, count]) => ({ title: byTask.get(id).title, count }));
  const milestoneCount = state.goals
    .flatMap((g) => g.milestones)
    .filter((m) => m.done && inside(m.completedDay)).length;
  const carry = new Set(
    state.activities
      .filter((a) => a.kind === 'rescheduled' && inside(a.from) && a.to > to)
      .map((a) => a.entityId),
  ).size;
  const experiment = mostMoved.length
    ? 'Try a smaller first step for “' + mostMoved[0].title + '”.'
    : estimated && focused > estimated
      ? 'Leave a little more room for one timed task next period.'
      : completed.length
        ? 'Repeat the starting cue from “' + completed[0].title + '”.'
        : 'Choose one priority and try a short focus session.';
  return {
    planned: planned.length,
    completed: completed.length,
    carry,
    mostMoved,
    estimated,
    focused,
    sample: comparable.length,
    milestoneCount,
    experiment,
    minutesByGoal: [...minutesByGoal].map(([id, min]) => ({
      name: state.goals.find((g) => g.id === id)?.title || 'Unlinked work',
      minutes: Math.round(min),
    })),
  };
}

export const repeatRules = ['daily', 'weekdays', 'weekly', 'monthly'];
export function occursOn(task, day) {
  if (
    !repeatRules.includes(task.repeat) ||
    task.seriesId ||
    task.archived ||
    !isDay(day) ||
    day <= task.date
  )
    return false;
  const d = new Date(day + 'T12:00'),
    start = new Date(task.date + 'T12:00');
  if (task.repeat === 'weekdays') return d.getDay() > 0 && d.getDay() < 6;
  if (task.repeat === 'weekly') return d.getDay() === start.getDay();
  if (task.repeat === 'monthly')
    return (
      d.getDate() ===
      Math.min(start.getDate(), new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())
    );
  return true;
}

export function searchWorkspace(state, input) {
  const query = input.trim().toLocaleLowerCase();
  if (!query) return [];
  const results = [];
  for (const [list, action, kind] of [
    ['tasks', 'edit', 'Task'],
    ['notes', 'note', 'Journal'],
    ['goals', 'goal', 'Goal'],
    ['activities', 'search-event', 'Activity'],
  ]) {
    for (const item of [...state[list]].reverse()) {
      if (item.trashedAt || item.archived) continue;
      const label = item.title || item.body || item.label;
      if (
        [label, item.notes, item.why, item.detail].some((v) =>
          v?.toLocaleLowerCase().includes(query),
        )
      )
        results.push({ action, id: item.id, label: label.slice(0, 160), kind });
      if (results.length === 50) return results;
    }
  }
  return results;
}
