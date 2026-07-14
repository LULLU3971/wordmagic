import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { startServer } from '../server/index.js';

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 3000;

function validPort(value) {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new RangeError(`Invalid port: ${value}`);
  }
  return port;
}

function browserHost(value) {
  const host = String(value || DEFAULT_HOST).trim();
  if (host === '0.0.0.0' || host === '::' || host === '[::]') return DEFAULT_HOST;
  if (host.includes(':') && !host.startsWith('[')) return `[${host}]`;
  return host;
}

export function buildGameUrl({ host = DEFAULT_HOST, port = DEFAULT_PORT } = {}) {
  const url = new URL(`http://${browserHost(host)}:${validPort(port)}/`);
  return url.href;
}

export function createBrowserLaunchSpec(url, platform = process.platform) {
  const parsed = new URL(url);
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new TypeError(`Unsupported browser URL protocol: ${parsed.protocol}`);
  }

  if (platform === 'win32') {
    return {
      command: 'rundll32.exe',
      args: ['url.dll,FileProtocolHandler', parsed.href],
    };
  }
  if (platform === 'darwin') return { command: 'open', args: [parsed.href] };
  return { command: 'xdg-open', args: [parsed.href] };
}

export function openBrowser(url, {
  platform = process.platform,
  spawnFn = spawn,
} = {}) {
  const { command, args } = createBrowserLaunchSpec(url, platform);
  const child = spawnFn(command, args, {
    detached: true,
    shell: false,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.once?.('error', (error) => {
    console.error(`브라우저를 자동으로 열지 못했습니다: ${error.message}`);
    console.error(`직접 접속해 주세요: ${url}`);
  });
  child.unref?.();
  return child;
}

function isAddressInUse(error) {
  return Boolean(
    error
    && typeof error === 'object'
    && (error.code === 'EADDRINUSE' || /address already in use/i.test(String(error.message ?? ''))),
  );
}

export async function isTypingMagicDuelServer(url, {
  fetchFn = globalThis.fetch,
  timeoutMs = 1500,
} = {}) {
  if (typeof fetchFn !== 'function') return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(100, Number(timeoutMs) || 1500));
  timer.unref?.();
  try {
    const response = await fetchFn(url, {
      headers: { accept: 'text/html' },
      signal: controller.signal,
    });
    if (!response?.ok || typeof response.text !== 'function') return false;
    const html = await response.text();
    return /<title>\s*타자 마법 결투\s*<\/title>/u.test(html)
      && /<main\s+[^>]*id=["']app["']/iu.test(html);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function launchGame({
  host = DEFAULT_HOST,
  port = DEFAULT_PORT,
  startServerFn = startServer,
  openBrowserFn = openBrowser,
  fetchFn = globalThis.fetch,
} = {}) {
  let runtime;
  let fallback = false;
  try {
    runtime = await startServerFn({ host, port });
  } catch (error) {
    if (!isAddressInUse(error) || Number(port) === 0) throw error;
    const occupiedUrl = buildGameUrl({ host, port });
    if (await isTypingMagicDuelServer(occupiedUrl, { fetchFn })) {
      await openBrowserFn(occupiedUrl);
      return {
        runtime: null,
        url: occupiedUrl,
        reused: true,
        fallback: false,
      };
    }
    runtime = await startServerFn({ host, port: 0 });
    fallback = true;
  }
  const url = buildGameUrl({ host: runtime.host, port: runtime.port });
  await openBrowserFn(url);
  return { runtime, url, reused: false, fallback };
}

export function createShutdownHandler(runtime, { log = console.log } = {}) {
  let shutdownPromise = null;
  return function shutdown() {
    if (!shutdownPromise) {
      shutdownPromise = (async () => {
        log('\n서버를 종료합니다...');
        await runtime.close();
      })();
    }
    return shutdownPromise;
  };
}

async function runFromCommandLine() {
  const host = process.env.HOST || DEFAULT_HOST;
  const port = Number(process.env.PORT) || DEFAULT_PORT;
  const { runtime, url, reused, fallback } = await launchGame({ host, port });

  console.log('');
  if (reused) {
    console.log(`이미 실행 중인 타자 마법 결투를 열었습니다: ${url}`);
    return;
  }
  if (fallback) console.log(`3000번 포트가 사용 중이어서 빈 포트로 실행했습니다: ${url}`);
  console.log(`타자 마법 결투 실행 중: ${url}`);
  console.log('이 창을 닫거나 Ctrl+C를 누르면 서버가 종료됩니다.');

  const close = createShutdownHandler(runtime);
  const closeFromSignal = async () => {
    try {
      await close();
      process.exitCode = 0;
    } catch (error) {
      console.error('서버 종료 중 오류가 발생했습니다.');
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  };

  process.once('SIGINT', () => void closeFromSignal());
  process.once('SIGTERM', () => void closeFromSignal());
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) {
  try {
    await runFromCommandLine();
  } catch (error) {
    console.error('게임 서버를 시작하지 못했습니다.');
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
