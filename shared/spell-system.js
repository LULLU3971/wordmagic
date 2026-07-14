export const ELEMENTS = Object.freeze([
  'fire',
  'water',
  'wind',
  'earth',
  'lightning',
]);

export const SPELL_GRADES = Object.freeze([
  'minor',
  'standard',
  'advanced',
  'grand',
  'mythic',
]);

export const MAX_EQUIPPED_SPELLS = 5;
export const MAX_SPELL_NAME_GRAPHEMES = 24;
export const MAX_INCANTATION_GRAPHEMES = 120;
export const MAX_SPELL_NAME_UTF8_BYTES = 192;
export const MAX_INCANTATION_UTF8_BYTES = 1024;
export const SAFE_SPELL_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

const GRADE_STATS = Object.freeze({
  minor: Object.freeze({ manaCost: 8, damage: 9, visualScale: 0.78, projectileSpeed: 560 }),
  standard: Object.freeze({ manaCost: 14, damage: 16, visualScale: 1, projectileSpeed: 520 }),
  advanced: Object.freeze({ manaCost: 24, damage: 28, visualScale: 1.38, projectileSpeed: 475 }),
  grand: Object.freeze({ manaCost: 38, damage: 44, visualScale: 1.88, projectileSpeed: 425 }),
  mythic: Object.freeze({ manaCost: 58, damage: 68, visualScale: 2.55, projectileSpeed: 365 }),
});

// Rendering is selected from trusted spell metadata, not from client-supplied
// visual fields. A stable hash lets two spells of the same grade and element
// still look different while every client renders the same spectacle.
export const SPELL_PRESENTATION_POOLS = deepFreeze({
  minor: {
    fire: ['ember-orb'],
    water: ['aqua-orb'],
    wind: ['gale-orb'],
    earth: ['stone-orb'],
    lightning: ['spark-orb'],
  },
  standard: {
    fire: ['flame-lance', 'ember-volley'],
    water: ['tidal-ring', 'water-lance'],
    wind: ['wind-blade', 'gust-ring'],
    earth: ['stone-burst', 'crystal-shot'],
    lightning: ['storm-bolt', 'arc-chain'],
  },
  advanced: {
    fire: ['meteor', 'flame-pillar'],
    water: ['geyser', 'tidal-surge'],
    wind: ['cyclone', 'razor-tempest'],
    earth: ['ground-spikes'],
    lightning: ['sky-laser'],
  },
  grand: {
    fire: ['meteor-shower', 'flame-pillar'],
    water: ['maelstrom', 'geyser'],
    wind: ['tempest', 'cyclone'],
    earth: ['ground-spikes', 'fault-line'],
    lightning: ['sky-laser', 'thunder-cage'],
  },
  mythic: {
    fire: ['meteor-shower'],
    water: ['maelstrom'],
    wind: ['tempest'],
    earth: ['ground-spikes'],
    lightning: ['sky-laser'],
  },
});

const segmenter = typeof Intl?.Segmenter === 'function'
  ? new Intl.Segmenter('ko', { granularity: 'grapheme' })
  : null;
const utf8Encoder = new TextEncoder();
const UNSAFE_CONTROL_OR_FORMAT = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\p{Cf}]/u;

function graphemes(value) {
  const normalized = String(value ?? '').normalize('NFC');
  if (segmenter) return Array.from(segmenter.segment(normalized), ({ segment }) => segment);
  return Array.from(normalized);
}

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const nested of Object.values(value)) deepFreeze(nested);
  return Object.freeze(value);
}

function error(code, field, message) {
  return Object.freeze({ code, field, message });
}

function fnv1a(value) {
  let hash = 0x811c9dc5;
  for (const character of String(value)) {
    hash ^= character.codePointAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

export function normalizeSpellId(rawId, seed = '') {
  const supplied = typeof rawId === 'string' ? rawId.trim() : '';
  if (SAFE_SPELL_ID_PATTERN.test(supplied)) return supplied;

  const ascii = supplied
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const prefix = ascii || 'spell';
  return `${prefix}-${fnv1a(`${supplied}|${seed}`)}`.slice(0, 64);
}

function repeatedRunPenalty(characters) {
  let penalty = 0;
  let runLength = 1;
  for (let index = 1; index <= characters.length; index += 1) {
    if (characters[index] === characters[index - 1]) {
      runLength += 1;
      continue;
    }
    if (runLength > 2) penalty += (runLength - 2) * 1.2;
    runLength = 1;
  }
  return penalty;
}

export function analyzeIncantation(incantation) {
  const all = graphemes(incantation);
  const meaningful = all.filter((character) => !/^\s$/u.test(character));
  const words = String(incantation ?? '').trim().split(/\s+/u).filter(Boolean);
  const uniqueCharacters = new Set(meaningful);
  const uniqueWords = new Set(words);
  const frequencies = new Map();
  for (const character of meaningful) {
    frequencies.set(character, (frequencies.get(character) ?? 0) + 1);
  }
  const mostFrequent = Math.max(0, ...frequencies.values());
  const dominantPenalty = Math.max(0, mostFrequent - Math.ceil(meaningful.length * 0.3)) * 0.9;
  const repeatedWordPenalty = Math.max(0, words.length - uniqueWords.size) * 2.5;
  const repetitionPenalty = repeatedRunPenalty(meaningful) + dominantPenalty + repeatedWordPenalty;
  const diversity = meaningful.length === 0 ? 0 : uniqueCharacters.size / meaningful.length;
  const diversityBonus = Math.min(10, uniqueCharacters.size * 0.35);
  const complexityScore = Math.max(0, (
    meaningful.length
    + Math.min(words.length, 24) * 2
    + diversityBonus
    - repetitionPenalty
  ));

  return Object.freeze({
    graphemeCount: all.length,
    meaningfulGraphemeCount: meaningful.length,
    wordCount: words.length,
    uniqueGraphemeCount: uniqueCharacters.size,
    diversity,
    repetitionPenalty,
    complexityScore,
  });
}

export function gradeForComplexity(score) {
  if (score >= 85) return 'mythic';
  if (score >= 52) return 'grand';
  if (score >= 28) return 'advanced';
  if (score >= 12) return 'standard';
  return 'minor';
}

export function deriveSpellStats(incantationOrAnalysis) {
  const analysis = typeof incantationOrAnalysis === 'string'
    ? analyzeIncantation(incantationOrAnalysis)
    : incantationOrAnalysis;
  const grade = gradeForComplexity(Number(analysis?.complexityScore) || 0);
  return Object.freeze({ grade, ...GRADE_STATS[grade] });
}

export function deriveSpellPresentation(spell = {}) {
  const grade = SPELL_GRADES.includes(spell.grade) ? spell.grade : 'minor';
  const element = ELEMENTS.includes(spell.element) ? spell.element : 'wind';
  const pool = SPELL_PRESENTATION_POOLS[grade][element];
  const seed = [spell.id, spell.name, spell.incantation, element, grade].join('|');
  const index = Number.parseInt(fnv1a(seed), 36) % pool.length;
  return pool[index];
}

export function validateSpell(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, value: null, errors: [error('spell_type', 'spell', '주문은 객체여야 합니다. (spell must be an object)')] };
  }

  const rawName = typeof raw.name === 'string' ? raw.name : '';
  const rawIncantation = typeof raw.incantation === 'string' ? raw.incantation : '';
  const name = rawName.normalize('NFC').trim();
  const incantation = rawIncantation
    ? rawIncantation.normalize('NFC').replace(/\r\n?/g, '\n').trim()
    : '';
  const element = typeof raw.element === 'string' ? raw.element.trim().toLowerCase() : '';
  const nameLength = graphemes(name).length;
  const analysis = analyzeIncantation(incantation);
  const errors = [];

  if (nameLength < 1 || nameLength > MAX_SPELL_NAME_GRAPHEMES) {
    errors.push(error('name_length', 'name', `마법 이름은 1~${MAX_SPELL_NAME_GRAPHEMES}글자여야 합니다. (invalid spell name)`));
  }
  if (rawName.length > 128 || utf8Encoder.encode(rawName).length > MAX_SPELL_NAME_UTF8_BYTES
    || utf8Encoder.encode(name).length > MAX_SPELL_NAME_UTF8_BYTES) {
    errors.push(error('name_bytes', 'name', '마법 이름의 데이터 크기가 너무 큽니다. (spell name too large)'));
  }
  if (UNSAFE_CONTROL_OR_FORMAT.test(rawName)) {
    errors.push(error('name_characters', 'name', '마법 이름에 숨김 또는 제어 문자를 사용할 수 없습니다.'));
  }
  if (analysis.graphemeCount < 1 || analysis.graphemeCount > MAX_INCANTATION_GRAPHEMES) {
    errors.push(error('incantation_length', 'incantation', `영창은 1~${MAX_INCANTATION_GRAPHEMES}글자여야 합니다. (invalid incantation length)`));
  }
  if (rawIncantation.length > 512
    || utf8Encoder.encode(rawIncantation).length > MAX_INCANTATION_UTF8_BYTES
    || utf8Encoder.encode(incantation).length > MAX_INCANTATION_UTF8_BYTES) {
    errors.push(error('incantation_bytes', 'incantation', '영창문의 데이터 크기가 너무 큽니다. (incantation too large)'));
  }
  if (UNSAFE_CONTROL_OR_FORMAT.test(rawIncantation)) {
    errors.push(error('incantation_characters', 'incantation', '영창문에 숨김 또는 제어 문자를 사용할 수 없습니다.'));
  }
  if (!ELEMENTS.includes(element)) {
    errors.push(error('element', 'element', `속성은 ${ELEMENTS.join(', ')} 중 하나여야 합니다. (invalid element)`));
  }
  if (errors.length > 0) return { ok: false, value: null, errors };

  const stats = deriveSpellStats(analysis);
  const id = normalizeSpellId(raw.id, `${name}|${element}|${incantation}`);
  const presentation = deriveSpellPresentation({ id, name, element, incantation, grade: stats.grade });
  const value = Object.freeze({
    id,
    name,
    element,
    incantation,
    presentation,
    ...analysis,
    ...stats,
  });
  return { ok: true, value, errors: [] };
}

export function validateSpellLoadout(rawLoadout) {
  if (!Array.isArray(rawLoadout)) {
    return { ok: false, value: null, errors: [error('loadout_type', 'spells', '마법 장착 목록이 필요합니다. (spell loadout must be an array)')] };
  }
  if (rawLoadout.length > MAX_EQUIPPED_SPELLS) {
    return { ok: false, value: null, errors: [error('loadout_size', 'spells', `마법은 최대 ${MAX_EQUIPPED_SPELLS}개까지 장착할 수 있습니다. (maximum 5 spells)`)] };
  }

  const values = [];
  const errors = [];
  const seenIds = new Set();
  rawLoadout.forEach((rawSpell, index) => {
    const result = validateSpell(rawSpell);
    if (!result.ok) {
      errors.push(...result.errors.map((entry) => Object.freeze({
        ...entry,
        field: `spells[${index}].${entry.field}`,
      })));
      return;
    }
    if (seenIds.has(result.value.id)) {
      errors.push(error('duplicate_spell', `spells[${index}].id`, '같은 마법을 두 번 장착할 수 없습니다. (duplicate spell)'));
      return;
    }
    seenIds.add(result.value.id);
    values.push(result.value);
  });
  if (errors.length > 0) return { ok: false, value: null, errors };
  return { ok: true, value: Object.freeze(values), errors: [] };
}

export const ROBE_CATALOG = deepFreeze([
  {
    id: 'ember-robe',
    name: '불꽃의 로브',
    color: '#ef5b4f',
    accentColor: '#ffca69',
    pattern: 'ember',
    description: '화염 마법 피해 +18%',
    effects: { element: 'fire', elementalDamageMultiplier: 1.18 },
  },
  {
    id: 'tide-robe',
    name: '파도의 로브',
    color: '#3a83d8',
    accentColor: '#8de4ff',
    pattern: 'wave',
    description: '물 마법 피해 +18%',
    effects: { element: 'water', elementalDamageMultiplier: 1.18 },
  },
  {
    id: 'sage-robe',
    name: '현자의 로브',
    color: '#7d58c2',
    accentColor: '#d8b7ff',
    pattern: 'runes',
    description: '긴 영창일수록 피해 증가(최대 +30%)',
    effects: { longCastDamagePerGrapheme: 0.003, longCastDamageCap: 1.3 },
  },
  {
    id: 'armor-robe',
    name: '갑옷 로브',
    color: '#697686',
    accentColor: '#d9e2ea',
    pattern: 'plates',
    description: '최대 체력 +30',
    effects: { maxHpBonus: 30 },
  },
  {
    id: 'gale-robe',
    name: '돌풍의 로브',
    color: '#36a88a',
    accentColor: '#b4ffe8',
    pattern: 'spiral',
    description: '바람 마법 피해 +18%',
    effects: { element: 'wind', elementalDamageMultiplier: 1.18 },
  },
  {
    id: 'stone-robe',
    name: '거암의 로브',
    color: '#9a704a',
    accentColor: '#f2d39a',
    pattern: 'crag',
    description: '대지 마법 피해 +18%',
    effects: { element: 'earth', elementalDamageMultiplier: 1.18 },
  },
  {
    id: 'storm-robe',
    name: '뇌광의 로브',
    color: '#d0ad35',
    accentColor: '#fff19a',
    pattern: 'bolt',
    description: '번개 마법 피해 +18%',
    effects: { element: 'lightning', elementalDamageMultiplier: 1.18 },
  },
]);

export function getRobeById(robeId) {
  return ROBE_CATALOG.find(({ id }) => id === robeId) ?? null;
}

export function applyRobeToPlayer(player, robeOrId) {
  const robe = typeof robeOrId === 'string' ? getRobeById(robeOrId) : robeOrId;
  if (!robe) return { ...player };
  const bonus = Number(robe.effects?.maxHpBonus) || 0;
  const baseMaxHp = Number.isFinite(player?.maxHp) ? player.maxHp : 100;
  const baseHp = Number.isFinite(player?.hp) ? player.hp : baseMaxHp;
  return {
    ...player,
    robeId: robe.id,
    robeColor: robe.color,
    robePattern: robe.pattern,
    maxHp: baseMaxHp + bonus,
    hp: Math.min(baseHp + bonus, baseMaxHp + bonus),
  };
}

export function applyRobeToSpell(spell, robeOrId) {
  const robe = typeof robeOrId === 'string' ? getRobeById(robeOrId) : robeOrId;
  if (!robe || !spell) return spell ? { ...spell } : spell;
  let multiplier = 1;
  if (robe.effects?.element === spell.element) {
    multiplier *= robe.effects.elementalDamageMultiplier ?? 1;
  }
  if (robe.effects?.longCastDamagePerGrapheme) {
    const length = Number(spell.meaningfulGraphemeCount ?? spell.graphemeCount) || 0;
    multiplier *= Math.min(
      robe.effects.longCastDamageCap ?? 1.3,
      1 + length * robe.effects.longCastDamagePerGrapheme,
    );
  }
  return {
    ...spell,
    robeId: robe.id,
    damage: Math.round((Number(spell.damage) || 0) * multiplier * 100) / 100,
  };
}
