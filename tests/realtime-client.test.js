import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { createRealtimeClient } from '../public/realtime-client.js';

class FakeWebSocket {
  static OPEN = 1;
  static instances = [];

  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    this.closeCalls = [];
    FakeWebSocket.instances.push(this);
  }

  send(value) {
    if (this.readyState !== FakeWebSocket.OPEN) throw new Error('socket is not open');
    this.sent.push(value);
  }

  close(code = 1000, reason = '') {
    this.closeCalls.push({ code, reason });
    this.readyState = 3;
    this.onclose?.({ code, reason, wasClean: code === 1000 });
  }

  open() {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.({});
  }

  receive(value) {
    this.onmessage?.({ data: typeof value === 'string' ? value : JSON.stringify(value) });
  }

  failClose(code = 1006) {
    this.readyState = 3;
    this.onclose?.({ code, reason: '', wasClean: false });
  }
}

function response(body, { ok = true, status = ok ? 200 : 400 } = {}) {
  return {
    ok,
    status,
    async json() {
      if (body instanceof Error) throw body;
      return body;
    },
  };
}

function nextTurn() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

async function waitForSocketCount(count) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (FakeWebSocket.instances.length >= count) return FakeWebSocket.instances[count - 1];
    await nextTurn();
  }
  return FakeWebSocket.instances[count - 1];
}

function socketsUsingToken(token) {
  return FakeWebSocket.instances.filter((socket) => {
    try {
      return new URL(socket.url).searchParams.get('token') === token;
    } catch {
      return false;
    }
  });
}

async function waitForTokenSocketCount(token, count) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const sockets = socketsUsingToken(token);
    if (sockets.length >= count) return sockets[count - 1];
    await nextTurn();
  }
  return socketsUsingToken(token)[count - 1];
}

function clientOptions(fetchFn, overrides = {}) {
  return {
    fetchFn,
    WebSocketCtor: FakeWebSocket,
    locationRef: { origin: 'https://duel.example' },
    requestTimeoutMs: 100,
    ackTimeoutMs: 30,
    reconnectDelays: [0, 0],
    ...overrides,
  };
}

async function openCreatedRoom(client) {
  let reply;
  client.emit('create-room', { name: '마도사' }, (value) => { reply = value; });
  await nextTurn();
  const socket = FakeWebSocket.instances.at(-1);
  assert.ok(socket);
  socket.open();
  for (let attempt = 0; attempt < 100 && reply === undefined; attempt += 1) await nextTurn();
  assert.equal(reply?.ok, true);
  return socket;
}

test.beforeEach(() => {
  FakeWebSocket.instances = [];
});

test('local Node runtime keeps using the existing Socket.IO client when window.io is available', () => {
  const existingClient = { connected: true, id: 'socket-1' };
  let options;
  const client = createRealtimeClient({
    windowRef: {
      io(value) {
        options = value;
        return existingClient;
      },
    },
  });

  assert.equal(client, existingClient);
  assert.deepEqual(options, { transports: ['websocket', 'polling'] });
  assert.equal(FakeWebSocket.instances.length, 0);
});

test('browser controller permits HTTP room bootstrap while the native socket is initially disconnected', async () => {
  const source = await readFile(new URL('../public/main.js', import.meta.url), 'utf8');

  assert.match(source, /event === 'create-room' \|\| event === 'join-room'/);
  assert.match(source, /!socket\.connected && !bootstrapsRoom/);
  assert.match(source, /createRealtimeClient\(\{ windowRef \}\)/);
});

test('create-room uses HTTP bootstrap, then exposes the Socket.IO-compatible identity after WebSocket open', async () => {
  const calls = [];
  const fetchFn = async (url, options) => {
    calls.push({ url, options });
    return response({
      ok: true,
      room: { code: 'ABC123', players: [] },
      token: 'secret token',
      playerId: 'player-1',
      webSocketUrl: 'https://duel.example/api/rooms/ABC123/websocket',
    });
  };
  const client = createRealtimeClient(clientOptions(fetchFn));
  const events = [];
  client.on('connect', () => events.push('connect'));

  let reply;
  client.emit('create-room', { name: '진홍' }, (value) => { reply = value; });
  await nextTurn();

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://duel.example/api/lobbies');
  assert.equal(calls[0].options.method, 'POST');
  assert.deepEqual(JSON.parse(calls[0].options.body), { name: '진홍' });
  const socket = FakeWebSocket.instances[0];
  const socketUrl = new URL(socket.url);
  assert.equal(socketUrl.protocol, 'wss:');
  assert.equal(socketUrl.pathname, '/api/rooms/ABC123/websocket');
  assert.equal(socketUrl.searchParams.get('token'), 'secret token');
  assert.equal(socketUrl.searchParams.get('playerId'), 'player-1');
  assert.equal(reply, undefined, 'bootstrap ack waits until realtime transport is ready');

  socket.open();
  await nextTurn();
  assert.deepEqual(reply, { ok: true, room: { code: 'ABC123', players: [] } });
  assert.equal(client.connected, true);
  assert.equal(client.id, 'player-1');
  assert.equal(client.recovered, false);
  assert.deepEqual(events, ['connect']);
});

test('join-room normalizes the code and falls back to the standard Cloudflare WebSocket route', async () => {
  let requestedUrl;
  const fetchFn = async (url) => {
    requestedUrl = url;
    return response({
      room: { code: 'ZXCV12' },
      token: 'join-token',
      playerId: 'guest-2',
    });
  };
  const client = createRealtimeClient(clientOptions(fetchFn));

  client.emit('join-room', { code: ' zxcv12 ', name: '손님' }, () => {});
  await nextTurn();

  assert.equal(requestedUrl, 'https://duel.example/api/lobbies/ZXCV12/join');
  assert.equal(
    new URL(FakeWebSocket.instances[0].url).pathname,
    '/api/rooms/ZXCV12/websocket',
  );
});

test('initial WebSocket failures retry the same reservation before reporting an error', async () => {
  let postCount = 0;
  const client = createRealtimeClient(clientOptions(async (_url, options) => {
    if (options.method === 'DELETE') return response({ ok: true });
    postCount += 1;
    return response({
      room: { code: 'RETRY2' }, token: 'same-token', playerId: 'same-player',
    });
  }, { bootstrapRetryDelays: [0, 0] }));

  let reply;
  client.emit('create-room', { name: '재시도' }, (value) => { reply = value; });
  const first = await waitForSocketCount(1);
  first.failClose();
  const second = await waitForSocketCount(2);
  second.failClose();
  const third = await waitForSocketCount(3);
  third.open();
  await nextTurn();

  assert.equal(postCount, 1);
  assert.equal(reply?.ok, true);
  assert.equal(FakeWebSocket.instances.length, 3);
  assert.equal(new URL(FakeWebSocket.instances[2].url).searchParams.get('token'), 'same-token');
});

test('failed room bootstrap releases its server reservation in the background', async () => {
  const calls = [];
  const client = createRealtimeClient(clientOptions(async (url, options) => {
    calls.push({ url, options });
    if (options.method === 'DELETE') return response({ ok: true });
    return response({
      room: { code: 'CLEAN2' }, token: 'cleanup-token', playerId: 'cleanup-player',
    });
  }, { bootstrapRetryDelays: [] }));

  const replyPromise = new Promise((resolve) => {
    client.emit('create-room', { name: '정리' }, resolve);
  });
  await nextTurn();
  FakeWebSocket.instances[0].failClose();
  const reply = await replyPromise;
  await nextTurn();

  assert.equal(reply.ok, false);
  const cleanup = calls.find(({ options }) => options.method === 'DELETE');
  assert.equal(cleanup.url, 'https://duel.example/api/rooms/CLEAN2/reservation');
  assert.deepEqual(JSON.parse(cleanup.options.body), {
    playerId: 'cleanup-player', token: 'cleanup-token',
  });
});

test('event requests correlate one ack exactly once and dispatch server push events', async () => {
  const client = createRealtimeClient(clientOptions(async () => response({
    room: { code: 'ABC123' }, token: 'token', playerId: 'p1',
  })));
  const socket = await openCreatedRoom(client);
  const pushes = [];
  client.on('snapshot', (payload) => pushes.push(payload));

  const acknowledgements = [];
  client.emit('start-cast', { slot: 2 }, (value) => acknowledgements.push(value));
  const message = JSON.parse(socket.sent.at(-1));
  assert.equal(message.type, 'event');
  assert.equal(message.event, 'start-cast');
  assert.deepEqual(message.payload, { slot: 2 });
  assert.match(message.requestId, /^request-/);

  const ack = {
    type: 'ack',
    requestId: message.requestId,
    payload: { ok: true, typing: { id: 'spell-1' } },
  };
  socket.receive(ack);
  socket.receive(ack);
  socket.receive({ type: 'event', event: 'snapshot', payload: { tick: 9 } });
  socket.receive('{not json');

  assert.deepEqual(acknowledgements, [{ ok: true, typing: { id: 'spell-1' } }]);
  assert.deepEqual(pushes, [{ tick: 9 }]);
});

test('network, invalid response, and request timeout failures resolve callbacks safely', async () => {
  const networkClient = createRealtimeClient(clientOptions(async () => {
    throw new Error('offline');
  }));
  const networkReply = await new Promise((resolve) => {
    networkClient.emit('create-room', { name: 'A' }, resolve);
  });
  assert.equal(networkReply.ok, false);
  assert.match(networkReply.error, /offline|연결|network/i);

  const invalidClient = createRealtimeClient(clientOptions(async () => response(new Error('bad json'))));
  const invalidReply = await new Promise((resolve) => {
    invalidClient.emit('create-room', { name: 'A' }, resolve);
  });
  assert.equal(invalidReply.ok, false);
  assert.match(invalidReply.error, /응답|response|json/i);

  const readyClient = createRealtimeClient(clientOptions(async () => response({
    room: { code: 'ABC123' }, token: 'token', playerId: 'p1',
  }), { ackTimeoutMs: 5 }));
  await openCreatedRoom(readyClient);
  const timedOut = await new Promise((resolve) => readyClient.emit('set-ready', { ready: true }, resolve));
  assert.equal(timedOut.ok, false);
  assert.match(timedOut.error, /응답|timeout|시간/i);
});

test('abnormal close emits disconnect and performs a bounded token-based reconnect', async () => {
  const client = createRealtimeClient(clientOptions(async () => response({
    room: { code: 'ABC123' }, token: 'resume-token', playerId: 'p1',
  }), { reconnectDelays: [0] }));
  const events = [];
  client.on('connect', () => events.push(`connect:${client.recovered}`));
  client.on('disconnect', () => events.push('disconnect'));
  const first = await openCreatedRoom(client);

  first.failClose();
  await nextTurn();
  const second = FakeWebSocket.instances[1];
  assert.ok(second, 'one reconnect attempt is scheduled');
  assert.equal(new URL(second.url).searchParams.get('token'), 'resume-token');
  second.open();
  await nextTurn();

  assert.equal(client.connected, true);
  assert.equal(client.recovered, true);
  assert.deepEqual(events, ['connect:false', 'disconnect', 'connect:true']);
});

test('reconnect retries stop after the configured attempts when no socket opens', async () => {
  const token = 'bounded-resume-token';
  const client = createRealtimeClient(clientOptions(async () => response({
    room: { code: 'ABC123' }, token, playerId: 'p1',
  }), { reconnectDelays: [0, 0] }));
  let bootstrapReply;
  client.emit('create-room', { name: '재연결' }, (value) => { bootstrapReply = value; });
  const first = await waitForTokenSocketCount(token, 1);
  assert.ok(first);
  first.open();
  await nextTurn();
  assert.equal(bootstrapReply?.ok, true);

  first.failClose();
  const second = await waitForTokenSocketCount(token, 2);
  assert.ok(second);
  second.failClose();
  const third = await waitForTokenSocketCount(token, 3);
  assert.ok(third);
  third.failClose();
  await nextTurn();
  await nextTurn();

  assert.equal(socketsUsingToken(token).length, 3);
  assert.equal(client.connected, false);
});

test('leave-room closes the room socket without reconnecting and a new room can be entered', async () => {
  let roomNumber = 0;
  const client = createRealtimeClient(clientOptions(async () => {
    roomNumber += 1;
    return response({
      room: { code: `ROOM0${roomNumber}` },
      token: `token-${roomNumber}`,
      playerId: `player-${roomNumber}`,
    });
  }));
  const first = await openCreatedRoom(client);

  client.emit('leave-room');
  assert.equal(JSON.parse(first.sent.at(-1)).event, 'leave-room');
  assert.equal(first.closeCalls[0].code, 1000);
  assert.equal(client.connected, false);

  let secondReply;
  client.emit('create-room', { name: '새 방' }, (value) => { secondReply = value; });
  await nextTurn();
  const second = FakeWebSocket.instances[1];
  second.open();
  for (let attempt = 0; attempt < 100 && secondReply === undefined; attempt += 1) await nextTurn();

  assert.equal(secondReply.ok, true);
  assert.equal(secondReply.room.code, 'ROOM02');
  assert.equal(client.id, 'player-2');
});
