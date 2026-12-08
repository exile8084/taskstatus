import { PHRASES } from './phrases';
import type {
  ApiError,
  Department,
  DepartmentBrief,
  Feedback,
  FeedbackStatus,
  Part,
  PartEdge,
  PartTeam,
  PartTeamStatus,
  Project,
  ProjectDetail,
  Team,
  UserDetail,
  UserSummary,
} from './types';
import type { PermissionKey } from './permissions';

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;
  readonly field?: string;
  readonly details?: Record<string, number>;

  constructor(status: number, error: ApiError) {
    super(error.message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = error.code;
    this.field = error.field;
    this.details = error.details;
  }
}

let unauthorizedHandler: (() => void) | null = null;

/** 401 unauthorized 수신 시 호출할 전역 처리기를 등록한다. */
export function setUnauthorizedHandler(handler: (() => void) | null) {
  unauthorizedHandler = handler;
}

async function request<T>(action: string, body?: object, query?: Record<string, string | number>): Promise<T> {
  // 선행 '/' 없는 상대 경로: NAS 하위 경로 배포 대응
  let url = 'api/index.php?action=' + action;
  if (query) {
    for (const [key, value] of Object.entries(query)) url += '&' + key + '=' + encodeURIComponent(String(value));
  }
  const init: RequestInit =
    body === undefined
      ? { method: 'GET', credentials: 'same-origin' }
      : {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        };

  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new ApiRequestError(0, { code: 'network_error', message: PHRASES.errors.network_error });
  }

  let data: { ok?: boolean; error?: ApiError } | null = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!data || data.ok !== true) {
    const error = data?.error ?? { code: 'server_error', message: PHRASES.errors.server_error };
    if (response.status === 401 && error.code === 'unauthorized') unauthorizedHandler?.();
    throw new ApiRequestError(response.status, error);
  }
  return data as T;
}

export function errorMessage(error: unknown): string {
  if (!(error instanceof ApiRequestError)) return PHRASES.errors.unknown;
  const table: Record<string, string> = PHRASES.errors;
  let message = table[error.code] ?? (error.message || PHRASES.errors.unknown);
  if (error.code === 'department_not_empty' && error.details) {
    message += ' ' + PHRASES.departmentNotEmptyDetail(error.details.user_count ?? 0, error.details.team_count ?? 0);
    const projectCount = error.details.project_count ?? 0;
    if (projectCount > 0) message += ' ' + PHRASES.departmentNotEmptyProjects(projectCount);
  }
  return message;
}

export type UserInput = {
  name?: string;
  department_id?: number;
  pin?: string;
  is_admin?: boolean;
} & Partial<Record<PermissionKey, boolean>>;

export const api = {
  loginUsers: () => request<{ departments: DepartmentBrief[]; users: UserSummary[] }>('login_users'),
  login: (user_id: number, pin: string) => request<{ user: UserDetail }>('login', { user_id, pin }),
  logout: () => request<object>('logout', {}),
  me: () => request<{ user: UserDetail; needsReviewCount: number }>('me'),
  changePin: (current_pin: string, new_pin: string) => request<object>('change_pin', { current_pin, new_pin }),

  board: () => request<{ departments: Department[]; users: UserSummary[]; teams: Team[] }>('board'),
  teamCreate: (department_id: number, name: string) => request<{ team: Team }>('team_create', { department_id, name }),
  teamUpdate: (team_id: number, changes: { name?: string; leader_user_id?: number | null }) =>
    request<{ team: Team }>('team_update', { team_id, ...changes }),
  teamDelete: (team_id: number) => request<object>('team_delete', { team_id }),
  teamMemberAdd: (team_id: number, user_id: number) =>
    request<{ team: Team; added: boolean }>('team_member_add', { team_id, user_id }),
  teamMemberRemove: (team_id: number, user_id: number) =>
    request<{ team: Team; removed: boolean }>('team_member_remove', { team_id, user_id }),

  adminUsers: () => request<{ departments: Department[]; users: UserDetail[] }>('admin_users'),
  departmentCreate: (name: string) => request<{ department: Department }>('department_create', { name }),
  departmentUpdate: (department_id: number, name: string) =>
    request<{ department: Department }>('department_update', { department_id, name }),
  departmentDelete: (department_id: number) => request<object>('department_delete', { department_id }),
  userCreate: (input: UserInput) => request<{ user: UserDetail }>('user_create', input),
  userUpdate: (user_id: number, input: UserInput) => request<{ user: UserDetail }>('user_update', { user_id, ...input }),
  userDelete: (user_id: number) => request<object>('user_delete', { user_id }),

  projects: () => request<{ departments: DepartmentBrief[]; projects: Project[] }>('projects'),
  projectDetail: (project_id: number) =>
    request<ProjectDetail>('project_detail', undefined, { project_id }),
  projectCreate: (input: ProjectCreateInput) => request<{ project: Project }>('project_create', input),
  projectUpdate: (project_id: number, changes: ProjectUpdateInput) =>
    request<{ project: Project }>('project_update', { project_id, ...changes }),
  projectDelete: (project_id: number) => request<object>('project_delete', { project_id }),

  partCreate: (project_id: number, input: PartInput & { name: string }) =>
    request<{ part: Part }>('part_create', { project_id, ...input }),
  partUpdate: (project_id: number, part_id: number, changes: PartInput) =>
    request<{ part: Part }>('part_update', { project_id, part_id, ...changes }),
  partDelete: (project_id: number, part_id: number) => request<object>('part_delete', { project_id, part_id }),

  edgeCreate: (project_id: number, from_part_id: number, to_part_id: number) =>
    request<{ edge: PartEdge; created: boolean }>('edge_create', { project_id, from_part_id, to_part_id }),
  edgeDelete: (project_id: number, edge_id: number) => request<object>('edge_delete', { project_id, edge_id }),

  partTeamAdd: (project_id: number, part_id: number, team_id: number) =>
    request<{ part_team: PartTeam; added: boolean }>('part_team_add', { project_id, part_id, team_id }),
  partTeamRemove: (project_id: number, part_id: number, team_id: number) =>
    request<{ removed: boolean }>('part_team_remove', { project_id, part_id, team_id }),
  partTeamMove: (project_id: number, from_part_id: number, to_part_id: number, team_id: number) =>
    request<{ part_team: PartTeam; merged: boolean }>('part_team_move', { project_id, from_part_id, to_part_id, team_id }),
  partTeamStatus: (project_id: number, part_id: number, team_id: number, status: PartTeamStatus) =>
    request<{ part_team: PartTeam }>('part_team_status', { project_id, part_id, team_id, status }),

  feedbacks: () => request<{ feedbacks: Feedback[] }>('feedbacks'),
  feedbackCreate: (title: string, content: string) =>
    request<{ feedback: Feedback }>('feedback_create', { title, content }),
  feedbackDelete: (feedback_id: number) => request<object>('feedback_delete', { feedback_id }),
  feedbackUpdateStatus: (input: FeedbackStatusInput) =>
    request<{ feedback: Feedback }>('feedback_update_status', input),
};

export type FeedbackStatusInput = {
  feedback_id: number;
  status: FeedbackStatus;
  ai_note?: string;
  commit_sha?: string;
  title?: string;
};

export type ProjectCreateInput = { department_id: number; name: string; description?: string; is_secret?: boolean };
export type ProjectUpdateInput = { name?: string; description?: string; is_secret?: boolean };
export type PartInput = { name?: string; description?: string; pos_x?: number; pos_y?: number };
