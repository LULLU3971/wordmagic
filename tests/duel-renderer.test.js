import assert from 'node:assert/strict';
import test from 'node:test';

import { DUEL_ARENA } from '../shared/arena-data.js';
import { ROBE_CATALOG } from '../shared/spell-system.js';
import {
  ELEMENT_COLORS,
  MAX_EFFECT_RADIUS,
  MAX_PROJECTILE_RADIUS,
  ROBE_STYLES,
  createDuelRenderer,
} from '../public/renderer.js';

function createContext() {
  const calls = [];
  const stateStack = [];
  const context = {
    calls,
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    globalAlpha: 1,
    font: '',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    shadowBlur: 0,
    shadowColor: 'transparent',
    save() {
      stateStack.push({
        fillStyle: this.fillStyle,
        strokeStyle: this.strokeStyle,
        lineWidth: this.lineWidth,
        globalAlpha: this.globalAlpha,
        font: this.font,
        textAlign: this.textAlign,
        textBaseline: this.textBaseline,
        shadowBlur: this.shadowBlur,
        shadowColor: this.shadowColor,
      });
      calls.push({ method: 'save' });
    },
    restore() {
      Object.assign(this, stateStack.pop() ?? {});
      calls.push({ method: 'restore' });
    },
  };

  for (const method of [
    'clearRect',
    'fillRect',
    'strokeRect',
    'beginPath',
    'closePath',
    'moveTo',
    'lineTo',
    'quadraticCurveTo',
    'arc',
    'fill',
    'stroke',
    'translate',
    'rotate',
    'scale',
    'setTransform',
    'setLineDash',
    'fillText',
    'drawImage',
  ]) {
    context[method] = function recordCanvasCall(...args) {
      calls.push({
        method,
        args,
        fillStyle: this.fillStyle,
        strokeStyle: this.strokeStyle,
        lineWidth: this.lineWidth,
        globalAlpha: this.globalAlpha,
      });
    };
  }

  return context;
}

function createCanvas() {
  const context = createContext();
  return {
    width: 0,
    height: 0,
    style: {},
    context,
    getContext(kind) {
      return kind === '2d' ? context : null;
    },
  };
}

function player(id, x, robeId) {
  return {
    id,
    name: id,
    x,
    y: DUEL_ARENA.floorY - 64,
    width: 44,
    height: 64,
    facing: id === 'p1' ? 1 : -1,
    state: 'mobile',
    robeId,
  };
}

function snapshot(overrides = {}) {
  return {
    arena: DUEL_ARENA,
    players: [player('p1', 180, 'fire'), player('p2', 1056, 'water')],
    projectiles: [],
    effects: [],
    tick: 12,
    ...overrides,
  };
}

function projectileArcAt(context, x, y, color) {
  return context.calls
    .filter(({ method, args, fillStyle }) => (
      method === 'arc' && args[0] === x && args[1] === y && fillStyle === color
    ))
    .map(({ args }) => args[2])
    .sort((first, second) => second - first)[0];
}

test('renderer paints the fixed 1280x720 side-view arena and every platform', () => {
  const canvas = createCanvas();
  const renderer = createDuelRenderer(canvas);

  renderer.render(snapshot(), 'p1');

  assert.equal(canvas.width, 1280);
  assert.equal(canvas.height, 720);
  for (const platform of DUEL_ARENA.platforms) {
    assert.ok(canvas.context.calls.some(({ method, args }) => (
      method === 'fillRect'
      && args[0] === platform.x
      && args[1] === platform.y
      && args[2] === platform.width
      && args[3] === platform.height
    )), `platform ${platform.id} was not painted`);
  }
});

test('renderer uses the generated arena asset when available and keeps a dark readability overlay', () => {
  const OriginalImage = globalThis.Image;
  class ReadyImage {
    constructor() {
      this.complete = true;
      this.naturalWidth = 1672;
      this.naturalHeight = 941;
      this.src = '';
    }
  }
  globalThis.Image = ReadyImage;
  try {
    const canvas = createCanvas();
    const stats = createDuelRenderer(canvas).render(snapshot(), 'p1');
    assert.equal(stats.backdropAssetReady, true);
    assert.ok(canvas.context.calls.some(({ method }) => method === 'drawImage'));
    assert.ok(canvas.context.calls.some(({ method, args, fillStyle }) => (
      method === 'fillRect'
      && args[0] === 0
      && args[1] === 0
      && args[2] === 1280
      && args[3] === 720
      && fillStyle === '#07091b'
    )));
  } finally {
    if (OriginalImage === undefined) delete globalThis.Image;
    else globalThis.Image = OriginalImage;
  }
});

test('higher spell grades and visualScale render larger while hostile sizes stay capped', () => {
  const canvas = createCanvas();
  const renderer = createDuelRenderer(canvas);
  renderer.render(snapshot({
    projectiles: [
      { id: 'minor', x: 220, y: 300, element: 'fire', grade: 'minor', visualScale: 0.8, radius: 10 },
      { id: 'mythic', x: 500, y: 300, element: 'fire', grade: 'mythic', visualScale: 2.5, radius: 38 },
      { id: 'hostile', x: 800, y: 300, element: 'fire', grade: 'mythic', visualScale: 999, radius: 9999 },
    ],
    effects: [
      { id: 'impact', type: 'impact', x: 640, y: 350, element: 'lightning', grade: 'mythic', visualScale: 999, radius: 9999, life: 1 },
    ],
  }), 'p1');

  const minorRadius = projectileArcAt(canvas.context, 220, 300, ELEMENT_COLORS.fire);
  const mythicRadius = projectileArcAt(canvas.context, 500, 300, ELEMENT_COLORS.fire);
  const cappedRadius = projectileArcAt(canvas.context, 800, 300, ELEMENT_COLORS.fire);
  assert.ok(mythicRadius > minorRadius);
  assert.ok(cappedRadius <= MAX_PROJECTILE_RADIUS);
  assert.ok(canvas.context.calls
    .filter(({ method, args }) => method === 'arc' && args[0] === 640 && args[1] === 350)
    .every(({ args }) => args[2] <= MAX_EFFECT_RADIUS));
});

test('fire, water, wind, earth, and lightning projectiles use distinct readable colors', () => {
  const canvas = createCanvas();
  const renderer = createDuelRenderer(canvas);
  const elements = Object.keys(ELEMENT_COLORS);
  renderer.render(snapshot({
    projectiles: elements.map((element, index) => ({
      id: element,
      x: 180 + index * 170,
      y: 330,
      element,
      grade: 'standard',
      visualScale: 1,
      radius: 15,
    })),
  }), 'p1');

  assert.equal(new Set(Object.values(ELEMENT_COLORS)).size, 5);
  for (const [index, element] of elements.entries()) {
    assert.ok(projectileArcAt(
      canvas.context,
      180 + index * 170,
      330,
      ELEMENT_COLORS[element],
    ) > 0, `${element} projectile color was not painted`);
  }
});

test('robe selection is visible through both its color and a unique pattern glyph', () => {
  const canvas = createCanvas();
  const renderer = createDuelRenderer(canvas);
  const robeIds = ROBE_CATALOG.map(({ id }) => id);
  renderer.render(snapshot({
    players: robeIds.map((robeId, index) => player(`p${index + 1}`, 180 + index * 260, robeId)),
  }), 'p1');

  assert.equal(new Set(robeIds.map((id) => ROBE_STYLES[id].color)).size, robeIds.length);
  assert.equal(new Set(robeIds.map((id) => ROBE_STYLES[id].glyph)).size, robeIds.length);
  for (const robeId of robeIds) {
    const style = ROBE_STYLES[robeId];
    assert.ok(canvas.context.calls.some(({ method, fillStyle }) => (
      method === 'fill' && fillStyle === style.color
    )), `${robeId} robe color was not painted`);
    assert.ok(canvas.context.calls.some(({ method, args }) => (
      method === 'fillText' && args[0] === style.glyph
    )), `${robeId} robe pattern was not painted`);
  }
});

test('casting a high-grade spell paints a grade-scaled floor magic circle', () => {
  const canvas = createCanvas();
  const caster = {
    ...player('caster', 420, 'storm-robe'),
    state: 'casting',
    castingElement: 'lightning',
    castingGrade: 'mythic',
    castingVisualScale: 2.55,
    castingProgress: 0.72,
  };

  createDuelRenderer(canvas).render(snapshot({ players: [caster] }), 'caster');

  assert.ok(canvas.context.calls.some(({ method, args }) => (
    method === 'scale' && args[0] === 1 && args[1] === 0.34
  )));
  assert.ok(canvas.context.calls.some(({ method, args }) => (
    method === 'arc' && args[0] === 0 && args[1] === 0 && args[2] >= 65
  )));
});

test('advanced presentation metadata renders a sky laser and large ground spikes', () => {
  const canvas = createCanvas();
  const stats = createDuelRenderer(canvas).render(snapshot({
    effects: [
      {
        id: 'laser', type: 'impact', x: 320, y: 430, groundY: 535,
        element: 'lightning', grade: 'advanced', presentation: 'sky-laser', life: 0.7,
      },
      {
        id: 'spikes', type: 'impact', x: 900, y: 500, groundY: 600,
        element: 'earth', grade: 'grand', presentation: 'ground-spikes', life: 0.8,
      },
    ],
  }), 'p1');

  assert.equal(stats.spectacleCount, 2);
  assert.deepEqual(new Set(stats.spectacleFamilies), new Set(['sky-laser', 'ground-spikes']));
  assert.ok(canvas.context.calls.some(({ method, args }) => (
    method === 'fillRect' && args[1] === -12 && args[2] > 10 && args[2] < 200
  )), 'sky beam was not painted from above the arena');
  assert.ok(canvas.context.calls.filter(({ method, fillStyle }) => (
    method === 'fill' && [ELEMENT_COLORS.earth, '#ffe0aa'].includes(fillStyle)
  )).length >= 5, 'ground spike fan was not painted');
});

test('reduced motion removes camera shake and substantially lowers particle work', () => {
  const action = snapshot({
    effects: [{
      id: 'impact-1', type: 'impact', x: 620, y: 360, groundY: 600, element: 'earth', grade: 'mythic', presentation: 'ground-spikes', visualScale: 2.5, radius: 68, life: 0.4,
    }],
  });
  const normalCanvas = createCanvas();
  const reducedCanvas = createCanvas();
  const normalStats = createDuelRenderer(normalCanvas).render(action, 'p1');
  const reducedStats = createDuelRenderer(reducedCanvas, { reducedMotion: true }).render(action, 'p1');

  assert.equal(normalStats.shakeApplied, true);
  assert.equal(reducedStats.shakeApplied, false);
  assert.equal(normalStats.spectacleCount, 1);
  assert.equal(reducedStats.spectacleCount, 1);
  assert.ok(normalStats.particleCount >= reducedStats.particleCount * 3);
  assert.ok(normalCanvas.context.calls.length > reducedCanvas.context.calls.length);
});

test('null and malformed snapshots are safely rendered as an empty arena', () => {
  const canvas = createCanvas();
  const renderer = createDuelRenderer(canvas);

  assert.doesNotThrow(() => renderer.render(null, 'p1'));
  assert.doesNotThrow(() => renderer.render({
    arena: {
      width: 'huge',
      platforms: [null, { x: 'wrong' }, { x: 30, y: 40, width: 0, height: 10 }],
    },
    players: 'wrong',
    projectiles: [null, { x: Number.NaN }],
    effects: [null, { type: 'cast', x: Number.NaN, y: 10 }],
  }, 'p1'));
  assert.ok(canvas.context.calls.some(({ method }) => method === 'clearRect'));
});

test('all combat states and nested duel snapshots remain renderable', () => {
  const canvas = createCanvas();
  const renderer = createDuelRenderer(canvas);
  const combatants = [
    { ...player('casting', 120, 'flame-robe'), state: 'casting', castingElement: 'fire' },
    { ...player('meditating', 380, 'scholar-robe'), state: 'meditating' },
    { ...player('stunned', 640, { id: 'armor-robe' }), state: 'stunned' },
    { ...player('defeated', 900, 'unknown-robe'), state: 'defeated' },
  ];

  const stats = renderer.render({
    duel: snapshot({
      players: combatants,
      effects: [{
        id: 'cast-1', type: 'cast', x: 160, y: 500, element: 'fire', grade: 'advanced', life: 0.3,
      }],
    }),
  }, 'casting');

  assert.equal(stats.playerCount, 4);
  assert.ok(stats.particleCount > 0);
  assert.ok(canvas.context.calls.some(({ method, args }) => (
    method === 'rotate' && args[0] === Math.PI / 2
  )));
  assert.ok(canvas.context.calls.some(({ method, args }) => (
    method === 'fillText' && args[0] === '✧'
  )));
});

test('renderer validates the canvas and supports runtime reduced-motion and fixed resize', () => {
  assert.throws(() => createDuelRenderer(null), /canvas/i);
  assert.throws(() => createDuelRenderer({ getContext: () => null }), /canvas/i);

  const canvas = createCanvas();
  const renderer = createDuelRenderer(canvas);
  canvas.width = 1;
  canvas.height = 1;
  renderer.resize();
  assert.deepEqual([canvas.width, canvas.height], [1280, 720]);

  renderer.setReducedMotion(true);
  const stats = renderer.render(snapshot({
    effects: [{
      id: 'impact-runtime', type: 'impact', x: 600, y: 360, element: 'water', grade: 'grand', life: 0.5,
    }],
  }), 'p1');
  assert.equal(stats.shakeApplied, false);
});
