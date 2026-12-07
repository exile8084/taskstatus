---
name: init-team
description: 사전 환경 점검, Git/GitHub 초기화, 가용 자원·공통 피드백 시스템 설정 및 팀 구성(.claude/agents/)을 일괄 수행하고 완료 후 archive 폴더로 이동한다.
---

# 프로젝트 및 팀 초기 세팅

1. **원본 템플릿 보호 및 사전 환경 점검 (자동 실행)**
   - 현재 작업 폴더명이 `project-template`(대소문자 무관)이라면, 원본 템플릿을 덮어쓸 위험이 있으므로 즉시 중단하고 "원본 템플릿 폴더에서 직접 실행 중입니다. 새 프로젝트 폴더로 복사한 뒤 진행할지 확인해 주세요"라고 안내하라.
   - 템플릿은 Git 저장소(`project-template`)다. 복사한 폴더에 `.git`이 있고 `git remote get-url origin`이 `project-template` 저장소를 가리키면, 템플릿의 Git 기록까지 복사된 것이다. 사용자에게 알리고 확인받은 뒤 `.git` 폴더만 지워 새 프로젝트로 시작한다(다른 파일은 그대로).
   - 터미널에서 아래 명령어를 실행해 필수 도구를 확인하라.
     - `node -v` (22.13 미만이면 `node:sqlite` 사용 시 업그레이드 필요함을 메모)
     - `claude --version`
     - `git --version`
     - `gh --version` 및 `gh auth status` (GitHub 저장소 자동 생성 가능 여부 확인용, 미설치여도 중단하지 않음)
   - 필수 도구(`node`, `claude`, `git`) 중 하나라도 없으면 설치 방법을 안내하고 즉시 중단하라.
   - 템플릿 핵심 파일(`.team/hooks/check-reject-limit.cjs`, `.team/run-heavy.cjs`, `.team/delegate.cjs`, `.team/commit.cjs`, `.team/archive-cycle.cjs`, `.claude/settings.json`, `.gitignore`, `.agents/reference/auto-feedback-spec.md`, `.agents/skills/todo/SKILL.md`)이 정상 위치에 있는지 확인하고 누락이나 오타가 있으면 보고하라.

2. **Git 및 GitHub 연결 상태 확인 (자동 실행)**
   - `git rev-parse --is-inside-work-tree`로 Git 초기화 여부를 확인하라.
   - `git remote -v`로 원격 저장소(`origin`) 연결 여부를 확인하라.

3. **앱 분석 및 통합 제안 (사용자 승인 대기)**
   - 사용자가 설명한 앱의 목적·기능·요구사항과 `.agents/reference/env-resources.md`, `.agents/reference/auto-feedback-spec.md`를 분석한 뒤, 아래 5가지를 한 번에 정리해 승인을 요청하라. (승인 시 초기 커밋 및 `origin` 푸시까지 일괄 진행함을 함께 안내)
     1) **환경 점검 및 Git/GitHub 설정안:**
        - 도구 버전 및 템플릿 점검 결과 요약 (문제없으면 한 줄로 통과 표시).
        - Git 미초기화 시 `git init -b main` 실행 예정 안내.
        - `origin` 미연결 시 선택 요청 (`gh` 인증 완료 시 새 저장소 자동 생성 이름/`private|public`, 또는 기존 URL 입력 / 로컬 유지).
     2) **가용 자원 채택 제안:** `env-resources.md`의 자원 중 큰 문제가 없는 항목은 우선 채택하고, 충돌 항목은 제약 이유와 대안을 표로 제시.
     3) **공통 기능(개선 요청·오류 신고 자동 처리 시스템) 설정안:**
        - 포트 목록의 정본은 템플릿 저장소의 `env-resources.md`다. 먼저 템플릿 저장소(`Documents/GitHub/project-template`)에서 `git pull`을 실행해 최신 목록을 받고, 그 목록을 기준으로 한다(복사해 온 이 프로젝트의 사본은 낡았을 수 있다).
        - 기본 탑재(ON)를 전제로 제안하되, `env-resources.md`의 기존 포트를 피해 **할당할 Mac 웹훅 포트(예: `8788`)와 `launchd` 라벨(예: `com.<앱이름>.auto-improve`)**을 제안해 확인받는다. (사용자가 제외를 원하면 OFF 가능)
     4) **작업일지 등록안:**
        - **프로젝트 이름 확정:** 현재 폴더 이름 = 작업일지의 프로젝트 이름 = GitHub 저장소 이름으로 맞춘다. 작업일지는 `Documents/GitHub/` 아래 폴더 이름으로 프로젝트를 구분하고, 다른 위치의 복제본은 저장소 이름으로 찾는다. **시작한 뒤에는 이름을 바꾸지 않는다**(바꾸면 현황·일지가 두 갈래로 나뉜다). 이름을 바꿔야 하면 지금 바꾸도록 안내한다.
        - **분류 선택:** 작업일지 분류 파일 `AI/Log/_tools/categories.md`(Google Drive의 `AI` 폴더. 맥 `~/Google/AI`, 윈도우 `%USERPROFILE%\Google\AI`)의 분류 목록(예: 앱 개발, 물리교육, 작업 환경)을 보여 주고 어디에 넣을지 묻는다. 맞는 분류가 없으면 새 분류 이름을 받는다.
     5) **팀 편성 제안:** `.claude/agents/`의 기본 팀 중 유지·추가·통합·제거할 팀과 역할, 예상 담당 경로를 표로 제시. (팀 수는 2~5개 선 유지)

4. **승인 후 일괄 구성 (대표 직접 실행)**
   - 사용자의 확인을 받은 뒤 추가 질문 없이 아래 작업을 순서대로 자율 수행하라.
     - Git 미초기화 상태라면 `git init -b main` 실행.
     - GitHub 연결 선택 시 `gh repo create` 또는 `git remote add origin` 실행.
     - `.agents/rules/ceo-rules.md`와 `CLAUDE.md`의 `1. 프로젝트별 설정`에 확정된 환경·스택·검증 명령어와 함께 **채택된 자원의 기존 운영 방식 및 주의사항**을 이식한다. (채택하지 않은 자원 내용은 넣지 않음)
     - 확정된 기술 스택의 빌드·테스트 명령어가 `.claude/settings.json`의 `permissions.allow`에 없다면 함께 추가한다.
     - 공통 피드백 시스템을 탑재하는 경우 아래 사항을 함께 반영한다:
       - `ceo-rules.md` 및 `CLAUDE.md`에 할당된 Mac 웹훅 포트, `launchd` 라벨, `.dev-data/auto-improve.lock` 확인 규칙 기록.
       - `CLAUDE.md` 및 `.claude/agents/frontend.md`에 **"메인페이지 헤더와 새로 추가하는 모든 주요 모달 헤더에는 오류 신고/개선 요청 망치 아이콘 버튼을 포함한다"**는 지속 컨벤션 추가.
       - `TODO.md`에 `- [ ] 개선 요청 · 오류 신고 자동 처리 시스템 구축 (앱 기본 DB·인증·레이아웃 완성 후 /setup-feedback 실행)` 추가.
     - 공통 피드백 시스템을 **제외(OFF)**하기로 한 경우 `.agents/skills/setup-feedback/`도 `.agents/archive/setup-feedback/`으로 이동한다.
     - 확정된 팀 구성에 맞춰 `.claude/agents/`의 팀 파일들을 생성·수정·삭제한다.
     - 작업일지 분류 파일 `AI/Log/_tools/categories.md`의 선택한 분류 아래에 `- <프로젝트 이름>` 한 줄을 추가한다(새 분류면 `## <분류>` 제목을 `## 미분류` 바로 위에 만든다). 다른 줄은 고치지 않는다. 이 파일은 Git 저장소 밖(Drive)이므로 커밋하지 않는다.
     - `TODO.md`가 없으면 생성한다.

5. **스킬 아카이브, 초기 커밋 및 푸시**
   - 재실행 방지를 위해 `.agents/archive/` 폴더를 생성(미존재 시)하고 `.agents/skills/init-team/`을 `.agents/archive/init-team/`으로 이동하라.
   - `ceo-rules.md`의 Git 커밋 규칙에 따라 초기 세팅을 커밋하고, `origin`이 연결되어 있다면 `git push -u origin main`까지 자동으로 실행한다.
   - 재구성된 환경·할당 포트·팀 구성·핵심 제약 요약을 간결하게 보고하라.
   - 공통 피드백 시스템용 Mac 웹훅 포트를 새로 할당했다면, 다음 프로젝트와의 포트 충돌을 막기 위해 **템플릿 저장소**(`Documents/GitHub/project-template`)의 `.agents/reference/env-resources.md` 포트 목록에 포트·앱 이름·`launchd` 라벨을 한 줄 추가하고, 템플릿 저장소에서 커밋·푸시한다(템플릿 폴더의 `.team/commit-msg.txt`·`.team/commit-files.txt`를 쓰고 그 폴더에서 `node .team/commit.cjs --push`). 다른 PC는 다음 `git pull`로 같은 목록을 받는다.
