---
name: setup-feedback
description: 공통 기능(개선 요청·오류 신고 자동 처리 시스템)을 현재 프로젝트 스택에 맞춰 기획·구축하고 완료 후 archive 폴더로 이동한다.
---

# 개선 요청 · 오류 신고 자동 처리 시스템 구축

1. **선행 조건 및 이전 작업 상태 점검**
   - `.agents/reference/auto-feedback-spec.md`, `.agents/rules/ceo-rules.md`의 `1. 프로젝트별 설정`(할당된 Mac 웹훅 포트 및 `launchd` 라벨), 그리고 현재 프로젝트의 DB·인증·API·배포 구조를 파악하라.
   - 선행 조건(기본 DB 연결, 로그인 및 관리자 판별 로직, 헤더 레이아웃)이 아직 없다면 먼저 선행 작업이 필요함을 알리고 중단하라.
   - `.team/01_PLAN.md`가 남아 있는 경우 `.team/03_REVIEW.md`의 마지막 단독 줄 판정을 확인하라.
     - 이전 작업이 완료(`[CEO 최종 판정: PASS]`) 상태라면 터미널에서 `node .team/archive-cycle.cjs`를 실행해 이전 사이클 문서(`01_PLAN.md`, `02_*`, `03_REVIEW.md`, `reports/`, `logs/`, `prompts/`)를 `.team/archive/<시각>/`로 옮긴다.
     - 미완료 작업이 남아 있다면 사용자에게 기존 작업을 먼저 마무리할지, 폐기 후 진행할지 확인받은 뒤 진행한다.

2. **기획서 작성 및 블라인드 판정 요청**
   - 사양서와 현재 프로젝트 구조를 결합해 `.team/01_PLAN.md`를 작성하라. (작업 등급은 파일에 쓰지 말 것)
     - 문서 최상단에 `[스킬 출처: setup-feedback]`을 표기해 최종 승인 시 아카이브 이동 대상임을 명시한다.
     - DB 스키마(`feedbacks`) 및 백엔드 API 5종(로컬/운영 API 동기화 필요 시 명시)
     - 프론트엔드 **메인페이지 헤더의 망치 아이콘 버튼** 및 배지, 개선 요청 모달(5초 조건부 폴링), 기존 주요 모달 헤더의 망치 아이콘 버튼
     - Mac(`192.168.0.100`) 웹훅 서버(할당 포트), `auto-improve` 스크립트, Gmail SMTP 알림, `launchd` 설정 파일(`.plist`) 및 스크립트 직접 생성 (실제 Mac 호스트 실행 등 환경상 직접 수행이 불가한 최소 단계만 안내)
     - 최종 완료 기준(DoD) 및 필수 검증 명령어
   - 채팅창에 `[대표 내부 판정: Heavy]`(또는 현재 구조 기준 등급)와 2줄 근거를 기록하라.
   - 부장의 블라인드 판정을 받아라. `.team/prompt.md`에 아래 내용을 쓰고 `node .team/delegate.cjs`를 실행한다.
     ```
     ---
     model: opus
     ---
     CLAUDE.md를 읽고 .team/01_PLAN.md와 현재 코드를 분석해 .team/02_ASSESSMENT.md를 작성하라.
     ```

3. **구현·검증 및 자동 아카이브**
   - `/check-grade` → `/final-review` 순서로 구현과 검증을 진행한다.
   - `/final-review`에서 최종 승인(`PASS`)이 확정되면 `final-review` 스킬 4번 절차에 따라 `TODO.md` 항목 삭제 및 `.agents/skills/setup-feedback/`의 `.agents/archive/setup-feedback/` 이동까지 함께 커밋된다.
