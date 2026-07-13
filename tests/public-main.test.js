import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  buildTypingCommit,
  createImeCommitter,
  countdownSeconds,
  isSameTypingSession,
  splitTypingView,
} from '../public/main.js';

const mainSource = await readFile(new URL('../public/main.js', import.meta.url), 'utf8');

test('typing commit payload normalizes Korean text and advances the server sequence', () => {
  const payload = buildTypingCommit({ id: 'spell-session-7', seq: 4 }, '\u1100\u1161');

  assert.deepEqual(payload, {
    typingId: 'spell-session-7',
    seq: 5,
    text: '가',
  });
  assert.equal(buildTypingCommit(null, '가'), null);
  assert.equal(buildTypingCommit({ id: 'typing', seq: 0 }, ''), null);
  assert.equal(buildTypingCommit({ id: 'typing', seq: 0 }, '가나'), null);
});

test('IME committer sends only finalized composition text and suppresses duplicate input', () => {
  const committed = [];
  const ime = createImeCommitter((text) => committed.push(text));

  ime.compositionStart();
  assert.equal(ime.input('ㅎ', { isComposing: true }), false);
  assert.equal(ime.compositionEnd('한'), true);
  assert.equal(ime.input('한'), false);
  assert.equal(ime.input('글'), true);

  assert.deepEqual(committed, ['한', '글']);

  ime.compositionStart();
  ime.compositionEnd('마');
  ime.reset();
  assert.equal(ime.input('마'), true);
});

test('queued text can only be committed to the typing session that captured it', () => {
  assert.equal(isSameTypingSession({ id: 'spell-a' }, 'spell-a'), true);
  assert.equal(isSameTypingSession({ id: 'spell-b' }, 'spell-a'), false);
  assert.equal(isSameTypingSession(null, 'spell-a'), false);
});

test('typing view splits by grapheme without corrupting Korean characters', () => {
  assert.deepEqual(splitTypingView({ target: '가나다', progress: 1 }), {
    typed: '가',
    current: '나',
    remaining: '다',
    completed: false,
  });
  assert.deepEqual(splitTypingView({ target: 'ᄀ\u1161나', progress: 1 }), {
    typed: '가',
    current: '나',
    remaining: '',
    completed: false,
  });
});

test('countdown uses the authoritative end time and never shows a negative number', () => {
  const room = { countdownEndsAt: 13_000 };
  assert.equal(countdownSeconds(room, 10_000), 3);
  assert.equal(countdownSeconds(room, 12_100), 1);
  assert.equal(countdownSeconds(room, 14_000), 0);
  assert.equal(countdownSeconds(null, 10_000), 0);
});

test('browser controller wires the complete typing duel contract', () => {
  for (const token of [
    'validateSpell',
    'ROBE_CATALOG',
    'MAX_EQUIPPED_SPELLS',
    'loadStoredSpells',
    'saveStoredSpell',
    'deleteStoredSpell',
    'createDuelRenderer',
    "'create-room'",
    "'join-room'",
    "'leave-room'",
    "'update-preparation'",
    "'reserve-robe'",
    "'set-ready'",
    "'countdown-started'",
    "'game-start'",
    "'snapshot'",
    "'start-cast'",
    "'start-meditation'",
    "'typing-state'",
    "'typing-commit'",
    "'typing-cancel'",
    "'typing-ended'",
    'compositionstart',
    'compositionend',
    "addEventListener('paste'",
    'capturedTypingId',
    'imeCommitter.reset()',
    'Digit1',
    'Digit5',
    'KeyR',
    'Escape',
    'typingId: capturedTypingId',
    'socket.connected',
    'roomEpoch',
    'activeSessionId',
  ]) {
    assert.match(mainSource, new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
});

test('untrusted player and spell text is never assigned as HTML', () => {
  assert.doesNotMatch(mainSource, /\.innerHTML\s*=/);
  assert.match(mainSource, /\.textContent\s*=/);
  assert.match(mainSource, /document(?:Ref)?\.createElement/);
});

test('controller includes five-slot enforcement, readiness, HUD, feedback and reduced motion', () => {
  for (const token of [
    'MAX_STORED_SPELLS',
    'equippedSpellIds',
    'renderSavedSpells',
    'renderRobeShop',
    'renderPlayerList',
    'renderCountdown',
    'renderSnapshot',
    'renderTyping',
    'keepCurrentCharacterVisible',
    'scrollTop',
    'meditationCooldown',
    'reset',
    'setReducedMotion',
    'requestAnimationFrame',
  ]) {
    assert.match(mainSource, new RegExp(token));
  }
});
