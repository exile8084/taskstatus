# 공통 기능 사양: 개선 요청 · 오류 신고 자동 처리 시스템

모든 앱에 기본 탑재하는 **개선 요청 · 오류 신고 자동 처리 시스템(즉시 웹훅 + 2시간 백업 스케줄 + Mac 자동 수정/배포 + 이메일 알림)**의 표준 사양이다.
구현 시 반드시 현재 프로젝트의 기술 스택, DB, 인증, 배포 구조(`ceo-rules.md` / `CLAUDE.md` 1번 섹션)에 맞춰 적용한다.

## 1. DB 및 백엔드 API
- **`feedbacks` 테이블(또는 컬렉션) 생성:**
  - `id`, `title` (빈 문자열 허용), `content`, `status` (`open`, `reviewing`, `in_progress`, `done`, `needs_review`, `rejected`), `ai_note`, `commit_sha`, `created_by`, `created_by_name`, `created_at`, `updated_at`
- **API 엔드포인트:**
  1. **목록 조회:** 전체 개선 요청 목록 반환(최신순 `id DESC`).
  2. **등록 (`title` 선택, `content` 필수):**
     - `title`이 비어 있고 서버에 AI(Gemini 등) API 키가 설정돼 있으면, 등록 시점에 10초 이내 타임아웃으로 짧은 한국어 제목을 자동 생성해 저장(실패 시 빈 문자열로 저장해 등록은 성공시킴, Gemini API 사용 시 기본 모델은 `gemini-3.5-flash`).
     - 저장 직후 설정된 웹훅 URL(`webhook.php` 등 배포 시 보호되는 별도 설정 파일 또는 환경 변수)로 `POST /trigger` (`X-Webhook-Token` 헤더, 타임아웃 1.5초, 실패해도 무시) 비차단 호출.
  3. **삭제:** 작성자 본인 또는 관리자만 삭제 가능. 단, 관리자가 아닌 일반 사용자는 `in_progress` 또는 `done` 상태의 요청을 삭제할 수 없음(`403` 반환).
  4. **상태 변경 (관리자 전용):** `open`, `done`, `needs_review`, `rejected` 변경 및 `ai_note`·`commit_sha` 갱신. `open`으로 재변경 시에도 웹훅 발송.
  5. **세션/초기 정보:** 관리자로 로그인 시 `needsReviewCount`(`status = 'needs_review'` 건수) 함께 반환.

## 2. 프론트엔드 UI
- **헤더:**
  - 메인페이지 헤더에 망치 아이콘(개선 요청) 버튼 배치. 관리자일 때 `needsReviewCount > 0`이면 버튼 우측 상단에 숫자 배지 표시(`9+` 처리).
- **개선 요청 모달:**
  - 제목은 선택 입력(필수 표시 `*` 없음, 비우면 AI가 제목 생성), 내용만 필수.
  - 상태 배지: `접수됨(open)`, `판단 중(reviewing, 회전 아이콘)`, `처리 중(in_progress, 회전 아이콘)`, `반영 완료(done)`, `검토 필요(needs_review)`, `보류(rejected)`.
  - `open` / `reviewing` / `in_progress` 항목이 있을 때만 **5초마다 백그라운드 폴링**(로딩 스피너 없이 조용히 갱신, 탭 비활성 시 중단, 복귀 시 즉시 갱신).
  - 관리자만 각 카드에 `#번호` 표시 및 하단 `상태 변경` 버튼 표시. 일반 사용자는 `in_progress`·`done` 카드에서 삭제 버튼 숨김.
- **모달별 오류 신고 / 개선 요청 버튼 (망치 아이콘):**
  - 주요 모달(작성, 상세, 설정, 멤버 등) 헤더에 망치 아이콘 버튼 추가.
  - 클릭 시 전용 신고 모달이 열리고, 상단에서 `오류 신고` / `개선 요청` 유형을 선택(기본 `오류 신고`)해 현재 모달 이름 맥락(`[오류 신고 - 모달명]`, `[개선 요청 - 모달명]`)과 함께 개선 요청 목록에 자동 등록.
  - **지속 규칙:** 시스템 구축 이후 새로 추가되는 모든 주요 모달에도 동일한 망치 아이콘 버튼을 포함한다.

## 3. Mac(`192.168.0.100`) 자동 처리 및 웹훅 구성
- **환경 및 포트 분리:**
  - Mac에는 Node.js, `agy`(Antigravity CLI), `claude`(Claude Code CLI), GitHub SSH, NAS SSH가 이미 설치·인증되어 있음.
  - 기존 앱이 `8787` 포트를 사용 중이므로, 이 프로젝트는 `/init-team`에서 할당받은 **겹치지 않는 전용 포트(예: `8788`)와 고유 `launchd` 라벨**을 사용.
- **웹훅 서버 (`auto-improve-webhook`):**
  - `GET /health` (`{ ok, running, pending }`) 및 `POST /trigger` (`X-Webhook-Token` 타이밍 안전 검증 후 `202` 즉시 응답).
  - 이미 자동 처리가 실행 중이면 중복 실행하지 않고 `pending` 표시 후, 현재 실행 종료 시 1회 재실행.
- **자동 처리 스크립트 (`auto-improve`):**
  - 중복 실행 방지 lock 파일(`.dev-data/auto-improve.lock`) 사용, `open` 요청을 `id ASC` 순으로 1건씩 순차 처리.
  - **2단계 상태 전환:**
    1. 요청을 잡자마자 DB 상태를 `reviewing`(`판단 중`)으로 변경.
    2. `agy`로 위험도 판별 및 계획 수립(빈 제목이면 `generatedTitle` 생성해 DB 갱신).
       - **자동 반영(`safe`):** 일반 UI·편의 개선 및 일반 기능 추가(무손실 DB 변경·API 확장 포함).
       - **검토 필요(`needs_review`):** 기존 기능 삭제, 개인정보·보안·인증·권한 변경, 파괴적 DB 변경, 인프라/패키지 변경, 모호한 요청.
    3. `safe` 통과 시 상태를 `in_progress`(`처리 중`)로 변경한 뒤 `claude -p`로 수정.
    4. 허용 범위·API 동기화·문법 검사·빌드 통과 시 커밋·푸시·운영 배포 후 `done` 처리(실패 시 작업 트리 롤백 후 `needs_review`).
- **작업일지 표시 (필수):** 자동 처리 스크립트가 `agy -p`·`claude -p`에 보내는 모든 프롬프트는 맨 앞에 `[auto-improve #<요청 id>]`를 붙인다(예: `[auto-improve #12] 다음 개선 요청의 위험도를 판별하라 ...`). 작업일지가 자동 실행 세션을 어느 개선 요청의 처리인지 구분해 적는 데 쓴다. 상태 확인용 호출(예: `Reply with exactly: OK`)에는 붙이지 않는다.
- **이메일 알림:**
  - `needs_review` 발생 시 Gmail SMTP(`smtp.gmail.com:465`, Node 내장 `node:tls` 사용, `Date`·`Message-ID` 헤더 포함)로 `exile8084@me.com`에 `[상세 오류 / 로그]` 섹션을 포함한 알림 메일 발송.
- **스케줄링:**
  - Mac `launchd` LaunchAgent로 웹훅 서버 상시 실행(`KeepAlive`) + 백업용 2시간(`7200초`) 주기 실행 함께 등록.