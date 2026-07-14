import { DurableObject } from 'cloudflare:workers';

import {
  ROBE_CATALOG,
  applyRobeToPlayer,
  applyRobeToSpell,
  getRobeById,
  validateSpellLoadout,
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
import {
  createLobbyPasswordVerifier,
  toPublicLobbyRecord,
  verifyLobbyPasswordVerifier,
} from './lobby-security.js';

const ROOM_CAPACITY = 2;
const ROOM_CODE_LENGTH = 6;
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_ROOM_CREATE_ATTEMPTS = 16;
const MAX_BODY_BYTES = 32 * 1024;
const MAX_EVENT_NAME_LENGTH = 64;
const MAX_REQUEST_ID_LENGTH = 64;
const MAX_LOBBY_TITLE_LENGTH = 40;
const MAX_LOBBY_PASSWORD_LENGTH = 64;
const MAX_LISTED_LOBBIES = 100;
const COUNTDOWN_MS = 3000;
const DISCONNECT_GRACE_MS = 5000;
const RESERVATION_TTL_MS = 30000;
const RETURN_TO_LOBBY_DELAY_MS = 5000;
const LOBBY_ENTRY_TTL_MS = 24 * 60 * 60 * 1000;
const ROUND_SECONDS = 180;
const TICK_RATE = 30;
const TICK_SECONDS = 1 / TICK_RATE;
const CHECKPOINT_INTERVAL_MS = 1000;
const TYPING_TOKEN_CAPACITY = 3;
const TYPING_TOKENS_PER_SECOND = 30;
const EDGE_RATE_WINDOW_MS = 10000;
const EDGE_RATE_LIMIT = 12;
const EDGE_RATE_MAX_ENTRIES = 2048;
const OPEN = 1;
const LOBBY_DIRECTORY_NAME = 'global';

const textEncoder = new TextEncoder();
const edgeRateBuckets = new Map();

class HttpError extends Error {
  constructor(status, message, code = 'request_error') {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}

function jsonResponse(payload, status = 200, extraHeaders = {}) {
  const headers = new Headers(extraHeaders);
  headers.set('content-type', 'application/json; charset=utf-8');
  headers.set('cache-control', 'no-store');
  headers.set('x-content-type-options', 'nosniff');
  headers.set('referrer-policy', 'no-referrer');
  return new Response(JSON.stringify(payload), { status, headers });
}

function errorResponse(error) {
  const status = Number.isInteger(error?.status) ? error.status : 500;
  const message = status >= 500 ? 'Internal server error.' : String(error?.message || 'Request failed.');
  const code = status >= 500 ? 'internal_error' : String(error?.code || 'request_error');
  return jsonResponse({ ok: false, error: message, code }, status);
}

function normalizeCode(value) {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

function validCode(value) {
  return new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`).test(value);
}

function randomCode() {
  const values = new Uint8Array(ROOM_CODE_LENGTH);
  crypto.getRandomValues(values);
  let code = '';
  for (const value of values) code += ROOM_CODE_ALPHABET[value % ROOM_CODE_ALPHABET.length];
  return code;
}

function randomToken() {
  const values = new Uint8Array(32);
  crypto.getRandomValues(values);
  let binary = '';
  for (const value of values) binary += String.fromCharCode(value);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function tokenDigest(token) {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(String(token)));
  return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, '0')).join('');
}

function normalizeLobbyPassword(value) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') {
    throw new HttpError(400, 'Lobby password must be a string.', 'invalid_lobby_password');
  }
  const password = value.normalize('NFC');
  if (password.length > MAX_LOBBY_PASSWORD_LENGTH) {
    throw new HttpError(400, 'Lobby password is too long.', 'invalid_lobby_password');
  }
  return password;
}

// Compatibility-only verifier for rooms created before the PBKDF2 format was deployed.
// A successful check immediately replaces these legacy fields with a PBKDF2 verifier.
async function legacyLobbyPasswordDigest(password, salt) {
  return tokenDigest(`wordmagic-lobby-v1\u0000${salt}\u0000${password}`);
}

function equalDigest(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string' || left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

function safeName(value) {
  const name = typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f]/g, '').normalize('NFC').trim().slice(0, 12)
    : '';
  return name || 'Player';
}

function safeLobbyTitle(value, hostName = 'Player') {
  const title = typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f]/g, '').normalize('NFC').trim().slice(0, MAX_LOBBY_TITLE_LENGTH)
    : '';
  return title || `${safeName(hostName)}'s Lobby`;
}

function clientIp(request) {
  return String(
    request.headers.get('cf-connecting-ip')
      || request.headers.get('x-forwarded-for')?.split(',')[0]
      || 'unknown',
  ).trim().slice(0, 128);
}

function isAllowedOrigin(request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

function allowEdgeRequest(key, now = Date.now()) {
  const current = edgeRateBuckets.get(key);
  if (current && now - current.startedAt < EDGE_RATE_WINDOW_MS) {
    current.count += 1;
    return current.count <= EDGE_RATE_LIMIT;
  }
  if (current) edgeRateBuckets.delete(key);
  if (edgeRateBuckets.size >= EDGE_RATE_MAX_ENTRIES) {
    for (const [entryKey, bucket] of edgeRateBuckets) {
      if (now - bucket.startedAt >= EDGE_RATE_WINDOW_MS) edgeRateBuckets.delete(entryKey);
    }
  }
  if (edgeRateBuckets.size >= EDGE_RATE_MAX_ENTRIES) return false;
  edgeRateBuckets.set(key, { startedAt: now, count: 1 });
  return true;
}

async function readJson(request) {
  const declaredLength = Number(request.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    throw new HttpError(413, 'Request body is too large.', 'payload_too_large');
  }
  const body = await request.text();
  if (textEncoder.encode(body).byteLength > MAX_BODY_BYTES) {
    throw new HttpError(413, 'Request body is too large.', 'payload_too_large');
  }
  if (!body) return {};
  let value;
  try {
    value = JSON.parse(body);
  } catch {
    throw new HttpError(400, 'Request body must be valid JSON.', 'invalid_json');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, 'Request body must be a JSON object.', 'invalid_payload');
  }
  return value;
}

function roomStub(env, code) {
  return env.ROOMS.get(env.ROOMS.idFromName(code));
}

function lobbyDirectoryStub(env) {
  return env.LOBBIES.get(env.LOBBIES.idFromName(LOBBY_DIRECTORY_NAME));
}

function webSocketUrl(code, token) {
  return `/api/rooms/${encodeURIComponent(code)}/websocket?token=${encodeURIComponent(token)}`;
}

function withWebSocketUrl(payload) {
  if (!payload?.ok || !payload.code || !payload.token) return payload;
  return { ...payload, webSocketUrl: webSocketUrl(payload.code, payload.token) };
}

async function createRoom(request, env) {
  const body = await readJson(request);
  const ip = clientIp(request);
  if (!allowEdgeRequest(`create:${ip}`)) {
    throw new HttpError(429, 'Too many room requests. Try again shortly.', 'rate_limited');
  }

  for (let attempt = 0; attempt < MAX_ROOM_CREATE_ATTEMPTS; attempt += 1) {
    const code = randomCode();
    const response = await roomStub(env, code).fetch('https://room.internal/internal/create', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        code,
        name: body.name,
        title: body.title ?? body.lobbyName,
        password: body.password,
        ip,
      }),
    });
    if (response.status === 409) continue;
    const payload = await response.json();
    return jsonResponse(withWebSocketUrl(payload), response.status);
  }
  throw new HttpError(503, 'Could not allocate a room code. Try again.', 'room_code_unavailable');
}

async function joinRoom(request, env, code) {
  const body = await readJson(request);
  const ip = clientIp(request);
  if (!allowEdgeRequest(`join:${ip}`)) {
    throw new HttpError(429, 'Too many room requests. Try again shortly.', 'rate_limited');
  }
  const response = await roomStub(env, code).fetch('https://room.internal/internal/join', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: body.name, password: body.password, ip }),
  });
  const payload = await response.json();
  return jsonResponse(withWebSocketUrl(payload), response.status);
}

async function listLobbies(request, env) {
  const ip = clientIp(request);
  if (!allowEdgeRequest(`list:${ip}`)) {
    throw new HttpError(429, 'Too many lobby list requests. Try again shortly.', 'rate_limited');
  }
  const response = await lobbyDirectoryStub(env).fetch('https://lobbies.internal/internal/lobbies');
  const payload = await response.json();
  return jsonResponse(payload, response.status);
}

async function cancelReservation(request, env, code) {
  const body = await readJson(request);
  const response = await roomStub(env, code).fetch('https://room.internal/internal/reservation', {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ playerId: body.playerId, token: body.token }),
  });
  const payload = await response.json();
  return jsonResponse(payload, response.status);
}

async function routeApi(request, env, url) {
  if (!isAllowedOrigin(request)) {
    throw new HttpError(403, 'Cross-origin requests are not allowed.', 'origin_rejected');
  }
  if (url.pathname === '/api/health') {
    if (request.method !== 'GET') throw new HttpError(405, 'Method not allowed.', 'method_not_allowed');
    return jsonResponse({ ok: true, service: 'typing-magic-duel', runtime: 'cloudflare-workers' });
  }
  if (url.pathname === '/api/lobbies') {
    if (request.method === 'GET') return listLobbies(request, env);
    if (request.method === 'POST') return createRoom(request, env);
    throw new HttpError(405, 'Method not allowed.', 'method_not_allowed');
  }
  if (url.pathname === '/api/rooms') {
    if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed.', 'method_not_allowed');
    return createRoom(request, env);
  }

  const lobbyJoinMatch = url.pathname.match(/^\/api\/lobbies\/([^/]+)\/join$/);
  if (lobbyJoinMatch) {
    if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed.', 'method_not_allowed');
    const code = normalizeCode(decodeURIComponent(lobbyJoinMatch[1]));
    if (!validCode(code)) throw new HttpError(400, 'Invalid lobby id.', 'invalid_lobby_id');
    return joinRoom(request, env, code);
  }

  const match = url.pathname.match(/^\/api\/rooms\/([^/]+)\/(join|websocket|reservation)$/);
  if (!match) throw new HttpError(404, 'API route not found.', 'not_found');
  const code = normalizeCode(decodeURIComponent(match[1]));
  if (!validCode(code)) throw new HttpError(400, 'Invalid room code.', 'invalid_room_code');

  if (match[2] === 'join') {
    if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed.', 'method_not_allowed');
    return joinRoom(request, env, code);
  }

  if (match[2] === 'reservation') {
    if (request.method !== 'DELETE') throw new HttpError(405, 'Method not allowed.', 'method_not_allowed');
    return cancelReservation(request, env, code);
  }

  if (request.method !== 'GET' || request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
    throw new HttpError(426, 'A WebSocket upgrade is required.', 'upgrade_required');
  }
  const ip = clientIp(request);
  if (!allowEdgeRequest(`websocket:${ip}`)) {
    throw new HttpError(429, 'Too many connection attempts. Try again shortly.', 'rate_limited');
  }
  return roomStub(env, code).fetch(request);
}

function secureAssetResponse(response, pathname) {
  const headers = new Headers(response.headers);
  headers.set('x-content-type-options', 'nosniff');
  headers.set('x-frame-options', 'DENY');
  headers.set('referrer-policy', 'no-referrer');
  headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=()');
  headers.set('cross-origin-resource-policy', 'same-origin');
  headers.set(
    'content-security-policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' wss:; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  );
  if (pathname === '/' || pathname.endsWith('.html')) headers.set('cache-control', 'no-cache');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/api/')) return await routeApi(request, env, url);
      const response = await env.ASSETS.fetch(request);
      return secureAssetResponse(response, url.pathname);
    } catch (error) {
      console.error('request failed', error instanceof Error ? error.message : error);
      return errorResponse(error);
    }
  },
};

function publicSpell(spell, includeIncantation) {
  if (!spell) return null;
  const result = {
    id: spell.id,
    name: spell.name,
    element: spell.element,
    grade: spell.grade,
    manaCost: spell.manaCost,
    damage: spell.damage,
    visualScale: spell.visualScale,
    graphemeCount: spell.graphemeCount,
  };
  if (includeIncantation) result.incantation = spell.incantation;
  return result;
}

function publicTyping(typing) {
  if (!typing) return null;
  const targetCharacters = typing.targetGraphemes ?? segmentGraphemes(typing.target);
  const offset = typing.kind === 'meditation' && targetCharacters.length > 0
    ? typing.offset % targetCharacters.length
    : 0;
  const rotated = offset
    ? [...targetCharacters.slice(offset), ...targetCharacters.slice(0, offset)]
    : [...targetCharacters];
  return {
    id: typing.typingId,
    mode: typing.kind,
    target: rotated.join(''),
    progress: typing.kind === 'meditation' && targetCharacters.length > 0
      ? typing.progress % targetCharacters.length
      : typing.progress,
    seq: typing.lastSeq,
    spellId: typing.spellId ?? null,
    active: typing.active,
    reset: typing.reset,
  };
}

function sanitizeInput(payload = {}) {
  const source = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
  return {
    left: Boolean(source.left),
    right: Boolean(source.right),
    jump: Boolean(source.jump),
    dash: Boolean(source.dash),
  };
}

function cloneSpell(spell) {
  return { ...spell };
}

function createRobeStock() {
  return ROBE_CATALOG.map(({ id }) => ({ id, reservedBy: null }));
}

function serializeSession(session) {
  if (!session) return null;
  return {
    ...session,
    loadouts: [...session.loadouts.entries()],
    typing: [...session.typing.entries()],
    typingPacing: [...session.typingPacing.entries()],
    meditationOffsets: [...session.meditationOffsets.entries()],
  };
}

function hydrateSession(session) {
  if (!session) return null;
  return {
    ...session,
    inputs: session.inputs && typeof session.inputs === 'object' ? session.inputs : {},
    loadouts: new Map(session.loadouts ?? []),
    typing: new Map(session.typing ?? []),
    typingPacing: new Map(session.typingPacing ?? []),
    meditationOffsets: new Map(session.meditationOffsets ?? []),
  };
}

export class LobbyDirectory extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
    this.lobbies = {};
    this.ready = this.ctx.blockConcurrencyWhile(async () => {
      const stored = await this.ctx.storage.get('lobbies');
      this.lobbies = stored && typeof stored === 'object' ? stored : {};
    });
  }

  async fetch(request) {
    await this.ready;
    const url = new URL(request.url);
    try {
      if (url.hostname !== 'lobbies.internal' || url.pathname !== '/internal/lobbies') {
        throw new HttpError(404, 'Lobby directory route not found.', 'not_found');
      }
      if (request.method === 'GET') return await this.listLobbies();
      if (request.method === 'POST') return await this.upsertLobby(await readJson(request));
      if (request.method === 'DELETE') return await this.removeLobby(await readJson(request));
      throw new HttpError(405, 'Method not allowed.', 'method_not_allowed');
    } catch (error) {
      console.error('lobby directory request failed', error instanceof Error ? error.message : error);
      return errorResponse(error);
    }
  }

  async listLobbies() {
    const now = Date.now();
    let changed = false;
    for (const [id, lobby] of Object.entries(this.lobbies)) {
      if (!lobby || now - Number(lobby.updatedAt || 0) > LOBBY_ENTRY_TTL_MS) {
        delete this.lobbies[id];
        changed = true;
      }
    }
    if (changed) await this.ctx.storage.put('lobbies', this.lobbies);

    const lobbies = Object.values(this.lobbies)
      .filter(({ phase }) => phase !== 'playing')
      .sort((left, right) => Number(left.createdAt) - Number(right.createdAt))
      .map(toPublicLobbyRecord);
    return jsonResponse({ ok: true, lobbies });
  }

  async upsertLobby(payload) {
    const id = normalizeCode(payload.id);
    if (!validCode(id)) throw new HttpError(400, 'Invalid lobby id.', 'invalid_lobby_id');

    const existing = this.lobbies[id];
    if (!existing && Object.keys(this.lobbies).length >= MAX_LISTED_LOBBIES) {
      const oldest = Object.values(this.lobbies)
        .sort((left, right) => Number(left.updatedAt) - Number(right.updatedAt))[0];
      if (oldest?.id) delete this.lobbies[oldest.id];
    }

    const playerCount = Math.max(0, Math.min(ROOM_CAPACITY, Number(payload.playerCount) || 0));
    const phase = ['preparing', 'countdown', 'playing', 'finished'].includes(payload.phase)
      ? payload.phase
      : 'preparing';
    this.lobbies[id] = {
      id,
      title: safeLobbyTitle(payload.title, payload.hostName),
      hostName: safeName(payload.hostName),
      playerCount,
      connectedPlayers: Math.max(0, Math.min(playerCount, Number(payload.connectedPlayers) || 0)),
      capacity: ROOM_CAPACITY,
      locked: Boolean(payload.locked),
      phase,
      joinable: phase === 'preparing' && playerCount < ROOM_CAPACITY,
      createdAt: Number(existing?.createdAt || payload.createdAt || Date.now()),
      updatedAt: Date.now(),
    };
    await this.ctx.storage.put('lobbies', this.lobbies);
    return jsonResponse({ ok: true });
  }

  async removeLobby(payload) {
    const id = normalizeCode(payload.id);
    if (validCode(id) && this.lobbies[id]) {
      delete this.lobbies[id];
      await this.ctx.storage.put('lobbies', this.lobbies);
    }
    return jsonResponse({ ok: true });
  }
}

export class DuelRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
    this.env = env;
    this.room = null;
    this.session = null;
    this.httpRateLimits = new Map();
    this.tickTimer = null;
    this.lastCheckpointAt = 0;
    this.persistChain = Promise.resolve();
    this.mutationTail = Promise.resolve();
    this.ready = this.ctx.blockConcurrencyWhile(async () => {
      const stored = await this.ctx.storage.get('state');
      if (stored?.room) {
        this.room = stored.room;
        this.session = hydrateSession(stored.session);
        this.httpRateLimits = new Map(stored.httpRateLimits ?? []);
      }
      const reconciled = this.reconcileConnectedSockets();
      if (this.session?.state?.status === 'playing') this.startGameLoop();
      if (reconciled) {
        await this.persist();
        await this.scheduleNextAlarm();
      }
    });
  }

  async fetch(request) {
    await this.ready;
    const url = new URL(request.url);
    try {
      if (url.hostname === 'room.internal' && url.pathname === '/internal/create') {
        if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed.', 'method_not_allowed');
        const payload = await readJson(request);
        return await this.runMutation(() => this.initializeRoom(payload));
      }
      if (url.hostname === 'room.internal' && url.pathname === '/internal/join') {
        if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed.', 'method_not_allowed');
        const payload = await readJson(request);
        return await this.runMutation(() => this.reserveJoin(payload));
      }
      if (url.hostname === 'room.internal' && url.pathname === '/internal/reservation') {
        if (request.method !== 'DELETE') throw new HttpError(405, 'Method not allowed.', 'method_not_allowed');
        const payload = await readJson(request);
        return await this.runMutation(() => this.cancelReservation(payload));
      }
      if (url.pathname.endsWith('/websocket')) {
        return await this.runMutation(() => this.acceptConnection(request, url));
      }
      throw new HttpError(404, 'Room route not found.', 'not_found');
    } catch (error) {
      console.error('room request failed', error instanceof Error ? error.message : error);
      return errorResponse(error);
    }
  }

  runMutation(operation) {
    const result = this.mutationTail.then(operation, operation);
    this.mutationTail = result.then(() => undefined, () => undefined);
    return result;
  }

  async initializeRoom(payload) {
    if (this.room) throw new HttpError(409, 'Room code already exists.', 'room_exists');
    const code = normalizeCode(payload.code);
    if (!validCode(code)) throw new HttpError(400, 'Invalid room code.', 'invalid_room_code');
    this.assertHttpRate(payload.ip, 'create');
    const password = normalizeLobbyPassword(payload.password);
    const passwordVerifier = password ? await createLobbyPasswordVerifier(password) : null;
    const credentials = await this.createPlayer(payload.name);
    this.room = {
      code,
      title: safeLobbyTitle(payload.title, credentials.player.name),
      locked: Boolean(password),
      passwordVerifier,
      hostId: credentials.player.id,
      players: [credentials.player],
      robeStock: createRobeStock(),
      phase: 'preparing',
      started: false,
      countdownEndsAt: null,
      countdownDurationMs: COUNTDOWN_MS,
      countdownGeneration: 0,
      returnToLobbyAt: null,
      createdAt: Date.now(),
    };
    await this.persist();
    await this.scheduleNextAlarm();
    await this.syncDirectory();
    return jsonResponse({
      ok: true,
      code,
      playerId: credentials.player.id,
      token: credentials.token,
      room: this.clientRoom(credentials.player.id),
    }, 201);
  }

  async reserveJoin(payload) {
    if (!this.room) throw new HttpError(404, 'Room not found.', 'room_not_found');
    this.assertHttpRate(payload.ip, 'join');
    this.removeExpiredReservations(Date.now());
    if (!this.room) throw new HttpError(404, 'Room reservation expired.', 'room_not_found');
    if (this.room.phase !== 'preparing' && this.room.phase !== 'countdown') {
      throw new HttpError(409, 'Lobby is not accepting players.', 'room_started');
    }
    if (this.room.players.length >= ROOM_CAPACITY) throw new HttpError(409, 'Room is full.', 'room_full');
    await this.verifyLobbyPassword(payload.password);
    this.cancelCountdown();
    const credentials = await this.createPlayer(payload.name);
    this.room.players.push(credentials.player);
    await this.persist();
    await this.scheduleNextAlarm();
    this.broadcastLobby();
    return jsonResponse({
      ok: true,
      code: this.room.code,
      playerId: credentials.player.id,
      token: credentials.token,
      room: this.clientRoom(credentials.player.id),
    });
  }

  async verifyLobbyPassword(value) {
    if (!this.room?.locked) return;
    const password = normalizeLobbyPassword(value);
    let verified = await verifyLobbyPasswordVerifier(password, this.room.passwordVerifier);

    // Existing Durable Object state may still contain the old salted SHA-256 fields.
    // Keep them private, accept them once, then upgrade the stored verifier in place.
    if (!verified && !this.room.passwordVerifier && this.room.passwordSalt && this.room.passwordHash) {
      const legacyDigest = await legacyLobbyPasswordDigest(password, this.room.passwordSalt);
      verified = equalDigest(legacyDigest, this.room.passwordHash);
      if (verified) {
        this.room.passwordVerifier = await createLobbyPasswordVerifier(password);
        delete this.room.passwordSalt;
        delete this.room.passwordHash;
      }
    }

    if (!verified) {
      throw new HttpError(403, 'Incorrect lobby password.', 'invalid_lobby_password');
    }
  }

  async cancelReservation(payload) {
    if (!this.room) return jsonResponse({ ok: true });
    const playerId = String(payload.playerId ?? '').trim();
    const token = String(payload.token ?? '');
    if (!playerId || !token || token.length > 128) {
      throw new HttpError(401, 'Invalid reservation credentials.', 'invalid_token');
    }
    const digest = await tokenDigest(token);
    const player = this.room.players.find((candidate) => (
      candidate.id === playerId && candidate.tokenHash === digest
    ));
    if (!player) throw new HttpError(401, 'Invalid reservation credentials.', 'invalid_token');
    if (player.connected) {
      throw new HttpError(409, 'An active connection cannot be released as a reservation.', 'already_connected');
    }
    await this.manualLeave(player.id);
    return jsonResponse({ ok: true });
  }

  directoryRecord() {
    if (!this.room) return null;
    const host = this.room.players.find(({ id }) => id === this.room.hostId) ?? this.room.players[0];
    return {
      id: this.room.code,
      title: this.room.title,
      hostName: host?.name ?? 'Player',
      playerCount: this.room.players.length,
      connectedPlayers: this.room.players.filter(({ connected }) => connected).length,
      locked: this.room.locked,
      phase: this.room.phase,
      createdAt: this.room.createdAt,
    };
  }

  async syncDirectory(removeCode = null) {
    const id = normalizeCode(removeCode ?? this.room?.code);
    if (!validCode(id)) return;
    const removing = Boolean(removeCode);
    const response = await lobbyDirectoryStub(this.env).fetch('https://lobbies.internal/internal/lobbies', {
      method: removing ? 'DELETE' : 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(removing ? { id } : this.directoryRecord()),
    });
    if (!response.ok) throw new Error(`Lobby directory update failed (${response.status}).`);
  }

  queueDirectorySync(removeCode = null) {
    this.ctx.waitUntil(this.syncDirectory(removeCode).catch((error) => {
      console.error('lobby directory sync failed', error instanceof Error ? error.message : error);
    }));
  }

  async createPlayer(name) {
    const token = randomToken();
    return {
      token,
      player: {
        id: crypto.randomUUID(),
        name: safeName(name),
        tokenHash: await tokenDigest(token),
        spells: [],
        robeId: null,
        ready: false,
        connected: false,
        activeConnectionId: null,
        disconnectDeadline: null,
        reservationExpiresAt: Date.now() + RESERVATION_TTL_MS,
      },
    };
  }

  assertHttpRate(ip, bucket) {
    const now = Date.now();
    const key = `${bucket}:${String(ip || 'unknown').slice(0, 128)}`;
    const current = this.httpRateLimits.get(key);
    if (current && now - current.startedAt < EDGE_RATE_WINDOW_MS) {
      current.count += 1;
      if (current.count > EDGE_RATE_LIMIT) {
        throw new HttpError(429, 'Too many room requests. Try again shortly.', 'rate_limited');
      }
      return;
    }
    for (const [entryKey, entry] of this.httpRateLimits) {
      if (now - entry.startedAt >= EDGE_RATE_WINDOW_MS) this.httpRateLimits.delete(entryKey);
    }
    if (this.httpRateLimits.size >= 64) throw new HttpError(429, 'Room request limit reached.', 'rate_limited');
    this.httpRateLimits.set(key, { startedAt: now, count: 1 });
  }

  async acceptConnection(request, url) {
    if (request.method !== 'GET' || request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
      throw new HttpError(426, 'A WebSocket upgrade is required.', 'upgrade_required');
    }
    if (!isAllowedOrigin(request)) throw new HttpError(403, 'Origin rejected.', 'origin_rejected');
    if (!this.room) throw new HttpError(404, 'Room not found.', 'room_not_found');
    const token = url.searchParams.get('token') ?? '';
    if (!token || token.length > 128) throw new HttpError(401, 'Invalid connection token.', 'invalid_token');
    const digest = await tokenDigest(token);
    const player = this.room.players.find(({ tokenHash }) => tokenHash === digest);
    if (!player) throw new HttpError(401, 'Invalid connection token.', 'invalid_token');

    const connectionId = crypto.randomUUID();
    for (const existing of this.ctx.getWebSockets()) {
      const attachment = this.socketAttachment(existing);
      if (attachment.playerId === player.id && attachment.connectionId !== connectionId) {
        try { existing.close(4001, 'Replaced by a newer connection'); } catch { /* already closed */ }
      }
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({
      playerId: player.id,
      connectionId,
      rateLimits: {},
    });
    player.connected = true;
    player.activeConnectionId = connectionId;
    player.disconnectDeadline = null;
    player.reservationExpiresAt = null;
    await this.persist();
    await this.scheduleNextAlarm();

    queueMicrotask(() => {
      this.broadcastLobby();
      if (this.session) this.sendSnapshot(player.id, 'game-start');
    });
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(webSocket, message) {
    await this.ready;
    return this.runMutation(() => this.processWebSocketMessage(webSocket, message));
  }

  async processWebSocketMessage(webSocket, message) {
    const attachment = this.socketAttachment(webSocket);
    const player = this.playerForAttachment(attachment);
    if (!player || player.activeConnectionId !== attachment.connectionId) {
      try { webSocket.close(4003, 'Session is no longer valid'); } catch { /* already closed */ }
      return;
    }

    if (!this.allowSocketRate(webSocket, attachment, 'messages', 300, 10000)) {
      this.sendEvent(webSocket, 'notice', 'Message rate limit exceeded.');
      return;
    }
    if (typeof message !== 'string') {
      if ((message?.byteLength ?? MAX_BODY_BYTES + 1) > MAX_BODY_BYTES) {
        webSocket.close(1009, 'Message too large');
      } else {
        this.sendEvent(webSocket, 'notice', 'Binary messages are not supported.');
      }
      return;
    }
    if (textEncoder.encode(message).byteLength > MAX_BODY_BYTES) {
      webSocket.close(1009, 'Message too large');
      return;
    }

    let envelope;
    try {
      envelope = JSON.parse(message);
    } catch {
      this.sendEvent(webSocket, 'notice', 'Invalid JSON message.');
      return;
    }
    const requestId = this.validRequestId(envelope?.requestId) ? envelope.requestId : null;
    if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)
      || envelope.type !== 'event'
      || typeof envelope.event !== 'string'
      || envelope.event.length < 1
      || envelope.event.length > MAX_EVENT_NAME_LENGTH) {
      this.sendAck(webSocket, requestId, { ok: false, error: 'Invalid event envelope.' });
      return;
    }

    let shouldClose = false;
    try {
      const result = await this.handleEvent(webSocket, player, envelope.event, envelope.payload);
      shouldClose = Boolean(result?.shouldClose);
      const payload = result?.payload ?? result ?? { ok: true };
      this.sendAck(webSocket, requestId, payload);
    } catch (error) {
      this.sendAck(webSocket, requestId, {
        ok: false,
        error: error instanceof Error ? error.message : 'Event failed.',
      });
    }
    if (shouldClose) {
      try { webSocket.close(1000, 'Left room'); } catch { /* already closed */ }
    }
  }

  async handleEvent(webSocket, player, event, rawPayload) {
    const payload = rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload)
      ? rawPayload
      : {};
    switch (event) {
      case 'update-preparation':
        this.assertSocketRate(webSocket, 'preparation', 30, 10000);
        this.updatePreparation(player, payload);
        await this.persist();
        await this.scheduleNextAlarm();
        this.broadcastLobby();
        return { ok: true, room: this.clientRoom(player.id) };
      case 'reserve-robe':
        this.assertSocketRate(webSocket, 'preparation', 30, 10000);
        this.reserveRobe(player, payload.robeId);
        await this.persist();
        await this.scheduleNextAlarm();
        this.broadcastLobby();
        return { ok: true, room: this.clientRoom(player.id) };
      case 'set-ready': {
        this.assertSocketRate(webSocket, 'preparation', 30, 10000);
        if (typeof payload.ready !== 'boolean') throw new Error('ready must be a boolean.');
        this.setReady(player, payload.ready);
        const startedCountdown = this.maybeBeginCountdown();
        await this.persist();
        await this.scheduleNextAlarm();
        this.broadcastLobby();
        if (startedCountdown) this.broadcastCountdown();
        return { ok: true, room: this.clientRoom(player.id) };
      }
      case 'start-game':
        return { ok: false, error: 'The duel starts automatically when both players are ready.' };
      case 'input':
        if (!this.allowSocketRate(webSocket, this.socketAttachment(webSocket), 'input', 100, 1000)) {
          return { ok: false, error: 'Input rate limit exceeded.' };
        }
        if (this.session?.state?.status === 'playing') this.session.inputs[player.id] = sanitizeInput(payload);
        return { ok: true };
      case 'start-cast':
        this.assertSocketRate(webSocket, 'actions', 60, 10000);
        return this.startCast(player, payload);
      case 'start-meditation':
        this.assertSocketRate(webSocket, 'actions', 60, 10000);
        return this.startMeditation(player);
      case 'typing-commit':
        this.assertSocketRate(webSocket, 'typing', 240, 10000);
        return this.commitPlayerTyping(player, payload);
      case 'typing-cancel':
        this.assertSocketRate(webSocket, 'actions', 60, 10000);
        return this.cancelPlayerTyping(player, payload);
      case 'leave-room':
        await this.manualLeave(player.id);
        return { payload: { ok: true }, shouldClose: true };
      default:
        throw new Error(`Unknown event: ${event}`);
    }
  }

  updatePreparation(player, payload) {
    this.assertPreparing();
    const validation = validateSpellLoadout(payload.spells);
    if (!validation?.ok) throw new Error(validation?.errors?.[0]?.message ?? 'Invalid spell loadout.');
    this.cancelCountdown();
    player.spells = validation.value.map(cloneSpell);
    player.ready = false;
  }

  reserveRobe(player, robeId) {
    this.assertPreparing();
    const robe = getRobeById(robeId);
    if (!robe) throw new Error('Invalid robe.');
    const stock = this.room.robeStock.find(({ id }) => id === robe.id);
    if (!stock) throw new Error('Robe is unavailable.');
    if (stock.reservedBy && stock.reservedBy !== player.id) throw new Error('Robe is already reserved.');
    if (player.robeId === robe.id && stock.reservedBy === player.id) return;
    this.cancelCountdown();
    this.releaseRobe(player);
    stock.reservedBy = player.id;
    player.robeId = robe.id;
    player.ready = false;
  }

  setReady(player, ready) {
    this.assertPreparing();
    if (!ready) {
      this.cancelCountdown();
      player.ready = false;
      return;
    }
    this.assertCompletePreparation(player);
    player.ready = true;
  }

  assertPreparing() {
    if (!this.room || (this.room.phase !== 'preparing' && this.room.phase !== 'countdown')) {
      throw new Error('Room already started.');
    }
  }

  assertCompletePreparation(player) {
    if (!Array.isArray(player.spells) || player.spells.length < 1 || player.spells.length > 5) {
      throw new Error('Equip between one and five spells.');
    }
    if (!getRobeById(player.robeId)) throw new Error('Select a robe.');
    const ownsReservation = this.room.robeStock.some(({ id, reservedBy }) => (
      id === player.robeId && reservedBy === player.id
    ));
    if (!ownsReservation) throw new Error('Robe reservation is missing.');
  }

  allReady() {
    return this.room?.players.length === ROOM_CAPACITY
      && this.room.players.every((player) => {
        if (!player.connected || !player.ready) return false;
        try {
          this.assertCompletePreparation(player);
          return true;
        } catch {
          return false;
        }
      });
  }

  maybeBeginCountdown() {
    if (!this.room || this.room.phase !== 'preparing' || !this.allReady()) return false;
    this.room.phase = 'countdown';
    this.room.countdownGeneration += 1;
    this.room.countdownEndsAt = Date.now() + COUNTDOWN_MS;
    this.room.countdownDurationMs = COUNTDOWN_MS;
    return true;
  }

  cancelCountdown() {
    if (!this.room || this.room.phase !== 'countdown') return;
    this.room.phase = 'preparing';
    this.room.countdownEndsAt = null;
    this.room.countdownGeneration += 1;
  }

  releaseRobe(player) {
    if (!player?.robeId || !this.room) return;
    const stock = this.room.robeStock.find(({ id }) => id === player.robeId);
    if (stock?.reservedBy === player.id) stock.reservedBy = null;
    player.robeId = null;
  }

  createGameSession() {
    if (!this.room || this.room.players.length !== ROOM_CAPACITY) throw new Error('A duel needs two players.');
    const loadouts = new Map();
    const simulationPlayers = [];
    const spellCatalog = [];
    for (const roomPlayer of this.room.players) {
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
    this.session = {
      id: crypto.randomUUID(),
      code: this.room.code,
      state: createDuelSimulation(simulationPlayers, { spellCatalog, roundSeconds: ROUND_SECONDS }),
      loadouts,
      inputs: {},
      typing: new Map(),
      typingPacing: new Map(),
      meditationOffsets: new Map(),
      finishedAt: null,
      resultSent: false,
    };
    this.room.phase = 'playing';
    this.room.started = true;
    this.room.countdownEndsAt = null;
    this.room.returnToLobbyAt = null;
    this.sendSessionSnapshots('game-start');
    this.queueDirectorySync();
    this.startGameLoop();
  }

  startGameLoop() {
    if (this.tickTimer || this.session?.state?.status !== 'playing') return;
    this.lastCheckpointAt = Date.now();
    this.tickTimer = setInterval(() => {
      void this.runMutation(() => this.tick());
    }, 1000 / TICK_RATE);
  }

  stopGameLoop() {
    if (!this.tickTimer) return;
    clearInterval(this.tickTimer);
    this.tickTimer = null;
  }

  tick() {
    const session = this.session;
    if (!session || session.state.status !== 'playing') {
      this.stopGameLoop();
      return;
    }
    stepDuelSimulation(session.state, session.inputs, TICK_SECONDS);
    this.clearInterruptedTyping();
    this.sendSessionSnapshots();
    const now = Date.now();
    if (session.state.status === 'finished') {
      session.finishedAt = now;
      session.resultSent = true;
      this.room.returnToLobbyAt = now + RETURN_TO_LOBBY_DELAY_MS;
      this.stopGameLoop();
      this.queueDirectorySync();
      this.ctx.waitUntil(Promise.all([this.persist(), this.scheduleNextAlarm()]));
      return;
    }
    if (now - this.lastCheckpointAt >= CHECKPOINT_INTERVAL_MS) {
      this.lastCheckpointAt = now;
      this.ctx.waitUntil(this.persist());
    }
  }

  transitionImmediately(playerId, input) {
    if (this.session) stepDuelSimulation(this.session.state, { [playerId]: input }, 0.000001);
  }

  activePlayer(playerId) {
    return this.session?.state.players.find(({ id }) => id === playerId) ?? null;
  }

  startCast(player, payload) {
    const session = this.session;
    const runtimePlayer = this.activePlayer(player.id);
    if (!session || !runtimePlayer || session.state.status !== 'playing') throw new Error('No active duel.');
    if (session.typing.has(player.id) || runtimePlayer.state !== 'mobile') throw new Error('Cannot start casting now.');
    const slot = Number(payload.slot);
    if (!Number.isInteger(slot) || slot < 0 || slot >= 5) throw new Error('Invalid spell slot.');
    const spell = session.loadouts.get(player.id)?.[slot];
    if (!spell) throw new Error('Spell slot is empty.');
    if (runtimePlayer.mana < spell.manaCost) throw new Error('Not enough mana.');
    this.transitionImmediately(player.id, { castSpellId: spell.id });
    if (runtimePlayer.state !== 'casting') throw new Error('Casting could not start.');
    const typing = startSpellTyping(spell);
    session.typing.set(player.id, typing);
    this.resetTypingPacing(player.id);
    const response = publicTyping(typing);
    this.sendToPlayer(player.id, 'typing-state', {
      ...response,
      sessionId: session.id,
      roomCode: session.code,
    });
    return { ok: true, typing: response };
  }

  startMeditation(player) {
    const session = this.session;
    const runtimePlayer = this.activePlayer(player.id);
    if (!session || !runtimePlayer || session.state.status !== 'playing') throw new Error('No active duel.');
    if (session.typing.has(player.id) || runtimePlayer.state !== 'mobile') throw new Error('Cannot meditate now.');
    if (runtimePlayer.meditationCooldown > 0) throw new Error('Meditation is on cooldown.');
    this.transitionImmediately(player.id, { meditate: true });
    if (runtimePlayer.state !== 'meditating') throw new Error('Meditation could not start.');
    const typing = startMeditationTyping({ offset: session.meditationOffsets.get(player.id) ?? 0 });
    session.typing.set(player.id, typing);
    this.resetTypingPacing(player.id);
    const response = publicTyping(typing);
    this.sendToPlayer(player.id, 'typing-state', {
      ...response,
      sessionId: session.id,
      roomCode: session.code,
    });
    return { ok: true, typing: response };
  }

  commitPlayerTyping(player, payload) {
    const session = this.session;
    const typing = session?.typing.get(player.id);
    if (!session || !typing) throw new Error('No active typing session.');
    if (!this.consumeTypingToken(player.id)) throw new Error('Typing input is too fast.');
    const result = commitTyping(typing, payload);
    if (!result.ok) throw new Error(result.error.message);
    if (result.manaGained === 1) applyMeditationMana(session.state, player.id, 1);

    if (typing.kind === 'spell' && result.completed) {
      const cast = completeDuelCast(session.state, player.id, typing.spellId);
      session.typing.delete(player.id);
      session.typingPacing.delete(player.id);
      if (!cast.ok) throw new Error('Spell completion is no longer valid.');
      this.sendToPlayer(player.id, 'typing-ended', {
        reason: 'completed', typingId: typing.typingId, sessionId: session.id, roomCode: session.code,
      });
      return { ok: true, completed: true, reset: false, manaGained: 0, typing: null };
    }

    if (typing.kind === 'meditation' && result.ended) {
      session.meditationOffsets.set(player.id, result.resumeOffset ?? 0);
      failDuelMeditation(session.state, player.id, MEDITATION_COOLDOWN_MS / 1000);
      session.typing.delete(player.id);
      session.typingPacing.delete(player.id);
      this.sendToPlayer(player.id, 'typing-ended', {
        reason: 'mistake', typingId: typing.typingId, sessionId: session.id, roomCode: session.code,
      });
      return {
        ok: true,
        ended: true,
        reason: 'mistake',
        manaGained: result.manaGained,
        cooldownMs: MEDITATION_COOLDOWN_MS,
        typing: null,
      };
    }

    session.typing.set(player.id, result.state);
    const response = publicTyping(result.state);
    this.sendToPlayer(player.id, 'typing-state', {
      ...response,
      sessionId: session.id,
      roomCode: session.code,
    });
    return {
      ok: true,
      completed: false,
      ended: false,
      reset: result.reset,
      manaGained: result.manaGained,
      typing: response,
    };
  }

  cancelPlayerTyping(player, payload) {
    const session = this.session;
    const typing = session?.typing.get(player.id);
    if (!session || !typing) throw new Error('No active typing session.');
    if (String(payload.typingId ?? '') !== typing.typingId) throw new Error('Typing session does not match.');
    const cancelled = cancelTyping(typing);
    if (typing.kind === 'meditation' && Number.isSafeInteger(cancelled.resumeOffset)) {
      session.meditationOffsets.set(player.id, cancelled.resumeOffset);
    }
    session.typing.delete(player.id);
    session.typingPacing.delete(player.id);
    this.transitionImmediately(player.id, { cancel: true });
    this.sendToPlayer(player.id, 'typing-ended', {
      reason: 'cancelled', typingId: typing.typingId, sessionId: session.id, roomCode: session.code,
    });
    return { ok: true };
  }

  resetTypingPacing(playerId) {
    this.session?.typingPacing.set(playerId, {
      tokens: TYPING_TOKEN_CAPACITY,
      updatedAt: Date.now(),
    });
  }

  consumeTypingToken(playerId) {
    if (!this.session) return false;
    const now = Date.now();
    const current = this.session.typingPacing.get(playerId) ?? {
      tokens: TYPING_TOKEN_CAPACITY,
      updatedAt: now,
    };
    const elapsedSeconds = Math.max(0, now - current.updatedAt) / 1000;
    const tokens = Math.min(
      TYPING_TOKEN_CAPACITY,
      current.tokens + elapsedSeconds * TYPING_TOKENS_PER_SECOND,
    );
    if (tokens < 1) {
      this.session.typingPacing.set(playerId, { tokens, updatedAt: now });
      return false;
    }
    this.session.typingPacing.set(playerId, { tokens: tokens - 1, updatedAt: now });
    return true;
  }

  clearInterruptedTyping() {
    const session = this.session;
    if (!session) return;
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
      this.sendToPlayer(playerId, 'typing-ended', {
        reason: 'interrupted', typingId: typing.typingId, sessionId: session.id, roomCode: session.code,
      });
    }
  }

  clientRoom(viewerId = null) {
    if (!this.room) return null;
    const host = this.room.players.find(({ id }) => id === this.room.hostId) ?? this.room.players[0];
    return {
      code: this.room.code,
      id: this.room.code,
      title: this.room.title ?? safeLobbyTitle(null, host?.name),
      locked: Boolean(this.room.locked),
      hostId: this.room.hostId,
      phase: this.room.phase,
      started: this.room.started,
      countdownEndsAt: this.room.countdownEndsAt,
      durationMs: this.room.countdownDurationMs ?? COUNTDOWN_MS,
      returnToLobbyAt: this.room.returnToLobbyAt ?? null,
      players: this.room.players.map((player) => ({
        id: player.id,
        name: player.name,
        connected: player.connected,
        ready: player.ready,
        robeId: player.robeId,
        spells: player.spells.map((spell) => publicSpell(spell, player.id === viewerId)),
      })),
      robeStock: this.room.robeStock.map(({ id, reservedBy }) => ({
        id,
        soldOut: Boolean(reservedBy),
        selectedBySelf: reservedBy === viewerId,
      })),
    };
  }

  clientSnapshot(viewerId) {
    const session = this.session;
    if (!session) return null;
    const selfState = session.state.players.find(({ id }) => id === viewerId);
    if (!selfState) return null;
    const players = session.state.players.map((player) => {
      const typing = session.typing.get(player.id);
      const castingSpell = typing?.kind === 'spell' ? session.state.spellCatalog[typing.spellId] : null;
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
        castingProgress: typing ? typing.progress / Math.max(1, typing.targetGraphemes.length) : 0,
      };
    });
    const self = players.find(({ id }) => id === viewerId);
    self.spells = (session.loadouts.get(viewerId) ?? []).map((spell) => publicSpell(spell, true));
    self.typing = publicTyping(session.typing.get(viewerId));
    return {
      sessionId: session.id,
      roomCode: session.code,
      tick: session.state.tick,
      status: session.state.status,
      winnerId: session.state.winnerId,
      endReason: session.state.endReason,
      timeRemaining: session.state.timeRemaining,
      arena: session.state.arena,
      self,
      players,
      projectiles: session.state.projectiles.map((projectile) => ({ ...projectile })),
      effects: session.state.effects.map((effect) => ({ ...effect })),
    };
  }

  broadcastLobby() {
    if (!this.room) return;
    this.queueDirectorySync();
    for (const player of this.room.players) {
      if (player.connected) this.sendToPlayer(player.id, 'lobby-state', this.clientRoom(player.id));
    }
  }

  broadcastCountdown() {
    if (!this.room) return;
    for (const player of this.room.players) {
      if (player.connected) this.sendToPlayer(player.id, 'countdown-started', this.clientRoom(player.id));
    }
  }

  sendSnapshot(playerId, eventName = 'snapshot') {
    const snapshot = this.clientSnapshot(playerId);
    if (!snapshot) return;
    if (eventName === 'game-start') {
      this.sendToPlayer(playerId, 'game-start', {
        room: this.clientRoom(playerId),
        snapshot,
      });
      return;
    }
    this.sendToPlayer(playerId, eventName, snapshot);
  }

  sendSessionSnapshots(eventName = 'snapshot') {
    if (!this.session) return;
    for (const player of this.session.state.players) this.sendSnapshot(player.id, eventName);
  }

  sendToPlayer(playerId, event, payload) {
    if (!this.room) return;
    const player = this.room.players.find(({ id }) => id === playerId);
    if (!player?.activeConnectionId) return;
    for (const webSocket of this.ctx.getWebSockets()) {
      const attachment = this.socketAttachment(webSocket);
      if (attachment.playerId === playerId && attachment.connectionId === player.activeConnectionId) {
        this.sendEvent(webSocket, event, payload);
      }
    }
  }

  sendEvent(webSocket, event, payload) {
    if (webSocket.readyState !== OPEN) return;
    try {
      webSocket.send(JSON.stringify({ type: 'event', event, payload }));
    } catch {
      // A stale socket will be reconciled by webSocketClose.
    }
  }

  sendAck(webSocket, requestId, payload) {
    if (requestId === null || webSocket.readyState !== OPEN) return;
    try {
      webSocket.send(JSON.stringify({ type: 'ack', requestId, payload }));
    } catch {
      // The connection may have closed after the event was processed.
    }
  }

  validRequestId(value) {
    if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0;
    return typeof value === 'string' && value.length > 0 && value.length <= MAX_REQUEST_ID_LENGTH;
  }

  socketAttachment(webSocket) {
    const value = webSocket.deserializeAttachment?.();
    return value && typeof value === 'object' ? value : {};
  }

  playerForAttachment(attachment) {
    return this.room?.players.find(({ id }) => id === attachment.playerId) ?? null;
  }

  allowSocketRate(webSocket, attachment, bucket, limit, windowMs) {
    const now = Date.now();
    const rateLimits = attachment.rateLimits && typeof attachment.rateLimits === 'object'
      ? attachment.rateLimits
      : {};
    const current = rateLimits[bucket];
    let allowed = true;
    if (!current || now - current.startedAt >= windowMs) {
      rateLimits[bucket] = { startedAt: now, count: 1 };
    } else {
      current.count += 1;
      allowed = current.count <= limit;
    }
    webSocket.serializeAttachment({ ...attachment, rateLimits });
    return allowed;
  }

  assertSocketRate(webSocket, bucket, limit, windowMs) {
    const attachment = this.socketAttachment(webSocket);
    if (!this.allowSocketRate(webSocket, attachment, bucket, limit, windowMs)) {
      throw new Error('Rate limit exceeded.');
    }
  }

  async webSocketClose(webSocket, code, reason) {
    await this.ready;
    return this.runMutation(() => this.processWebSocketClose(webSocket, code, reason));
  }

  async processWebSocketClose(webSocket, code, reason) {
    const attachment = this.socketAttachment(webSocket);
    const player = this.playerForAttachment(attachment);
    if (!player || player.activeConnectionId !== attachment.connectionId) return;
    player.connected = false;
    player.activeConnectionId = null;
    player.ready = false;
    player.disconnectDeadline = Date.now() + DISCONNECT_GRACE_MS;
    this.releaseRobe(player);
    if (this.room?.phase !== 'playing') this.cancelCountdown();
    await this.persist();
    await this.scheduleNextAlarm();
    this.broadcastLobby();
    try { webSocket.close(code, reason); } catch { /* runtime may already have replied */ }
  }

  async webSocketError(webSocket) {
    await this.webSocketClose(webSocket, 1011, 'WebSocket error');
  }

  async manualLeave(playerId) {
    const player = this.room?.players.find(({ id }) => id === playerId);
    if (!player) return;
    player.disconnectDeadline = null;
    await this.finalizePlayerLeave(playerId);
    await this.persist();
    await this.scheduleNextAlarm();
  }

  async finalizePlayerLeave(playerId) {
    if (!this.room) return;
    if (this.session) {
      delete this.session.inputs[playerId];
      this.session.typing.delete(playerId);
      this.session.typingPacing.delete(playerId);
      const departed = this.session.state.players.find(({ id }) => id === playerId);
      const opponent = this.session.state.players.find(({ id }) => id !== playerId);
      if (this.session.state.status === 'playing' && departed && opponent) {
        departed.hp = 0;
        departed.state = 'defeated';
        this.session.state.status = 'finished';
        this.session.state.winnerId = opponent.id;
        this.session.state.endReason = 'disconnect';
        this.session.finishedAt = Date.now();
        this.session.resultSent = true;
        this.room.returnToLobbyAt = this.session.finishedAt + RETURN_TO_LOBBY_DELAY_MS;
        this.stopGameLoop();
        this.sendSessionSnapshots();
        this.queueDirectorySync();
      }
    }
    const index = this.room.players.findIndex(({ id }) => id === playerId);
    if (index >= 0) {
      this.releaseRobe(this.room.players[index]);
      this.room.players.splice(index, 1);
    }
    if (this.room.players.length === 0) {
      const removedCode = this.room.code;
      this.stopGameLoop();
      this.room = null;
      this.session = null;
      this.queueDirectorySync(removedCode);
      return;
    }
    if (this.room.hostId === playerId) this.room.hostId = this.room.players[0].id;
    if (this.room.phase !== 'playing') this.cancelCountdown();
    this.broadcastLobby();
  }

  reconcileConnectedSockets() {
    if (!this.room) return false;
    const active = new Map();
    const now = Date.now();
    let changed = false;
    let lostConnection = false;
    for (const webSocket of this.ctx.getWebSockets()) {
      const attachment = this.socketAttachment(webSocket);
      if (attachment.playerId && attachment.connectionId) active.set(attachment.playerId, attachment.connectionId);
    }
    for (const player of this.room.players) {
      const connectionId = active.get(player.id);
      if (connectionId) {
        if (!player.connected || player.activeConnectionId !== connectionId
          || player.disconnectDeadline || player.reservationExpiresAt) changed = true;
        player.connected = true;
        player.activeConnectionId = connectionId;
        player.disconnectDeadline = null;
        player.reservationExpiresAt = null;
      } else if (player.connected || player.activeConnectionId) {
        player.connected = false;
        player.activeConnectionId = null;
        player.ready = false;
        player.disconnectDeadline = now + DISCONNECT_GRACE_MS;
        player.reservationExpiresAt = null;
        this.releaseRobe(player);
        changed = true;
        lostConnection = true;
      }
    }
    if (lostConnection && this.room.phase !== 'playing') this.cancelCountdown();
    return changed;
  }

  removeExpiredReservations(now) {
    if (!this.room) return;
    for (const player of [...this.room.players]) {
      if (!player.connected && player.reservationExpiresAt && player.reservationExpiresAt <= now) {
        const index = this.room.players.findIndex(({ id }) => id === player.id);
        if (index >= 0) {
          this.releaseRobe(player);
          this.room.players.splice(index, 1);
          if (this.room.hostId === player.id && this.room.players[0]) this.room.hostId = this.room.players[0].id;
        }
      }
    }
    if (this.room.players.length === 0) {
      const removedCode = this.room.code;
      this.room = null;
      this.session = null;
      this.stopGameLoop();
      this.queueDirectorySync(removedCode);
    }
  }

  returnRoomToLobby() {
    if (!this.room || this.session?.state?.status !== 'finished') return;
    this.stopGameLoop();
    this.session = null;
    this.room.phase = 'preparing';
    this.room.started = false;
    this.room.countdownEndsAt = null;
    this.room.returnToLobbyAt = null;
    this.room.countdownGeneration += 1;
    for (const player of this.room.players) player.ready = false;
    for (const player of this.room.players) {
      if (player.connected) {
        this.sendToPlayer(player.id, 'rematch-ready', this.clientRoom(player.id));
      }
    }
    this.broadcastLobby();
  }

  async alarm() {
    await this.ready;
    return this.runMutation(() => this.processAlarm());
  }

  async processAlarm() {
    const now = Date.now();
    this.removeExpiredReservations(now);
    if (!this.room) {
      await this.persist();
      await this.scheduleNextAlarm();
      return;
    }

    for (const player of [...this.room.players]) {
      if (!player.connected && player.disconnectDeadline && player.disconnectDeadline <= now) {
        await this.finalizePlayerLeave(player.id);
      }
    }
    if (!this.room) {
      await this.persist();
      await this.scheduleNextAlarm();
      return;
    }

    if (this.room.phase === 'countdown' && this.room.countdownEndsAt <= now) {
      if (this.allReady()) this.createGameSession();
      else this.cancelCountdown();
    }
    if (this.session?.state?.status === 'finished'
      && this.session.finishedAt
      && this.session.finishedAt + RETURN_TO_LOBBY_DELAY_MS <= now) {
      this.returnRoomToLobby();
    }
    await this.persist();
    await this.scheduleNextAlarm();
  }

  async scheduleNextAlarm() {
    const deadlines = [];
    if (this.room?.phase === 'countdown' && this.room.countdownEndsAt) deadlines.push(this.room.countdownEndsAt);
    for (const player of this.room?.players ?? []) {
      if (!player.connected && player.disconnectDeadline) deadlines.push(player.disconnectDeadline);
      if (!player.connected && player.reservationExpiresAt) deadlines.push(player.reservationExpiresAt);
    }
    if (this.session?.state?.status === 'finished' && this.session.finishedAt) {
      deadlines.push(this.session.finishedAt + RETURN_TO_LOBBY_DELAY_MS);
    }
    if (deadlines.length === 0) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    await this.ctx.storage.setAlarm(Math.max(Date.now() + 1, Math.min(...deadlines)));
  }

  persist() {
    const snapshot = this.room
      ? {
        room: this.room,
        session: serializeSession(this.session),
        httpRateLimits: [...this.httpRateLimits.entries()],
      }
      : null;
    this.persistChain = this.persistChain.catch(() => {}).then(async () => {
      if (snapshot) await this.ctx.storage.put('state', snapshot);
      else await this.ctx.storage.deleteAll();
    });
    return this.persistChain;
  }
}
