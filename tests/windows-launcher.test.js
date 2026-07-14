import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
  buildGameUrl,
  createBrowserLaunchSpec,
  createShutdownHandler,
  isTypingMagicDuelServer,
  launchGame,
  openBrowser,
} from '../scripts/launch-game.js';

const launcherFile = new URL('../게임 실행.bat', import.meta.url);

test('Windows 실행기는 프로젝트 위치를 기준으로 도구와 패키지를 확인한다', async () => {
  const launcher = await readFile(launcherFile, 'utf8');

  assert.match(launcher, /cd \/d "%~dp0"/i);
  assert.match(launcher, /where\.exe node\.exe/i);
  assert.match(launcher, /where\.exe npm\.cmd/i);
  assert.match(launcher, /node_modules\\socket\.io\\package\.json/i);
  assert.match(launcher, /call npm\.cmd ci --ignore-scripts --no-audit --no-fund/i);
  assert.match(launcher, /node\.exe "scripts\\launch-game\.js"/i);
  assert.match(launcher, /if errorlevel 1/i);
});

test('BAT 실행기는 cmd.exe가 안정적으로 읽는 ASCII와 CRLF만 사용한다', async () => {
  const launcher = await readFile(launcherFile);
  const text = launcher.toString('ascii');

  assert.equal(launcher.every((byte) => byte < 0x80), true);
  assert.equal(text.replaceAll('\r\n', '').includes('\n'), false);
  assert.match(text, /^@echo off\r\n/);
});

test('브라우저 주소는 외부 수신 호스트도 안전한 로컬 주소로 바꾼다', () => {
  assert.equal(buildGameUrl({ host: '127.0.0.1', port: 3000 }), 'http://127.0.0.1:3000/');
  assert.equal(buildGameUrl({ host: '0.0.0.0', port: 4512 }), 'http://127.0.0.1:4512/');
  assert.throws(() => buildGameUrl({ host: '127.0.0.1', port: 70_000 }), /port/i);
});

test('Windows 브라우저 실행은 셸 없이 고정 실행 파일과 인자 배열을 사용한다', () => {
  const spec = createBrowserLaunchSpec('http://127.0.0.1:3000/', 'win32');

  assert.deepEqual(spec, {
    command: 'rundll32.exe',
    args: ['url.dll,FileProtocolHandler', 'http://127.0.0.1:3000/'],
  });
});

test('브라우저 프로세스는 shell 비활성 상태로 분리 실행한다', () => {
  let captured;
  let unrefCalled = false;
  const child = {
    once: () => {},
    unref: () => { unrefCalled = true; },
  };

  openBrowser('http://127.0.0.1:3000/', {
    platform: 'win32',
    spawnFn(command, args, options) {
      captured = { command, args, options };
      return child;
    },
  });

  assert.equal(captured.command, 'rundll32.exe');
  assert.deepEqual(captured.args, ['url.dll,FileProtocolHandler', 'http://127.0.0.1:3000/']);
  assert.equal(captured.options.shell, false);
  assert.equal(captured.options.detached, true);
  assert.equal(unrefCalled, true);
});

test('서버가 준비된 뒤에만 브라우저를 열고 실행 정보를 돌려준다', async () => {
  const events = [];
  const runtime = {
    host: '127.0.0.1',
    port: 8123,
    close: async () => {},
  };

  const result = await launchGame({
    host: '127.0.0.1',
    port: 8123,
    startServerFn: async () => {
      events.push('server-ready');
      return runtime;
    },
    openBrowserFn: (url) => {
      events.push(`browser:${url}`);
    },
  });

  assert.deepEqual(events, ['server-ready', 'browser:http://127.0.0.1:8123/']);
  assert.equal(result.runtime, runtime);
  assert.equal(result.url, 'http://127.0.0.1:8123/');
  assert.equal(result.reused, false);
});

test('3000번에 기존 게임 서버가 있으면 새 서버 대신 기존 주소를 연다', async () => {
  const opened = [];
  const starts = [];
  const result = await launchGame({
    host: '127.0.0.1',
    port: 3000,
    startServerFn: async (options) => {
      starts.push(options);
      const error = new Error('address already in use');
      error.code = 'EADDRINUSE';
      throw error;
    },
    fetchFn: async () => ({
      ok: true,
      text: async () => '<title>타자 마법 결투</title><main id="app"></main>',
    }),
    openBrowserFn: async (url) => opened.push(url),
  });

  assert.deepEqual(starts, [{ host: '127.0.0.1', port: 3000 }]);
  assert.deepEqual(opened, ['http://127.0.0.1:3000/']);
  assert.equal(result.runtime, null);
  assert.equal(result.reused, true);
  assert.equal(result.fallback, false);
});

test('3000번을 다른 프로그램이 쓰면 빈 포트로 게임 서버를 시작한다', async () => {
  const starts = [];
  const opened = [];
  const fallbackRuntime = {
    host: '127.0.0.1',
    port: 43821,
    close: async () => {},
  };
  const result = await launchGame({
    host: '127.0.0.1',
    port: 3000,
    startServerFn: async (options) => {
      starts.push(options);
      if (starts.length === 1) {
        const error = new Error('address already in use');
        error.code = 'EADDRINUSE';
        throw error;
      }
      return fallbackRuntime;
    },
    fetchFn: async () => ({ ok: true, text: async () => '<title>다른 서비스</title>' }),
    openBrowserFn: async (url) => opened.push(url),
  });

  assert.deepEqual(starts, [
    { host: '127.0.0.1', port: 3000 },
    { host: '127.0.0.1', port: 0 },
  ]);
  assert.deepEqual(opened, ['http://127.0.0.1:43821/']);
  assert.equal(result.runtime, fallbackRuntime);
  assert.equal(result.reused, false);
  assert.equal(result.fallback, true);
});

test('기존 주소 확인은 타자 마법 결투 HTML만 허용한다', async () => {
  assert.equal(await isTypingMagicDuelServer('http://127.0.0.1:3000/', {
    fetchFn: async () => ({
      ok: true,
      text: async () => '<title>타자 마법 결투</title><main id="app"></main>',
    }),
  }), true);
  assert.equal(await isTypingMagicDuelServer('http://127.0.0.1:3000/', {
    fetchFn: async () => ({ ok: true, text: async () => '<title>다른 서비스</title>' }),
  }), false);
  assert.equal(await isTypingMagicDuelServer('http://127.0.0.1:3000/', {
    fetchFn: async () => { throw new Error('offline'); },
  }), false);
});

test('실제 서버가 응답 가능한 뒤 브라우저 주소를 전달한다', async (t) => {
  let openedUrl = null;
  const result = await launchGame({
    host: '127.0.0.1',
    port: 0,
    openBrowserFn: (url) => { openedUrl = url; },
  });
  t.after(async () => result.runtime.close());

  assert.equal(openedUrl, result.url);
  const response = await fetch(result.url);
  assert.equal(response.status, 200);
  assert.match(await response.text(), /<title>타자 마법 결투<\/title>/);
});

test('종료 요청이 겹쳐도 서버는 한 번만 닫는다', async () => {
  let closeCount = 0;
  const shutdown = createShutdownHandler({
    async close() {
      closeCount += 1;
    },
  }, { log: () => {} });

  await Promise.all([shutdown(), shutdown(), shutdown()]);
  assert.equal(closeCount, 1);
});
