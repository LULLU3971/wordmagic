import {
  randomBytes,
  randomInt,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';

import {
  ROBE_CATALOG,
  getRobeById,
  validateSpellLoadout,
} from '../shared/spell-system.js';

const ROOM_CAPACITY = 2;
const COUNTDOWN_MS = 3000;
const CODE_LENGTH = 6;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_CODE_ATTEMPTS = 100;
const MAX_LOBBY_TITLE_LENGTH = 32;
const MAX_PASSWORD_LENGTH = 64;
const PASSWORD_RECORD_VERSION = 1;
const SCRYPT_KEY_LENGTH = 32;
const SCRYPT_PARAMS = Object.freeze({ N: 16384, r: 8, p: 1 });
const SCRYPT_MAX_MEMORY = 32 * 1024 * 1024;

function defaultCodeGenerator() {
  let code = '';
  for (let index = 0; index < CODE_LENGTH; index += 1) {
    const characterIndex = randomInt(CODE_ALPHABET.length);
    code += CODE_ALPHABET[characterIndex];
  }
  return code;
}

function normalizeCode(code) {
  return typeof code === 'string' ? code.trim().toUpperCase() : '';
}

function normalizeLobbyTitle(value, hostName = '') {
  const title = typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f]/g, '').normalize('NFC').trim()
    : '';
  if (title) return title.slice(0, MAX_LOBBY_TITLE_LENGTH);
  const owner = String(hostName || '').trim();
  return `${owner || '마도사'}의 대기실`.slice(0, MAX_LOBBY_TITLE_LENGTH);
}

function normalizePassword(value) {
  if (value == null || value === '') return '';
  if (typeof value !== 'string') {
    throw new TypeError('비밀번호 형식이 올바르지 않습니다. (invalid password)');
  }
  const password = value.normalize('NFC');
  if (password.length > MAX_PASSWORD_LENGTH) {
    throw new Error(`비밀번호는 ${MAX_PASSWORD_LENGTH}자 이하여야 합니다. (password too long)`);
  }
  return password;
}

function passwordDigest(password, salt, params = SCRYPT_PARAMS) {
  return scryptSync(password, salt, SCRYPT_KEY_LENGTH, {
    N: params.N,
    r: params.r,
    p: params.p,
    maxmem: SCRYPT_MAX_MEMORY,
  });
}

function createPasswordRecord(value) {
  const password = normalizePassword(value);
  if (!password) return null;
  const salt = randomBytes(16);
  const digest = passwordDigest(password, salt);
  const parameters = `N=${SCRYPT_PARAMS.N},r=${SCRYPT_PARAMS.r},p=${SCRYPT_PARAMS.p}`;
  return [
    'scrypt',
    `v=${PASSWORD_RECORD_VERSION}`,
    parameters,
    salt.toString('base64url'),
    digest.toString('base64url'),
  ].join('$');
}

function parsePasswordRecord(value) {
  if (typeof value !== 'string') return null;
  const match = value.match(
    /^scrypt\$v=(\d+)\$N=(\d+),r=(\d+),p=(\d+)\$([A-Za-z0-9_-]+)\$([A-Za-z0-9_-]+)$/,
  );
  if (!match) return null;
  const [, versionText, nText, rText, pText, saltText, digestText] = match;
  const params = { N: Number(nText), r: Number(rText), p: Number(pText) };
  if (Number(versionText) !== PASSWORD_RECORD_VERSION
    || params.N !== SCRYPT_PARAMS.N
    || params.r !== SCRYPT_PARAMS.r
    || params.p !== SCRYPT_PARAMS.p) {
    return null;
  }
  const salt = Buffer.from(saltText, 'base64url');
  const digest = Buffer.from(digestText, 'base64url');
  if (salt.length !== 16 || digest.length !== SCRYPT_KEY_LENGTH) return null;
  return { params, salt, digest };
}

function verifyPassword(room, value) {
  if (!room.passwordHash) return true;
  const password = normalizePassword(value);
  if (!password) return false;
  const record = parsePasswordRecord(room.passwordHash);
  if (!record) return false;
  const actual = passwordDigest(password, record.salt, record.params);
  return actual.length === record.digest.length && timingSafeEqual(record.digest, actual);
}

function validatePlayer(player) {
  if (!player || typeof player !== 'object' || !String(player.id ?? '').trim()) {
    throw new TypeError('플레이어 ID가 필요합니다. (player id required)');
  }
}

function cloneSpell(spell) {
  return { ...spell };
}

function normalizeSpellSelection(selection) {
  if (!selection || typeof selection !== 'object' || Array.isArray(selection)) {
    throw new TypeError('마법 장착 정보를 확인해 주세요. (invalid spell loadout)');
  }

  const result = validateSpellLoadout(selection.spells);
  if (!result?.ok) {
    const detail = result?.errors?.[0]?.message;
    throw new Error(detail ?? '마법 장착 구성이 올바르지 않습니다. (invalid spell loadout)');
  }
  return result.value.map(cloneSpell);
}

function humanPlayer(player) {
  validatePlayer(player);
  return {
    id: String(player.id),
    name: typeof player.name === 'string' ? player.name : '',
    spells: [],
    robeId: null,
    ready: false,
    connected: true,
  };
}

function createRobeStock() {
  return ROBE_CATALOG.map(({ id }) => ({ id, reservedBy: null }));
}

export class RoomManager {
  constructor({ codeGenerator = defaultCodeGenerator } = {}) {
    if (typeof codeGenerator !== 'function') {
      throw new TypeError('codeGenerator must be a function');
    }
    this.codeGenerator = codeGenerator;
    this.rooms = new Map();
  }

  createRoom(host, { title, password } = {}) {
    const player = humanPlayer(host);
    const code = this.#createUniqueCode();
    const passwordHash = createPasswordRecord(password);
    const room = {
      code,
      title: normalizeLobbyTitle(title, player.name),
      hostId: player.id,
      players: [player],
      robeStock: createRobeStock(),
      phase: 'preparing',
      started: false,
      countdownEndsAt: null,
      countdownGeneration: 0,
      createdAt: Date.now(),
      passwordHash,
    };
    this.rooms.set(code, room);
    return room;
  }

  listLobbies() {
    return [...this.rooms.values()]
      .filter((room) => room.phase !== 'playing')
      .sort((left, right) => left.createdAt - right.createdAt)
      .map((room) => ({
        id: room.code,
        title: room.title,
        name: room.title,
        hostName: room.players.find(({ id }) => id === room.hostId)?.name ?? '',
        players: room.players.filter(({ connected }) => connected).length,
        maxPlayers: ROOM_CAPACITY,
        locked: Boolean(room.passwordHash),
        phase: room.phase,
        status: room.phase === 'preparing' ? 'waiting' : room.phase,
        joinable: room.phase === 'preparing' && room.players.length < ROOM_CAPACITY,
        createdAt: room.createdAt,
      }));
  }

  getRoom(code) {
    return this.rooms.get(normalizeCode(code)) ?? null;
  }

  deleteRoom(code) {
    return this.rooms.delete(normalizeCode(code));
  }

  joinRoom(code, joiningPlayer, { password } = {}) {
    const room = this.#requireRoom(code);
    if (room.phase === 'playing') {
      throw new Error('이미 시작한 방입니다. (room already started)');
    }
    if (room.players.length >= ROOM_CAPACITY) {
      throw new Error('방 정원이 가득 찼습니다. (room full)');
    }

    const player = humanPlayer(joiningPlayer);
    if (room.players.some(({ id }) => id === player.id)) {
      throw new Error('이미 참가한 플레이어입니다. (player already joined)');
    }
    if (!verifyPassword(room, password)) {
      throw new Error('대기실 비밀번호가 올바르지 않습니다. (invalid lobby password)');
    }

    this.#cancelCountdown(room);
    room.players.push(player);
    return room;
  }

  resetForRematch(code) {
    const room = this.#requireRoom(code);
    room.phase = 'preparing';
    room.started = false;
    room.countdownEndsAt = null;
    room.countdownGeneration += 1;
    for (const player of room.players) player.ready = false;
    return room;
  }

  updatePreparation(code, playerId, selection) {
    const room = this.#requireRoom(code);
    this.#assertPreparing(room);
    const player = this.#requirePlayer(room, playerId);
    const spells = normalizeSpellSelection(selection);

    this.#cancelCountdown(room);
    player.spells = spells;
    player.ready = false;
    return room;
  }

  reserveRobe(code, playerId, robeId) {
    const room = this.#requireRoom(code);
    this.#assertPreparing(room);
    const player = this.#requirePlayer(room, playerId);
    const robe = getRobeById(robeId);
    if (!robe) throw new Error('존재하지 않는 로브입니다. (invalid robe)');

    const targetStock = room.robeStock.find(({ id }) => id === robe.id);
    if (!targetStock) throw new Error('상점에 없는 로브입니다. (robe unavailable)');
    if (targetStock.reservedBy && targetStock.reservedBy !== player.id) {
      throw new Error('이미 매진된 로브입니다. (robe reserved)');
    }
    if (player.robeId === robe.id && targetStock.reservedBy === player.id) return room;

    this.#cancelCountdown(room);
    this.#releaseRobe(room, player);
    targetStock.reservedBy = player.id;
    player.robeId = robe.id;
    player.ready = false;
    return room;
  }

  setReady(code, playerId, ready = true) {
    const room = this.#requireRoom(code);
    this.#assertPreparing(room);
    const player = this.#requirePlayer(room, playerId);
    const nextReady = Boolean(ready);

    if (!nextReady) {
      this.#cancelCountdown(room);
      player.ready = false;
      return room;
    }

    this.#assertCompletePreparation(room, player);
    player.ready = true;
    return room;
  }

  setConnected(code, playerId, connected) {
    const room = this.#requireRoom(code);
    const player = this.#requirePlayer(room, playerId);
    const nextConnected = Boolean(connected);

    if (player.connected === nextConnected) return room;
    if (room.phase !== 'playing') this.#cancelCountdown(room);
    player.connected = nextConnected;
    if (!nextConnected) {
      player.ready = false;
      this.#releaseRobe(room, player);
    }
    return room;
  }

  allHumansReady(code) {
    const room = this.#requireRoom(code);
    return room.players.length === ROOM_CAPACITY
      && room.players.every((player) => {
        if (!player.connected || !player.ready) return false;
        return this.#hasCompletePreparation(room, player);
      });
  }

  beginCountdown(code, { now = Date.now(), countdownMs = COUNTDOWN_MS } = {}) {
    const room = this.#requireRoom(code);
    if (room.phase !== 'preparing') {
      throw new Error('이미 카운트다운 중입니다. (countdown active)');
    }
    if (!this.allHumansReady(room.code)) {
      throw new Error('두 명 모두 준비를 완료해야 합니다. (not all ready)');
    }

    room.phase = 'countdown';
    room.countdownGeneration += 1;
    room.countdownEndsAt = Number(now) + Math.max(0, Number(countdownMs) || 0);
    return room;
  }

  completeCountdown(code, generation) {
    const room = this.#requireRoom(code);
    if (room.phase !== 'countdown' || room.countdownGeneration !== generation) {
      throw new Error('만료되거나 취소된 카운트다운입니다. (stale countdown)');
    }
    if (!this.allHumansReady(room.code)) {
      this.#cancelCountdown(room);
      throw new Error('준비 상태가 변경되었습니다. (countdown cancelled)');
    }

    room.phase = 'playing';
    room.started = true;
    room.countdownEndsAt = null;
    return room;
  }

  startRoom() {
    throw new Error('수동 게임 시작은 지원하지 않습니다. 모두 준비해 주세요. (ready required)');
  }

  leaveRoom(code, playerId) {
    const normalizedCode = normalizeCode(code);
    const room = this.rooms.get(normalizedCode);
    if (!room) return null;

    const playerIndex = room.players.findIndex(({ id }) => id === playerId);
    if (playerIndex === -1) return room;
    if (room.phase !== 'playing') this.#cancelCountdown(room);
    this.#releaseRobe(room, room.players[playerIndex]);
    room.players.splice(playerIndex, 1);
    if (room.players.length === 0) {
      this.rooms.delete(normalizedCode);
      return null;
    }
    if (room.hostId === playerId) room.hostId = room.players[0].id;
    return room;
  }

  #assertPreparing(room) {
    if (room.phase === 'playing') {
      throw new Error('이미 시작한 방입니다. (already started)');
    }
  }

  #requirePlayer(room, playerId) {
    const player = room.players.find(({ id }) => id === playerId);
    if (!player) throw new Error('플레이어를 찾을 수 없습니다. (player not found)');
    return player;
  }

  #hasCompletePreparation(room, player) {
    if (!Array.isArray(player.spells) || player.spells.length < 1 || player.spells.length > 5) {
      return false;
    }
    if (!getRobeById(player.robeId)) return false;
    return room.robeStock.some(({ id, reservedBy }) => (
      id === player.robeId && reservedBy === player.id
    ));
  }

  #assertCompletePreparation(room, player) {
    if (!Array.isArray(player.spells) || player.spells.length < 1 || player.spells.length > 5) {
      throw new Error('마법을 한 개 이상 장착해 주세요. (spell loadout required)');
    }
    if (!getRobeById(player.robeId)) {
      throw new Error('로브를 선택해 주세요. (robe required)');
    }
    const ownsReservation = room.robeStock.some(({ id, reservedBy }) => (
      id === player.robeId && reservedBy === player.id
    ));
    if (!ownsReservation) throw new Error('로브 예약이 만료되었습니다. (robe reservation missing)');
  }

  #releaseRobe(room, player) {
    if (!player.robeId) return;
    const stock = room.robeStock.find(({ id }) => id === player.robeId);
    if (stock?.reservedBy === player.id) stock.reservedBy = null;
    player.robeId = null;
  }

  #cancelCountdown(room) {
    if (room.phase !== 'countdown') return;
    room.phase = 'preparing';
    room.countdownEndsAt = null;
    room.countdownGeneration += 1;
  }

  #requireRoom(code) {
    const room = this.getRoom(code);
    if (!room) throw new Error('방을 찾을 수 없습니다. (room not found)');
    return room;
  }

  #createUniqueCode() {
    for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt += 1) {
      const code = normalizeCode(this.codeGenerator());
      if (code && !this.rooms.has(code)) return code;
    }
    throw new Error('고유한 방 코드를 만들 수 없습니다. (room code unavailable)');
  }
}
