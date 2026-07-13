import {
  HEALTH_STATES,
  createHealthState,
  applyHit,
  heal,
  revive,
  rescue,
  tickHealth,
} from './health-system.js';
import { SCHOOL_MAP } from './map-data.js';

const DEFAULT_ROUND_SECONDS = 12 * 60;
const INTERACTION_RANGE = 48;
const ATTACK_RANGE = 48;
const FIRST_CHAIR_SECONDS = 45;
const SECOND_CHAIR_SECONDS = 30;
const REQUIRED_MISSION_COUNT = 4;

const MISSION_LAYOUT = SCHOOL_MAP.missionLayout;
const EXIT_LAYOUT = SCHOOL_MAP.exitLayout;
const CHAIR_LAYOUT = SCHOOL_MAP.chairLayout;

function distanceBetween(first, second) {
  return Math.hypot(first.x - second.x, first.y - second.y);
}

function isWithinRange(first, second, range) {
  return distanceBetween(first, second) <= range;
}

function findPlayer(state, playerId) {
  return state.players.find((player) => player.id === playerId);
}

function nearest(items, origin) {
  return items.reduce((closest, item) => {
    if (!closest) return item;
    return distanceBetween(item, origin) < distanceBetween(closest, origin)
      ? item
      : closest;
  }, null);
}

function chairSecondsFor(captureCount) {
  return captureCount <= 1 ? FIRST_CHAIR_SECONDS : SECOND_CHAIR_SECONDS;
}

function clearChair(state, student) {
  const chair = state.chairs.find(({ id }) => id === student.chairId);
  if (chair) chair.occupantId = null;
  student.chairId = null;
  student.chairTimeRemaining = null;
}

function finishGame(state, winner) {
  state.phase = 'finished';
  state.winner = winner;
}

export function createGameState(
  players = [],
  { roundSeconds = DEFAULT_ROUND_SECONDS } = {},
) {
  const validRoundSeconds = Number.isFinite(roundSeconds) && roundSeconds > 0
    ? roundSeconds
    : DEFAULT_ROUND_SECONDS;

  return {
    phase: 'playing',
    winner: null,
    timeRemaining: validRoundSeconds,
    requiredMissionCount: REQUIRED_MISSION_COUNT,
    players: players.map((player) => ({
      ...player,
      x: Number.isFinite(player.x) ? player.x : 0,
      y: Number.isFinite(player.y) ? player.y : 0,
      status: 'active',
      ...(player.role === 'student'
        ? createHealthState()
        : {
            healthState: null,
            escapeBoostRemaining: 0,
            escapeBoostMultiplier: 1,
            hitProtectionRemaining: 0,
          }),
      captureCount: 0,
      chairId: null,
      chairTimeRemaining: null,
    })),
    missions: MISSION_LAYOUT.map((mission) => ({
      ...mission,
      completed: false,
    })),
    exits: EXIT_LAYOUT.map((exit) => ({
      ...exit,
      open: false,
    })),
    chairs: CHAIR_LAYOUT.map((chair) => ({
      ...chair,
      occupantId: null,
    })),
  };
}

export function updateGame(state, inputs = {}, dt = 0) {
  if (state.phase !== 'playing') return state;

  // Movement inputs will be consumed here when the authoritative movement
  // model is connected. Timers remain deterministic and server-friendly now.
  void inputs;
  const elapsedSeconds = Number.isFinite(dt) && dt > 0 ? dt : 0;
  state.timeRemaining = Math.max(0, state.timeRemaining - elapsedSeconds);

  for (const student of state.players) {
    if (student.role === 'student') tickHealth(student, elapsedSeconds);
    if (student.role !== 'student' || student.status !== 'chair') continue;

    student.chairTimeRemaining = Math.max(
      0,
      student.chairTimeRemaining - elapsedSeconds,
    );

    if (student.chairTimeRemaining === 0) {
      clearChair(state, student);
      student.status = 'eliminated';
    }
  }

  const students = state.players.filter(({ role }) => role === 'student');
  if (
    students.length > 0
    && students.every(({ status }) => status === 'eliminated')
  ) {
    finishGame(state, 'teacher');
  } else if (
    state.timeRemaining === 0
    && !students.some(({ status }) => status === 'escaped')
  ) {
    finishGame(state, 'teacher');
  }

  return state;
}

export function interact(state, playerId) {
  if (state.phase !== 'playing') return state;

  const student = findPlayer(state, playerId);
  if (!student || student.role !== 'student' || student.status !== 'active') {
    return state;
  }

  const rescuableChairs = state.chairs.filter((chair) => {
    if (!chair.occupantId || !isWithinRange(student, chair, INTERACTION_RANGE)) {
      return false;
    }
    const captive = findPlayer(state, chair.occupantId);
    return captive?.status === 'chair';
  });
  const rescueChair = nearest(rescuableChairs, student);

  if (rescueChair) {
    const captive = findPlayer(state, rescueChair.occupantId);
    clearChair(state, captive);
    captive.status = 'active';
    rescue(captive);
    return state;
  }

  const downedStudents = state.players.filter(
    (candidate) => candidate.role === 'student'
      && candidate.id !== student.id
      && candidate.status === 'active'
      && candidate.healthState === HEALTH_STATES.DOWNED
      && isWithinRange(student, candidate, INTERACTION_RANGE),
  );
  const downedStudent = nearest(downedStudents, student);
  if (downedStudent) {
    revive(downedStudent);
    return state;
  }

  const availableMissions = state.missions.filter(
    (mission) => !mission.completed
      && isWithinRange(student, mission, INTERACTION_RANGE),
  );
  const mission = nearest(availableMissions, student);

  if (mission) {
    mission.completed = true;
    const completedCount = state.missions.filter(({ completed }) => completed).length;
    if (completedCount >= state.requiredMissionCount) {
      for (const exit of state.exits) exit.open = true;
    }
    return state;
  }

  const openExits = state.exits.filter(
    (exit) => exit.open && isWithinRange(student, exit, INTERACTION_RANGE),
  );
  if (nearest(openExits, student)) {
    student.status = 'escaped';
    finishGame(state, 'students');
  }

  return state;
}

export function attack(state, teacherId, studentId = null) {
  if (state.phase !== 'playing') return state;

  const teacher = findPlayer(state, teacherId);
  if (!teacher || teacher.role !== 'teacher' || teacher.status !== 'active') {
    return state;
  }

  const capturableStudents = state.players.filter(
    (student) => student.role === 'student'
      && student.status === 'active'
      && student.healthState !== HEALTH_STATES.DOWNED
      && (studentId === null || student.id === studentId)
      && isWithinRange(teacher, student, ATTACK_RANGE),
  );
  const student = nearest(capturableStudents, teacher);
  if (!student) return state;

  applyHit(student);
  return state;
}

export function escortToChair(state, teacherId, studentId = null) {
  if (state.phase !== 'playing') return state;

  const teacher = findPlayer(state, teacherId);
  if (!teacher || teacher.role !== 'teacher' || teacher.status !== 'active') {
    return state;
  }

  const downedStudents = state.players.filter(
    (student) => student.role === 'student'
      && student.status === 'active'
      && student.healthState === HEALTH_STATES.DOWNED
      && (studentId === null || student.id === studentId)
      && isWithinRange(teacher, student, INTERACTION_RANGE),
  );
  const student = nearest(downedStudents, teacher);
  if (!student) return state;

  const availableChairs = state.chairs.filter(({ occupantId }) => !occupantId);
  const chair = nearest(availableChairs, student);
  if (!chair) return state;

  student.captureCount += 1;
  if (student.captureCount >= 3) {
    student.status = 'eliminated';
    student.chairId = null;
    student.chairTimeRemaining = null;
    return state;
  }

  student.status = 'chair';
  student.chairId = chair.id;
  student.chairTimeRemaining = chairSecondsFor(student.captureCount);
  student.x = chair.x;
  student.y = chair.y;
  chair.occupantId = student.id;

  return state;
}

export function healStudent(state, healerId, studentId = healerId) {
  if (state.phase !== 'playing') return state;
  const healer = findPlayer(state, healerId);
  const student = findPlayer(state, studentId);
  if (
    !healer
    || !student
    || healer.role !== 'student'
    || student.role !== 'student'
    || healer.status !== 'active'
    || student.status !== 'active'
    || !isWithinRange(healer, student, INTERACTION_RANGE)
  ) return state;
  heal(student);
  return state;
}

export function reviveStudent(state, rescuerId, studentId) {
  if (state.phase !== 'playing') return state;
  const rescuer = findPlayer(state, rescuerId);
  const student = findPlayer(state, studentId);
  if (
    !rescuer
    || !student
    || rescuer.role !== 'student'
    || student.role !== 'student'
    || rescuer.status !== 'active'
    || rescuer.healthState === HEALTH_STATES.DOWNED
    || student.status !== 'active'
    || !isWithinRange(rescuer, student, INTERACTION_RANGE)
  ) return state;
  revive(student);
  return state;
}
