import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  buildTypingCommit,
  createImeCommitter,
  countdownSeconds,
  isSameTypingSession,
  normalizeLobbyList,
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

test('Escape pressed while a typing start ACK is pending is latched and cancelled on arrival', () => {
  assert.match(mainSource, /pendingTypingStart:\s*null/);
  assert.match(mainSource, /cancelRequested:\s*false/);
  assert.match(mainSource, /cancelSent:\s*false/);
  assert.match(mainSource, /event\.code === 'Escape' && \(state\.activeTyping \|\| state\.pendingTypingStart\)/);
  assert.match(mainSource, /state\.pendingTypingStart\.cancelRequested = true/);
  assert.match(mainSource, /if \(pendingStart\.cancelRequested\)/);
  assert.match(mainSource, /await startTyping\('start-cast', \{ slot \}\)/);
  assert.match(mainSource, /await startTyping\('start-meditation'\)/);
});

test('lobby list normalizes safe public metadata and hides full or active rooms', () => {
  assert.deepEqual(normalizeLobbyList([
    {
      id: 'abc123',
      title: '달빛 결투장',
      hostName: '루나',
      players: 1,
      maxPlayers: 2,
      locked: true,
      phase: 'preparing',
      joinable: true,
      createdAt: 7,
      passwordHash: 'must-not-leak',
    },
    { code: 'FULL22', name: '가득 찬 방', playerCount: 2, phase: 'preparing' },
  ]), [
    {
      id: 'ABC123', title: '달빛 결투장', hostName: '루나', players: 1, maxPlayers: 2,
      phase: 'preparing', joinable: true, createdAt: 7,
    },
    {
      id: 'FULL22', title: '가득 찬 방의 결투장', hostName: '가득 찬 방', players: 2,
      maxPlayers: 2, phase: 'preparing', joinable: false, createdAt: 0,
    },
  ]);
});

test('브라우저 컨트롤러는 대기실 비밀번호와 잠금 상태를 취급하지 않는다', () => {
  assert.doesNotMatch(mainSource, /create-room-password|join-room-password|join-password-field|lobby-lock-state/);
  assert.doesNotMatch(mainSource, /\bpassword\b|\.locked\b|dataset\.locked/);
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
    'cancelTypingById(capturedTypingId)',
    '!isSameTypingSession(state.activeTyping, typingId)',
    'socket.connected',
    'roomEpoch',
    'activeSessionId',
    'refreshLobbies',
    "'rematch-ready'",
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
