# 다음 세션 재개 문서

마지막 코드 대조: 2026-07-14 09:45 KST

## 가장 먼저 알아야 할 상태

- 현재 제품은 **1대1 사이드뷰 타자 마법 결투**다. 방 코드, 참가자 목록, 전원 준비와 3초 카운트다운을 사용한다.
- 현재 Git 배포 브랜치는 `main`이다.
- 새 결투 변경은 커밋됐고, 현재 작업 트리에는 BAT 실행기 수정과 Cloudflare 무료 플랜 온라인 배포 구현이 있다.
- BAT를 다시 실행해 3000번 포트가 이미 사용 중이면 기존 게임을 열고, 다른 프로그램이 사용 중이면 빈 포트로 자동 전환한다.
- `게임 실행.bat`, `scripts/launch-game.js`, `tests/windows-launcher.test.js`는 명령 입력 없이 게임을 여는 실행 경로이므로 보존한다.
- 온라인은 `worker/index.js`의 Worker + SQLite Durable Object + 네이티브 WebSocket으로 실행되며, GitHub 저장소를 Cloudflare Workers Builds에 연결해 배포한다.
- Git 원격 저장소는 `https://github.com/LULLU3971/wordmagic.git`이며 Cloudflare에서도 이 저장소의 `main`을 연결한다.
- 실제 온라인 주소는 `https://typing-magic-duel.psh080618psh.workers.dev`다.
- 타자 마법 결투 Gate 2는 승인·커밋까지 완료됐다. 현재 BAT 호환성 수정은 아직 커밋하지 않았다.
- 초기 GDD에는 2선승제가 적혀 있지만 실제 서버는 90초 단판이다. 문서나 UI에서 구현된 것처럼 표현하지 않는다.

## 마지막 자동 검증과 QA

- 2026-07-14 09:45 KST `npm test`: **115/115 통과**, fail/cancel/skip 0.
- `npm run build`: Cloudflare 정적 자산 빌드 통과.
- `npm run check:cloudflare`: Wrangler dry-run 통과, 정적 자산 12개와 `ROOMS` Durable Object·`ASSETS` 바인딩 확인.
- 마지막 coverage 기준 line **82.84%**, branch **80.28%**, function **94.92%**로 요구한 각 80% 이상을 충족한다.
- 요구한 line/branch/function 각각 80% 이상을 충족한다.
- `node --check`로 `public`, `server`, `shared`, `scripts`의 모든 JavaScript가 통과했다.
- 두 Edge 컨텍스트에서 방 생성부터 타임아웃 승패까지 전체 흐름을 완료했고, 375×667 화면 overflow와 한글 DOM composition 이벤트 경로를 확인했다.
- axe-core WCAG 2 A/AA 검사에서 랜딩·준비실·경기 화면의 위반은 모두 0건이었다.
- 깨끗한 페이지의 console/page/network 오류는 0건이며, `npm audit --omit=dev`도 취약점 0건이다.
- 보안 보강 회귀에는 1-grapheme commit, 세션별 타자 pacing, 오래된 `typingId` 취소 거부, cookie 5개/9,000-byte 상한과 UUID session push 결속이 포함된다.

## 현재 완료된 구현

- 주문 도메인: 사용자 이름/속성/영창의 grapheme·UTF-8·숨김 문자 검증, 반복 악용 감점, 5등급과 서버 고정 피해·마나·연출 수치.
- 주문 장착: 최대 5개, 중복 ID 거부, 클라이언트가 위조한 파생 수치 폐기.
- 쿠키 저장 도우미: 주문별 쿠키, 저장/수정/삭제, 최대 5개와 주문 pair 합계 9,000 bytes 상한, 손상 데이터 무시.
- 타자 도메인: NFC grapheme, commit당 1 grapheme, `typingId + seq`, 주문 오타 진행도 0, 명상 오타 종료와 5초 쿨타임, 재개 offset.
- 준비실: 정확히 2명, 주문+로브를 갖춰야 준비, 전원 준비 시 3초 카운트다운.
- 로브 상점: 서버 수신 순서 기반 단독 예약, 변경/퇴장/연결 해제 반납, viewer에게 예약자 ID 비공개.
- 사이드뷰 시뮬레이션: 1280×720 경기장, 이동/점프/대시, 플랫폼, 투사체, 5속성 효과, KO/타임아웃.
- 서버: same-origin Socket.IO, viewer별 방/snapshot, UUID 세션 결속, 30Hz 권위 tick, 타자 pacing, disconnect 승패와 세션 정리.
- 캔버스 렌더러: 로브 색+문양, 속성별 투사체, 등급별 크기/링/입자, 반지름 상한과 reduced-motion.
- 브라우저 controller: 쿠키 주문 CRUD, localStorage 장착 목록, 로브/준비 UI, 키 입력, 20Hz 이동 전송, 한글 IME 확정 입력 직렬 처리와 지연 입력의 세션 결속.
- 로비/경기 HTML·CSS 셸과 Windows 더블클릭 실행기.

## 최종 인계 전에 남은 작업

1. Gate 2에서 diff 요약, 테스트·QA 결과와 제안 커밋 메시지를 사용자에게 제시한다.
2. 사용자가 명시적으로 승인한 뒤에만 전체 변경을 stage하고 commit한다.
3. 자동화는 실제 Edge의 DOM composition 이벤트 경로를 검증했다. 배포 전 물리 키보드와 Windows 한글 IME 조합 입력을 한 번 직접 확인하는 것은 비차단 권장 점검이다.

## 재개 명령

프로젝트 상태부터 확인한다.

```powershell
Set-Location -LiteralPath 'C:\Users\User\OneDrive\文档\야간자율학습'
git status --short
git diff --stat 6bf82be
Get-Content -Raw -Encoding UTF8 docs\DEVELOPMENT_LOG.md
```

`node_modules`가 없거나 lockfile이 바뀐 새 환경에서만 설치한다.

```powershell
npm ci
```

빠른 원인 분리용 테스트 순서다.

```powershell
node --test tests\spell-system.test.js tests\typing-system.test.js
node --test tests\room-manager.test.js tests\duel-simulation.test.js
node --test tests\server.integration.test.js tests\game-loop.integration.test.js tests\server-safety.test.js
node --test tests\spell-storage.test.js tests\client-shell.test.js tests\public-main.test.js tests\duel-renderer.test.js
node --test tests\static-server.test.js tests\windows-launcher.test.js
```

최종 자동 검증은 반드시 두 명령 모두 실행한다.

```powershell
npm test
npm run test:coverage
```

개발 서버 실행:

```powershell
npm start
```

명령 입력 없이 수동 플레이만 확인하려면 프로젝트 루트의 `게임 실행.bat`를 더블클릭한다. 서버 준비 후 기본 브라우저가 `http://127.0.0.1:3000`을 연다.

## 핵심 파일과 API

### 주문과 로브

`shared/spell-system.js`

- 상수: `ELEMENTS`, `SPELL_GRADES`, `MAX_EQUIPPED_SPELLS`, `ROBE_CATALOG`.
- `analyzeIncantation(text)`: 길이, 단어, 다양성과 반복 패널티를 계산한다.
- `deriveSpellStats(textOrAnalysis)`: 등급, 마나, 피해, 시각 배율, 투사체 속도를 반환한다.
- `validateSpell(raw)`: 사용자 주문을 정규화하고 서버 파생값으로 교체한다.
- `validateSpellLoadout(rawArray)`: 최대 5개와 중복/각 주문 유효성을 검사한다.
- `applyRobeToPlayer()`, `applyRobeToSpell()`: 경기 세션을 만들 때만 적용한다.

### 타자 판정

`shared/typing-system.js`

- `startSpellTyping()`, `startMeditationTyping()`: 서버 타자 세션 생성.
- `commitTyping(state, { typingId, seq, text })`: 정확히 다음 seq와 NFC grapheme을 판정.
- `MAX_COMMIT_GRAPHEMES`: 1. 붙여넣기/다글자 commit은 상태 변경 없이 거부한다.
- `cancelTyping()`: 세션 종료, 명상이면 재개 offset 반환.
- `MEDITATION_COOLDOWN_MS`: 5000.

응답의 공개 타자 객체는 `id` 필드를 쓴다. 다음 commit에서는 이를 `typingId` 필드로 보내야 한다. `seq`는 서버 응답의 현재 값을 기준으로 정확히 1만 증가시킨다.
취소도 `{ typingId: activeTyping.id }`로 보내 오래된 비동기 취소가 새 세션에 적용되지 않게 한다.

### 방과 카운트다운

`server/room-manager.js`

- `createRoom`, `joinRoom`, `leaveRoom`, `setConnected`.
- `updatePreparation(code, playerId, { spells })`.
- `reserveRobe(code, playerId, robeId)`.
- `setReady`, `allHumansReady`, `beginCountdown`, `completeCountdown`.
- 방 phase: `preparing → countdown → playing`.

`countdownGeneration`은 stale 타이머 방지 장치다. 상태를 바꾸는 경로에서 서버의 timer Map도 함께 취소하는지 확인한다.

### 경기 시뮬레이션

`shared/duel-simulation.js`

- `createDuelSimulation(players, { spellCatalog, roundSeconds })`.
- `stepDuelSimulation(state, inputsByPlayerId, elapsedSeconds)`.
- `completeDuelCast(state, playerId, runtimeSpellId)`.
- `applyMeditationMana`, `failDuelMeditation`.
- 핵심 플레이어 상태: `mobile`, `casting`, `meditating`, `stunned`, `defeated`.

`shared/arena-data.js`의 `DUEL_ARENA`가 좌표 기준이다. 투사체는 현재 플랫폼에 막히지 않는다.

### 서버와 네트워크

`server/index.js`

- `startServer(options)`: 테스트가 임의 포트/짧은 카운트다운으로 서버를 띄운다.
- `clientRoom(room, viewerId)`: 영창과 로브 예약자 정보를 viewer별로 숨긴다.
- `clientSnapshot(session, viewerId)`: 상대 마나/쿨타임/타자 target을 숨긴다.
- `sanitizeInput`, `safeAcknowledge`, `isAllowedOrigin`, `createIpRateLimiter`: 신뢰 경계 보조 함수.
- 모든 이벤트와 payload는 `docs/SOCKET_PROTOCOL.md` 참고.

### 브라우저

`public/spell-storage.js`

- `loadStoredSpells`, `saveStoredSpell`, `deleteStoredSpell`.
- `MAX_STORED_SPELLS=5`, `MAX_SPELL_COOKIE_HEADER_BYTES=9000`; `estimateStoredSpellCookieBytes()`로 저장 전 검사한다.
- 쿠키는 로컬 편의 저장일 뿐 서버 권한 데이터가 아니다.

`public/main.js`

- 화면/로비/쿠키 주문/Socket.IO/키 입력/IME를 조정한다.
- 테스트 가능한 순수 보조 API는 `buildTypingCommit`, `splitTypingView`, `countdownSeconds`, `createImeCommitter`, `isSameTypingSession`이다.
- `bootTypingDuel(document, window)`가 실제 DOM과 Socket.IO를 연결한다.
- 숫자키 1~5는 서버의 0 기반 `slot: 0..4`로 바꾼다.
- 조합 중에는 commit하지 않고 확정된 텍스트만 보낸다.
- `roomEpoch`가 늦은 ack를, 서버 UUID `activeSessionId`가 이전 경기의 snapshot/typing push를 차단한다.

`public/renderer.js`

- `DuelRenderer`와 호환 별칭 `GameRenderer`.
- `createDuelRenderer(canvas, options)`, `render(snapshot, viewerId)`, `resize()`, `setReducedMotion()`.
- 서버 snapshot을 그릴 뿐 전투 상태를 변경하지 않는다.

## 디버깅 순서

1. **정적 셸:** 브라우저 Network에서 `index.html`, `main.js`, `/shared/*.js`, Socket.IO가 200인지 본다. 콘솔의 첫 import/DOM 오류를 먼저 고친다.
2. **방 소속:** `create-room`/`join-room` ack의 `ok`, `room.code`, `players.length`를 확인한다. 다른 방에 있던 소켓은 leave 흐름을 탄다.
3. **준비 데이터:** `update-preparation`이 1~5개의 유효 주문을 보냈는지, `reserve-robe` ack에서 `selectedBySelf`가 한 항목만 true인지 본다.
4. **카운트다운:** 두 명 모두 ready인지, phase가 `countdown`, `countdownEndsAt`과 `durationMs`가 일치하는지 본다. 변경 후 stale timer가 게임을 시작하면 generation/timer 취소를 추적한다.
5. **게임 시작:** 각 클라이언트의 `game-start`가 `{ room, snapshot }`인지, `snapshot.self.id`가 자기 socket ID인지, `sessionId/roomCode`가 현재 방과 맞는지 확인한다.
6. **이동:** `input`은 boolean 네 개만 저장된다. 서버 세션 `inputs`, 다음 snapshot의 위치, player state 순서로 확인한다.
7. **영창 시작:** 키 슬롯→`start-cast {slot}`→`typing-state.id`→`self.state=casting` 순서로 본다. 마나 부족과 없는 슬롯은 ack 오류가 정상이다.
8. **IME/seq:** textarea의 composition 이벤트, 전송 `{typingId, seq, text}`, ack의 `typing.seq/reset` 순서로 본다. 오류 후 임의로 seq를 건너뛰지 않고, 과거 `sessionId`의 push가 현재 UI를 바꾸지 않는지 확인한다.
9. **명상:** `start-meditation`, 비공백 글자별 `manaGained`, 오타의 `typing-ended: mistake`, snapshot의 5초 쿨타임과 재개 위치를 확인한다.
10. **전투:** `completeDuelCast` 후 투사체 생성, 충돌, 속성 타이머, HP/마나, winner 순서로 본다. 브라우저 연출보다 서버 state를 먼저 확인한다.
11. **프라이버시:** 두 클라이언트 payload를 비교해 상대 incantation, mana, cooldown, typing target과 `reservedBy`가 없는지 확인한다.
12. **렌더링:** snapshot이 올바른데 화면만 틀리면 Canvas 크기, viewerId, reduced-motion, projectile/effect 상한을 본다.

## Gate 2 체크리스트

- 전체 테스트 0 fail/0 skip.
- coverage의 line/branch/function 각각 80% 이상.
- 두 브라우저와 Windows 한글 IME QA 증거 기록.
- 독립 코드 리뷰와 보안 리뷰의 CRITICAL/HIGH 0 또는 수정 완료.
- `git diff --check` 통과.
- 사용자에게 변경 요약, 테스트/QA 결과, 남은 제한과 제안 커밋 메시지를 보여 줌.
- 사용자의 명시적 Gate 2 승인 뒤에만 `git add`와 `git commit` 실행.
