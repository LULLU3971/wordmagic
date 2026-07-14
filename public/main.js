import {
  MAX_EQUIPPED_SPELLS,
  ROBE_CATALOG,
  validateSpell,
} from '../shared/spell-system.js';
import {
  MAX_STORED_SPELLS,
  deleteStoredSpell,
  loadStoredSpells,
  pruneStoredSpellCookies,
  saveStoredSpell,
} from './spell-storage.js';
import { createDuelRenderer } from './renderer.js';
import { createRealtimeClient } from './realtime-client.js';

const PLAYER_NAME_KEY = 'typing-duel-player-name';
const EQUIPPED_SPELLS_KEY = 'typing-duel-equipped-spells';
const REDUCED_MOTION_KEY = 'typing-duel-reduced-motion';
const ARENA_WIDTH = 1280;
const ARENA_HEIGHT = 720;

const ELEMENT_LABELS = Object.freeze({
  fire: '화염',
  water: '물',
  wind: '바람',
  earth: '대지',
  lightning: '번개',
});

const ELEMENT_COLORS = Object.freeze({
  fire: '#ff694f',
  water: '#55b9ff',
  wind: '#72efc4',
  earth: '#d1a36b',
  lightning: '#ffe66d',
});

const GRADE_LABELS = Object.freeze({
  minor: '초급',
  standard: '중급',
  advanced: '상급',
  grand: '최상급',
  mythic: '신화',
});

const graphemeSegmenter = typeof Intl?.Segmenter === 'function'
  ? new Intl.Segmenter('ko', { granularity: 'grapheme' })
  : null;

function normalizeText(value) {
  return String(value ?? '').normalize('NFC').replace(/\r\n?/g, '\n');
}

function segmentGraphemes(value) {
  const normalized = normalizeText(value);
  if (graphemeSegmenter) {
    return Array.from(graphemeSegmenter.segment(normalized), ({ segment }) => segment);
  }
  return Array.from(normalized);
}

function clamp(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, Number(value) || 0));
}

export function buildTypingCommit(typing, text) {
  const normalized = normalizeText(text);
  if (!typing || typeof typing.id !== 'string' || !typing.id
    || segmentGraphemes(normalized).length !== 1) {
    return null;
  }
  const currentSequence = Number.isSafeInteger(typing.seq) ? typing.seq : 0;
  return {
    typingId: typing.id,
    seq: currentSequence + 1,
    text: normalized,
  };
}

export function splitTypingView(typing) {
  const target = segmentGraphemes(typing?.target);
  const progress = clamp(Math.floor(typing?.progress ?? 0), 0, target.length);
  return {
    typed: target.slice(0, progress).join(''),
    current: target[progress] ?? '',
    remaining: target.slice(progress + 1).join(''),
    completed: progress >= target.length && target.length > 0,
  };
}

export function countdownSeconds(room, now = Date.now()) {
  const end = Number(room?.countdownEndsAt);
  if (!Number.isFinite(end)) return 0;
  return Math.max(0, Math.ceil((end - Number(now)) / 1000));
}

export function isSameTypingSession(typing, capturedTypingId) {
  return Boolean(
    typing
    && typeof capturedTypingId === 'string'
    && capturedTypingId
    && typing.id === capturedTypingId,
  );
}

export function normalizeLobbyList(entries) {
  if (!Array.isArray(entries)) return [];
  const seen = new Set();
  const normalized = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const id = String(entry.id ?? entry.code ?? '').trim().toUpperCase();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const rawPlayers = Array.isArray(entry.players) ? entry.players.length : Number(entry.players);
    const players = clamp(Number.isFinite(rawPlayers) ? rawPlayers : entry.playerCount, 0, 2);
    const maxPlayers = clamp(entry.maxPlayers ?? 2, 1, 2);
    const phase = String(entry.phase ?? entry.status ?? 'preparing');
    const hostName = String(entry.hostName ?? entry.name ?? '이름 없는 마도사').trim().slice(0, 12);
    const title = String(entry.title ?? `${hostName}의 결투장`).trim().slice(0, 24);
    normalized.push(Object.freeze({
      id,
      title: title || `${hostName}의 결투장`,
      hostName,
      players,
      maxPlayers,
      locked: Boolean(entry.locked),
      phase,
      joinable: entry.joinable !== false && phase === 'preparing' && players < maxPlayers,
      createdAt: Number(entry.createdAt) || 0,
    }));
  }
  return normalized.sort((left, right) => right.createdAt - left.createdAt);
}

export function createImeCommitter(commit) {
  if (typeof commit !== 'function') throw new TypeError('commit callback is required');
  let composing = false;
  let suppressNextInput = null;

  function flush(value) {
    const text = normalizeText(value);
    if (!text) return false;
    commit(text);
    return true;
  }

  return Object.freeze({
    compositionStart() {
      composing = true;
      suppressNextInput = null;
    },
    compositionEnd(value) {
      composing = false;
      const text = normalizeText(value);
      const committed = flush(text);
      suppressNextInput = committed ? text : null;
      return committed;
    },
    input(value, { isComposing = false } = {}) {
      const text = normalizeText(value);
      if (composing || isComposing) return false;
      if (suppressNextInput !== null && text === suppressNextInput) {
        suppressNextInput = null;
        return false;
      }
      suppressNextInput = null;
      return flush(text);
    },
    reset() {
      composing = false;
      suppressNextInput = null;
    },
  });
}

function storageGet(storage, key) {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function storageSet(storage, key, value) {
  try {
    storage?.setItem(key, value);
  } catch {
    // Private browsing and storage policy failures must not block the duel.
  }
}

function formatTime(seconds) {
  const value = Math.max(0, Math.ceil(Number(seconds) || 0));
  const minutes = Math.floor(value / 60);
  return `${String(minutes).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
}

function gradeLabel(grade) {
  return GRADE_LABELS[grade] ?? grade ?? '-';
}

function elementLabel(element) {
  return ELEMENT_LABELS[element] ?? element ?? '-';
}

function createTextElement(documentRef, tagName, text, className = '') {
  const element = documentRef.createElement(tagName);
  if (className) element.className = className;
  element.textContent = String(text ?? '');
  return element;
}

export function bootTypingDuel(documentRef = document, windowRef = window) {
  const $ = (selector) => documentRef.querySelector(selector);
  const canvas = $('#game-canvas');
  if (!canvas) return null;

  const screens = [...documentRef.querySelectorAll('[data-screen]')];
  const motionPreference = windowRef.matchMedia?.('(prefers-reduced-motion: reduce)');
  const storedMotion = storageGet(windowRef.localStorage, REDUCED_MOTION_KEY);
  const initialReducedMotion = storedMotion === null
    ? Boolean(motionPreference?.matches)
    : storedMotion === 'true';
  const renderer = createDuelRenderer(canvas, { reducedMotion: initialReducedMotion });
  const socket = createRealtimeClient({ windowRef });

  const state = {
    room: null,
    snapshot: null,
    screen: 'landing',
    savedSpells: [],
    equippedSpellIds: [],
    activeTyping: null,
    pendingTypingStart: null,
    typingCommitChain: Promise.resolve(),
    keys: new Set(),
    reducedMotion: initialReducedMotion,
    countdownTimer: null,
    lastResetKey: null,
    lastTypingViewKey: null,
    spellSlotSignature: '',
    roomEpoch: 0,
    activeSessionId: null,
    lobbies: [],
    selectedLobby: null,
    lobbyRequest: null,
    lastResultSessionId: null,
  };
  let imeCommitter = null;

  function showScreen(name) {
    const changed = state.screen !== name;
    state.screen = name;
    for (const screen of screens) screen.hidden = screen.dataset.screen !== name;
    if (name === 'game') renderer.resize();
    if (!changed) return;
    const screen = screens.find((candidate) => candidate.dataset.screen === name);
    const focusTarget = name === 'game'
      ? canvas
      : screen?.querySelector('h1, h2, button, input');
    if (!focusTarget) return;
    if (!focusTarget.hasAttribute('tabindex') && /^H[12]$/.test(focusTarget.tagName)) {
      focusTarget.setAttribute('tabindex', '-1');
    }
    windowRef.requestAnimationFrame(() => focusTarget.focus({ preventScroll: true }));
  }

  function setConnectionStatus(message, isError = false) {
    const target = $('#connection-status');
    if (!target) return;
    target.textContent = message;
    target.style.color = isError ? 'var(--danger)' : '';
  }

  function showToast(message) {
    if (!message) return;
    const region = $('#toast-region');
    if (!region) return;
    const toast = createTextElement(documentRef, 'div', message, 'toast');
    region.append(toast);
    windowRef.setTimeout(() => toast.remove(), state.reducedMotion ? 1600 : 2800);
  }

  function setLobbyListStatus(message, isError = false) {
    const target = $('#lobby-list-status');
    if (!target) return;
    target.textContent = message;
    target.style.color = isError ? 'var(--danger)' : '';
  }

  function clearLobbySelection() {
    state.selectedLobby = null;
    const form = $('#join-room-form');
    if (form) form.hidden = true;
    const codeInput = $('#room-code');
    const passwordInput = $('#join-room-password');
    if (codeInput) codeInput.value = '';
    if (passwordInput) passwordInput.value = '';
  }

  function selectLobby(lobby) {
    if (!lobby?.joinable) return;
    state.selectedLobby = lobby;
    $('#room-code').value = lobby.id;
    $('#selected-lobby-title').textContent = lobby.title;
    $('#selected-lobby-meta').textContent = `${lobby.hostName} · ${lobby.players} / ${lobby.maxPlayers}명`;
    const passwordField = $('#join-password-field');
    passwordField.hidden = !lobby.locked;
    $('#join-room-password').value = '';
    const form = $('#join-room-form');
    form.hidden = false;
    windowRef.requestAnimationFrame(() => (
      lobby.locked ? $('#join-room-password') : form.querySelector('button[type="submit"]')
    )?.focus({ preventScroll: true }));
  }

  function renderLobbyList(entries = state.lobbies) {
    const list = $('#lobby-list');
    if (!list) return;
    list.replaceChildren();
    if (entries.length === 0) {
      list.append(createTextElement(
        documentRef,
        'p',
        '열려 있는 대기실이 없습니다. 첫 대기실을 만들어 보세요.',
        'lobby-list-empty',
      ));
      return;
    }
    for (const lobby of entries) {
      const item = documentRef.createElement('article');
      item.className = 'lobby-list-item';
      item.dataset.locked = String(lobby.locked);
      const details = documentRef.createElement('div');
      details.append(
        createTextElement(documentRef, 'strong', lobby.title),
        createTextElement(documentRef, 'small', `방장 ${lobby.hostName}`),
      );
      const badges = documentRef.createElement('div');
      badges.className = 'lobby-list-item__badges';
      badges.append(
        createTextElement(documentRef, 'span', lobby.locked ? '🔒 비밀번호' : '공개'),
        createTextElement(documentRef, 'span', `${lobby.players} / ${lobby.maxPlayers}명`),
      );
      details.append(badges);
      const joinButton = createTextElement(
        documentRef,
        'button',
        lobby.joinable ? '선택' : '입장 불가',
        'button button--ghost button--compact',
      );
      joinButton.type = 'button';
      joinButton.disabled = !lobby.joinable;
      joinButton.addEventListener('click', () => selectLobby(lobby));
      item.append(details, joinButton);
      list.append(item);
    }
  }

  async function refreshLobbies({ quiet = false } = {}) {
    if (state.lobbyRequest) return state.lobbyRequest;
    if (!quiet) setLobbyListStatus('온라인 대기실을 불러오는 중…');
    const fetchFn = windowRef.fetch?.bind(windowRef);
    if (typeof fetchFn !== 'function') {
      setLobbyListStatus('이 브라우저에서는 대기실 목록을 불러올 수 없습니다.', true);
      return [];
    }
    state.lobbyRequest = (async () => {
      try {
        const response = await fetchFn('/api/lobbies', {
          method: 'GET',
          headers: { accept: 'application/json' },
          credentials: 'same-origin',
          cache: 'no-store',
        });
        const data = await response.json();
        if (!response.ok || data?.ok === false || !Array.isArray(data?.lobbies)) {
          throw new Error(data?.error || '대기실 목록 응답이 올바르지 않습니다.');
        }
        state.lobbies = normalizeLobbyList(data.lobbies);
        renderLobbyList();
        setLobbyListStatus(
          state.lobbies.length > 0
            ? `${state.lobbies.length}개의 대기실이 기다리고 있습니다.`
            : '현재 참가할 수 있는 대기실이 없습니다.',
        );
        if (state.selectedLobby && !state.lobbies.some(({ id }) => id === state.selectedLobby.id)) {
          clearLobbySelection();
        }
        return state.lobbies;
      } catch (error) {
        if (!quiet) {
          setLobbyListStatus(
            error instanceof Error ? error.message : '대기실 목록을 불러오지 못했습니다.',
            true,
          );
        }
        return state.lobbies;
      } finally {
        state.lobbyRequest = null;
      }
    })();
    return state.lobbyRequest;
  }

  function emitAck(event, payload = {}) {
    const bootstrapsRoom = event === 'create-room' || event === 'join-room';
    if (!socket.connected && !bootstrapsRoom) {
      return Promise.resolve({ ok: false, error: '서버에 연결된 뒤 다시 시도해 주세요.' });
    }
    const requestEpoch = state.roomEpoch;
    return new Promise((resolve) => {
      let settled = false;
      const timeout = windowRef.setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve({ ok: false, error: '서버 응답이 늦어지고 있습니다.' });
      }, 5000);
      socket.emit(event, payload, (response) => {
        if (settled) return;
        settled = true;
        windowRef.clearTimeout(timeout);
        if (requestEpoch !== state.roomEpoch) {
          resolve({ ok: false, stale: true, error: '' });
          return;
        }
        resolve(response ?? { ok: false, error: '잘못된 서버 응답입니다.' });
      });
    });
  }

  function getIdentity() {
    const input = $('#player-name');
    const name = input?.value.trim() || '이름 없는 마도사';
    storageSet(windowRef.localStorage, PLAYER_NAME_KEY, name);
    return { name };
  }

  function equippedSpells() {
    const byId = new Map(state.savedSpells.map((spell) => [spell.id, spell]));
    return state.equippedSpellIds.map((id) => byId.get(id)).filter(Boolean);
  }

  function persistEquippedSpells() {
    storageSet(
      windowRef.localStorage,
      EQUIPPED_SPELLS_KEY,
      JSON.stringify(state.equippedSpellIds),
    );
  }

  function loadSpellLibrary() {
    pruneStoredSpellCookies(documentRef);
    const validSpells = [];
    for (const rawSpell of loadStoredSpells(documentRef)) {
      const validation = validateSpell(rawSpell);
      if (validation.ok && !validSpells.some(({ id }) => id === validation.value.id)) {
        validSpells.push(validation.value);
      }
    }
    state.savedSpells = validSpells.slice(0, MAX_STORED_SPELLS);

    let storedIds = null;
    try {
      const parsed = JSON.parse(storageGet(windowRef.localStorage, EQUIPPED_SPELLS_KEY) ?? 'null');
      if (Array.isArray(parsed)) storedIds = parsed;
    } catch {
      storedIds = null;
    }
    const validIds = new Set(state.savedSpells.map(({ id }) => id));
    state.equippedSpellIds = (storedIds ?? state.savedSpells.map(({ id }) => id))
      .filter((id, index, all) => (
        typeof id === 'string' && validIds.has(id) && all.indexOf(id) === index
      ))
      .slice(0, MAX_EQUIPPED_SPELLS);
    persistEquippedSpells();
  }

  function spellDraft() {
    return {
      id: $('#spell-edit-id')?.value || undefined,
      name: $('#spell-name')?.value ?? '',
      element: $('#spell-element')?.value ?? '',
      incantation: $('#spell-incantation')?.value ?? '',
    };
  }

  function renderSpellPreview() {
    const target = $('#spell-grade-preview');
    if (!target) return null;
    const validation = validateSpell(spellDraft());
    if (!validation.ok) {
      target.textContent = validation.errors[0]?.message
        ?? '마법 이름·속성·영창문을 입력하면 등급을 계산합니다.';
      target.dataset.valid = 'false';
      return null;
    }
    const spell = validation.value;
    target.dataset.valid = 'true';
    target.textContent = `${gradeLabel(spell.grade)} · 마나 ${spell.manaCost} · 피해 ${spell.damage} · 연출 x${spell.visualScale}`;
    return spell;
  }

  function resetSpellEditor() {
    $('#spell-editor-form')?.reset();
    const idInput = $('#spell-edit-id');
    if (idInput) idInput.value = '';
    const cancelButton = $('#cancel-spell-edit');
    if (cancelButton) cancelButton.hidden = true;
    renderSpellPreview();
  }

  function beginSpellEdit(spell) {
    $('#spell-edit-id').value = spell.id;
    $('#spell-name').value = spell.name;
    $('#spell-element').value = spell.element;
    $('#spell-incantation').value = spell.incantation;
    $('#cancel-spell-edit').hidden = false;
    renderSpellPreview();
    $('#spell-name').focus();
  }

  async function syncPreparation() {
    if (!state.room || state.room.phase === 'playing') return true;
    const result = await emitAck('update-preparation', { spells: equippedSpells() });
    if (!result.ok) {
      showToast(result.error);
      return false;
    }
    renderLobby(result.room);
    return true;
  }

  function spellActionButton(label, action, spell, disabled = false) {
    const button = createTextElement(documentRef, 'button', label);
    button.type = 'button';
    button.disabled = disabled;
    button.addEventListener('click', async () => {
      if (action === 'edit') {
        beginSpellEdit(spell);
        return;
      }
      if (action === 'delete') {
        const confirmed = typeof windowRef.confirm !== 'function'
          || windowRef.confirm(`"${spell.name}" 마법을 삭제할까요?`);
        if (!confirmed) return;
        deleteStoredSpell(spell.id, documentRef);
        state.savedSpells = state.savedSpells.filter(({ id }) => id !== spell.id);
        state.equippedSpellIds = state.equippedSpellIds.filter((id) => id !== spell.id);
        persistEquippedSpells();
        if ($('#spell-edit-id')?.value === spell.id) resetSpellEditor();
        renderSavedSpells();
        await syncPreparation();
        return;
      }

      const equipped = state.equippedSpellIds.includes(spell.id);
      if (equipped) {
        state.equippedSpellIds = state.equippedSpellIds.filter((id) => id !== spell.id);
      } else if (state.equippedSpellIds.length < MAX_EQUIPPED_SPELLS) {
        state.equippedSpellIds.push(spell.id);
      } else {
        showToast(`마법은 최대 ${MAX_EQUIPPED_SPELLS}개까지 장착할 수 있습니다.`);
        return;
      }
      persistEquippedSpells();
      renderSavedSpells();
      await syncPreparation();
    });
    return button;
  }

  function renderSavedSpells() {
    const list = $('#saved-spell-list');
    if (!list) return;
    list.replaceChildren();
    $('#equipped-spell-count').textContent = `${state.equippedSpellIds.length} / ${MAX_EQUIPPED_SPELLS}`;

    if (state.savedSpells.length === 0) {
      list.append(createTextElement(
        documentRef,
        'p',
        '아직 저장된 마법이 없습니다. 영창문을 만들어 첫 마법을 제작하세요.',
        'status-line',
      ));
      return;
    }

    for (const spell of state.savedSpells) {
      const equipped = state.equippedSpellIds.includes(spell.id);
      const card = documentRef.createElement('article');
      card.className = 'spell-card';
      card.dataset.equipped = String(equipped);
      card.style.setProperty('--element-color', ELEMENT_COLORS[spell.element] ?? '#9f7aea');

      const top = documentRef.createElement('div');
      top.className = 'spell-card__top';
      top.append(
        createTextElement(documentRef, 'h5', spell.name),
        createTextElement(documentRef, 'strong', gradeLabel(spell.grade)),
      );
      const incantation = createTextElement(documentRef, 'p', spell.incantation);
      incantation.title = spell.incantation;
      const stats = documentRef.createElement('div');
      stats.className = 'spell-card__stats';
      stats.append(
        createTextElement(documentRef, 'span', elementLabel(spell.element)),
        createTextElement(documentRef, 'span', `MP ${spell.manaCost}`),
        createTextElement(documentRef, 'span', `DMG ${spell.damage}`),
      );
      const actions = documentRef.createElement('div');
      actions.className = 'spell-card__actions';
      actions.append(
        spellActionButton(
          equipped ? '장착 해제' : '장착',
          'equip',
          spell,
          !equipped && state.equippedSpellIds.length >= MAX_EQUIPPED_SPELLS,
        ),
        spellActionButton('수정', 'edit', spell),
        spellActionButton('삭제', 'delete', spell),
      );
      card.append(top, incantation, stats, actions);
      list.append(card);
    }
  }

  function renderPlayerList(room) {
    const list = $('#player-list');
    if (!list) return;
    list.replaceChildren();
    $('#player-count').textContent = `${room.players.length} / 2`;
    for (const player of room.players) {
      const item = documentRef.createElement('li');
      item.className = 'player-card';
      const robe = ROBE_CATALOG.find(({ id }) => id === player.robeId);
      const avatar = createTextElement(documentRef, 'span', (player.name || '?').slice(0, 1), 'player-avatar');
      avatar.style.setProperty('--robe-color', robe?.color ?? '#635886');
      const details = documentRef.createElement('div');
      details.append(
        createTextElement(documentRef, 'strong', player.name || '이름 없는 마도사'),
        createTextElement(
          documentRef,
          'small',
          player.connected === false
            ? '연결 끊김'
            : player.ready
              ? '준비 완료'
              : `마법 ${player.spells?.length ?? 0}개 · ${robe?.name ?? '로브 미선택'}`,
        ),
      );
      const stateLabel = createTextElement(
        documentRef,
        'span',
        player.id === room.hostId ? '방장' : player.ready ? 'READY' : '준비 중',
        'badge',
      );
      item.append(avatar, details, stateLabel);
      list.append(item);
    }
  }

  function renderRobeShop(room) {
    const stockContainer = $('#robe-stock');
    if (!stockContainer) return;
    stockContainer.replaceChildren();
    for (const robe of ROBE_CATALOG) {
      const stock = room.robeStock?.find(({ id }) => id === robe.id);
      const selected = Boolean(stock?.selectedBySelf);
      const soldOut = Boolean(stock?.soldOut) && !selected;
      const card = documentRef.createElement('article');
      card.className = 'robe-card';
      card.dataset.selected = String(selected);
      card.dataset.soldOut = String(soldOut);
      card.style.setProperty('--robe-color', robe.color);
      card.style.setProperty('--robe-accent', robe.accentColor);
      card.append(
        createTextElement(documentRef, 'strong', robe.name),
        createTextElement(documentRef, 'span', robe.description),
        createTextElement(documentRef, 'small', `고유 문양 · ${robe.pattern}`),
      );
      const buyButton = createTextElement(
        documentRef,
        'button',
        selected ? '선택됨' : soldOut ? '매진' : '구매',
      );
      buyButton.type = 'button';
      buyButton.disabled = selected || soldOut;
      buyButton.addEventListener('click', async () => {
        const result = await emitAck('reserve-robe', { robeId: robe.id });
        if (!result.ok) {
          showToast(result.error);
          return;
        }
        renderLobby(result.room);
        showToast(`${robe.name}를 선점했습니다.`);
      });
      card.append(buyButton);
      stockContainer.append(card);
    }
    const selectedRobe = ROBE_CATALOG.find((robe) => (
      room.robeStock?.some(({ id, selectedBySelf }) => id === robe.id && selectedBySelf)
    ));
    $('#robe-shop-status').textContent = selectedRobe
      ? `${selectedRobe.name} 선점 완료 · 색상 ${selectedRobe.color} · 문양 ${selectedRobe.pattern}`
      : '아직 로브를 구매하지 않았습니다. 매진 전에 하나를 선점하세요.';
  }

  function stopCountdownPresentation() {
    if (state.countdownTimer !== null) {
      windowRef.clearInterval(state.countdownTimer);
      state.countdownTimer = null;
    }
    const overlay = $('#game-countdown');
    if (overlay) overlay.hidden = true;
  }

  function renderCountdown(room = state.room) {
    const seconds = countdownSeconds(room);
    const status = $('#countdown-status');
    if (!room || room.phase !== 'countdown') {
      if (status) status.textContent = '두 마도사가 모두 준비하면 3초 후 시작합니다.';
      stopCountdownPresentation();
      return;
    }
    if (status) status.textContent = `${seconds || 1}초 후 결투 시작`;
    const overlay = $('#game-countdown');
    if (overlay) {
      overlay.hidden = false;
      overlay.textContent = seconds > 0 ? String(seconds) : '결투!';
    }
  }

  function presentCountdown(room) {
    state.room = room;
    state.snapshot = null;
    showScreen('game');
    renderCountdown(room);
    if (state.countdownTimer === null) {
      state.countdownTimer = windowRef.setInterval(() => renderCountdown(state.room), 100);
    }
  }

  function renderLobby(room) {
    if (!room) return;
    state.room = room;
    $('#lobby-room-title').textContent = room.title ?? `${room.players?.[0]?.name ?? '마도사'}의 결투장`;
    $('#lobby-lock-state').textContent = room.locked ? '🔒 비공개' : '공개';
    renderPlayerList(room);
    renderRobeShop(room);
    const self = room.players.find(({ id }) => id === socket.id);
    const readyState = $('#ready-state');
    readyState.dataset.ready = String(Boolean(self?.ready));
    readyState.textContent = self?.ready ? '준비 완료' : '준비 전';
    const readyButton = $('#ready-toggle');
    readyButton.textContent = self?.ready ? '준비 취소' : '준비 완료';
    readyButton.disabled = !self || room.phase === 'countdown';

    if (room.phase === 'countdown') {
      presentCountdown(room);
    } else if (room.phase !== 'playing') {
      stopCountdownPresentation();
      state.lastResultSessionId = null;
      const returnLobby = $('#return-lobby');
      if (returnLobby) returnLobby.disabled = false;
      showScreen('lobby');
      renderCountdown(room);
    }
  }

  async function enterRoom(event, payload) {
    const entryEpoch = state.roomEpoch;
    const result = await emitAck(event, payload);
    if (entryEpoch !== state.roomEpoch || result.stale) return;
    if (!result.ok) {
      setConnectionStatus(result.error, true);
      return;
    }
    state.roomEpoch += 1;
    state.activeSessionId = null;
    clearLobbySelection();
    const createPassword = $('#create-room-password');
    if (createPassword) createPassword.value = '';
    renderLobby(result.room);
    await syncPreparation();
  }

  async function createRoom() {
    const title = $('#lobby-title')?.value.trim() ?? '';
    if (!title) {
      setConnectionStatus('대기실 이름을 입력해 주세요.', true);
      $('#lobby-title')?.focus();
      return;
    }
    const password = $('#create-room-password')?.value ?? '';
    await enterRoom('create-room', { ...getIdentity(), title, password });
  }

  async function joinRoom() {
    const code = $('#room-code')?.value.trim().toUpperCase() ?? '';
    if (!code || !state.selectedLobby) {
      setConnectionStatus('목록에서 입장할 대기실을 선택해 주세요.', true);
      return;
    }
    const password = $('#join-room-password')?.value ?? '';
    if (state.selectedLobby.locked && !password) {
      setConnectionStatus('비밀번호를 입력해 주세요.', true);
      $('#join-room-password')?.focus();
      return;
    }
    await enterRoom('join-room', { ...getIdentity(), code, password });
  }

  function clearTyping() {
    state.activeTyping = null;
    state.lastResetKey = null;
    state.lastTypingViewKey = null;
    if (imeCommitter) imeCommitter.reset();
    const input = $('#typing-input');
    if (input) {
      input.value = '';
      input.blur();
    }
    const bubble = $('#incantation-bubble');
    if (bubble) bubble.hidden = true;
  }

  function resetPendingTypingStart() {
    state.pendingTypingStart = null;
  }

  function returnToMain() {
    if (socket.connected) socket.emit('leave-room');
    state.roomEpoch += 1;
    state.activeSessionId = null;
    resetPendingTypingStart();
    stopCountdownPresentation();
    clearTyping();
    state.room = null;
    state.snapshot = null;
    state.keys.clear();
    state.spellSlotSignature = '';
    $('#connection-overlay').hidden = true;
    documentRef.title = '타자 마법 결투';
    showScreen('landing');
    clearLobbySelection();
    void refreshLobbies();
  }

  function renderSpellSlots(self) {
    const spells = Array.isArray(self?.spells) ? self.spells.slice(0, MAX_EQUIPPED_SPELLS) : [];
    const signature = spells.map(({ id, name, grade, manaCost }) => (
      `${id}|${name}|${grade}|${manaCost}`
    )).join('::');
    const container = $('#spell-slots');
    if (signature !== state.spellSlotSignature) {
      state.spellSlotSignature = signature;
      container.replaceChildren();
      spells.forEach((spell, index) => {
        const button = documentRef.createElement('button');
        button.type = 'button';
        button.className = 'spell-slot';
        button.dataset.slot = String(index);
        button.style.setProperty('--element-color', ELEMENT_COLORS[spell.element] ?? '#9f7aea');
        button.append(
          createTextElement(documentRef, 'kbd', String(index + 1)),
          createTextElement(documentRef, 'strong', spell.name),
          createTextElement(documentRef, 'small', `${gradeLabel(spell.grade)} · MP ${spell.manaCost}`),
        );
        button.addEventListener('click', () => startCast(index));
        container.append(button);
      });
    }
    [...container.children].forEach((button, index) => {
      const spell = spells[index];
      button.disabled = !spell
        || self?.state !== 'mobile'
        || Boolean(state.activeTyping)
        || Number(self?.mana) < Number(spell.manaCost);
    });
  }

  function positionIncantationBubble(self) {
    const bubble = $('#incantation-bubble');
    if (!bubble || bubble.hidden || !self) return;
    const centerX = (Number(self.x) || 0) + (Number(self.width) || 44) / 2;
    const topY = Number(self.y) || 0;
    const shellWidth = Number(bubble.parentElement?.clientWidth) || ARENA_WIDTH;
    const bubbleWidth = Number(bubble.offsetWidth) || Math.min(520, shellWidth * 0.86);
    const horizontalInset = clamp(((bubbleWidth / 2 + 12) / shellWidth) * 100, 10, 48);
    bubble.style.left = `${clamp(
      (centerX / ARENA_WIDTH) * 100,
      horizontalInset,
      100 - horizontalInset,
    )}%`;
    bubble.style.top = `${clamp((topY / ARENA_HEIGHT) * 100, 18, 78)}%`;
    bubble.style.bottom = 'auto';
    bubble.style.transform = 'translate(-50%, calc(-100% - 12px))';
  }

  function keepCurrentCharacterVisible(typing) {
    const key = `${typing?.id ?? ''}:${typing?.progress ?? 0}`;
    if (state.lastTypingViewKey === key) return;
    state.lastTypingViewKey = key;
    const currentCharacter = $('#current-character');
    const line = currentCharacter?.parentElement;
    if (!line) return;
    windowRef.requestAnimationFrame(() => {
      const currentTop = Number(currentCharacter.offsetTop) || 0;
      const visibleHeight = Number(line.clientHeight) || 0;
      line.scrollTop = Math.max(0, currentTop - visibleHeight / 2);
    });
  }

  function renderTyping(typing = state.activeTyping) {
    const bubble = $('#incantation-bubble');
    if (!typing?.active && !typing?.target) {
      bubble.hidden = true;
      return;
    }
    const view = splitTypingView(typing);
    bubble.hidden = false;
    $('#typed-text').textContent = view.typed;
    $('#current-character').textContent = view.current;
    $('#remaining-text').textContent = view.remaining;
    const spell = state.snapshot?.self?.spells?.find(({ id }) => id === typing.spellId);
    const meditation = typing.mode === 'meditation';
    $('#cast-spell-name').textContent = meditation
      ? '명상 · 한 글자당 마나 +1'
      : spell?.name ?? '마법 영창';
    $('#cast-grade').textContent = meditation ? 'MANA' : gradeLabel(spell?.grade);
    positionIncantationBubble(state.snapshot?.self);
    keepCurrentCharacterVisible(typing);
  }

  function applyTypingState(typing, { focus = true } = {}) {
    if (!typing) return;
    const current = state.activeTyping;
    if (current?.id === typing.id && Number(typing.seq) < Number(current.seq)) return;
    const isNew = current?.id !== typing.id;
    state.activeTyping = { ...typing };
    renderTyping();

    const pendingStart = state.pendingTypingStart;
    if (pendingStart?.cancelRequested && !pendingStart.cancelSent) {
      pendingStart.cancelSent = true;
      void cancelTypingById(typing.id);
    }

    if (typing.reset) {
      const resetKey = `${typing.id}:${typing.seq}`;
      if (state.lastResetKey !== resetKey) {
        state.lastResetKey = resetKey;
        showToast('오타! 영창이 처음부터 다시 시작됩니다.');
        const bubble = $('#incantation-bubble');
        bubble.dataset.reset = 'true';
        windowRef.setTimeout(() => {
          if (bubble.dataset.reset === 'true') bubble.dataset.reset = 'false';
        }, 260);
      }
    }

    if (focus && (isNew || documentRef.activeElement !== $('#typing-input'))) {
      const input = $('#typing-input');
      input.value = '';
      windowRef.requestAnimationFrame(() => input.focus({ preventScroll: true }));
    }
  }

  function renderOpponentCast(opponent) {
    const panel = $('#opponent-cast');
    const active = opponent?.state === 'casting' && Number(opponent.castingProgress) >= 0;
    panel.hidden = !active;
    if (!active) return;
    $('#opponent-cast-label').textContent = `상대 ${elementLabel(opponent.castingElement)} ${gradeLabel(opponent.castingGrade)} 영창 중`;
    const bar = panel.querySelector('i');
    bar.style.width = `${clamp(opponent.castingProgress, 0, 1) * 100}%`;
  }

  function renderMeditationStatus(self) {
    const target = $('#meditation-status');
    const cooldown = Math.max(0, Number(self?.meditationCooldown) || 0);
    if (self?.state === 'meditating') {
      target.textContent = '명상 중 · 오타 시 종료 · 한 글자당 MP +1';
    } else if (cooldown > 0) {
      target.textContent = `명상 재정비 ${cooldown.toFixed(1)}초`;
    } else if (Number(self?.mana) >= Number(self?.maxMana)) {
      target.textContent = '마나 충전 완료';
    } else {
      target.textContent = '명상 준비 · R';
    }
  }

  function showResult(snapshot) {
    if (state.lastResultSessionId === snapshot?.sessionId && state.screen === 'result') return;
    state.lastResultSessionId = snapshot?.sessionId ?? state.activeSessionId ?? 'finished';
    const winnerId = snapshot?.winnerId;
    const selfId = snapshot?.self?.id ?? socket.id;
    const won = winnerId && winnerId === selfId;
    const draw = !winnerId;
    $('#result-emblem').textContent = draw ? '≡' : won ? '✦' : '×';
    $('#result-title').textContent = draw ? '무승부' : won ? '결투 승리' : '결투 패배';
    $('#result-summary').textContent = snapshot.endReason === 'timeout'
      ? '시간이 다했습니다. 남은 체력으로 승부를 결정했습니다.'
      : snapshot.endReason === 'disconnect'
        ? '상대의 연결이 끊어져 결투가 종료되었습니다.'
        : '마법 결투가 끝났습니다.';
    $('#rematch-status').textContent = '5초 후 같은 대기실로 돌아갑니다. 주문과 로브는 그대로 유지됩니다.';
    $('#return-lobby').disabled = true;
    resetPendingTypingStart();
    clearTyping();
    documentRef.title = `${$('#result-title').textContent} · 타자 마법 결투`;
    showScreen('result');
  }

  function renderSnapshot(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return;
    state.snapshot = snapshot;
    const self = snapshot.self;
    if (!self) return;
    const opponent = snapshot.players?.find(({ id }) => id !== self.id) ?? null;
    $('#self-name').textContent = self.name ?? '나';
    $('#health-value').textContent = String(Math.max(0, Math.ceil(Number(self.hp) || 0)));
    $('#health-bar').style.width = `${clamp((self.hp / Math.max(1, self.maxHp)) * 100, 0, 100)}%`;
    $('#mana-value').textContent = `${Math.floor(Number(self.mana) || 0)} / ${Math.floor(Number(self.maxMana) || 100)}`;
    $('#mana-bar').style.width = `${clamp((self.mana / Math.max(1, self.maxMana)) * 100, 0, 100)}%`;
    $('#round-timer').textContent = formatTime(snapshot.timeRemaining);
    $('#opponent-name').textContent = opponent?.name ?? '상대';
    $('#opponent-health-value').textContent = String(Math.max(0, Math.ceil(Number(opponent?.hp) || 0)));
    $('#opponent-health-bar').style.width = `${clamp(((opponent?.hp ?? 0) / Math.max(1, opponent?.maxHp ?? 100)) * 100, 0, 100)}%`;
    renderSpellSlots(self);
    renderOpponentCast(opponent);
    renderMeditationStatus(self);

    if (self.typing) {
      applyTypingState(self.typing, { focus: false });
    } else if (state.activeTyping && !['casting', 'meditating'].includes(self.state)) {
      clearTyping();
    } else {
      positionIncantationBubble(self);
    }

    if (snapshot.status === 'finished') showResult(snapshot);
  }

  async function startTyping(event, payload = {}) {
    if (state.screen !== 'game' || state.activeTyping || state.pendingTypingStart
      || state.snapshot?.status !== 'playing') return;
    const pendingStart = {
      sessionId: state.activeSessionId,
      cancelRequested: false,
      cancelSent: false,
    };
    state.pendingTypingStart = pendingStart;
    const result = await emitAck(event, payload);
    if (state.pendingTypingStart !== pendingStart) return;
    state.pendingTypingStart = null;
    if (result.stale || state.screen !== 'game'
      || pendingStart.sessionId !== state.activeSessionId) return;
    if (!result.ok) {
      showToast(result.error);
      return;
    }
    state.keys.clear();
    if (!result.typing) return;
    if (pendingStart.cancelRequested) {
      if (!pendingStart.cancelSent) await cancelTypingById(result.typing.id);
      return;
    }
    applyTypingState(result.typing);
  }

  async function startCast(slot) {
    await startTyping('start-cast', { slot });
  }

  async function startMeditation() {
    await startTyping('start-meditation');
  }

  async function cancelTypingById(typingId) {
    const result = await emitAck('typing-cancel', { typingId });
    if (!result.ok) {
      if (!result.stale) showToast(result.error);
      return false;
    }
    if (isSameTypingSession(state.activeTyping, typingId)) clearTyping();
    return true;
  }

  async function cancelActiveTyping() {
    if (!state.activeTyping) return;
    const capturedTypingId = state.activeTyping.id;
    if (state.pendingTypingStart) {
      state.pendingTypingStart.cancelRequested = true;
      state.pendingTypingStart.cancelSent = true;
    }
    await cancelTypingById(capturedTypingId);
  }

  async function commitTypingText(text) {
    const typing = state.activeTyping;
    const payload = buildTypingCommit(typing, text);
    if (!payload) return;
    const result = await emitAck('typing-commit', payload);
    if (!result.ok) {
      showToast(result.error);
      return;
    }
    if (result.typing) applyTypingState(result.typing, { focus: false });
    if (result.completed) {
      showToast('마법 발동!');
      clearTyping();
    } else if (result.ended) {
      showToast(`명상 종료 · 마나 +${result.manaGained ?? 0} · 5초 재정비`);
      clearTyping();
    }
  }

  function queueTypingCommit(text) {
    const capturedTypingId = state.activeTyping?.id;
    if (!capturedTypingId) return;
    state.typingCommitChain = state.typingCommitChain
      .then(() => {
        if (!isSameTypingSession(state.activeTyping, capturedTypingId)) return undefined;
        return commitTypingText(text);
      })
      .catch(() => showToast('타자 입력을 처리하지 못했습니다.'));
  }

  imeCommitter = createImeCommitter(queueTypingCommit);
  const typingInput = $('#typing-input');
  typingInput.addEventListener('compositionstart', () => imeCommitter.compositionStart());
  typingInput.addEventListener('compositionend', (event) => {
    imeCommitter.compositionEnd(typingInput.value || event.data);
    typingInput.value = '';
  });
  typingInput.addEventListener('input', (event) => {
    imeCommitter.input(typingInput.value, { isComposing: event.isComposing });
    if (!event.isComposing) typingInput.value = '';
  });
  typingInput.addEventListener('paste', (event) => {
    event.preventDefault();
    showToast('붙여넣기는 사용할 수 없습니다. 한 글자씩 영창해 주세요.');
  });

  function currentInput() {
    return {
      left: state.keys.has('KeyA'),
      right: state.keys.has('KeyD'),
      jump: state.keys.has('Space'),
      dash: state.keys.has('ShiftLeft') || state.keys.has('ShiftRight'),
    };
  }

  $('#create-room-form').addEventListener('submit', (event) => {
    event.preventDefault();
    void createRoom();
  });
  $('#join-room-form').addEventListener('submit', (event) => {
    event.preventDefault();
    void joinRoom();
  });
  $('#refresh-lobbies').addEventListener('click', () => void refreshLobbies());
  $('#cancel-lobby-selection').addEventListener('click', clearLobbySelection);
  $('#spell-editor-form').addEventListener('input', renderSpellPreview);
  $('#spell-editor-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const validation = validateSpell(spellDraft());
    if (!validation.ok) {
      showToast(validation.errors[0]?.message ?? '마법 정보를 확인해 주세요.');
      renderSpellPreview();
      return;
    }
    const spell = validation.value;
    try {
      const editingExisting = state.savedSpells.some(({ id }) => id === spell.id);
      saveStoredSpell(spell, documentRef);
      state.savedSpells = editingExisting
        ? state.savedSpells.map((entry) => entry.id === spell.id ? spell : entry)
        : [...state.savedSpells, spell].slice(0, MAX_STORED_SPELLS);
      if (!editingExisting && state.equippedSpellIds.length < MAX_EQUIPPED_SPELLS) {
        state.equippedSpellIds.push(spell.id);
        persistEquippedSpells();
      }
      resetSpellEditor();
      renderSavedSpells();
      await syncPreparation();
      showToast(`${spell.name} 저장 완료 · ${gradeLabel(spell.grade)}`);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '마법을 저장하지 못했습니다.');
    }
  });
  $('#cancel-spell-edit').addEventListener('click', resetSpellEditor);
  $('#ready-toggle').addEventListener('click', async () => {
    const self = state.room?.players.find(({ id }) => id === socket.id);
    if (!self) return;
    if (!self.ready && state.equippedSpellIds.length === 0) {
      showToast('마법을 하나 이상 장착해 주세요.');
      return;
    }
    if (!self.ready && !self.robeId) {
      showToast('중앙 상점에서 로브를 선점해 주세요.');
      return;
    }
    const result = await emitAck('set-ready', { ready: !self.ready });
    if (!result.ok) showToast(result.error);
    else renderLobby(result.room);
  });
  $('#leave-room').addEventListener('click', returnToMain);
  $('#return-lobby').addEventListener('click', () => {
    if (state.room?.phase !== 'playing' && state.room?.phase !== 'countdown') renderLobby(state.room);
  });
  $('#return-main').addEventListener('click', returnToMain);
  $('#connection-return-main').addEventListener('click', returnToMain);
  $('#reduced-motion').addEventListener('change', (event) => {
    state.reducedMotion = Boolean(event.target.checked);
    renderer.setReducedMotion(state.reducedMotion);
    documentRef.body.classList.toggle('reduce-motion', state.reducedMotion);
    storageSet(windowRef.localStorage, REDUCED_MOTION_KEY, String(state.reducedMotion));
  });

  const spellKeys = Object.freeze({
    Digit1: 0,
    Digit2: 1,
    Digit3: 2,
    Digit4: 3,
    Digit5: 4,
  });

  windowRef.addEventListener('keydown', (event) => {
    if (state.screen !== 'game' || state.snapshot?.status !== 'playing') return;
    if (event.code === 'Escape' && (state.activeTyping || state.pendingTypingStart)) {
      event.preventDefault();
      if (state.pendingTypingStart) state.pendingTypingStart.cancelRequested = true;
      if (state.activeTyping) void cancelActiveTyping();
      return;
    }
    if (state.activeTyping || state.pendingTypingStart) return;
    if (Object.hasOwn(spellKeys, event.code)) {
      event.preventDefault();
      if (!event.repeat) void startCast(spellKeys[event.code]);
      return;
    }
    if (event.code === 'KeyR') {
      event.preventDefault();
      if (!event.repeat) void startMeditation();
      return;
    }
    if (['KeyA', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight'].includes(event.code)) {
      if (event.code === 'Space') event.preventDefault();
      state.keys.add(event.code);
    }
  });
  windowRef.addEventListener('keyup', (event) => state.keys.delete(event.code));
  windowRef.addEventListener('blur', () => state.keys.clear());
  windowRef.addEventListener('resize', () => renderer.resize());
  canvas.addEventListener('pointerdown', () => {
    if (state.activeTyping) typingInput.focus({ preventScroll: true });
    else canvas.focus({ preventScroll: true });
  });

  socket.on('connect', () => {
    setConnectionStatus('서버 연결 완료 · 마법 결투를 준비할 수 있습니다.');
    if (socket.recovered || state.screen === 'landing') $('#connection-overlay').hidden = true;
    if (state.screen === 'landing') void refreshLobbies({ quiet: true });
  });
  socket.on('disconnect', () => {
    setConnectionStatus('서버 연결이 끊어졌습니다. 재연결 중…', true);
    state.roomEpoch += 1;
    state.activeSessionId = null;
    resetPendingTypingStart();
    state.keys.clear();
    clearTyping();
    if (state.screen !== 'landing') $('#connection-overlay').hidden = false;
  });
  socket.on('lobby-state', (room) => {
    if (!state.room || room?.code !== state.room.code) return;
    renderLobby(room);
  });
  socket.on('lobby-list', ({ lobbies } = {}) => {
    if (!Array.isArray(lobbies)) return;
    state.lobbies = normalizeLobbyList(lobbies);
    if (state.screen === 'landing') {
      renderLobbyList();
      setLobbyListStatus(
        state.lobbies.length > 0
          ? `${state.lobbies.length}개의 대기실이 기다리고 있습니다.`
          : '현재 참가할 수 있는 대기실이 없습니다.',
      );
    }
  });
  const handleRematchReady = (payload) => {
    const room = payload?.room ?? payload;
    if (!state.room || room?.code !== state.room.code) return;
    state.activeSessionId = null;
    resetPendingTypingStart();
    state.snapshot = null;
    state.keys.clear();
    clearTyping();
    renderLobby(room);
    showToast('같은 대기실로 돌아왔습니다. 준비하면 바로 재경기할 수 있습니다.');
  };
  socket.on('rematch-ready', handleRematchReady);
  socket.on('returned-to-lobby', handleRematchReady);
  socket.on('countdown-started', (room) => {
    if (!state.room || room?.code !== state.room.code) return;
    renderLobby(room);
  });
  socket.on('game-start', (payload) => {
    if (!state.room || payload?.room?.code !== state.room.code) return;
    stopCountdownPresentation();
    state.room = payload?.room ?? state.room;
    state.activeSessionId = payload?.snapshot?.sessionId ?? null;
    resetPendingTypingStart();
    state.keys.clear();
    showScreen('game');
    if (payload?.snapshot) renderSnapshot(payload.snapshot);
    showToast('결투 시작! 영창으로 상대를 압도하세요.');
  });
  socket.on('snapshot', (snapshot) => {
    if (!state.activeSessionId || snapshot?.sessionId !== state.activeSessionId
      || snapshot?.roomCode !== state.room?.code) return;
    renderSnapshot(snapshot);
  });
  socket.on('typing-state', (typing) => {
    if (!state.activeSessionId || typing?.sessionId !== state.activeSessionId) return;
    applyTypingState(typing);
  });
  socket.on('typing-ended', ({ reason, typingId, sessionId } = {}) => {
    if (!state.activeSessionId || sessionId !== state.activeSessionId) return;
    if (typingId && state.activeTyping && !isSameTypingSession(state.activeTyping, typingId)) return;
    if (reason === 'interrupted') showToast('영창이 방해받아 중단되었습니다.');
    if (reason === 'mistake') showToast('명상 오타 · 5초 재정비');
    clearTyping();
  });
  socket.on('notice', showToast);

  windowRef.setInterval(() => {
    if (state.screen === 'game' && state.snapshot?.status === 'playing' && socket.connected) {
      socket.emit('input', currentInput());
    }
  }, 50);
  windowRef.setInterval(() => {
    if (state.screen === 'landing') void refreshLobbies({ quiet: true });
  }, 4000);

  function frame() {
    if (state.screen === 'game') renderer.render(state.snapshot, socket.id);
    windowRef.requestAnimationFrame(frame);
  }

  if (!socket.connected) {
    setConnectionStatus('대기실을 만들거나 목록에서 온라인 결투에 입장하세요.');
  }
  loadSpellLibrary();
  renderSavedSpells();
  renderSpellPreview();
  const savedName = storageGet(windowRef.localStorage, PLAYER_NAME_KEY);
  if (savedName) $('#player-name').value = savedName;
  $('#reduced-motion').checked = state.reducedMotion;
  documentRef.body.classList.toggle('reduce-motion', state.reducedMotion);
  void refreshLobbies();
  frame();

  return Object.freeze({ socket, renderer, state });
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  bootTypingDuel(document, window);
}
