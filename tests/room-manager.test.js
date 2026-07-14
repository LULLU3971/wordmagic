import test from 'node:test';
import assert from 'node:assert/strict';

import { RoomManager } from '../server/room-manager.js';

function player(id) {
  return { id, name: `player-${id}` };
}

function spell(id = 'spark', incantation = '불') {
  return {
    name: `spell-${id}`,
    element: 'fire',
    incantation,
  };
}

function robeIds(room) {
  return room.robeStock.map(({ id }) => id);
}

function reservedBy(room, robeId) {
  return room.robeStock.find(({ id }) => id === robeId)?.reservedBy ?? null;
}

function prepare(rooms, code, playerId, robeId, spells = [spell(playerId)]) {
  rooms.updatePreparation(code, playerId, { spells });
  rooms.reserveRobe(code, playerId, robeId);
}

function createDuel() {
  const rooms = new RoomManager({ codeGenerator: () => 'ABC123' });
  const room = rooms.createRoom(player('host'));
  rooms.joinRoom(room.code, player('guest'));
  const [firstRobe, secondRobe, alternateRobe] = robeIds(room);
  prepare(rooms, room.code, 'host', firstRobe);
  prepare(rooms, room.code, 'guest', secondRobe);
  return { rooms, room, firstRobe, secondRobe, alternateRobe };
}

test('방은 역할과 봇 없이 1대1 타자 마법 준비 상태로 생성된다', () => {
  const rooms = new RoomManager({ codeGenerator: () => 'ABC123' });
  const room = rooms.createRoom(player('host'));
  const host = room.players[0];

  assert.equal(room.code, 'ABC123');
  assert.equal(room.hostId, 'host');
  assert.equal(room.phase, 'preparing');
  assert.equal(room.started, false);
  assert.equal(room.countdownEndsAt, null);
  assert.equal(room.countdownGeneration, 0);
  assert.deepEqual(
    {
      spells: host.spells,
      robeId: host.robeId,
      ready: host.ready,
      connected: host.connected,
    },
    { spells: [], robeId: null, ready: false, connected: true },
  );
  assert.equal('role' in host, false);
  assert.equal('rolePreference' in host, false);
  assert.equal('isBot' in host, false);
  assert.ok(room.robeStock.length >= 2);
  assert.ok(room.robeStock.every(({ id, reservedBy: owner }) => id && owner === null));
});

test('방 코드는 대소문자와 공백을 무시하고 정원은 정확히 두 명이다', () => {
  const rooms = new RoomManager({ codeGenerator: () => 'ABC123' });
  rooms.createRoom(player('host'));
  const room = rooms.joinRoom(' abc123 ', player('guest'));

  assert.equal(room.players.length, 2);
  assert.throws(() => rooms.joinRoom('ABC123', player('third')), /정원|full/i);
  assert.throws(() => rooms.joinRoom('ABC123', player('guest')), /정원|full|already/i);
});

test('대기실 목록은 제목과 잠금 상태만 공개하고 비밀번호를 검증한다', () => {
  const rooms = new RoomManager({ codeGenerator: () => 'ABC123' });
  const room = rooms.createRoom(player('host'), {
    title: '별빛 결투장',
    password: 'secret-별빛',
  });

  const [lobby] = rooms.listLobbies();
  assert.deepEqual(lobby, {
    id: 'ABC123',
    title: '별빛 결투장',
    name: '별빛 결투장',
    hostName: 'player-host',
    players: 1,
    maxPlayers: 2,
    locked: true,
    phase: 'preparing',
    status: 'waiting',
    joinable: true,
    createdAt: room.createdAt,
  });
  assert.equal(JSON.stringify(lobby).includes('secret-별빛'), false);
  assert.equal(JSON.stringify(room).includes('secret-별빛'), false);
  assert.match(
    room.passwordHash,
    /^scrypt\$v=1\$N=16384,r=8,p=1\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/,
  );
  assert.equal('passwordSalt' in room, false);

  const samePasswordRoom = new RoomManager({ codeGenerator: () => 'XYZ789' })
    .createRoom(player('other-host'), { password: 'secret-별빛' });
  assert.notEqual(samePasswordRoom.passwordHash, room.passwordHash);
  assert.throws(
    () => rooms.joinRoom(room.code, player('guest'), { password: 'wrong' }),
    /비밀번호|password/i,
  );
  rooms.joinRoom(room.code, player('guest'), { password: 'secret-별빛' });
  assert.equal(room.players.length, 2);
});

test('플레이어는 유효한 사용자 제작 마법을 최대 다섯 개까지 장착할 수 있다', () => {
  const rooms = new RoomManager({ codeGenerator: () => 'ABC123' });
  const room = rooms.createRoom(player('host'));
  const incantations = ['불', '불꽃', '화염', '타오르는 불', '붉은 불기둥'];
  const fiveSpells = incantations.map((incantation, index) => spell(`spell-${index}`, incantation));

  rooms.updatePreparation(room.code, 'host', { spells: fiveSpells });
  assert.deepEqual(
    room.players[0].spells.map(({ name, incantation, element }) => ({ name, incantation, element })),
    fiveSpells,
  );
  assert.equal(room.players[0].ready, false);

  assert.throws(
    () => rooms.updatePreparation(room.code, 'host', { spells: [...fiveSpells, spell('sixth')] }),
    /5|다섯|spell/i,
  );
  assert.throws(
    () => rooms.updatePreparation(room.code, 'host', { spells: [spell('bad', '')] }),
    /영창|incantation|spell/i,
  );
  assert.throws(
    () => rooms.updatePreparation(room.code, 'missing', { spells: [spell()] }),
    /플레이어|player/i,
  );
});

test('클라이언트가 보낸 등급·피해·마나 수치를 버리고 서버 계산값만 저장한다', () => {
  const rooms = new RoomManager({ codeGenerator: () => 'ABC123' });
  const room = rooms.createRoom(player('host'));
  const forged = {
    ...spell('forged', '검은 불꽃이여 타올라라'),
    id: 'client-controlled-id',
    grade: 'ritual',
    damage: 9999,
    manaCost: 0,
    visualScale: 99,
  };

  rooms.updatePreparation(room.code, 'host', { spells: [forged] });
  const stored = room.players[0].spells[0];
  assert.notEqual(stored.damage, forged.damage);
  assert.notEqual(stored.manaCost, forged.manaCost);
  assert.notEqual(stored.visualScale, forged.visualScale);
  assert.ok(stored.grade);
  assert.ok(stored.graphemeCount > 0);
});

test('로브 예약은 선착순 단일 소유이며 선택을 바꾸면 이전 로브가 반환된다', () => {
  const rooms = new RoomManager({ codeGenerator: () => 'ABC123' });
  const room = rooms.createRoom(player('host'));
  rooms.joinRoom(room.code, player('guest'));
  const [fireRobe, waterRobe, sageRobe] = robeIds(room);

  rooms.reserveRobe(room.code, 'host', fireRobe);
  rooms.reserveRobe(room.code, 'guest', waterRobe);
  assert.equal(room.players[0].robeId, fireRobe);
  assert.equal(reservedBy(room, fireRobe), 'host');
  assert.throws(
    () => rooms.reserveRobe(room.code, 'guest', fireRobe),
    /매진|예약|sold|reserved/i,
  );
  assert.equal(room.players.find(({ id }) => id === 'guest').robeId, waterRobe);
  assert.equal(reservedBy(room, waterRobe), 'guest');

  rooms.reserveRobe(room.code, 'host', sageRobe);
  assert.equal(reservedBy(room, fireRobe), null);
  assert.equal(reservedBy(room, sageRobe), 'host');
  rooms.reserveRobe(room.code, 'guest', fireRobe);
  assert.equal(reservedBy(room, fireRobe), 'guest');
  assert.equal(reservedBy(room, waterRobe), null);
  assert.throws(
    () => rooms.reserveRobe(room.code, 'host', 'not-a-robe'),
    /로브|robe/i,
  );
});

test('두 명 모두 유효한 마법과 로브를 갖춰야 준비 및 3초 카운트다운이 가능하다', () => {
  const rooms = new RoomManager({ codeGenerator: () => 'ABC123' });
  const room = rooms.createRoom(player('host'));
  rooms.joinRoom(room.code, player('guest'));
  const [firstRobe, secondRobe] = robeIds(room);

  assert.throws(() => rooms.setReady(room.code, 'host', true), /마법|주문|spell|loadout/i);
  rooms.updatePreparation(room.code, 'host', { spells: [spell('host')] });
  assert.throws(() => rooms.setReady(room.code, 'host', true), /로브|robe/i);
  rooms.reserveRobe(room.code, 'host', firstRobe);
  rooms.setReady(room.code, 'host', true);
  assert.equal(rooms.allHumansReady(room.code), false);

  prepare(rooms, room.code, 'guest', secondRobe, [spell('guest')]);
  rooms.setReady(room.code, 'guest', true);
  assert.equal(rooms.allHumansReady(room.code), true);

  const countdown = rooms.beginCountdown(room.code, { now: 1000 });
  assert.equal(countdown.phase, 'countdown');
  assert.equal(countdown.countdownEndsAt, 4000);
});

test('혼자서는 준비를 완료해도 카운트다운을 시작할 수 없다', () => {
  const rooms = new RoomManager({ codeGenerator: () => 'ABC123' });
  const room = rooms.createRoom(player('host'));
  prepare(rooms, room.code, 'host', robeIds(room)[0]);
  rooms.setReady(room.code, 'host', true);

  assert.equal(rooms.allHumansReady(room.code), false);
  assert.throws(() => rooms.beginCountdown(room.code), /두 명|2|ready|준비/i);
});

test('올바른 세대의 카운트다운만 게임을 시작하며 봇은 추가되지 않는다', () => {
  const { rooms, room } = createDuel();
  rooms.setReady(room.code, 'host', true);
  rooms.setReady(room.code, 'guest', true);
  const countdown = rooms.beginCountdown(room.code, { now: 2000 });
  const generation = countdown.countdownGeneration;

  assert.throws(
    () => rooms.completeCountdown(room.code, generation + 1),
    /카운트다운|countdown|stale/i,
  );
  const started = rooms.completeCountdown(room.code, generation);
  assert.equal(started.phase, 'playing');
  assert.equal(started.started, true);
  assert.equal(started.countdownEndsAt, null);
  assert.equal(started.players.length, 2);
  assert.ok(started.players.every(({ spells, robeId }) => spells.length > 0 && robeId));
  assert.ok(started.players.every((candidate) => !('isBot' in candidate)));
});

test('결투 종료 뒤 같은 대기실로 돌아오면 장비를 유지하고 준비만 해제한다', () => {
  const { rooms, room, firstRobe, secondRobe } = createDuel();
  rooms.setReady(room.code, 'host', true);
  rooms.setReady(room.code, 'guest', true);
  const countdown = rooms.beginCountdown(room.code, { now: 0 });
  rooms.completeCountdown(room.code, countdown.countdownGeneration);

  const reset = rooms.resetForRematch(room.code);
  assert.equal(reset.phase, 'preparing');
  assert.equal(reset.started, false);
  assert.equal(reset.countdownEndsAt, null);
  assert.ok(reset.players.every(({ ready }) => ready === false));
  assert.equal(reset.players.find(({ id }) => id === 'host').robeId, firstRobe);
  assert.equal(reset.players.find(({ id }) => id === 'guest').robeId, secondRobe);
  assert.ok(reset.players.every(({ spells }) => spells.length > 0));
  assert.equal(rooms.listLobbies()[0].joinable, false);
});

test('마법·로브·준비·퇴장·연결 변경은 진행 중인 카운트다운을 취소한다', () => {
  const actions = [
    (rooms, room) => rooms.updatePreparation(room.code, 'host', { spells: [spell('changed')] }),
    (rooms, room, firstRobe, alternateRobe) => rooms.reserveRobe(room.code, 'host', alternateRobe),
    (rooms, room) => rooms.setReady(room.code, 'host', false),
    (rooms, room) => rooms.leaveRoom(room.code, 'guest'),
    (rooms, room) => rooms.setConnected(room.code, 'guest', false),
  ];

  for (const act of actions) {
    const { rooms, room, firstRobe, alternateRobe } = createDuel();
    rooms.setReady(room.code, 'host', true);
    rooms.setReady(room.code, 'guest', true);
    const countdown = rooms.beginCountdown(room.code, { now: 0 });
    const generation = countdown.countdownGeneration;

    const changed = act(rooms, room, firstRobe, alternateRobe);
    assert.equal(changed.phase, 'preparing');
    assert.equal(changed.countdownEndsAt, null);
    assert.ok(changed.countdownGeneration > generation);
  }
});

test('연결 해제와 퇴장은 로브를 즉시 상점에 반환한다', () => {
  const { rooms, room, firstRobe, secondRobe } = createDuel();

  rooms.setConnected(room.code, 'host', false);
  assert.equal(room.players.find(({ id }) => id === 'host').robeId, null);
  assert.equal(reservedBy(room, firstRobe), null);

  rooms.leaveRoom(room.code, 'guest');
  assert.equal(reservedBy(room, secondRobe), null);
  assert.equal(room.players.length, 1);
});

test('방장 이양, 빈 방 삭제, 명시적 방 삭제를 처리한다', () => {
  const rooms = new RoomManager({ codeGenerator: () => 'ABC123' });
  rooms.createRoom(player('host'));
  rooms.joinRoom('ABC123', player('guest'));

  const migrated = rooms.leaveRoom('ABC123', 'host');
  assert.equal(migrated.hostId, 'guest');
  assert.equal(rooms.leaveRoom('ABC123', 'guest'), null);
  assert.equal(rooms.getRoom('ABC123'), null);

  rooms.createRoom(player('new-host'));
  assert.equal(rooms.deleteRoom(' abc123 '), true);
  assert.equal(rooms.deleteRoom('ABC123'), false);
});

test('준비 절차를 우회한 수동 시작은 허용하지 않는다', () => {
  const rooms = new RoomManager({ codeGenerator: () => 'ABC123' });
  rooms.createRoom(player('host'));

  assert.throws(() => rooms.startRoom('ABC123', 'host'), /준비|ready/i);
});
