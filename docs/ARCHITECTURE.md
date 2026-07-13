# 타자 마법 결투 아키텍처

마지막 대조: 2026-07-13 17:05 KST

이 문서는 현재 결투 코드의 신뢰 경계와 상태 흐름을 설명한다. 초기 GDD의 아이디어보다 실제 `public/`, `server/`, `shared/` 구현을 우선한다.

## 전체 구조

```text
브라우저
  public/index.html + styles.css
  public/main.js              입력, 화면 전환, Socket.IO 조정
  public/spell-storage.js     쿠키 주문 CRUD
  public/renderer.js          snapshot을 Canvas에 그림
             │
             │ Socket.IO 이벤트/ack
             ▼
server/index.js
  정적 파일 제공, 연결/속도 제한, viewer별 직렬화
  방 → 카운트다운 → 경기 세션 조정, 30Hz tick
       │                         │
       ▼                         ▼
server/room-manager.js     shared/duel-simulation.js
  2인 방/준비/로브          이동/충돌/마나/피해/승패
       │                         │
       └──────────┬──────────────┘
                  ▼
       shared/spell-system.js    주문 검증/등급/로브 효과
       shared/typing-system.js   NFC grapheme/seq/typingId 판정
       shared/arena-data.js      1280×720 대칭 경기장
```

HTTP 서버는 `public/`을 `/`에서, 브라우저도 쓰는 순수 규칙을 `shared/`에서 `/shared/` 경로로 제공한다. `tests/`는 순수 도메인, 방 상태, 서버 통합, 보안, 정적 셸, 렌더러와 Windows 실행기를 각각 검증한다.

## 디렉터리 경계

### `public/`: 표현과 입력 제안

- `index.html`, `styles.css`: 입장, 주문 공방, 단독 재고 로브 상점, 준비, 결투 HUD와 접근성용 화면 동작 감소 UI.
- `main.js`: DOM 상태, 키 입력, 한글 IME용 실제 `textarea`, 쿠키 주문과 장착 목록, Socket.IO 요청을 조정한다.
- `spell-storage.js`: 주문 하나당 쿠키 하나를 읽고 저장·삭제한다. 저장 필드는 `id`, `name`, `element`, `incantation`뿐이다.
- `renderer.js`: 서버 snapshot의 경기장, 플레이어, 투사체와 효과를 그린다. 등급별 연출은 화면 가림 상한과 reduced-motion 경로를 가진다.

브라우저는 로컬 미리보기와 부드러운 표시를 담당할 뿐 HP, 마나, 등급, 피해, 로브 소유권, 승패를 확정하지 않는다.
주문 본문은 쿠키에, 표시 이름·장착 주문 ID 목록·화면 동작 감소 설정은 `localStorage`에 둔다. 어느 저장소도 서버 권한이나 계정 데이터가 아니다.

### `server/`: 연결, 방과 권위 조정

- `room-manager.js`: 정원 2명, 주문 구성, 로브 재고, 준비 상태, 카운트다운 generation과 방 생명주기를 관리한다.
- `index.js`: 같은 출처 검사, 32KiB Socket.IO payload 제한, 요청 속도 제한, 방/세션 매핑, 타자 세션, disconnect 유예, 30Hz snapshot 전송을 담당한다.
- 서버가 `shared/`의 주문 검증, 타자 판정과 시뮬레이션 함수를 호출한다. 클라이언트가 보낸 파생 수치는 그대로 사용하지 않는다.

### `shared/`: 결정론적 게임 규칙

- `spell-system.js`: 주문 이름 1~24 grapheme/192 UTF-8 bytes, 영창 1~120 grapheme/1,024 UTF-8 bytes, 숨김 제어·format 문자 차단, 5개 속성, 최대 5개 장착, 복잡도 등급과 고정 전투 수치, 로브 카탈로그.
- `typing-system.js`: NFC 정규화, grapheme 분리, 주문 오타 초기화, 명상 오타 종료, `typingId`와 연속 `seq` 검증.
- `duel-simulation.js`: 플레이어 상태, 이동/점프/대시, 플랫폼 착지, 투사체, 속성 효과, 90초 제한과 KO/타임아웃 승패.
- `arena-data.js`: 1280×720 경기장, 바닥, 8개 플랫폼과 좌우 대칭 스폰.

공유 모듈은 DOM, 쿠키, Socket.IO에 의존하지 않는다. 따라서 서버 판정과 클라이언트 미리보기에서 같은 규칙을 재사용하되, 최종 권한은 서버 호출 결과에만 있다.

## 서버 권위와 신뢰 경계

| 클라이언트가 제안할 수 있는 값 | 서버가 확정하는 값 |
| --- | --- |
| 표시 이름, 방 코드 | 이름 정리, 방 존재/정원/소속 |
| 주문 이름·속성·영창·로컬 ID | 정규화, ID 안전화, 등급, 마나 비용, 피해, 크기, 속도 |
| 최대 5개 주문 배열 | 각 주문 재검증, 중복 ID와 개수 제한 |
| 원하는 로브 ID | 재고 존재, 선착순 소유, 기존 예약 반환 |
| 준비 여부 | 주문 1~5개, 유효한 로브 예약, 2명 연결 여부 |
| 좌우/점프/대시 boolean | 위치, 속도, 착지, 쿨타임 |
| 주문 슬롯 번호 | 실제 본인 장착 주문, 현재 상태와 마나 |
| 확정 입력 문자열 | 활성 `typingId`, 정확히 다음 `seq`, commit당 정확히 1 grapheme, 목표 일치 |
| 취소 의사와 `typingId` | 현재 활성 세션 ID 일치 후 타자 종료와 플레이어 상태 전환 |

쿠키, DOM의 예상 등급, 개발자 도구로 바꾼 `damage`, `manaCost`, `grade`, `visualScale`, 위치나 마나는 신뢰하지 않는다. 피해·마나 차감·명상 회복·속성 상태·KO·타임아웃은 서버 메모리의 경기 세션에서만 변경된다.

## 쿠키 주문 저장

- 쿠키 접두사는 `typing_spell_`, 브라우저 저장 상한은 5개다.
- 주문당 쿠키 하나를 사용하고 `Max-Age=31536000`, `Path=/`, `SameSite=Strict`를 붙인다.
- 앱 주문 cookie pair의 예상 UTF-8 합계가 9,000 bytes를 넘으면 새 저장을 거부한다.
- 쿠키는 계정 저장, 서명된 저장소 또는 권한 토큰이 아니다. 서버는 쿠키를 주문 데이터베이스로 읽지 않으며, 클라이언트가 준비 요청으로 보낸 주문을 `validateSpellLoadout()`으로 전부 다시 검사한다.
- 깨졌거나 외부에서 바뀐 쿠키는 로더가 무시한다. 쿠키 삭제, 다른 브라우저와 기기에서는 복구되지 않는다.
- 저장 도우미는 문자열 길이를 방어적으로 자르지만, 실제 허용 여부는 24/120 grapheme 서버 규칙이 결정한다.

## 방과 경기 생명주기

```text
preparing
  └─ 두 명 모두 연결 + 주문 1~5개 + 각자 다른 로브 + ready
       ▼
countdown (기본 3,000ms)
       ├─ 주문/로브/준비/입퇴장/연결 변경 → preparing
       └─ 같은 generation이며 조건 유지 → playing
                                            ▼
                                     session.status=playing
                                       ├─ KO
                                       ├─ 90초 후 HP 비율 비교
                                       └─ disconnect 유예 만료
                                            ▼
                                     session.status=finished
```

- 방 phase는 `preparing | countdown | playing`, 시뮬레이션 status는 `playing | finished`다.
- 카운트다운마다 `countdownGeneration`을 올린다. 타이머 콜백은 같은 generation과 준비 조건을 다시 확인하므로 취소된 오래된 타이머가 게임을 시작하지 못한다.
- 방 상태는 준비용 원본 주문과 예약을, 경기 세션은 서버 적용 로브·주문, 실시간 입력, 타자 상태, 명상 재개 위치와 시뮬레이션을 가진다.
- 게임 세션 생성 시 주문 ID를 `socketId:slot:sourceId` 형태의 런타임 ID로 바꿔 두 플레이어 주문이 충돌하지 않게 한다.
- 현재 구현은 90초 **단판**이다. 2선승제와 다음 라운드 재준비는 아직 세션 모델에 없다.
- 연결이 끊기면 기본 5초 동안 Socket.IO 복구를 기다리고, 만료되면 상대 승리로 종료한다. 종료된 세션은 기본 120초 뒤 방과 함께 정리한다.

## 로브의 원자적 선착순 예약

방 내부 재고는 `{ id, reservedBy }[]`로 유지한다.

1. 서버가 요청자의 방 소속과 `preparing/countdown` 상태, 로브 ID를 확인한다.
2. 목표 재고가 다른 플레이어에게 예약됐으면 실패하며 요청자의 기존 로브는 유지한다.
3. 목표가 비어 있으면 같은 이벤트 루프 작업 안에서 기존 예약을 반납하고 새 `reservedBy`를 기록한다.
4. 주문/로브 변경은 준비를 해제하고 진행 중 카운트다운을 취소한다.
5. 연결 해제나 퇴장 시 예약을 반납한다.

Socket.IO 이벤트 핸들러가 RoomManager의 동기 메서드를 한 번에 호출하므로, 동시에 도착한 두 요청도 서버가 먼저 처리한 한 요청만 성공한다. 클라이언트에는 `reservedBy`를 보내지 않고 `soldOut`, `selectedBySelf`만 보낸다.

## 타자 세션과 재전송 방어

서버는 주문 또는 명상을 시작할 때 다음 핵심 상태를 만든다.

```text
kind, typingId, targetGraphemes, progress, offset,
lastSeq=0, active, ended, spellId, manaGainedTotal
```

- 클라이언트는 서버가 보낸 `typing.id`를 다음 요청의 `typingId`로 돌려보내고, `seq`를 `lastSeq + 1`로만 증가시킨다.
- 다른 ID, 중복/역순/건너뛴 seq, 빈 문자열, 2 grapheme 이상과 주문의 남은 길이를 넘는 commit은 상태 변경 없이 거부한다.
- 텍스트는 NFC로 정규화한 뒤 `Intl.Segmenter('ko', { granularity: 'grapheme' })` 기준으로 비교한다. 클라이언트는 IME 조합 중 문자열이 아니라 `compositionend`/확정 입력만 commit해야 한다.
- 주문 오타는 같은 타자 세션을 유지하고 진행도만 0으로 되돌린다. 명상 오타는 세션을 끝내고 5초 쿨타임과 다음 재개 offset을 남긴다.
- commit 하나에는 정확히 1 grapheme만 허용한다. 붙여넣기/다글자 입력은 거부되며, 정상 한글 IME의 완성 음절은 grapheme 하나로 판정한다.
- 각 영창/명상은 3-token burst와 초당 30-token 보충을 가진 별도 pacing bucket을 사용하고, socket 단위 240회/10초 제한도 함께 적용한다.
- 취소 요청도 현재 활성 `typingId`를 포함해야 하며, 오래된 세션의 지연 취소는 새 영창/명상을 끝낼 수 없다.
- 피격 때문에 플레이어 상태가 `casting/meditating`과 달라지면 서버 tick이 타자 세션을 `interrupted`로 종료한다. 현재 속성 중 대지 기절과 패배가 대표적인 중단 원인이다.
- `typingId + seq`는 세션 혼선과 단순 replay를 막는 상관관계 장치이며 사용자 인증이나 암호학적 부정행위 방지 토큰은 아니다.

## 시뮬레이션 상태

경기 세션의 권위 상태는 다음 묶음으로 나뉜다.

- 세션 식별: 서버 `randomUUID()` 기반 `sessionId`와 `roomCode`. 브라우저는 현재 둘과 맞지 않는 지연 snapshot/typing 이벤트를 버린다.
- 경기: `tick`, `status`, `timeRemaining`, `winnerId`, `endReason`.
- 플레이어: 위치/속도/방향/착지, HP/마나, `mobile | casting | meditating | stunned | defeated`, 대시·명상·속성 타이머, 로브.
- 투사체: 소유자, 런타임 주문 ID, 속성/등급, 위치/속도/반지름, 피해와 시각 배율.
- 단기 효과: cast/impact 위치, 속성/등급, 반지름, 남은 수명.
- 서버 조정 상태: 플레이어별 마지막 이동 입력, 장착 주문, 활성 타자 세션, 명상 재개 offset.

외부 tick은 기본 30Hz이며, 물리는 한 tick을 최대 1/120초 하위 단계로 나눠 플랫폼과 투사체 충돌을 계산한다. 클라이언트는 snapshot 사이를 렌더링할 수 있지만 서버 위치를 덮어쓸 수 없다.

## viewer별 snapshot과 비공개 정보

같은 방 상태와 시뮬레이션도 수신자별로 다시 직렬화한다.

| 정보 | 본인 | 상대 |
| --- | --- | --- |
| 표시 이름, 위치, HP, 상태, 로브 | 공개 | 공개 |
| 방의 주문 이름/속성/등급/비용/피해/길이 | 공개 | 공개 |
| 주문 영창 원문 | 공개 | 비공개 |
| 현재/최대 마나 | 공개 | 생략 |
| 대시·명상 쿨타임 | 공개 | 생략 |
| 전체 장착 주문과 영창 | `self.spells`로 공개 | snapshot에서 생략 |
| 현재 타자 목표, 진행 위치, seq | `self.typing`으로 공개 | 생략 |
| 상대 영창 중 속성·등급·비율 | 해당 없음 | 공개 |
| 로브 예약자 socket ID | 비공개 | 비공개 |
| 로브 매진/본인 선택 여부 | 공개 | 공개 |

방의 `player.id`, `hostId`와 경기 `winnerId`는 현재 클라이언트 조정을 위해 방 참가자에게 공개된다. 이 ID는 계정 식별자가 아니라 Socket.IO 연결 ID다. 상대 영창 원문과 타자 target, 상대 마나/쿨타임, `reservedBy`는 보내지 않는다.

전체 이벤트와 payload는 `docs/SOCKET_PROTOCOL.md`를 단일 참조로 사용한다.

## 현재 구현과 후속 확장 구분

현재 구현된 핵심은 사용자 주문 검증, 최대 5개 장착, 쿠키 저장 도우미, 2인 준비실, 단독 로브 예약, 3초 카운트다운, 서버 권위 사이드뷰 단판, 타자/명상 판정과 등급별 렌더러다.

후속 계획으로 남은 제품 기능은 2선승제 라운드 관리자, 재대결/다음 라운드 준비, 계정 기반 주문 동기화, 랭크와 매크로 방지 강화다. 이 기능들은 현재 네트워크 계약이나 저장 형식이 보장하지 않는다.
