// .team/02_TASKS.md 3·4장 고정 계약에서 옮겨 적은 기대값. 구현 코드에서 가져오지 않는다.

/** 4.2 오류 코드 표: code => [HTTP, message] */
export const ERRORS = {
  invalid_json: [400, '요청 형식이 올바르지 않습니다.'],
  validation_error: [400, '입력값이 올바르지 않습니다.'],
  invalid_pin: [400, 'PIN은 4~6자리 숫자여야 합니다.'],
  wrong_current_pin: [400, '현재 PIN이 일치하지 않습니다.'],
  leader_not_member: [400, '팀장은 팀 구성원 중에서만 지정할 수 있습니다.'],
  unauthorized: [401, '로그인이 필요합니다.'],
  invalid_credentials: [401, '이름 또는 PIN이 올바르지 않습니다.'],
  forbidden: [403, '권한이 없습니다.'],
  unknown_action: [404, '알 수 없는 요청입니다.'],
  not_found: [404, '대상을 찾을 수 없습니다.'],
  project_not_found: [404, '프로젝트를 찾을 수 없습니다.'],
  method_not_allowed: [405, '허용되지 않는 요청 방식입니다.'],
  duplicate_name: [409, '같은 이름이 이미 있습니다.'],
  department_not_empty: [409, '소속 사용자·팀·프로젝트가 있어 삭제할 수 없습니다.'],
  edge_cycle: [409, '작업 흐름이 순환하도록 연결할 수 없습니다.'],
  last_admin: [409, '마지막 관리자는 삭제하거나 관리자 권한을 해제할 수 없습니다.'],
  cannot_delete_self: [409, '자기 자신은 삭제할 수 없습니다.'],
  server_error: [500, '서버 오류가 발생했습니다.'],
};

/** 4.4 action 표: action => [메서드, 권한] (public | login | admin | can_team_*) */
export const ACTIONS = {
  login_users: ['GET', 'public'],
  login: ['POST', 'public'],
  logout: ['POST', 'public'],
  me: ['GET', 'login'],
  change_pin: ['POST', 'login'],
  board: ['GET', 'login'],
  team_create: ['POST', 'can_team_create'],
  team_update: ['POST', 'can_team_edit'],
  team_delete: ['POST', 'can_team_delete'],
  team_member_add: ['POST', 'can_team_edit'],
  team_member_remove: ['POST', 'can_team_edit'],
  admin_users: ['GET', 'admin'],
  department_create: ['POST', 'admin'],
  department_update: ['POST', 'admin'],
  department_delete: ['POST', 'admin'],
  user_create: ['POST', 'admin'],
  user_update: ['POST', 'admin'],
  user_delete: ['POST', 'admin'],
  // 2차 5.6
  projects: ['GET', 'login'],
  project_detail: ['GET', 'login'],
  project_create: ['POST', 'can_project_create'],
  project_update: ['POST', 'can_project_edit'],
  project_delete: ['POST', 'can_project_delete'],
  part_create: ['POST', 'can_project_edit'],
  part_update: ['POST', 'can_project_edit'],
  part_delete: ['POST', 'can_project_edit'],
  edge_create: ['POST', 'can_project_edit'],
  edge_delete: ['POST', 'can_project_edit'],
  part_team_add: ['POST', 'can_project_edit'],
  part_team_remove: ['POST', 'can_project_edit'],
  part_team_move: ['POST', 'can_project_edit'],
  part_team_status: ['POST', 'login'],
  // 개선 요청·오류 신고 (02_TASKS 1.3)
  feedbacks: ['GET', 'login'],
  feedback_create: ['POST', 'login'],
  feedback_delete: ['POST', 'login'],
  feedback_update_status: ['POST', 'admin'],
};

/** 개선 요청 상태 6종 (02_TASKS 1.2) */
export const FEEDBACK_STATUSES = ['open', 'reviewing', 'in_progress', 'done', 'needs_review', 'rejected'];

/** 2차 3.2 상태 4종(범례 표시 순서) */
export const PART_STATUSES = ['not_started', 'in_progress', 'paused', 'done'];

export const FLAGS = [
  'can_project_create',
  'can_project_edit',
  'can_project_delete',
  'can_team_create',
  'can_team_edit',
  'can_team_delete',
];

/** 3.1 호환 테스트 벡터 */
export const VECTOR = {
  pin: '0000',
  salt: 'taskstatus-salt!',
  iterations: 60000,
  expected: 'pbkdf2_sha256$60000$dGFza3N0YXR1cy1zYWx0IQ==$tuz23KBg3HIHcyWA7vjrXWWmcxKkL6IYy3odnsDuMU4=',
};

/** 4.3 응답 객체의 키 */
export const SHAPES = {
  Department: ['id', 'name', 'sort_order', 'user_count', 'team_count', 'created_at', 'updated_at'],
  DepartmentBrief: ['id', 'name', 'sort_order'],
  UserSummary: ['id', 'name', 'department_id', 'department_name'],
  UserDetail: ['id', 'name', 'department_id', 'department_name', 'is_admin', ...FLAGS, 'created_at', 'updated_at'],
  Team: ['id', 'department_id', 'name', 'leader_user_id', 'sort_order', 'member_ids', 'created_at', 'updated_at'],
  // 2차 5.3
  Project: [
    'id', 'department_id', 'department_name', 'name', 'description', 'is_secret', 'sort_order', 'created_by',
    'part_count', 'created_at', 'updated_at',
  ],
  Part: ['id', 'project_id', 'name', 'description', 'pos_x', 'pos_y', 'sort_order', 'created_at', 'updated_at'],
  PartEdge: ['id', 'project_id', 'from_part_id', 'to_part_id', 'created_at'],
  PartTeam: ['part_id', 'team_id', 'status', 'updated_by', 'updated_at', 'created_at'],
  TeamBrief: ['id', 'department_id', 'name', 'leader_user_id', 'leader_name', 'sort_order'],
  // 02_TASKS 1.2 (키 순서 고정)
  Feedback: [
    'id', 'title', 'content', 'status', 'ai_note', 'commit_sha', 'created_by', 'created_by_name', 'created_at',
    'updated_at',
  ],
};

export const TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
