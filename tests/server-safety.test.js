import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { io as createClient } from 'socket.io-client';

import {
  createIpRateLimiter,
  isAllowedOrigin,
  resolveNoticeRecipients,
  safeAcknowledge,
  sanitizeInput,
  startServer,
} from '../server/index.js';
import { defaultLoadoutForRole } from '../shared/loadouts.js';

function emitAck(socket, event, payload = {}) {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
}

test('비정상 입력과 ACK 값이 서버 이벤트 경계를 벗어나 예외를 내지 않는다', () => {
  assert.deepEqual(sanitizeInput(null), {
    up: false,
    down: false,
    left: false,
    right: false,
    sprint: false,
    interact: false,
    attack: false,
    useItem: false,
    facing: undefined,
  });
  assert.doesNotThrow(() => safeAcknowledge('not-a-function', { ok: false }));

  let result;
  safeAcknowledge((payload) => { result = payload; }, { ok: true });
  assert.deepEqual(result, { ok: true });
});

test('Socket.IO 연결은 같은 Origin 또는 Origin 없는 서버 클라이언트만 허용한다', () => {
  assert.equal(isAllowedOrigin(undefined, '127.0.0.1:3000'), true);
  assert.equal(isAllowedOrigin('http://127.0.0.1:3000', '127.0.0.1:3000'), true);
  assert.equal(isAllowedOrigin('https://evil.example', '127.0.0.1:3000'), false);
  assert.equal(isAllowedOrigin('not a url', '127.0.0.1:3000'), false);
});

test('알림 수신자는 actor, team, recipients, global 범위에 맞게 제한된다', () => {
  const players = [
    { id: 'student-1', role: 'student', isBot: false },
    { id: 'student-2', role: 'student', isBot: false },
    { id: 'teacher-1', role: 'teacher', isBot: false },
    { id: 'student-bot', role: 'student', isBot: true },
  ];

  assert.deepEqual(
    resolveNoticeRecipients({ audience: 'actor', actorId: 'student-1' }, players),
    ['student-1'],
  );
  assert.deepEqual(
    resolveNoticeRecipients({ audience: 'team', teamRole: 'student' }, players),
    ['student-1', 'student-2'],
  );
  assert.deepEqual(
    resolveNoticeRecipients({
      audience: 'recipients',
      recipientIds: ['teacher-1', 'missing', 'teacher-1'],
    }, players),
    ['teacher-1'],
  );
  assert.deepEqual(
    resolveNoticeRecipients({ audience: 'global' }, players),
    ['student-1', 'student-2', 'teacher-1'],
  );
});

test('범위가 생략된 알림은 명시 수신자와 actor를 우선하고 식별자가 없을 때만 전체 공개한다', () => {
  const players = [
    { id: 'student-1', role: 'student', isBot: false },
    { id: 'teacher-1', role: 'teacher', isBot: false },
  ];

  assert.deepEqual(
    resolveNoticeRecipients({ recipientIds: ['teacher-1'] }, players),
    ['teacher-1'],
  );
  assert.deepEqual(
    resolveNoticeRecipients({ actorId: 'student-1' }, players),
    ['student-1'],
  );
  assert.deepEqual(
    resolveNoticeRecipients({}, players),
    ['student-1', 'teacher-1'],
  );
  assert.deepEqual(
    resolveNoticeRecipients({ audience: 'unknown' }, players),
    [],
  );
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
  assert.equal(limiter.size, 2);
  assert.equal(limiter.allow('10.0.0.3'), false);
  assert.equal(limiter.size, 2);

  now = 101;
  assert.equal(limiter.allow('10.0.0.3'), true);
  assert.equal(limiter.size, 1);
});

test('방 생성과 참가 제한은 소켓이 달라도 같은 IP 요청을 합산한다', async (t) => {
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

  const created = await emitAck(sockets[0], 'create-room', {
    name: '생성자',
    rolePreference: 'student',
  });
  const joined = await emitAck(sockets[1], 'join-room', {
    code: created.room.code,
    name: '참가자',
    rolePreference: 'student',
  });
  const blocked = await emitAck(sockets[2], 'join-room', {
    code: created.room.code,
    name: '우회자',
    rolePreference: 'student',
  });

  assert.equal(created.ok, true);
  assert.equal(joined.ok, true);
  assert.equal(blocked.ok, false);
  assert.match(blocked.error, /빠릅니다|rate/i);
});

test('마지막 사람이 연결을 끊고 유예 시간이 지나면 경기와 방을 정리한다', async (t) => {
  const runtime = await startServer({
    port: 0,
    tickRate: 20,
    disconnectGraceMs: 20,
    preparationCountdownMs: 5,
  });
  const socket = createClient(`http://127.0.0.1:${runtime.port}`, {
    transports: ['websocket'],
  });
  t.after(async () => runtime.close());

  await once(socket, 'connect');
  const created = await emitAck(socket, 'create-room', {
    name: '정리 대상',
    rolePreference: 'student',
  });
  await emitAck(socket, 'update-preparation', {
    role: 'student',
    ...defaultLoadoutForRole('student'),
  });
  const gameStarted = once(socket, 'game-start');
  await emitAck(socket, 'set-ready', { ready: true });
  await gameStarted;
  assert.equal(runtime.sessions.size, 1);

  socket.disconnect();
  await new Promise((resolve) => setTimeout(resolve, 250));

  assert.equal(runtime.sessions.size, 0);
  assert.equal(runtime.rooms.getRoom(created.room.code), null);
});
