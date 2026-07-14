import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';

import {
  LOBBY_PASSWORD_ITERATIONS,
  constantTimeBytesEqual,
  createLobbyPasswordVerifier,
  toPublicLobbyRecord,
  verifyLobbyPasswordVerifier,
} from '../worker/lobby-security.js';

test('Cloudflare lobby passwords use a versioned, salted PBKDF2 verifier', async () => {
  const password = '별빛-결투-암호';
  const verifier = await createLobbyPasswordVerifier(password, { cryptoImpl: webcrypto });
  const secondVerifier = await createLobbyPasswordVerifier(password, { cryptoImpl: webcrypto });

  assert.match(
    verifier,
    new RegExp(`^pbkdf2-sha256\\$v=1\\$i=${LOBBY_PASSWORD_ITERATIONS}\\$[A-Za-z0-9_-]+\\$[A-Za-z0-9_-]+$`),
  );
  assert.equal(verifier.includes(password), false);
  assert.notEqual(secondVerifier, verifier, 'each verifier must use a fresh random salt');
  assert.equal(
    await verifyLobbyPasswordVerifier(password, verifier, { cryptoImpl: webcrypto }),
    true,
  );
  assert.equal(
    await verifyLobbyPasswordVerifier('wrong-password', verifier, { cryptoImpl: webcrypto }),
    false,
  );
});

test('Cloudflare lobby password verification rejects malformed and tampered records', async () => {
  const verifier = await createLobbyPasswordVerifier('correct horse', { cryptoImpl: webcrypto });
  const parts = verifier.split('$');
  const digest = parts.at(-1);
  parts[parts.length - 1] = `${digest.slice(0, -1)}${digest.endsWith('A') ? 'B' : 'A'}`;

  assert.equal(
    await verifyLobbyPasswordVerifier('correct horse', parts.join('$'), { cryptoImpl: webcrypto }),
    false,
  );
  for (const malformed of [
    '',
    `sha256$v=1$i=${LOBBY_PASSWORD_ITERATIONS}$c2FsdA$ZGlnZXN0`,
    verifier.replace('$v=1$', '$v=2$'),
    verifier.replace(`$i=${LOBBY_PASSWORD_ITERATIONS}$`, '$i=1$'),
    `${verifier}$unexpected`,
  ]) {
    assert.equal(
      await verifyLobbyPasswordVerifier('correct horse', malformed, { cryptoImpl: webcrypto }),
      false,
    );
  }
});

test('Cloudflare lobby password comparison checks every fixed-length byte', () => {
  assert.equal(
    constantTimeBytesEqual(new Uint8Array([1, 2, 3, 4]), new Uint8Array([1, 2, 3, 4])),
    true,
  );
  assert.equal(
    constantTimeBytesEqual(new Uint8Array([1, 2, 3, 4]), new Uint8Array([9, 2, 3, 4])),
    false,
  );
  assert.equal(
    constantTimeBytesEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3, 4])),
    false,
  );
});

test('Cloudflare lobby password helpers reject unsafe configuration', async () => {
  await assert.rejects(
    createLobbyPasswordVerifier('password', { cryptoImpl: null }),
    /WebCrypto implementation/,
  );
  await assert.rejects(
    createLobbyPasswordVerifier('password', { cryptoImpl: webcrypto, iterations: 99_999 }),
    /iteration count/,
  );
  await assert.rejects(
    createLobbyPasswordVerifier(1234, { cryptoImpl: webcrypto }),
    /Password must be a string/,
  );
  assert.equal(constantTimeBytesEqual('not-bytes', new Uint8Array()), false);
});

test('Cloudflare lobby directory returns only the Node-compatible public projection', () => {
  const publicLobby = toPublicLobbyRecord({
    id: 'ABC123',
    title: '달빛 결투장',
    hostName: '루나',
    playerCount: 2,
    connectedPlayers: 1,
    capacity: 2,
    locked: true,
    phase: 'preparing',
    joinable: true,
    createdAt: 12345,
    updatedAt: 99999,
    passwordVerifier: 'must-never-leak',
    internalNote: 'must-never-leak',
  });

  assert.deepEqual(publicLobby, {
    id: 'ABC123',
    title: '달빛 결투장',
    name: '달빛 결투장',
    hostName: '루나',
    players: 1,
    maxPlayers: 2,
    locked: true,
    phase: 'preparing',
    status: 'waiting',
    joinable: true,
    createdAt: 12345,
  });
  assert.equal('playerCount' in publicLobby, false);
  assert.equal('connectedPlayers' in publicLobby, false);
  assert.equal('capacity' in publicLobby, false);
  assert.equal('updatedAt' in publicLobby, false);
  assert.equal('passwordVerifier' in publicLobby, false);
  assert.equal('internalNote' in publicLobby, false);
});
