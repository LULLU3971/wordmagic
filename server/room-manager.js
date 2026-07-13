import {
  createBotLoadout,
  defaultLoadoutForRole,
  validateLoadout,
} from '../shared/loadouts.js';

const ROOM_CAPACITY = 5;
const STUDENT_CAPACITY = 4;
const TEACHER_CAPACITY = 1;
const CODE_LENGTH = 6;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_CODE_ATTEMPTS = 100;
const ROLES = new Set(['student', 'teacher']);

function defaultCodeGenerator() {
  let code = '';
  for (let index = 0; index < CODE_LENGTH; index += 1) {
    const characterIndex = Math.floor(Math.random() * CODE_ALPHABET.length);
    code += CODE_ALPHABET[characterIndex];
  }
  return code;
}

function normalizeCode(code) {
  return typeof code === 'string' ? code.trim().toUpperCase() : '';
}

function normalizePreference(preference) {
  return typeof preference === 'string' ? preference.trim().toLowerCase() : '';
}

function initialRole(preference) {
  return normalizePreference(preference) === 'teacher' ? 'teacher' : 'student';
}

function validatePlayer(player) {
  if (!player || typeof player !== 'object' || !String(player.id ?? '').trim()) {
    throw new TypeError('플레이어 ID가 필요합니다. (player id required)');
  }
}

function normalizeLoadout(selection) {
  if (!selection || typeof selection !== 'object' || Array.isArray(selection)) {
    throw new TypeError('준비 정보를 확인해 주세요. (invalid loadout)');
  }
  const role = normalizePreference(selection.role);
  if (!ROLES.has(role)) throw new Error('역할을 선택해 주세요. (invalid role)');

  const candidate = {
    role,
    characterId: typeof selection.characterId === 'string' ? selection.characterId : '',
    itemId: typeof selection.itemId === 'string' || selection.itemId === null
      ? selection.itemId
      : '',
    perkIds: Array.isArray(selection.perkIds) ? [...selection.perkIds] : [],
  };
  if (candidate.perkIds.length > 3) throw new Error('퍽은 최대 3개까지 장착할 수 있습니다. (too many perks)');

  const result = validateLoadout(candidate);
  if (result === false || result?.valid === false || result?.ok === false) {
    const detail = result?.errors?.[0]?.message ?? result?.error;
    throw new Error(detail ?? '캐릭터·아이템·퍽 조합이 올바르지 않습니다. (invalid loadout)');
  }
  const normalized = result?.value ?? candidate;
  return {
    role: normalized.role ?? candidate.role,
    characterId: normalized.characterId ?? candidate.characterId,
    itemId: normalized.itemId ?? candidate.itemId,
    perkIds: [...(normalized.perkIds ?? candidate.perkIds)],
  };
}

function defaultPreparation(role) {
  return normalizeLoadout({ role, ...defaultLoadoutForRole(role) });
}

function humanPlayer(player) {
  validatePlayer(player);
  const role = initialRole(player.rolePreference);
  return {
    ...player,
    id: String(player.id),
    isBot: false,
    ...defaultPreparation(role),
    ready: false,
    connected: true,
  };
}

export class RoomManager {
  constructor({ codeGenerator = defaultCodeGenerator } = {}) {
    if (typeof codeGenerator !== 'function') {
      throw new TypeError('codeGenerator must be a function');
    }
    this.codeGenerator = codeGenerator;
    this.rooms = new Map();
    this.botSequence = 0;
  }

  createRoom(host) {
    const player = humanPlayer(host);
    const code = this.#createUniqueCode();
    const room = {
      code,
      hostId: player.id,
      players: [player],
      phase: 'preparing',
      started: false,
      countdownEndsAt: null,
      countdownGeneration: 0,
    };
    this.rooms.set(code, room);
    return room;
  }

  getRoom(code) {
    return this.rooms.get(normalizeCode(code)) ?? null;
  }

  deleteRoom(code) {
    return this.rooms.delete(normalizeCode(code));
  }

  joinRoom(code, joiningPlayer) {
    const room = this.#requireRoom(code);
    if (room.phase === 'playing') throw new Error('이미 시작된 방입니다. (room already started)');
    if (room.players.length >= ROOM_CAPACITY) throw new Error('방 정원이 가득 찼습니다. (room full)');

    const player = humanPlayer(joiningPlayer);
    if (room.players.some(({ id }) => id === player.id)) {
      throw new Error('이미 참가한 플레이어입니다. (player already joined)');
    }

    this.#cancelCountdown(room);
    room.players.push(player);
    return room;
  }

  updatePreparation(code, playerId, selection) {
    const room = this.#requireRoom(code);
    this.#assertPreparing(room);
    const player = this.#requireHumanPlayer(room, playerId);
    const loadout = normalizeLoadout(selection);

    this.#cancelCountdown(room);
    Object.assign(player, loadout, { ready: false });
    return room;
  }

  setReady(code, playerId, ready = true) {
    const room = this.#requireRoom(code);
    this.#assertPreparing(room);
    const player = this.#requireHumanPlayer(room, playerId);
    const nextReady = Boolean(ready);

    if (!nextReady) {
      this.#cancelCountdown(room);
      player.ready = false;
      return room;
    }

    normalizeLoadout(player);
    const otherReady = room.players.filter((candidate) => (
      !candidate.isBot && candidate.connected && candidate.ready && candidate.id !== player.id
    ));
    const roleCount = otherReady.filter(({ role }) => role === player.role).length + 1;
    if (player.role === 'teacher' && roleCount > TEACHER_CAPACITY) {
      throw new Error('선생님 역할은 한 명만 준비할 수 있습니다. (teacher role full)');
    }
    if (player.role === 'student' && roleCount > STUDENT_CAPACITY) {
      throw new Error('학생 역할은 네 명만 준비할 수 있습니다. (student role full)');
    }

    player.ready = true;
    return room;
  }

  setConnected(code, playerId, connected) {
    const room = this.#requireRoom(code);
    const player = this.#requireHumanPlayer(room, playerId);
    const nextConnected = Boolean(connected);
    if (player.connected !== nextConnected && room.phase !== 'playing') {
      this.#cancelCountdown(room);
      player.ready = false;
    }
    player.connected = nextConnected;
    return room;
  }

  allHumansReady(code) {
    const room = this.#requireRoom(code);
    const humans = room.players.filter(({ isBot }) => !isBot);
    if (humans.length === 0 || !humans.every(({ connected, ready }) => connected && ready)) {
      return false;
    }
    const teachers = humans.filter(({ role }) => role === 'teacher').length;
    const students = humans.filter(({ role }) => role === 'student').length;
    return teachers <= TEACHER_CAPACITY && students <= STUDENT_CAPACITY;
  }

  beginCountdown(code, { now = Date.now(), countdownMs = 3000 } = {}) {
    const room = this.#requireRoom(code);
    if (room.phase !== 'preparing') throw new Error('이미 카운트다운 중입니다. (countdown active)');
    if (!this.allHumansReady(room.code)) {
      throw new Error('모든 플레이어가 준비 완료해야 합니다. (not all ready)');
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

    const teacherCount = room.players.filter(({ role }) => role === 'teacher').length;
    if (teacherCount === 0) room.players.push(this.#createBot(room, 'teacher'));
    while (room.players.length < ROOM_CAPACITY) room.players.push(this.#createBot(room, 'student'));

    room.phase = 'playing';
    room.started = true;
    room.countdownEndsAt = null;
    return room;
  }

  startRoom() {
    throw new Error('수동 경기 시작은 지원하지 않습니다. 모두 준비 완료해 주세요. (ready required)');
  }

  leaveRoom(code, playerId) {
    const normalizedCode = normalizeCode(code);
    const room = this.rooms.get(normalizedCode);
    if (!room) return null;

    const playerIndex = room.players.findIndex(({ id }) => id === playerId);
    if (playerIndex === -1) return room;
    if (room.phase !== 'playing') this.#cancelCountdown(room);
    room.players.splice(playerIndex, 1);
    if (room.players.length === 0) {
      this.rooms.delete(normalizedCode);
      return null;
    }
    if (room.hostId === playerId) room.hostId = room.players[0].id;
    return room;
  }

  #assertPreparing(room) {
    if (room.phase === 'playing') throw new Error('이미 시작된 방입니다. (already started)');
  }

  #requireHumanPlayer(room, playerId) {
    const player = room.players.find(({ id }) => id === playerId);
    if (!player || player.isBot) throw new Error('플레이어를 찾을 수 없습니다. (player not found)');
    return player;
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

  #createBot(room, role) {
    let id;
    do {
      this.botSequence += 1;
      id = `bot-${room.code}-${this.botSequence}`;
    } while (room.players.some((player) => player.id === id));

    return {
      id,
      name: `AI ${room.players.length + 1}`,
      rolePreference: role,
      role,
      isBot: true,
      ...normalizeLoadout(createBotLoadout(role, this.botSequence)),
      ready: true,
      connected: true,
    };
  }
}
