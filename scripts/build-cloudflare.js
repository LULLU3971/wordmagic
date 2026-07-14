import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PROJECT_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUTPUT_ROOT = path.join(PROJECT_ROOT, 'dist');

function assertSafeOutputPath() {
  if (path.dirname(OUTPUT_ROOT) !== PROJECT_ROOT || path.basename(OUTPUT_ROOT) !== 'dist') {
    throw new Error(`Refusing to clean unexpected output path: ${OUTPUT_ROOT}`);
  }
}

export async function buildCloudflareAssets() {
  assertSafeOutputPath();
  await rm(OUTPUT_ROOT, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 150,
  });
  await mkdir(OUTPUT_ROOT, { recursive: true });
  await cp(path.join(PROJECT_ROOT, 'public'), OUTPUT_ROOT, { recursive: true });
  await cp(path.join(PROJECT_ROOT, 'shared'), path.join(OUTPUT_ROOT, 'shared'), {
    recursive: true,
  });
  const indexPath = path.join(OUTPUT_ROOT, 'index.html');
  const index = await readFile(indexPath, 'utf8');
  await writeFile(
    indexPath,
    index.replace(/\s*<script\s+src=["']\/socket\.io\/socket\.io\.js["']><\/script>/iu, ''),
    'utf8',
  );
  return OUTPUT_ROOT;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const output = await buildCloudflareAssets();
  console.log(`Cloudflare assets built at ${output}`);
}
