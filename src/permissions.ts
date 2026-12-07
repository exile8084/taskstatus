/** 권한 플래그 목록. 서버가 내려주는 값이 곧 유효 권한이므로 프론트에서 따로 계산하지 않는다. */
export const PERMISSION_KEYS = [
  'can_project_create',
  'can_project_edit',
  'can_project_delete',
  'can_team_create',
  'can_team_edit',
  'can_team_delete',
] as const;

export type PermissionKey = (typeof PERMISSION_KEYS)[number];
