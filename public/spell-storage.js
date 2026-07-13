export const SPELL_COOKIE_PREFIX = 'typing_spell_';
export const MAX_STORED_SPELLS = 5;
export const MAX_SPELL_COOKIE_HEADER_BYTES = 9000;
const COOKIE_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const utf8Encoder = new TextEncoder();

function assertSpellId(id) {
  if (typeof id !== 'string' || !SAFE_ID.test(id)) {
    throw new TypeError('Invalid spell id');
  }
  return id;
}

function storedShape(spell) {
  if (!spell || typeof spell !== 'object' || Array.isArray(spell)) {
    throw new TypeError('Invalid spell');
  }
  return {
    id: assertSpellId(spell.id),
    name: String(spell.name ?? '').normalize('NFC').trim().slice(0, 24),
    element: String(spell.element ?? '').trim().toLowerCase(),
    incantation: String(spell.incantation ?? '').normalize('NFC').trim().slice(0, 240),
  };
}

export function buildSpellCookie(spell, { secure = false } = {}) {
  const value = storedShape(spell);
  return `${cookiePair(value)}`
    + `; Max-Age=${COOKIE_MAX_AGE_SECONDS}; Path=/; SameSite=Strict`
    + (secure ? '; Secure' : '');
}

function cookiePair(spell) {
  const value = storedShape(spell);
  return `${SPELL_COOKIE_PREFIX}${value.id}=${encodeURIComponent(JSON.stringify(value))}`;
}

export function estimateStoredSpellCookieBytes(spells = []) {
  const pairs = (Array.isArray(spells) ? spells : []).map(cookiePair);
  return utf8Encoder.encode(pairs.join('; ')).length;
}

export function buildSpellDeletionCookie(id, { secure = false } = {}) {
  return `${SPELL_COOKIE_PREFIX}${assertSpellId(id)}=; Max-Age=0; Path=/; SameSite=Strict`
    + (secure ? '; Secure' : '');
}

export function parseStoredSpells(cookieHeader = '') {
  const spells = [];
  for (const part of String(cookieHeader).split(';')) {
    const token = part.trim();
    const separator = token.indexOf('=');
    if (separator < 0) continue;
    const name = token.slice(0, separator);
    if (!name.startsWith(SPELL_COOKIE_PREFIX)) continue;
    try {
      const parsed = JSON.parse(decodeURIComponent(token.slice(separator + 1)));
      const spell = storedShape(parsed);
      if (`${SPELL_COOKIE_PREFIX}${spell.id}` !== name) continue;
      spells.push(spell);
    } catch {
      // Ignore malformed or externally modified cookies.
    }
    if (spells.length >= MAX_STORED_SPELLS) break;
  }
  return spells;
}

export function excessStoredSpellIds(cookieHeader = '') {
  const ids = [];
  for (const part of String(cookieHeader).split(';')) {
    const name = part.trim().split('=', 1)[0];
    if (!name.startsWith(SPELL_COOKIE_PREFIX)) continue;
    const id = name.slice(SPELL_COOKIE_PREFIX.length);
    if (SAFE_ID.test(id) && !ids.includes(id)) ids.push(id);
  }
  return ids.slice(MAX_STORED_SPELLS);
}

export function pruneStoredSpellCookies(documentRef = document) {
  const secure = documentRef.location?.protocol === 'https:';
  const excessIds = excessStoredSpellIds(documentRef.cookie);
  for (const id of excessIds) {
    documentRef.cookie = buildSpellDeletionCookie(id, { secure });
  }
  return excessIds.length;
}

export function loadStoredSpells(documentRef = document) {
  return parseStoredSpells(documentRef.cookie);
}

export function saveStoredSpell(spell, documentRef = document) {
  const current = loadStoredSpells(documentRef);
  const value = storedShape(spell);
  const exists = current.some(({ id }) => id === value.id);
  if (!exists && current.length >= MAX_STORED_SPELLS) {
    throw new Error(`저장 가능한 주문은 최대 ${MAX_STORED_SPELLS}개입니다.`);
  }
  const next = [...current.filter(({ id }) => id !== value.id), value];
  if (estimateStoredSpellCookieBytes(next) > MAX_SPELL_COOKIE_HEADER_BYTES) {
    throw new Error('주문 쿠키의 전체 데이터 크기가 너무 큽니다. 영창을 줄여 주세요.');
  }
  documentRef.cookie = buildSpellCookie(value, {
    secure: documentRef.location?.protocol === 'https:',
  });
  return value;
}

export function deleteStoredSpell(id, documentRef = document) {
  documentRef.cookie = buildSpellDeletionCookie(id, {
    secure: documentRef.location?.protocol === 'https:',
  });
}
