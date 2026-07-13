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

test('서버 경기 루프가 개인 시야 스냅샷과 권위 이동 결과를 보낸다', async (t) => {
  const runtime = await startServer({ port: 0, tickRate: 30, preparationCountdownMs: 5 });
  const socket = createClient(`http://127.0.0.1:${runtime.port}`, {
    transports: ['websocket'],
  });
  t.after(async () => {
    socket.disconnect();
    await runtime.close();
  });

  await once(socket, 'connect');
  const created = await emitAck(socket, 'create-room', {
    name: '하늘',
    rolePreference: 'student',
  });
  const gameStarted = waitFor(socket, 'game-start', ({ snapshot }) => Boolean(snapshot));
  await emitAck(socket, 'update-preparation', selection('student'));
  await emitAck(socket, 'set-ready', { ready: true });
  const initial = await gameStarted;

  assert.equal(initial.snapshot.self.id, socket.id);
  assert.equal(initial.snapshot.self.role, 'student');
  assert.equal(initial.snapshot.missions.length, 6);
  assert.equal(initial.snapshot.requiredMissionCount, 4);
  assert.equal(initial.snapshot.map.id, 'main-building-expanded');
  const initialX = initial.snapshot.self.x;

  socket.emit('input', { right: true, facing: 0 });
  const moved = await waitFor(
    socket,
    'snapshot',
    (snapshot) => snapshot.self.x > initialX + 4,
  );
  socket.emit('input', {});

  assert.ok(moved.self.x > initialX);
  assert.equal('map' in moved, false, '큰 정적 맵은 경기 시작 이후 반복 전송하지 않는다');
  assert.equal(created.room.code.length, 6);
});

test('학생에게 보내는 선생님 발걸음은 강도만 포함하고 좌표를 노출하지 않는다', async (t) => {
  const runtime = await startServer({ port: 0, tickRate: 30, preparationCountdownMs: 5 });
  const url = `http://127.0.0.1:${runtime.port}`;
  const teacher = createClient(url, { transports: ['websocket'] });
  const student = createClient(url, { transports: ['websocket'] });
  t.after(async () => {
    teacher.disconnect();
    student.disconnect();
    await runtime.close();
  });

  await Promise.all([once(teacher, 'connect'), once(student, 'connect')]);
  const created = await emitAck(teacher, 'create-room', {
    name: '당직',
    rolePreference: 'teacher',
  });
  await emitAck(student, 'join-room', {
    code: created.room.code,
    name: '지우',
    rolePreference: 'student',
  });

  const studentStart = waitFor(student, 'game-start', ({ snapshot }) => Boolean(snapshot));
  await emitAck(teacher, 'update-preparation', selection('teacher'));
  await emitAck(student, 'update-preparation', selection('student'));
  await emitAck(teacher, 'set-ready', { ready: true });
  await emitAck(student, 'set-ready', { ready: true });
  await studentStart;
  const session = runtime.sessions.get(created.room.code);
  const teacherPlayer = session.state.players.find(({ id }) => id === teacher.id);
  const studentPlayer = session.state.players.find(({ id }) => id === student.id);
  Object.assign(teacherPlayer, { x: 1500, y: 1125, facing: 0 });
  Object.assign(studentPlayer, { x: 1750, y: 1125 });
  const footstep = waitFor(
    student,
    'teacher-step',
    (event) => event.visual?.intensity > 0,
    4500,
  );
  teacher.emit('input', { left: true, sprint: true, facing: Math.PI });
  const event = await footstep;
  teacher.emit('input', {});

  assert.equal(event.audio.intensity, event.visual.intensity);
  assert.equal('x' in event, false);
  assert.equal('y' in event, false);
  assert.equal('teacherId' in event, false);
});
