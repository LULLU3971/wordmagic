import { cloneDuelArena } from './arena-data.js';
import { deriveSpellPresentation } from './spell-system.js';

const PLAYER_WIDTH = 44;
const PLAYER_HEIGHT = 64;
const RUN_SPEED = 260;
const JUMP_SPEED = 720;
const GRAVITY = 1900;
const MAX_FALL_SPEED = 980;
const DASH_SPEED = 650;
const DASH_DURATION = 0.12;
const DASH_COOLDOWN = 1.25;
const PHYSICS_STEP = 1 / 120;
const MAX_STEP_SECONDS = 5;
const BURN_TICK_SECONDS = 0.5;
const DEFAULT_ROUND_SECONDS = 180;

const ELEMENTS = new Set(['fire', 'water', 'wind', 'earth', 'lightning']);

export const DUEL_PLAYER_STATES = Object.freeze([
  'mobile',
  'casting',
  'meditating',
  'stunned',
  'defeated',
]);

export const GRADE_VISUALS = Object.freeze({
  minor: Object.freeze({ radius: 10, visualScale: 0.8, projectileSpeed: 520 }),
  standard: Object.freeze({ radius: 15, visualScale: 1.05, projectileSpeed: 480 }),
  advanced: Object.freeze({ radius: 21, visualScale: 1.4, projectileSpeed: 450 }),
  grand: Object.freeze({ radius: 28, visualScale: 1.85, projectileSpeed: 420 }),
  mythic: Object.freeze({ radius: 38, visualScale: 2.5, projectileSpeed: 380 }),
});

const GRADE_EFFECT_LIFE = Object.freeze({
  minor: 0.35,
  standard: 0.45,
  advanced: 0.62,
  grand: 0.78,
  mythic: 0.95,
});

const GRADE_ALIASES = Object.freeze({
  weak: 'minor',
  medium: 'standard',
  strong: 'advanced',
  ritual: 'mythic',
});

function finiteNumber(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

function clamp(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, value));
}

function normalizeGrade(value) {
  const grade = GRADE_ALIASES[value] ?? value;
  return Object.hasOwn(GRADE_VISUALS, grade) ? grade : 'minor';
}

function normalizeSpell(spell, fallbackId = '') {
  if (!spell || typeof spell !== 'object') return null;
  const id = String(spell.id ?? fallbackId ?? spell.name ?? '').trim()
    || String(spell.name ?? '').trim();
  if (!id || !ELEMENTS.has(spell.element)) return null;
  const grade = normalizeGrade(spell.grade);
  const visual = GRADE_VISUALS[grade];
  const suppliedScale = finiteNumber(spell.visualScale, visual.visualScale);
  const visualScale = clamp(suppliedScale, 0.5, 4);
  const presentation = deriveSpellPresentation({
    id,
    name: spell.name,
    incantation: spell.incantation,
    element: spell.element,
    grade,
  });
  return Object.freeze({
    id,
    name: String(spell.name ?? id),
    incantation: String(spell.incantation ?? ''),
    element: spell.element,
    grade,
    manaCost: clamp(Math.round(finiteNumber(spell.manaCost, 0)), 0, 100),
    damage: clamp(finiteNumber(spell.damage, 0), 0, 200),
    projectileSpeed: clamp(
      finiteNumber(spell.projectileSpeed, visual.projectileSpeed),
      200,
      1000,
    ),
    visualScale,
    radius: visual.radius * (visualScale / visual.visualScale),
    presentation,
    robeId: spell.robeId ?? null,
  });
}

function normalizeCatalog(catalog) {
  const entries = Array.isArray(catalog)
    ? catalog.map((spell) => [spell?.id ?? spell?.name, spell])
    : Object.entries(catalog ?? {});
  const normalized = {};
  for (const [fallbackId, spell] of entries) {
    const value = normalizeSpell(spell, fallbackId);
    if (value) normalized[value.id] = value;
  }
  return Object.freeze(normalized);
}

function runtimePlayer(player, spawn, index) {
  const maxHp = clamp(finiteNumber(player.maxHp, 100), 1, 250);
  const maxMana = clamp(finiteNumber(player.maxMana, 100), 1, 200);
  return {
    id: String(player.id),
    name: String(player.name ?? `Player ${index + 1}`),
    x: spawn.x,
    y: spawn.y,
    width: PLAYER_WIDTH,
    height: PLAYER_HEIGHT,
    velocityX: 0,
    velocityY: 0,
    facing: spawn.facing,
    onGround: true,
    hp: maxHp,
    maxHp,
    mana: clamp(finiteNumber(player.startingMana, 60), 0, maxMana),
    maxMana,
    state: 'mobile',
    castingSpellId: null,
    castingElement: null,
    castingGrade: null,
    castingPresentation: null,
    castingVisualScale: null,
    dashCooldown: 0,
    dashRemaining: 0,
    dashLatched: false,
    jumpLatched: false,
    cancelLatched: false,
    stunRemaining: 0,
    slowRemaining: 0,
    burnRemaining: 0,
    burnTickAccumulator: 0,
    knockbackRemaining: 0,
    meditationCooldown: 0,
    robeId: player.robeId ?? null,
  };
}

function playerById(state, playerId) {
  return state.players.find(({ id }) => id === playerId);
}

function recordEvent(state, event) {
  state.events.push({ sequence: ++state.eventSequence, ...event });
}

export function createDuelSimulation(players = [], options = {}) {
  if (!Array.isArray(players) || players.length !== 2) {
    throw new TypeError('A duel requires exactly two players.');
  }
  const ids = players.map(({ id }) => String(id ?? ''));
  if (ids.some((id) => !id) || new Set(ids).size !== 2) {
    throw new TypeError('Duel players require two unique non-empty ids.');
  }

  const arena = cloneDuelArena();
  const roundSeconds = clamp(
    finiteNumber(options.roundSeconds, DEFAULT_ROUND_SECONDS),
    0.05,
    600,
  );
  return {
    arena,
    players: players.map((player, index) => runtimePlayer(player, arena.spawns[index], index)),
    spellCatalog: normalizeCatalog(options.spellCatalog),
    projectiles: [],
    effects: [],
    events: [],
    eventSequence: 0,
    projectileSequence: 0,
    effectSequence: 0,
    timeRemaining: roundSeconds,
    roundSeconds,
    status: 'playing',
    winnerId: null,
    result: null,
    endReason: null,
    tick: 0,
  };
}

function clearCastingMetadata(player) {
  player.castingSpellId = null;
  player.castingElement = null;
  player.castingGrade = null;
  player.castingPresentation = null;
  player.castingVisualScale = null;
}

function setMobile(player) {
  if (player.state === 'defeated') return;
  player.state = 'mobile';
  clearCastingMetadata(player);
}

function beginCast(state, player, spellId) {
  const spell = state.spellCatalog[spellId];
  if (!spell) {
    recordEvent(state, {
      type: 'cast-rejected', playerId: player.id, spellId, reason: 'unknown-spell',
    });
    return false;
  }
  if (player.mana < spell.manaCost) {
    recordEvent(state, {
      type: 'cast-rejected', playerId: player.id, spellId, reason: 'insufficient-mana',
    });
    return false;
  }
  player.state = 'casting';
  player.castingSpellId = spellId;
  player.castingElement = spell.element;
  player.castingGrade = spell.grade;
  player.castingPresentation = spell.presentation;
  player.castingVisualScale = spell.visualScale;
  player.velocityX = 0;
  player.dashRemaining = 0;
  recordEvent(state, { type: 'cast-started', playerId: player.id, spellId });
  return true;
}

function beginMeditation(state, player) {
  if (player.meditationCooldown > 0) {
    recordEvent(state, {
      type: 'meditation-rejected', playerId: player.id, reason: 'cooldown',
    });
    return false;
  }
  player.state = 'meditating';
  clearCastingMetadata(player);
  player.velocityX = 0;
  player.dashRemaining = 0;
  recordEvent(state, { type: 'meditation-started', playerId: player.id });
  return true;
}

function processInputTransition(state, player, input) {
  const cancelPressed = Boolean(input.cancel) && !player.cancelLatched;
  player.cancelLatched = Boolean(input.cancel);
  if (player.state === 'defeated' || player.state === 'stunned') return;
  if (cancelPressed && (player.state === 'casting' || player.state === 'meditating')) {
    recordEvent(state, { type: 'typing-cancelled', playerId: player.id, mode: player.state });
    setMobile(player);
    return;
  }
  if (player.state !== 'mobile') return;
  if (typeof input.castSpellId === 'string' && input.castSpellId) {
    beginCast(state, player, input.castSpellId);
    return;
  }
  if (input.meditate) beginMeditation(state, player);
}

export function applyMeditationMana(state, playerId, manaDelta) {
  const player = playerById(state, playerId);
  if (!player || player.state !== 'meditating' || state.status !== 'playing') {
    return { ok: false, reason: 'not-meditating' };
  }
  const confirmedDelta = clamp(Math.floor(finiteNumber(manaDelta, 0)), 0, 1);
  const before = player.mana;
  player.mana = Math.min(player.maxMana, player.mana + confirmedDelta);
  const manaGained = player.mana - before;
  if (manaGained > 0) {
    recordEvent(state, { type: 'mana-restored', playerId, amount: manaGained });
  }
  return { ok: true, manaGained };
}

export function failDuelMeditation(state, playerId, cooldownSeconds = 5) {
  const player = playerById(state, playerId);
  if (!player || state.status !== 'playing' || player.state !== 'meditating') {
    return { ok: false, reason: 'not-meditating' };
  }
  player.state = 'mobile';
  clearCastingMetadata(player);
  player.meditationCooldown = Math.max(
    player.meditationCooldown,
    clamp(finiteNumber(cooldownSeconds, 5), 0, 60),
  );
  recordEvent(state, {
    type: 'meditation-failed',
    playerId,
    cooldown: player.meditationCooldown,
  });
  return { ok: true, cooldown: player.meditationCooldown };
}

function addEffect(state, effect) {
  const id = `effect-${++state.effectSequence}`;
  state.effects.push({ id, ...effect });
  return id;
}

export function completeDuelCast(state, playerId, spellId) {
  const player = playerById(state, playerId);
  if (!player || state.status !== 'playing' || player.state !== 'casting') {
    return { ok: false, reason: 'not-casting' };
  }
  if (player.castingSpellId !== spellId) {
    return { ok: false, reason: 'spell-mismatch' };
  }
  const spell = state.spellCatalog[spellId];
  if (!spell) return { ok: false, reason: 'unknown-spell' };
  if (player.mana < spell.manaCost) {
    setMobile(player);
    return { ok: false, reason: 'insufficient-mana' };
  }

  player.mana -= spell.manaCost;
  const projectileId = `projectile-${++state.projectileSequence}`;
  const direction = player.facing < 0 ? -1 : 1;
  const radius = spell.radius;
  const x = direction > 0 ? player.x + player.width + radius : player.x - radius;
  const y = player.y + player.height * 0.45;
  state.projectiles.push({
    id: projectileId,
    ownerId: player.id,
    spellId: spell.id,
    element: spell.element,
    grade: spell.grade,
    x,
    y,
    velocityX: direction * spell.projectileSpeed,
    velocityY: 0,
    direction,
    radius,
    visualScale: spell.visualScale,
    presentation: spell.presentation,
    damage: spell.damage,
    manaCost: spell.manaCost,
  });
  addEffect(state, {
    type: 'cast',
    ownerId: player.id,
    element: spell.element,
    grade: spell.grade,
    x,
    y,
    radius: radius * 1.4,
    visualScale: spell.visualScale,
    presentation: spell.presentation,
    groundY: player.y + player.height,
    life: GRADE_EFFECT_LIFE[spell.grade],
  });
  setMobile(player);
  recordEvent(state, {
    type: 'spell-fired',
    playerId: player.id,
    spellId,
    projectileId,
    presentation: spell.presentation,
  });
  return { ok: true, projectileId };
}

function circleIntersectsPlayer(projectile, player) {
  const nearestX = clamp(projectile.x, player.x, player.x + player.width);
  const nearestY = clamp(projectile.y, player.y, player.y + player.height);
  const dx = projectile.x - nearestX;
  const dy = projectile.y - nearestY;
  return (dx * dx) + (dy * dy) <= projectile.radius * projectile.radius;
}

function defeatPlayer(state, player) {
  player.hp = 0;
  player.state = 'defeated';
  clearCastingMetadata(player);
  player.velocityX = 0;
  player.velocityY = 0;
  player.dashRemaining = 0;
  recordEvent(state, { type: 'player-defeated', playerId: player.id });
}

function finishByKo(state) {
  const living = state.players.filter(({ hp }) => hp > 0);
  if (living.length === 2) return false;
  state.status = 'finished';
  state.endReason = 'ko';
  state.winnerId = living.length === 1 ? living[0].id : null;
  state.result = state.winnerId ? 'win' : 'draw';
  recordEvent(state, {
    type: 'round-ended', reason: 'ko', winnerId: state.winnerId,
  });
  return true;
}

function damagePlayer(state, player, amount, sourceId, source = 'spell') {
  if (player.state === 'defeated' || amount <= 0) return;
  player.hp = Math.max(0, player.hp - amount);
  recordEvent(state, {
    type: 'damage', playerId: player.id, sourceId, source, amount,
  });
  if (player.hp <= 0) defeatPlayer(state, player);
}

function applyElementEffect(state, projectile, target) {
  switch (projectile.element) {
    case 'fire':
      target.burnRemaining = Math.max(target.burnRemaining, 2.5);
      target.burnTickAccumulator = 0;
      break;
    case 'water':
      target.slowRemaining = Math.max(target.slowRemaining, 2.25);
      break;
    case 'wind':
      target.velocityX += projectile.direction * 320;
      target.velocityY = Math.min(target.velocityY, -220);
      target.onGround = false;
      target.knockbackRemaining = Math.max(target.knockbackRemaining, 0.3);
      break;
    case 'earth':
      if (target.state !== 'defeated') {
        target.state = 'stunned';
        clearCastingMetadata(target);
        target.stunRemaining = Math.max(target.stunRemaining, 0.55);
        target.velocityX = 0;
      }
      break;
    case 'lightning':
      target.mana = Math.max(0, target.mana - 6);
      target.dashCooldown = Math.max(target.dashCooldown, 1.5);
      break;
    default:
      break;
  }
}

function hitWithProjectile(state, projectile, target) {
  damagePlayer(state, target, projectile.damage, projectile.ownerId);
  if (target.state !== 'defeated') applyElementEffect(state, projectile, target);
  addEffect(state, {
    type: 'impact',
    ownerId: projectile.ownerId,
    targetId: target.id,
    element: projectile.element,
    grade: projectile.grade,
    x: target.x + target.width / 2,
    y: target.y + target.height * 0.5,
    groundY: target.y + target.height,
    radius: projectile.radius * 1.8,
    visualScale: projectile.visualScale,
    presentation: projectile.presentation,
    life: GRADE_EFFECT_LIFE[projectile.grade] + 0.15,
  });
  recordEvent(state, {
    type: 'projectile-hit',
    projectileId: projectile.id,
    ownerId: projectile.ownerId,
    targetId: target.id,
    spellId: projectile.spellId,
  });
}

function updateProjectiles(state, elapsed) {
  const survivors = [];
  for (const projectile of state.projectiles) {
    projectile.x += projectile.velocityX * elapsed;
    projectile.y += projectile.velocityY * elapsed;
    const target = state.players.find((player) => (
      player.id !== projectile.ownerId
      && player.state !== 'defeated'
      && circleIntersectsPlayer(projectile, player)
    ));
    if (target) {
      hitWithProjectile(state, projectile, target);
      continue;
    }
    if (
      projectile.x + projectile.radius < 0
      || projectile.x - projectile.radius > state.arena.width
      || projectile.y + projectile.radius < 0
      || projectile.y - projectile.radius > state.arena.height
    ) continue;
    survivors.push(projectile);
  }
  state.projectiles = survivors;
}

function updateEffects(state, elapsed) {
  for (const effect of state.effects) effect.life -= elapsed;
  state.effects = state.effects.filter(({ life }) => life > 0);
}

function updatePlayerTimers(state, player, elapsed) {
  player.dashCooldown = Math.max(0, player.dashCooldown - elapsed);
  player.meditationCooldown = Math.max(0, player.meditationCooldown - elapsed);
  player.slowRemaining = Math.max(0, player.slowRemaining - elapsed);
  player.knockbackRemaining = Math.max(0, player.knockbackRemaining - elapsed);
  player.dashRemaining = Math.max(0, player.dashRemaining - elapsed);

  if (player.state === 'stunned') {
    player.stunRemaining = Math.max(0, player.stunRemaining - elapsed);
    if (player.stunRemaining === 0 && player.hp > 0) setMobile(player);
  }

  if (player.burnRemaining > 0 && player.state !== 'defeated') {
    player.burnRemaining = Math.max(0, player.burnRemaining - elapsed);
    player.burnTickAccumulator += elapsed;
    while (player.burnTickAccumulator >= BURN_TICK_SECONDS && player.hp > 0) {
      player.burnTickAccumulator -= BURN_TICK_SECONDS;
      damagePlayer(state, player, 1, null, 'burn');
    }
    if (player.burnRemaining === 0) player.burnTickAccumulator = 0;
  }
}

function overlappingHorizontally(player, surface) {
  return player.x + player.width > surface.x && player.x < surface.x + surface.width;
}

function movePlayer(state, player, input, elapsed) {
  if (player.state === 'defeated') return;

  const canControl = player.state === 'mobile';
  const horizontal = canControl
    ? Number(Boolean(input.right)) - Number(Boolean(input.left))
    : 0;
  if (horizontal !== 0) player.facing = horizontal;

  const dashPressed = Boolean(input.dash) && !player.dashLatched;
  const jumpPressed = Boolean(input.jump) && !player.jumpLatched;
  player.dashLatched = Boolean(input.dash);
  player.jumpLatched = Boolean(input.jump);

  if (canControl && dashPressed && player.dashCooldown === 0) {
    const dashDirection = horizontal || player.facing || 1;
    player.facing = dashDirection;
    player.dashRemaining = DASH_DURATION;
    player.dashCooldown = DASH_COOLDOWN;
    player.velocityX = dashDirection * DASH_SPEED;
    recordEvent(state, { type: 'dash', playerId: player.id });
  }
  if (canControl && jumpPressed && player.onGround) {
    player.velocityY = -JUMP_SPEED;
    player.onGround = false;
    recordEvent(state, { type: 'jump', playerId: player.id });
  }

  if (player.dashRemaining > 0) {
    player.velocityX = player.facing * DASH_SPEED;
  } else if (player.knockbackRemaining > 0) {
    player.velocityX *= Math.max(0, 1 - elapsed * 4);
  } else if (canControl) {
    const slowMultiplier = player.slowRemaining > 0 ? 0.62 : 1;
    player.velocityX = horizontal * RUN_SPEED * slowMultiplier;
  } else if (player.state !== 'stunned') {
    player.velocityX = 0;
  } else {
    player.velocityX *= Math.max(0, 1 - elapsed * 7);
  }

  const oldY = player.y;
  const oldBottom = oldY + player.height;
  player.x = clamp(
    player.x + player.velocityX * elapsed,
    0,
    state.arena.width - player.width,
  );

  player.velocityY = Math.min(MAX_FALL_SPEED, player.velocityY + GRAVITY * elapsed);
  player.y += player.velocityY * elapsed;
  player.onGround = false;

  if (player.velocityY >= 0) {
    const newBottom = player.y + player.height;
    const surfaces = [...state.arena.platforms, state.arena.floor]
      .filter((surface) => (
        overlappingHorizontally(player, surface)
        && oldBottom <= surface.y + 0.5
        && newBottom >= surface.y
      ))
      .sort((first, second) => first.y - second.y);
    const surface = surfaces[0];
    if (surface) {
      player.y = surface.y - player.height;
      player.velocityY = 0;
      player.onGround = true;
    }
  }

  if (player.y + player.height >= state.arena.floorY) {
    player.y = state.arena.floorY - player.height;
    player.velocityY = 0;
    player.onGround = true;
  }
  if (player.y < 0) {
    player.y = 0;
    player.velocityY = Math.max(0, player.velocityY);
  }
}

function finishByTimeout(state) {
  const [first, second] = state.players;
  const firstRatio = first.hp / first.maxHp;
  const secondRatio = second.hp / second.maxHp;
  const difference = firstRatio - secondRatio;
  state.status = 'finished';
  state.endReason = 'timeout';
  state.winnerId = Math.abs(difference) < 1e-9
    ? null
    : difference > 0 ? first.id : second.id;
  state.result = state.winnerId ? 'win' : 'draw';
  recordEvent(state, {
    type: 'round-ended', reason: 'timeout', winnerId: state.winnerId,
  });
}

export function stepDuelSimulation(state, inputs = {}, elapsed = 1 / 60) {
  if (state.status !== 'playing') return state;
  const duration = clamp(finiteNumber(elapsed, 0), 0, MAX_STEP_SECONDS);
  if (duration <= 0) return state;
  state.events = [];
  state.tick += 1;

  for (const player of state.players) {
    processInputTransition(state, player, inputs[player.id] ?? {});
  }

  const stepCount = Math.max(1, Math.ceil(duration / PHYSICS_STEP));
  const fixedElapsed = duration / stepCount;
  for (let index = 0; index < stepCount && state.status === 'playing'; index += 1) {
    for (const player of state.players) {
      updatePlayerTimers(state, player, fixedElapsed);
      movePlayer(state, player, inputs[player.id] ?? {}, fixedElapsed);
    }
    updateProjectiles(state, fixedElapsed);
    updateEffects(state, fixedElapsed);
    finishByKo(state);
  }

  state.timeRemaining = Math.max(0, state.timeRemaining - duration);
  if (state.status === 'playing' && state.timeRemaining === 0) finishByTimeout(state);
  return state;
}
