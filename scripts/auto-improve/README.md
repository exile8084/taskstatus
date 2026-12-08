# 개선 요청 자동 처리 설치 안내

대상: Mac `192.168.0.100`, 저장소 `~/Documents/GitHub/taskstatus`.

```
NAS(feedback_create) ──POST /trigger──▶ Mac 웹훅(8789) ──▶ auto-improve.mjs
                                        launchd 2시간 주기 ──┘
auto-improve: open 요청 → agy 판별 → claude 수정 → 검증 → push → deploy 대기 → NAS git pull
```

## 주의

- **자동 처리용 저장소에서는 직접 작업하지 않는다.** 실패 시 `git reset --hard` + `git clean -fd` 로 되돌린다. 처리 중에 만든 커밋 전 변경은 사라진다.
- **수동 `git pull` 전에 `.dev-data/auto-improve.lock` 이 없는지 확인한다.**
- 로컬 `main` 이 `origin/main` 과 다르면(push 하지 않은 커밋 등) 처리하지 않고 중단한다. 로컬 커밋은 지우지 않으며, 알림 메일 없이 로그만 남긴다.
- 롤백이 실패하면 해당 요청을 `검토 필요`로 바꾸고 메일을 보낸 뒤 전체 실행을 중단한다. 저장소를 직접 정리해야 다시 처리된다.
- `git clean -x` 는 Mac·NAS 어디에서도 사용하지 않는다(`.env`, DB, 시크릿 설정이 삭제된다).
- **공유 토큰·Gmail 앱 비밀번호가 `.env` 에 평문으로 저장된다.** `chmod 600` 을 적용한다.
- **`AUTO_IMPROVE_WEBHOOK_TOKEN` 은 비밀 값이다.** 아래 "NAS API 인증"의 권한 범위를 확인하고, 노출이 의심되면 즉시 교체한다.
- `NAS_API_URL` 이 `http://` 이면 토큰이 평문으로 전송된다. 내부망 주소를 쓰고, 외부망을 거친다면 `https://` 를 사용한다.
- **요청 내용은 AI 에게 전달되고, 수정된 코드는 Mac 에서 빌드·테스트로 실행된 뒤 운영에 배포된다.** 로그인 사용자를 신뢰할 수 있는 범위에서만 운영한다. `claude` 권한을 넓히는 플래그(`--dangerously-skip-permissions` 등)는 권장하지 않는다.
- 웹훅은 평문 HTTP 다. 8789 포트는 내부망에서만 열고 공유기에서 외부로 포워딩하지 않는다.

## 1. 준비

- Node.js 22.13+, `git`, `agy`, `claude`, `npm`, (선택) `php`
- GitHub SSH 인증, NAS SSH 키 인증(비밀번호 입력 없이 접속되어야 한다)
- 저장소는 전체 클론(`--single-branch` 아님), `main` 체크아웃, `git config user.name/email` 설정

```sh
cd ~/Documents/GitHub/taskstatus
npm ci
npm run build && npm test
ssh <NAS_SSH_HOST> "cd /volume1/web/taskstatus && git pull origin deploy"
```

`package-lock.json` 이 바뀐 변경을 받은 뒤에는 `npm ci` 를 다시 실행한다(자동으로 하지 않는다).

## 2. `.env` 작성

```sh
cp scripts/auto-improve/.env.example scripts/auto-improve/.env
chmod 600 scripts/auto-improve/.env
```

| 항목 | 필수 | 설명 |
|---|---|---|
| `NAS_API_URL` | 예 | `http://<NAS>/taskstatus/api/index.php`. 리다이렉트 없는 최종 주소(리다이렉트되면 `fetch failed` 로 중단) |
| `NAS_SSH_HOST` | 예 | NAS SSH 대상 |
| `NAS_DEPLOY_PATH` | 아니오 | 기본 `/volume1/web/taskstatus` |
| `AUTO_IMPROVE_WEBHOOK_TOKEN` | 예 | 웹훅 수신과 NAS API 인증 공용. NAS `webhook.php` 의 `token` 과 같은 값. 비어 있으면 자동 처리가 중단되고 모든 `/trigger` 를 거부 |
| `AUTO_IMPROVE_PORT` | 아니오 | 기본 `8789` (launchd 에서는 plist 값이 우선) |
| `SMTP_USER`, `SMTP_PASS` | 메일 | Gmail 주소와 앱 비밀번호. 없으면 로그만 남김 |
| `NOTIFY_TO` | 아니오 | 기본 `exile8084@me.com` |
| `AGY_CMD`, `CLAUDE_CMD`, `CLAUDE_ARGS` | 아니오 | 기본 `agy`, `claude`, `--permission-mode acceptEdits` |
| `DEPLOY_WAIT_TIMEOUT_SEC` | 아니오 | 기본 `900` |

프로세스 환경 변수가 있으면 `.env` 보다 우선한다.

이전 설정의 `NAS_ADMIN_NAME`, `NAS_ADMIN_PIN` 은 더 이상 쓰지 않으므로 `.env` 에서 삭제한다.

### NAS API 인증

관리자 로그인 없이 `X-Webhook-Token: <AUTO_IMPROVE_WEBHOOK_TOKEN>` 헤더로 인증한다.

- 허용 범위: `feedbacks`(개선 요청 전체 조회, 작성자 이름·본문 포함), `feedback_update_status`(상태·제목·처리 메모·커밋 SHA 변경). 다른 API 는 이 토큰으로 인증되지 않는다.
- 토큰은 Mac `.env` 와 NAS `api/webhook.php` 에만 두고 저장소·로그·메신저에 남기지 않는다. 영문·숫자·기호(ASCII)만 사용한다.
- 교체: 새 값을 만들어 NAS `webhook.php` 와 Mac `.env` 를 함께 바꾸고 웹훅 서비스를 재시작한다(4번 참고).

### Gmail 앱 비밀번호

1. Google 계정 → 보안 → 2단계 인증을 켠다.
2. <https://myaccount.google.com/apppasswords> 에서 앱 비밀번호를 만든다.
3. 표시된 16자리를 공백 없이 `SMTP_PASS` 에 넣는다.

## 3. NAS 설정 파일 (수동 배치)

배포 폴더에 직접 만든다. 저장소에는 커밋하지 않는다.

```sh
cd /volume1/web/taskstatus/api
cp webhook.example.php webhook.php
cp secret.example.php secret.php    # AI 제목 생성을 쓸 때만
```

- `webhook.php`: `'url' => 'http://192.168.0.100:8789/trigger'`, `'token' => '<.env 의 AUTO_IMPROVE_WEBHOOK_TOKEN 과 같은 값>'`
- `secret.php`: `'gemini_api_key' => '<키>'`
- 웹 서버 계정이 읽을 수 있는 권한이어야 한다. 다른 계정은 읽지 못하게 제한한다(예: 그룹을 웹 서버 그룹 `http` 로 두고 `chmod 640`).
- `webhook.php` 의 `token` 과 환경 변수가 모두 비어 있으면 토큰 인증이 동작하지 않아 자동 처리가 HTTP 401 로 실패한다.

## 4. launchd 설치

```sh
cd ~/Documents/GitHub/taskstatus
mkdir -p .dev-data ~/Library/LaunchAgents
for name in webhook periodic; do
  label=com.taskstatus.auto-improve-$name
  sed -e "s|__REPO_DIR__|$PWD|g" -e "s|__NODE_BIN__|$(command -v node)|g" -e "s|__HOME__|$HOME|g" \
    scripts/auto-improve/launchd/$label.plist > ~/Library/LaunchAgents/$label.plist
  plutil -lint ~/Library/LaunchAgents/$label.plist
  launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/$label.plist
done
```

`agy`·`claude` 가 위 plist 의 `PATH` 밖에 있으면 `.env` 의 `AGY_CMD`·`CLAUDE_CMD` 에 절대 경로를 적는다.

확인:

```sh
curl http://127.0.0.1:8789/health
launchctl print gui/$(id -u)/com.taskstatus.auto-improve-webhook
```

해제:

```sh
launchctl bootout gui/$(id -u)/com.taskstatus.auto-improve-webhook
launchctl bootout gui/$(id -u)/com.taskstatus.auto-improve-periodic
rm ~/Library/LaunchAgents/com.taskstatus.auto-improve-*.plist
```

웹훅 코드나 `.env` 를 바꾼 뒤에는 `launchctl kickstart -k gui/$(id -u)/com.taskstatus.auto-improve-webhook` 로 재시작한다.

## 5. 로그와 문제 해결

- 요청별 로그: `.dev-data/auto-improve-logs/<날짜>-<id>.log`
- 서비스 로그: `.dev-data/auto-improve-*.log`
- 수동 실행: `node scripts/auto-improve/auto-improve.mjs`
- `NAS API ... 실패 (HTTP 401)`: `.env` 와 NAS `webhook.php` 의 토큰이 같은지, NAS 토큰이 비어 있지 않은지, NAS 에 최신 `deploy` 가 반영되었는지 확인한다. 재시도하지 않으며, 요청 처리 시작 전에 실패하면 알림 메일 없이 로그만 남긴다.
- "작업 트리가 깨끗하지 않아 중단": `git status` 로 확인해 직접 정리한다.
- `판단 중`·`처리 중` 에 멈춘 요청: 앱에서 관리자가 `접수됨` 으로 되돌리면 다시 처리한다.
- 배포 대기 시간 초과: GitHub Actions 의 `deploy` 실행 결과를 확인한 뒤 NAS 에서 `git pull origin deploy` 를 실행한다.
