import { elapsedMs } from './domain.js';
import { pipFigure } from './pip.js';
import { icon } from './ui.js';
import { updateFocusNotification } from './focus-notifications.js';

const normalTitle = document.title;
const room = document.querySelector('#focus-room');
const island = document.querySelector('#focus-island');
const portrait = room.querySelector('.focus-portrait');
const mini = island.querySelector('.focus-mini');
const toggle = room.querySelector('[data-focus-toggle]');
const soundButton = room.querySelector('[data-action="focus-sound"]');
const returnToIsland = () => {
  if (!document.querySelector('dialog[open]')) {
    const target = island.hidden
      ? document.querySelector('.priority button,header button')
      : island;
    target?.focus({ preventScroll: true });
  }
};
room.addEventListener('close', returnToIsland);
let announced = '';
let sessionId = '';
let audio;

function setSoundOff() {
  if (audio) audio.close().catch(() => {});
  audio = undefined;
  soundButton.setAttribute('aria-pressed', 'false');
}
export async function toggleChime() {
  if (audio) return setSoundOff();
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (!Audio) return;
  const context = new Audio();
  try {
    await context.resume();
    audio = context;
    soundButton.setAttribute('aria-pressed', 'true');
  } catch {
    await context.close();
    throw Error('This browser could not enable the end chime.');
  }
}
function chime() {
  if (audio?.state !== 'running') return;
  const note = audio.createOscillator(),
    gain = audio.createGain();
  const now = audio.currentTime;
  note.frequency.value = 660;
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.07, now + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);
  note.connect(gain).connect(audio.destination);
  note.start(now);
  note.stop(now + 0.56);
  note.onended = () => {
    note.disconnect();
    gain.disconnect();
  };
}

export function openFocusRoom(state, origin) {
  if (!state?.focus || room.open || document.querySelector('dialog[open]')) return;
  const x = origin?.x ?? innerWidth / 2;
  const y = origin?.y ?? innerHeight / 2;
  room.style.setProperty('--focus-x', x + 'px');
  room.style.setProperty('--focus-y', y + 'px');
  room.querySelector('[data-focus-error]').textContent = '';
  room.showModal();
}
export function minimizeFocusRoom() {
  if (room.open) room.close();
}

function label(el, text) {
  if (el.textContent !== text) el.textContent = text;
}
export function updateFocusClock(state, announce) {
  if (!state) return;
  const focus = state.focus;
  if (sessionId !== (focus?.id || '')) {
    sessionId = focus?.id || '';
    setSoundOff();
    announced = '';
  }
  island.hidden = !focus;
  portrait.classList.toggle('pip', !!focus);
  mini.classList.toggle('pip', !!focus);
  if (!focus) {
    minimizeFocusRoom();
    document.title = normalTitle;
    updateFocusNotification(null);
    return;
  }
  const target = focus.targetMinutes || 25;
  const elapsed = elapsedMs(focus);
  const remaining = Math.max(0, Math.ceil((target * 60000 - elapsed) / 1000));
  const text = Math.floor(remaining / 60) + ':' + String(remaining % 60).padStart(2, '0');
  const status = !remaining ? 'Target reached' : focus.running ? 'Focusing' : 'Paused';
  const companion = state.preferences.showCompanion !== false;
  if (!portrait.firstElementChild) portrait.innerHTML = pipFigure();
  portrait.hidden = !companion;
  if (mini.dataset.companion !== String(companion)) {
    mini.dataset.companion = String(companion);
    mini.innerHTML = companion ? pipFigure() : icon('clock');
  }
  label(
    room.querySelector('#focus-task'),
    state.tasks.find((t) => t.id === focus.taskId)?.title || 'Focus session',
  );
  label(toggle, focus.running ? 'Pause' : 'Resume');
  room.querySelector('[data-action="focus-switch"]').hidden = !state.tasks.some(
    (task) =>
      task.id !== focus.taskId && !task.archived && !task.trashedAt && task.status !== 'done',
  );
  toggle.dataset.action = focus.running ? 'focus.pause' : 'focus.resume';
  for (const el of [room, island]) {
    label(el.querySelector('[data-countdown]'), text);
    label(el.querySelector('[data-focus-state]'), status);
  }
  island.setAttribute('aria-label', 'Open focus timer, ' + status + ', ' + text + ' remaining');
  const minutes = Math.min(target, Math.floor(elapsed / 60000));
  label(room.querySelector('[data-focus-progress]'), minutes + ' of ' + target + ' minutes');
  room.querySelector('[data-focus-arc]').style.strokeDashoffset = String(
    100 * Math.max(0, 1 - elapsed / (target * 60000)),
  );
  soundButton.hidden = !(window.AudioContext || window.webkitAudioContext);
  room.dataset.running = String(focus.running && remaining > 0);
  document.title =
    (remaining ? text + (focus.running ? ' remaining' : ' paused') : 'Session complete') +
    ' · Daymark';
  updateFocusNotification(focus, elapsed, target, companion);
  const marker = focus.id + ':' + target;
  if (!remaining && announced !== marker) {
    announced = marker;
    announce('Focus target reached. Finish your session or add five minutes.');
    chime();
  }
}
