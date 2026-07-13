import { DUEL_ARENA } from '../shared/arena-data.js';
import { ROBE_CATALOG } from '../shared/spell-system.js';

const TAU = Math.PI * 2;
const CANVAS_WIDTH = 1280;
const CANVAS_HEIGHT = 720;

export const MAX_PROJECTILE_RADIUS = 64;
export const MAX_EFFECT_RADIUS = 96;

export const ELEMENT_COLORS = Object.freeze({
  fire: '#ff6b3d',
  water: '#4fc3ff',
  wind: '#8ff5d2',
  earth: '#d29a5a',
  lightning: '#ffe45c',
});

const ELEMENT_ACCENTS = Object.freeze({
  fire: '#ffd0a6',
  water: '#d1f4ff',
  wind: '#e1fff5',
  earth: '#ffe0aa',
  lightning: '#fffbd0',
});

const ROBE_GLYPHS = Object.freeze({
  ember: '△',
  wave: '≈',
  runes: '✦',
  plates: '◇',
  spiral: '↻',
  crag: '⬟',
  bolt: 'ϟ',
});

const catalogRobeStyles = Object.fromEntries(ROBE_CATALOG.map((robe) => [
  robe.id,
  Object.freeze({
    color: robe.color,
    accent: robe.accentColor,
    glyph: ROBE_GLYPHS[robe.pattern] ?? '○',
  }),
]));

export const ROBE_STYLES = Object.freeze({
  ...catalogRobeStyles,
  fire: catalogRobeStyles['ember-robe'],
  water: catalogRobeStyles['tide-robe'],
  sage: catalogRobeStyles['sage-robe'],
  armor: catalogRobeStyles['armor-robe'],
  wind: catalogRobeStyles['gale-robe'],
  earth: catalogRobeStyles['stone-robe'],
  lightning: catalogRobeStyles['storm-robe'],
  default: Object.freeze({ color: '#526c86', accent: '#c8d9e9', glyph: '○' }),
});

const GRADE_VISUALS = Object.freeze({
  minor: Object.freeze({ radius: 10, scale: 0.8, rings: 0, particles: 3 }),
  standard: Object.freeze({ radius: 15, scale: 1.05, rings: 1, particles: 5 }),
  advanced: Object.freeze({ radius: 21, scale: 1.4, rings: 2, particles: 8 }),
  grand: Object.freeze({ radius: 28, scale: 1.85, rings: 3, particles: 11 }),
  mythic: Object.freeze({ radius: 38, scale: 2.5, rings: 4, particles: 15 }),
});

const GRADE_ALIASES = Object.freeze({
  weak: 'minor',
  medium: 'standard',
  strong: 'advanced',
  ritual: 'mythic',
});

function finiteNumber(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function clamp(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, value));
}

function safeArray(value) {
  return Array.isArray(value) ? value : [];
}

function normalizeGrade(value) {
  const grade = GRADE_ALIASES[value] ?? value;
  return Object.hasOwn(GRADE_VISUALS, grade) ? grade : 'minor';
}

function normalizeElement(value) {
  return Object.hasOwn(ELEMENT_COLORS, value) ? value : 'wind';
}

function normalizeRobeId(value) {
  const raw = typeof value === 'object' ? value?.id : value;
  const normalized = String(raw ?? 'default').toLowerCase().replace(/[_ ]/g, '-');
  if (Object.hasOwn(ROBE_STYLES, normalized)) return normalized;
  if (normalized.includes('fire') || normalized.includes('flame')) return 'fire';
  if (normalized.includes('water') || normalized.includes('aqua')) return 'water';
  if (normalized.includes('sage') || normalized.includes('scholar')) return 'sage';
  if (normalized.includes('armor') || normalized.includes('armour')) return 'armor';
  return 'default';
}

function gradeVisual(value) {
  return GRADE_VISUALS[normalizeGrade(value)];
}

function visualScale(value, grade) {
  return clamp(finiteNumber(value, grade.scale), 0.5, 3.2);
}

function projectileRadius(projectile) {
  const grade = gradeVisual(projectile?.grade);
  const scale = visualScale(projectile?.visualScale, grade);
  const gradeRadius = grade.radius * (scale / grade.scale);
  const suppliedRadius = finiteNumber(projectile?.radius, 0);
  return clamp(Math.max(6, gradeRadius, suppliedRadius), 6, MAX_PROJECTILE_RADIUS);
}

function effectRadius(effect) {
  const grade = gradeVisual(effect?.grade);
  const scale = visualScale(effect?.visualScale, grade);
  const gradeRadius = grade.radius * 1.45 * (scale / grade.scale);
  const suppliedRadius = finiteNumber(effect?.radius, 0);
  return clamp(Math.max(9, gradeRadius, suppliedRadius), 9, MAX_EFFECT_RADIUS);
}

function drawBackdrop(context) {
  context.fillStyle = '#080b1b';
  context.fillRect(-12, -12, CANVAS_WIDTH + 24, CANVAS_HEIGHT + 24);

  context.fillStyle = '#111836';
  context.fillRect(0, 430, CANVAS_WIDTH, 290);

  context.save();
  context.globalAlpha = 0.16;
  context.strokeStyle = '#7788c9';
  context.lineWidth = 1;
  for (let x = 40; x < CANVAS_WIDTH; x += 80) {
    context.beginPath();
    context.moveTo(x, 0);
    context.lineTo(x, CANVAS_HEIGHT);
    context.stroke();
  }
  for (let y = 40; y < CANVAS_HEIGHT; y += 80) {
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(CANVAS_WIDTH, y);
    context.stroke();
  }
  context.restore();

  context.save();
  context.globalAlpha = 0.22;
  context.strokeStyle = '#9e8be1';
  context.lineWidth = 2;
  context.beginPath();
  context.arc(CANVAS_WIDTH / 2, 370, 165, 0, TAU);
  context.stroke();
  context.beginPath();
  context.arc(CANVAS_WIDTH / 2, 370, 118, 0, TAU);
  context.stroke();
  context.restore();
}

function drawArena(context, arena) {
  drawBackdrop(context);

  const floor = arena?.floor && typeof arena.floor === 'object'
    ? arena.floor
    : DUEL_ARENA.floor;
  const floorX = finiteNumber(floor.x, 0);
  const floorY = clamp(finiteNumber(floor.y, DUEL_ARENA.floorY), 0, CANVAS_HEIGHT);
  const floorWidth = clamp(finiteNumber(floor.width, CANVAS_WIDTH), 0, CANVAS_WIDTH);
  const floorHeight = clamp(
    finiteNumber(floor.height, CANVAS_HEIGHT - floorY),
    0,
    CANVAS_HEIGHT,
  );
  context.fillStyle = '#252a46';
  context.fillRect(floorX, floorY, floorWidth, floorHeight);
  context.fillStyle = '#7869ad';
  context.fillRect(floorX, floorY, floorWidth, 5);

  const platforms = Array.isArray(arena?.platforms)
    ? arena.platforms
    : DUEL_ARENA.platforms;
  for (const platform of platforms) {
    if (!platform || typeof platform !== 'object') continue;
    const x = finiteNumber(platform.x, Number.NaN);
    const y = finiteNumber(platform.y, Number.NaN);
    const width = finiteNumber(platform.width, Number.NaN);
    const height = finiteNumber(platform.height, Number.NaN);
    if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) continue;
    context.fillStyle = '#30375a';
    context.fillRect(x, y, width, height);
    context.fillStyle = '#9b86d1';
    context.fillRect(x, y, width, Math.min(4, height));
    context.save();
    context.globalAlpha = 0.35;
    context.fillStyle = '#151a35';
    for (let markX = x + 16; markX < x + width - 4; markX += 28) {
      context.fillRect(markX, y + 8, 10, 3);
    }
    context.restore();
  }
}

function drawCastingState(context, player, width, height, element) {
  if (player.state !== 'casting' && player.state !== 'meditating') return;
  const color = player.state === 'meditating' ? '#b5a7ff' : ELEMENT_COLORS[element];
  context.save();
  context.globalAlpha = 0.42;
  context.strokeStyle = color;
  context.lineWidth = player.state === 'casting' ? 3 : 2;
  context.setLineDash(player.state === 'meditating' ? [4, 7] : [8, 4]);
  context.beginPath();
  context.arc(0, height * 0.35, Math.min(38, width * 0.8), 0, TAU);
  context.stroke();
  context.setLineDash([]);
  context.restore();
}

function drawPlayer(context, player, viewerId) {
  if (!player || typeof player !== 'object') return false;
  const x = finiteNumber(player.x, Number.NaN);
  const y = finiteNumber(player.y, Number.NaN);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;

  const width = clamp(finiteNumber(player.width, 44), 24, 80);
  const height = clamp(finiteNumber(player.height, 64), 40, 110);
  const centerX = x + width / 2;
  const robeId = normalizeRobeId(player.robeId ?? player.robe);
  const robe = ROBE_STYLES[robeId];
  const isViewer = String(player.id ?? '') === String(viewerId ?? '');
  const isDefeated = player.state === 'defeated';
  const castElement = normalizeElement(player.castingElement ?? player.element);

  context.save();
  context.translate(centerX, y);
  if (isDefeated) {
    context.globalAlpha = 0.45;
    context.translate(0, height - 11);
    context.rotate(Math.PI / 2);
  }

  if (isViewer) {
    context.save();
    context.globalAlpha = 0.28;
    context.fillStyle = '#fff1a8';
    context.beginPath();
    context.arc(0, height * 0.55, width * 0.78, 0, TAU);
    context.fill();
    context.restore();
  }

  drawCastingState(context, player, width, height, castElement);

  context.fillStyle = '#f2c4a2';
  context.strokeStyle = '#201b31';
  context.lineWidth = 2;
  context.beginPath();
  context.arc(0, 12, Math.max(8, width * 0.24), 0, TAU);
  context.fill();
  context.stroke();

  context.fillStyle = robe.color;
  context.strokeStyle = isViewer ? '#fff0a3' : '#17172b';
  context.lineWidth = isViewer ? 3 : 2;
  context.beginPath();
  context.moveTo(-width * 0.34, 23);
  context.lineTo(width * 0.34, 23);
  context.lineTo(width * 0.48, height);
  context.lineTo(-width * 0.48, height);
  context.closePath();
  context.fill();
  context.stroke();

  context.fillStyle = robe.accent;
  context.font = `900 ${Math.round(clamp(width * 0.34, 12, 23))}px system-ui`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(robe.glyph, 0, height * 0.61);

  const facing = finiteNumber(player.facing, 1) < 0 ? -1 : 1;
  context.strokeStyle = robe.accent;
  context.lineWidth = 3;
  context.beginPath();
  context.moveTo(facing * width * 0.3, 31);
  context.lineTo(facing * width * 0.62, height * 0.64);
  context.stroke();

  if (player.state === 'stunned') {
    context.fillStyle = ELEMENT_COLORS.lightning;
    context.font = '900 15px system-ui';
    context.fillText('✧', -10, -5);
    context.fillText('✧', 11, -1);
  }
  context.restore();
  return true;
}

function drawProjectile(context, projectile, reducedMotion, tick) {
  if (!projectile || typeof projectile !== 'object') return { drawn: false, particles: 0, radius: 0 };
  const x = finiteNumber(projectile.x, Number.NaN);
  const y = finiteNumber(projectile.y, Number.NaN);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return { drawn: false, particles: 0, radius: 0 };
  }

  const element = normalizeElement(projectile.element);
  const color = ELEMENT_COLORS[element];
  const accent = ELEMENT_ACCENTS[element];
  const grade = gradeVisual(projectile.grade);
  const radius = projectileRadius(projectile);
  const ringCount = reducedMotion ? Math.min(1, grade.rings) : grade.rings;
  const requestedParticles = reducedMotion ? Math.min(1, grade.particles) : grade.particles;
  const direction = finiteNumber(projectile.direction, finiteNumber(projectile.velocityX, 1)) < 0
    ? -1
    : 1;

  context.save();
  context.globalAlpha = 0.26;
  context.fillStyle = color;
  context.beginPath();
  context.moveTo(x - direction * radius * 2.2, y);
  context.lineTo(x - direction * radius * 0.45, y - radius * 0.68);
  context.lineTo(x - direction * radius * 0.45, y + radius * 0.68);
  context.closePath();
  context.fill();
  context.restore();

  context.save();
  context.fillStyle = color;
  context.shadowColor = color;
  context.shadowBlur = reducedMotion ? 3 : clamp(radius * 0.7, 4, 26);
  context.beginPath();
  context.arc(x, y, radius, 0, TAU);
  context.fill();
  context.restore();

  context.save();
  context.fillStyle = accent;
  context.globalAlpha = 0.82;
  context.beginPath();
  context.arc(
    x + direction * radius * 0.18,
    y - radius * 0.18,
    Math.max(2, radius * 0.42),
    0,
    TAU,
  );
  context.fill();
  context.restore();

  for (let index = 0; index < ringCount; index += 1) {
    const ringRadius = Math.min(MAX_PROJECTILE_RADIUS, radius + 4 + index * 4);
    context.save();
    context.globalAlpha = 0.42 - index * 0.06;
    context.strokeStyle = index % 2 === 0 ? accent : color;
    context.lineWidth = 2;
    context.setLineDash(index % 2 === 0 ? [5, 5] : [2, 7]);
    context.beginPath();
    context.arc(x, y, ringRadius, 0, TAU);
    context.stroke();
    context.setLineDash([]);
    context.restore();
  }

  for (let index = 0; index < requestedParticles; index += 1) {
    const angle = ((index / Math.max(1, requestedParticles)) * TAU) + tick * 0.075;
    const orbit = Math.min(MAX_PROJECTILE_RADIUS - 3, radius * (1.15 + (index % 3) * 0.16));
    context.save();
    context.globalAlpha = 0.42 + (index % 3) * 0.12;
    context.fillStyle = index % 2 === 0 ? accent : color;
    context.beginPath();
    context.arc(
      x + Math.cos(angle) * orbit,
      y + Math.sin(angle) * orbit,
      1.5 + (index % 3),
      0,
      TAU,
    );
    context.fill();
    context.restore();
  }

  return { drawn: true, particles: requestedParticles, radius };
}

function drawEffect(context, effect, reducedMotion, tick) {
  if (!effect || typeof effect !== 'object') return { drawn: false, particles: 0, radius: 0 };
  const x = finiteNumber(effect.x, Number.NaN);
  const y = finiteNumber(effect.y, Number.NaN);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return { drawn: false, particles: 0, radius: 0 };
  }

  const element = normalizeElement(effect.element);
  const color = ELEMENT_COLORS[element];
  const accent = ELEMENT_ACCENTS[element];
  const grade = gradeVisual(effect.grade);
  const radius = effectRadius(effect);
  const life = clamp(finiteNumber(effect.life, 0.5), 0.08, 1);
  const requestedParticles = reducedMotion
    ? Math.min(2, Math.ceil(grade.particles / 5))
    : grade.particles;

  context.save();
  context.globalAlpha = 0.12 + life * 0.2;
  context.fillStyle = color;
  context.beginPath();
  context.arc(x, y, radius, 0, TAU);
  context.fill();
  context.restore();

  const ringCount = reducedMotion ? 1 : Math.max(1, grade.rings + 1);
  for (let index = 0; index < ringCount; index += 1) {
    const ringRadius = Math.min(MAX_EFFECT_RADIUS, radius * (0.52 + index * 0.14));
    context.save();
    context.globalAlpha = Math.max(0.12, life * (0.76 - index * 0.1));
    context.strokeStyle = index % 2 === 0 ? accent : color;
    context.lineWidth = Math.max(1.5, 4 - index * 0.5);
    context.setLineDash(effect.type === 'cast' ? [7, 5] : []);
    context.beginPath();
    context.arc(x, y, ringRadius, 0, TAU);
    context.stroke();
    context.setLineDash([]);
    context.restore();
  }

  for (let index = 0; index < requestedParticles; index += 1) {
    const angle = (index / Math.max(1, requestedParticles)) * TAU + tick * 0.11;
    const distance = radius * (0.45 + (index % 4) * 0.14);
    const particleRadius = clamp(radius * 0.055 + (index % 3), 2, 7);
    context.save();
    context.globalAlpha = Math.max(0.2, life * (0.55 + (index % 3) * 0.12));
    context.fillStyle = index % 2 === 0 ? color : accent;
    context.beginPath();
    context.arc(
      x + Math.cos(angle) * distance,
      y + Math.sin(angle) * distance,
      particleRadius,
      0,
      TAU,
    );
    context.fill();
    context.restore();
  }

  return { drawn: true, particles: requestedParticles, radius };
}

function strongestImpact(effects) {
  return effects
    .filter((effect) => (
      effect
      && effect.type === 'impact'
      && Number.isFinite(effect.x)
      && Number.isFinite(effect.y)
    ))
    .sort((first, second) => effectRadius(second) - effectRadius(first))[0] ?? null;
}

function shakeOffset(effects, reducedMotion) {
  if (reducedMotion) return { x: 0, y: 0, applied: false };
  const impact = strongestImpact(effects);
  if (!impact) return { x: 0, y: 0, applied: false };
  const strength = clamp(effectRadius(impact) / 16, 1, 7);
  const life = clamp(finiteNumber(impact.life, 0.4), 0.1, 1);
  return {
    x: strength * life * 0.72,
    y: -strength * life * 0.38,
    applied: true,
  };
}

function normalizeSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return {};
  const nested = snapshot.duel;
  return nested && typeof nested === 'object' && !Array.isArray(nested) ? nested : snapshot;
}

export class DuelRenderer {
  constructor(canvas, { reducedMotion = false } = {}) {
    if (!canvas || typeof canvas.getContext !== 'function') {
      throw new TypeError('A canvas with a 2D context is required.');
    }
    const context = canvas.getContext('2d');
    if (!context) throw new TypeError('A canvas with a 2D context is required.');
    this.canvas = canvas;
    this.context = context;
    this.reducedMotion = Boolean(reducedMotion);
    this.canvas.width = CANVAS_WIDTH;
    this.canvas.height = CANVAS_HEIGHT;
  }

  setReducedMotion(value) {
    this.reducedMotion = Boolean(value);
  }

  resize() {
    this.canvas.width = CANVAS_WIDTH;
    this.canvas.height = CANVAS_HEIGHT;
  }

  render(snapshot, viewerId = null) {
    const state = normalizeSnapshot(snapshot);
    const arena = state.arena && typeof state.arena === 'object'
      ? state.arena
      : DUEL_ARENA;
    const players = safeArray(state.players);
    const projectiles = safeArray(state.projectiles);
    const effects = safeArray(state.effects);
    const tick = Math.max(0, finiteNumber(state.tick, 0));
    const shake = shakeOffset(effects, this.reducedMotion);
    const context = this.context;

    if (typeof context.setTransform === 'function') {
      context.setTransform(1, 0, 0, 1, 0, 0);
    }
    context.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    context.save();
    if (shake.applied) context.translate(shake.x, shake.y);
    drawArena(context, arena);

    let particleCount = 0;
    let maxVisualRadius = 0;
    for (const effect of effects.filter((entry) => entry?.type === 'cast')) {
      const result = drawEffect(context, effect, this.reducedMotion, tick);
      particleCount += result.particles;
      maxVisualRadius = Math.max(maxVisualRadius, result.radius);
    }

    let playerCount = 0;
    for (const player of players) {
      if (drawPlayer(context, player, viewerId)) playerCount += 1;
    }

    let projectileCount = 0;
    for (const projectile of projectiles) {
      const result = drawProjectile(context, projectile, this.reducedMotion, tick);
      if (result.drawn) projectileCount += 1;
      particleCount += result.particles;
      maxVisualRadius = Math.max(maxVisualRadius, result.radius);
    }

    for (const effect of effects.filter((entry) => entry?.type !== 'cast')) {
      const result = drawEffect(context, effect, this.reducedMotion, tick);
      particleCount += result.particles;
      maxVisualRadius = Math.max(maxVisualRadius, result.radius);
    }
    context.restore();

    return {
      playerCount,
      projectileCount,
      particleCount,
      maxVisualRadius,
      shakeApplied: shake.applied,
    };
  }
}

export function createDuelRenderer(canvas, options) {
  return new DuelRenderer(canvas, options);
}

// Temporary compatibility for callers that are migrated in a separate feature slice.
export class GameRenderer extends DuelRenderer {}
