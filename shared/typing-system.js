export const MEDITATION_COOLDOWN_MS = 5000;
export const MAX_COMMIT_GRAPHEMES = 1;
// Deliberately limited to a short (under ten-word) excerpt rather than full lyrics.
export const MEDITATION_PHRASE = '동해물과 백두산이 마르고 닳도록';

const segmenter = typeof Intl?.Segmenter === 'function'
  ? new Intl.Segmenter('ko', { granularity: 'grapheme' })
  : null;
let typingCounter = 0;

export function normalizeTypingText(value) {
  return String(value ?? '').normalize('NFC').replace(/\r\n?/g, '\n');
}

export function segmentGraphemes(value) {
  const normalized = normalizeTypingText(value);
  if (segmenter) return Array.from(segmenter.segment(normalized), ({ segment }) => segment);
  return Array.from(normalized);
}

function nextTypingId(kind) {
  typingCounter += 1;
  return `${kind}-${Date.now().toString(36)}-${typingCounter.toString(36)}`;
}

function safeOffset(value, length) {
  if (length <= 0) return 0;
  const integer = Number.isSafeInteger(value) ? value : 0;
  return ((integer % length) + length) % length;
}

function baseState(kind, target, options = {}) {
  const normalizedTarget = normalizeTypingText(target);
  const targetGraphemes = segmentGraphemes(normalizedTarget);
  if (targetGraphemes.length === 0) throw new TypeError('typing target must not be empty');
  return Object.freeze({
    kind,
    typingId: String(options.typingId ?? nextTypingId(kind)),
    target: normalizedTarget,
    targetGraphemes: Object.freeze(targetGraphemes),
    progress: 0,
    offset: safeOffset(options.offset, targetGraphemes.length),
    lastSeq: 0,
    active: true,
    ended: false,
    completed: false,
    reset: false,
    endedReason: null,
    cooldownMs: 0,
    manaGainedTotal: 0,
  });
}

export function startSpellTyping(spellOrIncantation, options = {}) {
  const target = typeof spellOrIncantation === 'string'
    ? spellOrIncantation
    : spellOrIncantation?.incantation;
  const state = baseState('spell', target, options);
  return Object.freeze({
    ...state,
    spellId: typeof spellOrIncantation === 'object' ? spellOrIncantation?.id ?? null : options.spellId ?? null,
  });
}

export function startMeditationTyping(options = {}) {
  const phrase = options.phrase ?? MEDITATION_PHRASE;
  return baseState('meditation', phrase, options);
}

function rejected(state, code, message) {
  return Object.freeze({
    ok: false,
    accepted: false,
    error: Object.freeze({ code, message }),
    state,
    manaGained: 0,
    reset: false,
    completed: false,
    ended: state?.ended ?? false,
  });
}

export function commitTyping(state, event) {
  if (!state || typeof state !== 'object') return rejected(state, 'state', 'typing state is required');
  if (!state.active || state.ended) return rejected(state, 'ended', 'typing session has ended');
  if (!event || String(event.typingId ?? '') !== state.typingId) {
    return rejected(state, 'typing_id', 'typingId does not match the active session');
  }
  if (!Number.isSafeInteger(event.seq) || event.seq !== state.lastSeq + 1) {
    return rejected(state, 'sequence', 'sequence must increase by exactly one');
  }

  const input = segmentGraphemes(event.text);
  if (input.length === 0) return rejected(state, 'text', 'committed text must not be empty');
  if (input.length > MAX_COMMIT_GRAPHEMES) {
    return rejected(state, 'text_graphemes', '한 번에 한 글자만 입력할 수 있습니다. (one grapheme per commit)');
  }
  const target = state.targetGraphemes;
  if (state.kind === 'spell' && input.length > target.length - state.progress) {
    return rejected(state, 'text_length', 'committed text exceeds the remaining incantation');
  }
  let progress = state.progress;
  let manaGained = 0;

  for (const character of input) {
    const targetIndex = state.kind === 'meditation'
      ? (state.offset + progress) % target.length
      : progress;
    if (character !== target[targetIndex]) {
      if (state.kind === 'meditation') {
        const nextState = Object.freeze({
          ...state,
          lastSeq: event.seq,
          progress,
          active: false,
          ended: true,
          reset: false,
          endedReason: 'mistake',
          cooldownMs: MEDITATION_COOLDOWN_MS,
          manaGainedTotal: state.manaGainedTotal + manaGained,
          resumeOffset: (state.offset + progress) % target.length,
        });
        return Object.freeze({
          ok: true,
          accepted: true,
          state: nextState,
          manaGained,
          reset: false,
          completed: false,
          ended: true,
          mistake: true,
          cooldownMs: MEDITATION_COOLDOWN_MS,
          resumeOffset: nextState.resumeOffset,
        });
      }

      const nextState = Object.freeze({
        ...state,
        lastSeq: event.seq,
        progress: 0,
        reset: true,
      });
      return Object.freeze({
        ok: true,
        accepted: true,
        state: nextState,
        manaGained: 0,
        reset: true,
        completed: false,
        ended: false,
        mistake: true,
      });
    }

    progress += 1;
    if (state.kind === 'meditation' && !/^\s$/u.test(character)) manaGained += 1;
    if (state.kind === 'spell' && progress === target.length) break;
  }

  const completed = state.kind === 'spell' && progress === target.length;
  const nextState = Object.freeze({
    ...state,
    lastSeq: event.seq,
    progress,
    active: !completed,
    ended: completed,
    completed,
    reset: false,
    endedReason: completed ? 'completed' : null,
    manaGainedTotal: state.manaGainedTotal + manaGained,
    resumeOffset: state.kind === 'meditation' ? (state.offset + progress) % target.length : undefined,
  });
  return Object.freeze({
    ok: true,
    accepted: true,
    state: nextState,
    manaGained,
    reset: false,
    completed,
    ended: completed,
    mistake: false,
    resumeOffset: nextState.resumeOffset,
  });
}

export function cancelTyping(state, reason = 'cancelled') {
  if (!state || typeof state !== 'object' || state.ended) return state;
  return Object.freeze({
    ...state,
    active: false,
    ended: true,
    completed: false,
    reset: false,
    endedReason: reason,
    resumeOffset: state.kind === 'meditation'
      ? (state.offset + state.progress) % state.targetGraphemes.length
      : undefined,
  });
}
