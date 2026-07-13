import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { io as createClient } from 'socket.io-client';

import { startServer } from '../server/index.js';
import { defaultLoadoutForRole } from '../shared/loadouts.js';

function emitAck(socket, event, payload = {}) {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
}

function selection(role) {
  return { role, ...defaultLoadoutForRole(role) };
}

async function connectClient(url) {
  const socket = createClient(url, { transports: ['websocket'] });
  await once(socket, 'connect');
  return socket;
}

test('모든 사람이 캐릭터와 장비를 준비 완료하면 3초 카운트다운 뒤 4대1 경기가 자동 시작된다', async (t) => {
  const runtime = await startServer({ port: 0, tickRate: 20, preparationCountdownMs: 30 });
  const url = `http://127.0.0.1:${runtime.port}`;
  const host = await connectClient(url);
  const guest = await connectClient(url);

  t.after(async () => {
    host.disconnect();
    guest.disconnect();
    await runtime.close();
  });

  const created = await emitAck(host, 'create-room', { name: '반장', rolePreference: 'student' });
  const joined = await emitAck(guest, 'join-room', {
    code: created.room.code.toLowerCase(),
    name: '당직',
    rolePreference: 'teacher',
  });
  assert.equal(created.room.phase, 'preparing');
  assert.equal(joined.room.players.length, 2);

  assert.equal((await emitAck(host, 'update-preparation', selection('student'))).ok, true);
  assert.equal((await emitAck(guest, 'update-preparation', selection('teacher'))).ok, true);
  assert.equal((await emitAck(host, 'start-game')).ok, false, '예전 수동 시작 이벤트는 우회할 수 없다');

  await emitAck(host, 'set-ready', { ready: true });
  const countdownStarted = once(host, 'countdown-started');
  const hostGameStarted = once(host, 'game-start');
  const guestGameStarted = once(guest, 'game-start');
  const readyAt = Date.now();
  const readyResult = await emitAck(guest, 'set-ready', { ready: true });
  const [countdown] = await countdownStarted;
  const [[hostGame], [guestGame]] = await Promise.all([hostGameStarted, guestGameStarted]);

  assert.equal(readyResult.ok, true);
  assert.equal(countdown.phase, 'countdown');
  assert.ok(countdown.countdownEndsAt >= readyAt);
  assert.equal(hostGame.room.phase, 'playing');
  assert.equal(guestGame.players.length, 5);
  assert.equal(guestGame.players.filter(({ role }) => role === 'teacher').length, 1);
  assert.equal(runtime.sessions.size, 1);
});

test('준비 정보는 본인만 바꾸고 상대 역할의 퍽은 로비 스냅샷에서 숨긴다', async (t) => {
  const runtime = await startServer({ port: 0, preparationCountdownMs: 1000 });
  const url = `http://127.0.0.1:${runtime.port}`;
  const host = await connectClient(url);
  const guest = await connectClient(url);
  t.after(async () => {
    host.disconnect();
    guest.disconnect();
    await runtime.close();
  });

  const created = await emitAck(host, 'create-room', { name: '학생', rolePreference: 'student' });
  await emitAck(guest, 'join-room', { code: created.room.code, name: '교사', rolePreference: 'teacher' });

  const hostLobby = once(host, 'lobby-state');
  const teacher = selection('teacher');
  const updated = await emitAck(guest, 'update-preparation', teacher);
  const [viewerRoom] = await hostLobby;

  assert.equal(updated.ok, true);
  const opposing = viewerRoom.players.find(({ id }) => id === guest.id);
  assert.equal(opposing.perksHidden, true);
  assert.equal('perkIds' in opposing, false);

  const invalidReady = await emitAck(host, 'set-ready', { ready: 'yes' });
  assert.equal(invalidReady.ok, false);
  assert.match(invalidReady.error, /준비|boolean/i);

  const malformed = await emitAck(host, 'update-preparation', {
    ...selection('student'),
    perkIds: ['not-a-real-perk'],
  });
  assert.equal(malformed.ok, false);
  assert.match(malformed.error, /퍽|perk/i);
});

test('카운트다운 중 준비 정보를 바꾸면 타이머가 취소되어 경기가 시작되지 않는다', async (t) => {
  const runtime = await startServer({ port: 0, preparationCountdownMs: 80 });
  const url = `http://127.0.0.1:${runtime.port}`;
  const socket = await connectClient(url);
  t.after(async () => {
    socket.disconnect();
    await runtime.close();
  });

  const created = await emitAck(socket, 'create-room', { name: '연습생', rolePreference: 'student' });
  await emitAck(socket, 'update-preparation', selection('student'));
  await emitAck(socket, 'set-ready', { ready: true });
  const changed = await emitAck(socket, 'update-preparation', selection('student'));

  assert.equal(changed.ok, true);
  await new Promise((resolve) => setTimeout(resolve, 140));
  assert.equal(runtime.sessions.size, 0);
  assert.equal(runtime.rooms.getRoom(created.room.code).phase, 'preparing');
});

test('카운트다운 중 연결이 끊기면 즉시 취소하고 재접속 전에는 시작하지 않는다', async (t) => {
  const runtime = await startServer({
    port: 0,
    preparationCountdownMs: 80,
    disconnectGraceMs: 500,
  });
  const url = `http://127.0.0.1:${runtime.port}`;
  const host = await connectClient(url);
  const guest = await connectClient(url);
  t.after(async () => {
    host.disconnect();
    guest.disconnect();
    await runtime.close();
  });

  const created = await emitAck(host, 'create-room', { name: '학생', rolePreference: 'student' });
  await emitAck(guest, 'join-room', { code: created.room.code, name: '교사', rolePreference: 'teacher' });
  await emitAck(host, 'update-preparation', selection('student'));
  await emitAck(guest, 'update-preparation', selection('teacher'));
  await emitAck(host, 'set-ready', { ready: true });
  await emitAck(guest, 'set-ready', { ready: true });
  const guestId = guest.id;
  guest.disconnect();

  await new Promise((resolve) => setTimeout(resolve, 140));
  const room = runtime.rooms.getRoom(created.room.code);
  assert.equal(runtime.sessions.size, 0);
  assert.equal(room.phase, 'preparing');
  assert.equal(room.players.find(({ id }) => id === guestId).connected, false);
});

test('존재하지 않는 방 참가 요청은 한국어 오류를 반환한다', async (t) => {
  const runtime = await startServer({ port: 0 });
  const socket = await connectClient(`http://127.0.0.1:${runtime.port}`);
  t.after(async () => {
    socket.disconnect();
    await runtime.close();
  });

  const result = await emitAck(socket, 'join-room', {
    code: 'NONE00',
    name: '늦은 학생',
    rolePreference: 'student',
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /방/);
});
