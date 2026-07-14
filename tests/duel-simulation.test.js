import assert from 'node:assert/strict';
import test from 'node:test';

import { DUEL_ARENA } from '../shared/arena-data.js';
import {
  applyMeditationMana,
  failDuelMeditation,
  completeDuelCast,
  createDuelSimulation,
  stepDuelSimulation,
} from '../shared/duel-simulation.js';

const SPELLS = [
  {
    id: 'spark', element: 'fire', grade: 'minor', manaCost: 12, damage: 10, projectileSpeed: 520,
  },
  {
    id: 'tide', element: 'water', grade: 'standard', manaCost: 24, damage: 16, projectileSpeed: 460,
  },
  {
    id: 'gust', element: 'wind', grade: 'standard', manaCost: 22, damage: 14, projectileSpeed: 560,
  },
  {
    id: 'quake', element: 'earth', grade: 'grand', manaCost: 45, damage: 28, projectileSpeed: 380,
  },
  {
    id: 'bolt', element: 'lightning', grade: 'advanced', manaCost: 42, damage: 26, projectileSpeed: 700,
  },
  {
    id: 'cataclysm', element: 'fire', grade: 'mythic', manaCost: 100, damage: 140, projectileSpeed: 420,
  },
];

function players() {
  return [
    { id: 'p1', name: 'Player 1' },
    { id: 'p2', name: 'Player 2' },
  ];
}

function simulation(options = {}) {
  return createDuelSimulation(players(), {
    spellCatalog: SPELLS,
    ...options,
  });
}

function byId(state, id) {
  return state.players.find((player) => player.id === id);
}

function startAndComplete(state, playerId, spellId) {
  stepDuelSimulation(state, { [playerId]: { castSpellId: spellId } }, 1 / 60);
  return completeDuelCast(state, playerId, spellId);
}

function placeForHit(state, distance = 80) {
  const first = byId(state, 'p1');
  const second = byId(state, 'p2');
  Object.assign(first, {
    x: 400,
    y: DUEL_ARENA.floorY - first.height,
    facing: 1,
    velocityX: 0,
    velocityY: 0,
    onGround: true,
  });
  Object.assign(second, {
    x: first.x + distance,
    y: DUEL_ARENA.floorY - second.height,
    facing: -1,
    velocityX: 0,
    velocityY: 0,
    onGround: true,
  });
}

test('arena is 1280x720 and every non-central platform has a mirrored partner', () => {
  assert.equal(DUEL_ARENA.width, 1280);
  assert.equal(DUEL_ARENA.height, 720);
  assert.ok(DUEL_ARENA.floorY > DUEL_ARENA.height / 2);

  for (const platform of DUEL_ARENA.platforms) {
    const mirroredX = DUEL_ARENA.width - platform.x - platform.width;
    const partner = DUEL_ARENA.platforms.find((candidate) => (
      candidate.x === mirroredX
      && candidate.y === platform.y
      && candidate.width === platform.width
      && candidate.height === platform.height
    ));
    assert.ok(partner, `missing mirrored platform for ${platform.id}`);
  }
});

test('duel starts with opposite spawns, equal combat resources, and a 180 second clock', () => {
  const state = simulation();
  const first = byId(state, 'p1');
  const second = byId(state, 'p2');

  assert.ok(first.x < DUEL_ARENA.width / 2);
  assert.ok(second.x > DUEL_ARENA.width / 2);
  assert.equal(first.x, DUEL_ARENA.width - second.x - second.width);
  assert.deepEqual(
    state.players.map(({ hp, maxHp, mana, maxMana, state: playerState }) => ({
      hp, maxHp, mana, maxMana, playerState,
    })),
    [
      { hp: 100, maxHp: 100, mana: 60, maxMana: 100, playerState: 'mobile' },
      { hp: 100, maxHp: 100, mana: 60, maxMana: 100, playerState: 'mobile' },
    ],
  );
  assert.equal(state.timeRemaining, 180);
});

test('mobile players move with A/D, jump only while grounded, and land on platforms', () => {
  const state = simulation();
  const first = byId(state, 'p1');
  const initialX = first.x;
  const groundY = first.y;

  stepDuelSimulation(state, { p1: { right: true } }, 0.25);
  assert.ok(first.x > initialX);

  stepDuelSimulation(state, { p1: { jump: true } }, 0.05);
  assert.ok(first.y < groundY);
  assert.equal(first.onGround, false);
  const firstJumpVelocity = first.velocityY;

  stepDuelSimulation(state, { p1: { jump: true } }, 0.05);
  assert.ok(first.velocityY > firstJumpVelocity, 'airborne jump must not reset upward velocity');

  const platform = DUEL_ARENA.platforms.find(({ id }) => id === 'center');
  Object.assign(first, {
    x: platform.x + platform.width / 2 - first.width / 2,
    y: platform.y - 180,
    velocityX: 0,
    velocityY: 0,
    onGround: false,
  });
  stepDuelSimulation(state, {}, 1);
  assert.equal(first.y, platform.y - first.height);
  assert.equal(first.onGround, true);
});

test('the lower and middle routes are reachable with a normal jump', () => {
  const state = simulation();
  const first = byId(state, 'p1');
  const lower = DUEL_ARENA.platforms.find(({ id }) => id === 'lower-left');
  const middle = DUEL_ARENA.platforms.find(({ id }) => id === 'middle-left');

  stepDuelSimulation(state, { p1: { jump: true } }, 1);
  assert.equal(first.y, lower.y - first.height);
  assert.equal(first.onGround, true);

  stepDuelSimulation(state, { p1: {} }, 1 / 60);
  first.x = 300;
  stepDuelSimulation(state, { p1: { jump: true } }, 1);
  assert.equal(first.y, middle.y - first.height);
  assert.equal(first.onGround, true);
});

test('dash produces a burst, then respects its cooldown', () => {
  const state = simulation();
  const first = byId(state, 'p1');
  const startX = first.x;

  stepDuelSimulation(state, { p1: { right: true, dash: true } }, 0.1);
  const dashDistance = first.x - startX;
  const cooldownAfterDash = first.dashCooldown;
  assert.ok(dashDistance > 45);
  assert.ok(cooldownAfterDash > 0);

  const secondStart = first.x;
  stepDuelSimulation(state, { p1: { right: true, dash: true } }, 0.1);
  assert.ok(first.x - secondStart < dashDistance);
  assert.ok(first.dashCooldown < cooldownAfterDash);
});

test('casting and meditation are explicit immobile states and can be cancelled', () => {
  const state = simulation();
  const first = byId(state, 'p1');
  const startX = first.x;

  stepDuelSimulation(state, { p1: { right: true, castSpellId: 'spark' } }, 0.25);
  assert.equal(first.state, 'casting');
  assert.equal(first.castingSpellId, 'spark');
  assert.equal(first.x, startX);

  stepDuelSimulation(state, { p1: { cancel: true } }, 1 / 60);
  assert.equal(first.state, 'mobile');

  stepDuelSimulation(state, { p1: { right: true, meditate: true } }, 0.25);
  assert.equal(first.state, 'meditating');
  assert.equal(first.x, startX);

  stepDuelSimulation(state, { p1: { cancel: true } }, 1 / 60);
  assert.equal(first.state, 'mobile');
});

test('minor casting survives stale held input and only a fresh explicit cancel ends it', () => {
  const state = simulation();
  const first = byId(state, 'p1');

  // A held cancel flag can arrive before a short grade-1 spell begins. It must
  // not be interpreted as a new cancel on every authoritative simulation tick.
  stepDuelSimulation(state, { p1: { cancel: true } }, 1 / 60);
  stepDuelSimulation(state, { p1: { cancel: true, castSpellId: 'spark' } }, 1 / 60);
  assert.equal(first.state, 'casting');
  assert.equal(first.castingSpellId, 'spark');

  stepDuelSimulation(state, { p1: { cancel: true } }, 2);
  assert.equal(first.state, 'casting');
  assert.equal(first.castingSpellId, 'spark');

  stepDuelSimulation(state, { p1: { cancel: false } }, 1 / 60);
  assert.equal(first.state, 'casting');
  stepDuelSimulation(state, { p1: { cancel: true } }, 1 / 60);
  assert.equal(first.state, 'mobile');
  assert.equal(first.castingSpellId, null);
});

test('only a matching server completion spends authoritative mana and creates a projectile', () => {
  const state = simulation();
  const first = byId(state, 'p1');

  stepDuelSimulation(state, { p1: { castSpellId: 'spark' } }, 1 / 60);
  assert.deepEqual(
    completeDuelCast(state, 'p1', 'tide', { damage: 9999, manaCost: 0 }),
    { ok: false, reason: 'spell-mismatch' },
  );
  assert.equal(first.mana, 60);
  assert.equal(state.projectiles.length, 0);

  assert.deepEqual(
    completeDuelCast(state, 'p1', 'spark', { damage: 9999, manaCost: 0 }),
    { ok: true, projectileId: 'projectile-1' },
  );
  assert.equal(first.mana, 48);
  assert.equal(state.projectiles[0].damage, 10);
  assert.equal(state.projectiles[0].manaCost, 12);
  assert.equal(first.state, 'mobile');
});

test('a player cannot begin a spell without enough mana', () => {
  const state = simulation();
  const first = byId(state, 'p1');
  first.mana = 5;

  stepDuelSimulation(state, { p1: { castSpellId: 'spark' } }, 1 / 60);

  assert.equal(first.state, 'mobile');
  assert.equal(first.castingSpellId, null);
  assert.equal(state.events.at(-1).type, 'cast-rejected');
  assert.equal(state.events.at(-1).reason, 'insufficient-mana');
});

test('only confirmed meditation progress restores mana and clamps it to the server maximum', () => {
  const state = simulation();
  const first = byId(state, 'p1');
  first.mana = 99;

  stepDuelSimulation(state, { p1: { meditate: true, mana: 999, hp: 999 } }, 1 / 60);
  assert.equal(first.state, 'meditating');
  assert.equal(first.mana, 99);
  assert.equal(first.hp, 100);

  assert.deepEqual(applyMeditationMana(state, 'p1', 1), { ok: true, manaGained: 1 });
  assert.equal(first.mana, 100);
  assert.deepEqual(applyMeditationMana(state, 'p1', 1), { ok: true, manaGained: 0 });
  assert.equal(first.mana, 100);
});

test('visual size increases monotonically with spell grade', () => {
  const grades = ['minor', 'standard', 'advanced', 'grand', 'mythic'];
  const visuals = grades.map((grade, index) => {
    const state = createDuelSimulation(players(), {
      spellCatalog: [{
        id: `spell-${grade}`,
        element: 'fire',
        grade,
        manaCost: 0,
        damage: 1,
        projectileSpeed: 300,
      }],
    });
    startAndComplete(state, 'p1', `spell-${grade}`);
    return {
      radius: state.projectiles[0].radius,
      visualScale: state.projectiles[0].visualScale,
      index,
    };
  });

  for (let index = 1; index < visuals.length; index += 1) {
    assert.ok(visuals[index].radius > visuals[index - 1].radius);
    assert.ok(visuals[index].visualScale > visuals[index - 1].visualScale);
  }
});

test('trusted projectiles and effects carry deterministic grade-appropriate spectacles', () => {
  const state = createDuelSimulation(players(), {
    spellCatalog: [
      { id: 'heaven-ray', name: 'Heaven Ray', incantation: 'storm', element: 'lightning', grade: 'advanced', manaCost: 0, damage: 1 },
      { id: 'earth-fang', name: 'Earth Fang', incantation: 'earth', element: 'earth', grade: 'advanced', manaCost: 0, damage: 1 },
    ],
  });

  stepDuelSimulation(state, { p1: { castSpellId: 'heaven-ray' } }, 1 / 60);
  assert.equal(byId(state, 'p1').castingPresentation, 'sky-laser');
  completeDuelCast(state, 'p1', 'heaven-ray');
  assert.equal(state.projectiles[0].presentation, 'sky-laser');
  assert.equal(state.effects[0].presentation, 'sky-laser');

  stepDuelSimulation(state, { p1: { castSpellId: 'earth-fang' } }, 1 / 60);
  assert.equal(byId(state, 'p1').castingPresentation, 'ground-spikes');
  completeDuelCast(state, 'p1', 'earth-fang');
  assert.equal(state.projectiles[1].presentation, 'ground-spikes');
  assert.equal(state.effects[1].presentation, 'ground-spikes');
});

test('fire applies burn damage over time after projectile impact', () => {
  const state = simulation();
  placeForHit(state);
  startAndComplete(state, 'p1', 'spark');
  stepDuelSimulation(state, {}, 0.2);
  const target = byId(state, 'p2');
  const hpAfterImpact = target.hp;

  assert.equal(hpAfterImpact, 90);
  assert.ok(target.burnRemaining > 0);
  stepDuelSimulation(state, {}, 1);
  assert.ok(target.hp < hpAfterImpact);
});

test('water slows, wind knocks back, earth stuns, and lightning shocks mana and dash', () => {
  const cases = [
    ['tide', (target) => assert.ok(target.slowRemaining > 0)],
    ['gust', (target) => assert.ok(target.velocityX > 0)],
    ['quake', (target) => assert.equal(target.state, 'stunned')],
    ['bolt', (target) => {
      assert.ok(target.mana < 60);
      assert.ok(target.dashCooldown >= 1);
    }],
  ];

  for (const [spellId, verify] of cases) {
    const state = simulation();
    placeForHit(state);
    byId(state, 'p1').mana = 100;
    startAndComplete(state, 'p1', spellId);
    stepDuelSimulation(state, {}, 0.25);
    verify(byId(state, 'p2'));
  }
});

test('stun expires back to mobile while defeated is terminal', () => {
  const state = simulation();
  const first = byId(state, 'p1');
  first.state = 'stunned';
  first.stunRemaining = 0.2;

  stepDuelSimulation(state, {}, 0.25);
  assert.equal(first.state, 'mobile');

  first.state = 'defeated';
  first.stunRemaining = 0;
  stepDuelSimulation(state, { p1: { right: true, jump: true, dash: true } }, 1);
  assert.equal(first.state, 'defeated');
});

test('KO ends the round immediately and prevents further movement', () => {
  const state = simulation();
  placeForHit(state, 70);
  const first = byId(state, 'p1');
  const second = byId(state, 'p2');
  first.mana = 100;

  startAndComplete(state, 'p1', 'cataclysm');
  stepDuelSimulation(state, {}, 0.25);
  assert.equal(second.hp, 0);
  assert.equal(second.state, 'defeated');
  assert.equal(state.status, 'finished');
  assert.equal(state.winnerId, 'p1');
  assert.equal(state.endReason, 'ko');

  const beforeX = first.x;
  stepDuelSimulation(state, { p1: { right: true } }, 1);
  assert.equal(first.x, beforeX);
});

test('timeout compares remaining HP ratio and supports a draw', () => {
  const state = simulation({ roundSeconds: 0.1 });
  byId(state, 'p1').hp = 50;
  byId(state, 'p2').hp = 80;

  stepDuelSimulation(state, {}, 0.2);
  assert.equal(state.status, 'finished');
  assert.equal(state.winnerId, 'p2');
  assert.equal(state.endReason, 'timeout');

  const draw = simulation({ roundSeconds: 0.1 });
  byId(draw, 'p1').hp = 75;
  byId(draw, 'p2').hp = 75;
  stepDuelSimulation(draw, {}, 0.2);
  assert.equal(draw.winnerId, null);
  assert.equal(draw.result, 'draw');
});

test('projectiles and visual effects are removed after leaving bounds or expiring', () => {
  const state = simulation();
  const first = byId(state, 'p1');
  first.mana = 100;
  Object.assign(first, { x: DUEL_ARENA.width - first.width - 4, facing: 1 });
  startAndComplete(state, 'p1', 'spark');
  assert.ok(state.effects.some(({ type }) => type === 'cast'));

  stepDuelSimulation(state, {}, 2);
  assert.equal(state.projectiles.length, 0);
  assert.equal(state.effects.length, 0);
});

test('meditation mistake returns to mobile and applies the server cooldown', () => {
  const state = simulation();
  stepDuelSimulation(state, { p1: { meditate: true } }, 1 / 60);
  const player = byId(state, 'p1');
  assert.equal(player.state, 'meditating');

  const result = failDuelMeditation(state, 'p1', 5);
  assert.equal(result.ok, true);
  assert.equal(player.state, 'mobile');
  assert.equal(player.meditationCooldown, 5);

  const rejected = failDuelMeditation(state, 'p1', 5);
  assert.deepEqual(rejected, { ok: false, reason: 'not-meditating' });
});
