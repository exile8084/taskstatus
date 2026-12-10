---
name: check-grade
description: 작업 단계 무결성을 확인한 뒤 부장의 블라인드 판정(.team/02_ASSESSMENT.md)을 대조하고 등급에 맞는 모델·체계로 실행한다. 사용자가 /check-grade 또는 /cg를 직접 입력했거나 /plan이 Feather로 판정한 경우에만 사용하며, "진행해" 같은 말로는 실행하지 않는다.
---

# 등급 대조 및 작업 실행

**실행 조건:** 사용자가 `/check-grade`(`/cg`)를 직접 입력했거나 `/plan`이 `Feather`로 판정해 이어온 경우에만 아래를 수행한다. 그 밖에는 `/check-grade` 입력을 안내하고 멈춘다.

1. **사전 상태 점검 (중복 실행 방지)**
   - `.team/01_PLAN.md`가 없으면 즉시 중단하고 "`/plan`을 먼저 실행해 주세요"라고 안내하라.
   - `.team/02_ASSESSMENT.md`가 없거나 `01_PLAN.md`보다 오래되었다면, `.agents/reference/grade-criteria.md`와 `01_PLAN.md`를 읽고 대표 판정을 하라. `Feather`면 부장 판정 없이 3단계의 `Feather`로 진행하고, 그 외 등급이면 `/plan` 4번의 블라인드 판정을 먼저 받아라.
   - `.team/03_REVIEW.md`가 이미 존재하고 그 수정 시각이 `02_ASSESSMENT.md`(`Feather`는 `01_PLAN.md`)보다 최신이라면(이미 구현·1차 검수가 완료된 상태), 재실행하지 말고 "`/final-review`로 최종 검수를 진행할 단계입니다. 처음부터 다시 구현할까요?"라고 확인받아라.

2. **블라인드 등급 대조 및 확정**
   - 만약 새 채팅 세션이라 현재 채팅창에 `[대표 내부 판정]` 기록이 없다면, **`.team/02_ASSESSMENT.md`를 읽기 전에 먼저 `.team/01_PLAN.md`만 읽고** 채팅창에 `[대표 내부 판정: Feather/Light/Medium/Heavy]`와 2줄 근거를 기록하라. 판정하기 전에 `.agents/reference/grade-criteria.md`를 읽는다.
   - 그다음 `.team/02_ASSESSMENT.md`를 읽어 대표 내부 판정과 대조하고 `ceo-rules.md` 규칙대로 등급을 확정하라.
   - 두 단계 이상 차이라면 즉시 중단하고 양측 근거를 3줄씩 요약해 사용자에게 보고하라.

3. **확정된 등급에 따른 실행**
   - 부장에게 지시할 때는 매번 `.team/prompt.md`에 지시문을 쓰고(머리말 `model:`로 모델 지정) `node .team/delegate.cjs`를 실행한다. 명령줄에 지시문을 직접 넣지 않는다(`ceo-rules.md`의 고정 명령 원칙).
   - **Feather:** `model: sonnet`으로 부장에게 `.agents/reference/grade-criteria.md`의 `Feather` 규칙대로 `.team/01_PLAN.md`를 단독 구현·검증하고 `.team/03_REVIEW.md`(커밋 초안 포함)를 작성하라고 지시한다. 부장이 `Medium` 이상으로 보인다며 멈추면, 대표가 다시 판정해 `/plan` 4번의 블라인드 판정부터 진행한다.
   - **Light:** `model: sonnet`으로 부장에게 `.team/02_TASKS.md` 작성, 구현, `qa` 검증, `.team/03_REVIEW.md`(커밋 초안 포함) 작성을 지시한다.
   - **Medium:** `model: sonnet`으로 부장에게 `.team/02_TASKS.md` 작성 후 팀별 서브 에이전트 병렬 실행, `qa` 검증, `.team/03_REVIEW.md`(커밋 초안 취합 포함) 작성을 지시한다.
   - **Heavy:**
     1) 구조·설계가 복잡하므로 `model: opus`로 부장에게 `.team/02_TASKS.md`(팀별 작업 명세, 수정 허용 경로, **병렬 실행할 구현 팀 목록**과 **후속 검증 팀(`qa`)** 구분 기재) 작성만 지시한다.
     2) 작성 완료 후 터미널에서 `.team/heavy-teams.txt`에 구현 팀을 한 줄에 하나씩(`팀:모델`) 쓰고 `node .team/run-heavy.cjs`를 실행해 구현 팀장 독립 세션만 병렬 가동한다. (모델 생략 시 기본 `sonnet`, 핵심 아키텍처·복잡 로직 팀만 `opus` 지정 예: `heavy-teams.txt`에 `backend:opus`, `frontend:sonnet` 두 줄. `qa` 팀은 절대 함께 넣지 않는다. 일부 팀만 실패한 경우 전체를 다시 돌리지 말고 실패 로그를 확인해 실패한 팀만 남기도록 `heavy-teams.txt`를 고쳐 같은 명령으로 재실행한다.)
     3) 모든 구현 팀이 완료되면 `model: sonnet`으로 부장에게 `qa` 팀 검증 및 `.team/03_REVIEW.md`(커밋 초안 취합 포함) 1차 통합 검수를 지시한다.

4. **최종 검수 전 정지**
   - 구현과 1차 검수(`.team/03_REVIEW.md`)가 끝나면 결과를 요약하고 `/final-review`를 안내한 뒤 멈춘다. 사용자가 `/final-review`를 입력하기 전에는 `PASS` 기록·커밋·푸시·배포를 하지 않는다. (`Feather`도 같다.)
