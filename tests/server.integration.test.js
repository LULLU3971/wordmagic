import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { io as createClient } from 'socket.io-client';

import { startServer } from '../server/index.js';

function emitAck(socket, event, payload = {}) {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
}

async function connectClient(url) {
  const socket = createClient(url, { transports: ['websocket'] });
  await once(socket, 'connect');
  return socket;
}

function spell(name, incantation = '불꽃') {
  return {
    id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    name,
    element: 'fire',
    incantation,
    grade: 'mythic',
    damage: 999,
    manaCost: 0,
  };
}

async function prepare(socket, robeId, spells = [spell('Spark')]) {
  const updated = await emitAck(socket, 'update-preparation', { spells });
  assert.equal(updated.ok, true, updated.error);
  const reserved = await emitAck(socket, 'reserve-robe', { robeId });
  assert.equal(reserved.ok, true, reserved.error);
  return reserved.room;
}

test('두 플레이어가 주문과 서로 다른 로브를 준비하면 3초 카운트다운 뒤 결투가 시작된다', async (t) => {
  const runtime = await startServer({ port: 0, tickRate: 30, preparationCountdownMs: 30 });
  const url = `http://127.0.0.1:${runtime.port}`;
  const host = await connectClient(url);
  const guest = await connectClient(url);
  t.after(async () => {
    host.disconnect();
    guest.disconnect();
    await runtime.close();
  });

  const created = await emitAck(host, 'create-room', { name: '진홍 마도사' });
  const joined = await emitAck(guest, 'join-room', {
    code: created.room.code.toLowerCase(),
    name: '청람 마도사',
  });
  assert.equal(created.ok, true);
  assert.equal(joined.room.players.length, 2);
  const [firstRobe, secondRobe] = created.room.robeStock.map(({ id }) => id);
  await prepare(host, firstRobe, [spell('불씨', '불')]);
  await prepare(guest, secondRobe, [spell('물결', '푸른 물결')]);

  await emitAck(host, 'set-ready', { ready: true });
  const countdownStarted = once(host, 'countdown-started');
  const hostStarted = once(host, 'game-start');
  const guestStarted = once(guest, 'game-start');
  const readyResult = await emitAck(guest, 'set-ready', { ready: true });
  const [countdown] = await countdownStarted;
  const [[hostGame], [guestGame]] = await Promise.all([hostStarted, guestStarted]);

  assert.equal(readyResult.ok, true);
  assert.equal(countdown.phase, 'countdown');
  assert.equal(countdown.durationMs, 30);
  assert.equal(hostGame.room.phase, 'playing');
  assert.equal(hostGame.snapshot.players.length, 2);
  assert.equal(guestGame.snapshot.self.id, guest.id);
  assert.equal(runtime.sessions.size, 1);
});

test('동일 로브 동시 구매는 한 명만 성공하며 공개 로비에 예약자 ID를 노출하지 않는다', async (t) => {
  const runtime = await startServer({ port: 0 });
  const url = `http://127.0.0.1:${runtime.port}`;
  const first = await connectClient(url);
  const second = await connectClient(url);
  t.after(async () => {
    first.disconnect();
    second.disconnect();
    await runtime.close();
  });

  const created = await emitAck(first, 'create-room', { name: '첫째' });
  await emitAck(second, 'join-room', { code: created.room.code, name: '둘째' });
  const robeId = created.room.robeStock[0].id;
  const [firstResult, secondResult] = await Promise.all([
    emitAck(first, 'reserve-robe', { robeId }),
    emitAck(second, 'reserve-robe', { robeId }),
  ]);

  assert.equal([firstResult.ok, secondResult.ok].filter(Boolean).length, 1);
  const winner = firstResult.ok ? firstResult : secondResult;
  assert.equal(winner.room.robeStock.find((robe) => robe.id === robeId).soldOut, true);
  assert.ok(winner.room.robeStock.every((robe) => !('reservedBy' in robe)));
});

test('서버는 조작된 등급·피해·마나를 무시하고 상대 영창문을 숨긴다', async (t) => {
  const runtime = await startServer({ port: 0 });
  const url = `http://127.0.0.1:${runtime.port}`;
  const host = await connectClient(url);
  const guest = await connectClient(url);
  t.after(async () => {
    host.disconnect();
    guest.disconnect();
    await runtime.close();
  });

  const created = await emitAck(host, 'create-room', { name: '호스트' });
  await emitAck(guest, 'join-room', { code: created.room.code, name: '게스트' });
  const forged = spell('위조 주문', '아주 짧은 불');
  const updated = await emitAck(host, 'update-preparation', { spells: [forged] });

  assert.equal(updated.ok, true, updated.error);
  const ownSpell = updated.room.players.find(({ id }) => id === host.id).spells[0];
  assert.notEqual(ownSpell.damage, 999);
  assert.notEqual(ownSpell.manaCost, 0);
  assert.notEqual(ownSpell.grade, 'mythic');

  const guestLobbyPromise = new Promise((resolve) => {
    function listener(room) {
      const current = room.players
        .find(({ id }) => id === host.id)
        ?.spells?.[0];
      if (current?.name !== '비밀 주문') return;
      guest.off('lobby-state', listener);
      resolve(room);
    }
    guest.on('lobby-state', listener);
  });
  const secretUpdated = await emitAck(host, 'update-preparation', {
    spells: [spell('비밀 주문', '상대에게 숨길 문장')],
  });
  assert.equal(secretUpdated.ok, true);
  const guestLobby = await guestLobbyPromise;
  const opponent = guestLobby.players.find(({ id }) => id === host.id);
  assert.equal(opponent.spells[0].incantation, undefined);
  assert.equal(opponent.spells[0].name, '비밀 주문');
});

test('준비 중 주문을 바꾸면 진행 중인 카운트다운이 취소된다', async (t) => {
  const runtime = await startServer({ port: 0, preparationCountdownMs: 100 });
  const url = `http://127.0.0.1:${runtime.port}`;
  const host = await connectClient(url);
  const guest = await connectClient(url);
  t.after(async () => {
    host.disconnect();
    guest.disconnect();
    await runtime.close();
  });

  const created = await emitAck(host, 'create-room', { name: '호스트' });
  await emitAck(guest, 'join-room', { code: created.room.code, name: '게스트' });
  const [firstRobe, secondRobe] = created.room.robeStock.map(({ id }) => id);
  await prepare(host, firstRobe);
  await prepare(guest, secondRobe);
  await emitAck(host, 'set-ready', { ready: true });
  await emitAck(guest, 'set-ready', { ready: true });
  const changed = await emitAck(host, 'update-preparation', {
    spells: [spell('Changed', '바뀐 영창')],
  });

  assert.equal(changed.ok, true);
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(runtime.sessions.size, 0);
  assert.equal(runtime.rooms.getRoom(created.room.code).phase, 'preparing');
});

test('없는 방 입장은 이해할 수 있는 오류를 돌려준다', async (t) => {
  const runtime = await startServer({ port: 0 });
  const socket = await connectClient(`http://127.0.0.1:${runtime.port}`);
  t.after(async () => {
    socket.disconnect();
    await runtime.close();
  });

  const result = await emitAck(socket, 'join-room', { code: 'NONE00', name: '방문자' });
  assert.equal(result.ok, false);
  assert.match(result.error, /방|room/i);
});
