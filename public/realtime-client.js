const BOOTSTRAP_EVENTS = new Set(['create-room', 'join-room']);
const NORMAL_CLOSE_CODES = new Set([1000, 1001]);
const DEFAULT_RECONNECT_DELAYS = Object.freeze([250, 750, 1500]);
const DEFAULT_BOOTSTRAP_RETRY_DELAYS = Object.freeze([150, 450]);

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function callSafely(callback, payload) {
  if (typeof callback !== 'function') return;
  try {
    callback(payload);
  } catch {
    // Network callbacks are application code and must not break the transport.
  }
}

function failure(error, fallback = '서버와 통신하지 못했습니다.') {
  const message = error instanceof Error ? error.message : String(error ?? '').trim();
  return { ok: false, error: message || fallback };
}

function positiveDuration(value, fallback) {
  const duration = Number(value);
  return Number.isFinite(duration) && duration > 0 ? duration : fallback;
}

function normalizeReconnectDelays(value) {
  if (!Array.isArray(value)) return [...DEFAULT_RECONNECT_DELAYS];
  return value
    .map(Number)
    .filter((delay) => Number.isFinite(delay) && delay >= 0)
    .slice(0, 8);
}

function resolveOrigin(locationRef) {
  const origin = String(locationRef?.origin ?? '').trim();
  if (!origin || origin === 'null') throw new Error('웹 주소를 확인할 수 없습니다.');
  return new URL(origin).origin;
}

function websocketUrl({ webSocketUrl, roomCode, token, playerId, origin }) {
  const fallbackPath = `/api/rooms/${encodeURIComponent(roomCode)}/websocket`;
  const url = new URL(webSocketUrl || fallbackPath, origin);
  if (url.protocol === 'http:') url.protocol = 'ws:';
  if (url.protocol === 'https:') url.protocol = 'wss:';
  if (!['ws:', 'wss:'].includes(url.protocol)) {
    throw new Error('잘못된 실시간 서버 주소입니다.');
  }
  if (!url.searchParams.has('token')) url.searchParams.set('token', token);
  if (!url.searchParams.has('playerId')) url.searchParams.set('playerId', playerId);
  return url.href;
}

function ackPayload(message) {
  if (isObject(message.payload)) return message.payload;
  const payload = {};
  for (const [key, value] of Object.entries(message)) {
    if (!['type', 'requestId'].includes(key)) payload[key] = value;
  }
  return payload;
}

export class RealtimeClient {
  constructor(options = {}) {
    const runtime = options.windowRef ?? globalThis;
    this.fetchFn = options.fetchFn ?? runtime.fetch?.bind(runtime);
    this.WebSocketCtor = options.WebSocketCtor ?? runtime.WebSocket;
    this.locationRef = options.locationRef ?? runtime.location;
    this.setTimeoutFn = options.setTimeoutFn ?? runtime.setTimeout?.bind(runtime) ?? setTimeout;
    this.clearTimeoutFn = options.clearTimeoutFn ?? runtime.clearTimeout?.bind(runtime) ?? clearTimeout;
    this.AbortControllerCtor = options.AbortControllerCtor ?? runtime.AbortController ?? globalThis.AbortController;
    this.requestTimeoutMs = positiveDuration(options.requestTimeoutMs, 5000);
    this.ackTimeoutMs = positiveDuration(options.ackTimeoutMs, 5000);
    this.reconnectDelays = normalizeReconnectDelays(options.reconnectDelays);
    this.bootstrapRetryDelays = Array.isArray(options.bootstrapRetryDelays)
      ? normalizeReconnectDelays(options.bootstrapRetryDelays)
      : [...DEFAULT_BOOTSTRAP_RETRY_DELAYS];

    if (typeof this.fetchFn !== 'function') throw new TypeError('fetch is required');
    if (typeof this.WebSocketCtor !== 'function') throw new TypeError('WebSocket is required');

    this.connected = false;
    this.id = null;
    this.recovered = false;
    this.listeners = new Map();
    this.pending = new Map();
    this.socket = null;
    this.session = null;
    this.requestCounter = 0;
    this.bootstrapGeneration = 0;
    this.reconnectAttempt = 0;
    this.reconnectTimer = null;
    this.allowReconnect = false;
  }

  on(event, listener) {
    if (typeof event !== 'string' || typeof listener !== 'function') return this;
    const listeners = this.listeners.get(event) ?? new Set();
    listeners.add(listener);
    this.listeners.set(event, listeners);
    return this;
  }

  off(event, listener) {
    const listeners = this.listeners.get(event);
    if (!listeners) return this;
    if (typeof listener === 'function') listeners.delete(listener);
    else listeners.clear();
    if (listeners.size === 0) this.listeners.delete(event);
    return this;
  }

  emit(event, payload = {}, acknowledge) {
    let body = payload;
    let callback = acknowledge;
    if (typeof payload === 'function') {
      body = {};
      callback = payload;
    }

    if (BOOTSTRAP_EVENTS.has(event)) {
      void this.bootstrap(event, body, callback);
      return this;
    }

    if (event === 'leave-room') {
      this.sendEvent(event, body);
      callSafely(callback, { ok: true });
      this.closeRoom({ notify: true, clearSession: true });
      return this;
    }

    this.sendEvent(event, body, callback);
    return this;
  }

  disconnect() {
    this.closeRoom({ notify: true, clearSession: true });
    return this;
  }

  dispatch(event, payload) {
    const listeners = this.listeners.get(event);
    if (!listeners) return;
    for (const listener of [...listeners]) {
      try {
        listener(payload);
      } catch {
        // One UI listener must not prevent the rest from receiving the event.
      }
    }
  }

  nextRequestId() {
    this.requestCounter += 1;
    return `request-${this.requestCounter.toString(36)}`;
  }

  clearReconnectTimer() {
    if (this.reconnectTimer === null) return;
    this.clearTimeoutFn(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  rejectPending(message = '서버 연결이 끊어졌습니다.') {
    for (const { callback, timer } of this.pending.values()) {
      this.clearTimeoutFn(timer);
      callSafely(callback, { ok: false, error: message });
    }
    this.pending.clear();
  }

  setDisconnected({ notify = true } = {}) {
    const wasConnected = this.connected;
    this.connected = false;
    if (notify && wasConnected) this.dispatch('disconnect');
  }

  closeRoom({ notify, clearSession }) {
    this.allowReconnect = false;
    this.clearReconnectTimer();
    this.bootstrapGeneration += 1;
    const socket = this.socket;
    this.socket = null;
    this.setDisconnected({ notify });
    this.rejectPending();
    if (clearSession) {
      this.session = null;
      this.id = null;
      this.recovered = false;
      this.reconnectAttempt = 0;
    }
    if (socket && socket.readyState < 2) {
      try {
        socket.close(1000, 'client-close');
      } catch {
        // The connection is already unusable.
      }
    }
  }

  async fetchJson(url, body) {
    const controller = typeof this.AbortControllerCtor === 'function'
      ? new this.AbortControllerCtor()
      : null;
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = this.setTimeoutFn(() => {
        controller?.abort();
        reject(new Error('서버 연결 시간이 초과되었습니다.'));
      }, this.requestTimeoutMs);
    });
    try {
      const response = await Promise.race([
        Promise.resolve().then(() => this.fetchFn(url, {
          method: 'POST',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
          },
          credentials: 'same-origin',
          body: JSON.stringify(body),
          signal: controller?.signal,
        })),
        timeout,
      ]);
      let data;
      try {
        data = await response?.json();
      } catch {
        throw new Error('서버 응답을 JSON으로 읽지 못했습니다.');
      }
      if (!isObject(data)) throw new Error('잘못된 서버 응답입니다.');
      if (!response?.ok || data.ok === false) {
        throw new Error(String(data.error || `서버 요청이 실패했습니다. (${response?.status ?? 0})`));
      }
      return data;
    } finally {
      if (timer !== undefined) this.clearTimeoutFn(timer);
    }
  }

  async bootstrap(event, payload, acknowledge) {
    const generation = this.bootstrapGeneration + 1;
    this.closeRoom({ notify: true, clearSession: true });
    this.bootstrapGeneration = generation;
    const source = isObject(payload) ? payload : {};

    let reservedSession = null;
    try {
      const origin = resolveOrigin(this.locationRef);
      const roomCode = event === 'join-room'
        ? String(source.lobbyId ?? source.id ?? source.code ?? '').trim().toUpperCase()
        : '';
      if (event === 'join-room' && !roomCode) throw new Error('입장할 대기실을 선택해 주세요.');
      const path = event === 'create-room'
        ? '/api/lobbies'
        : `/api/lobbies/${encodeURIComponent(roomCode)}/join`;
      const requestBody = { ...source };
      delete requestBody.code;
      delete requestBody.id;
      delete requestBody.lobbyId;
      const data = await this.fetchJson(new URL(path, origin).href, requestBody);

      const credentials = isObject(data.connection) ? data.connection : data;
      const room = data.room;
      const code = String(room?.code ?? roomCode).trim().toUpperCase();
      const token = String(credentials.token ?? '').trim();
      const playerId = String(credentials.playerId ?? '').trim();
      if (!code || !token || !playerId || !isObject(room)) {
        throw new Error('서버 입장 응답에 필요한 정보가 없습니다.');
      }
      const session = {
        roomCode: code,
        token,
        playerId,
        url: websocketUrl({
          webSocketUrl: credentials.webSocketUrl ?? data.webSocketUrl,
          roomCode: code,
          token,
          playerId,
          origin,
        }),
        generation,
        origin,
      };
      reservedSession = session;
      if (generation !== this.bootstrapGeneration) {
        void this.releaseReservation(session);
        return;
      }
      this.session = session;
      this.id = playerId;
      this.recovered = false;
      this.reconnectAttempt = 0;
      await this.openBootstrapSocket(session);
      if (generation !== this.bootstrapGeneration) {
        void this.releaseReservation(session);
        return;
      }
      callSafely(acknowledge, { ok: true, room });
    } catch (error) {
      if (reservedSession) void this.releaseReservation(reservedSession);
      if (generation !== this.bootstrapGeneration) return;
      this.allowReconnect = false;
      this.session = null;
      this.id = null;
      this.recovered = false;
      callSafely(acknowledge, failure(error));
    }
  }

  async openBootstrapSocket(session) {
    let lastError = new Error('실시간 서버에 연결하지 못했습니다.');
    for (let attempt = 0; attempt <= this.bootstrapRetryDelays.length; attempt += 1) {
      if (session !== this.session || session.generation !== this.bootstrapGeneration) {
        throw new Error('취소된 연결입니다.');
      }
      if (attempt > 0) {
        const delay = this.bootstrapRetryDelays[attempt - 1];
        await new Promise((resolve) => this.setTimeoutFn(resolve, delay));
      }
      try {
        return await this.openSocket(session, { recovering: false });
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError;
  }

  async releaseReservation(session) {
    if (!session?.origin || !session.roomCode || !session.playerId || !session.token) return;
    try {
      await this.fetchFn(
        new URL(`/api/rooms/${encodeURIComponent(session.roomCode)}/reservation`, session.origin).href,
        {
          method: 'DELETE',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
          },
          credentials: 'same-origin',
          keepalive: true,
          body: JSON.stringify({ playerId: session.playerId, token: session.token }),
        },
      );
    } catch {
      // The server-side reservation TTL remains as a fallback when cleanup cannot be delivered.
    }
  }

  openSocket(session, { recovering }) {
    return new Promise((resolve, reject) => {
      if (session !== this.session || session.generation !== this.bootstrapGeneration) {
        reject(new Error('취소된 연결입니다.'));
        return;
      }

      let socket;
      try {
        socket = new this.WebSocketCtor(session.url);
      } catch (error) {
        reject(error);
        return;
      }
      this.socket = socket;
      let opened = false;
      let settled = false;
      const openTimer = this.setTimeoutFn(() => {
        if (settled) return;
        settled = true;
        if (this.socket === socket) this.socket = null;
        try {
          socket.close(1000, 'open-timeout');
        } catch {
          // Ignore a socket that never reached a closeable state.
        }
        reject(new Error('실시간 서버 연결 시간이 초과되었습니다.'));
      }, this.requestTimeoutMs);

      const rejectOpen = (error) => {
        if (settled) return;
        settled = true;
        this.clearTimeoutFn(openTimer);
        reject(error);
      };

      socket.onopen = () => {
        if (settled || socket !== this.socket || session !== this.session) {
          try {
            socket.close(1000, 'stale-connection');
          } catch {
            // Ignore a stale socket that cannot be closed.
          }
          return;
        }
        settled = true;
        opened = true;
        this.clearTimeoutFn(openTimer);
        this.connected = true;
        this.id = session.playerId;
        this.recovered = Boolean(recovering);
        this.allowReconnect = true;
        this.reconnectAttempt = 0;
        this.dispatch('connect');
        resolve(socket);
      };

      socket.onmessage = (message) => this.handleMessage(message?.data);
      socket.onerror = () => {
        if (opened) return;
        if (this.socket === socket) this.socket = null;
        rejectOpen(new Error('실시간 서버에 연결하지 못했습니다.'));
        try {
          socket.close(1000, 'open-error');
        } catch {
          // Ignore a socket that never reached a closeable state.
        }
      };
      socket.onclose = (event = {}) => {
        this.clearTimeoutFn(openTimer);
        if (socket !== this.socket) return;
        this.socket = null;
        const wasConnected = this.connected;
        this.setDisconnected({ notify: true });
        this.rejectPending();
        if (!opened) {
          rejectOpen(new Error('실시간 서버 연결이 종료되었습니다.'));
          return;
        }
        if (!wasConnected) return;
        const code = Number(event.code) || 1006;
        if (this.allowReconnect && !NORMAL_CLOSE_CODES.has(code) && session === this.session) {
          this.scheduleReconnect();
        }
      };
    });
  }

  scheduleReconnect() {
    if (!this.allowReconnect || !this.session || this.reconnectTimer !== null) return;
    if (this.reconnectAttempt >= this.reconnectDelays.length) return;
    const delay = this.reconnectDelays[this.reconnectAttempt];
    this.reconnectAttempt += 1;
    const session = this.session;
    this.reconnectTimer = this.setTimeoutFn(() => {
      this.reconnectTimer = null;
      if (!this.allowReconnect || session !== this.session || this.connected) return;
      this.openSocket(session, { recovering: true })
        .catch(() => {
          if (this.allowReconnect && session === this.session) this.scheduleReconnect();
        });
    }, delay);
  }

  sendEvent(event, payload, acknowledge) {
    const socket = this.socket;
    if (!this.connected || !socket || socket.readyState !== 1) {
      callSafely(acknowledge, { ok: false, error: '서버에 연결된 뒤 다시 시도해 주세요.' });
      return false;
    }

    const message = {
      type: 'event',
      event: String(event ?? ''),
      payload: isObject(payload) ? payload : {},
    };
    if (typeof acknowledge === 'function') {
      const requestId = this.nextRequestId();
      message.requestId = requestId;
      const timer = this.setTimeoutFn(() => {
        const pending = this.pending.get(requestId);
        if (!pending) return;
        this.pending.delete(requestId);
        callSafely(pending.callback, { ok: false, error: '서버 응답 시간이 초과되었습니다.' });
      }, this.ackTimeoutMs);
      this.pending.set(requestId, { callback: acknowledge, timer });
    }

    try {
      socket.send(JSON.stringify(message));
      return true;
    } catch (error) {
      if (message.requestId) {
        const pending = this.pending.get(message.requestId);
        if (pending) {
          this.clearTimeoutFn(pending.timer);
          this.pending.delete(message.requestId);
          callSafely(pending.callback, failure(error));
        }
      } else {
        callSafely(acknowledge, failure(error));
      }
      return false;
    }
  }

  handleMessage(raw) {
    if (typeof raw !== 'string') return;
    let message;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (!isObject(message)) return;

    if (message.type === 'ack' && typeof message.requestId === 'string') {
      const pending = this.pending.get(message.requestId);
      if (!pending) return;
      this.pending.delete(message.requestId);
      this.clearTimeoutFn(pending.timer);
      callSafely(pending.callback, ackPayload(message));
      return;
    }

    if ((message.type === 'event' || message.type === undefined)
      && typeof message.event === 'string') {
      this.dispatch(message.event, message.payload);
    }
  }
}

export function createRealtimeClient(options = {}) {
  const windowRef = options.windowRef;
  if (typeof windowRef?.io === 'function') {
    return windowRef.io({ transports: ['websocket', 'polling'] });
  }
  return new RealtimeClient(options);
}
