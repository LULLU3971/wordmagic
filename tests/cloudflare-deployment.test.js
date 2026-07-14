import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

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

  const sqliteMigration = config.migrations?.find(({ new_sqlite_classes: classes }) => (
    classes?.includes('DuelRoom')
  ));
  assert.ok(sqliteMigration, '무료 플랜은 DuelRoom을 new_sqlite_classes로 등록해야 합니다.');
  assert.equal(sqliteMigration.tag, 'v1');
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
  assert.match(workerSource, /export\s+default\s+/);
  assert.equal(typeof packageJson.scripts?.['build:cloudflare'], 'string');
  assert.ok(packageJson.scripts['build:cloudflare'].trim());

  for (const source of publicSources) {
    assert.ok(source.length > 0, '배포할 public 원본 파일이 비어 있으면 안 됩니다.');
  }
});
