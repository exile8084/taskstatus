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

/** 파트·팀 전구 상태 변경 권한: 관리자 또는 해당 팀의 팀장 (서버 part_team_status 판정과 동일). */
export function canChangePartTeamStatus(
  user: { id: number; is_admin: boolean },
  team: { leader_user_id: number | null },
): boolean {
  return user.is_admin || team.leader_user_id === user.id;
}
