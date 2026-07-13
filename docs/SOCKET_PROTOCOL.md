# Socket.IO 프로토콜

마지막 코드 대조: 2026-07-13 17:05 KST

이 문서는 현재 `server/index.js`의 실제 이벤트 계약이다. 모든 사용자 이벤트는 같은 Socket.IO 연결의 `socket.id`를 플레이어 ID로 사용한다. 방 코드는 참가 편의 코드이며 인증 토큰이 아니다.

## 공통 규칙

- 클라이언트→서버 payload는 별도 표기가 없으면 객체다. 배열, 문자열 등 잘못된 최상위 형식은 빈 객체처럼 처리되거나 도메인 검증에서 거부된다.
- ack를 받는 이벤트의 성공 형식은 `{ ok: true, ... }`, 실패 형식은 `{ ok: false, error: string }`이다.
- ack 콜백은 선택 사항이다. 서버는 콜백이 없거나 콜백 자체가 예외를 던져도 서버를 중단하지 않는다.
- 현재 브라우저 controller는 연결 중일 때만 변경 이벤트를 보내고, 5초 안에 ack가 없으면 로컬 오류로 처리한다. 방을 나가거나 연결이 바뀌면 `roomEpoch`가 달라져 늦은 ack를 무시하며, 경기 push는 `sessionId + roomCode`가 현재 값과 맞아야 적용한다. timeout 자체는 서버 취소 신호가 아니므로 실제 서버 상태는 유효한 다음 push/snapshot으로 다시 맞춘다.
- 서버 push 이벤트와 ack의 상대 순서를 클라이언트 상태 머신의 전제로 삼지 않는다. 예를 들어 마지막 `set-ready` 처리 중 `countdown-started`가 ack보다 먼저 올 수 있다.
- Socket.IO 최대 메시지 크기는 32KiB다.
- WebSocket handshake는 Origin이 없거나 요청 Host와 같은 Origin일 때만 허용한다.
- 현재 계정/로그인/서명 토큰은 없다. 권한은 연결의 `socket.id`, 현재 방 소속과 서버 상태로 판단한다.

## 공용 데이터 형식

### `PublicSpell`

```js
{
  id: string,
  name: string,
  element: 'fire' | 'water' | 'wind' | 'earth' | 'lightning',
  grade: 'minor' | 'standard' | 'advanced' | 'grand' | 'mythic',
  manaCost: number,
  damage: number,
  visualScale: number,
  graphemeCount: number,
  incantation?: string // 해당 주문 소유자에게만 포함
}
```

클라이언트가 제출한 파생 수치는 사용하지 않는다. 이 형식은 서버가 `validateSpell()`로 다시 계산한 결과다.

### `RoomView`

```js
{
  code: string,
  hostId: string,
  phase: 'preparing' | 'countdown' | 'playing',
  started: boolean,
  countdownEndsAt: number | null, // Date.now() 기준 epoch ms
  durationMs: number,             // 기본 3000
  players: [{
    id: string,
    name: string,
    connected: boolean,
    ready: boolean,
    robeId: string | null,
    spells: PublicSpell[]
  }],
  robeStock: [{
    id: string,
    soldOut: boolean,
    selectedBySelf: boolean
  }]
}
```

`RoomView`는 viewer별로 새로 만든다. 본인 주문에만 `incantation`이 들어가며, `robeStock`에는 내부 `reservedBy` socket ID가 없다.

### `PublicTyping`

```js
{
  id: string,                       // 다음 요청에서는 typingId로 전송
  mode: 'spell' | 'meditation',
  target: string,
  progress: number,
  seq: number,
  spellId: string | null,
  active: boolean,
  reset: boolean
}
```

- 주문의 `target`은 전체 영창이다.
- 명상의 `target`은 서버에 저장된 재개 offset에서 시작하도록 회전된 문구다.
- 명상 `progress`는 문구 길이에 대한 나머지이고 주문은 완료 전까지의 절대 grapheme 수다.
- 이 객체는 본인에게만 전송한다.

### `Snapshot`

```js
{
  sessionId: string, // 서버 randomUUID
  roomCode: string,
  tick: number,
  status: 'playing' | 'finished',
  winnerId: string | null,
  endReason: null | 'ko' | 'timeout' | 'disconnect',
  timeRemaining: number,
  arena: {
    id: string,
    width: 1280,
    height: 720,
    floorY: number,
    floor: Rect,
    platforms: Rect[],
    spawns: Spawn[]
  },
  self: PlayerView,
  players: PlayerView[],
  projectiles: object[],
  effects: object[]
}
```

공통 `PlayerView`에는 `id`, `name`, 위치/크기/속도, `facing`, `onGround`, `hp`, `maxHp`, `state`, `robeId`, `castingElement`, `castingGrade`, `castingProgress`가 들어간다.

본인 PlayerView에만 다음 값이 추가된다.

```js
{
  mana: number,
  maxMana: number,
  dashCooldown: number,
  meditationCooldown: number,
  spells: PublicSpell[], // incantation 포함
  typing: PublicTyping | null
}
```

상대의 위 본인 전용 값은 `undefined`이므로 전송 직렬화에서 빠진다. 상대에게는 영창 속성, 등급과 0~1 진행 비율만 보인다.

## 클라이언트 → 서버 이벤트

| 이벤트 | payload | 성공 ack | 조건/실패 | 기본 속도 제한 |
| --- | --- | --- | --- | --- |
| `create-room` | `{ name }` | `{ ok:true, room:RoomView }` | 기존 방이 있으면 먼저 퇴장. 이름은 NFC, 제어문자 제거, 12자 제한 | IP 전체 12/10초 + socket 12/10초 |
| `join-room` | `{ code, name }` | `{ ok:true, room:RoomView }` | 방 존재, 정원 2, 게임 미시작. 코드는 trim+대문자 | IP 전체 12/10초 + socket 12/10초 |
| `update-preparation` | `{ spells: RawSpell[] }` | `{ ok:true, room:RoomView }` | 방 소속, 게임 미시작, 유효 주문 최대 5개. 성공 시 ready=false | socket 30/10초, 준비 bucket 공유 |
| `reserve-robe` | `{ robeId }` | `{ ok:true, room:RoomView }` | 방 소속, 게임 미시작, 유효하고 미판매인 재고 | socket 30/10초, 준비 bucket 공유 |
| `set-ready` | `{ ready:boolean }` | `{ ok:true, room:RoomView }` | true일 때 주문 1~5개+본인 로브 예약 필수 | socket 30/10초, 준비 bucket 공유 |
| `start-game` | 아무 객체 | 없음: 항상 `{ ok:false, error }` | 수동 시작은 의도적으로 금지 | 별도 제한 없음 |
| `input` | `{ left,right,jump,dash }` | 없음 | 진행 중인 본인 세션만. 각 값은 Boolean으로 정리. 기본 클라이언트 전송은 50ms마다 1회 | socket 100/1초, 초과는 무응답 폐기 |
| `start-cast` | `{ slot }` | `{ ok:true, typing:PublicTyping }` | slot은 정수 0~4, 본인 장착 주문 존재, `mobile`, 활성 typing 없음, 충분한 마나 | socket 60/10초, action bucket 공유 |
| `start-meditation` | `{}` | `{ ok:true, typing:PublicTyping }` | 진행 중 경기, `mobile`, 활성 typing 없음, 쿨타임 0 | socket 60/10초, action bucket 공유 |
| `typing-commit` | `{ typingId, seq, text }` | 아래 세부 형식 | 활성 typing, ID 일치, seq=직전+1, 정확히 1개의 비어 있지 않은 NFC grapheme | socket 240/10초 + 타자 세션 token bucket |
| `typing-cancel` | `{ typingId }` | `{ ok:true }` | 활성 typing과 정확히 같은 ID 필요 | socket 60/10초, action bucket 공유 |
| `leave-room` | 없음 | 없음 | 현재 방/경기에서 즉시 퇴장 | 별도 제한 없음 |

`RawSpell`에서 의미 있는 입력 필드는 `id?`, `name`, `element`, `incantation`이다. 이름은 1~24 grapheme/192 UTF-8 bytes, 영창은 1~120 grapheme/1,024 UTF-8 bytes여야 하고 숨김 제어·Unicode format 문자를 허용하지 않는다. 원문 code-unit 방어 상한은 각각 128/512다. `grade`, `damage`, `manaCost`, `visualScale`, `projectileSpeed`를 함께 보내도 서버 계산 결과로 덮어쓴다.

### `typing-commit` 성공 ack 변형

진행 중이거나 주문 오타로 초기화된 경우:

```js
{
  ok: true,
  completed: false,
  ended: false,
  reset: boolean,
  manaGained: number,
  typing: PublicTyping
}
```

주문 완성:

```js
{
  ok: true,
  completed: true,
  reset: false,
  manaGained: 0,
  typing: null
}
```

명상 오타:

```js
{
  ok: true,
  ended: true,
  reason: 'mistake',
  manaGained: number,
  cooldownMs: 5000,
  typing: null
}
```

명상 정답 commit의 `manaGained`는 공백이면 0, 비공백이면 1이다. 주문 오타는 `reset:true`, progress 0으로 돌아가지만 같은 `typingId`를 유지하고 다음 seq를 기다린다.

### 타자 전송 예

서버가 다음을 보냈다고 가정한다.

```js
{ id: 'spell-abc-1', mode: 'spell', target: '붉은 불', progress: 0, seq: 0 }
```

클라이언트의 첫 확정 입력은 필드명을 바꿔 다음처럼 보낸다.

```js
socket.emit('typing-commit', {
  typingId: 'spell-abc-1',
  seq: 1,
  text: '붉'
}, ack)
```

한글 IME의 `compositionstart/update` 중간 문자열은 보내지 않는다. NFC로 확정된 grapheme 하나만 보내며, 붙여넣기처럼 2 grapheme 이상인 commit은 거부된다. 실패 ack가 오면 임의로 seq를 올리지 말고 마지막 서버 상태와 다시 맞춘다.

## 서버 → 클라이언트 이벤트

| 이벤트 | payload | 발생 시점 | 공개 범위 |
| --- | --- | --- | --- |
| `lobby-state` | `RoomView` | 생성/입장/준비/로브/ready/연결 상태 변화와 카운트다운 변화 | 해당 방의 연결된 각 플레이어에게 viewer별 전송 |
| `countdown-started` | `RoomView` | 두 명이 모두 준비돼 카운트다운 진입 | 해당 방의 연결된 두 명, viewer별 전송 |
| `game-start` | `{ room:RoomView, snapshot:Snapshot }` | 3초 완료 후 세션 생성, 또는 연결 복구 후 세션 재동기화 | 해당 플레이어 개인 |
| `snapshot` | `Snapshot` | 진행 중 기본 30Hz, 종료 직후와 필요한 재동기화 | 해당 플레이어 개인 |
| `typing-state` | `PublicTyping & { sessionId, roomCode }` | 영창/명상 시작과 완료 전 유효 commit | 해당 플레이어 개인 |
| `typing-ended` | `{ reason, sessionId, roomCode }` | `completed`, `mistake`, `cancelled`, `interrupted` | 해당 플레이어 개인 |

`interrupted`는 활성 typing의 기대 상태와 실제 플레이어 상태가 달라졌을 때 발생한다. 예를 들어 대지 기절, 패배 또는 다른 서버 상태 전환이 영창/명상을 끊는다.
`start-cast`/`start-meditation`/`typing-commit` ack 안의 `typing`은 기본 `PublicTyping`이고, 비동기 push에만 세션 식별 필드가 추가된다. Snapshot 자체에도 같은 `sessionId`, `roomCode`가 있다.

## 대표 이벤트 순서

### 준비부터 게임 시작

```text
A create-room ─ack/ lobby-state─> A
B join-room   ─ack/ lobby-state─> A,B
A,B update-preparation
A,B reserve-robe
A,B set-ready
server ─countdown-started(RoomView phase=countdown)─> A,B
3초 동안 준비 조건과 generation 재확인
server ─game-start({room,snapshot})─> A,B
server ─snapshot─> A,B (기본 30Hz)
```

카운트다운 중 주문/로브/준비/입퇴장/연결 상태가 바뀌면 `preparing`으로 돌아가며 이전 timer generation은 더 이상 게임을 시작할 수 없다.

### 주문 발동

```text
client ─start-cast({slot:0})─> server
server ─typing-state + ack─> client
client ─typing-commit({typingId,seq,text})─> server
server ─typing-state/ack 또는 typing-ended─> client
완성 시 서버가 마나 차감 + 투사체 생성
다음 snapshot에서 양쪽 플레이어가 결과 확인
```

클라이언트는 `spellId`, 피해, 투사체 위치나 발사 성공을 직접 보내지 않는다.

### 명상

```text
client ─start-meditation({})─> server
server ─typing-state + ack─> client
정답 commit마다 서버가 비공백 grapheme 수만큼 최대 마나까지 회복
오타 시 typing-ended({reason:'mistake'}) + 5초 쿨타임
다음 명상은 서버가 기억한 offset에서 재개
```

## 속도 제한과 초과 동작

| bucket | 범위 | 한도 | 초과 시 |
| --- | --- | ---: | --- |
| IP room | 같은 IP의 여러 socket 합산 | 기본 12회/10초 | create/join ack 오류 |
| socket room | socket 하나의 create+join 합산 | 12회/10초 | ack 오류 |
| preparation | update-preparation+reserve-robe+set-ready 합산 | 30회/10초 | ack 오류 |
| input | 이동 입력 | 100회/1초 | 조용히 폐기 |
| actions | start-cast+start-meditation+typing-cancel 합산 | 60회/10초 | ack 오류 |
| typing | typing-commit | 240회/10초 | ack 오류 |

각 영창/명상 시작 시 별도 token bucket을 `3 tokens`로 초기화하고 초당 30 tokens를 보충하며 commit마다 1 token을 먼저 소비한다. 따라서 순간 burst는 3 commit이고, 장기적으로는 socket의 240/10초 제한도 함께 적용된다. token이 없으면 상태/seq를 진행하지 않고 ack 오류를 보낸다.

- IP limiter는 기본 최대 2,048개 bucket을 보관한다. 만료 bucket을 청소해도 가득 차면 새 key를 거부한다.
- 수동 거부용 `start-game`과 `leave-room`에는 별도 빈도 제한이 없다. 다른 준비/행동/입력/타자 요청은 위 bucket을 사용한다.
- 연결마다 `maxHttpBufferSize=32*1024`가 별도로 적용된다.

## 프라이버시 계약

| 서버 내부 정보 | 네트워크 처리 |
| --- | --- |
| `robeStock[].reservedBy` | 절대 전송하지 않고 `soldOut`, `selectedBySelf`로 변환 |
| 본인 주문 영창 | 본인 RoomView와 `self.spells`에만 전송 |
| 상대 주문 영창 | RoomView와 Snapshot에서 생략 |
| 본인 활성 타자 target/seq | 본인 `typing-state`, `self.typing`에만 전송 |
| 상대 활성 타자 | 속성, 등급, 0~1 진행 비율만 PlayerView에 전송 |
| 본인 마나/대시/명상 쿨타임 | 본인 Snapshot에만 전송 |
| 상대 마나/쿨타임 | 생략 |
| HP, 위치, 로브, 상태 | 결투 정보로 양쪽에 공개 |
| socket ID/hostId/winnerId | 현재 방 조정용으로 참가자에게 공개 |
| 내부 eventSequence/events | Snapshot에 포함하지 않음 |

새 필드를 snapshot이나 RoomView에 추가할 때는 객체를 그대로 spread하지 말고 viewer별 allowlist에 명시적으로 추가한다.

## 연결 해제와 복구

- disconnect 즉시 `connected=false`, `ready=false`가 되고 로브 예약은 반환된다. 준비/카운트다운이면 카운트다운도 취소한다.
- 기본 5초 유예 안에 Socket.IO 연결 상태 복구가 되면 다시 연결 처리하고 `lobby-state`, 경기 중이면 개인 `game-start` snapshot을 보낸다.
- 유예가 끝나면 방에서 제거한다. 경기 중이었다면 떠난 플레이어를 패배 처리하고 `endReason='disconnect'`, 상대 `winnerId`를 snapshot으로 보낸다.
- 마지막 플레이어까지 나가거나 종료 세션 TTL 기본 120초가 지나면 room/session과 관련 timer를 정리한다.

## 현재 계약의 의도적 제한

- 서버 재시작 후 방, 경기와 주문은 복구되지 않는다. 주문 쿠키는 브라우저에만 남는다.
- room code만 아는 사용자가 참가할 수 있으며 관전자/재접속용 별도 토큰은 없다.
- 현재는 단판이라 라운드 번호, 세트 점수, 다음 라운드 이벤트가 없다.
- 서버 snapshot은 보간용 이전 상태나 delta가 아닌 현재 전체 경기장/플레이어/투사체 상태다.
- `typing-commit`은 정확히 1 grapheme만 허용해 붙여넣기/다글자 batch를 거부한다.
- `typingId + seq`는 중복·역순 commit 방지이지 매크로 완전 차단 장치가 아니다.
- 브라우저에는 `notice` 수신 호환 코드가 있지만 현재 서버는 `notice`를 emit하지 않으므로 이 프로토콜의 보장 이벤트가 아니다.
