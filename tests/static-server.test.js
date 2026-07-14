import test from 'node:test';
import assert from 'node:assert/strict';

import { startServer } from '../server/index.js';

test('정적 서버가 타자 결투 화면·공유 모듈·보안 헤더를 제공한다', async (t) => {
  const runtime = await startServer({ port: 0 });
  const baseUrl = `http://127.0.0.1:${runtime.port}`;
  t.after(async () => runtime.close());

  const page = await fetch(baseUrl);
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  assert.equal(page.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.match(page.headers.get('permissions-policy'), /camera=\(\)/);
  assert.match(html, /<title>타자 마법 결투<\/title>/);

  const sharedModule = await fetch(`${baseUrl}/shared/spell-system.js`);
  assert.equal(sharedModule.status, 200);
  assert.match(sharedModule.headers.get('content-type'), /javascript/);

  const arenaArtwork = await fetch(`${baseUrl}/assets/arcane-arena.jpg`);
  assert.equal(arenaArtwork.status, 200);
  assert.equal(arenaArtwork.headers.get('content-type'), 'image/jpeg');
  assert.ok((await arenaArtwork.arrayBuffer()).byteLength > 0);

  const rejected = await fetch(baseUrl, { method: 'POST' });
  assert.equal(rejected.status, 405);
});
