export const MAX_PERKS = 3;

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

const STUDENT_CHARACTERS = [
  {
    id: 'computer-club',
    name: '컴퓨터부 학생',
    ability: '코드 수정',
    description: '전자 장비 미션을 빠르게 처리한다.',
    modifiers: { missionSpeedMultiplier: 1.08, electronicsMissionSpeedMultiplier: 1.12 },
  },
  {
    id: 'broadcast-club',
    name: '방송부 학생',
    ability: '방송 장비 숙련',
    description: '달리기와 행동으로 발생하는 소음 범위가 줄어든다.',
    modifiers: { noiseRadiusMultiplier: 0.82 },
  },
  {
    id: 'athletics-club',
    name: '운동부 학생',
    ability: '전력 질주',
    description: '추격 중 이동과 피격 후 도주에 강하다.',
    modifiers: { moveSpeedMultiplier: 1.05, postHitBoostMultiplier: 1.08 },
  },
  {
    id: 'science-club',
    name: '과학부 학생',
    ability: '임시 장치 제작',
    description: '아이템 사용과 제작을 빠르게 수행한다.',
    modifiers: { itemUseSpeedMultiplier: 1.12 },
  },
  {
    id: 'art-club',
    name: '미술부 학생',
    ability: '위장',
    description: '숨은 상태에서 눈에 띄는 정도가 감소한다.',
    modifiers: { stealthVisibilityMultiplier: 0.9 },
  },
  {
    id: 'band-club',
    name: '밴드부 학생',
    ability: '팀 리듬',
    description: '구출 속도가 빨라지고 피격 후 도주 가속이 더 오래 유지된다.',
    modifiers: { rescueSpeedMultiplier: 1.12, postHitBoostDurationMultiplier: 1.08 },
  },
];

const TEACHER_CHARACTERS = [
  {
    id: 'math-teacher',
    name: '수학 선생님',
    ability: '소리 계산',
    description: '학생이 낸 소음을 더 먼 거리에서 감지한다.',
    modifiers: { hearingRangeMultiplier: 1.12 },
  },
  {
    id: 'korean-teacher',
    name: '국어 선생님',
    ability: '생활지도 방송',
    description: '압박 범위가 넓고 그 안의 부상 학생은 미션 진행이 느려진다.',
    modifiers: { pressureRadiusMultiplier: 1.08, injuredMissionMultiplier: 0.95 },
  },
  {
    id: 'science-teacher',
    name: '과학 선생님',
    ability: '정밀 관찰',
    description: '전방 시야 거리가 증가한다.',
    modifiers: { visionRangeMultiplier: 1.1 },
  },
  {
    id: 'pe-teacher',
    name: '체육 선생님',
    ability: '전력 추격',
    description: '빠른 이동으로 추격 거리를 좁힌다.',
    modifiers: { moveSpeedMultiplier: 1.05 },
  },
  {
    id: 'music-teacher',
    name: '음악 선생님',
    ability: '청음',
    description: '학생이 낸 작은 소리를 더 멀리서 감지한다.',
    modifiers: { hearingRangeMultiplier: 1.15 },
  },
  {
    id: 'information-teacher',
    name: '정보 선생님',
    ability: '시스템 압박',
    description: '더 넓은 범위에서 부상 학생의 미션 진행을 느리게 한다.',
    modifiers: { pressureRadiusMultiplier: 1.08, injuredMissionMultiplier: 0.94 },
  },
];

const STUDENT_ITEMS = [
  {
    id: 'first-aid-pouch',
    name: '양호실 구급가방',
    description: '두 번 사용할 수 있고 치료 속도가 증가한다.',
    modifiers: { healSpeedMultiplier: 1.3, itemCharges: 2 },
  },
  {
    id: 'sports-drink',
    name: '스포츠 음료',
    description: '사용 후 잠시 이동 속도가 증가한다.',
    modifiers: { itemHasteMultiplier: 1.12, itemHasteSeconds: 4, itemCharges: 1 },
  },
  {
    id: 'pressure-bandage',
    name: '압박 붕대',
    description: '경기당 한 번 쓰러진 상태에서 스스로 일어날 수 있다.',
    modifiers: { selfReviveCharges: 1, itemCharges: 1 },
  },
  {
    id: 'indoor-slippers',
    name: '실내화',
    description: '달릴 때 발생하는 소음 범위를 줄인다.',
    modifiers: { noiseRadiusMultiplier: 0.75, itemCharges: 1 },
  },
];

const STUDENT_PERKS = [
  {
    id: 'line-of-sight-alert',
    name: '감시선 감지',
    description: '선생님의 시야 안에 들어가면 경고를 받는다.',
    modifiers: { lineOfSightAlert: true },
  },
  {
    id: 'first-aid',
    name: '응급처치',
    description: '치료와 부축 속도가 증가한다.',
    modifiers: { healSpeedMultiplier: 1.18, reviveSpeedMultiplier: 1.15 },
  },
  {
    id: 'grit',
    name: '악으로 버티기',
    description: '경기당 한 번 보호 효과로 쓰러짐을 버틴다.',
    modifiers: { enduranceCharges: 1 },
  },
  {
    id: 'friend-first',
    name: '친구 먼저',
    description: '의자 구출과 쓰러진 친구 부축이 빨라진다.',
    modifiers: { rescueSpeedMultiplier: 1.25, reviveSpeedMultiplier: 1.15 },
  },
  {
    id: 'last-homeroom',
    name: '마지막 종례',
    description: '피격 후 도주 가속이 더 오래 유지된다.',
    modifiers: { postHitBoostDurationMultiplier: 1.2 },
  },
  {
    id: 'night-adaptation',
    name: '야간 적응',
    description: '캐릭터 주변의 근거리 시야가 넓어진다.',
    modifiers: { nearVisionMultiplier: 1.12 },
  },
  {
    id: 'quiet-footsteps',
    name: '조용한 발걸음',
    description: '걷기와 달리기 소음 범위가 감소한다.',
    modifiers: { noiseRadiusMultiplier: 0.8 },
  },
];

const TEACHER_PERKS = [
  {
    id: 'eagle-eye',
    name: '매의 눈',
    description: '전방 부채꼴 시야가 길어진다.',
    modifiers: { visionRangeMultiplier: 1.12 },
  },
  {
    id: 'strict-discipline',
    name: '엄격한 생활지도',
    description: '공격 후 회복 시간이 감소한다.',
    modifiers: { attackRecoveryMultiplier: 0.9 },
  },
  {
    id: 'corridor-patrol',
    name: '복도 순찰',
    description: '복도에서 이동 속도가 증가한다.',
    modifiers: { corridorSpeedMultiplier: 1.1 },
  },
  {
    id: 'sensitive-ears',
    name: '예민한 귀',
    description: '학생 소음을 더 멀리서 감지한다.',
    modifiers: { hearingRangeMultiplier: 1.15 },
  },
  {
    id: 'instant-conference',
    name: '즉시 면담',
    description: '쓰러진 학생의 압송 준비가 빨라진다.',
    modifiers: { escortSpeedMultiplier: 1.2 },
  },
  {
    id: 'strict-atmosphere',
    name: '엄격한 분위기',
    description: '근처 부상 학생의 미션 속도를 낮춘다.',
    modifiers: { injuredMissionMultiplier: 0.9 },
  },
];

export const LOADOUT_CATALOG = deepFreeze({
  student: {
    role: 'student',
    characters: STUDENT_CHARACTERS,
    items: STUDENT_ITEMS,
    perks: STUDENT_PERKS,
    maxPerks: MAX_PERKS,
  },
  teacher: {
    role: 'teacher',
    characters: TEACHER_CHARACTERS,
    items: [],
    perks: TEACHER_PERKS,
    maxPerks: MAX_PERKS,
  },
});

const ALLOWED_FIELDS = new Set(['role', 'characterId', 'itemId', 'perkIds']);

function catalogHas(entries, id) {
  return entries.some((entry) => entry.id === id);
}

function error(code, field, message) {
  return { code, field, message };
}

export function getCatalogForRole(role) {
  return LOADOUT_CATALOG[role] ?? null;
}

export function validateLoadout(selectionOrRole, maybeSelection) {
  const selection = typeof selectionOrRole === 'string'
    ? { ...(maybeSelection || {}), role: selectionOrRole }
    : selectionOrRole;
  const errors = [];

  if (!selection || typeof selection !== 'object' || Array.isArray(selection)) {
    return {
      ok: false,
      errors: [error('invalid-shape', 'loadout', '장비 구성은 객체여야 합니다.')],
      value: null,
    };
  }

  for (const field of Object.keys(selection)) {
    if (!ALLOWED_FIELDS.has(field)) {
      errors.push(error('unexpected-field', field, `허용되지 않은 필드입니다: ${field}`));
    }
  }

  const catalog = getCatalogForRole(selection.role);
  if (!catalog) {
    errors.push(error('invalid-role', 'role', '알 수 없는 역할입니다.'));
  }

  if (catalog && !catalogHas(catalog.characters, selection.characterId)) {
    errors.push(error('invalid-character', 'characterId', '역할에 맞지 않는 캐릭터입니다.'));
  }

  if (catalog?.role === 'student' && !catalogHas(catalog.items, selection.itemId)) {
    errors.push(error('invalid-item', 'itemId', '학생 아이템을 하나 선택해야 합니다.'));
  }
  if (catalog?.role === 'teacher' && selection.itemId != null) {
    errors.push(error('invalid-item', 'itemId', '선생님은 학생 아이템을 장착할 수 없습니다.'));
  }

  if (!Array.isArray(selection.perkIds)) {
    errors.push(error('invalid-perks', 'perkIds', '퍽 목록은 배열이어야 합니다.'));
  } else if (catalog) {
    if (selection.perkIds.length > MAX_PERKS) {
      errors.push(error('too-many-perks', 'perkIds', `퍽은 최대 ${MAX_PERKS}개까지 장착할 수 있습니다.`));
    }
    if (new Set(selection.perkIds).size !== selection.perkIds.length) {
      errors.push(error('duplicate-perk', 'perkIds', '같은 퍽을 중복 장착할 수 없습니다.'));
    }
    for (const perkId of selection.perkIds) {
      if (typeof perkId !== 'string' || !catalogHas(catalog.perks, perkId)) {
        errors.push(error('invalid-perk', 'perkIds', `역할에 맞지 않는 퍽입니다: ${perkId}`));
      }
    }
  }

  if (errors.length > 0) return { ok: false, errors, value: null };
  return {
    ok: true,
    errors: [],
    value: Object.freeze({
      role: catalog.role,
      characterId: selection.characterId,
      itemId: catalog.role === 'student' ? selection.itemId : null,
      perkIds: Object.freeze([...selection.perkIds]),
    }),
  };
}

const BASE_MODIFIERS = deepFreeze({
  moveSpeedMultiplier: 1,
  missionSpeedMultiplier: 1,
  electronicsMissionSpeedMultiplier: 1,
  healSpeedMultiplier: 1,
  reviveSpeedMultiplier: 1,
  rescueSpeedMultiplier: 1,
  itemUseSpeedMultiplier: 1,
  noiseRadiusMultiplier: 1,
  postHitBoostMultiplier: 1,
  postHitBoostDurationMultiplier: 1,
  nearVisionMultiplier: 1,
  stealthVisibilityMultiplier: 1,
  pressureRadiusMultiplier: 1,
  hearingRangeMultiplier: 1,
  visionRangeMultiplier: 1,
  attackRecoveryMultiplier: 1,
  corridorSpeedMultiplier: 1,
  escortSpeedMultiplier: 1,
  injuredMissionMultiplier: 1,
  itemHasteMultiplier: 1,
  itemHasteSeconds: 0,
  itemCharges: 0,
  selfReviveCharges: 0,
  enduranceCharges: 0,
  lineOfSightAlert: false,
});

const MODIFIER_LIMITS = deepFreeze({
  moveSpeedMultiplier: [0.75, 1.15],
  missionSpeedMultiplier: [0.75, 1.4],
  electronicsMissionSpeedMultiplier: [0.75, 1.4],
  healSpeedMultiplier: [1, 1.5],
  reviveSpeedMultiplier: [1, 1.4],
  rescueSpeedMultiplier: [1, 1.4],
  itemUseSpeedMultiplier: [1, 1.4],
  noiseRadiusMultiplier: [0.55, 1],
  postHitBoostMultiplier: [1, 1.35],
  postHitBoostDurationMultiplier: [1, 1.35],
  nearVisionMultiplier: [1, 1.2],
  stealthVisibilityMultiplier: [0.75, 1],
  pressureRadiusMultiplier: [1, 1.25],
  hearingRangeMultiplier: [1, 1.25],
  visionRangeMultiplier: [1, 1.2],
  attackRecoveryMultiplier: [0.8, 1],
  corridorSpeedMultiplier: [1, 1.15],
  escortSpeedMultiplier: [1, 1.25],
  injuredMissionMultiplier: [0.8, 1],
  itemHasteMultiplier: [1, 1.15],
  itemHasteSeconds: [0, 6],
  itemCharges: [0, 3],
  selfReviveCharges: [0, 1],
  enduranceCharges: [0, 1],
});

function combineModifier(current, incoming) {
  if (typeof incoming === 'boolean') return Boolean(current || incoming);
  if (typeof incoming !== 'number' || !Number.isFinite(incoming)) return current;
  if (current === 0) return incoming;
  return current * incoming;
}

function findEntry(entries, id) {
  return entries.find((entry) => entry.id === id);
}

export function compileModifiers(selection) {
  const validation = validateLoadout(selection);
  if (!validation.ok) {
    const codes = validation.errors.map(({ code }) => code).join(', ');
    throw new TypeError(`Invalid loadout: ${codes}`);
  }

  const { value } = validation;
  const catalog = getCatalogForRole(value.role);
  const sources = [findEntry(catalog.characters, value.characterId)];
  if (value.itemId) sources.push(findEntry(catalog.items, value.itemId));
  for (const perkId of value.perkIds) sources.push(findEntry(catalog.perks, perkId));

  const modifiers = { ...BASE_MODIFIERS };
  for (const source of sources) {
    for (const [key, incoming] of Object.entries(source?.modifiers || {})) {
      if (!(key in modifiers)) continue;
      modifiers[key] = combineModifier(modifiers[key], incoming);
    }
  }

  for (const [key, [minimum, maximum]] of Object.entries(MODIFIER_LIMITS)) {
    modifiers[key] = Math.min(maximum, Math.max(minimum, modifiers[key]));
  }
  return Object.freeze(modifiers);
}

export function defaultLoadoutForRole(role) {
  const catalog = getCatalogForRole(role);
  if (!catalog) throw new TypeError(`Unknown role: ${role}`);
  return Object.freeze({
    role,
    characterId: catalog.characters[0].id,
    itemId: role === 'student' ? catalog.items[0].id : null,
    perkIds: Object.freeze(catalog.perks.slice(0, MAX_PERKS).map(({ id }) => id)),
  });
}

export function createBotLoadout(role, slot = 0) {
  const catalog = getCatalogForRole(role);
  if (!catalog) throw new TypeError(`Unknown role: ${role}`);
  const index = Number.isInteger(slot) && slot >= 0 ? slot : 0;
  const perkIds = Array.from({ length: MAX_PERKS }, (_, offset) => (
    catalog.perks[(index + offset) % catalog.perks.length].id
  ));
  return Object.freeze({
    role,
    characterId: catalog.characters[index % catalog.characters.length].id,
    itemId: role === 'student' ? catalog.items[index % catalog.items.length].id : null,
    perkIds: Object.freeze(perkIds),
  });
}
