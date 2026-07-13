import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server as SocketServer } from 'socket.io';

import { RoomManager } from './room-manager.js';
import { createFootstepEvent } from '../shared/threat.js';
import {
  createSimulation,
  snapshotFor,
  stepSimulation,
} from '../shared/simulation.js';

const PROJECT_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const PUBLIC_ROOT = path.join(PROJECT_ROOT, 'public');
const SHARED_ROOT = path.join(PROJECT_ROOT, 'shared');

const MIME_TYPES = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.html', 'text/html; charset=utf-8'],
  ['.ico', 'image/x-icon'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.webp', 'image/webp'],
]);

function safeName(value) {
  const name = typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 12)
    : '';
  return name || '이름 없는 학생';
}

function safeRole(value) {
  return ['student', 'teacher', 'any'].includes(value) ? value : 'any';
}

export function clientRoom(room, viewerId = null) {
  if (!room) return null;
  const viewer = room.players.find(({ id }) => id === viewerId);
  return {
    code: room.code,
    hostId: room.hostId,
    phase: room.phase,
    started: room.started,
    countdownEndsAt: room.countdownEndsAt,
    players: room.players.map((player) => ({
      id: player.id,
      name: player.name,
      role: player.role,
      rolePreference: player.rolePreference,
      isBot: player.isBot,
      connected: player.connected,
      ready: player.ready,
      characterId: player.characterId,
      itemId: player.itemId,
      ...(player.id === viewerId || (viewer?.role && viewer.role === player.role)
        ? { perkIds: [...player.perkIds] }
        : { perksHidden: true }),
    })),
  };
}

function normalizeStaticRequest(requestUrl = '/') {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(requestUrl, 'http://localhost').pathname);
  } catch {
    return null;
  }

  if (pathname === '/') return { root: PUBLIC_ROOT, relativePath: 'index.html' };
  if (pathname.startsWith('/shared/')) {
    return { root: SHARED_ROOT, relativePath: pathname.slice('/shared/'.length) };
  }
  return { root: PUBLIC_ROOT, relativePath: pathname.replace(/^\/+/, '') };
}

async function serveStatic(request, response) {
  if (request.url?.startsWith('/socket.io/')) return;
  if (!['GET', 'HEAD'].includes(request.method ?? 'GET')) {
    response.writeHead(405, { allow: 'GET, HEAD' });
    response.end('Method not allowed');
    return;
  }

  const target = normalizeStaticRequest(request.url);
  if (!target) {
    response.writeHead(400).end('Bad request');
    return;
  }

  const resolvedRoot = path.resolve(target.root);
  const filePath = path.resolve(resolvedRoot, target.relativePath);
  const rootPrefix = `${resolvedRoot}${path.sep}`.toLowerCase();
  if (filePath.toLowerCase() !== resolvedRoot.toLowerCase()
    && !filePath.toLowerCase().startsWith(rootPrefix)) {
    response.writeHead(403).end('Forbidden');
    return;
  }

  try {
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error('not a file');
    const body = await readFile(filePath);
    response.writeHead(200, {
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss:; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      'content-type': MIME_TYPES.get(path.extname(filePath)) ?? 'application/octet-stream',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
    });
    response.end(request.method === 'HEAD' ? undefined : body);
  } catch {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('파일을 찾을 수 없습니다.');
  }
}

function errorMessage(error) {
  return error instanceof Error ? error.message : '요청을 처리하지 못했습니다.';
}

export function safeAcknowledge(acknowledge, payload) {
  if (typeof acknowledge !== 'function') return;
  try {
    acknowledge(payload);
  } catch {
    // A client-provided acknowledgement must never escape the event boundary.
  }
}

export function isAllowedOrigin(origin, host) {
  if (!origin) return true;
  if (typeof host !== 'string' || !host) return false;
  try {
    return new URL(origin).host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

export function sanitizeInput(payload = {}) {
  const source = payload && typeof payload === 'object' && !Array.isArray(payload)
    ? payload
    : {};
  const rawFacing = Number.isFinite(source.facing) ? source.facing : undefined;
  return {
    up: Boolean(source.up),
    down: Boolean(source.down),
    left: Boolean(source.left),
    right: Boolean(source.right),
    sprint: Boolean(source.sprint),
    interact: Boolean(source.interact),
    attack: Boolean(source.attack),
    useItem: Boolean(source.useItem),
    facing: rawFacing === undefined
      ? undefined
      : Math.atan2(Math.sin(rawFacing), Math.cos(rawFacing)),
  };
}

export function resolveNoticeRecipients(event = {}, players = []) {
  const source = event && typeof event === 'object' && !Array.isArray(event)
    ? event
    : {};
  const eligiblePlayers = Array.isArray(players)
    ? players.filter((player) => (
      player
      && typeof player.id === 'string'
      && player.id
      && !player.isBot
      && player.connected !== false
    ))
    : [];
  const eligibleIds = new Set(eligiblePlayers.map(({ id }) => id));
  const selectIds = (ids) => [...new Set(
    (Array.isArray(ids) ? ids : []).filter((id) => eligibleIds.has(id)),
  )];

  let audience = source.audience;
  if (audience === undefined) {
    if (Array.isArray(source.recipientIds)) audience = 'recipients';
    else if (typeof source.actorId === 'string') audience = 'actor';
    else audience = 'global';
  }

  if (audience === 'actor') return selectIds([source.actorId]);
  if (audience === 'recipients') return selectIds(source.recipientIds);
  if (audience === 'global') return eligiblePlayers.map(({ id }) => id);
  if (audience === 'team') {
    const actorRole = eligiblePlayers.find(({ id }) => id === source.actorId)?.role;
    const teamRole = typeof source.teamRole === 'string' ? source.teamRole : actorRole;
    if (!teamRole) return [];
    return eligiblePlayers
      .filter(({ role }) => role === teamRole)
      .map(({ id }) => id);
  }
  return [];
}

export function createIpRateLimiter({
  limit = 12,
  windowMs = 10000,
  maxEntries = 2048,
  now = Date.now,
} = {}) {
  const safeLimit = Math.max(1, Math.floor(Number(limit) || 12));
  const safeWindowMs = Math.max(1, Math.floor(Number(windowMs) || 10000));
  const safeMaxEntries = Math.max(1, Math.floor(Number(maxEntries) || 2048));
  const clock = typeof now === 'function' ? now : Date.now;
  const buckets = new Map();

  function removeExpired(currentTime) {
    for (const [key, bucket] of buckets) {
      if (currentTime - bucket.startedAt >= safeWindowMs) buckets.delete(key);
    }
  }

  return {
    allow(value) {
      const currentTime = Number(clock());
      const timestamp = Number.isFinite(currentTime) ? currentTime : Date.now();
      const key = typeof value === 'string' && value.trim()
        ? value.trim().slice(0, 128)
        : 'unknown';
      const current = buckets.get(key);

      if (current && timestamp - current.startedAt < safeWindowMs) {
        current.count += 1;
        return current.count <= safeLimit;
      }
      if (current) buckets.delete(key);

      if (buckets.size >= safeMaxEntries) removeExpired(timestamp);
      if (buckets.size >= safeMaxEntries) return false;

      buckets.set(key, { startedAt: timestamp, count: 1 });
      return true;
    },
    clear() {
      buckets.clear();
    },
    get size() {
      return buckets.size;
    },
  };
}

function distanceBetween(first, second) {
  return Math.hypot(first.x - second.x, first.y - second.y);
}

export async function startServer({
  port = 3000,
  host = '127.0.0.1',
  tickRate = 20,
  disconnectGraceMs = 5000,
  finishedSessionTtlMs = 120000,
  preparationCountdownMs = 3000,
  roomIpRateLimit = 12,
  roomIpRateWindowMs = 10000,
  roomIpRateMaxEntries = 2048,
} = {}) {
  const rooms = new RoomManager();
  const sessions = new Map();
  const pendingDisconnects = new Map();
  const countdownTimers = new Map();
  const safeTickRate = Math.max(10, Math.min(60, Number(tickRate) || 20));
  const tickSeconds = 1 / safeTickRate;
  const safeDisconnectGraceMs = Math.max(0, Number(disconnectGraceMs) || 0);
  const safeFinishedSessionTtlMs = Math.max(1000, Number(finishedSessionTtlMs) || 120000);
  const safePreparationCountdownMs = Math.max(0, Number(preparationCountdownMs) || 0);
  const roomIpRateLimiter = createIpRateLimiter({
    limit: roomIpRateLimit,
    windowMs: roomIpRateWindowMs,
    maxEntries: roomIpRateMaxEntries,
  });
  const httpServer = createServer((request, response) => {
    serveStatic(request, response);
  });
  const io = new SocketServer(httpServer, {
    allowRequest(request, callback) {
      callback(null, isAllowedOrigin(request.headers.origin, request.headers.host));
    },
    connectionStateRecovery: {
      maxDisconnectionDuration: safeDisconnectGraceMs,
      skipMiddlewares: true,
    },
    cors: { origin: false },
    maxHttpBufferSize: 32 * 1024,
  });

  function broadcastLobby(room) {
    if (!room) return;
    for (const player of room.players) {
      if (!player.isBot && player.connected) {
        io.to(player.id).emit('lobby-state', clientRoom(room, player.id));
      }
    }
  }

  function sendSnapshot(session, playerId, eventName = 'snapshot') {
    const snapshot = snapshotFor(session.state, playerId, {
      includeMap: eventName === 'game-start',
    });
    if (!snapshot) return;
    if (eventName === 'game-start') {
      const publicRoom = clientRoom(session.room, playerId);
      io.to(playerId).emit('game-start', {
        ...publicRoom,
        room: publicRoom,
        snapshot,
      });
    } else {
      io.to(playerId).emit(eventName, snapshot);
    }
  }

  function sendSessionSnapshots(session, eventName = 'snapshot') {
    for (const player of session.state.players) {
      if (!player.isBot) sendSnapshot(session, player.id, eventName);
    }
  }

  function dispatchSimulationEvents(session) {
    for (const event of session.state.events) {
      if (event.type === 'notice') {
        for (const recipientId of resolveNoticeRecipients(event, session.state.players)) {
          io.to(recipientId).emit('notice', event.message);
        }
        continue;
      }
      if (event.type !== 'teacher-step-source') continue;

      const teacher = session.state.players.find(({ id }) => id === event.teacherId);
      if (!teacher) continue;
      for (const student of session.state.players) {
        if (student.role !== 'student' || student.isBot || student.status !== 'active') continue;
        const footstep = createFootstepEvent({
          sequence: event.sequence,
          serverTick: event.serverTick,
          distance: distanceBetween(teacher, student),
          moving: true,
          gait: event.gait,
          audibleRadius: event.gait === 'chase' ? 820 : 720,
        });
        if (footstep.visual.intensity > 0) io.to(student.id).emit('teacher-step', footstep);
      }
    }
  }

  function withinRateLimit(socket, bucket, limit, windowMs) {
    const now = Date.now();
    socket.data.rateLimits ??= {};
    const current = socket.data.rateLimits[bucket];
    if (!current || now - current.startedAt >= windowMs) {
      socket.data.rateLimits[bucket] = { startedAt: now, count: 1 };
      return true;
    }
    current.count += 1;
    return current.count <= limit;
  }

  function destroyRoom(code) {
    cancelCountdownTimer(code);
    sessions.delete(code);
    rooms.deleteRoom(code);
    for (const [playerId, pending] of pendingDisconnects) {
      if (pending.code !== code) continue;
      clearTimeout(pending.timer);
      pendingDisconnects.delete(playerId);
    }
    io.in(code).socketsLeave(code);
  }

  function cancelCountdownTimer(code) {
    const pending = countdownTimers.get(code);
    if (!pending) return;
    clearTimeout(pending.timer);
    countdownTimers.delete(code);
  }

  function createGameSession(room) {
    const session = {
      code: room.code,
      room,
      state: createSimulation(room.players, { roundSeconds: 12 * 60 }),
      inputs: {},
      finishedAt: null,
      resultSent: false,
    };
    sessions.set(room.code, session);
    sendSessionSnapshots(session, 'game-start');
    return session;
  }

  function maybeStartCountdown(room) {
    if (!room || room.phase !== 'preparing' || !rooms.allHumansReady(room.code)) return room;
    const countdown = rooms.beginCountdown(room.code, {
      countdownMs: safePreparationCountdownMs,
    });
    const generation = countdown.countdownGeneration;
    broadcastLobby(countdown);
    io.to(countdown.code).emit('countdown-started', clientRoom(countdown));
    const timer = setTimeout(() => {
      countdownTimers.delete(countdown.code);
      try {
        const startedRoom = rooms.completeCountdown(countdown.code, generation);
        createGameSession(startedRoom);
      } catch {
        const currentRoom = rooms.getRoom(countdown.code);
        if (currentRoom) broadcastLobby(currentRoom);
      }
    }, safePreparationCountdownMs);
    timer.unref?.();
    countdownTimers.set(countdown.code, { generation, timer });
    return countdown;
  }

  function finalizePlayerLeave(code, playerId) {
    if (!code) return;
    const session = sessions.get(code);
    if (session) {
      delete session.inputs[playerId];
      const player = session.state.players.find(({ id }) => id === playerId);
      if (player) {
        player.isBot = true;
        if (!player.name.endsWith(' AI')) player.name = `${player.name} AI`;
      }
      const hasHumanPlayer = session.state.players.some(({ isBot }) => !isBot);
      if (!hasHumanPlayer) {
        destroyRoom(code);
        return;
      }
    }
    const departingPlayerExists = rooms.getRoom(code)?.players.some(({ id }) => id === playerId);
    const room = rooms.leaveRoom(code, playerId);
    if (departingPlayerExists) cancelCountdownTimer(code);
    broadcastLobby(room);
  }

  function leaveCurrentRoom(socket) {
    const code = socket.data.roomCode;
    if (!code) return;
    const pending = pendingDisconnects.get(socket.id);
    if (pending) clearTimeout(pending.timer);
    pendingDisconnects.delete(socket.id);
    socket.leave(code);
    socket.data.roomCode = null;
    finalizePlayerLeave(code, socket.id);
  }

  io.on('connection', (socket) => {
    const recoveredDisconnect = pendingDisconnects.get(socket.id);
    if (recoveredDisconnect) {
      clearTimeout(recoveredDisconnect.timer);
      pendingDisconnects.delete(socket.id);
    }
    if (socket.data.roomCode) {
      try {
        const room = rooms.setConnected(socket.data.roomCode, socket.id, true);
        broadcastLobby(room);
      } catch {
        socket.data.roomCode = null;
      }
    }

    socket.on('create-room', (payload = {}, acknowledge) => {
      const reply = typeof payload === 'function' ? payload : acknowledge;
      const source = payload && typeof payload === 'object' && !Array.isArray(payload)
        ? payload
        : {};
      if (!roomIpRateLimiter.allow(socket.handshake.address)
        || !withinRateLimit(socket, 'room', 12, 10000)) {
        safeAcknowledge(reply, { ok: false, error: '요청이 너무 빠릅니다. 잠시 후 다시 시도해 주세요.' });
        return;
      }
      try {
        const room = rooms.createRoom({
          id: socket.id,
          name: safeName(source.name),
          rolePreference: safeRole(source.rolePreference),
        });
        const previousCode = socket.data.roomCode;
        if (previousCode) {
          socket.leave(previousCode);
          finalizePlayerLeave(previousCode, socket.id);
        }
        socket.data.roomCode = room.code;
        socket.join(room.code);
        const publicRoom = clientRoom(room, socket.id);
        safeAcknowledge(reply, { ok: true, room: publicRoom });
        broadcastLobby(room);
      } catch (error) {
        safeAcknowledge(reply, { ok: false, error: errorMessage(error) });
      }
    });

    socket.on('join-room', (payload = {}, acknowledge) => {
      const reply = typeof payload === 'function' ? payload : acknowledge;
      const source = payload && typeof payload === 'object' && !Array.isArray(payload)
        ? payload
        : {};
      if (!roomIpRateLimiter.allow(socket.handshake.address)
        || !withinRateLimit(socket, 'room', 12, 10000)) {
        safeAcknowledge(reply, { ok: false, error: '요청이 너무 빠릅니다. 잠시 후 다시 시도해 주세요.' });
        return;
      }
      try {
        const room = rooms.joinRoom(source.code, {
          id: socket.id,
          name: safeName(source.name),
          rolePreference: safeRole(source.rolePreference),
        });
        cancelCountdownTimer(room.code);
        const previousCode = socket.data.roomCode;
        if (previousCode && previousCode !== room.code) {
          socket.leave(previousCode);
          finalizePlayerLeave(previousCode, socket.id);
        }
        socket.data.roomCode = room.code;
        socket.join(room.code);
        const publicRoom = clientRoom(room, socket.id);
        safeAcknowledge(reply, { ok: true, room: publicRoom });
        broadcastLobby(room);
      } catch (error) {
        safeAcknowledge(reply, { ok: false, error: errorMessage(error) });
      }
    });

    socket.on('update-preparation', (payload = {}, acknowledge) => {
      const reply = typeof payload === 'function' ? payload : acknowledge;
      if (!withinRateLimit(socket, 'room', 12, 10000)) {
        safeAcknowledge(reply, { ok: false, error: '요청이 너무 빠릅니다. 잠시 후 다시 시도해 주세요.' });
        return;
      }
      try {
        const code = socket.data.roomCode;
        const room = rooms.updatePreparation(code, socket.id, payload);
        cancelCountdownTimer(code);
        const publicRoom = clientRoom(room, socket.id);
        safeAcknowledge(reply, { ok: true, room: publicRoom });
        broadcastLobby(room);
      } catch (error) {
        safeAcknowledge(reply, { ok: false, error: errorMessage(error) });
      }
    });

    socket.on('set-ready', (payload = {}, acknowledge) => {
      const reply = typeof payload === 'function' ? payload : acknowledge;
      const source = payload && typeof payload === 'object' && !Array.isArray(payload)
        ? payload
        : {};
      if (!withinRateLimit(socket, 'room', 12, 10000)) {
        safeAcknowledge(reply, { ok: false, error: '요청이 너무 빠릅니다. 잠시 후 다시 시도해 주세요.' });
        return;
      }
      if (typeof source.ready !== 'boolean') {
        safeAcknowledge(reply, { ok: false, error: '준비 상태는 boolean 값이어야 합니다.' });
        return;
      }
      try {
        const code = socket.data.roomCode;
        let room = rooms.setReady(code, socket.id, source.ready);
        if (room.phase === 'preparing') cancelCountdownTimer(code);
        room = maybeStartCountdown(room);
        safeAcknowledge(reply, { ok: true, room: clientRoom(room, socket.id) });
        broadcastLobby(room);
      } catch (error) {
        safeAcknowledge(reply, { ok: false, error: errorMessage(error) });
      }
    });

    socket.on('start-game', (payload = {}, acknowledge) => {
      const reply = typeof payload === 'function' ? payload : acknowledge;
      safeAcknowledge(reply, {
        ok: false,
        error: '모든 플레이어가 준비 완료하면 경기가 자동으로 시작됩니다.',
      });
    });

    socket.on('input', (payload = {}) => {
      if (!withinRateLimit(socket, 'input', 120, 1000)) return;
      const session = sessions.get(socket.data.roomCode);
      if (!session || session.state.phase !== 'playing') return;
      const player = session.state.players.find(({ id }) => id === socket.id);
      if (!player || player.isBot) return;
      session.inputs[socket.id] = sanitizeInput(payload);
    });

    socket.on('leave-room', () => leaveCurrentRoom(socket));
    socket.on('disconnect', () => {
      const code = socket.data.roomCode;
      if (!code) return;
      const room = rooms.getRoom(code);
      if (room && room.phase !== 'playing') {
        try {
          rooms.setConnected(code, socket.id, false);
          cancelCountdownTimer(code);
          broadcastLobby(room);
        } catch {
          // The player may already have left during the disconnect boundary.
        }
      }
      const timer = setTimeout(() => {
        pendingDisconnects.delete(socket.id);
        finalizePlayerLeave(code, socket.id);
      }, safeDisconnectGraceMs);
      timer.unref?.();
      pendingDisconnects.set(socket.id, { code, timer });
    });
  });

  const gameLoop = setInterval(() => {
    const now = Date.now();
    for (const session of [...sessions.values()]) {
      if (session.state.phase === 'playing') {
        stepSimulation(session.state, session.inputs, tickSeconds);
        dispatchSimulationEvents(session);
        sendSessionSnapshots(session);
        if (session.state.phase === 'finished') {
          session.finishedAt = now;
          session.resultSent = true;
        }
      } else if (!session.resultSent) {
        sendSessionSnapshots(session);
        session.finishedAt = now;
        session.resultSent = true;
      }
      if (session.finishedAt && now - session.finishedAt >= safeFinishedSessionTtlMs) {
        destroyRoom(session.code);
      }
    }
  }, 1000 / safeTickRate);
  gameLoop.unref?.();

  await new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(port, host, resolve);
  });

  const address = httpServer.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  return {
    port: actualPort,
    host,
    io,
    httpServer,
    rooms,
    sessions,
    async close() {
      clearInterval(gameLoop);
      for (const pending of pendingDisconnects.values()) clearTimeout(pending.timer);
      pendingDisconnects.clear();
      for (const pending of countdownTimers.values()) clearTimeout(pending.timer);
      countdownTimers.clear();
      roomIpRateLimiter.clear();
      await new Promise((resolve) => io.close(resolve));
      if (httpServer.listening) {
        await new Promise((resolve) => httpServer.close(resolve));
      }
    },
  };
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) {
  const runtime = await startServer({
    port: Number(process.env.PORT) || 3000,
    host: process.env.HOST || '127.0.0.1',
  });
  console.log(`야간자율학습 서버: http://${runtime.host}:${runtime.port}`);
}
