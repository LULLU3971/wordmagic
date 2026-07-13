import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createSimulation,
  snapshotFor,
  stepSimulation,
} from '../shared/simulation.js';

function makePlayers({ botTeacher = false } = {}) {
  const studentLoadout = {
    characterId: 'art-club',
    itemId: 'indoor-slippers',
    perkIds: ['line-of-sight-alert', 'night-adaptation', 'quiet-footsteps'],
  };
  return [
    { id: 'student-1', name: '하늘', role: 'student', ...studentLoadout },
    { id: 'student-2', name: '지우', role: 'student', ...studentLoadout },
    { id: 'student-3', name: '민준', role: 'student', ...studentLoadout },
    { id: 'student-4', name: '서연', role: 'student', ...studentLoadout },
    {
      id: 'teacher-1',
      name: '당직 선생님',
      role: 'teacher',
      characterId: 'math-teacher',
      itemId: null,
      perkIds: [],
      facing: Math.PI,
      isBot: botTeacher,
    },
  ];
}

function byId(state, id) {
  return state.players.find((player) => player.id === id);
}

function circleOverlapsRect(circle, rect) {
  const nearestX = Math.max(rect.x, Math.min(circle.x, rect.x + rect.width));
  const nearestY = Math.max(rect.y, Math.min(circle.y, rect.y + rect.height));
  return Math.hypot(circle.x - nearestX, circle.y - nearestY) < circle.radius;
}

test('10배 학교 본관 맵·여섯 미션·플레이어 장비 상태를 준비한다', () => {
  const state = createSimulation(makePlayers(), { roundSeconds: 90 });

  assert.equal(state.map.bounds.width, 3200);
  assert.equal(state.map.bounds.height, 2250);
  assert.ok(state.map.walls.length > 0);
  assert.equal(state.missions.length, 6);
  assert.equal(state.requiredMissionCount, 4);
  assert.equal(state.missions.every(({ duration }) => duration > 0), true);
  assert.equal(state.players.every(({ modifiers }) => modifiers && typeof modifiers === 'object'), true);
  assert.equal(state.players.every(({ radius, facing }) => radius > 0 && Number.isFinite(facing)), true);
});

test('입력 방향으로 이동하되 맵 경계와 벽을 통과하지 않는다', () => {
  let state = createSimulation(makePlayers(), { roundSeconds: 90 });
  const student = byId(state, 'student-1');
  const beforeX = student.x;

  state = stepSimulation(state, { 'student-1': { right: true } }, 0.25);
  assert.ok(byId(state, 'student-1').x > beforeX);

  const wall = state.map.walls.find(({ kind }) => kind === 'structure') ?? state.map.walls[0];
  const movingStudent = byId(state, 'student-1');
  movingStudent.x = wall.x - movingStudent.radius - 1;
  movingStudent.y = wall.y + wall.height / 2;
  state = stepSimulation(state, { 'student-1': { right: true } }, 1);

  assert.equal(circleOverlapsRect(byId(state, 'student-1'), wall), false);
  assert.ok(byId(state, 'student-1').x >= state.map.bounds.x + movingStudent.radius);
});

test('학생은 미션 위치에서 E를 누르고 있는 동안에만 진행해 완료한다', () => {
  let state = createSimulation(makePlayers(), { roundSeconds: 90 });
  const mission = state.missions[0];
  Object.assign(byId(state, 'student-1'), { x: mission.x, y: mission.y });

  state = stepSimulation(
    state,
    { 'student-1': { interact: true } },
    mission.duration - 0.1,
  );
  assert.equal(state.missions[0].completed, false);
  assert.ok(state.missions[0].progress > 0);

  state = stepSimulation(state, { 'student-1': { interact: true } }, 0.2);
  assert.equal(state.missions[0].completed, true);
});

test('첫 공격은 학생에게 도주 기회를 주고 두 번째 유효 공격만 쓰러뜨린다', () => {
  let state = createSimulation(makePlayers(), { roundSeconds: 90 });
  const teacher = byId(state, 'teacher-1');
  Object.assign(teacher, { x: 1000, y: 1125, facing: 0 });
  Object.assign(byId(state, 'student-1'), { x: 1020, y: 1125 });

  state = stepSimulation(state, { 'teacher-1': { attack: true } }, 0.05);

  assert.equal(byId(state, 'student-1').status, 'active');
  assert.equal(byId(state, 'student-1').healthState, 'injured');
  assert.ok(byId(state, 'student-1').escapeBoostRemaining > 0);

  state = stepSimulation(state, { 'teacher-1': { attack: true } }, 0.9);
  assert.equal(byId(state, 'student-1').healthState, 'injured');

  state = stepSimulation(state, {}, 0.4);
  state = stepSimulation(state, { 'teacher-1': { attack: true } }, 0.05);
  assert.equal(byId(state, 'student-1').healthState, 'downed');
  assert.equal(byId(state, 'student-1').chairId, null);
});

test('선생님은 쓰러진 학생을 1.6초 압송한 뒤에만 의자에 배치한다', () => {
  let state = createSimulation(makePlayers(), { roundSeconds: 90 });
  const teacher = byId(state, 'teacher-1');
  const student = byId(state, 'student-1');
  Object.assign(teacher, { x: 1000, y: 1125, facing: 0 });
  Object.assign(student, { x: 1020, y: 1125, healthState: 'downed' });

  state = stepSimulation(state, { 'teacher-1': { interact: true } }, 1.5);
  assert.equal(byId(state, 'student-1').status, 'active');

  state = stepSimulation(state, { 'teacher-1': { interact: true } }, 0.2);
  assert.equal(byId(state, 'student-1').status, 'chair');
  assert.equal(byId(state, 'student-1').captureCount, 1);
});

test('학생은 부상 팀원을 치료하고 쓰러진 팀원을 부축한다', () => {
  let state = createSimulation(makePlayers(), { roundSeconds: 90 });
  const healer = byId(state, 'student-2');
  const target = byId(state, 'student-1');
  Object.assign(healer, { x: 1500, y: 1125 });
  Object.assign(target, { x: 1520, y: 1125, healthState: 'injured' });

  state = stepSimulation(state, { 'student-2': { interact: true } }, 5.9);
  assert.equal(byId(state, 'student-1').healthState, 'injured');
  state = stepSimulation(state, { 'student-2': { interact: true } }, 0.2);
  assert.equal(byId(state, 'student-1').healthState, 'healthy');

  Object.assign(byId(state, 'student-1'), { healthState: 'downed', x: 1520, y: 1125 });
  state = stepSimulation(state, { 'student-2': { interact: true } }, 3.9);
  assert.equal(byId(state, 'student-1').healthState, 'downed');
  state = stepSimulation(state, { 'student-2': { interact: true } }, 0.2);
  assert.equal(byId(state, 'student-1').healthState, 'injured');
});

test('쓰러진 학생은 천천히 기어가지만 질주·미션 상호작용은 할 수 없다', () => {
  let state = createSimulation(makePlayers(), { roundSeconds: 90 });
  const student = byId(state, 'student-1');
  Object.assign(student, { x: 1500, y: 1125, healthState: 'downed' });
  const beforeX = student.x;

  state = stepSimulation(state, { 'student-1': { right: true, sprint: true } }, 1);
  const crawled = byId(state, 'student-1').x - beforeX;
  assert.ok(crawled > 30 && crawled < 90);
  assert.equal(byId(state, 'student-1').sprinting, false);

  const mission = state.missions[0];
  Object.assign(byId(state, 'student-1'), { x: mission.x, y: mission.y });
  state = stepSimulation(state, { 'student-1': { interact: true } }, mission.duration + 1);
  assert.equal(state.missions[0].completed, false);
});

test('공격 방향 밖이나 구조 벽 반대편 학생은 근거리에서도 맞지 않는다', () => {
  let state = createSimulation(makePlayers(), { roundSeconds: 90 });
  const teacher = byId(state, 'teacher-1');
  const student = byId(state, 'student-1');

  Object.assign(teacher, { x: 1500, y: 1125, facing: 0 });
  Object.assign(student, { x: 1480, y: 1125 });
  state = stepSimulation(state, { 'teacher-1': { attack: true } }, 0.05);
  assert.equal(byId(state, 'student-1').healthState, 'healthy');

  teacher.attackCooldown = 0;
  Object.assign(teacher, { x: 200, y: 880, facing: Math.PI / 2 });
  Object.assign(student, { x: 200, y: 920 });
  state = stepSimulation(state, { 'teacher-1': { attack: true } }, 0.05);
  assert.equal(byId(state, 'student-1').healthState, 'healthy');
});

test('구급가방은 충전량을 소비해 부상 학생을 자가 치료한다', () => {
  const players = makePlayers();
  Object.assign(players[0], { itemId: 'first-aid-pouch' });
  let state = createSimulation(players, { roundSeconds: 90 });
  Object.assign(byId(state, 'student-1'), { healthState: 'injured' });

  state = stepSimulation(state, { 'student-1': { useItem: true } }, 7.9);
  assert.equal(byId(state, 'student-1').healthState, 'injured');
  state = stepSimulation(state, { 'student-1': { useItem: true } }, 0.2);
  assert.equal(byId(state, 'student-1').healthState, 'healthy');
  assert.equal(byId(state, 'student-1').itemCharges, 1);
});

test('압박 붕대는 한 번만 쓰러진 학생을 부상 상태로 일으킨다', () => {
  const players = makePlayers();
  Object.assign(players[0], { itemId: 'pressure-bandage' });
  let state = createSimulation(players, { roundSeconds: 90 });
  Object.assign(byId(state, 'student-1'), { healthState: 'downed' });

  state = stepSimulation(state, { 'student-1': { useItem: true } }, 6.9);
  assert.equal(byId(state, 'student-1').healthState, 'downed');
  state = stepSimulation(state, { 'student-1': { useItem: true } }, 0.2);
  assert.equal(byId(state, 'student-1').healthState, 'injured');
  assert.equal(byId(state, 'student-1').itemCharges, 0);
});

test('스포츠 음료는 한 번 소비되어 짧은 가속을 부여한다', () => {
  const players = makePlayers();
  Object.assign(players[0], { itemId: 'sports-drink' });
  let state = createSimulation(players, { roundSeconds: 90 });

  state = stepSimulation(state, { 'student-1': { useItem: true } }, 0.05);
  assert.equal(byId(state, 'student-1').itemCharges, 0);
  assert.ok(byId(state, 'student-1').itemHasteRemaining > 3.8);

  const beforeX = byId(state, 'student-1').x;
  state = stepSimulation(state, { 'student-1': { right: true } }, 1);
  assert.ok(byId(state, 'student-1').x - beforeX > 160);
});

test('실내화는 달리기 소음의 강도를 낮춘다', () => {
  const quietPlayers = makePlayers();
  const loudPlayers = makePlayers();
  Object.assign(loudPlayers[0], { itemId: 'sports-drink' });
  let quiet = createSimulation(quietPlayers, { roundSeconds: 90 });
  let loud = createSimulation(loudPlayers, { roundSeconds: 90 });

  quiet = stepSimulation(quiet, { 'student-1': { right: true, sprint: true } }, 0.6);
  loud = stepSimulation(loud, { 'student-1': { right: true, sprint: true } }, 0.6);

  assert.ok(quiet.noises[0].strength < loud.noises[0].strength);
});

test('질주는 기력을 소비하고 멈추면 회복한다', () => {
  let state = createSimulation(makePlayers(), { roundSeconds: 90 });
  Object.assign(byId(state, 'student-1'), { x: 1500, y: 1125 });

  state = stepSimulation(state, { 'student-1': { right: true, sprint: true } }, 4.5);
  assert.equal(byId(state, 'student-1').stamina, 0);

  state = stepSimulation(state, {}, 6);
  assert.equal(byId(state, 'student-1').stamina, 1);
});

test('엄격한 분위기 퍽은 가까운 부상 학생의 미션 진행을 늦춘다', () => {
  const players = makePlayers();
  Object.assign(players[4], { perkIds: ['strict-atmosphere'] });
  let state = createSimulation(players, { roundSeconds: 90 });
  const mission = state.missions[0];
  Object.assign(byId(state, 'student-1'), { x: mission.x, y: mission.y, healthState: 'injured' });
  Object.assign(byId(state, 'teacher-1'), { x: mission.x + 100, y: mission.y, facing: Math.PI });

  state = stepSimulation(state, { 'student-1': { interact: true } }, 1);
  assert.ok(state.missions[0].progress > 0 && state.missions[0].progress < 1);
});

test('스냅샷은 청각 범위 밖 소음과 내부 발생자 ID를 숨긴다', () => {
  const state = createSimulation(makePlayers(), { roundSeconds: 90 });
  const student = byId(state, 'student-1');
  const teacher = byId(state, 'teacher-1');
  Object.assign(student, { x: 1500, y: 1125 });
  Object.assign(teacher, { x: 1600, y: 1125 });
  state.noises = [
    { x: 1500, y: 1125, life: 1, strength: 1, sourceId: student.id },
    { x: 3000, y: 2000, life: 1, strength: 1, sourceId: 'student-4' },
  ];

  const studentSnapshot = snapshotFor(state, student.id);
  const teacherSnapshot = snapshotFor(state, teacher.id);
  assert.equal(studentSnapshot.noises.length, 1);
  assert.equal(teacherSnapshot.noises.length, 1);
  assert.equal('sourceId' in studentSnapshot.noises[0], false);
  assert.equal('sourceId' in teacherSnapshot.noises[0], false);
});

test('본인 스냅샷은 렌더러용 시야 수정치를 포함하되 다른 플레이어에게는 숨긴다', () => {
  const state = createSimulation(makePlayers(), { roundSeconds: 90 });
  const snapshot = snapshotFor(state, 'student-1');

  assert.equal(snapshot.self.modifiers.nearVisionMultiplier, 1.12);
  assert.equal(snapshot.players.some((player) => 'modifiers' in player), false);
});

test('아이템 사용 진행률은 본인에게만 전송되고 쓰러진 학생에게 E 행동을 안내하지 않는다', () => {
  const players = makePlayers();
  Object.assign(players[0], { itemId: 'first-aid-pouch' });
  let state = createSimulation(players, { roundSeconds: 90 });
  const student = byId(state, 'student-1');
  Object.assign(student, { healthState: 'injured' });
  state = stepSimulation(state, { 'student-1': { useItem: true } }, 4);

  let snapshot = snapshotFor(state, student.id);
  assert.equal(snapshot.self.itemProgress, 4);
  assert.equal(snapshot.self.itemDuration, 8);

  Object.assign(student, {
    x: state.missions[0].x,
    y: state.missions[0].y,
    healthState: 'downed',
  });
  snapshot = snapshotFor(state, student.id);
  assert.equal(snapshot.self.nearbyAction, null);
});

test('친구 먼저 퍽은 생각하는 의자 구출 시간을 실제로 단축한다', () => {
  const fastPlayers = makePlayers();
  const normalPlayers = makePlayers();
  Object.assign(fastPlayers[1], { perkIds: ['friend-first'] });
  let fast = createSimulation(fastPlayers, { roundSeconds: 90 });
  let normal = createSimulation(normalPlayers, { roundSeconds: 90 });

  for (const state of [fast, normal]) {
    const captive = byId(state, 'student-1');
    const rescuer = byId(state, 'student-2');
    const chair = state.chairs[0];
    Object.assign(captive, {
      status: 'chair', healthState: 'injured', chairId: chair.id, chairTimeRemaining: 45,
      x: chair.x, y: chair.y,
    });
    chair.occupantId = captive.id;
    Object.assign(rescuer, { x: chair.x, y: chair.y });
  }

  fast = stepSimulation(fast, { 'student-2': { interact: true } }, 2.5);
  normal = stepSimulation(normal, { 'student-2': { interact: true } }, 2.5);
  assert.equal(byId(fast, 'student-1').status, 'active');
  assert.equal(byId(normal, 'student-1').status, 'chair');
});

test('학생 봇은 보이는 선생님에게서 질주해 멀어진다', () => {
  const players = makePlayers();
  players[0].isBot = true;
  let state = createSimulation(players, { roundSeconds: 90 });
  const student = byId(state, 'student-1');
  const teacher = byId(state, 'teacher-1');
  Object.assign(student, { x: 1500, y: 1125, facing: 0 });
  Object.assign(teacher, { x: 1600, y: 1125, facing: Math.PI });
  const before = Math.hypot(student.x - teacher.x, student.y - teacher.y);

  state = stepSimulation(state, {}, 0.5);
  const after = Math.hypot(student.x - teacher.x, student.y - teacher.y);
  assert.equal(student.aiState, 'flee');
  assert.equal(student.sprinting, true);
  assert.ok(after > before);
});

test('학생 봇은 장착 아이템으로 부상과 쓰러짐을 스스로 회복한다', () => {
  const firstAidPlayers = makePlayers();
  firstAidPlayers[0].isBot = true;
  Object.assign(firstAidPlayers[0], { itemId: 'first-aid-pouch' });
  let firstAid = createSimulation(firstAidPlayers, { roundSeconds: 90 });
  byId(firstAid, 'student-1').healthState = 'injured';
  firstAid = stepSimulation(firstAid, {}, 8.1);
  assert.equal(byId(firstAid, 'student-1').healthState, 'healthy');

  const bandagePlayers = makePlayers();
  bandagePlayers[0].isBot = true;
  Object.assign(bandagePlayers[0], { itemId: 'pressure-bandage' });
  let bandage = createSimulation(bandagePlayers, { roundSeconds: 90 });
  byId(bandage, 'student-1').healthState = 'downed';
  bandage = stepSimulation(bandage, {}, 7.1);
  assert.equal(byId(bandage, 'student-1').healthState, 'injured');
});

test('학생 봇은 가까운 부상 팀원을 찾아 치료한다', () => {
  const players = makePlayers();
  players[1].isBot = true;
  let state = createSimulation(players, { roundSeconds: 90 });
  Object.assign(byId(state, 'student-1'), { x: 1500, y: 1125, healthState: 'injured' });
  Object.assign(byId(state, 'student-2'), { x: 1520, y: 1125 });

  state = stepSimulation(state, {}, 6.1);
  assert.equal(byId(state, 'student-2').aiState, 'heal');
  assert.equal(byId(state, 'student-1').healthState, 'healthy');
});

test('봇 선생님은 시야 안의 학생을 발견하면 추격하며 거리를 좁힌다', () => {
  let state = createSimulation(makePlayers({ botTeacher: true }), { roundSeconds: 90 });
  const teacher = byId(state, 'teacher-1');
  const student = byId(state, 'student-1');
  Object.assign(teacher, { x: 1500, y: 1125, facing: 0 });
  Object.assign(student, { x: 1700, y: 1125 });
  const before = Math.hypot(teacher.x - student.x, teacher.y - student.y);

  state = stepSimulation(state, {}, 0.25);

  const updatedTeacher = byId(state, 'teacher-1');
  const updatedStudent = byId(state, 'student-1');
  const after = Math.hypot(updatedTeacher.x - updatedStudent.x, updatedTeacher.y - updatedStudent.y);
  assert.equal(updatedTeacher.aiState, 'chase');
  assert.ok(after < before);
});

test('학생 스냅샷은 발각 여부를 알리지만 보이지 않는 선생님 좌표를 숨긴다', () => {
  const state = createSimulation(makePlayers(), { roundSeconds: 90 });
  const teacher = byId(state, 'teacher-1');
  const student = byId(state, 'student-1');
  Object.assign(teacher, { x: 1500, y: 1125, facing: 0 });
  Object.assign(student, { x: 1700, y: 1125 });

  const detectedSnapshot = snapshotFor(state, 'student-1');
  assert.equal(detectedSnapshot.self.detected, true);

  Object.assign(teacher, { x: 2890, y: 410, facing: 0 });
  const hiddenSnapshot = snapshotFor(state, 'student-1');
  assert.equal(hiddenSnapshot.players.some(({ id }) => id === 'teacher-1'), false);
  assert.equal(hiddenSnapshot.students.some(({ x, y }) => x !== undefined || y !== undefined), false);
  assert.equal('teacherSpawn' in hiddenSnapshot.map, false);
  assert.equal('patrolPoints' in hiddenSnapshot.map, false);
});

test('벽에 막혀 실제로 움직이지 못한 선생님은 발걸음을 만들지 않는다', () => {
  let state = createSimulation(makePlayers(), { roundSeconds: 90 });
  const teacher = byId(state, 'teacher-1');
  const wall = state.map.walls.find(({ kind, width, height, x }) => (
    kind === 'structure' && height > width && height > 500 && x > 200
  ));
  teacher.x = wall.x - teacher.radius - 0.5;
  teacher.y = wall.y + wall.height / 2;
  const before = { x: teacher.x, y: teacher.y };

  state = stepSimulation(state, { 'teacher-1': { right: true } }, 0.4);

  assert.deepEqual({ x: teacher.x, y: teacher.y }, before);
  assert.equal(teacher.moving, false);
  assert.equal(state.events.some(({ type }) => type === 'teacher-step-source'), false);
});

test('선생님 스냅샷은 보이지 않는 미션의 실시간 진행량을 노출하지 않는다', () => {
  const state = createSimulation(makePlayers(), { roundSeconds: 90 });
  state.missions[0].progress = state.missions[0].duration / 2;

  const teacherSnapshot = snapshotFor(state, 'teacher-1');
  const studentSnapshot = snapshotFor(state, 'student-1');

  assert.equal('progress' in teacherSnapshot.missions[0], false);
  assert.ok(studentSnapshot.missions[0].progress > 0);
});

test('봇 선생님은 시야에 학생이 없을 때 최근 소음을 조사한다', () => {
  let state = createSimulation(makePlayers({ botTeacher: true }), { roundSeconds: 90 });
  const teacher = byId(state, 'teacher-1');
  Object.assign(teacher, { x: 2600, y: 1125, facing: Math.PI });
  const noise = { x: 2200, y: 1125, life: 1, strength: 1 };
  state.noises.push(noise);
  const before = Math.hypot(teacher.x - noise.x, teacher.y - noise.y);

  state = stepSimulation(state, {}, 0.25);
  const after = Math.hypot(teacher.x - noise.x, teacher.y - noise.y);

  assert.equal(teacher.aiState, 'investigate');
  assert.ok(after < before);
});
