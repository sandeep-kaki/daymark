import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const worker = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
const scope = 'https://example.test/daymark/';
function clickHandler(windows) {
  const events = new Map();
  const opened = [];
  const self = {
    registration: { scope },
    clients: { matchAll: async () => windows, openWindow: async url => opened.push(url) },
    addEventListener: (name, handler) => events.set(name, handler),
  };
  runInNewContext(worker, { self, URL, MessageChannel, setTimeout, clearTimeout });
  return async id => {
    let handled;
    events.get('notificationclick')({
      notification: { data: { kind: 'daymark-focus', id } },
      waitUntil: promise => { handled = promise; },
    });
    await handled;
    return opened;
  };
}

test('a notification click restores the window with the matching focus session', async () => {
  const calls = [];
  const windowFor = id => ({
    url: scope + '#Journal',
    focus: async () => calls.push('focus ' + id),
    postMessage(message, ports) {
      if (ports) { ports[0].postMessage(message.id === id); ports[0].close(); }
      else calls.push(message.kind + ' ' + message.id);
    },
  });
  const open = clickHandler([windowFor('other'), windowFor('active')]);
  assert.deepEqual(await open('active'), []);
  assert.deepEqual(calls, ['focus active', 'daymark-open-focus active']);
});

test('a cold click opens the installed app within its GitHub Pages scope', async () => {
  const [url] = await clickHandler([])('focus-123');
  assert.equal(url, scope + '?focus=focus-123');
});
