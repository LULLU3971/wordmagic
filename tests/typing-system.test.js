import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MAX_COMMIT_GRAPHEMES,
  MEDITATION_COOLDOWN_MS,
  MEDITATION_PHRASE,
  cancelTyping,
  commitTyping,
  normalizeTypingText,
  segmentGraphemes,
  startMeditationTyping,
  startSpellTyping,
} from '../shared/typing-system.js';

test('한국어 IME 결과를 NFC 그래피미 클러스터로 비교한다', () => {
  assert.equal(normalizeTypingText('\u1107\u116e\u11af'), '불');
  assert.deepEqual(segmentGraphemes('불🔥'), ['불', '🔥']);
});

test('마법 영창은 한 번에 한 그래피미씩 정확한 순서로 입력하면 완성된다', () => {
  let state = startSpellTyping({ id: 'flame', incantation: '불꽃 불' }, {
    typingId: 'cast-1',
  });
  const characters = segmentGraphemes(state.target);
  let result;
  characters.forEach((character, index) => {
    result = commitTyping(state, {
      typingId: 'cast-1',
      seq: index + 1,
      text: character,
    });
    assert.equal(result.ok, true);
    state = result.state;
  });

  assert.equal(result.completed, true);
  assert.equal(result.ended, true);
  assert.equal(result.state.spellId, 'flame');
});

test('마법 영창을 틀리면 처음부터 다시 입력하지만 타자 모드는 유지한다', () => {
  let state = startSpellTyping('불꽃', { typingId: 'cast-reset' });
  state = commitTyping(state, { typingId: 'cast-reset', seq: 1, text: '불' }).state;
  const mistake = commitTyping(state, { typingId: 'cast-reset', seq: 2, text: '물' });

  assert.equal(mistake.ok, true);
  assert.equal(mistake.reset, true);
  assert.equal(mistake.state.progress, 0);
  assert.equal(mistake.state.active, true);
});

test('붙여넣기·다중 글자와 중복·역순·다른 typingId를 거부한다', () => {
  const state = startSpellTyping('불꽃', { typingId: 'secure-cast' });
  assert.equal(MAX_COMMIT_GRAPHEMES, 1);
  for (const event of [
    { typingId: 'other', seq: 1, text: '불' },
    { typingId: 'secure-cast', seq: 0, text: '불' },
    { typingId: 'secure-cast', seq: 2, text: '불' },
    { typingId: 'secure-cast', seq: 1, text: '불꽃' },
  ]) {
    const rejected = commitTyping(state, event);
    assert.equal(rejected.ok, false);
    assert.equal(rejected.state, state);
    assert.equal(rejected.state.lastSeq, 0);
  }

  const accepted = commitTyping(state, { typingId: 'secure-cast', seq: 1, text: '불' });
  const replay = commitTyping(accepted.state, {
    typingId: 'secure-cast', seq: 1, text: '꽃',
  });
  assert.equal(replay.ok, false);
});

test('명상은 정답 비공백 그래피미마다 마나 1을 주고 문구 끝에서 순환한다', () => {
  let state = startMeditationTyping({ typingId: 'meditate', phrase: '가 나' });
  const gains = [];
  for (const [index, character] of segmentGraphemes('가 나').entries()) {
    const result = commitTyping(state, {
      typingId: 'meditate', seq: index + 1, text: character,
    });
    assert.equal(result.ok, true);
    gains.push(result.manaGained);
    state = result.state;
  }
  assert.deepEqual(gains, [1, 0, 1]);
  assert.equal(state.resumeOffset, 0);
  assert.equal(state.manaGainedTotal, 2);

  const cycled = commitTyping(state, { typingId: 'meditate', seq: 4, text: '가' });
  assert.equal(cycled.manaGained, 1);
  assert.equal(cycled.state.resumeOffset, 1);
});

test('명상 오타는 즉시 종료하고 5초 대기와 직전 재개 위치를 남긴다', () => {
  let state = startMeditationTyping({
    typingId: 'meditate-fail', phrase: '가나다라', offset: 1,
  });
  state = commitTyping(state, {
    typingId: 'meditate-fail', seq: 1, text: '나',
  }).state;
  const mistake = commitTyping(state, {
    typingId: 'meditate-fail', seq: 2, text: '마',
  });

  assert.equal(mistake.mistake, true);
  assert.equal(mistake.ended, true);
  assert.equal(mistake.cooldownMs, MEDITATION_COOLDOWN_MS);
  assert.equal(mistake.resumeOffset, 2);

  const resumed = startMeditationTyping({
    typingId: 'meditate-resume', phrase: '가나다라', offset: mistake.resumeOffset,
  });
  assert.equal(commitTyping(resumed, {
    typingId: 'meditate-resume', seq: 1, text: '다',
  }).manaGained, 1);
});

test('명상 문구는 애국가 전체가 아닌 10단어 이하의 짧은 구절만 사용한다', () => {
  assert.ok(MEDITATION_PHRASE.trim().split(/\s+/u).length <= 10);
  assert.ok(segmentGraphemes(MEDITATION_PHRASE).length > 0);
});

test('취소하면 불변 세션을 종료하고 명상은 재개 위치를 남긴다', () => {
  const original = startMeditationTyping({
    typingId: 'cancel-med', phrase: '가나다', offset: 2,
  });
  const progressed = commitTyping(original, {
    typingId: 'cancel-med', seq: 1, text: '다',
  }).state;
  const cancelled = cancelTyping(progressed);

  assert.equal(cancelled.ended, true);
  assert.equal(cancelled.active, false);
  assert.equal(cancelled.resumeOffset, 0);
  assert.equal(progressed.ended, false);
  assert.equal(Object.isFrozen(cancelled), true);
});
