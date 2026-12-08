# TODO

- [ ] NAS 배포 전후 확인: PHP 7.4(32비트) 환경에서 `php -l public/api/index.php`·PBKDF2 벡터·주요 API(`project_detail`, `is_secret`, 팀장 판정) 실행, `/taskstatus/.git/` 및 `api/data/taskstatus.sqlite` 웹 접근 차단(`.htaccess`), `api/data/` 쓰기 권한, HTTPS 적용(PWA/SW 등록) 확인
- [ ] 첫 배포 확인: GitHub Actions `deploy.yml` 실행 로그·`deploy` 브랜치 fast-forward 갱신 확인
- [ ] 실기·브라우저 확인: 360/375px 모바일, 마우스·터치·키보드 드래그&드롭, 노드 이동·연결·줌(50% 배율 포함), 7초 폴링, 비밀 프로젝트 수정 모달 동작 확인
- [ ] 보안 보강: 초기 관리자 PIN(`0000`) 변경 안내/강제 및 로그인 시도 횟수 제한 추가
- [ ] 1~2차 후속 개선: 1차 경미 결함 6건·세션 관리, 2차 권고(`src/phrases.ts` 부서 삭제 문구에 프로젝트 포함, 비밀 프로젝트 타 부서 팀장 정책 검토, `project_detail` 단일 트랜잭션, 팀/사용자 삭제 시 `projects.updated_at` 갱신, SW 캐시 버전 자동화·이전 자산 정리, 노드 드래그 자동 스크롤·프로젝트 목록 폴링·선택 프로젝트 URL 유지, 50% 배율 카드 크기 정책 재검토·제3 카드 일반 우회)
- [ ] 개선 요청 · 오류 신고 자동 처리 시스템 구축 (앱 기본 DB·인증·레이아웃 완성 후 /setup-feedback 실행)
