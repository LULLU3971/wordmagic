# 제작 로그

작업을 다시 시작할 때 추측 없이 이어갈 수 있도록 변경 목적, 결정값, 테스트 증거와 미완료 항목을 시간순으로 누적한다. 시각은 KST 기준이다.

## 2026-07-13 09:07 - 확장 프로토타입 착수

### 목표

- 학교 본관 맵을 현재 면적의 정확히 10배로 확장한다.
- 방과 복도를 실제 벽과 문으로 구분하고 시야가 벽을 통과하지 않게 한다.
- 학생과 선생님을 분리 스폰한다.
- 정상, 부상, 쓰러짐, 생각하는 의자로 이어지는 단계형 상태 시스템을 만든다.
- 캐릭터, 아이템, 학생/선생님 퍽 선택과 전원 준비 시작 단계를 만든다.
- 이후 세션이 바로 이어질 수 있는 로그와 구조 문서를 유지한다.

### 사용자 승인

- Gate 1 계획 승인: 2026-07-13 사용자 응답 `응`.
- 작업 등급: large. 맵, 렌더링, 게임 규칙, 네트워크 계약과 UI를 함께 변경한다.
- Gate 2 전까지 커밋하지 않는다. 현재 저장소는 최초 커밋이 없는 상태다.

### 변경 전 기준선

- 명령: `npm test`
- 결과: 49 tests, 49 pass, 0 fail.
- 기존 맵: 1000 x 720, 면적 720,000.
- 기존 공격: 범위 안의 학생을 한 번에 생각하는 의자로 이동.
- 기존 화면 시야: 원과 부채꼴을 벽과 무관하게 밝게 처리.
- 기존 로비: 호스트의 즉시 시작 버튼, 준비/장비 상태 없음.

### 확정 기본값

- 새 맵: 3200 x 2250, 면적 7,200,000, 기존의 정확히 10배.
- 구역: 최소 10 room, 최소 3 corridor.
- 시작 경로 거리: 선생님과 각 학생 사이 최소 1,600px.
- 미션: 6개 중 4개 완료.
- 기본 경기 시간: 12분.
- 첫 피격: 부상, 1.4초 가속, 1.2초 재피격 보호.
- 두 번째 유효 피격: 쓰러짐.
- 압송 상호작용: 기본 1.6초.
- 장착: 캐릭터 1, 아이템 최대 1, 퍽 최대 3.
- 전원 준비 카운트다운: 3초.

### 작업 단위

1. 사용자 여정과 재시작 문서 작성.
2. 맵 스키마, 연결성, 분리 스폰, 벽 차폐 가시성 다각형.
3. 건강 상태와 장비 카탈로그의 순수 도메인 규칙.
4. 준비실 서버 계약과 접근 가능한 클라이언트 UI.
5. 시뮬레이션에 건강, 치료, 부축, 압송, 아이템, 퍽, 캐릭터 효과 연결.
6. 봇 AI와 대형 맵 경로 성능 조정.
7. 통합 테스트, 브라우저 QA, 보안 검토, 커버리지 확인.

### 현재 작업

- 세 개의 독립 슬라이스를 병렬 TDD로 진행했다.
- 각 슬라이스의 RED/GREEN 증거와 통합 결과는 아래에 기록한다.

## 2026-07-13 09:10 - 맵과 벽 차폐 시야

### RED

- 명령: `node --test tests/map-data.test.js tests/vision.test.js tests/visibility-polygon.test.js`
- 기존 1000 x 720 규격, 구역/스폰 계약 불일치, 신규 가시성 다각형 모듈 부재로 실패.

### GREEN

- 같은 명령: 16/16 통과.
- 대상 커버리지: line 97.76%, branch 87.24%, function 96.34%.
- `node --check public/renderer.js`: 통과.
- 새 맵은 3200 x 2250, 방 10개, 복도 3개, 문 10개다.
- 스폰 경로 길이는 3507~4247px이며 시작 시 선생님 시야에 학생이 없다.
- 근거리 원과 전방 부채꼴은 구조 벽에서 끝나고 낮은 가구는 시야를 막지 않는다.

## 2026-07-13 09:11 - 건강과 장비 도메인

### RED

- 명령: `node --test tests/health-system.test.js tests/loadouts.test.js tests/game-rules.test.js`
- 신규 health/loadouts 모듈과 압송 API 부재로 실패.

### GREEN

- 같은 명령: 21/21 통과.
- 대상 커버리지: line 95.53%, branch 83.18%.
- 첫 피격은 부상과 도주 가속/보호, 다음 유효 피격은 쓰러짐으로 처리한다.
- 압송, 치료, 부축, 구출, 세 번째 의자 즉시 퇴장을 서버 규칙으로 분리했다.
- 학생/교사 캐릭터 각 6종, 학생 아이템 4종, 학생 퍽 7종, 교사 퍽 6종을 서버 카탈로그로 검증한다.

## 2026-07-13 09:11 - 준비실과 서버 계약

### RED

- 준비 UI, 준비 상태, loadout 모듈과 새 소켓 이벤트 부재로 담당 테스트 실패.

### GREEN

- 명령: `node --test tests/room-manager.test.js tests/server.integration.test.js tests/server-safety.test.js tests/client-shell.test.js`
- 결과: 21/21 통과. 서버 안전/통합 부분 재검증 8/8 통과.
- 전원 준비, 3초 카운트다운, 변경/입퇴장/연결 해제 취소, stale generation 차단을 구현했다.
- 수동 `start-game` 우회와 상대 역할 퍽 노출을 차단했다.

## 2026-07-13 09:20 - 시뮬레이션 통합

### RED

- 명령: `node --test tests/game-rules.test.js tests/simulation.test.js`
- 12분/6개 중 4개 미션, 1.6초 압송, 치료/부축, 쓰러진 학생 이동 제약이 없어 5개 목표 테스트가 실패.

### GREEN

- 같은 명령: 23/23 통과.
- 공격 전방 각도와 벽 차폐, 피격 후 가속, 기력, 치료, 부축, 압송, 봇 우선순위를 연결했다.
- 미션은 6개 중 4개 완료 시 출구가 열린다.

## 2026-07-13 09:27 - 아이템과 HUD

### RED

- 명령: `node --test tests/simulation.test.js tests/server-safety.test.js tests/client-shell.test.js`
- Q 입력, 아이템 사용과 건강/기력/아이템 HUD 부재로 6개 목표 테스트가 실패.

### GREEN

- 같은 명령: 25/25 통과.
- 구급가방 자가 치료, 압박 붕대 자력 부축, 스포츠 음료 가속, 실내화 소음 감소를 서버에서 처리한다.
- HUD에 정상/부상/쓰러짐, 기력, 아이템과 충전량을 표시한다.

## 2026-07-13 09:34 - 정보 은닉과 전송 최적화

### RED

- 명령: `node --test tests/vision.test.js tests/simulation.test.js tests/game-loop.integration.test.js`
- 시야 퍽/위장 수정치, 압박 퍽, 소음 필터, 정적 맵 1회 전송이 적용되지 않아 4개 테스트 실패.

### GREEN

- 대상 명령: 34/34 통과.
- 청각 범위 밖 소음과 내부 source ID를 숨긴다.
- 큰 정적 맵은 `game-start`에서만 전송하고 클라이언트가 이후 snapshot에 병합한다.
- 감시선/시야 확장/위장/엄격한 분위기/청각 퍽을 실제 판정에 연결했다.

## 2026-07-13 09:38 - 전체 검증과 실제 브라우저 QA

### 자동 검증

- `npm test`: 93/93 통과, 실패/skip 0.
- `npm run test:coverage`: line 95.39%, branch 83.00%, function 97.05%.
- 요구 기준 line/branch/function 80% 이상 충족.

### 브라우저 QA

- Edge 150 headless, `http://127.0.0.1:3000`.
- 준비실 학생 카탈로그: 캐릭터 6, 아이템 4, 퍽 7.
- 준비실 선생님 카탈로그: 캐릭터 6, 아이템 비활성, 퍽 6.
- 솔로 전원 준비 후 자동 시작, 12:00, 0/4, 정상, 기력 100%, 아이템 HUD 확인.
- 375 x 667 모바일에서 body scroll width 375, HUD와 아이템 표시가 화면 안에 있음.
- 벽 가까이 이동 후 밝은 시야가 벽에서 끊기고 벽 너머 미션이 어두워지는 것을 확인.
- 브라우저 exception, console error, network loading failure: 0.

### 남은 작업

- 독립 코드 리뷰와 보안 리뷰 결과 반영.
- 최종 전체 테스트 재실행.
- Gate 2에서 diff 요약과 제안 커밋 메시지 승인 요청.

## 2026-07-13 10:16 - 리뷰 수정과 최종 검증

### 코드 리뷰에서 발견한 P1

- 시야 퍽 수정치가 서버에는 적용되지만 본인 snapshot에 없어 화면 시야가 넓어지지 않음.
- 반지름과 padding을 고려하면 순찰점 두 곳이 가구에 걸려 봇 선생님이 멈춤.
- 방송부, 밴드부, 수학/과학/정보 선생님의 modifier가 런타임 소비처 없이 카탈로그에만 존재.
- 학생 봇이 선생님을 피하지 않고 부상 치료와 아이템 사용을 하지 않음.

### 수정

- 본인에게만 렌더러용 modifier를 보내 서버/화면 시야 범위를 일치시켰다.
- 순찰점을 `(1600, 600)`, `(1600, 1840)`으로 옮기고 모든 순찰점의 충돌 여유와 양방향 경로를 검사한다.
- 모든 캐릭터 패시브를 실제 런타임 키로 교체하고 미사용 modifier를 제거했다.
- 학생 봇에 위협 회피 질주, 구급가방/압박 붕대 사용, 팀원 치료를 추가했다.
- `친구 먼저` 구출 속도 배율을 연결했다.
- 의자 시간을 1회 45초, 2회 30초로 늘리고 팀 패널에 남은 시간을 표시한다.
- 아이템 사용 진행률, 패시브 실내화 표시, 의자/퇴장/탈출 본인 상태 문구를 추가했다.

### 보안 리뷰 수정

- 발소리 강도를 `0 / .2 / .4 / .6 / .8 / 1` 여섯 단계로 양자화해 거리 역산 정밀도를 낮췄다.
- 알림을 actor/team/recipients/global로 구분하고 아이템·치료 알림을 허용된 수신자에게만 보낸다.
- 여러 소켓을 새로 열어도 같은 IP의 방 생성/참가 요청을 합산 제한한다.
- CRITICAL/HIGH 보안 이슈는 0건이었다.

### 최종 증거

- `npm test`: 106/106 통과, fail/cancel/skip 0.
- `npm run test:coverage`: line 95.92%, branch 83.64%, function 97.25%.
- `node --check` public/server/shared 모든 JavaScript 통과.
- 리뷰 수정 후 Edge 실제 브라우저에서 준비→시작, 12:00, 0/4, 건강/기력/아이템 진행, 팀 상태를 재확인.
- 375 x 667 모바일: body scroll width 375, HUD와 아이템 패널이 viewport 안에 있음.
- 브라우저 exception/console error/network failure 0.
- QA용 서버, 전용 Edge와 `C:\tmp\night-study-edge-qa` 임시 프로필을 종료·삭제했다.

### 현재 상태

- 구현과 검증은 완료되었다.
- Git은 `master`, 최초 커밋이 없는 상태이며 전체 프로젝트 파일이 untracked다.
- Gate 2 사용자 승인 전이므로 아직 stage/commit하지 않았다.

## 2026-07-13 11:22 - 명령어 없는 Windows 실행 흐름

### 목표와 결정

- 사용자 요청: 매번 명령 프롬프트에서 명령어를 입력하지 않고 게임을 실행한다.
- Gate 1 승인: 2026-07-13 사용자 응답 `응`.
- 프로젝트 최상단의 `게임 실행.bat`를 더블클릭 진입점으로 사용한다.
- 배치 파일은 Node/npm과 최초 의존성을 확인하고, 실제 서버 시작 및 브라우저 열기는 테스트 가능한 `scripts/launch-game.js`가 맡는다.
- 브라우저는 서버가 수신을 시작한 뒤 열며 셸 문자열을 조합하지 않는다.

### RED

- 사용자 여정 9번과 `tests/windows-launcher.test.js`를 먼저 추가했다.
- 명령: `node --test tests\windows-launcher.test.js`
- 결과: 1 suite fail. `scripts/launch-game.js`가 없다는 `ERR_MODULE_NOT_FOUND`로 의도대로 실패했다.
- Gate 2 이전에는 커밋하지 않는 변경 파이프라인 규칙에 따라 RED 체크포인트 커밋은 보류하고 증거를 이 로그에 남긴다.

## 2026-07-13 16:00 - 사이드뷰 타자 마법 결투 전면 개편

### 사용자 결정

- 기존 학교 잠입/추격 게임 시스템을 전부 폐기한다.
- 방 코드, 참가자 목록, 전원 준비 로비 흐름만 유지한다.
- 사이드뷰 이동·점프·스킬과 타자 영창을 결합한 마법 결투를 만든다.
- 약마법은 짧고 강한 마법일수록 길고 어려운 영창을 요구한다.
- 주문 오타는 해당 영창을 처음부터 다시 시작한다.
- 마나는 주문 성공 시 소비하고 명상 타자로 회복한다.
- 명상은 정답 한 글자당 마나 1, 오타 시 종료와 5초 쿨타임이다.
- 플레이어가 주문 이름, 속성과 영창을 만들고 쿠키에 저장·수정한다.
- 최대 5개 주문을 장착한다.
- 로브는 중앙 상점 선착순 단독 재고로 선택하고 색·문양으로 구분한다.
- 준비 완료 후 3초 카운트다운을 거쳐 게임을 시작한다.

### Gate 1과 작업 등급

- 작업 등급: large. 로비 계약, 사용자 입력, 쿠키, 서버 시뮬레이션, 렌더러와 전 테스트를 교체한다.
- 앞선 기획 기본값에 대한 사용자 수정과 `개발 시작해줘` 요청을 Gate 1 승인으로 기록한다.
- 사용자 입력과 쿠키/동시 구매를 다루므로 구현 후 독립 보안 리뷰를 수행한다.
- Gate 2 승인 전에는 커밋하지 않고 RED/GREEN 증거를 이 로그에 누적한다.

### 구현 슬라이스

1. 사용자 주문 등급·장비·타자/명상 순수 도메인.
2. 2인 준비실과 원자적 로브 상점.
3. 사이드뷰 물리와 서버 권위 전투.
4. 쿠키 주문 제작/수정 UI와 영창 렌더링.
5. Socket.IO 통합, 실제 브라우저 QA, 커버리지와 보안 검토.

### 첫 RED 증거

- 명령: `node --test tests\client-shell.test.js tests\spell-storage.test.js`
- 결과: 7 tests, 0 pass, 7 fail. 기존 학교 UI 계약 불일치와 신규 `public/spell-storage.js` 부재로 의도대로 실패했다.
- 사이드뷰 담당 명령: `node --test tests/duel-simulation.test.js`
- 결과: 새 테스트가 실행된 뒤 신규 `shared/arena-data.js` 부재로 의도한 `ERR_MODULE_NOT_FOUND`가 발생했다.
- Gate 2 이전 커밋 금지 규칙에 따라 RED 체크포인트는 로그로 보존한다.

### 16:18 서버 통합 RED와 병렬 진행 결과

- 클라이언트 화면·쿠키 저장 계약은 `node --test tests\\client-shell.test.js tests\\spell-storage.test.js`에서 10/10 GREEN이다.
- 사이드뷰 물리·속성 전투는 전용 테스트 15/15, 캔버스 렌더러는 8/8 GREEN이다.
- 새 서버 통합 규약을 먼저 작성했다. 방 생성·2인 입장·원자적 로브 구매·주문 비공개·3초 카운트다운·이동·영창 오타 초기화·명상 회복·서버 권한 피해가 대상이다.
- RED 명령: `node --test tests\\server.integration.test.js tests\\game-loop.integration.test.js tests\\server-safety.test.js tests\\static-server.test.js`.
- RED 결과: 4개 테스트 파일 모두 `shared/spell-system.js` 미구현으로 `ERR_MODULE_NOT_FOUND`. 구현 순서를 주문 도메인 → 로비 → 서버 통합으로 고정했다.
- 보안 정책: 클라이언트가 보낸 `grade`, `damage`, `manaCost`, `visualScale`은 신뢰하지 않고 삭제한 뒤 영창문에서 서버가 다시 계산한다. 잘못된 영창·속성·길이는 거부한다.

## 2026-07-14 08:32 - Gate 2 최종 브라우저 QA와 보안 검토

### 실제 브라우저 QA

- 로컬 서버 `http://127.0.0.1:3000`과 설치된 Microsoft Edge를 Playwright로 연결하고, 저장소와 세션이 분리된 두 브라우저 컨텍스트를 사용했다.
- 방 생성→6자리 코드 입장→각자 주문 제작·자동 장착→서로 다른 로브 선점→전원 준비→3초 카운트다운→90초 결투→타임아웃 결과 화면까지 완료했다.
- 이동·점프·대시 뒤 캔버스 프레임이 각각 바뀌었고, 주문 발동 후 상대 체력이 화염 지속 피해까지 포함해 100에서 77로 감소했다.
- 한글 영창 `붉은 별빛이여 타올라라`를 `compositionstart`→조합 중 `input`→`compositionend`→확정 `input` 순서로 한 그래피미씩 입력했다. 중복 commit 없이 마나가 60에서 46으로 감소하고 영창 UI가 정상 종료됐다.
- 주문 입력에서 첫 글자 성공 후 오타를 보내 진행도가 0과 첫 글자로 돌아가는 것을 확인했다.
- 명상 첫 글자 성공으로 마나가 46에서 47로 회복됐고, 다음 오타 뒤 입력 UI가 닫히며 `명상 재정비 4.9초`가 표시됐다.
- 375×667 viewport에서 document/body 폭은 모두 375였고, HUD·주문 슬롯·캔버스가 좌우 overflow 없이 보였다.
- 시간 종료 뒤 두 브라우저에 각각 `결투 승리`와 `결투 패배`, 동일한 타임아웃 설명이 표시됐다.
- 깨끗한 새 페이지에서 console warning/error, page error, 4xx/5xx 응답, failed request는 모두 0이었다.
- QA 증거 이미지는 `qa-artifacts/typing-duel-mobile.png`, `qa-artifacts/typing-duel-result.png`에 남겼다.

### 접근성과 성능

- axe-core WCAG 2 A/AA 자동 검사에서 랜딩, 준비실, 경기 화면 모두 위반 0건이었다.
- 자동 판정 보류 항목은 랜딩 1건, 준비실 1건, 경기 2건이었으며 캔버스와 색 대비를 포함한 시각 확인에서 차단 문제를 발견하지 못했다.
- 키보드 Tab 순서는 `동작 줄이기` 체크박스에서 플레이어 이름 입력으로 이어졌고 두 요소 모두 화면에 보이는 포커스를 받았다.
- 로컬 측정값은 LCP 116ms, CLS 0, 관측된 Event Timing 최대 96ms였다.

### 보안 검토

- 플레이어 이름과 주문 이름·영창에 `<img onerror>`와 `<svg onload>` 형태의 공격 문자열을 넣었다. 문자열은 텍스트로만 표시됐고 script 실행과 주입된 `img`/`svg` 노드는 0건이었다.
- same-origin Socket.IO, CSP·프레임·MIME·권한 보안 헤더, 이벤트별 입력 검증과 속도 제한, viewer별 주문/로브 비공개, UUID 경기 세션 결속을 재검토했다.
- Windows 실행기는 고정 명령과 인자 배열, `shell: false`, 숨김 분리 프로세스를 사용한다.
- `npm audit --omit=dev`: 취약점 0건.
- CRITICAL/HIGH 보안 이슈는 0건이다.

### 최종 자동 검증

- `npm test`: **97/97 통과**, fail/cancel/skip 0.
- `npm run test:coverage`: line **81.53%**, branch **81.85%**, function **94.91%**.
- `node --check`: `public`, `server`, `shared`, `scripts`의 모든 JavaScript 통과.
- 다음 단계는 사용자에게 Gate 2 diff 요약과 제안 커밋 메시지를 제시하는 것이다. 승인 전에는 stage/commit하지 않는다.

## 2026-07-14 08:45 - Windows BAT 실행기 호환성 수정

### 원인

- 기존 `게임 실행.cmd`는 UTF-8 한글 명령문과 LF 줄바꿈으로 저장돼 있었다.
- Windows `cmd.exe`가 일부 한글 바이트를 별도 명령어로 해석해 `'...은(는) 내부 또는 외부 명령...` 오류를 연속 출력했다.
- 확장자만 바꾸는 것으로는 같은 인코딩 문제가 남을 수 있어 파일 형식과 내용도 함께 교체했다.

### 수정

- `게임 실행.cmd`를 삭제하고 `게임 실행.bat`로 교체했다.
- BAT 내부를 ASCII 문자만 사용하도록 만들고 줄바꿈을 Windows CRLF로 고정했다.
- `.gitattributes`에도 `*.bat text eol=crlf`를 추가해 새 체크아웃에서 CRLF가 유지되게 했다.
- 프로젝트 경로 이동, Node/npm 검사, 의존성 자동 설치, 서버 준비 후 브라우저 실행과 오류 분기는 그대로 유지했다.
- README와 재개 문서의 실행 파일 이름을 `.bat`로 갱신했다.
- 실행기 테스트에 모든 바이트가 ASCII인지, bare LF 없이 CRLF만 사용하는지 검사하는 회귀 테스트를 추가했다.

### 검증

- `node --test tests\windows-launcher.test.js`: 8/8 통과.
- Node를 찾을 수 없는 PATH로 실제 `cmd.exe /d /c`에서 BAT를 실행했으며 깨진 명령 없이 의도한 안내와 종료 코드 1을 반환했다.
- `npm test`: 98/98 통과, fail/cancel/skip 0.
- `npm run test:coverage`: line 81.56%, branch 81.78%, function 94.92%.

## 2026-07-14 08:51 - 3000번 포트 중복 실행 복구

### 재현과 원인

- BAT 실행 시 Node가 `listen EADDRINUSE: address already in use 127.0.0.1:3000`으로 종료되는 것을 확인했다.
- 3000번 포트는 이미 실행 중인 동일한 타자 마법 결투 서버가 사용하고 있었다.
- 기존 실행기는 포트 충돌을 구분하지 않아 두 번째 더블클릭을 일반 실행 실패로 표시했다.

### 수정

- `scripts/launch-game.js`가 `EADDRINUSE`를 감지하면 3000번의 HTML을 짧은 제한 시간으로 확인한다.
- 타자 마법 결투의 제목과 `#app` 마커가 일치하면 새 서버를 만들지 않고 기존 주소를 브라우저로 다시 연다.
- 다른 프로그램이 3000번을 사용 중이면 `port: 0`으로 재시도해 OS가 선택한 빈 포트에서 새 게임을 실행한다.
- 일반 서버 오류는 기존처럼 실패로 전달하고, 기존 게임 재사용 시 별도 종료 핸들러를 만들지 않는다.

### 검증

- 실행기 전용 테스트: 11/11 통과.
- 실제 3000번 게임 서버를 대상으로 브라우저 호출을 대체해 확인한 결과 `REUSED=true`, `FALLBACK=false`, URL `http://127.0.0.1:3000/`이었다.
- `npm test`: 101/101 통과, fail/cancel/skip 0.
- `npm run test:coverage`: line 81.91%, branch 82.15%, function 94.93%.

## 2026-07-14 09:45 - GitHub 연동형 Cloudflare 온라인 멀티플레이 배포 준비

### 배포 구조

- GitHub에 push한 저장소를 Cloudflare Workers Builds에서 직접 가져오는 흐름으로 단순화했다.
- 별도 GitHub Actions와 GitHub secret 없이 `npm run build`와 `npx wrangler deploy`만 사용한다.
- 정적 화면은 Workers Static Assets로 제공하고, 방별 실시간 상태와 서버 권한 경기 루프는 SQLite Durable Object가 담당한다.
- 브라우저 온라인 연결은 네이티브 WebSocket을 사용하며 로컬 BAT 실행은 기존 Socket.IO 개발 서버를 유지한다.

### 안정성 보강

- 최초 WebSocket 실패 시 같은 예약 토큰으로 재시도하고, 최종 실패 시 예약 취소 API로 빈 자리를 즉시 반환한다.
- 방 참가·예약 취소·WebSocket 수락과 상태 변경을 Durable Object 내부 큐에서 직렬화해 동시 참가 경합을 막는다.
- Durable Object 재시작 뒤 실제 소켓과 저장된 연결 상태를 다시 맞춘다.

### 검증

- `npm test`: 115/115 통과, fail/cancel/skip 0.
- `npm run build`: 통과.
- `npm run check:cloudflare`: Wrangler dry-run 통과, 업로드 91.66 KiB(gzip 21.04 KiB), `ROOMS`와 `ASSETS` 바인딩 확인.

## 2026-07-14 14:09 - 대기실 비밀번호 제거와 공개 목록 흐름 단순화

### 결정과 변경

- 실서비스에서 공개 방은 생성되지만 비밀번호 방 생성만 500으로 실패하는 것을 분리 재현한 뒤, 사용자 결정에 따라 비밀번호 기능을 제거했다.
- 생성·입장 화면의 비밀번호 입력, 목록의 자물쇠 표시, 준비실의 공개/잠금 표시를 제거했다.
- 로컬 Node 서버의 scrypt 저장·검증과 `passwordHash`/`locked` 응답을 제거했다.
- Cloudflare Worker의 비밀번호 파생·검증 모듈을 제거하고 공개 대기실 투영을 `worker/lobby-record.js`로 분리했다.
- 이전 Durable Object 상태에 남은 `locked`, `passwordVerifier`, `passwordSalt`, `passwordHash`는 로드 시 삭제하고 공개 입장 방으로 마이그레이션한다.
- 이전 클라이언트가 `password` 필드를 보내도 서버는 이를 전달하거나 저장하지 않고 무시한다.

### 검증

- `npm test`: **131/131 통과**, fail/cancel/skip 0.
- `npm run test:coverage`: line **81.42%**, branch **80.35%**, function **95.44%**.
- `npm run build`: 통과.
- `npx wrangler deploy --dry-run --outdir .wrangler-dist`: 14개 자산, 103.12 KiB(gzip 23.41 KiB), `ROOMS`·`LOBBIES`·`ASSETS` 바인딩 통과.
- 변경된 브라우저·Node·Worker JavaScript 구문 검사와 `git diff --check`가 통과했다.
