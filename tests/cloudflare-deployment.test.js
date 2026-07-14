import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { toPublicLobbyRecord } from '../worker/lobby-record.js';

const projectFile = (path) => new URL(`../${path}`, import.meta.url);

function stripJsonComments(source) {
  let result = '';
  let inString = false;
  let escaped = false;

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    const next = source[index + 1];

    if (inString) {
      result += character;
      if (escaped) {
        escaped = false;
      } else if (character === '\\') {
        escaped = true;
      } else if (character === '"') {
        inString = false;
      }
      continue;
    }

    if (character === '"') {
      inString = true;
      result += character;
      continue;
    }

    if (character === '/' && next === '/') {
      while (index < source.length && source[index] !== '\n') index += 1;
      result += '\n';
      continue;
    }

    if (character === '/' && next === '*') {
      index += 2;
      while (index < source.length && !(source[index] === '*' && source[index + 1] === '/')) {
        index += 1;
      }
      index += 1;
      continue;
    }

    result += character;
  }

  return result;
}

async function readJsonc(path) {
  const source = await readFile(projectFile(path), 'utf8');
  const withoutComments = stripJsonComments(source);
  const withoutTrailingCommas = withoutComments.replace(/,\s*([}\]])/g, '$1');
  return JSON.parse(withoutTrailingCommas);
}

test('Wrangler 설정은 무료 플랜용 Worker, 정적 자산, SQLite Durable Object를 연결한다', async () => {
  const config = await readJsonc('wrangler.jsonc');

  assert.equal(config.main, 'worker/index.js');
  assert.match(config.name, /^[a-z0-9][a-z0-9-]*$/);
  assert.match(config.compatibility_date, /^\d{4}-\d{2}-\d{2}$/);

  assert.equal(config.assets?.directory, './dist');
  assert.equal(config.assets?.binding, 'ASSETS');
  assert.deepEqual(config.assets?.run_worker_first, ['/api/*']);

  const roomBinding = config.durable_objects?.bindings?.find(({ name }) => name === 'ROOMS');
  assert.ok(roomBinding, 'ROOMS Durable Object binding이 필요합니다.');
  assert.equal(roomBinding.class_name, 'DuelRoom');

  const lobbyBinding = config.durable_objects?.bindings?.find(({ name }) => name === 'LOBBIES');
  assert.ok(lobbyBinding, 'LOBBIES Durable Object binding이 필요합니다.');
  assert.equal(lobbyBinding.class_name, 'LobbyDirectory');

  const sqliteMigration = config.migrations?.find(({ new_sqlite_classes: classes }) => (
    classes?.includes('DuelRoom')
  ));
  assert.ok(sqliteMigration, '무료 플랜은 DuelRoom을 new_sqlite_classes로 등록해야 합니다.');
  assert.equal(sqliteMigration.tag, 'v1');

  const lobbyMigration = config.migrations?.find(({ new_sqlite_classes: classes }) => (
    classes?.includes('LobbyDirectory')
  ));
  assert.ok(lobbyMigration, '무료 플랜은 LobbyDirectory를 SQLite Durable Object로 등록해야 합니다.');
  assert.equal(lobbyMigration.tag, 'v2');
  assert.equal(
    config.migrations?.some(({ new_classes: classes }) => classes?.includes('DuelRoom')),
    false,
    'Workers Free 플랜에서 DuelRoom을 KV 기반 new_classes로 등록하면 안 됩니다.',
  );
});

test('Cloudflare 진입점과 브라우저 원본 파일이 배포 구조에 존재한다', async () => {
  const [workerSource, packageSource, ...publicSources] = await Promise.all([
    readFile(projectFile('worker/index.js'), 'utf8'),
    readFile(projectFile('package.json'), 'utf8'),
    readFile(projectFile('public/index.html'), 'utf8'),
    readFile(projectFile('public/main.js'), 'utf8'),
    readFile(projectFile('public/renderer.js'), 'utf8'),
    readFile(projectFile('public/styles.css'), 'utf8'),
  ]);
  const packageJson = JSON.parse(packageSource);

  assert.match(workerSource, /export\s+class\s+DuelRoom\b/);
  assert.match(workerSource, /export\s+class\s+LobbyDirectory\b/);
  assert.match(workerSource, /export\s+default\s+/);
  assert.equal(typeof packageJson.scripts?.['build:cloudflare'], 'string');
  assert.ok(packageJson.scripts['build:cloudflare'].trim());

  for (const source of publicSources) {
    assert.ok(source.length > 0, '배포할 public 원본 파일이 비어 있으면 안 됩니다.');
  }
});

test('Cloudflare lobby API lists open rooms and resets finished duels for rematches', async () => {
  const workerSource = await readFile(projectFile('worker/index.js'), 'utf8');

  assert.match(workerSource, /url\.pathname === '\/api\/lobbies'/);
  assert.match(workerSource, /\.map\(toPublicLobbyRecord\)/);
  assert.match(workerSource, /RETURN_TO_LOBBY_DELAY_MS/);
  assert.match(workerSource, /const RETURN_TO_LOBBY_DELAY_MS = 5000/);
  assert.match(workerSource, /returnRoomToLobby\(\)/);
  assert.match(workerSource, /'rematch-ready'/);
  assert.match(workerSource, /roundSeconds:\s*ROUND_SECONDS/);
  assert.match(workerSource, /const ROUND_SECONDS = 180/);
  assert.match(workerSource, /typingId:\s*typing\.typingId/);

  const clientRoomSource = workerSource.slice(
    workerSource.indexOf('clientRoom(viewerId'),
    workerSource.indexOf('clientSnapshot(viewerId'),
  );
  assert.doesNotMatch(clientRoomSource, /password|locked/i);

  const initializeRoomSource = workerSource.slice(
    workerSource.indexOf('async initializeRoom(payload)'),
    workerSource.indexOf('async reserveJoin(payload)'),
  );
  assert.doesNotMatch(initializeRoomSource, /password|locked/i);

  const reserveJoinSource = workerSource.slice(
    workerSource.indexOf('async reserveJoin(payload)'),
    workerSource.indexOf('async cancelReservation(payload)'),
  );
  assert.doesNotMatch(reserveJoinSource, /password|locked/i);
});

test('Cloudflare lobby directory exposes only the open-room public projection', () => {
  const publicLobby = toPublicLobbyRecord({
    id: 'ABC123',
    title: '별빛 결투장',
    hostName: '루나',
    playerCount: 2,
    connectedPlayers: 1,
    capacity: 2,
    phase: 'preparing',
    joinable: true,
    createdAt: 12345,
    updatedAt: 99999,
    locked: true,
    passwordVerifier: 'must-never-leak',
    internalNote: 'must-never-leak',
  });

  assert.deepEqual(publicLobby, {
    id: 'ABC123',
    title: '별빛 결투장',
    name: '별빛 결투장',
    hostName: '루나',
    players: 1,
    maxPlayers: 2,
    phase: 'preparing',
    status: 'waiting',
    joinable: true,
    createdAt: 12345,
  });
  assert.equal('locked' in publicLobby, false);
  assert.equal('passwordVerifier' in publicLobby, false);

  const countdownLobby = toPublicLobbyRecord({
    id: 'XYZ789',
    title: '카운트다운 결투장',
    hostName: '솔',
    connectedPlayers: 2,
    capacity: 2,
    phase: 'countdown',
    joinable: false,
    createdAt: 67890,
  });
  assert.equal(countdownLobby.status, 'countdown');
  assert.equal(countdownLobby.joinable, false);
});
