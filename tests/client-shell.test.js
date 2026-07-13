import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const publicFile = (name) => new URL(`../public/${name}`, import.meta.url);

test('첫 화면에 방 생성과 입장 폼이 접근 가능한 이름으로 존재한다', async () => {
  const html = await readFile(publicFile('index.html'), 'utf8');

  assert.match(html, /<title>야간자율학습<\/title>/);
  assert.match(html, /id="create-room-form"/);
  assert.match(html, /id="join-room-form"/);
  assert.match(html, /<label[^>]*for="player-name"/);
  assert.match(html, /<label[^>]*for="room-code"/);
});

test('경기 화면에는 캔버스·HUD·근접 경고·감시선 경고가 분리돼 있다', async () => {
  const html = await readFile(publicFile('index.html'), 'utf8');

  assert.match(html, /<canvas[^>]*id="game-canvas"/);
  assert.match(html, /id="game-hud"/);
  assert.match(html, /id="threat-edge"[^>]*aria-hidden="true"/);
  assert.match(html, /id="detected-alert"[^>]*aria-live="assertive"/);
  assert.match(html, /id="health-label"/);
  assert.match(html, /id="stamina-value"/);
  assert.match(html, /id="item-label"/);
  assert.match(html, /id="item-progressbar"/);
  assert.match(html, /id="item-key"/);
  assert.match(html, /<kbd>Q<\/kbd>/);
  assert.match(html, /id="mission-count">0 \/ 4/);
});

test('사용자가 화면 동작 감소를 직접 선택할 수 있다', async () => {
  const html = await readFile(publicFile('index.html'), 'utf8');
  const css = await readFile(publicFile('styles.css'), 'utf8');

  assert.match(html, /id="reduced-motion"/);
  assert.match(css, /prefers-reduced-motion/);
});

test('준비실에서 역할·캐릭터·아이템·퍽 세 개를 고르고 준비 상태와 카운트다운을 확인한다', async () => {
  const html = await readFile(publicFile('index.html'), 'utf8');
  const css = await readFile(publicFile('styles.css'), 'utf8');

  assert.match(html, /<form[^>]*id="preparation-form"/);
  assert.match(html, /<label[^>]*for="preparation-role"/);
  assert.match(html, /<select[^>]*id="preparation-character"/);
  assert.match(html, /<select[^>]*id="preparation-item"/);
  assert.match(html, /<fieldset[^>]*id="preparation-perks"/);
  assert.match(html, /<legend>[^<]*퍽/);
  assert.match(html, /id="ready-toggle"/);
  assert.match(html, /id="countdown-status"[^>]*aria-live="assertive"/);
  assert.match(css, /\.preparation-card/);
  assert.match(css, /\.ready-state/);
});

test('게임 중 연결 끊김과 종료 후 메인 복귀를 명확히 제공한다', async () => {
  const html = await readFile(publicFile('index.html'), 'utf8');

  assert.match(html, /id="connection-overlay"[^>]*role="status"/);
  assert.match(html, /id="return-main"[^>]*>메인으로 돌아가기<\/button>/);
  assert.match(html, /role="progressbar"/);
});
