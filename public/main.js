import { getThreatVisuals } from '/shared/threat.js';
import {
  defaultLoadoutForRole,
  getCatalogForRole,
} from '/shared/loadouts.js';
import { GameAudio } from './audio.js';
import { GameRenderer } from './renderer.js';

const $ = (selector) => document.querySelector(selector);
const screens = [...document.querySelectorAll('[data-screen]')];
const canvas = $('#game-canvas');
const renderer = new GameRenderer(canvas);
const audio = new GameAudio();
const socket = window.io({ transports: ['websocket', 'polling'] });

const state = {
  room: null,
  snapshot: null,
  screen: 'landing',
  reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  keys: new Set(),
  facing: null,
  pointerAiming: false,
  lastThreatSequence: -1,
  renderingPreparation: false,
};

function showScreen(name) {
  const changed = state.screen !== name;
  state.screen = name;
  for (const screen of screens) screen.hidden = screen.dataset.screen !== name;
  if (name === 'game') renderer.resize();
  if (changed) {
    const screen = screens.find((candidate) => candidate.dataset.screen === name);
    const focusTarget = name === 'game'
      ? canvas
      : screen?.querySelector('h1, h2, button, input');
    if (focusTarget) {
      if (!focusTarget.hasAttribute('tabindex') && /^H[12]$/.test(focusTarget.tagName)) {
        focusTarget.setAttribute('tabindex', '-1');
      }
      window.requestAnimationFrame(() => focusTarget.focus({ preventScroll: true }));
    }
  }
}

function getIdentity() {
  const name = $('#player-name').value.trim() || '이름 없는 학생';
  const rolePreference = $('#role-preference').value;
  localStorage.setItem('night-study-name', name);
  return { name, rolePreference };
}

function emitAck(event, payload = {}) {
  return new Promise((resolve) => {
    const timeout = window.setTimeout(
      () => resolve({ ok: false, error: '서버 응답이 늦어지고 있습니다.' }),
      5000,
    );
    socket.emit(event, payload, (response) => {
      window.clearTimeout(timeout);
      resolve(response ?? { ok: false, error: '잘못된 서버 응답입니다.' });
    });
  });
}

function setStatus(message, isError = false) {
  const status = $('#connection-status');
  status.textContent = message;
  status.style.color = isError ? '#d75b52' : '';
}

function showToast(message) {
  if (!message) return;
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.textContent = message;
  $('#toast-region').append(toast);
  window.setTimeout(() => toast.remove(), 2800);
}

function roleText(player) {
  const preference = player.role ?? player.rolePreference;
  if (preference === 'teacher') return '선생님';
  if (preference === 'student') return '학생';
  return '무작위';
}

function appendOption(select, entry, selectedId) {
  const option = document.createElement('option');
  option.value = entry.id;
  option.textContent = entry.name;
  option.selected = entry.id === selectedId;
  select.append(option);
}

function renderPreparation(player) {
  if (!player) return;
  const role = player.role === 'teacher' ? 'teacher' : 'student';
  const catalog = getCatalogForRole(role);
  if (!catalog) return;
  state.renderingPreparation = true;

  $('#preparation-role').value = role;
  const characterSelect = $('#preparation-character');
  characterSelect.replaceChildren();
  for (const character of catalog.characters) {
    appendOption(characterSelect, character, player.characterId);
  }

  const itemSelect = $('#preparation-item');
  itemSelect.replaceChildren();
  if (catalog.items.length === 0) {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = '장착 아이템 없음';
    itemSelect.append(option);
    itemSelect.disabled = true;
  } else {
    itemSelect.disabled = false;
    for (const item of catalog.items) appendOption(itemSelect, item, player.itemId);
  }

  const selectedPerks = new Set(player.perkIds ?? []);
  const perkOptions = $('#perk-options');
  perkOptions.replaceChildren();
  for (const perk of catalog.perks) {
    const label = document.createElement('label');
    label.className = 'perk-option';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.name = 'perkIds';
    input.value = perk.id;
    input.checked = selectedPerks.has(perk.id);
    const copy = document.createElement('span');
    const name = document.createElement('strong');
    name.textContent = perk.name;
    const description = document.createElement('small');
    description.textContent = perk.description;
    copy.append(name, description);
    label.append(input, copy);
    perkOptions.append(label);
  }

  const character = catalog.characters.find(({ id }) => id === player.characterId)
    ?? catalog.characters[0];
  const item = catalog.items.find(({ id }) => id === player.itemId);
  $('#selection-description').textContent = [
    character ? `${character.ability} — ${character.description}` : '',
    item?.description ?? '',
  ].filter(Boolean).join(' · ');
  $('#perk-count').textContent = `${selectedPerks.size} / ${catalog.maxPerks}`;
  const readyState = $('#ready-state');
  readyState.dataset.ready = String(Boolean(player.ready));
  readyState.textContent = player.ready ? '준비 완료' : '준비 전';
  $('#ready-toggle').textContent = player.ready ? '준비 취소' : '준비 완료';
  state.renderingPreparation = false;
}

function currentPreparation() {
  const role = $('#preparation-role').value;
  return {
    role,
    characterId: $('#preparation-character').value,
    itemId: role === 'teacher' ? null : $('#preparation-item').value,
    perkIds: [...document.querySelectorAll('#perk-options input:checked')]
      .map(({ value }) => value),
  };
}

function renderCountdown(room = state.room) {
  const status = $('#countdown-status');
  if (!room || room.phase !== 'countdown' || !room.countdownEndsAt) {
    status.textContent = '모두 준비하면 자동으로 시작합니다.';
    return;
  }
  const seconds = Math.max(0, Math.ceil((room.countdownEndsAt - Date.now()) / 1000));
  status.textContent = `${seconds || 1}초 후 야간 활동을 시작합니다. 선택을 바꾸면 취소됩니다.`;
}

function renderLobby(room) {
  if (!room) return;
  state.room = room;
  $('#lobby-room-code').textContent = room.code;
  $('#player-count').textContent = `${room.players.length} / 5`;
  const list = $('#player-list');
  list.replaceChildren();
  for (const player of room.players) {
    const item = document.createElement('li');
    const avatar = document.createElement('span');
    avatar.className = 'player-avatar';
    avatar.textContent = (player.name || '?').slice(0, 1);
    const meta = document.createElement('div');
    meta.className = 'player-meta';
    const name = document.createElement('strong');
    name.textContent = player.name;
    const note = document.createElement('span');
    const presence = player.isBot
      ? '봇 플레이어'
      : player.connected === false
        ? '연결 끊김'
        : player.ready
          ? '준비 완료'
          : '선택 중';
    note.textContent = `${player.id === room.hostId ? '방장 · ' : ''}${presence}`;
    meta.append(name, note);
    const role = document.createElement('span');
    role.className = 'role-chip';
    role.textContent = roleText(player);
    item.append(avatar, meta, role);
    list.append(item);
  }
  renderPreparation(room.players.find(({ id }) => id === socket.id));
  renderCountdown(room);
  showScreen('lobby');
}

async function createRoom() {
  await audio.unlock();
  const result = await emitAck('create-room', getIdentity());
  if (!result.ok) {
    setStatus(result.error, true);
    return;
  }
  renderLobby(result.room);
  audio.playUiTone();
}

async function savePreparation(selection = currentPreparation()) {
  const result = await emitAck('update-preparation', selection);
  if (!result.ok) {
    showToast(result.error);
    if (state.room) renderLobby(state.room);
    return false;
  }
  renderLobby(result.room);
  return true;
}

async function joinRoom() {
  await audio.unlock();
  const code = $('#room-code').value.trim().toUpperCase();
  if (code.length !== 6) {
    setStatus('초대 코드 6자리를 입력해 주세요.', true);
    return;
  }
  const result = await emitAck('join-room', { ...getIdentity(), code });
  if (!result.ok) {
    setStatus(result.error, true);
    return;
  }
  renderLobby(result.room);
  audio.playUiTone();
}

function formatTime(seconds = 0) {
  const safe = Math.max(0, Math.ceil(seconds));
  const minutes = Math.floor(safe / 60);
  return `${String(minutes).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`;
}

function renderSurvivors(students = []) {
  const panel = $('#survivor-panel');
  panel.replaceChildren();
  for (const student of students) {
    const chip = document.createElement('div');
    chip.className = 'survivor-chip';
    chip.dataset.status = student.status;
    chip.dataset.health = student.healthState ?? '';
    const dot = document.createElement('span');
    dot.textContent = student.status === 'active' ? '●' : student.status === 'chair' ? '!' : '×';
    const label = document.createElement('span');
    let activityText = {
      active: '활동 중', chair: '생각하는 의자', eliminated: '퇴장', escaped: '탈출',
    }[student.status] ?? student.status;
    if (student.status === 'chair' && Number.isFinite(student.chairTimeRemaining)) {
      activityText = `생각하는 의자 ${Math.ceil(student.chairTimeRemaining)}초`;
    }
    const healthText = student.status === 'active'
      ? { healthy: '정상', injured: '부상', downed: '쓰러짐' }[student.healthState]
      : null;
    const statusText = healthText ?? activityText;
    label.textContent = `${student.name} · ${statusText}`;
    chip.append(dot, label);
    panel.append(chip);
  }
}

function renderSnapshot(snapshot) {
  if (!state.room || state.screen === 'landing') return;
  if (!snapshot.map && state.snapshot?.map) {
    snapshot = { ...snapshot, map: state.snapshot.map };
  }
  state.snapshot = snapshot;
  $('#game-timer').textContent = formatTime(snapshot.timeRemaining);
  const completed = snapshot.missions?.filter(({ completed: done }) => done).length ?? 0;
  const required = snapshot.requiredMissionCount ?? 4;
  $('#mission-count').textContent = `${Math.min(completed, required)} / ${required}`;
  $('#mission-progress').style.width = `${required ? Math.min(1, completed / required) * 100 : 0}%`;
  $('#role-label').textContent = snapshot.self?.role === 'teacher' ? '당직 선생님' : '학생';
  $('#player-label').textContent = snapshot.self?.name ?? '';
  const healthText = snapshot.self?.status === 'chair'
    ? `생각하는 의자`
    : snapshot.self?.status === 'eliminated'
      ? '퇴장'
      : snapshot.self?.status === 'escaped'
        ? '탈출'
        : snapshot.self?.role === 'teacher'
          ? '활동 중'
          : { healthy: '정상', injured: '부상', downed: '쓰러짐' }[snapshot.self?.healthState]
            ?? '상태 불명';
  $('#health-label').textContent = healthText;
  $('#stamina-value').textContent = `${Math.round((snapshot.self?.stamina ?? 0) * 100)}%`;
  const itemPrompt = $('#item-prompt');
  const itemCatalog = getCatalogForRole(snapshot.self?.role);
  const item = itemCatalog?.items.find(({ id }) => id === snapshot.self?.loadout?.itemId);
  itemPrompt.hidden = !item || snapshot.self?.status !== 'active';
  if (item) {
    const passive = item.id === 'indoor-slippers';
    $('#item-label').textContent = passive ? `${item.name} · 패시브` : item.name;
    $('#item-key').hidden = passive;
    $('#item-charges').textContent = passive ? '항상 적용' : `${snapshot.self?.itemCharges ?? 0}회`;
    const itemDuration = snapshot.self?.itemDuration ?? 0;
    const progressbar = $('#item-progressbar');
    const progress = itemDuration
      ? Math.round(Math.min(1, (snapshot.self?.itemProgress ?? 0) / itemDuration) * 100)
      : 0;
    progressbar.hidden = passive || itemDuration === 0;
    progressbar.setAttribute('aria-valuenow', String(progress));
    $('#item-progress').style.width = `${progress}%`;
  }
  renderSurvivors(snapshot.students);

  const prompt = $('#interaction-prompt');
  const nearby = snapshot.self?.nearbyAction;
  prompt.hidden = !nearby;
  if (nearby) {
    $('#interaction-label').textContent = nearby.label;
    const progress = Math.round(Math.max(0, Math.min(1, nearby.progress ?? 0)) * 100);
    $('#interaction-progress').style.width = `${progress}%`;
    $('#interaction-progressbar').setAttribute('aria-valuenow', String(progress));
  } else {
    $('#interaction-progressbar').setAttribute('aria-valuenow', '0');
  }

  const detected = Boolean(snapshot.self?.detected);
  $('#detected-alert').hidden = !detected;
  document.title = detected ? '⚠ 발각됨 · 야간자율학습' : '야간자율학습';

  if (snapshot.phase === 'finished') showResult(snapshot);
}

function pulseThreat(event) {
  const sequence = Number(event?.sequence ?? -1);
  if (sequence <= state.lastThreatSequence) return;
  state.lastThreatSequence = sequence;
  const intensity = Number(event?.visual?.intensity ?? 0);
  if (intensity <= 0) return;
  const visuals = getThreatVisuals(intensity, {
    width: window.innerWidth,
    height: window.innerHeight,
    reducedMotion: state.reducedMotion,
  });
  const edge = $('#threat-edge');
  edge.style.setProperty('--threat-width', `${visuals.edgeWidth}px`);
  edge.style.setProperty('--threat-opacity', String(visuals.opacity));
  edge.style.setProperty('--threat-duration', `${180 + intensity * 140}ms`);
  edge.classList.remove('is-pulsing');
  void edge.offsetWidth;
  edge.classList.add('is-pulsing');
  audio.playTeacherStep(event.audio?.intensity ?? intensity, event.gait);
}

function showResult(snapshot) {
  const studentsWon = snapshot.winner === 'students';
  $('#result-stamp').textContent = studentsWon ? '탈출 성공' : '생활지도 완료';
  $('#result-title').textContent = studentsWon
    ? '누군가 학교를 빠져나왔습니다.'
    : '오늘 밤의 작전은 여기까지입니다.';
  $('#result-summary').textContent = studentsWon
    ? '발소리와 손전등을 피해 야간 활동을 무사히 마쳤습니다.'
    : '당직 선생님이 모든 야간 활동을 막아냈습니다.';
  const escaped = snapshot.students?.filter(({ status }) => status === 'escaped').length ?? 0;
  const completed = snapshot.missions?.filter(({ completed: done }) => done).length ?? 0;
  $('#result-stats').innerHTML = `
    <div class="result-stat"><span>완료 미션</span><strong>${completed}</strong></div>
    <div class="result-stat"><span>탈출 학생</span><strong>${escaped}</strong></div>
    <div class="result-stat"><span>남은 시간</span><strong>${formatTime(snapshot.timeRemaining)}</strong></div>
  `;
  showScreen('result');
}

function currentInput() {
  const up = state.keys.has('KeyW') || state.keys.has('ArrowUp');
  const down = state.keys.has('KeyS') || state.keys.has('ArrowDown');
  const left = state.keys.has('KeyA') || state.keys.has('ArrowLeft');
  const right = state.keys.has('KeyD') || state.keys.has('ArrowRight');
  const movementX = Number(right) - Number(left);
  const movementY = Number(down) - Number(up);
  if (!state.pointerAiming && (movementX !== 0 || movementY !== 0)) {
    state.facing = Math.atan2(movementY, movementX);
  }
  return {
    up,
    down,
    left,
    right,
    sprint: state.keys.has('ShiftLeft') || state.keys.has('ShiftRight'),
    interact: state.keys.has('KeyE'),
    attack: state.keys.has('Space'),
    useItem: state.keys.has('KeyQ'),
    facing: state.facing ?? 0,
  };
}

function returnToMain() {
  socket.emit('leave-room');
  state.room = null;
  state.snapshot = null;
  state.keys.clear();
  state.pointerAiming = false;
  $('#connection-overlay').hidden = true;
  showScreen('landing');
}

$('#create-room-form').addEventListener('submit', (event) => {
  event.preventDefault();
  createRoom();
});
$('#join-room-form').addEventListener('submit', (event) => {
  event.preventDefault();
  joinRoom();
});
$('#solo-start').addEventListener('click', async () => {
  await createRoom();
  showToast('캐릭터와 퍽을 고른 뒤 준비 완료를 눌러 주세요.');
});
$('#preparation-role').addEventListener('change', async (event) => {
  if (state.renderingPreparation) return;
  const defaults = defaultLoadoutForRole(event.target.value);
  renderPreparation({ ...defaults, ready: false });
  await savePreparation(defaults);
});
$('#preparation-form').addEventListener('change', async (event) => {
  if (state.renderingPreparation || event.target.id === 'preparation-role') return;
  if (event.target.matches('#perk-options input')) {
    const catalog = getCatalogForRole($('#preparation-role').value);
    const selected = [...document.querySelectorAll('#perk-options input:checked')];
    if (selected.length > catalog.maxPerks) {
      event.target.checked = false;
      showToast(`퍽은 최대 ${catalog.maxPerks}개까지 장착할 수 있습니다.`);
      return;
    }
    $('#perk-count').textContent = `${selected.length} / ${catalog.maxPerks}`;
  }
  await savePreparation();
});
$('#preparation-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  await audio.unlock();
  const self = state.room?.players.find(({ id }) => id === socket.id);
  if (!self?.ready && !(await savePreparation())) return;
  const result = await emitAck('set-ready', { ready: !self?.ready });
  if (!result.ok) showToast(result.error);
  else renderLobby(result.room);
});
$('#copy-room-code').addEventListener('click', async () => {
  const code = state.room?.code ?? '';
  try {
    if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
    await navigator.clipboard.writeText(code);
    showToast('초대 코드를 복사했습니다.');
  } catch {
    showToast(`복사하지 못했습니다. 초대 코드: ${code}`);
  }
});
$('#leave-room').addEventListener('click', returnToMain);
$('#return-main').addEventListener('click', returnToMain);
$('#connection-return-main').addEventListener('click', returnToMain);
$('#reduced-motion').addEventListener('change', (event) => {
  state.reducedMotion = event.target.checked;
  document.body.classList.toggle('reduce-motion', state.reducedMotion);
});

window.addEventListener('keydown', (event) => {
  if (state.screen === 'game' && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(event.code)) {
    event.preventDefault();
  }
  state.keys.add(event.code);
  audio.unlock();
});
window.addEventListener('keyup', (event) => state.keys.delete(event.code));
window.addEventListener('blur', () => state.keys.clear());
window.addEventListener('resize', () => renderer.resize());
canvas.addEventListener('pointermove', (event) => {
  state.facing = Math.atan2(event.clientY - window.innerHeight / 2, event.clientX - window.innerWidth / 2);
  state.pointerAiming = true;
});

socket.on('connect', () => {
  setStatus('서버 연결 완료 · 경기를 시작할 수 있습니다.');
  if (socket.recovered || state.screen === 'landing') $('#connection-overlay').hidden = true;
});
socket.on('disconnect', () => {
  setStatus('서버 연결이 끊겼습니다. 재연결 중…', true);
  state.keys.clear();
  if (state.screen !== 'landing') $('#connection-overlay').hidden = false;
});
socket.on('lobby-state', renderLobby);
socket.on('countdown-started', (room) => {
  if (!state.room || room?.code !== state.room.code) return;
  state.room = {
    ...state.room,
    phase: room.phase,
    countdownEndsAt: room.countdownEndsAt,
  };
  renderCountdown();
});
socket.on('game-start', (payload) => {
  state.room = payload.room ?? state.room ?? payload;
  state.pointerAiming = false;
  showScreen('game');
  showToast('소등되었습니다. 야간 활동을 시작하세요.');
  if (payload.snapshot) renderSnapshot(payload.snapshot);
});
socket.on('snapshot', renderSnapshot);
socket.on('teacher-step', pulseThreat);
socket.on('notice', showToast);

window.setInterval(() => {
  if (state.screen === 'game' && socket.connected) socket.emit('input', currentInput());
}, 50);
window.setInterval(() => {
  if (state.screen === 'lobby') renderCountdown();
}, 250);

function frame() {
  if (state.screen === 'game') renderer.render(state.snapshot);
  window.requestAnimationFrame(frame);
}

const savedName = localStorage.getItem('night-study-name');
if (savedName) $('#player-name').value = savedName;
$('#reduced-motion').checked = state.reducedMotion;
document.body.classList.toggle('reduce-motion', state.reducedMotion);
frame();
