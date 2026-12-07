export type Department = {
  id: number;
  name: string;
  sort_order: number;
  user_count: number;
  team_count: number;
  created_at: string;
  updated_at: string;
};

export type DepartmentBrief = { id: number; name: string; sort_order: number };

export type UserSummary = { id: number; name: string; department_id: number; department_name: string };

export type UserDetail = UserSummary & {
  is_admin: boolean;
  can_project_create: boolean;
  can_project_edit: boolean;
  can_project_delete: boolean;
  can_team_create: boolean;
  can_team_edit: boolean;
  can_team_delete: boolean;
  created_at: string;
  updated_at: string;
};

export type Team = {
  id: number;
  department_id: number;
  name: string;
  leader_user_id: number | null;
  sort_order: number;
  member_ids: number[];
  created_at: string;
  updated_at: string;
};

export type ApiError = { code: string; message: string; field?: string; details?: Record<string, number> };
