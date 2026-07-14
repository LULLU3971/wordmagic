import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { buildCloudflareAssets } from '../scripts/build-cloudflare.js';

test('Cloudflare asset build includes browser files and shared browser modules', async () => {
  const output = await buildCloudflareAssets();
  await Promise.all([
    access(path.join(output, 'index.html')),
    access(path.join(output, 'main.js')),
    access(path.join(output, 'shared', 'spell-system.js')),
    access(path.join(output, 'shared', 'arena-data.js')),
    access(path.join(output, 'assets', 'arcane-arena.jpg')),
    access(path.join(output, '_headers')),
  ]);

  const main = await readFile(path.join(output, 'main.js'), 'utf8');
  const index = await readFile(path.join(output, 'index.html'), 'utf8');
  assert.match(main, /\.\.\/shared\/spell-system\.js/);
  assert.doesNotMatch(index, /\/socket\.io\/socket\.io\.js/);
});
