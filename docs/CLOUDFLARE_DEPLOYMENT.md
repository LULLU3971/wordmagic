# GitHub에서 Cloudflare로 자동 배포

이 프로젝트는 GitHub에 push한 소스를 Cloudflare Workers Builds가 직접 가져와 배포한다. 별도 GitHub Actions, API 토큰 secret, Docker는 필요하지 않다.

온라인 구성은 다음과 같다.

```text
GitHub main push
  → Cloudflare Workers Builds
  → 정적 웹 파일 + Worker
  → 대기실 목록용 LobbyDirectory Durable Object
  → 경기별 DuelRoom Durable Object
  → 인터넷 WebSocket 1대1 대전
```

정적 파일만 올리는 Pages 프로젝트가 아니라 **Worker 프로젝트로 저장소를 가져와야** 한다. 현재 게임은 실시간 방 상태와 서버 권한 경기 루프가 필요하기 때문이다.

## 1. GitHub에 올리기

GitHub에서 빈 저장소를 만든 뒤 프로젝트 폴더에서 연결한다.

```powershell
git remote add origin https://github.com/<사용자>/<저장소>.git
git branch -M main
git push -u origin main
```

이미 `origin`이 있다면 새로 추가하지 말고 `git remote -v`로 주소를 확인한다.

## 2. Cloudflare에 저장소 연결하기

1. Cloudflare 대시보드에서 **Workers & Pages**로 이동한다.
2. **Create application**을 누른다.
3. **Import a repository**를 선택한다.
4. GitHub 계정을 연결하고 방금 올린 저장소를 선택한다.
5. Worker 이름을 `typing-magic-duel`로 설정한다. 이 이름은 `wrangler.jsonc`의 `name`과 같아야 한다.
6. 프로덕션 브랜치는 `main`을 선택한다.
7. 아래 빌드 설정을 입력하고 **Save and Deploy**를 누른다.

```text
Build command:   npm run build
Deploy command:  npx wrangler deploy
Root directory:  /
```

Cloudflare가 빌드용 API 토큰을 자동 생성하므로 GitHub 저장소에 `CLOUDFLARE_API_TOKEN`이나 Account ID를 추가할 필요가 없다. 이후 `main`에 push할 때마다 자동으로 다시 배포된다.

`wrangler.jsonc`에는 무료 플랜 배포에 사용하는 SQLite Durable Object 두 개가 등록되어 있다. `ROOMS`는 `DuelRoom`, `LOBBIES`는 `LobbyDirectory`에 연결되며, 마이그레이션 태그 `v1`과 `v2`가 두 클래스를 순서대로 생성한다.

## 3. 온라인 확인

현재 배포 주소인 `https://typing-magic-duel.psh080618psh.workers.dev`를 연다.

1. 첫 번째 기기에서 이름과 대기실 제목을 입력해 대기실을 만든다. 필요하면 비밀번호를 설정한다.
2. 다른 네트워크의 두 번째 기기에서 같은 주소를 열고 목록에서 해당 대기실을 선택한다. 잠긴 대기실이면 비밀번호를 입력한다.
3. 양쪽에서 주문과 서로 다른 로브를 선택하고 준비한다.
4. 3초 뒤 180초 경기가 시작되고 양쪽 위치·체력·주문이 동기화되는지 확인한다.
5. 경기 종료 결과가 표시된 뒤 5초 후 같은 대기실로 돌아오는지, 장비를 다시 고르지 않고 준비해 재경기할 수 있는지 확인한다.
6. 경기 중 주문이나 명상을 시작한 뒤 `Esc`를 눌러 영창이 취소되는지 확인한다.

`/api/health`가 다음 형태로 응답하면 Worker가 정상 실행 중이다.

```json
{"ok":true,"service":"typing-magic-duel","runtime":"cloudflare-workers"}
```

## 로컬 검증이 필요할 때

GitHub에 올리기 전 선택적으로 실행할 수 있다.

```powershell
npm ci
npm test
npm run check:cloudflare
```

`게임 실행.bat`은 기존 로컬 Socket.IO 개발 서버용이며 Cloudflare 배포에는 사용되지 않는다.

## 문제 해결

- 빌드에서 Worker 이름 오류가 나면 Cloudflare 프로젝트 이름과 `wrangler.jsonc`의 `name`이 모두 `typing-magic-duel`인지 확인한다.
- `/shared/...`가 404라면 Build command가 `npm run build`인지 확인한다. 이 명령이 `public/`과 `shared/`를 `dist/`로 모은다.
- 저장소를 잘못 연결했다면 Worker의 **Settings → Builds**에서 연결을 해제한 뒤 다시 연결한다.
- 이전 버전으로 되돌리려면 Cloudflare의 **Deployments**에서 정상 버전을 선택해 롤백한다.

공식 참고: [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/), [Build 설정](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/)
