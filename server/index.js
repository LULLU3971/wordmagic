import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server as SocketServer } from 'socket.io';

import { RoomManager } from './room-manager.js';
import {
  applyRobeToPlayer,
  applyRobeToSpell,
} from '../shared/spell-system.js';
import {
  MEDITATION_COOLDOWN_MS,
  cancelTyping,
  commitTyping,
  segmentGraphemes,
  startMeditationTyping,
  startSpellTyping,
} from '../shared/typing-system.js';
import {
  applyMeditationMana,
  completeDuelCast,
  createDuelSimulation,
  failDuelMeditation,
  stepDuelSimulation,
} from '../shared/duel-simulation.js';

const PROJECT_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const PUBLIC_ROOT = path.join(PROJECT_ROOT, 'public');
const SHARED_ROOT = path.join(PROJECT_ROOT, 'shared');
const DEFAULT_COUNTDOWN_MS = 3000;
const TYPING_TOKEN_CAPACITY = 3;
const TYPING_TOKENS_PER_SECOND = 30;

const MIME_TYPES = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.html', 'text/html; charset=utf-8'],
  ['.ico', 'image/x-icon'],
  ['.jpeg', 'image/jpeg'],
  ['.jpg', 'image/jpeg'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.webp', 'image/webp'],
]);

function safeName(value) {
  const name = typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f]/g, '').normalize('NFC').trim().slice(0, 12)
    : '';
  return name || '이름 없는 마도사';
}

function publicSpell(spell, includeIncantation) {
  if (!spell) return null;
  const value = {
    id: spell.id,
    name: spell.name,
    element: spell.element,
    grade: spell.grade,
    manaCost: spell.manaCost,
    damage: spell.damage,
    visualScale: spell.visualScale,
    graphemeCount: spell.graphemeCount,
  };
  if (includeIncantation) value.incantation = spell.incantation;
  return value;
}

export function clientRoom(room, viewerId = null) {
  if (!room) return null;
  return {
    id: room.code,
    code: room.code,
    title: room.title,
    locked: Boolean(room.passwordHash),
    hostId: room.hostId,
    phase: room.phase,
    started: room.started,
    countdownEndsAt: room.countdownEndsAt,
    durationMs: room.countdownDurationMs ?? DEFAULT_COUNTDOWN_MS,
    players: room.players.map((player) => ({
      id: player.id,
      name: player.name,
      connected: player.connected,
      ready: player.ready,
      robeId: player.robeId,
      spells: player.spells.map((spell) => publicSpell(spell, player.id === viewerId)),
    })),
    robeStock: room.robeStock.map(({ id, reservedBy }) => ({
      id,
      soldOut: Boolean(reservedBy),
      selectedBySelf: reservedBy === viewerId,
    })),
    createdAt: room.createdAt,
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
      'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      'content-type': MIME_TYPES.get(path.extname(filePath)) ?? 'application/octet-stream',
      'cross-origin-resource-policy': 'same-origin',
      'permissions-policy': 'camera=(), microphone=(), geolocation=()',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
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
    // A client acknowledgement is untrusted application code.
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
  return {
    left: Boolean(source.left),
    right: Boolean(source.right),
    jump: Boolean(source.jump),
    dash: Boolean(source.dash),
  };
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

function publicTyping(typing) {
  if (!typing) return null;
  const targetCharacters = typing.targetGraphemes ?? segmentGraphemes(typing.target);
  const offset = typing.kind === 'meditation' ? typing.offset % targetCharacters.length : 0;
  const rotated = offset
    ? [...targetCharacters.slice(offset), ...targetCharacters.slice(0, offset)]
    : [...targetCharacters];
  return {
    id: typing.typingId,
    mode: typing.kind,
    target: rotated.join(''),
    progress: typing.kind === 'meditation'
      ? typing.progress % targetCharacters.length
      : typing.progress,
    seq: typing.lastSeq,
    spellId: typing.spellId ?? null,
    active: typing.active,
    reset: typing.reset,
  };
}

function cloneProjectile(projectile) {
  return { ...projectile };
}

function cloneEffect(effect) {
  return { ...effect };
}

export function clientSnapshot(session, viewerId) {
  const { state } = session;
  const selfState = state.players.find(({ id }) => id === viewerId);
  if (!selfState) return null;
  const players = state.players.map((player) => {
    const typing = session.typing.get(player.id);
    const castingSpell = typing?.kind === 'spell'
      ? state.spellCatalog[typing.spellId]
      : null;
    return {
      id: player.id,
      name: player.name,
      x: player.x,
      y: player.y,
      width: player.width,
      height: player.height,
      velocityX: player.velocityX,
      velocityY: player.velocityY,
      facing: player.facing,
      onGround: player.onGround,
      hp: player.hp,
      maxHp: player.maxHp,
      mana: player.id === viewerId ? player.mana : undefined,
      maxMana: player.id === viewerId ? player.maxMana : undefined,
      state: player.state,
      robeId: player.robeId,
      dashCooldown: player.id === viewerId ? player.dashCooldown : undefined,
      meditationCooldown: player.id === viewerId ? player.meditationCooldown : undefined,
      castingElement: castingSpell?.element,
      castingGrade: castingSpell?.grade,
      castingProgress: typing
        ? typing.progress / Math.max(1, typing.targetGraphemes.length)
        : 0,
    };
  });
  const self = players.find(({ id }) => id === viewerId);
  self.spells = session.loadouts.get(viewerId).map((spell) => publicSpell(spell, true));
  self.typing = publicTyping(session.typing.get(viewerId));
  return {
    sessionId: session.id,
    roomCode: session.code,
    tick: state.tick,
    status: state.status,
    winnerId: state.winnerId,
    endReason: state.endReason,
    timeRemaining: state.timeRemaining,
    arena: state.arena,
    self,
    players,
    projectiles: state.projectiles.map(cloneProjectile),
    effects: state.effects.map(cloneEffect),
  };
}

export async function startServer({
  port = 3000,
  host = '127.0.0.1',
  tickRate = 30,
  disconnectGraceMs = 5000,
  finishedSessionTtlMs = 120000,
  rematchReturnDelayMs = 5000,
  preparationCountdownMs = DEFAULT_COUNTDOWN_MS,
  roomIpRateLimit = 12,
  roomIpRateWindowMs = 10000,
  roomIpRateMaxEntries = 2048,
} = {}) {
  const rooms = new RoomManager();
  const sessions = new Map();
  const pendingDisconnects = new Map();
  const countdownTimers = new Map();
  const safeTickRate = Math.max(10, Math.min(60, Number(tickRate) || 30));
  const tickSeconds = 1 / safeTickRate;
  const safeDisconnectGraceMs = Math.max(0, Number(disconnectGraceMs) || 0);
  const safeFinishedSessionTtlMs = Math.max(1000, Number(finishedSessionTtlMs) || 120000);
  const requestedRematchDelay = Number(rematchReturnDelayMs);
  const safeRematchReturnDelayMs = Math.min(
    safeFinishedSessionTtlMs,
    Number.isFinite(requestedRematchDelay) ? Math.max(0, requestedRematchDelay) : 5000,
  );
  const safePreparationCountdownMs = Math.max(0, Number(preparationCountdownMs) || 0);
  const roomIpRateLimiter = createIpRateLimiter({
    limit: roomIpRateLimit,
    windowMs: roomIpRateWindowMs,
    maxEntries: roomIpRateMaxEntries,
  });
  const httpServer = createServer({ maxHeaderSize: 32 * 1024 }, (request, response) => {
    let pathname = '';
    try {
      pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
    } catch {
      response.writeHead(400).end('Bad request');
      return;
    }
    if (pathname === '/api/lobbies') {
      if (!['GET', 'HEAD'].includes(request.method ?? 'GET')) {
        response.writeHead(405, { allow: 'GET, HEAD' }).end('Method not allowed');
        return;
      }
      const body = JSON.stringify({ ok: true, lobbies: rooms.listLobbies() });
      response.writeHead(200, {
        'cache-control': 'no-store',
        'content-type': 'application/json; charset=utf-8',
        'x-content-type-options': 'nosniff',
      });
      response.end(request.method === 'HEAD' ? undefined : body);
      return;
    }
    void serveStatic(request, response);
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

  function broadcastLobby(room) {
    if (!room) return;
    for (const player of room.players) {
      if (player.connected) io.to(player.id).emit('lobby-state', clientRoom(room, player.id));
    }
    io.emit('lobby-list', { ok: true, lobbies: rooms.listLobbies() });
  }

  function broadcastCountdown(room) {
    for (const player of room.players) {
      if (player.connected) {
        io.to(player.id).emit('countdown-started', clientRoom(room, player.id));
      }
    }
  }

  function sendSnapshot(session, playerId, eventName = 'snapshot') {
    const snapshot = clientSnapshot(session, playerId);
    if (!snapshot) return;
    if (eventName === 'game-start') {
      io.to(playerId).emit('game-start', {
        room: clientRoom(session.room, playerId),
        snapshot,
      });
      return;
    }
    io.to(playerId).emit(eventName, snapshot);
  }

  function sendSessionSnapshots(session, eventName = 'snapshot') {
    for (const player of session.state.players) sendSnapshot(session, player.id, eventName);
  }

  function cancelCountdownTimer(code) {
    const pending = countdownTimers.get(code);
    if (!pending) return;
    clearTimeout(pending.timer);
    countdownTimers.delete(code);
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
    io.emit('lobby-list', { ok: true, lobbies: rooms.listLobbies() });
  }

  function returnSessionToLobby(code, session) {
    if (sessions.get(code) !== session) return;
    sessions.delete(code);
    const existingRoom = rooms.getRoom(code);
    if (!existingRoom) return;
    const room = rooms.resetForRematch(code);
    for (const player of room.players) {
      if (!player.connected) continue;
      io.to(player.id).emit('rematch-ready', clientRoom(room, player.id));
    }
    broadcastLobby(room);
  }

  function createGameSession(room) {
    const loadouts = new Map();
    const simulationPlayers = [];
    const spellCatalog = [];
    for (const roomPlayer of room.players) {
      const runtimePlayer = applyRobeToPlayer({
        id: roomPlayer.id,
        name: roomPlayer.name,
        maxHp: 100,
        hp: 100,
        maxMana: 100,
        startingMana: 60,
      }, roomPlayer.robeId);
      simulationPlayers.push(runtimePlayer);
      const runtimeSpells = roomPlayer.spells.map((spell, index) => {
        const enhanced = applyRobeToSpell(spell, roomPlayer.robeId);
        return {
          ...enhanced,
          id: `${roomPlayer.id}:${index}:${spell.id}`,
          sourceId: spell.id,
        };
      });
      loadouts.set(roomPlayer.id, runtimeSpells);
      spellCatalog.push(...runtimeSpells);
    }

    const session = {
      id: randomUUID(),
      code: room.code,
      room,
      state: createDuelSimulation(simulationPlayers, { spellCatalog, roundSeconds: 180 }),
      loadouts,
      inputs: {},
      typing: new Map(),
      typingPacing: new Map(),
      meditationOffsets: new Map(),
      finishedAt: null,
      resultSent: false,
    };
    sessions.set(room.code, session);
    io.emit('lobby-list', { ok: true, lobbies: rooms.listLobbies() });
    sendSessionSnapshots(session, 'game-start');
    return session;
  }

  function maybeStartCountdown(room) {
    if (!room || room.phase !== 'preparing' || !rooms.allHumansReady(room.code)) return room;
    const countdown = rooms.beginCountdown(room.code, {
      countdownMs: safePreparationCountdownMs,
    });
    countdown.countdownDurationMs = safePreparationCountdownMs;
    const generation = countdown.countdownGeneration;
    broadcastLobby(countdown);
    broadcastCountdown(countdown);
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

  function sessionFor(socket) {
    return sessions.get(socket.data.roomCode) ?? null;
  }

  function activePlayer(session, socket) {
    return session?.state.players.find(({ id }) => id === socket.id) ?? null;
  }

  function transitionImmediately(session, playerId, input) {
    stepDuelSimulation(session.state, { [playerId]: input }, 0.000001);
  }

  function resetTypingPacing(session, playerId) {
    session.typingPacing.set(playerId, {
      tokens: TYPING_TOKEN_CAPACITY,
      updatedAt: Date.now(),
    });
  }

  function consumeTypingToken(session, playerId) {
    const now = Date.now();
    const current = session.typingPacing.get(playerId) ?? {
      tokens: TYPING_TOKEN_CAPACITY,
      updatedAt: now,
    };
    const elapsedSeconds = Math.max(0, now - current.updatedAt) / 1000;
    const tokens = Math.min(
      TYPING_TOKEN_CAPACITY,
      current.tokens + elapsedSeconds * TYPING_TOKENS_PER_SECOND,
    );
    if (tokens < 1) {
      session.typingPacing.set(playerId, { tokens, updatedAt: now });
      return false;
    }
    session.typingPacing.set(playerId, { tokens: tokens - 1, updatedAt: now });
    return true;
  }

  function clearInterruptedTyping(session) {
    for (const [playerId, typing] of session.typing) {
      const player = session.state.players.find(({ id }) => id === playerId);
      const expectedState = typing.kind === 'spell' ? 'casting' : 'meditating';
      if (player?.state === expectedState && session.state.status === 'playing') continue;
      const cancelled = cancelTyping(typing, 'interrupted');
      if (typing.kind === 'meditation' && Number.isSafeInteger(cancelled.resumeOffset)) {
        session.meditationOffsets.set(playerId, cancelled.resumeOffset);
      }
      session.typing.delete(playerId);
      session.typingPacing.delete(playerId);
      io.to(playerId).emit('typing-ended', {
        reason: 'interrupted', typingId: typing.typingId, sessionId: session.id, roomCode: session.code,
      });
    }
  }

  function finalizePlayerLeave(code, playerId) {
    if (!code) return;
    const session = sessions.get(code);
    if (session) {
      delete session.inputs[playerId];
      session.typing.delete(playerId);
      session.typingPacing.delete(playerId);
      const departed = session.state.players.find(({ id }) => id === playerId);
      const opponent = session.state.players.find(({ id }) => id !== playerId);
      if (session.state.status === 'playing' && departed && opponent) {
        departed.hp = 0;
        departed.state = 'defeated';
        session.state.status = 'finished';
        session.state.winnerId = opponent.id;
        session.state.endReason = 'disconnect';
        session.finishedAt = Date.now();
        sendSessionSnapshots(session);
      }
    }
    const room = rooms.leaveRoom(code, playerId);
    if (!room) {
      destroyRoom(code);
      return;
    }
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
    socket.emit('lobby-list', { ok: true, lobbies: rooms.listLobbies() });
    socket.on('list-lobbies', (payload = {}, acknowledge) => {
      const reply = typeof payload === 'function' ? payload : acknowledge;
      safeAcknowledge(reply, { ok: true, lobbies: rooms.listLobbies() });
    });

    const recovered = pendingDisconnects.get(socket.id);
    if (recovered) {
      clearTimeout(recovered.timer);
      pendingDisconnects.delete(socket.id);
    }
    if (socket.data.roomCode) {
      try {
        const room = rooms.setConnected(socket.data.roomCode, socket.id, true);
        broadcastLobby(room);
        const session = sessions.get(room.code);
        if (session) sendSnapshot(session, socket.id, 'game-start');
      } catch {
        socket.data.roomCode = null;
      }
    }

    const createLobby = (payload = {}, acknowledge) => {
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
        const previousCode = socket.data.roomCode;
        if (previousCode) leaveCurrentRoom(socket);
        const room = rooms.createRoom(
          { id: socket.id, name: safeName(source.name) },
          { title: source.title, password: source.password },
        );
        socket.data.roomCode = room.code;
        socket.join(room.code);
        safeAcknowledge(reply, { ok: true, room: clientRoom(room, socket.id) });
        broadcastLobby(room);
      } catch (error) {
        safeAcknowledge(reply, { ok: false, error: errorMessage(error) });
      }
    };
    socket.on('create-room', createLobby);
    socket.on('create-lobby', createLobby);

    const joinLobby = (payload = {}, acknowledge) => {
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
        const lobbyId = source.lobbyId ?? source.id ?? source.code;
        const previousCode = socket.data.roomCode;
        if (previousCode && previousCode !== String(lobbyId ?? '').trim().toUpperCase()) {
          leaveCurrentRoom(socket);
        }
        const room = rooms.joinRoom(
          lobbyId,
          { id: socket.id, name: safeName(source.name) },
          { password: source.password },
        );
        cancelCountdownTimer(room.code);
        socket.data.roomCode = room.code;
        socket.join(room.code);
        safeAcknowledge(reply, { ok: true, room: clientRoom(room, socket.id) });
        broadcastLobby(room);
      } catch (error) {
        safeAcknowledge(reply, { ok: false, error: errorMessage(error) });
      }
    };
    socket.on('join-room', joinLobby);
    socket.on('join-lobby', joinLobby);

    socket.on('update-preparation', (payload = {}, acknowledge) => {
      const reply = typeof payload === 'function' ? payload : acknowledge;
      if (!withinRateLimit(socket, 'preparation', 30, 10000)) {
        safeAcknowledge(reply, { ok: false, error: '준비 변경이 너무 빠릅니다.' });
        return;
      }
      try {
        const code = socket.data.roomCode;
        const room = rooms.updatePreparation(code, socket.id, payload);
        cancelCountdownTimer(code);
        safeAcknowledge(reply, { ok: true, room: clientRoom(room, socket.id) });
        broadcastLobby(room);
      } catch (error) {
        safeAcknowledge(reply, { ok: false, error: errorMessage(error) });
      }
    });

    socket.on('reserve-robe', (payload = {}, acknowledge) => {
      const reply = typeof payload === 'function' ? payload : acknowledge;
      const source = payload && typeof payload === 'object' && !Array.isArray(payload)
        ? payload
        : {};
      if (!withinRateLimit(socket, 'preparation', 30, 10000)) {
        safeAcknowledge(reply, { ok: false, error: '로브 구매가 너무 빠릅니다.' });
        return;
      }
      try {
        const code = socket.data.roomCode;
        const room = rooms.reserveRobe(code, socket.id, source.robeId);
        cancelCountdownTimer(code);
        safeAcknowledge(reply, { ok: true, room: clientRoom(room, socket.id) });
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
      if (!withinRateLimit(socket, 'preparation', 30, 10000)) {
        safeAcknowledge(reply, { ok: false, error: '준비 변경이 너무 빠릅니다.' });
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

    socket.on('start-game', (_payload = {}, acknowledge) => {
      safeAcknowledge(acknowledge, {
        ok: false,
        error: '두 플레이어가 준비를 완료하면 자동으로 시작합니다.',
      });
    });

    socket.on('input', (payload = {}) => {
      const session = sessionFor(socket);
      if (!session || session.state.status !== 'playing') return;
      if (!withinRateLimit(socket, 'input', 100, 1000)) return;
      session.inputs[socket.id] = sanitizeInput(payload);
    });

    socket.on('start-cast', (payload = {}, acknowledge) => {
      const reply = typeof payload === 'function' ? payload : acknowledge;
      const source = payload && typeof payload === 'object' && !Array.isArray(payload)
        ? payload
        : {};
      if (!withinRateLimit(socket, 'actions', 60, 10000)) {
        safeAcknowledge(reply, { ok: false, error: '행동 요청이 너무 빠릅니다.' });
        return;
      }
      try {
        const session = sessionFor(socket);
        const player = activePlayer(session, socket);
        if (!session || !player || session.state.status !== 'playing') throw new Error('진행 중인 결투가 없습니다.');
        if (session.typing.has(socket.id) || player.state !== 'mobile') throw new Error('지금은 새 영창을 시작할 수 없습니다.');
        const slot = Number(source.slot);
        if (!Number.isInteger(slot) || slot < 0 || slot >= 5) throw new Error('주문 슬롯이 올바르지 않습니다.');
        const spell = session.loadouts.get(socket.id)?.[slot];
        if (!spell) throw new Error('해당 슬롯에 주문이 없습니다.');
        if (player.mana < spell.manaCost) throw new Error('마나가 부족합니다.');
        transitionImmediately(session, socket.id, { castSpellId: spell.id });
        if (player.state !== 'casting') throw new Error('영창을 시작하지 못했습니다.');
        const typing = startSpellTyping(spell);
        session.typing.set(socket.id, typing);
        resetTypingPacing(session, socket.id);
        const response = publicTyping(typing);
        io.to(socket.id).emit('typing-state', {
          ...response, sessionId: session.id, roomCode: session.code,
        });
        safeAcknowledge(reply, { ok: true, typing: response });
      } catch (error) {
        safeAcknowledge(reply, { ok: false, error: errorMessage(error) });
      }
    });

    socket.on('start-meditation', (payload = {}, acknowledge) => {
      const reply = typeof payload === 'function' ? payload : acknowledge;
      if (!withinRateLimit(socket, 'actions', 60, 10000)) {
        safeAcknowledge(reply, { ok: false, error: '행동 요청이 너무 빠릅니다.' });
        return;
      }
      try {
        const session = sessionFor(socket);
        const player = activePlayer(session, socket);
        if (!session || !player || session.state.status !== 'playing') throw new Error('진행 중인 결투가 없습니다.');
        if (session.typing.has(socket.id) || player.state !== 'mobile') throw new Error('지금은 명상을 시작할 수 없습니다.');
        if (player.meditationCooldown > 0) throw new Error('명상 쿨타임이 남아 있습니다.');
        transitionImmediately(session, socket.id, { meditate: true });
        if (player.state !== 'meditating') throw new Error('명상을 시작하지 못했습니다.');
        const typing = startMeditationTyping({
          offset: session.meditationOffsets.get(socket.id) ?? 0,
        });
        session.typing.set(socket.id, typing);
        resetTypingPacing(session, socket.id);
        const response = publicTyping(typing);
        io.to(socket.id).emit('typing-state', {
          ...response, sessionId: session.id, roomCode: session.code,
        });
        safeAcknowledge(reply, { ok: true, typing: response });
      } catch (error) {
        safeAcknowledge(reply, { ok: false, error: errorMessage(error) });
      }
    });

    socket.on('typing-commit', (payload = {}, acknowledge) => {
      const reply = typeof payload === 'function' ? payload : acknowledge;
      if (!withinRateLimit(socket, 'typing', 240, 10000)) {
        safeAcknowledge(reply, { ok: false, error: '입력 속도 제한을 초과했습니다.' });
        return;
      }
      try {
        const session = sessionFor(socket);
        const typing = session?.typing.get(socket.id);
        if (!session || !typing) throw new Error('활성화된 영창 또는 명상이 없습니다.');
        if (!consumeTypingToken(session, socket.id)) {
          throw new Error('타자 입력 속도가 너무 빠릅니다. 잠시 후 계속 입력해 주세요.');
        }
        const result = commitTyping(typing, payload);
        if (!result.ok) throw new Error(result.error.message);
        if (result.manaGained === 1) applyMeditationMana(session.state, socket.id, 1);

        if (typing.kind === 'spell' && result.completed) {
          const cast = completeDuelCast(session.state, socket.id, typing.spellId);
          session.typing.delete(socket.id);
          session.typingPacing.delete(socket.id);
          if (!cast.ok) throw new Error('마법 발동 조건이 더 이상 유효하지 않습니다.');
          safeAcknowledge(reply, {
            ok: true,
            completed: true,
            reset: false,
            manaGained: 0,
            typing: null,
          });
          io.to(socket.id).emit('typing-ended', {
            reason: 'completed', typingId: typing.typingId, sessionId: session.id, roomCode: session.code,
          });
          return;
        }

        if (typing.kind === 'meditation' && result.ended) {
          session.meditationOffsets.set(socket.id, result.resumeOffset ?? 0);
          failDuelMeditation(session.state, socket.id, MEDITATION_COOLDOWN_MS / 1000);
          session.typing.delete(socket.id);
          session.typingPacing.delete(socket.id);
          safeAcknowledge(reply, {
            ok: true,
            ended: true,
            reason: 'mistake',
            manaGained: result.manaGained,
            cooldownMs: MEDITATION_COOLDOWN_MS,
            typing: null,
          });
          io.to(socket.id).emit('typing-ended', {
            reason: 'mistake', typingId: typing.typingId, sessionId: session.id, roomCode: session.code,
          });
          return;
        }

        session.typing.set(socket.id, result.state);
        const response = publicTyping(result.state);
        safeAcknowledge(reply, {
          ok: true,
          completed: false,
          ended: false,
          reset: result.reset,
          manaGained: result.manaGained,
          typing: response,
        });
        io.to(socket.id).emit('typing-state', {
          ...response, sessionId: session.id, roomCode: session.code,
        });
      } catch (error) {
        safeAcknowledge(reply, { ok: false, error: errorMessage(error) });
      }
    });

    socket.on('typing-cancel', (payload = {}, acknowledge) => {
      const reply = typeof payload === 'function' ? payload : acknowledge;
      const source = payload && typeof payload === 'object' && !Array.isArray(payload)
        ? payload
        : {};
      if (!withinRateLimit(socket, 'actions', 60, 10000)) {
        safeAcknowledge(reply, { ok: false, error: '행동 요청이 너무 빠릅니다.' });
        return;
      }
      try {
        const session = sessionFor(socket);
        const typing = session?.typing.get(socket.id);
        if (!session || !typing) throw new Error('취소할 영창 또는 명상이 없습니다.');
        if (String(source.typingId ?? '') !== typing.typingId) {
          throw new Error('현재 타자 세션과 일치하지 않는 취소 요청입니다.');
        }
        const cancelled = cancelTyping(typing);
        if (typing.kind === 'meditation' && Number.isSafeInteger(cancelled.resumeOffset)) {
          session.meditationOffsets.set(socket.id, cancelled.resumeOffset);
        }
        session.typing.delete(socket.id);
        session.typingPacing.delete(socket.id);
        transitionImmediately(session, socket.id, { cancel: true });
        safeAcknowledge(reply, { ok: true });
        io.to(socket.id).emit('typing-ended', {
          reason: 'cancelled', typingId: typing.typingId, sessionId: session.id, roomCode: session.code,
        });
      } catch (error) {
        safeAcknowledge(reply, { ok: false, error: errorMessage(error) });
      }
    });

    socket.on('leave-room', () => leaveCurrentRoom(socket));

    socket.on('disconnect', () => {
      const code = socket.data.roomCode;
      if (!code) return;
      try {
        const room = rooms.setConnected(code, socket.id, false);
        cancelCountdownTimer(code);
        broadcastLobby(room);
      } catch {
        return;
      }
      const timer = setTimeout(() => {
        pendingDisconnects.delete(socket.id);
        finalizePlayerLeave(code, socket.id);
      }, safeDisconnectGraceMs);
      timer.unref?.();
      pendingDisconnects.set(socket.id, { code, timer });
    });
  });

  const tickTimer = setInterval(() => {
    const now = Date.now();
    for (const [code, session] of sessions) {
      if (session.state.status === 'playing') {
        stepDuelSimulation(session.state, session.inputs, tickSeconds);
        clearInterruptedTyping(session);
        sendSessionSnapshots(session);
        if (session.state.status === 'finished') {
          session.finishedAt = now;
          session.resultSent = true;
        }
        continue;
      }
      if (!session.resultSent) {
        sendSessionSnapshots(session);
        session.resultSent = true;
        session.finishedAt = now;
      }
      if (session.finishedAt && now - session.finishedAt >= safeRematchReturnDelayMs) {
        returnSessionToLobby(code, session);
      }
    }
  }, 1000 / safeTickRate);
  tickTimer.unref?.();

  await new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(port, host, resolve);
  });
  const address = httpServer.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;

  let closing = null;
  return {
    host,
    port: actualPort,
    io,
    httpServer,
    rooms,
    sessions,
    async close() {
      if (closing) return closing;
      closing = (async () => {
        clearInterval(tickTimer);
        for (const { timer } of countdownTimers.values()) clearTimeout(timer);
        for (const { timer } of pendingDisconnects.values()) clearTimeout(timer);
        countdownTimers.clear();
        pendingDisconnects.clear();
        await new Promise((resolve) => io.close(resolve));
        if (httpServer.listening) {
          await new Promise((resolve) => httpServer.close(resolve));
        }
      })();
      return closing;
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const runtime = await startServer({
    port: Number(process.env.PORT) || 3000,
    host: process.env.HOST || '127.0.0.1',
  });
  console.log(`타자 마법 결투 서버: http://${runtime.host}:${runtime.port}`);
}
