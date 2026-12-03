import { addDays, isDay } from './domain.js';

export const purposes = {
  plan: 'Plan with Pip',
  change: 'My day changed',
  evening: 'Evening check-in',
  review: 'What moved forward?',
  dependencies: 'Check my plan',
  lesson: 'Practise a lesson',
};
const actions = {
  plan: ['create'],
  change: ['move', 'create', 'keep'],
  evening: ['keep', 'partial', 'done', 'other'],
  review: ['insight'],
  dependencies: ['insight'],
  lesson: ['insight'],
};
export const MAX_CONTEXT = 20,
  MAX_NOTE = 2500;
const limited = (value, max) => typeof value === 'string' && value.length <= max;
export function validRequest(r) {
  return (
    r &&
    Object.hasOwn(actions, r.mode) &&
    isDay(r.day) &&
    limited(r.note, MAX_NOTE) &&
    Array.isArray(r.items) &&
    r.items.length <= MAX_CONTEXT &&
    r.items.every(
      (x, i) =>
        x &&
        x.ref === String(i + 1) &&
        limited(x.title, 500) &&
        x.title.trim() &&
        (x.date === '' || isDay(x.date)) &&
        (x.deadline === '' || isDay(x.deadline)),
    )
  );
}

export function validatePreview(r, result) {
  const bad = () => {
    throw Error(
      'Pip could not match this suggestion to your words. Try the device preview or edit your note.',
    );
  };
  if (!validRequest(r) || !Array.isArray(result?.rows) || result.rows.length > 40) bad();
  const refs = new Set();
  return result.rows.map((row) => {
    if (
      !row ||
      !actions[r.mode].includes(row.action) ||
      !limited(row.ref, 4) ||
      !limited(row.title, 180) ||
      !limited(row.quote, MAX_NOTE) ||
      !row.quote.trim() ||
      ![row.date, row.deadline].every((d) => d === '' || isDay(d))
    )
      bad();
    const item = r.items.find((x) => x.ref === row.ref);
    if (row.action === 'create') {
      if (row.ref || !row.title.trim()) bad();
    } else if (!item) bad();
    if (
      !r.note.includes(row.quote) &&
      !(['insight', 'keep'].includes(row.action) && item?.title.includes(row.quote))
    )
      bad();
    if (row.action !== 'insight' && row.ref) {
      if (refs.has(row.ref)) bad();
      refs.add(row.ref);
    }
    if (row.action === 'move' && !row.date) bad();
    return {
      action: row.action,
      ref: row.ref,
      title: row.title,
      quote: row.quote,
      date: row.date,
      deadline: row.deadline,
    };
  });
}

const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
function mentionedDay(phrase, day) {
  const word = phrase.toLowerCase();
  if (isDay(word)) return word;
  if (word === 'today') return day;
  if (word === 'tomorrow') return addDays(day, 1);
  const n = weekdays.indexOf(word);
  return n < 0 ? '' : addDays(day, (n - new Date(day + 'T12:00').getDay() + 7) % 7);
}
const dateWord = String.raw`(today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{4}-\d{2}-\d{2})\b`;
function captureLine(quote, day, wishes) {
  const due = new RegExp(String.raw`\b(?:by|due)\s+` + dateWord, 'i').exec(quote);
  const withoutDue = due ? quote.replace(due[0], '') : quote;
  const when = new RegExp(String.raw`\b` + dateWord, 'i').exec(withoutDue);
  const wish = /\b(?:i wish|i['’]d like|i would like)\b/i.test(quote);
  const title = (when ? withoutDue.replace(when[0], '') : withoutDue)
    .replace(/^[\s,:-]*(?:i (?:need|want|plan) to |i['’]ll |please )?/i, '')
    .replace(/^[,:\s]+|[\s.!;,]+$/g, '')
    .trim();
  if (!title || title.length > 180) return null;
  return {
    action: 'create',
    ref: '',
    title: title[0].toUpperCase() + title.slice(1),
    quote,
    date: wish && wishes ? '' : when ? mentionedDay(when[1], day) : '',
    deadline: due ? mentionedDay(due[1], day) : '',
  };
}

export function localPreview(r, wishes = false) {
  if (!validRequest(r))
    throw Error('This preview is too large. Choose fewer items or shorten the note.');
  const row = (item, action, title, quote = item.title, date = '') => ({
    ref: item.ref,
    action,
    title,
    quote,
    date,
    deadline: '',
  });
  if (r.mode === 'review') return r.items.map((x) => row(x, 'insight', x.title.slice(0, 180)));
  if (r.mode === 'lesson')
    return r.items.map((x) =>
      row(x, 'insight', 'How will you apply this lesson to the next real situation?'),
    );
  if (r.mode === 'dependencies')
    return r.items
      .filter((x) => x.date && x.deadline && x.date > x.deadline)
      .map((x) =>
        row(
          x,
          'insight',
          'Scheduled for ' +
            x.date +
            ', after the ' +
            x.deadline +
            ' deadline. Move the work earlier?',
        ),
      );
  if (r.mode === 'evening') {
    const statements = r.note.split(/[\n;]+|(?<=[.!?])\s+/u).map((q) => q.trim());
    return r.items.map((item) => {
      // Only literal, unambiguous statements qualify for automatic device suggestions.
      // A later correction or two tasks with the same name should stay unresolved.
      const name = item.title.toLowerCase();
      const mentions = statements.filter((q) => q.toLowerCase().includes(name));
      const quote = mentions[0] || '';
      const normalized = quote.toLowerCase().replace(/[.!]$/, '');
      let action = 'keep';
      if (
        mentions.length === 1 &&
        r.items.filter((x) => x.title.toLowerCase() === name).length === 1
      ) {
        if (['i finished ', 'i completed '].some((prefix) => normalized === prefix + name))
          action = 'done';
        if (['i started ', 'i worked on '].some((prefix) => normalized === prefix + name))
          action = 'partial';
      }
      return row(item, action, item.title, quote || item.title);
    });
  }
  if (r.mode === 'change') return r.items.map((x) => row(x, 'keep', x.title));
  const lines = r.note
    .split(/[\n;]+|(?<=[.!?])\s+/u)
    .map((t) => t.trim())
    .filter(Boolean);
  if (lines.length > 40 || lines.some((t) => t.length > 180))
    throw Error('For a device preview, use up to 40 short task lines of 180 characters each.');
  return lines
    .filter((t) => !/^keep .*light|^leave .*free|^i (?:feel|felt|slept)\b/i.test(t))
    .map((t) => captureLine(t, r.day, wishes))
    .filter(Boolean);
}

export function periodRange(day, period) {
  if (period === 'day') return [day, day];
  if (period === 'month')
    return [
      day.slice(0, 7) + '-01',
      addDays(
        day.slice(0, 7) + '-01',
        new Date(+day.slice(0, 4), +day.slice(5, 7), 0).getDate() - 1,
      ),
    ];
  const monday = addDays(day, -(new Date(day + 'T12:00').getDay() + 6) % 7);
  return [monday, addDays(monday, 6)];
}
