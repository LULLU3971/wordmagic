import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ELEMENTS,
  MAX_EQUIPPED_SPELLS,
  MAX_INCANTATION_GRAPHEMES,
  MAX_SPELL_NAME_GRAPHEMES,
  ROBE_CATALOG,
  SAFE_SPELL_ID_PATTERN,
  SPELL_GRADES,
  SPELL_PRESENTATION_POOLS,
  analyzeIncantation,
  applyRobeToPlayer,
  applyRobeToSpell,
  deriveSpellPresentation,
  deriveSpellStats,
  getRobeById,
  normalizeSpellId,
  validateSpell,
  validateSpellLoadout,
} from '../shared/spell-system.js';

function spell(overrides = {}) {
  return {
    id: 'flame-bolt',
    name: '불꽃 탄환',
    incantation: '붉은 불꽃이여 날아가라',
    element: 'fire',
    ...overrides,
  };
}

test('사용자 마법은 정해진 5개 속성과 5개 등급, 최대 5개 슬롯을 사용한다', () => {
  assert.deepEqual(ELEMENTS, ['fire', 'water', 'wind', 'earth', 'lightning']);
  assert.deepEqual(SPELL_GRADES, ['minor', 'standard', 'advanced', 'grand', 'mythic']);
  assert.equal(MAX_EQUIPPED_SPELLS, 5);
});

test('서버는 이름과 영창을 NFC로 정규화하고 안전한 ID는 보존한다', () => {
  const result = validateSpell(spell({
    id: 'Player_Spell-01',
    name: '  불꽃  ',
    incantation: '  불\r\n나아가라  ',
  }));

  assert.equal(result.ok, true);
  assert.equal(result.value.id, 'Player_Spell-01');
  assert.equal(result.value.name, '불꽃');
  assert.equal(result.value.incantation, '불\n나아가라');
  assert.equal(result.value.graphemeCount, 6);
  assert.equal(Object.isFrozen(result.value), true);
});

test('안전하지 않은 ID는 결정적인 안전 ID로 바꾸고 유효한 ID는 보존한다', () => {
  assert.equal(normalizeSpellId('safe_ID-7', 'seed'), 'safe_ID-7');
  const first = normalizeSpellId('../<script>불꽃', 'same-seed');
  const second = normalizeSpellId('../<script>불꽃', 'same-seed');
  assert.equal(first, second);
  assert.match(first, SAFE_SPELL_ID_PATTERN);
  assert.doesNotMatch(first, /[<>./]/u);
});

test('이름 1~24자, 영창 1~120자, 허용 속성 경계를 검증한다', () => {
  assert.equal(validateSpell(spell({ name: '가'.repeat(MAX_SPELL_NAME_GRAPHEMES) })).ok, true);
  assert.equal(validateSpell(spell({ incantation: '나'.repeat(MAX_INCANTATION_GRAPHEMES) })).ok, true);

  for (const invalid of [
    spell({ name: '' }),
    spell({ name: '가'.repeat(MAX_SPELL_NAME_GRAPHEMES + 1) }),
    spell({ incantation: '' }),
    spell({ incantation: '나'.repeat(MAX_INCANTATION_GRAPHEMES + 1) }),
    spell({ element: 'ice' }),
    null,
  ]) {
    const result = validateSpell(invalid);
    assert.equal(result.ok, false);
    assert.ok(result.errors.length >= 1);
  }
});

test('그래피미로 위장한 거대 결합문자와 제어·방향 문자를 거부한다', () => {
  const combiningBomb = `a${'\u0301'.repeat(12_000)}`;
  const oversized = validateSpell(spell({ incantation: combiningBomb }));
  assert.equal(oversized.ok, false);
  assert.ok(oversized.errors.some(({ code }) => code === 'incantation_bytes'));

  const bidiName = validateSpell(spell({ name: `안전\u202E위장` }));
  assert.equal(bidiName.ok, false);
  assert.ok(bidiName.errors.some(({ code }) => code === 'name_characters'));
});

test('클라이언트가 위조한 등급, 피해, 마나, 시각, 속도는 무시하고 서버가 다시 계산한다', () => {
  const raw = spell({
    grade: 'mythic',
    damage: 99999,
    manaCost: 0,
    visualScale: 99,
    projectileSpeed: 99999,
    presentation: 'plain-client-circle',
  });
  const result = validateSpell(raw);

  assert.equal(result.ok, true);
  assert.notEqual(result.value.damage, raw.damage);
  assert.notEqual(result.value.manaCost, raw.manaCost);
  assert.notEqual(result.value.visualScale, raw.visualScale);
  assert.notEqual(result.value.projectileSpeed, raw.projectileSpeed);
  assert.notEqual(result.value.presentation, raw.presentation);
  assert.equal(result.value.grade, deriveSpellStats(result.value.incantation).grade);
});

test('spell presentation is deterministic, grade-aware, and covers major spectacle families', () => {
  const presentations = new Set();
  for (const grade of SPELL_GRADES) {
    for (const element of ELEMENTS) {
      const candidate = {
        id: `${grade}-${element}`,
        name: `${grade} ${element}`,
        incantation: `${element} ${grade}`,
        element,
        grade,
      };
      const first = deriveSpellPresentation(candidate);
      const second = deriveSpellPresentation({ ...candidate });
      assert.equal(first, second);
      assert.ok(SPELL_PRESENTATION_POOLS[grade][element].includes(first));
      presentations.add(first);
    }
  }

  assert.ok(presentations.size >= 18);
  assert.equal(
    deriveSpellPresentation({ id: 'ray', element: 'lightning', grade: 'advanced' }),
    'sky-laser',
  );
  assert.equal(
    deriveSpellPresentation({ id: 'spike', element: 'earth', grade: 'advanced' }),
    'ground-spikes',
  );
  assert.equal(Object.isFrozen(SPELL_PRESENTATION_POOLS), true);
});

test('길이와 다양성은 등급을 올리고 의미 없는 반복은 크게 감점한다', () => {
  const variedText = '별빛과 폭풍과 대지의 숨결이 모여 세계의 경계에 찬란한 번개의 심판을 새기고 끝없는 하늘을 가르며 지금 이곳에 강림하라';
  const varied = analyzeIncantation(variedText);
  const repeated = analyzeIncantation('불'.repeat(100));

  assert.equal(deriveSpellStats('불').grade, 'minor');
  assert.equal(deriveSpellStats(varied).grade, 'mythic');
  assert.ok(repeated.repetitionPenalty > varied.repetitionPenalty);
  assert.ok(repeated.complexityScore < varied.complexityScore);
  assert.equal(deriveSpellStats(repeated).grade, 'minor');

  const boundaries = [0, 12, 28, 52, 85].map((complexityScore) => (
    deriveSpellStats({ complexityScore })
  ));
  assert.deepEqual(boundaries.map(({ grade }) => grade), SPELL_GRADES);
  assert.deepEqual(
    boundaries.map(({ damage }) => damage),
    boundaries.map(({ damage }) => damage).sort((a, b) => a - b),
  );
  assert.deepEqual(
    boundaries.map(({ visualScale }) => visualScale),
    boundaries.map(({ visualScale }) => visualScale).sort((a, b) => a - b),
  );
});

test('장착 목록은 최대 5개를 각각 재검증하고 중복 ID를 막는다', () => {
  const five = Array.from({ length: 5 }, (_, index) => spell({
    id: 'spell-' + index,
    name: '마법 ' + index,
  }));
  const valid = validateSpellLoadout(five);
  assert.equal(valid.ok, true);
  assert.equal(valid.value.length, 5);
  assert.equal(Object.isFrozen(valid.value), true);

  assert.equal(validateSpellLoadout([...five, spell({ id: 'sixth' })]).ok, false);
  assert.equal(validateSpellLoadout([spell(), spell()]).ok, false);
  assert.equal(validateSpellLoadout([spell({ element: 'void' })]).ok, false);
  assert.equal(validateSpellLoadout({}).ok, false);
});

test('로브 색, 무늬, 효과는 불변이며 속성, 긴 영창, 체력 효과를 원본 훼손 없이 적용한다', () => {
  assert.ok(ROBE_CATALOG.length >= 4);
  assert.ok(ROBE_CATALOG.every(({ id, color, pattern, effects }) => id && color && pattern && effects));
  for (const element of ELEMENTS) {
    assert.ok(
      ROBE_CATALOG.some(({ effects }) => effects.element === element),
      `${element} 속성 강화 로브가 필요합니다.`,
    );
  }
  assert.equal(Object.isFrozen(ROBE_CATALOG), true);
  assert.equal(Object.isFrozen(ROBE_CATALOG[0].effects), true);
  assert.equal(getRobeById('missing'), null);

  const baseSpell = validateSpell(spell()).value;
  const fireBoosted = applyRobeToSpell(baseSpell, 'ember-robe');
  const waterUnboosted = applyRobeToSpell(baseSpell, 'tide-robe');
  const sageBoosted = applyRobeToSpell(baseSpell, 'sage-robe');
  assert.ok(fireBoosted.damage > baseSpell.damage);
  assert.equal(waterUnboosted.damage, baseSpell.damage);
  assert.ok(sageBoosted.damage > baseSpell.damage);
  assert.equal(baseSpell.robeId, undefined);

  const player = { id: 'p1', hp: 100, maxHp: 100 };
  const armored = applyRobeToPlayer(player, 'armor-robe');
  assert.equal(armored.maxHp, 130);
  assert.equal(armored.hp, 130);
  assert.equal(player.maxHp, 100);
});
