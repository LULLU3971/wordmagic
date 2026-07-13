import test from 'node:test';
import assert from 'node:assert/strict';

import { startServer } from '../server/index.js';

test('정적 서버가 게임 화면과 보안 헤더를 제공하고 잘못된 메서드를 거부한다', async (t) => {
  const runtime = await startServer({ port: 0 });
  const baseUrl = `http://127.0.0.1:${runtime.port}`;
  t.after(async () => runtime.close());

  const page = await fetch(baseUrl);
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(html, /<title>야간자율학습<\/title>/);

  const sharedModule = await fetch(`${baseUrl}/shared/threat.js`);
  assert.equal(sharedModule.status, 200);
  assert.match(sharedModule.headers.get('content-type'), /javascript/);

  const rejected = await fetch(baseUrl, { method: 'POST' });
  assert.equal(rejected.status, 405);
});
