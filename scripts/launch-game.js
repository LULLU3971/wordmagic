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

export async function launchGame({
  host = DEFAULT_HOST,
  port = DEFAULT_PORT,
  startServerFn = startServer,
  openBrowserFn = openBrowser,
} = {}) {
  const runtime = await startServerFn({ host, port });
  const url = buildGameUrl({ host: runtime.host, port: runtime.port });
  await openBrowserFn(url);
  return { runtime, url };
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
  const { runtime, url } = await launchGame({ host, port });

  console.log('');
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
