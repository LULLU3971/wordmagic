import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const publicFile = (name) => new URL(`../public/${name}`, import.meta.url);

test('첫 화면은 이름·비밀번호가 있는 목록형 대기실 흐름을 제공한다', async () => {
  const html = await readFile(publicFile('index.html'), 'utf8');

  assert.match(html, /<title>타자 마법 결투<\/title>/);
  assert.match(html, /id="create-room-form"/);
  assert.match(html, /id="join-room-form"/);
  assert.match(html, /<label[^>]*for="player-name"/);
  assert.match(html, /<label[^>]*for="lobby-title"/);
  assert.match(html, /id="create-room-password"[^>]*type="password"/);
  assert.match(html, /id="lobby-list"[^>]*aria-live="polite"/);
  assert.match(html, /id="join-room-password"[^>]*type="password"/);
  assert.doesNotMatch(html, /초대 코드/);
});

test('준비실에서 사용자 주문을 만들고 최대 다섯 개를 장착한다', async () => {
  const html = await readFile(publicFile('index.html'), 'utf8');

  assert.match(html, /id="spell-workshop"/);
  assert.match(html, /id="spell-editor-form"/);
  assert.match(html, /id="spell-name"/);
  assert.match(html, /id="spell-element"/);
  assert.match(html, /id="spell-incantation"/);
  assert.match(html, /id="spell-grade-preview"[^>]*aria-live="polite"/);
  assert.match(html, /id="saved-spell-list"/);
  assert.match(html, /id="equipped-spell-count"[^>]*>0 \/ 5/);
  assert.match(html, /쿠키/);
});

test('중앙 로브 상점은 매진과 고유 색·문양을 표시한다', async () => {
  const html = await readFile(publicFile('index.html'), 'utf8');

  assert.match(html, /id="robe-shop"/);
  assert.match(html, /id="robe-stock"/);
  assert.match(html, /id="robe-shop-status"[^>]*aria-live="polite"/);
  assert.match(html, /매진/);
  assert.match(html, /문양/);
});

test('전원 준비 후 3초 카운트다운을 접근 가능한 상태로 알린다', async () => {
  const html = await readFile(publicFile('index.html'), 'utf8');

  assert.match(html, /id="ready-toggle"/);
  assert.match(html, /id="countdown-status"[^>]*aria-live="assertive"/);
  assert.match(html, /id="game-countdown"[^>]*aria-live="assertive"/);
  assert.match(html, /3초/);
});

test('사이드뷰 경기 화면은 체력·마나·영창·명상 상태를 제공한다', async () => {
  const html = await readFile(publicFile('index.html'), 'utf8');

  assert.match(html, /<canvas[^>]*id="game-canvas"[^>]*width="1280"[^>]*height="720"/);
  assert.match(html, /id="health-value"/);
  assert.match(html, /id="mana-value"/);
  assert.match(html, /id="spell-slots"/);
  assert.match(html, /id="typing-input"/);
  assert.match(html, /id="incantation-bubble"/);
  assert.match(html, /id="meditation-status"/);
  assert.match(html, /id="reduced-motion"/);
  assert.match(html, /<kbd>Esc<\/kbd> 영창 취소/);
  assert.match(html, /id="round-timer"[^>]*>03:00/);
  assert.match(html, /id="return-lobby"/);
});

test('이전 학생·선생님 역할 선택 UI는 제거한다', async () => {
  const html = await readFile(publicFile('index.html'), 'utf8');

  assert.doesNotMatch(html, /id="preparation-role"/);
  assert.doesNotMatch(html, /id="preparation-perks"/);
  assert.doesNotMatch(html, /생각하는 의자/);
});
