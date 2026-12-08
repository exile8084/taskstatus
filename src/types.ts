import type { PartTeamStatus } from './partStatus';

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

export type { PartTeamStatus } from './partStatus';

export type Project = {
  id: number;
  department_id: number;
  department_name: string;
  name: string;
  description: string;
  is_secret: boolean;
  sort_order: number;
  created_by: number | null;
  part_count: number;
  created_at: string;
  updated_at: string;
};

export type Part = {
  id: number;
  project_id: number;
  name: string;
  description: string;
  pos_x: number;
  pos_y: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
};

export type PartEdge = { id: number; project_id: number; from_part_id: number; to_part_id: number; created_at: string };

export type PartTeam = {
  part_id: number;
  team_id: number;
  status: PartTeamStatus;
  updated_by: number | null;
  updated_at: string;
  created_at: string;
};

export type TeamBrief = {
  id: number;
  department_id: number;
  name: string;
  leader_user_id: number | null;
  leader_name: string | null;
  sort_order: number;
};

export type ProjectDetail = {
  project: Project;
  parts: Part[];
  edges: PartEdge[];
  part_teams: PartTeam[];
  teams: TeamBrief[];
  departments: DepartmentBrief[];
};

export type FeedbackStatus = 'open' | 'reviewing' | 'in_progress' | 'done' | 'needs_review' | 'rejected';

export const FEEDBACK_STATUSES: readonly FeedbackStatus[] = [
  'open',
  'reviewing',
  'in_progress',
  'done',
  'needs_review',
  'rejected',
];

export type Feedback = {
  id: number;
  title: string;
  content: string;
  status: FeedbackStatus;
  ai_note: string;
  commit_sha: string;
  /** 작성자가 삭제되면 null */
  created_by: number | null;
  /** 등록 시점 작성자 이름(사용자 삭제 후에도 유지) */
  created_by_name: string;
  created_at: string;
  updated_at: string;
};

export type ApiError ={ code: string; message: string; field?: string; details?: Record<string, number> };
