import test from 'node:test';
import assert from 'node:assert/strict';

import {
  LOADOUT_CATALOG,
  getCatalogForRole,
  validateLoadout,
  compileModifiers,
  defaultLoadoutForRole,
  createBotLoadout,
} from '../shared/loadouts.js';

const CHARACTER_RUNTIME_MODIFIERS = new Set([
  'missionSpeedMultiplier',
  'electronicsMissionSpeedMultiplier',
  'noiseRadiusMultiplier',
  'moveSpeedMultiplier',
  'postHitBoostMultiplier',
  'postHitBoostDurationMultiplier',
  'itemUseSpeedMultiplier',
  'stealthVisibilityMultiplier',
  'rescueSpeedMultiplier',
  'hearingRangeMultiplier',
  'pressureRadiusMultiplier',
  'injuredMissionMultiplier',
  'visionRangeMultiplier',
]);

test('학생 동아리 6종과 교사 과목 6종 및 양측 퍽 카탈로그를 제공한다', () => {
  assert.equal(LOADOUT_CATALOG.student.characters.length, 6);
  assert.equal(LOADOUT_CATALOG.teacher.characters.length, 6);
  assert.equal(LOADOUT_CATALOG.student.items.length, 4);
  assert.ok(LOADOUT_CATALOG.student.perks.length >= 7);
  assert.ok(LOADOUT_CATALOG.teacher.perks.length >= 6);
  assert.equal(getCatalogForRole('student').role, 'student');
  assert.equal(getCatalogForRole('teacher').role, 'teacher');
});

test('모든 캐릭터 패시브는 런타임이 적용하는 수정치만 사용한다', () => {
  for (const role of ['student', 'teacher']) {
    for (const character of LOADOUT_CATALOG[role].characters) {
      const modifierKeys = Object.keys(character.modifiers);
      assert.ok(modifierKeys.length > 0, `${character.id} has no passive modifier`);
      for (const key of modifierKeys) {
        assert.ok(
          CHARACTER_RUNTIME_MODIFIERS.has(key),
          `${character.id} uses an unapplied modifier: ${key}`,
        );
      }
    }
  }
});

test('정상적인 학생 및 선생님 장비 구성을 검증하고 정규화한다', () => {
  const student = validateLoadout({
    role: 'student',
    characterId: 'computer-club',
    itemId: 'first-aid-pouch',
    perkIds: ['line-of-sight-alert', 'first-aid', 'friend-first'],
  });
  const teacher = validateLoadout({
    role: 'teacher',
    characterId: 'math-teacher',
    itemId: null,
    perkIds: ['eagle-eye'],
  });

  assert.equal(student.ok, true);
  assert.deepEqual(student.value.perkIds, [
    'line-of-sight-alert',
    'first-aid',
    'friend-first',
  ]);
  assert.equal(teacher.ok, true);
});

test('역할 불일치, 알 수 없는 ID, 중복 퍽과 3개 초과 장착을 거부한다', () => {
  const wrongRole = validateLoadout({
    role: 'student',
    characterId: 'math-teacher',
    itemId: 'first-aid-pouch',
    perkIds: [],
  });
  const unknown = validateLoadout({
    role: 'student',
    characterId: 'computer-club',
    itemId: 'admin-item',
    perkIds: [],
  });
  const duplicate = validateLoadout({
    role: 'student',
    characterId: 'computer-club',
    itemId: 'first-aid-pouch',
    perkIds: ['first-aid', 'first-aid'],
  });
  const tooMany = validateLoadout({
    role: 'teacher',
    characterId: 'math-teacher',
    itemId: null,
    perkIds: ['eagle-eye', 'strict-discipline', 'corridor-patrol', 'sensitive-ears'],
  });

  assert.equal(wrongRole.ok, false);
  assert.equal(unknown.ok, false);
  assert.equal(duplicate.ok, false);
  assert.equal(tooMany.ok, false);
});

test('클라이언트가 보낸 조작 수치와 예상하지 못한 필드를 거부한다', () => {
  const result = validateLoadout({
    role: 'student',
    characterId: 'athletics-club',
    itemId: 'sports-drink',
    perkIds: ['grit'],
    speedMultiplier: 99,
    modifiers: { speedMultiplier: 99 },
  });

  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.code === 'unexpected-field'));
});

test('서버가 카탈로그 값만 합산하고 안전 범위로 제한한 수정치를 만든다', () => {
  const modifiers = compileModifiers({
    role: 'student',
    characterId: 'athletics-club',
    itemId: 'sports-drink',
    perkIds: ['grit', 'last-homeroom', 'quiet-footsteps'],
  });

  assert.ok(modifiers.moveSpeedMultiplier <= 1.15);
  assert.ok(modifiers.postHitBoostMultiplier <= 1.35);
  assert.ok(modifiers.postHitBoostDurationMultiplier <= 1.35);
  assert.ok(modifiers.noiseRadiusMultiplier >= 0.55);
  assert.equal(modifiers.enduranceCharges, 1);
});

test('역할별 기본 장비와 봇 장비는 항상 검증을 통과한다', () => {
  for (const role of ['student', 'teacher']) {
    assert.equal(validateLoadout(defaultLoadoutForRole(role)).ok, true);
    for (let index = 0; index < 8; index += 1) {
      assert.equal(validateLoadout(createBotLoadout(role, index)).ok, true);
    }
  }
});

test('검증되지 않은 장비로 수정치를 만들 수 없다', () => {
  assert.throws(
    () => compileModifiers({
      role: 'teacher',
      characterId: 'pe-teacher',
      itemId: null,
      perkIds: ['one-hit-down'],
    }),
    /Invalid loadout/,
  );
});
