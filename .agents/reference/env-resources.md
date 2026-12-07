# 가용 인프라 및 검증된 개발·배포 패턴 (참고 자원)

이 문서는 새 프로젝트 초기 세팅(`/init-team`) 시 대표(Gemini)가 참고하는 **가용 자원 목록**이다.
- **채택 원칙:** 강제 사항은 아니나, 새 앱의 요구사항에 **큰 기술적 제약이 없다면 아래 검증된 자원과 패턴을 우선 채택**한다.
- **비채택 시:** 요구사항과 충돌하는 부분(예: 32비트 PHP 환경에서의 WebSocket 제약 등)을 구체적으로 설명하고 대안을 제안한다.
- **채택 시:** 아래 명시된 **기존 구현 방식 및 주의사항**을 해당 프로젝트의 `ceo-rules.md`와 `CLAUDE.md`의 `1. 프로젝트별 설정`에 반드시 반영한다.

---

## 1. 운영 서버: Synology DS214play NAS (Web Station)
- **사양 및 스택:** DSM 7.1.1, 32비트(`i686`), Apache HTTP Server 2.4 + PHP 7.4/8.0 + `pdo_sqlite`
- **적합한 경우:** 외부 클라우드 비용 없이 개인 NAS에서 가볍게 상시 운영하는 웹 앱 (REST/폴링 기반 CRUD, 소규모 동시 접속)
- **검토 필요(제약):** 32비트 환경 특성상 무거운 런타임·Docker 스택이나 상시 연결형 WebSocket 서버가 필요한 경우 대안(SSE/폴링 또는 별도 런타임) 검토 필요
- **기존 구현 방식 및 주의사항 (채택 시 규칙에 반영):**
  - API 엔드포인트: `public/api/index.php`, URL 재작성 없이 `index.php?action=...` 쿼리 방식 라우팅 사용
  - 32비트 PHP / `PDO_SQLite` 호환성:
    - 시각은 ISO 8601 문자열로 저장
    - `PDO_SQLite`가 숫자를 문자열로 반환할 수 있으므로 `(int)`로 명시적 형변환
    - 쓰기 작업은 `BEGIN IMMEDIATE` 트랜잭션으로 처리
    - PHP 7.4 호환 유지 (PHP 8 전용 문법·함수 사용 금지)
  - DB 스키마 변경: 기존 데이터 보존을 위해 `PRAGMA table_info`로 컬럼 존재 확인 후 추가하고 트랜잭션 내부에서 재확인

## 2. 로컬 개발 환경: Windows + Node.js 22.13+ (PHP 미설치 대응)
- **구성:** 프론트엔드(React + TypeScript + Vite + Tailwind CSS) + 로컬 API 서버(`dev-server.mjs`, Node 내장 `node:sqlite` 사용)
- **기존 구현 방식 및 주의사항 (채택 시 규칙에 반영):**
  - 로컬 Windows에 PHP를 설치하지 않고 `npm run dev`로 API 개발 서버(예: 포트 3001)와 Vite를 동시 실행
  - `npm run build`로 타입 검사 후 `dist/` 생성
  - **API 계약 동기화 필수:** `public/api/index.php`(운영)와 `dev-server.mjs`(로컬)는 한쪽을 수정하면 다른 쪽도 반드시 동일하게 동기화

## 3. 자동 빌드 및 NAS 배포 파이프라인 (GitHub Actions + `deploy` 브랜치)
- **배포 경로 예시:** `/volume1/web/<앱이름>`
- **기존 구현 방식 및 주의사항 (채택 시 규칙에 반영):**
  - `main` 브랜치 push 시 `.github/workflows/deploy.yml`이 자동 빌드해 `dist/` 결과물을 `deploy` 브랜치에 반영
  - NAS는 `--separate-git-dir`로 Git 저장소를 웹 폴더 밖에 분리해 두고 `deploy` 브랜치를 추적하며 `git pull`로 갱신
  - **금지 사항:** DB, 시크릿 설정 파일(`secret.php`, `webhook.php` 등), 업로드 파일(`api/data/uploads/` 등)이 삭제되므로 NAS에서 `git clean -x` 절대 실행 금지

## 4. Mac(`192.168.0.100`) 자동 처리 및 웹훅 환경 (공통 피드백 시스템용)
- **사전 구축 상태:** Node.js, `agy`(Antigravity CLI), `claude`(Claude Code CLI), GitHub SSH, NAS SSH 설치 및 인증 완료.
- **앱 웹훅 포트 (Mac에서 열림, 충돌 방지):** 개선 요청 웹훅 서버는 NAS가 아니라 **Mac**에서 `launchd`로 실행된다. 이 표가 앱 웹훅 포트 할당의 정본이다(템플릿 저장소에서 관리, 사용 전 `git pull`).

  | 포트 | 앱 | `launchd` 라벨 |
  |---|---|---|
  | `8787` | `get-together` | `com.get-together.auto-improve-webhook` |
  | `8788` | `bestbefore` | `com.bestbefore.auto-improve-webhook` |

  - 새 프로젝트는 `/init-team`에서 위 표와 겹치지 않는 다음 포트(`8789`, `8790`...)와 고유 `launchd` 라벨(`com.<앱이름>.auto-improve-webhook`)을 할당받고, 할당 후 이 표에 한 줄을 추가해 템플릿 저장소에 커밋·푸시한다.
  - 앱이 아닌 Mac 서비스가 쓰는 포트(할당 금지, 표에 넣지 않음): `8384`·`22000`(Syncthing), `8799`(로컬 서비스).
- **알림 수신 이메일:** `exile8084@me.com` (Gmail SMTP `smtp.gmail.com:465`, Node 내장 `node:tls` 사용)
- **주의사항 (채택 시 규칙에 반영):**
  - Mac 저장소(`~/Documents/GitHub/<앱이름>`)에서 `auto-improve`가 매 실행 시 자동으로 `git pull`을 수행함
  - 외부에서 수동 `git pull`이 필요할 때는 반드시 `.dev-data/auto-improve.lock` 파일이 없는지(실행 중이 아닌지) 확인 후 실행

## 5. 선택적 프론트엔드·API 컨벤션
- **Gemini API 기본 모델:** 별도 요청이 없는 한 Gemini API 연동 시 기본 모델은 `gemini-3.5-flash` 사용
- **화면 문구 단일 출처:** UI 문구가 많아질 경우 `src/phrases.ts`(`PHRASES`)로 일원화하고, 사용자가 직접 수정한 문구는 덮어쓰지 않고 유지
- **모바일 대응:** 360px~375px 폭에서 가로 넘침 방지