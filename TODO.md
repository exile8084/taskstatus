# TODO

- [ ] NAS 배포 전후 확인: PHP 7.4(32비트) 환경에서 `php -l public/api/index.php`·PBKDF2 벡터·주요 API(`project_detail`, `is_secret`, 팀장 판정, `feedbacks` 4종) 실행, `/taskstatus/.git/` 및 `api/data/taskstatus.sqlite` 웹 접근 차단(`.htaccess`), `api/data/` 쓰기 권한, HTTPS 적용(PWA/SW 등록), `api/webhook.php`(필요 시 `api/secret.php`) 배치 및 직접 접근 차단 확인
- [ ] Mac 자동 처리 설치 확인: `scripts/auto-improve/README.md` 절차에 따라 `.env` 작성·`plutil -lint`·`launchd` 등록(`8789` 웹훅 + 2시간 주기) 및 자동 배포 전 사람 승인/격리 정책 검토
- [ ] 첫 배포 확인: GitHub Actions `deploy.yml` 실행 로그·`deploy` 브랜치 fast-forward 갱신 확인
- [ ] 실기·브라우저 확인: 360/375px 모바일, 마우스·터치·키보드 드래그&드롭, 노드 이동·연결·줌(50% 배율 포함), 7초/5초 폴링, 비밀 프로젝트 수정 모달, 피드백 배지·모달 겹침 `Escape` 동작 확인
- [ ] 보안 보강: 초기 관리자 PIN(`0000`) 변경 안내/강제, 로그인 시도 횟수 제한, `public/api/.htaccess`로 `secret.php`·`webhook.php` 직접 접근 차단 추가
- [ ] 1~2차 및 피드백 후속 개선: 1차 경미 결함 6건·세션 관리, 2차 권고(`src/phrases.ts` 부서 삭제 문구에 프로젝트 포함, 비밀 프로젝트 타 부서 팀장 정책 검토, `project_detail` 단일 트랜잭션, 팀/사용자 삭제 시 `projects.updated_at` 갱신, SW 캐시 버전 자동화·이전 자산 정리, 노드 드래그 자동 스크롤·프로젝트 목록 폴링·선택 프로젝트 URL 유지, 50% 배율 카드 크기 정책 재검토·제3 카드 일반 우회), 피드백 후속(QA-4~9: `reviewing`/`in_progress` 복구·`<request>` 반복 제거·관리자 편집 덮어쓰기 방지·`needsReviewCount` 주기 갱신)
