import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { io as createClient } from 'socket.io-client';

import { startServer } from '../server/index.js';

function emitAck(socket, event, payload = {}) {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
}

function waitFor(socket, event, predicate = () => true, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off(event, listener);
      reject(new Error(`${event} timeout`));
    }, timeoutMs);
    function listener(payload) {
      if (!predicate(payload)) return;
      clearTimeout(timeout);
      socket.off(event, listener);
      resolve(payload);
    }
    socket.on(event, listener);
  });
}

function spell(name, incantation, element = 'fire') {
  return { id: name.toLowerCase(), name, incantation, element };
}

async function createStartedDuel(t, options = {}) {
  const runtime = await startServer({
    port: 0,
    tickRate: 60,
    preparationCountdownMs: 5,
    ...options,
  });
  const url = `http://127.0.0.1:${runtime.port}`;
  const host = createClient(url, { transports: ['websocket'] });
  const guest = createClient(url, { transports: ['websocket'] });
  await Promise.all([once(host, 'connect'), once(guest, 'connect')]);
  t.after(async () => {
    host.disconnect();
    guest.disconnect();
    await runtime.close();
  });

  const created = await emitAck(host, 'create-room', { name: '적색' });
  await emitAck(guest, 'join-room', { code: created.room.code, name: '청색' });
  const robeIds = created.room.robeStock.map(({ id }) => id);
  const hostSpells = [spell('spark', '불', 'fire'), spell('wave', '푸른 물결', 'water')];
  const guestSpells = [spell('gust', '바람', 'wind')];
  await emitAck(host, 'update-preparation', { spells: hostSpells });
  await emitAck(guest, 'update-preparation', { spells: guestSpells });
  await emitAck(host, 'reserve-robe', { robeId: robeIds[0] });
  await emitAck(guest, 'reserve-robe', { robeId: robeIds[1] });
  await emitAck(host, 'set-ready', { ready: true });
  const hostStart = waitFor(host, 'game-start', ({ snapshot }) => Boolean(snapshot));
  const guestStart = waitFor(guest, 'game-start', ({ snapshot }) => Boolean(snapshot));
  await emitAck(guest, 'set-ready', { ready: true });
  const [hostGame, guestGame] = await Promise.all([hostStart, guestStart]);
  return { runtime, host, guest, roomCode: created.room.code, hostGame, guestGame };
}

test('서버 경기 루프가 사이드뷰 이동 결과를 두 플레이어에게 전송한다', async (t) => {
  const { host, guest, hostGame } = await createStartedDuel(t);
  const initialX = hostGame.snapshot.self.x;
  host.emit('input', { right: true });
  const ownMoved = await waitFor(host, 'snapshot', (snapshot) => snapshot.self.x > initialX + 3);
  const opponentMoved = await waitFor(
    guest,
    'snapshot',
    (snapshot) => snapshot.players.some(({ id, x }) => id === host.id && x > initialX + 3),
  );
  host.emit('input', {});

  assert.ok(ownMoved.self.x > initialX);
  assert.ok(opponentMoved.players.find(({ id }) => id === host.id).x > initialX);
  assert.equal(ownMoved.arena.width, 1280);
});

test('주문 오타는 처음으로 되돌리고 정확한 영창은 서버가 마나를 쓰고 투사체를 만든다', async (t) => {
  const { host, hostGame } = await createStartedDuel(t);
  const spellId = hostGame.snapshot.self.spells[0].id;
  const manaBefore = hostGame.snapshot.self.mana;
  const started = await emitAck(host, 'start-cast', { slot: 0 });
  assert.equal(started.ok, true, started.error);
  assert.equal(started.typing.mode, 'spell');
  assert.equal(started.typing.target, '불');

  const typo = await emitAck(host, 'typing-commit', {
    typingId: started.typing.id,
    seq: 1,
    text: '물',
  });
  assert.equal(typo.ok, true);
  assert.equal(typo.typing.progress, 0);
  assert.equal(typo.typing.reset, true);

  const firedSnapshot = waitFor(
    host,
    'snapshot',
    (snapshot) => snapshot.projectiles.some(({ spellId: id }) => id === spellId),
  );
  const typingEnded = waitFor(
    host,
    'typing-ended',
    (payload) => payload.typingId === started.typing.id,
  );
  const completed = await emitAck(host, 'typing-commit', {
    typingId: started.typing.id,
    seq: 2,
    text: '불',
  });
  const snapshot = await firedSnapshot;
  const ended = await typingEnded;
  assert.equal(completed.ok, true);
  assert.equal(completed.completed, true);
  assert.equal(ended.reason, 'completed');
  assert.equal(ended.typingId, started.typing.id);
  assert.ok(snapshot.self.mana < manaBefore);
});

test('명상은 정확한 글자마다 마나를 회복하고 오타 시 종료와 5초 쿨타임을 준다', async (t) => {
  const { runtime, host, roomCode } = await createStartedDuel(t);
  const session = runtime.sessions.get(roomCode);
  const player = session.state.players.find(({ id }) => id === host.id);
  player.mana = 20;

  const started = await emitAck(host, 'start-meditation');
  assert.equal(started.ok, true, started.error);
  const firstGrapheme = [...started.typing.target.normalize('NFC')][0];
  const correct = await emitAck(host, 'typing-commit', {
    typingId: started.typing.id,
    seq: 1,
    text: firstGrapheme,
  });
  assert.equal(correct.ok, true);
  assert.equal(correct.manaGained, 1);

  const failed = await emitAck(host, 'typing-commit', {
    typingId: started.typing.id,
    seq: 2,
    text: '틀',
  });
  assert.equal(failed.ok, true);
  assert.equal(failed.ended, true);
  assert.equal(failed.reason, 'mistake');
  assert.ok(player.meditationCooldown >= 4.9);

  const blocked = await emitAck(host, 'start-meditation');
  assert.equal(blocked.ok, false);
  assert.match(blocked.error, /쿨타임|cooldown/i);
});

test('클라이언트가 보낸 피해·마나·주문 ID는 직접 적용되지 않는다', async (t) => {
  const { runtime, host, guest, roomCode } = await createStartedDuel(t);
  const state = runtime.sessions.get(roomCode).state;
  const target = state.players.find(({ id }) => id === guest.id);
  const before = { hp: target.hp, mana: target.mana };

  host.emit('input', { damage: 9999, mana: 9999, castSpellId: 'forged' });
  host.emit('typing-complete', { targetId: guest.id, damage: 9999 });
  await new Promise((resolve) => setTimeout(resolve, 60));

  assert.deepEqual({ hp: target.hp, mana: target.mana }, before);
});

test('매크로처럼 연속 전송한 타자는 세션별 속도 제한에 걸린다', async (t) => {
  const { host } = await createStartedDuel(t);
  const started = await emitAck(host, 'start-cast', { slot: 1 });
  assert.equal(started.ok, true, started.error);
  const characters = [...started.typing.target];

  for (let index = 0; index < 3; index += 1) {
    const accepted = await emitAck(host, 'typing-commit', {
      typingId: started.typing.id,
      seq: index + 1,
      text: characters[index],
    });
    assert.equal(accepted.ok, true, accepted.error);
  }
  const blocked = await emitAck(host, 'typing-commit', {
    typingId: started.typing.id,
    seq: 4,
    text: characters[3],
  });
  assert.equal(blocked.ok, false);
  assert.match(blocked.error, /속도|speed/i);
});

test('이전 타자 세션의 늦은 취소 요청은 현재 영창을 취소하지 못한다', async (t) => {
  const { runtime, host, roomCode } = await createStartedDuel(t);
  const started = await emitAck(host, 'start-cast', { slot: 0 });
  assert.equal(started.ok, true);

  const stale = await emitAck(host, 'typing-cancel', { typingId: 'old-session' });
  assert.equal(stale.ok, false);
  const player = runtime.sessions.get(roomCode).state.players
    .find(({ id }) => id === host.id);
  assert.equal(player.state, 'casting');

  const typingEnded = waitFor(
    host,
    'typing-ended',
    (payload) => payload.typingId === started.typing.id,
  );
  const current = await emitAck(host, 'typing-cancel', { typingId: started.typing.id });
  const ended = await typingEnded;
  assert.equal(current.ok, true);
  assert.equal(ended.typingId, started.typing.id);
  assert.equal(ended.reason, 'cancelled');
  assert.equal(player.state, 'mobile');
});
