import { account } from './cloud.js';
import { dayKey, uid } from './domain.js';
import { draftPrefix, snapshot, savePipBatch } from './store.js';
import { field, textarea, esc, icon, slideSegment } from './ui.js';

const sheet = document.querySelector('#voice-sheet');
const button = (name, label, primary = false) =>
  '<button type="button" data-voice="' +
  name +
  '" class="' +
  (primary ? 'primary' : 'secondary') +
  '">' +
  esc(label) +
  '</button>';
const normalize = (text) =>
  text
    .trim()
    .toLocaleLowerCase()
    .replace(/[.!?]+$/, '');
const consentKey = 'daymark-voice-consent-v2';
let accepted = false;

// Start the audio context within the microphone tap for mobile browsers.
// A suspended context leaves Finish and the recording limit available.
function pauseDetector() {
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (!Audio) return;
  let context;
  try {
    context = new Audio();
    void context.resume().catch(() => {});
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    const samples = new Float32Array(analyser.fftSize);
    let lastVoice = 0;
    let voicedTicks = 0;
    return {
      attach(stream) {
        try {
          context.createMediaStreamSource(stream).connect(analyser);
        } catch {
          // Finish and the time limit also work on devices without an audio analyser.
        }
      },
      finished(now, pause) {
        if (context.state !== 'running') return false;
        analyser.getFloatTimeDomainData(samples);
        let energy = 0;
        for (const sample of samples) energy += sample * sample;
        if (energy / samples.length > 0.00016) {
          lastVoice = now;
          voicedTicks++;
        }
        return voicedTicks >= 2 && now - lastVoice >= pause;
      },
      close() {
        void context.close().catch(() => {});
      },
    };
  } catch {
    if (context) void context.close().catch(() => {});
  }
}

const hints = {
  task: 'Say one task or a whole list. Pause when you’re done.',
  journal:
    'Speak in your own words. Daymark will tidy the grammar and keep your original transcript.',
  activity: 'Describe what you did. Include the day or time spent if you remember.',
};
export function openVoice({ page, saved, initialMode }) {
  if (sheet.open) return;
  const workspace = draftPrefix(),
    operation = uid(),
    day = dayKey();
  const endpoint = document.querySelector('meta[name="daymark-pip-endpoint"]').content;
  const controller = new AbortController();
  let mode = initialMode || (['Journal', 'Review'].includes(page) ? 'journal' : 'task');
  let recorder,
    detector,
    stream,
    timer,
    cancelled = false,
    busy = false,
    transcript = '',
    originalWords = '',
    proposal,
    batch,
    pending,
    expected,
    matchId;
  const active = () => sheet.open && !cancelled && workspace === draftPrefix();
  function stop() {
    clearInterval(timer);
    detector?.close();
    detector = undefined;
    if (recorder?.state === 'recording') recorder.stop();
    stream?.getTracks().forEach((t) => t.stop());
  }
  function cancel() {
    if (busy) return;
    cancelled = true;
    controller.abort();
    stop();
    sheet.close();
  }
  function draw(title, content) {
    const previous = sheet.querySelector('.segment-lens')?.getBoundingClientRect();
    sheet.innerHTML =
      '<div class="voice-head"><h2 id="voice-title">' +
      esc(title) +
      '</h2>' +
      '<button type="button" data-voice="cancel" aria-label="Close voice capture">' +
      icon('close') +
      '</button>' +
      '</div>' +
      content +
      '<p role="alert"></p>';
    sheet.querySelector('input,textarea,button.primary')?.focus();
    slideSegment(sheet.querySelector('.segment-lens'), previous);
  }
  const modes = () =>
    '<div class="voice-modes" role="group" aria-label="Capture as"><span aria-hidden="true" class="segment-lens"></span>' +
    ['task', 'journal', 'activity']
      .map(
        (value) =>
          '<button type="button" data-mode="' +
          value +
          '" aria-pressed="' +
          (mode === value) +
          '">' +
          (value[0].toUpperCase() + value.slice(1)) +
          '</button>',
      )
      .join('') +
    '</div>';
  function editor(message = '') {
    pending = null;
    const copy = message ? '<p class="voice-copy">' + esc(message) + '</p>' : '';
    const fields =
      mode === 'journal'
        ? textarea('Your entry', 'body', transcript, 'required maxlength="20000"')
        : mode === 'activity'
          ? field('What did you do?', 'title', '', 'text', 'required maxlength="180"') +
            field('Day of the work', 'day', day, 'date', 'required') +
            field('Minutes (optional)', 'minutes', '', 'number', 'min="1" max="1440"') +
            textarea('Details', 'detail', transcript.slice(0, 2000), 'maxlength="2000"')
          : field(
              'Task',
              'title',
              proposal?.intent === 'review' ? '' : proposal?.title || '',
              'text',
              'required maxlength="180"',
            ) +
            field('Day', 'date', proposal?.date || day, 'date', 'required') +
            field('Time (optional)', 'time', proposal?.time || '', 'time') +
            '<label><input type="checkbox" name="priority" ' +
            (proposal?.priority ? 'checked' : '') +
            '> Daily priority</label>';
    draw(
      mode === 'journal'
        ? 'Journal dictation'
        : mode === 'activity'
          ? 'Review activity'
          : 'Review task',
      copy +
        modes() +
        (transcript && mode !== 'journal'
          ? '<blockquote>' + esc(transcript) + '</blockquote>'
          : '') +
        '<form>' +
        fields +
        '<div class="actions"><button class="primary" type="submit">' +
        (mode === 'journal' ? 'Save entry' : mode === 'activity' ? 'Log activity' : 'Save task') +
        '</button></div></form>',
    );
  }
  async function commit(commands, revision) {
    if (!active() || busy) return;
    busy = true;
    try {
      if (!Array.isArray(commands)) commands = [commands];
      const next = await savePipBatch(commands, revision, operation, 'voice');
      if (commands[0].type === 'work.log') {
        busy = false;
        sheet.close();
        saved({
          operation,
          message:
            commands.length === 1 ? 'Activity logged' : commands.length + ' activities logged',
        });
        return;
      }
      if (batch) {
        const created = commands.filter((c) => c.type === 'task.save').length;
        const updated = commands.length - created;
        const message = [
          created && (created === 1 ? '1 task added' : created + ' tasks added'),
          updated && (updated === 1 ? '1 priority set' : updated + ' priorities set'),
        ]
          .filter(Boolean)
          .join(' · ');
        busy = false;
        sheet.close();
        saved({ operation, message });
        return;
      }
      const command = commands[0];
      const journal = command.type === 'note.save';
      const item = journal
        ? next.notes.at(-1)
        : command.type === 'task.priority'
          ? next.tasks.find((t) => t.id === command.id)
          : next.tasks.at(-1);
      busy = false;
      sheet.close();
      saved({
        id: item.id,
        journal,
        operation,
        message: journal
          ? 'Journal entry saved'
          : (command.type === 'task.priority' ? 'Priority set' : 'Task added') + ' · ' + item.title,
      });
    } catch (err) {
      busy = false;
      if (batch) await saveList(err.message);
      else editor('Review before saving. ' + err.message);
    }
  }
  const newTask = (p) => ({
    type: 'task.save',
    title: p.title,
    date: p.date,
    time: p.time,
    estimate: p.time ? 30 : null,
    primary: p.priority,
  });
  const matchingTasks = (state, p) =>
    state.tasks.filter(
      (t) =>
        t.date === p.date &&
        !t.archived &&
        !t.trashedAt &&
        t.status !== 'done' &&
        normalize(t.title) === normalize(p.title),
    );

  async function saveList(message = '') {
    const state = snapshot();
    const commands = [];
    const byDay = new Map();
    for (const [index, p] of batch.entries()) {
      if (p.intent === 'prioritize') {
        const matches = matchingTasks(state, p);
        if (matches.length !== 1) {
          batch = null;
          editor(
            'No tasks saved. Please record the list again using the exact name of the existing task “' +
              p.title +
              '”.',
          );
          return;
        }
        commands.push({ type: 'task.priority', id: matches[0].id });
      } else commands.push(newTask(p));
      if (p.priority || p.intent === 'prioritize') {
        if (!byDay.has(p.date)) byDay.set(p.date, []);
        byDay.get(p.date).push(index);
      }
    }
    const choices = [];
    for (const [date, indices] of byDay) {
      const prior = state.tasks.find((t) => t.date === date && t.priority && !t.trashedAt);
      if (
        indices.length === 1 &&
        !state.days?.[date]?.rest &&
        (!prior || prior.id === commands[indices[0]].id)
      )
        continue;
      const keep = prior
        ? 'Keep “' + prior.title + '”'
        : state.days?.[date]?.rest
          ? 'Keep rest day'
          : 'No daily priority';
      choices.push(
        '<fieldset><legend>Daily priority · ' +
          esc(date) +
          '</legend><label><input type="radio" checked name="' +
          esc(date) +
          '" value=""> ' +
          esc(keep) +
          '</label>' +
          indices
            .map(
              (i) =>
                '<label><input type="radio" name="' +
                esc(date) +
                '" value="' +
                i +
                '"> ' +
                esc(batch[i].title) +
                '</label>',
            )
            .join('') +
          '</fieldset>',
      );
    }
    if (!choices.length && !message) return commit(commands, state.revision);
    expected = state.revision;
    pending = commands;
    draw(
      'Review tasks',
      (message ? '<p>' + esc(message) + '</p>' : '') +
        '<ol>' +
        batch.map((p) => '<li>' + esc(p.title) + '</li>').join('') +
        '</ol><form>' +
        choices.join('') +
        '<button type="submit" class="primary">Save tasks</button></form>',
    );
  }
  async function task(p) {
    if (!active()) return;
    const state = snapshot();
    let command = newTask(p);
    if (p.intent === 'prioritize') {
      const matches = matchingTasks(state, p);
      if (matches.length !== 1 && !matchId) {
        const candidates = state.tasks.filter(
          (t) => t.date === p.date && !t.archived && !t.trashedAt && t.status !== 'done',
        );
        proposal = p;
        draw(
          'Which task?',
          '<p class="voice-copy">Choose a task for this day, or review a new task.</p><div class="actions">' +
            candidates
              .map(
                (t) =>
                  '<button type="button" data-match="' +
                  esc(t.id) +
                  '">' +
                  esc(t.title) +
                  '</button>',
              )
              .join('') +
            button('new', 'Review new task') +
            '</div>',
        );
        return;
      }
      command = { type: 'task.priority', id: matchId || matches[0].id };
    }
    const prior = state.tasks.find(
      (t) => t.date === p.date && t.priority && !t.trashedAt && t.id !== command.id,
    );
    if (
      (command.primary || command.type === 'task.priority') &&
      (prior || state.days?.[p.date]?.rest)
    ) {
      pending = command;
      expected = state.revision;
      draw(
        'Change daily priority?',
        '<p class="voice-copy">' +
          esc(prior ? 'Your priority is “' + prior.title + '”.' : 'You chose a rest day.') +
          ' Set “' +
          esc(p.title) +
          '” as the priority?</p><div class="actions">' +
          button('replace', 'Set priority', true) +
          (command.type === 'task.save' ? button('regular', 'Save as regular task') : '') +
          '</div>',
      );
      return;
    }
    await commit(command, state.revision);
  }
  async function processAudio(blob) {
    if (!active()) return;
    draw('Transcribing…', '<p role="status">Listening finished. Getting your words.</p>');
    try {
      const url = new URL('/voice', endpoint);
      url.searchParams.set('day', day);
      url.searchParams.set('mode', mode);
      const token = await account().getIdToken();
      if (!active()) return;
      const res = await fetch(url, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': blob.type },
        body: blob,
        signal: controller.signal,
      });
      if (!res.ok)
        throw Error(
          {
            401: 'Sign in to use cloud voice.',
            403: 'Voice access is unavailable for this account.',
            422: 'No clear speech was detected.',
            429: 'The free voice limit has been reached.',
          }[res.status] || 'Voice transcription is unavailable.',
        );
      const data = await res.json();
      if (!active()) return;
      transcript = data.transcript;
      originalWords = transcript;
      mode = data.mode;
      proposal = data.proposal;
      if (mode === 'task' && Array.isArray(data.proposals) && data.proposals.length > 1) {
        batch = data.proposals;
        await saveList();
      } else if (mode === 'activity' && !data.review && data.activities?.length) {
        await commit(
          data.activities.map(({ title, day, minutes, start, end, detail }) => ({
            type: 'work.log',
            title,
            day,
            minutes,
            start,
            end,
            detail,
          })),
          snapshot().revision,
        );
      } else if (
        mode === 'journal' &&
        !data.review &&
        typeof transcript === 'string' &&
        transcript.trim()
      )
        await commit(
          {
            type: 'note.save',
            kind: 'entry',
            day,
            body: data.body || transcript,
            voiceTranscript: transcript,
          },
          snapshot().revision,
        );
      else if (mode !== 'task' || !proposal || proposal.intent === 'review' || proposal.question)
        editor(
          data.question ||
            proposal?.question ||
            (mode === 'task'
              ? 'No tasks saved. Try recording again or enter a task below.'
              : 'Please review your words before saving.'),
        );
      else await task(proposal);
    } catch (err) {
      if (active()) editor(err.message + ' You can type here.');
    }
  }
  async function start() {
    if (
      !endpoint ||
      !account() ||
      !navigator.onLine ||
      !navigator.mediaDevices?.getUserMedia ||
      !window.MediaRecorder
    ) {
      editor(
        !navigator.onLine
          ? 'You’re offline. Type here to save on this device.'
          : !endpoint
            ? 'Cloud voice hasn’t been connected to this build. You can type here.'
            : !account()
              ? 'Cloud voice requires a signed-in account with voice access. You can type here.'
              : 'This browser cannot record audio. You can type here.',
      );
      return;
    }
    draw('Opening microphone…', '<p role="status">Allow microphone access to record.</p>');
    try {
      detector = pauseDetector();
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!active()) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const mime = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find((t) =>
        MediaRecorder.isTypeSupported(t),
      );
      if (!mime) throw Error('Unsupported audio format.');
      detector?.attach(stream);
      recorder = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 64000 });
      const chunks = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      recorder.onstop = () => {
        clearInterval(timer);
        stream.getTracks().forEach((t) => t.stop());
        if (active()) void processAudio(new Blob(chunks, { type: mime }));
      };
      recorder.onerror = () => {
        recorder.onstop = null;
        stop();
        if (active()) editor('Recording was interrupted. You can type here.');
      };
      recorder.start(1000);
      draw(
        'Listening',
        modes() +
          '<p class="voice-copy" data-record-hint>' +
          hints[mode] +
          '</p><div class="voice-clock"><time>0:00</time></div><div class="actions">' +
          button('finish', 'Finish', true) +
          button('cancel', 'Cancel') +
          '</div>',
      );
      const since = performance.now();
      timer = setInterval(() => {
        const seconds = Math.floor((performance.now() - since) / 1000);
        if (seconds >= 60 || detector?.finished(performance.now(), 3500)) {
          stop();
          return;
        }
        sheet.querySelector('time').textContent = '0:' + String(seconds).padStart(2, '0');
      }, 250);
    } catch {
      stop();
      if (active()) editor('Microphone unavailable. Check browser permissions or type here.');
    }
  }
  window.addEventListener('pagehide', cancel, { once: true, signal: controller.signal });
  sheet.oncancel = (e) => {
    e.preventDefault();
    cancel();
  };
  sheet.onclose = () => {
    cancelled = true;
    controller.abort();
    stop();
  };
  sheet.onsubmit = async (e) => {
    e.preventDefault();
    if (!active() || busy) return;
    const d = new FormData(e.target);
    if (batch) {
      const commands = pending.flatMap((command, i) => {
        const selected = d.get(batch[i].date);
        if (selected === null || selected === String(i)) return [command];
        return command.type === 'task.priority' ? [] : [{ ...command, primary: false }];
      });
      if (commands.length) await commit(commands, expected);
      else cancel();
    } else if (mode === 'activity') {
      await commit(
        {
          type: 'work.log',
          title: d.get('title'),
          day: d.get('day'),
          minutes: d.get('minutes'),
          detail: d.get('detail'),
        },
        snapshot().revision,
      );
    } else if (mode === 'journal') {
      transcript = String(d.get('body')).trim();
      await commit(
        { type: 'note.save', kind: 'entry', day, body: transcript, voiceTranscript: originalWords },
        snapshot().revision,
      );
    } else {
      proposal = {
        intent: 'create',
        title: d.get('title').trim(),
        date: d.get('date'),
        time: d.get('time'),
        priority: d.has('priority'),
      };
      await task(proposal);
    }
  };
  sheet.onclick = async (e) => {
    const el = e.target.closest('button');
    if (!el || busy) return;
    if (el.dataset.mode) {
      if (mode === el.dataset.mode) return;
      const input = sheet.querySelector('textarea[name=body],input[name=title]');
      if (input) {
        transcript = input.value;
        proposal = null;
      }
      mode = el.dataset.mode;
      if (recorder?.state === 'recording') {
        for (const choice of sheet.querySelectorAll('[data-mode]'))
          choice.setAttribute('aria-pressed', String(choice.dataset.mode === mode));
        sheet.querySelector('[data-record-hint]').textContent = hints[mode];
      } else editor();
      return;
    }
    if (el.dataset.match) {
      matchId = el.dataset.match;
      await task({ ...proposal, title: el.textContent });
      return;
    }
    switch (el.dataset.voice) {
      case 'cancel':
        cancel();
        break;
      case 'finish':
        stop();
        break;
      case 'record':
        accepted = true;
        try {
          localStorage.setItem(consentKey, 'yes');
        } catch {}
        await start();
        break;
      case 'type':
        editor();
        break;
      case 'new':
        proposal.intent = 'create';
        editor();
        break;
      case 'replace':
        await commit(pending, expected);
        break;
      case 'regular':
        await commit({ ...pending, primary: false }, expected);
        break;
    }
  };
  sheet.showModal();
  try {
    accepted ||= localStorage.getItem(consentKey) === 'yes';
  } catch {}
  if (accepted || !endpoint || !account()) void start();
  else
    draw(
      'Speak to Daymark',
      '<p class="voice-copy">Groq transcribes your speech into tasks, journal entries or activity logs. Journal entries get a grammar edit and keep the original transcript. Pause to save. You can undo a recording.</p><div class="actions">' +
        button('record', 'Allow and record', true) +
        button('type', 'Type instead') +
        '</div>',
    );
}
