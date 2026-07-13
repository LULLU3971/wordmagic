import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { io as createClient } from 'socket.io-client';

import {
  createIpRateLimiter,
  isAllowedOrigin,
  safeAcknowledge,
  sanitizeInput,
  startServer,
} from '../server/index.js';

function emitAck(socket, event, payload = {}) {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
}

async function waitFor(predicate, { timeoutMs = 2_000, intervalMs = 20 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return predicate();
}

test('비정상 입력과 ACK 값은 서버 이벤트 경계를 벗어나지 않는다', () => {
  assert.deepEqual(sanitizeInput(null), {
    left: false,
    right: false,
    jump: false,
    dash: false,
  });
  assert.deepEqual(sanitizeInput({
    left: 1,
    right: 'yes',
    jump: true,
    dash: {},
    damage: 999,
    mana: 999,
    castSpellId: 'forged',
  }), {
    left: true,
    right: true,
    jump: true,
    dash: true,
  });
  assert.doesNotThrow(() => safeAcknowledge('not-a-function', { ok: false }));

  let result;
  safeAcknowledge((payload) => { result = payload; }, { ok: true });
  assert.deepEqual(result, { ok: true });
});

test('Socket.IO 연결은 같은 Origin 또는 Origin 없는 로컬 클라이언트만 허용한다', () => {
  assert.equal(isAllowedOrigin(undefined, '127.0.0.1:3000'), true);
  assert.equal(isAllowedOrigin('http://127.0.0.1:3000', '127.0.0.1:3000'), true);
  assert.equal(isAllowedOrigin('https://evil.example', '127.0.0.1:3000'), false);
  assert.equal(isAllowedOrigin('not a url', '127.0.0.1:3000'), false);
});

test('IP rate limiter는 활성 주소 수를 제한하고 만료된 버킷을 정리한다', () => {
  let now = 0;
  const limiter = createIpRateLimiter({
    limit: 1,
    windowMs: 100,
    maxEntries: 2,
    now: () => now,
  });

  assert.equal(limiter.allow('10.0.0.1'), true);
  assert.equal(limiter.allow('10.0.0.1'), false);
  assert.equal(limiter.allow('10.0.0.2'), true);
  assert.equal(limiter.allow('10.0.0.3'), false);
  now = 101;
  assert.equal(limiter.allow('10.0.0.3'), true);
  assert.equal(limiter.size, 1);
});

test('방 생성과 입장 제한은 같은 IP의 여러 소켓에 합산된다', async (t) => {
  const runtime = await startServer({
    port: 0,
    roomIpRateLimit: 2,
    roomIpRateWindowMs: 10_000,
    roomIpRateMaxEntries: 16,
  });
  const url = `http://127.0.0.1:${runtime.port}`;
  const sockets = Array.from({ length: 3 }, () => createClient(url, {
    transports: ['websocket'],
  }));
  t.after(async () => {
    for (const socket of sockets) socket.disconnect();
    await runtime.close();
  });
  await Promise.all(sockets.map((socket) => once(socket, 'connect')));

  const created = await emitAck(sockets[0], 'create-room', { name: '생성자' });
  const joined = await emitAck(sockets[1], 'join-room', {
    code: created.room.code,
    name: '참가자',
  });
  const blocked = await emitAck(sockets[2], 'join-room', {
    code: created.room.code,
    name: '초과자',
  });

  assert.equal(created.ok, true);
  assert.equal(joined.ok, true);
  assert.equal(blocked.ok, false);
  assert.match(blocked.error, /빠릅니다|rate/i);
});

test('마지막 플레이어 연결이 유예 시간 뒤 끊기면 방과 세션을 정리한다', async (t) => {
  const runtime = await startServer({ port: 0, disconnectGraceMs: 20 });
  const socket = createClient(`http://127.0.0.1:${runtime.port}`, {
    transports: ['websocket'],
  });
  t.after(async () => runtime.close());

  await once(socket, 'connect');
  const created = await emitAck(socket, 'create-room', { name: '정리 대상' });
  socket.disconnect();
  const cleanedUp = await waitFor(() => runtime.rooms.getRoom(created.room.code) === null);

  assert.equal(cleanedUp, true);
  assert.equal(runtime.sessions.size, 0);
});
