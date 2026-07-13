import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MAX_STORED_SPELLS,
  MAX_SPELL_COOKIE_HEADER_BYTES,
  SPELL_COOKIE_PREFIX,
  buildSpellCookie,
  buildSpellDeletionCookie,
  parseStoredSpells,
  estimateStoredSpellCookieBytes,
  excessStoredSpellIds,
} from '../public/spell-storage.js';

const spell = {
  id: 'spell-123',
  name: '작은 불꽃',
  element: 'fire',
  incantation: '불',
};

test('사용자 주문 쿠키는 1년·Strict·전체 경로로 저장한다', () => {
  const cookie = buildSpellCookie(spell, { now: 1_700_000_000_000 });

  assert.match(cookie, /^typing_spell_spell-123=/);
  assert.match(cookie, /Max-Age=31536000/);
  assert.match(cookie, /Path=\//);
  assert.match(cookie, /SameSite=Strict/);
  assert.match(buildSpellCookie(spell, { secure: true }), /; Secure$/);
});

test('여러 주문 쿠키를 복원하고 손상되거나 다른 쿠키는 무시한다', () => {
  const first = buildSpellCookie(spell).split(';')[0];
  const second = buildSpellCookie({
    ...spell,
    id: 'spell-456',
    element: 'water',
    incantation: '푸른 물결',
  }).split(';')[0];
  const restored = parseStoredSpells(`${first}; session=abc; typing_spell_bad=%7Bnope; ${second}`);

  assert.equal(restored.length, 2);
  assert.deepEqual(restored.map(({ id }) => id), ['spell-123', 'spell-456']);
  assert.equal(MAX_STORED_SPELLS, 5);
});

test('최대 다섯 주문의 쿠키 헤더는 안전 예산 안에 머문다', () => {
  const largestValid = Array.from({ length: MAX_STORED_SPELLS }, (_, index) => ({
    id: `spell-${index}`,
    name: '가'.repeat(24),
    element: 'fire',
    incantation: '나'.repeat(120),
  }));
  const bytes = estimateStoredSpellCookieBytes(largestValid);
  assert.ok(bytes > 0);
  assert.ok(bytes <= MAX_SPELL_COOKIE_HEADER_BYTES);
});

test('이전 버전에서 남은 여섯 번째 이후 주문 쿠키를 정리 대상으로 찾는다', () => {
  const header = Array.from({ length: 7 }, (_, index) => (
    `${SPELL_COOKIE_PREFIX}spell-${index}=%7B%7D`
  )).join('; ');
  assert.deepEqual(excessStoredSpellIds(header), ['spell-5', 'spell-6']);
});

test('주문 삭제 쿠키는 즉시 만료된다', () => {
  const cookie = buildSpellDeletionCookie('spell-123');

  assert.match(cookie, /^typing_spell_spell-123=/);
  assert.match(cookie, /Max-Age=0/);
  assert.match(cookie, /SameSite=Strict/);
  assert.match(buildSpellDeletionCookie('spell-123', { secure: true }), /; Secure$/);
});

test('쿠키 키에 사용할 수 없는 주문 ID를 거부한다', () => {
  assert.throws(() => buildSpellCookie({ ...spell, id: '../bad' }), /id/i);
  assert.throws(() => buildSpellDeletionCookie('bad; Path=/'), /id/i);
});
