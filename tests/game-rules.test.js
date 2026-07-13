import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createGameState,
  updateGame,
  interact,
  attack,
  escortToChair,
} from '../shared/game-state.js';

function makePlayers() {
  return [
    { id: 'student-1', role: 'student', x: 80, y: 80 },
    { id: 'student-2', role: 'student', x: 100, y: 80 },
    { id: 'student-3', role: 'student', x: 120, y: 80 },
    { id: 'student-4', role: 'student', x: 140, y: 80 },
    { id: 'teacher-1', role: 'teacher', x: 300, y: 300 },
  ];
}

function player(state, playerId) {
  return state.players.find((candidate) => candidate.id === playerId);
}

function placeAt(entity, target) {
  entity.x = target.x;
  entity.y = target.y;
}

function placeTogether(state, firstPlayerId, secondPlayerId) {
  placeAt(player(state, secondPlayerId), player(state, firstPlayerId));
}

function hitStudent(state, studentId = 'student-1') {
  placeTogether(state, studentId, 'teacher-1');
  attack(state, 'teacher-1');
}

function downStudent(state, studentId = 'student-1') {
  hitStudent(state, studentId);
  updateGame(state, {}, 1.21);
  hitStudent(state, studentId);
}

function captureStudent(state, studentId = 'student-1') {
  downStudent(state, studentId);
  escortToChair(state, 'teacher-1', studentId);
}

function rescueStudent(state, rescuerId, captiveId) {
  const captive = player(state, captiveId);
  const chair = state.chairs.find((candidate) => candidate.id === captive.chairId);
  placeAt(player(state, rescuerId), chair);
  interact(state, rescuerId);
}

function completeAllMissions(state, studentId = 'student-1') {
  for (const mission of state.missions) {
    placeAt(player(state, studentId), mission);
    interact(state, studentId);
  }
}

function completeMissions(state, count, studentId = 'student-1') {
  for (const mission of state.missions.slice(0, count)) {
    placeAt(player(state, studentId), mission);
    interact(state, studentId);
  }
}

test('학생의 경기 상태와 건강 상태를 분리해서 초기화한다', () => {
  const state = createGameState(makePlayers(), { roundSeconds: 90 });

  assert.equal(state.players.filter(({ role }) => role === 'student').length, 4);
  assert.equal(state.players.filter(({ role }) => role === 'teacher').length, 1);
  assert.equal(state.players.every(({ status }) => status === 'active'), true);
  assert.equal(
    state.players.filter(({ role }) => role === 'student')
      .every(({ healthState }) => healthState === 'healthy'),
    true,
  );
});

test('12분 경기에서 여섯 미션 중 네 개를 완료하면 탈출구가 열린다', () => {
  const state = createGameState(makePlayers());

  assert.equal(state.timeRemaining, 12 * 60);
  assert.equal(state.missions.length, 6);
  assert.equal(state.requiredMissionCount, 4);

  completeMissions(state, 3);
  assert.equal(state.exits.every(({ open }) => open === false), true);

  completeMissions(state, 4);
  assert.equal(state.exits.every(({ open }) => open === true), true);
});

test('첫 공격은 학생을 부상 상태로 만들고 도주 가속과 재피격 보호를 부여한다', () => {
  const state = createGameState(makePlayers(), { roundSeconds: 90 });
  hitStudent(state);

  const student = player(state, 'student-1');
  assert.equal(student.status, 'active');
  assert.equal(student.healthState, 'injured');
  assert.equal(student.captureCount, 0);
  assert.ok(student.escapeBoostRemaining > 0);
  assert.ok(student.hitProtectionRemaining > 0);
});

test('재피격 보호 중인 학생은 추가 공격을 받아도 쓰러지지 않는다', () => {
  const state = createGameState(makePlayers(), { roundSeconds: 90 });
  hitStudent(state);
  hitStudent(state);

  assert.equal(player(state, 'student-1').healthState, 'injured');
});

test('보호가 끝난 부상 학생은 두 번째 공격으로 쓰러지지만 즉시 의자로 이동하지 않는다', () => {
  const state = createGameState(makePlayers(), { roundSeconds: 90 });
  downStudent(state);

  const student = player(state, 'student-1');
  assert.equal(student.status, 'active');
  assert.equal(student.healthState, 'downed');
  assert.equal(student.chairId, null);
  assert.equal(student.captureCount, 0);
});

test('선생님은 쓰러진 학생을 별도 압송해야 생각하는 의자에 배치한다', () => {
  const state = createGameState(makePlayers(), { roundSeconds: 90 });
  downStudent(state);
  escortToChair(state, 'teacher-1', 'student-1');

  const captive = player(state, 'student-1');
  const chair = state.chairs.find((candidate) => candidate.id === captive.chairId);
  assert.equal(captive.status, 'chair');
  assert.equal(captive.captureCount, 1);
  assert.equal(chair.occupantId, captive.id);
});

test('생각하는 의자에서 구출된 학생은 활동 중인 부상 상태로 돌아온다', () => {
  const state = createGameState(makePlayers(), { roundSeconds: 90 });
  captureStudent(state);
  const occupiedChairId = player(state, 'student-1').chairId;

  rescueStudent(state, 'student-2', 'student-1');

  const rescued = player(state, 'student-1');
  const chair = state.chairs.find((candidate) => candidate.id === occupiedChairId);
  assert.equal(rescued.status, 'active');
  assert.equal(rescued.healthState, 'injured');
  assert.equal(rescued.chairId, null);
  assert.equal(chair.occupantId, null);
});

test('첫 번째와 두 번째 의자에는 타이머를 적용하고 세 번째 배치에서는 즉시 탈락한다', () => {
  const state = createGameState(makePlayers(), { roundSeconds: 90 });

  captureStudent(state);
  const firstChairSeconds = player(state, 'student-1').chairTimeRemaining;
  assert.equal(firstChairSeconds, 45);
  rescueStudent(state, 'student-2', 'student-1');

  updateGame(state, {}, 1.21);
  captureStudent(state);
  const secondChairSeconds = player(state, 'student-1').chairTimeRemaining;
  assert.equal(secondChairSeconds, 30);
  assert.ok(secondChairSeconds < firstChairSeconds);
  rescueStudent(state, 'student-2', 'student-1');

  updateGame(state, {}, 1.21);
  captureStudent(state);
  const eliminated = player(state, 'student-1');
  assert.equal(eliminated.captureCount, 3);
  assert.equal(eliminated.status, 'eliminated');
  assert.equal(eliminated.chairId, null);
  assert.equal(eliminated.chairTimeRemaining, null);
  assert.equal(state.chairs.every(({ occupantId }) => occupantId !== eliminated.id), true);
});

test('의자 타이머가 끝난 학생은 경기에서 탈락한다', () => {
  const state = createGameState(makePlayers(), { roundSeconds: 90 });
  captureStudent(state);
  const captive = player(state, 'student-1');

  updateGame(state, {}, captive.chairTimeRemaining + 0.01);

  assert.equal(captive.status, 'eliminated');
  assert.equal(captive.chairId, null);
});

test('모든 미션 완료 후 열린 출구로 학생이 탈출하면 학생 팀이 승리한다', () => {
  const state = createGameState(makePlayers(), { roundSeconds: 90 });
  completeAllMissions(state);
  placeAt(player(state, 'student-1'), state.exits[0]);

  interact(state, 'student-1');

  assert.equal(player(state, 'student-1').status, 'escaped');
  assert.equal(state.phase, 'finished');
  assert.equal(state.winner, 'students');
});

test('아무도 탈출하지 못한 채 제한 시간이 끝나면 선생님이 승리한다', () => {
  const state = createGameState(makePlayers(), { roundSeconds: 5 });

  updateGame(state, {}, 5.01);

  assert.equal(state.phase, 'finished');
  assert.equal(state.winner, 'teacher');
});
