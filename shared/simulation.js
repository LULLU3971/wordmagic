import {
  attack,
  createGameState,
  escortToChair,
  healStudent,
  interact,
  reviveStudent,
  updateGame,
} from './game-state.js';
import { SCHOOL_MAP, MISSION_DETAILS } from './map-data.js';
import { findPath } from './pathfinding.js';
import { compileModifiers, defaultLoadoutForRole, validateLoadout } from './loadouts.js';
import { revive } from './health-system.js';
import { canSee, hasClearLineOfSight } from './vision.js';

const STUDENT_RADIUS = 17;
const TEACHER_RADIUS = 20;
const STUDENT_SPEED = 160;
const STUDENT_SPRINT_SPEED = 225;
const TEACHER_SPEED = 165;
const TEACHER_CHASE_SPEED = 215;
const DOWNED_CRAWL_SPEED = 55;
const INTERACTION_RANGE = 52;
const SUCCESSFUL_ATTACK_RECOVERY = 1.25;
const MISSED_ATTACK_RECOVERY = 0.55;
const RESCUE_DURATION = 3;
const HEAL_DURATION = 6;
const REVIVE_DURATION = 4;
const ESCORT_DURATION = 1.6;
const STAMINA_DRAIN_SECONDS = 4.5;
const STAMINA_RECOVERY_SECONDS = 6;
const PATH_REFRESH_SECONDS = 0.65;
const BOT_REACH_DISTANCE = 38;

function cloneMap() {
  return {
    ...SCHOOL_MAP,
    bounds: { ...SCHOOL_MAP.bounds },
    zones: SCHOOL_MAP.zones.map((zone) => ({ ...zone })),
    doors: SCHOOL_MAP.doors.map((door) => ({ ...door })),
    walls: SCHOOL_MAP.walls.map((wall) => ({ ...wall })),
    studentSpawns: SCHOOL_MAP.studentSpawns.map((spawn) => ({ ...spawn })),
    teacherSpawn: { ...SCHOOL_MAP.teacherSpawn },
    patrolPoints: SCHOOL_MAP.patrolPoints.map((point) => ({ ...point })),
  };
}

function distance(first, second) {
  return Math.hypot(first.x - second.x, first.y - second.y);
}

function nearest(items, origin) {
  return items.reduce((best, item) => (
    !best || distance(item, origin) < distance(best, origin) ? item : best
  ), null);
}

function collidesCircleRect(circle, rect) {
  const nearestX = Math.max(rect.x, Math.min(circle.x, rect.x + rect.width));
  const nearestY = Math.max(rect.y, Math.min(circle.y, rect.y + rect.height));
  const dx = circle.x - nearestX;
  const dy = circle.y - nearestY;
  return (dx * dx) + (dy * dy) < circle.radius * circle.radius;
}

function clampToBounds(entity, bounds) {
  entity.x = Math.max(
    bounds.x + entity.radius,
    Math.min(bounds.x + bounds.width - entity.radius, entity.x),
  );
  entity.y = Math.max(
    bounds.y + entity.radius,
    Math.min(bounds.y + bounds.height - entity.radius, entity.y),
  );
}

function moveEntity(entity, dx, dy, map) {
  const travel = Math.hypot(dx, dy);
  const steps = Math.max(1, Math.ceil(travel / Math.max(4, entity.radius * 0.45)));
  const stepX = dx / steps;
  const stepY = dy / steps;

  for (let index = 0; index < steps; index += 1) {
    const oldX = entity.x;
    entity.x += stepX;
    clampToBounds(entity, map.bounds);
    if (map.walls.some((wall) => collidesCircleRect(entity, wall))) entity.x = oldX;

    const oldY = entity.y;
    entity.y += stepY;
    clampToBounds(entity, map.bounds);
    if (map.walls.some((wall) => collidesCircleRect(entity, wall))) entity.y = oldY;
  }
}

function initialPosition(player, roleIndex) {
  if (Number.isFinite(player.x) && Number.isFinite(player.y)) {
    return { x: player.x, y: player.y, facing: player.facing };
  }
  if (player.role === 'teacher') return SCHOOL_MAP.teacherSpawn;
  return SCHOOL_MAP.studentSpawns[roleIndex % SCHOOL_MAP.studentSpawns.length];
}

function preparePlayers(players) {
  let studentIndex = 0;
  return players.map((player) => {
    const position = initialPosition(player, studentIndex);
    if (player.role === 'student') studentIndex += 1;
    return {
      ...player,
      x: position.x,
      y: position.y,
      facing: Number.isFinite(position.facing) ? position.facing : 0,
    };
  });
}

function runtimePlayer(player) {
  const isTeacher = player.role === 'teacher';
  const requestedLoadout = player.loadout ?? {
    role: player.role,
    characterId: player.characterId,
    itemId: player.itemId ?? null,
    perkIds: Array.isArray(player.perkIds) ? player.perkIds : [],
  };
  const validation = validateLoadout(requestedLoadout);
  const loadout = validation.ok ? validation.value : defaultLoadoutForRole(player.role);
  const modifiers = compileModifiers(loadout);
  return {
    ...player,
    loadout,
    characterId: loadout.characterId,
    itemId: loadout.itemId,
    perkIds: [...loadout.perkIds],
    modifiers,
    radius: isTeacher ? TEACHER_RADIUS : STUDENT_RADIUS,
    stamina: 1,
    itemCharges: modifiers.itemCharges,
    enduranceCharges: modifiers.enduranceCharges,
    itemHasteRemaining: 0,
    itemProgress: 0,
    itemUseLatched: false,
    attackCooldown: 0,
    aiState: player.isBot ? 'patrol' : null,
    aiPatrolIndex: 0,
    aiPath: [],
    aiPathIndex: 0,
    aiPathRefresh: 0,
    aiTargetKey: null,
    rescueProgress: 0,
    rescueTargetId: null,
    careProgress: 0,
    careTargetId: null,
    careType: null,
    escortProgress: 0,
    escortTargetId: null,
    moving: false,
    sprinting: false,
    stepTimer: 0,
  };
}

export function createSimulation(players = [], options = {}) {
  const state = createGameState(preparePlayers(players), options);
  state.map = cloneMap();
  state.tick = 0;
  state.sequence = 0;
  state.events = [];
  state.noises = [];
  state.players = state.players.map(runtimePlayer);
  state.missions = state.missions.map((mission) => ({
    ...mission,
    ...(MISSION_DETAILS[mission.id] ?? { label: '야간 활동', duration: 5 }),
    progress: 0,
  }));
  state.exits = state.exits.map((exit) => ({
    ...exit,
    label: exit.id === 'front-gate' ? '정문' : '후문',
  }));
  return state;
}

function normalizedDirection(input = {}) {
  const x = Number(Boolean(input.right)) - Number(Boolean(input.left));
  const y = Number(Boolean(input.down)) - Number(Boolean(input.up));
  const length = Math.hypot(x, y);
  return length ? { x: x / length, y: y / length } : { x: 0, y: 0 };
}

function pathDirection(state, player, target, elapsed) {
  const targetKey = `${Math.round(target.x / 24)}:${Math.round(target.y / 24)}`;
  player.aiPathRefresh -= elapsed;
  if (player.aiTargetKey !== targetKey || player.aiPathRefresh <= 0 || !player.aiPath.length) {
    player.aiTargetKey = targetKey;
    player.aiPathRefresh = PATH_REFRESH_SECONDS;
    player.aiPath = findPath(
      { x: player.x, y: player.y },
      target,
      state.map.walls,
      {
        bounds: state.map.bounds,
        cellSize: 36,
        padding: player.radius + 3,
      },
    );
    player.aiPathIndex = player.aiPath.length > 1 ? 1 : 0;
  }

  while (
    player.aiPathIndex < player.aiPath.length - 1
    && distance(player, player.aiPath[player.aiPathIndex]) < BOT_REACH_DISTANCE
  ) {
    player.aiPathIndex += 1;
  }
  const waypoint = player.aiPath[player.aiPathIndex] ?? target;
  const dx = waypoint.x - player.x;
  const dy = waypoint.y - player.y;
  const length = Math.hypot(dx, dy);
  if (!length) return { x: 0, y: 0 };
  return { x: dx / length, y: dy / length };
}

function botTeacherInput(state, teacher, elapsed) {
  const activeStudents = state.players.filter(
    (player) => player.role === 'student'
      && player.status === 'active'
      && player.healthState !== 'downed',
  );
  const visibleDowned = state.players.filter((player) => (
    player.role === 'student'
    && player.status === 'active'
    && player.healthState === 'downed'
    && canSee(teacher, player, state.map.walls)
  ));
  const downedTarget = nearest(visibleDowned, teacher);
  const visible = activeStudents.filter((student) => canSee(teacher, student, state.map.walls));
  const targetStudent = nearest(visible, teacher);
  let target;

  if (downedTarget) {
    teacher.aiState = 'escort';
    target = downedTarget;
  } else if (targetStudent) {
    teacher.aiState = 'chase';
    target = targetStudent;
  } else if (state.noises.length > 0) {
    teacher.aiState = 'investigate';
    target = nearest(
      state.noises.filter((noise) => {
        const hearingRange = 720 * teacher.modifiers.hearingRangeMultiplier;
        return noise.life > 0
          && (noise.strength ?? 1) > 0
          && distance(teacher, noise) <= hearingRange * Math.max(0.25, noise.strength ?? 1);
      }),
      teacher,
    );
    if (!target) {
      teacher.aiState = 'patrol';
      target = state.map.patrolPoints[teacher.aiPatrolIndex % state.map.patrolPoints.length];
    }
  } else {
    teacher.aiState = 'patrol';
    target = state.map.patrolPoints[teacher.aiPatrolIndex % state.map.patrolPoints.length];
    if (distance(teacher, target) < BOT_REACH_DISTANCE) {
      teacher.aiPatrolIndex = (teacher.aiPatrolIndex + 1) % state.map.patrolPoints.length;
      target = state.map.patrolPoints[teacher.aiPatrolIndex];
    }
  }

  const direction = pathDirection(state, teacher, target, elapsed);
  return {
    left: direction.x < -0.15,
    right: direction.x > 0.15,
    up: direction.y < -0.15,
    down: direction.y > 0.15,
    sprint: teacher.aiState === 'chase',
    attack: Boolean(targetStudent && distance(teacher, targetStudent) <= 50),
    interact: Boolean(downedTarget && distance(teacher, downedTarget) <= INTERACTION_RANGE - 4),
    facing: Math.atan2(direction.y, direction.x),
  };
}

function botStudentInput(state, student, elapsed) {
  if (student.healthState === 'downed') {
    student.aiState = student.itemId === 'pressure-bandage' && student.itemCharges > 0
      ? 'self-revive'
      : 'downed';
    return { useItem: student.aiState === 'self-revive' };
  }

  const visibleTeacher = nearest(
    state.players.filter((player) => player.role === 'teacher'
      && player.status === 'active'
      && canSee(student, player, state.map.walls)),
    student,
  );
  if (visibleTeacher) {
    student.aiState = 'flee';
    const dx = student.x - visibleTeacher.x;
    const dy = student.y - visibleTeacher.y;
    const length = Math.max(1, Math.hypot(dx, dy));
    const target = {
      x: Math.max(40, Math.min(
        state.map.bounds.width - 40,
        student.x + (dx / length) * 700,
      )),
      y: Math.max(40, Math.min(
        state.map.bounds.height - 40,
        student.y + (dy / length) * 700,
      )),
    };
    const direction = pathDirection(state, student, target, elapsed);
    return {
      left: direction.x < -0.15,
      right: direction.x > 0.15,
      up: direction.y < -0.15,
      down: direction.y > 0.15,
      sprint: true,
      useItem: student.itemId === 'sports-drink' && student.itemCharges > 0,
      facing: Math.atan2(direction.y, direction.x),
    };
  }

  if (student.healthState === 'injured'
    && student.itemId === 'first-aid-pouch'
    && student.itemCharges > 0) {
    student.aiState = 'self-heal';
    return { useItem: true };
  }

  const downed = nearest(
    state.players.filter((player) => player.role === 'student'
      && player.id !== student.id
      && player.status === 'active'
      && player.healthState === 'downed'),
    student,
  );
  const captive = nearest(
    state.players.filter((player) => player.role === 'student' && player.status === 'chair'),
    student,
  );
  const injured = nearest(
    state.players.filter((player) => player.role === 'student'
      && player.id !== student.id
      && player.status === 'active'
      && player.healthState === 'injured'),
    student,
  );
  let target = null;
  let interactNow = false;

  if (downed) {
    target = downed;
    student.aiState = 'revive';
  } else if (captive) {
    target = state.chairs.find(({ id }) => id === captive.chairId) ?? captive;
    student.aiState = 'rescue';
  } else if (injured) {
    target = injured;
    student.aiState = 'heal';
  } else if (state.exits.some(({ open }) => open)) {
    target = nearest(state.exits.filter(({ open }) => open), student);
    student.aiState = 'escape';
  } else {
    const incompleteMissions = state.missions.filter(({ completed }) => !completed);
    const students = state.players.filter(({ role }) => role === 'student');
    const studentIndex = Math.max(0, students.findIndex(({ id }) => id === student.id));
    target = incompleteMissions.length
      ? incompleteMissions[studentIndex % incompleteMissions.length]
      : null;
    student.aiState = 'mission';
  }

  if (!target) return {};
  if (distance(student, target) <= INTERACTION_RANGE - 4) interactNow = true;
  const direction = interactNow ? { x: 0, y: 0 } : pathDirection(state, student, target, elapsed);
  return {
    left: direction.x < -0.15,
    right: direction.x > 0.15,
    up: direction.y < -0.15,
    down: direction.y > 0.15,
    sprint: student.aiState === 'escape' || student.aiState === 'flee',
    interact: interactNow,
    facing: Math.atan2(direction.y, direction.x),
  };
}

function mergedInputs(state, humanInputs, elapsed) {
  const inputs = { ...humanInputs };
  for (const player of state.players) {
    if (!player.isBot || player.status !== 'active') continue;
    inputs[player.id] = player.role === 'teacher'
      ? botTeacherInput(state, player, elapsed)
      : botStudentInput(state, player, elapsed);
  }
  return inputs;
}

function zoneAt(map, player, kind = null) {
  return map.zones.find((zone) => (
    (!kind || zone.kind === kind)
    && player.x >= zone.x
    && player.x <= zone.x + zone.width
    && player.y >= zone.y
    && player.y <= zone.y + zone.height
  ));
}

function applyMovement(state, player, input, elapsed) {
  if (player.status !== 'active') {
    player.moving = false;
    return;
  }

  const direction = normalizedDirection(input);
  const moving = direction.x !== 0 || direction.y !== 0;
  const downed = player.role === 'student' && player.healthState === 'downed';
  const wantsSprint = moving && Boolean(input.sprint) && !downed;
  const sprinting = wantsSprint && player.stamina > 0;
  let speed;
  if (downed) {
    speed = DOWNED_CRAWL_SPEED;
  } else if (player.role === 'teacher') {
    speed = sprinting ? TEACHER_CHASE_SPEED : TEACHER_SPEED;
    if (zoneAt(state.map, player, 'corridor')) {
      speed *= player.modifiers.corridorSpeedMultiplier;
    }
  } else {
    speed = sprinting ? STUDENT_SPRINT_SPEED : STUDENT_SPEED;
    if (player.escapeBoostRemaining > 0) speed *= player.escapeBoostMultiplier;
    if (player.itemHasteRemaining > 0) speed *= player.modifiers.itemHasteMultiplier;
  }
  speed *= player.modifiers.moveSpeedMultiplier;

  if (sprinting) {
    player.stamina = Math.max(0, player.stamina - elapsed / STAMINA_DRAIN_SECONDS);
  } else {
    player.stamina = Math.min(1, player.stamina + elapsed / STAMINA_RECOVERY_SECONDS);
  }

  if (Number.isFinite(input.facing)) player.facing = input.facing;
  else if (moving) player.facing = Math.atan2(direction.y, direction.x);
  const beforeX = player.x;
  const beforeY = player.y;
  moveEntity(player, direction.x * speed * elapsed, direction.y * speed * elapsed, state.map);
  player.moving = Math.hypot(player.x - beforeX, player.y - beforeY) > 0.01;
  player.sprinting = player.moving && sprinting;
}

function findNearbyChair(state, student) {
  return nearest(
    state.chairs.filter((chair) => chair.occupantId && distance(student, chair) <= INTERACTION_RANGE),
    student,
  );
}

function findNearbyMission(state, student) {
  return nearest(
    state.missions.filter((mission) => !mission.completed && distance(student, mission) <= INTERACTION_RANGE),
    student,
  );
}

function findNearbyExit(state, student) {
  return nearest(
    state.exits.filter((exit) => exit.open && distance(student, exit) <= INTERACTION_RANGE),
    student,
  );
}

function findNearbyStudentByHealth(state, student, healthState) {
  return nearest(
    state.players.filter((candidate) => (
      candidate.role === 'student'
      && candidate.id !== student.id
      && candidate.status === 'active'
      && candidate.healthState === healthState
      && distance(student, candidate) <= INTERACTION_RANGE
      && hasClearLineOfSight(student, candidate, state.map.walls)
    )),
    student,
  );
}

function resetRescue(player) {
  player.rescueProgress = 0;
  player.rescueTargetId = null;
}

function resetCare(player) {
  player.careProgress = 0;
  player.careTargetId = null;
  player.careType = null;
}

function continueCare(state, student, target, type, elapsed) {
  if (student.careTargetId !== target.id || student.careType !== type) {
    student.careTargetId = target.id;
    student.careType = type;
    student.careProgress = 0;
  }
  const speed = type === 'revive'
    ? student.modifiers.reviveSpeedMultiplier
    : student.modifiers.healSpeedMultiplier;
  const duration = type === 'revive' ? REVIVE_DURATION : HEAL_DURATION;
  student.careProgress += elapsed * speed;
  if (student.careProgress < duration) return;

  if (type === 'revive') reviveStudent(state, student.id, target.id);
  else healStudent(state, student.id, target.id);
  state.events.push({
    type: 'notice',
    message: type === 'revive'
      ? `${student.name} 학생이 친구를 부축했습니다.`
      : `${student.name} 학생이 친구를 치료했습니다.`,
    audience: 'team',
    teamRole: 'student',
  });
  resetCare(student);
}

function applyStudentInteraction(state, student, input, elapsed) {
  if (
    !input.interact
    || student.status !== 'active'
    || student.healthState === 'downed'
  ) {
    resetRescue(student);
    resetCare(student);
    return;
  }

  const chair = findNearbyChair(state, student);
  if (chair) {
    if (student.rescueTargetId !== chair.occupantId) {
      student.rescueTargetId = chair.occupantId;
      student.rescueProgress = 0;
    }
    student.rescueProgress += elapsed * student.modifiers.rescueSpeedMultiplier;
    if (student.rescueProgress >= RESCUE_DURATION) {
      interact(state, student.id);
      state.events.push({
        type: 'notice',
        message: `${student.name} 학생이 친구를 구출했습니다.`,
        audience: 'team',
        teamRole: 'student',
      });
      resetRescue(student);
    }
    return;
  }

  resetRescue(student);
  const downedStudent = findNearbyStudentByHealth(state, student, 'downed');
  if (downedStudent) {
    continueCare(state, student, downedStudent, 'revive', elapsed);
    return;
  }
  const injuredStudent = findNearbyStudentByHealth(state, student, 'injured');
  if (injuredStudent) {
    continueCare(state, student, injuredStudent, 'heal', elapsed);
    return;
  }

  resetCare(student);
  const mission = findNearbyMission(state, student);
  if (mission) {
    const electronic = ['computer-room', 'broadcast-room'].includes(mission.id);
    let speed = student.modifiers.missionSpeedMultiplier
      * (electronic ? student.modifiers.electronicsMissionSpeedMultiplier : 1);
    if (student.healthState === 'injured') {
      for (const teacher of state.players.filter(({ role, status }) => (
        role === 'teacher' && status === 'active'
      ))) {
        const radius = 280 * teacher.modifiers.pressureRadiusMultiplier;
        if (distance(student, teacher) <= radius) {
          speed *= teacher.modifiers.injuredMissionMultiplier;
        }
      }
    }
    mission.progress = Math.min(mission.duration, mission.progress + elapsed * speed);
    if (mission.progress >= mission.duration) {
      interact(state, student.id);
      state.noises.push({ x: mission.x, y: mission.y, life: 1, strength: 0.7 });
      state.events.push({ type: 'notice', message: `${mission.label} 완료!` });
    }
    return;
  }

  if (findNearbyExit(state, student)) interact(state, student.id);
}

function resetItemUse(student) {
  student.itemProgress = 0;
}

function applyStudentItem(state, student, input, elapsed) {
  if (student.role !== 'student' || student.status !== 'active') return;
  if (!input.useItem) {
    student.itemUseLatched = false;
    resetItemUse(student);
    return;
  }
  if (student.itemCharges <= 0) return;

  if (student.itemId === 'sports-drink') {
    if (student.itemUseLatched || student.healthState === 'downed') return;
    student.itemUseLatched = true;
    student.itemCharges -= 1;
    student.itemHasteRemaining = student.modifiers.itemHasteSeconds;
    state.events.push({
      type: 'notice',
      message: `${student.name} 학생이 스포츠 음료를 마셨습니다.`,
      audience: 'actor',
      actorId: student.id,
    });
    return;
  }

  if (student.itemId === 'first-aid-pouch' && student.healthState === 'injured') {
    student.itemProgress += elapsed * student.modifiers.itemUseSpeedMultiplier;
    if (student.itemProgress < 8) return;
    healStudent(state, student.id, student.id);
    student.itemCharges -= 1;
    resetItemUse(student);
    state.events.push({
      type: 'notice',
      message: `${student.name} 학생이 구급가방으로 치료했습니다.`,
      audience: 'actor',
      actorId: student.id,
    });
    return;
  }

  if (student.itemId === 'pressure-bandage' && student.healthState === 'downed') {
    student.itemProgress += elapsed * student.modifiers.itemUseSpeedMultiplier;
    if (student.itemProgress < 7) return;
    revive(student);
    student.itemCharges -= 1;
    resetItemUse(student);
    state.events.push({
      type: 'notice',
      message: `${student.name} 학생이 압박 붕대로 일어났습니다.`,
      audience: 'actor',
      actorId: student.id,
    });
    return;
  }

  resetItemUse(student);
}

function angleDifference(first, second) {
  return Math.atan2(Math.sin(first - second), Math.cos(first - second));
}

function attackTarget(state, teacher) {
  return nearest(state.players.filter((student) => {
    if (
      student.role !== 'student'
      || student.status !== 'active'
      || student.healthState === 'downed'
      || distance(teacher, student) > INTERACTION_RANGE
      || !hasClearLineOfSight(teacher, student, state.map.walls)
    ) return false;
    const targetAngle = Math.atan2(student.y - teacher.y, student.x - teacher.x);
    return Math.abs(angleDifference(targetAngle, teacher.facing ?? 0)) <= Math.PI / 2.4;
  }), teacher);
}

function applyTeacherAttack(state, teacher, input) {
  if (!input.attack || teacher.status !== 'active' || teacher.attackCooldown > 0) return;
  const target = attackTarget(state, teacher);
  const recoveryMultiplier = teacher.modifiers.attackRecoveryMultiplier;
  if (!target) {
    teacher.attackCooldown = MISSED_ATTACK_RECOVERY * recoveryMultiplier;
    return;
  }

  if (target.healthState === 'injured' && target.enduranceCharges > 0) {
    target.enduranceCharges -= 1;
    target.hitProtectionRemaining = 1.2;
    target.escapeBoostRemaining = 1.4;
    target.escapeBoostMultiplier = 1.25 * target.modifiers.postHitBoostMultiplier;
    state.events.push({
      type: 'notice',
      message: `${target.name} 학생이 악으로 버텼습니다.`,
      audience: 'recipients',
      recipientIds: [teacher.id, target.id],
    });
  } else {
    const before = target.healthState;
    attack(state, teacher.id, target.id);
    if (target.healthState !== before) {
      if (target.healthState === 'injured') {
        target.escapeBoostMultiplier *= target.modifiers.postHitBoostMultiplier;
        target.escapeBoostRemaining *= target.modifiers.postHitBoostDurationMultiplier;
      }
      state.events.push({
        type: 'notice',
        message: target.healthState === 'downed'
          ? `${target.name} 학생이 쓰러졌습니다.`
          : `${target.name} 학생이 부상을 입고 도망칩니다.`,
        audience: 'recipients',
        recipientIds: [teacher.id, target.id],
      });
    }
  }
  teacher.attackCooldown = SUCCESSFUL_ATTACK_RECOVERY * recoveryMultiplier;
}

function resetEscort(teacher) {
  teacher.escortProgress = 0;
  teacher.escortTargetId = null;
}

function applyTeacherInteraction(state, teacher, input, elapsed) {
  if (!input.interact || teacher.status !== 'active') {
    resetEscort(teacher);
    return;
  }
  const target = nearest(state.players.filter((student) => (
    student.role === 'student'
    && student.status === 'active'
    && student.healthState === 'downed'
    && distance(teacher, student) <= INTERACTION_RANGE
    && hasClearLineOfSight(teacher, student, state.map.walls)
  )), teacher);
  if (!target) {
    resetEscort(teacher);
    return;
  }
  if (teacher.escortTargetId !== target.id) {
    teacher.escortTargetId = target.id;
    teacher.escortProgress = 0;
  }
  teacher.escortProgress += elapsed * teacher.modifiers.escortSpeedMultiplier;
  if (teacher.escortProgress < ESCORT_DURATION) return;
  escortToChair(state, teacher.id, target.id);
  state.events.push({ type: 'notice', message: `${target.name} 학생이 생각하는 의자에 앉았습니다.` });
  resetEscort(teacher);
}

function updateTeacherFootsteps(state, teacher, elapsed) {
  if (!teacher.moving || teacher.status !== 'active') {
    teacher.stepTimer = 0;
    return;
  }
  teacher.stepTimer -= elapsed;
  if (teacher.stepTimer > 0) return;
  const gait = teacher.sprinting ? 'chase' : 'walk';
  teacher.stepTimer = gait === 'chase' ? 0.3 : 0.48;
  state.sequence += 1;
  state.events.push({
    type: 'teacher-step-source',
    sequence: state.sequence,
    serverTick: state.tick,
    teacherId: teacher.id,
    gait,
  });
}

function updateStudentNoise(state, student, elapsed) {
  if (!student.moving || !student.sprinting || student.status !== 'active') {
    student.stepTimer = Math.min(student.stepTimer, 0.2);
    return;
  }
  student.stepTimer -= elapsed;
  if (student.stepTimer > 0) return;
  student.stepTimer = 0.55;
  state.noises.push({
    x: student.x,
    y: student.y,
    life: 1,
    strength: 0.48 * student.modifiers.noiseRadiusMultiplier,
    source: 'running',
    sourceId: student.id,
  });
}

function updateNoise(state, elapsed) {
  for (const noise of state.noises) noise.life = Math.max(0, noise.life - elapsed * 0.8);
  state.noises = state.noises.filter(({ life }) => life > 0);
}

export function stepSimulation(state, inputs = {}, dt = 0) {
  if (!state || state.phase !== 'playing') return state;
  const elapsed = Number.isFinite(dt) ? Math.max(0, Math.min(dt, 10)) : 0;
  state.events = [];

  const allInputs = mergedInputs(state, inputs, elapsed);
  for (const player of state.players) {
    player.attackCooldown = Math.max(0, player.attackCooldown - elapsed);
    player.itemHasteRemaining = Math.max(0, (player.itemHasteRemaining || 0) - elapsed);
    applyMovement(state, player, allInputs[player.id] ?? {}, elapsed);
  }
  for (const player of state.players) {
    const input = allInputs[player.id] ?? {};
    if (player.role === 'student') {
      applyStudentItem(state, player, input, elapsed);
      applyStudentInteraction(state, player, input, elapsed);
    }
    else {
      applyTeacherAttack(state, player, input);
      applyTeacherInteraction(state, player, input, elapsed);
    }
  }
  for (const teacher of state.players.filter(({ role }) => role === 'teacher')) {
    updateTeacherFootsteps(state, teacher, elapsed);
  }
  for (const student of state.players.filter(({ role }) => role === 'student')) {
    updateStudentNoise(state, student, elapsed);
  }

  updateNoise(state, elapsed);
  updateGame(state, {}, elapsed);
  state.tick += 1;
  return state;
}

function nearbyAction(state, player) {
  if (!player || player.status !== 'active') return null;
  if (player.role === 'teacher') {
    const downed = nearest(
      state.players.filter((candidate) => candidate.role === 'student'
        && candidate.status === 'active'
        && candidate.healthState === 'downed'
        && distance(player, candidate) <= INTERACTION_RANGE),
      player,
    );
    if (downed) {
      return {
        type: 'escort',
        label: '학생 압송',
        progress: Math.min(1, player.escortProgress / ESCORT_DURATION),
      };
    }
    const target = nearest(
      state.players.filter((candidate) => candidate.role === 'student'
        && candidate.status === 'active'
        && candidate.healthState !== 'downed'
        && distance(player, candidate) <= 52),
      player,
    );
    return target ? { type: 'attack', label: '학생 붙잡기', progress: 0 } : null;
  }

  if (player.healthState === 'downed') return null;

  const chair = findNearbyChair(state, player);
  if (chair) {
    return {
      type: 'rescue',
      label: '친구 구출',
      progress: Math.min(1, player.rescueProgress / RESCUE_DURATION),
    };
  }
  const downed = findNearbyStudentByHealth(state, player, 'downed');
  if (downed) {
    return {
      type: 'revive',
      label: '친구 부축',
      progress: Math.min(1, player.careProgress / REVIVE_DURATION),
    };
  }
  const injured = findNearbyStudentByHealth(state, player, 'injured');
  if (injured) {
    return {
      type: 'heal',
      label: '친구 치료',
      progress: Math.min(1, player.careProgress / HEAL_DURATION),
    };
  }
  const mission = findNearbyMission(state, player);
  if (mission) {
    return {
      type: 'mission',
      label: mission.label,
      progress: Math.min(1, mission.progress / mission.duration),
    };
  }
  if (findNearbyExit(state, player)) return { type: 'escape', label: '학교 탈출', progress: 1 };
  return null;
}

function publicPlayer(player) {
  return {
    id: player.id,
    name: player.name,
    role: player.role,
    x: player.x,
    y: player.y,
    radius: player.radius,
    facing: player.facing,
    status: player.status,
    healthState: player.healthState,
    captureCount: player.captureCount,
    chairId: player.chairId,
    characterId: player.characterId,
    aiState: player.isBot ? player.aiState : null,
  };
}

function studentSummary(player) {
  return {
    id: player.id,
    name: player.name,
    status: player.status,
    healthState: player.healthState,
    captureCount: player.captureCount,
    chairTimeRemaining: player.status === 'chair' ? player.chairTimeRemaining : null,
  };
}

function publicMap(map) {
  return {
    id: map.id,
    name: map.name,
    bounds: { ...map.bounds },
    zones: map.zones.map((zone) => ({ ...zone })),
    doors: map.doors.map((door) => ({ ...door })),
    walls: map.walls.map((wall) => ({ ...wall })),
  };
}

function publicMission(mission, viewerRole) {
  const result = {
    id: mission.id,
    x: mission.x,
    y: mission.y,
    label: mission.label,
    duration: mission.duration,
    completed: mission.completed,
  };
  if (viewerRole === 'student') result.progress = mission.progress;
  return result;
}

export function snapshotFor(state, viewerId, { includeMap = true } = {}) {
  const viewer = state.players.find(({ id }) => id === viewerId);
  if (!viewer) return null;
  const teachers = state.players.filter(({ role }) => role === 'teacher');
  const detected = viewer.role === 'student'
    && viewer.status === 'active'
    && viewer.modifiers.lineOfSightAlert
    && teachers.some((teacher) => canSee(teacher, viewer, state.map.walls));

  const visiblePlayers = state.players.filter((player) => {
    if (player.id === viewer.id) return true;
    if (player.status === 'eliminated' || player.status === 'escaped') return false;
    return canSee(viewer, player, state.map.walls);
  });

  const snapshot = {
    tick: state.tick,
    phase: state.phase,
    winner: state.winner,
    timeRemaining: state.timeRemaining,
    requiredMissionCount: state.requiredMissionCount,
    self: {
      ...publicPlayer(viewer),
      loadout: { ...viewer.loadout, perkIds: [...viewer.loadout.perkIds] },
      modifiers: { ...viewer.modifiers },
      itemCharges: viewer.itemCharges,
      itemProgress: viewer.itemProgress,
      itemDuration: viewer.itemId === 'first-aid-pouch'
        ? 8
        : viewer.itemId === 'pressure-bandage' ? 7 : 0,
      stamina: viewer.stamina,
      detected,
      nearbyAction: nearbyAction(state, viewer),
    },
    players: visiblePlayers.map(publicPlayer),
    students: state.players.filter(({ role }) => role === 'student').map(studentSummary),
    missions: state.missions.map((mission) => publicMission(mission, viewer.role)),
    exits: state.exits.map((exit) => ({ ...exit })),
    chairs: state.chairs.map((chair) => ({ ...chair })),
    noises: state.noises
      .filter((noise) => {
        if (viewer.role === 'student') return noise.sourceId === viewer.id;
        const hearingRange = 720 * viewer.modifiers.hearingRangeMultiplier;
        return distance(viewer, noise) <= hearingRange * Math.max(0.25, noise.strength ?? 1);
      })
      .map(({ sourceId, ...noise }) => noise),
  };
  if (includeMap) snapshot.map = publicMap(state.map);
  return snapshot;
}
