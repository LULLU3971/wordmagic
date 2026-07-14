const PASSWORD_ALGORITHM = 'pbkdf2-sha256';
const PASSWORD_VERSION = 1;
const PASSWORD_SALT_BYTES = 16;
const PASSWORD_DERIVED_KEY_BYTES = 32;
const MIN_PASSWORD_ITERATIONS = 100_000;
const MAX_PASSWORD_ITERATIONS = 2_000_000;

// OWASP's current PBKDF2-HMAC-SHA-256 baseline. The encoded count allows future upgrades.
export const LOBBY_PASSWORD_ITERATIONS = 600_000;

const encoder = new TextEncoder();

function resolveCrypto(cryptoImpl) {
  if (!cryptoImpl?.subtle || typeof cryptoImpl.getRandomValues !== 'function') {
    throw new TypeError('A WebCrypto implementation is required.');
  }
  return cryptoImpl;
}

function normalizePassword(password) {
  if (typeof password !== 'string') throw new TypeError('Password must be a string.');
  return password.normalize('NFC');
}

function bytesToBase64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
    const padding = '='.repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(`${base64}${padding}`);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    return bytesToBase64Url(bytes) === value ? bytes : null;
  } catch {
    return null;
  }
}

function validIterationCount(iterations) {
  return Number.isSafeInteger(iterations)
    && iterations >= MIN_PASSWORD_ITERATIONS
    && iterations <= MAX_PASSWORD_ITERATIONS;
}

async function derivePasswordKey(password, salt, iterations, cryptoImpl) {
  const keyMaterial = await cryptoImpl.subtle.importKey(
    'raw',
    encoder.encode(normalizePassword(password)),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await cryptoImpl.subtle.deriveBits({
    name: 'PBKDF2',
    hash: 'SHA-256',
    salt,
    iterations,
  }, keyMaterial, PASSWORD_DERIVED_KEY_BYTES * 8);
  return new Uint8Array(bits);
}

function parsePasswordVerifier(verifier) {
  if (typeof verifier !== 'string') return null;
  const [algorithm, versionPart, iterationsPart, saltPart, digestPart, ...extra] = verifier.split('$');
  if (extra.length > 0 || algorithm !== PASSWORD_ALGORITHM || versionPart !== `v=${PASSWORD_VERSION}`) {
    return null;
  }
  if (!/^i=[1-9]\d*$/.test(iterationsPart)) return null;
  const iterations = Number(iterationsPart.slice(2));
  if (!validIterationCount(iterations)) return null;
  const salt = base64UrlToBytes(saltPart);
  const digest = base64UrlToBytes(digestPart);
  if (salt?.byteLength !== PASSWORD_SALT_BYTES || digest?.byteLength !== PASSWORD_DERIVED_KEY_BYTES) {
    return null;
  }
  return { iterations, salt, digest };
}

export function constantTimeBytesEqual(left, right) {
  if (!(left instanceof Uint8Array) || !(right instanceof Uint8Array) || left.length !== right.length) {
    return false;
  }
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left[index] ^ right[index];
  }
  return difference === 0;
}

function secureBytesEqual(left, right, cryptoImpl) {
  if (!(left instanceof Uint8Array) || !(right instanceof Uint8Array) || left.length !== right.length) {
    return false;
  }
  const nativeTimingSafeEqual = cryptoImpl?.subtle?.timingSafeEqual;
  if (typeof nativeTimingSafeEqual === 'function') {
    return nativeTimingSafeEqual.call(cryptoImpl.subtle, left, right);
  }
  return constantTimeBytesEqual(left, right);
}

export async function createLobbyPasswordVerifier(password, {
  cryptoImpl = globalThis.crypto,
  iterations = LOBBY_PASSWORD_ITERATIONS,
} = {}) {
  const webCrypto = resolveCrypto(cryptoImpl);
  if (!validIterationCount(iterations)) throw new RangeError('Invalid PBKDF2 iteration count.');
  const salt = new Uint8Array(PASSWORD_SALT_BYTES);
  webCrypto.getRandomValues(salt);
  const digest = await derivePasswordKey(password, salt, iterations, webCrypto);
  return [
    PASSWORD_ALGORITHM,
    `v=${PASSWORD_VERSION}`,
    `i=${iterations}`,
    bytesToBase64Url(salt),
    bytesToBase64Url(digest),
  ].join('$');
}

export async function verifyLobbyPasswordVerifier(password, verifier, {
  cryptoImpl = globalThis.crypto,
} = {}) {
  const parsed = parsePasswordVerifier(verifier);
  if (!parsed) return false;
  const webCrypto = resolveCrypto(cryptoImpl);
  const candidate = await derivePasswordKey(password, parsed.salt, parsed.iterations, webCrypto);
  return secureBytesEqual(candidate, parsed.digest, webCrypto);
}

export function toPublicLobbyRecord(lobby) {
  return {
    id: lobby.id,
    title: lobby.title,
    name: lobby.title,
    hostName: lobby.hostName,
    players: lobby.connectedPlayers,
    maxPlayers: lobby.capacity,
    locked: Boolean(lobby.locked),
    phase: lobby.phase,
    status: lobby.phase === 'preparing' ? 'waiting' : lobby.phase,
    joinable: Boolean(lobby.joinable),
    createdAt: lobby.createdAt,
  };
}
