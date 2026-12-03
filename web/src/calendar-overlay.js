import { addDays, isDay } from './domain.js';
import { esc, button } from './ui.js';
let visibleDay = '',
  items = [],
  request;
export function calendarEnabled() {
  return (
    typeof document !== 'undefined' &&
    document.querySelector('meta[name="daymark-calendar"]')?.content === 'enabled'
  );
}
export function calendarPanel(day) {
  if (!calendarEnabled()) return '';
  const rows =
    visibleDay === day
      ? items
          .map((item) => '<p><strong>' + esc(item.time) + '</strong> · ' + esc(item.title) + '</p>')
          .join('') || '<p>No events on this day.</p>'
      : '';
  return (
    '<details class="module-fold" data-module="Google Calendar"><summary>Google Calendar</summary><div class="module-body"><p>Read your primary calendar for this day. Events stay in this tab.</p>' +
    rows +
    button(visibleDay === day ? 'Refresh events' : 'Show events', 'calendar-read') +
    (visibleDay === day ? button('Hide events', 'calendar-clear') : '') +
    '</div></details>'
  );
}
export async function readCalendarDay(token, day, transport = fetch, signal) {
  if (!isDay(day) || !token) throw Error('Choose a date and connect Google Calendar.');
  const params = new URLSearchParams({
    timeMin: new Date(day + 'T00:00').toISOString(),
    timeMax: new Date(addDays(day, 1) + 'T00:00').toISOString(),
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: '250',
    fields: 'nextPageToken,items(summary,start)',
  });
  const events = [];
  do {
    const response = await transport(
      'https://www.googleapis.com/calendar/v3/calendars/primary/events?' + params,
      {
        headers: { Authorization: 'Bearer ' + token },
        cache: 'no-store',
        credentials: 'omit',
        signal,
      },
    );
    if (!response.ok)
      throw Error(
        response.status === 403
          ? 'Calendar access is unavailable. Check consent and the pilot project’s Calendar API settings.'
          : 'Calendar could not load. Try connecting again.',
      );
    const page = await response.json();
    for (const event of page.items || []) {
      const time = event.start?.dateTime
        ? new Date(event.start.dateTime).toLocaleTimeString(undefined, {
            hour: 'numeric',
            minute: '2-digit',
          })
        : 'All day';
      events.push({ time, title: event.summary || 'Busy' });
    }
    if (!page.nextPageToken) break;
    params.set('pageToken', page.nextPageToken);
  } while (true);
  return events;
}
export function clearCalendar() {
  request?.abort();
  visibleDay = '';
  items = [];
}
export async function showCalendar(day, token) {
  clearCalendar();
  const controller = new AbortController();
  request = controller;
  const events = await readCalendarDay(token, day, fetch, controller.signal);
  if (controller === request) {
    visibleDay = day;
    items = events;
  }
}
