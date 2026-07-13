import test from 'node:test';
import assert from 'node:assert/strict';

import { RoomManager } from '../server/room-manager.js';
import { defaultLoadoutForRole } from '../shared/loadouts.js';

function player(id, rolePreference = 'student') {
  return { id, name: `player-${id}`, rolePreference };
}

function selection(role) {
  return { role, ...defaultLoadoutForRole(role) };
}

test('방은 준비 단계와 완전한 플레이어 준비 상태로 생성된다', () => {
  const rooms = new RoomManager({ codeGenerator: () => 'ABC123' });
  const room = rooms.createRoom(player('host', 'teacher'));

  assert.equal(room.code, 'ABC123');
  assert.equal(room.hostId, 'host');
  assert.equal(room.phase, 'preparing');
  assert.equal(room.started, false);
  assert.equal(room.countdownGeneration, 0);
  assert.deepEqual(
    {
      role: room.players[0].role,
      ready: room.players[0].ready,
      connected: room.players[0].connected,
    },
    { role: 'teacher', ready: false, connected: true },
  );
  assert.ok(room.players[0].characterId);
  assert.equal(room.players[0].itemId, null);
  assert.ok(Array.isArray(room.players[0].perkIds));
});

test('방 코드는 대소문자와 공백을 무시하고 참가자를 받는다', () => {
  const rooms = new RoomManager({ codeGenerator: () => 'ABC123' });
  rooms.createRoom(player('host'));
  const room = rooms.joinRoom(' abc123 ', player('guest'));

  assert.equal(room.players.length, 2);
  assert.equal(room.phase, 'preparing');
});

test('플레이어는 자신의 역할·캐릭터·아이템·퍽만 유효한 조합으로 변경한다', () => {
  const rooms = new RoomManager({ codeGenerator: () => 'ABC123' });
  rooms.createRoom(player('host'));
  rooms.joinRoom('ABC123', player('guest'));

  const teacher = selection('teacher');
  const room = rooms.updatePreparation('ABC123', 'guest', teacher);
  const guest = room.players.find(({ id }) => id === 'guest');
  assert.deepEqual(
    {
      role: guest.role,
      characterId: guest.characterId,
      itemId: guest.itemId,
      perkIds: guest.perkIds,
      ready: guest.ready,
    },
    { ...teacher, ready: false },
  );

  assert.throws(
    () => rooms.updatePreparation('ABC123', 'missing', selection('student')),
    /플레이어|player/i,
  );
  assert.throws(
    () => rooms.updatePreparation('ABC123', 'guest', {
      ...teacher,
      perkIds: [...teacher.perkIds, 'extra-perk', 'extra-perk-2'],
    }),
    /퍽|perk/i,
  );
});

test('모든 연결된 사람이 준비해야 카운트다운을 시작하고 세대 번호로 중복 시작을 막는다', () => {
  const rooms = new RoomManager({ codeGenerator: () => 'ABC123' });
  rooms.createRoom(player('host', 'student'));
  rooms.joinRoom('ABC123', player('guest', 'teacher'));

  rooms.setReady('ABC123', 'host', true);
  assert.equal(rooms.allHumansReady('ABC123'), false);
  rooms.setReady('ABC123', 'guest', true);
  assert.equal(rooms.allHumansReady('ABC123'), true);

  const countdown = rooms.beginCountdown('ABC123', { now: 1000, countdownMs: 3000 });
  assert.equal(countdown.phase, 'countdown');
  assert.equal(countdown.countdownEndsAt, 4000);
  const generation = countdown.countdownGeneration;

  assert.throws(
    () => rooms.completeCountdown('ABC123', generation + 1),
    /카운트다운|countdown/i,
  );
  const started = rooms.completeCountdown('ABC123', generation);
  assert.equal(started.phase, 'playing');
  assert.equal(started.started, true);
  assert.equal(started.players.length, 5);
  assert.equal(started.players.filter(({ role }) => role === 'teacher').length, 1);
  assert.equal(started.players.filter(({ role }) => role === 'student').length, 4);
  assert.equal(started.players.filter(({ isBot }) => isBot).length, 3);
  assert.ok(started.players.every(({ role, characterId, itemId, perkIds }) => (
    characterId && (role === 'teacher' ? itemId === null : Boolean(itemId))
      && Array.isArray(perkIds) && perkIds.length <= 3
  )));
});

test('준비 변경·입장·퇴장·연결 끊김은 진행 중인 카운트다운을 취소한다', () => {
  const actions = [
    (rooms) => rooms.updatePreparation('ABC123', 'host', selection('student')),
    (rooms) => rooms.joinRoom('ABC123', player('late')),
    (rooms) => rooms.leaveRoom('ABC123', 'guest'),
    (rooms) => rooms.setConnected('ABC123', 'guest', false),
  ];

  for (const act of actions) {
    const rooms = new RoomManager({ codeGenerator: () => 'ABC123' });
    rooms.createRoom(player('host', 'student'));
    rooms.joinRoom('ABC123', player('guest', 'teacher'));
    rooms.setReady('ABC123', 'host', true);
    rooms.setReady('ABC123', 'guest', true);
    const before = rooms.beginCountdown('ABC123', { now: 0, countdownMs: 3000 });
    const generation = before.countdownGeneration;

    const room = act(rooms);
    assert.equal(room.phase, 'preparing');
    assert.equal(room.countdownEndsAt, null);
    assert.ok(room.countdownGeneration > generation);
  }
});

test('같은 역할 정원을 넘긴 준비 완료와 수동 경기 시작 우회는 거부된다', () => {
  const rooms = new RoomManager({ codeGenerator: () => 'ABC123' });
  rooms.createRoom(player('host', 'teacher'));
  rooms.joinRoom('ABC123', player('guest', 'teacher'));

  rooms.setReady('ABC123', 'host', true);
  assert.throws(() => rooms.setReady('ABC123', 'guest', true), /선생님|teacher/i);
  assert.throws(() => rooms.startRoom('ABC123', 'host'), /준비|ready|지원하지/i);
});

test('방 정원은 사람 플레이어 5명을 넘지 않고 방장 이양과 빈 방 삭제를 처리한다', () => {
  const rooms = new RoomManager({ codeGenerator: () => 'ABC123' });
  rooms.createRoom(player('p1'));
  for (let index = 2; index <= 5; index += 1) rooms.joinRoom('ABC123', player(`p${index}`));
  assert.throws(() => rooms.joinRoom('ABC123', player('p6')), /정원|full/i);

  const migrated = rooms.leaveRoom('ABC123', 'p1');
  assert.equal(migrated.hostId, 'p2');
  for (let index = 2; index <= 5; index += 1) rooms.leaveRoom('ABC123', `p${index}`);
  assert.equal(rooms.getRoom('ABC123'), null);
});

test('서버가 종료된 방을 명시적으로 제거할 수 있다', () => {
  const rooms = new RoomManager({ codeGenerator: () => 'ABC123' });
  rooms.createRoom(player('host'));

  assert.equal(rooms.deleteRoom(' abc123 '), true);
  assert.equal(rooms.getRoom('ABC123'), null);
  assert.equal(rooms.deleteRoom('ABC123'), false);
});
