// taskstatus 로컬 개발 API 서버.
// 운영 PHP API(public/api/index.php)와 계약(.team/02_TASKS.md 2~4장)을 100% 동일하게 유지해야 한다.
// Node 내장 모듈만 사용한다 (node:http, node:sqlite, node:crypto, node:fs, node:path, node:url).

import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// 설정
// ---------------------------------------------------------------------------
const HOST = '127.0.0.1';
const PORT = parsePort(process.env.PORT);
const DB_PATH = process.env.TASKSTATUS_DB
  ? path.resolve(process.env.TASKSTATUS_DB)
  : path.join(__dirname, '.dev-data', 'taskstatus.sqlite');

const SESSION_COOKIE = 'taskstatus_session';
const SESSION_TTL_SECONDS = 2592000; // 30일
const PBKDF2_ITERATIONS = 60000;
const MAX_BODY_BYTES = 1048576; // 1 MiB
const MAX_INT = 2147483647; // 32비트 PHP의 PHP_INT_MAX와 동일한 id·정수 상한
const MAX_LOGIN_PIN_LENGTH = 32;
const MAX_DESCRIPTION_LENGTH = 500;
const MAX_POS = 20000; // 파트 좌표 상한(정수 픽셀)
const PART_STATUSES = ['not_started', 'in_progress', 'paused', 'done'];
// 개선 요청·오류 신고 (feedbacks) — index.php와 같은 값
const MAX_FEEDBACK_TITLE_LENGTH = 100;
const MAX_FEEDBACK_CONTENT_LENGTH = 5000;
const MAX_FEEDBACK_NOTE_LENGTH = 5000;
const FEEDBACK_STATUSES = ['open', 'reviewing', 'in_progress', 'done', 'needs_review', 'rejected'];
const GEMINI_TITLE_URL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent';
const GEMINI_TITLE_TIMEOUT_MS = 10000;
const GEMINI_TITLE_PROMPT = '다음 개선 요청 내용을 30자 이내의 짧은 한국어 제목 한 줄로만 답하라';
const WEBHOOK_TIMEOUT_MS = 1500;
// 존재하지 않는 사용자 로그인 시에도 해시 계산 시간을 맞추기 위한 더미 해시(3.1 테스트 벡터)
const DUMMY_PIN_HASH = 'pbkdf2_sha256$60000$dGFza3N0YXR1cy1zYWx0IQ==$tuz23KBg3HIHcyWA7vjrXWWmcxKkL6IYy3odnsDuMU4=';

const PERMISSION_FLAGS = [
  'can_project_create',
  'can_project_edit',
  'can_project_delete',
  'can_team_create',
  'can_team_edit',
  'can_team_delete',
];

// 4.2 오류 코드 표 (code => [HTTP, message]) — index.php와 글자 그대로 동일
const ERRORS = {
  'invalid_json': [400, '요청 형식이 올바르지 않습니다.'],
  'validation_error': [400, '입력값이 올바르지 않습니다.'],
  'invalid_pin': [400, 'PIN은 4~6자리 숫자여야 합니다.'],
  'wrong_current_pin': [400, '현재 PIN이 일치하지 않습니다.'],
  'leader_not_member': [400, '팀장은 팀 구성원 중에서만 지정할 수 있습니다.'],
  'unauthorized': [401, '로그인이 필요합니다.'],
  'invalid_credentials': [401, '이름 또는 PIN이 올바르지 않습니다.'],
  'forbidden': [403, '권한이 없습니다.'],
  'unknown_action': [404, '알 수 없는 요청입니다.'],
  'not_found': [404, '대상을 찾을 수 없습니다.'],
  'project_not_found': [404, '프로젝트를 찾을 수 없습니다.'],
  'method_not_allowed': [405, '허용되지 않는 요청 방식입니다.'],
  'duplicate_name': [409, '같은 이름이 이미 있습니다.'],
  'department_not_empty': [409, '소속 사용자·팀·프로젝트가 있어 삭제할 수 없습니다.'],
  'edge_cycle': [409, '작업 흐름이 순환하도록 연결할 수 없습니다.'],
  'last_admin': [409, '마지막 관리자는 삭제하거나 관리자 권한을 해제할 수 없습니다.'],
  'cannot_delete_self': [409, '자기 자신은 삭제할 수 없습니다.'],
  'server_error': [500, '서버 오류가 발생했습니다.'],
};

// 2.2 DDL — index.php와 동일 문자열
const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS departments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT    NOT NULL UNIQUE,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT    NOT NULL,
  updated_at  TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  name                TEXT    NOT NULL UNIQUE,
  department_id       INTEGER NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
  pin_hash            TEXT    NOT NULL,
  is_admin            INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0,1)),
  can_project_create  INTEGER NOT NULL DEFAULT 0 CHECK (can_project_create IN (0,1)),
  can_project_edit    INTEGER NOT NULL DEFAULT 0 CHECK (can_project_edit IN (0,1)),
  can_project_delete  INTEGER NOT NULL DEFAULT 0 CHECK (can_project_delete IN (0,1)),
  can_team_create     INTEGER NOT NULL DEFAULT 0 CHECK (can_team_create IN (0,1)),
  can_team_edit       INTEGER NOT NULL DEFAULT 0 CHECK (can_team_edit IN (0,1)),
  can_team_delete     INTEGER NOT NULL DEFAULT 0 CHECK (can_team_delete IN (0,1)),
  created_at          TEXT    NOT NULL,
  updated_at          TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_users_department ON users(department_id);

CREATE TABLE IF NOT EXISTS sessions (
  token       TEXT    PRIMARY KEY,          -- 쿠키 토큰의 SHA-256 hex(64자). 원문 토큰은 저장하지 않음
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  TEXT    NOT NULL,
  created_at  TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS teams (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  department_id   INTEGER NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
  name            TEXT    NOT NULL,
  leader_user_id  INTEGER NULL REFERENCES users(id) ON DELETE SET NULL,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT    NOT NULL,
  updated_at      TEXT    NOT NULL,
  UNIQUE (department_id, name)
);
CREATE INDEX IF NOT EXISTS idx_teams_department ON teams(department_id);

CREATE TABLE IF NOT EXISTS team_members (
  team_id     INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TEXT    NOT NULL,
  PRIMARY KEY (team_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_team_members_user ON team_members(user_id);

CREATE TABLE IF NOT EXISTS projects (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  department_id  INTEGER NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
  name           TEXT    NOT NULL,
  description    TEXT    NOT NULL DEFAULT '',
  is_secret      INTEGER NOT NULL DEFAULT 0 CHECK (is_secret IN (0,1)),
  sort_order     INTEGER NOT NULL DEFAULT 0,
  created_by     INTEGER NULL REFERENCES users(id) ON DELETE SET NULL,
  created_at     TEXT    NOT NULL,
  updated_at     TEXT    NOT NULL,
  UNIQUE (department_id, name)
);
CREATE INDEX IF NOT EXISTS idx_projects_department ON projects(department_id);

CREATE TABLE IF NOT EXISTS parts (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id   INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name         TEXT    NOT NULL,
  description  TEXT    NOT NULL DEFAULT '',
  pos_x        INTEGER NOT NULL DEFAULT 0,
  pos_y        INTEGER NOT NULL DEFAULT 0,
  sort_order   INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT    NOT NULL,
  updated_at   TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_parts_project ON parts(project_id);

CREATE TABLE IF NOT EXISTS part_edges (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id    INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  from_part_id  INTEGER NOT NULL REFERENCES parts(id) ON DELETE CASCADE,
  to_part_id    INTEGER NOT NULL REFERENCES parts(id) ON DELETE CASCADE,
  created_at    TEXT    NOT NULL,
  UNIQUE (from_part_id, to_part_id),
  CHECK (from_part_id <> to_part_id)
);
CREATE INDEX IF NOT EXISTS idx_part_edges_project ON part_edges(project_id);
CREATE INDEX IF NOT EXISTS idx_part_edges_to ON part_edges(to_part_id);

CREATE TABLE IF NOT EXISTS part_teams (
  part_id     INTEGER NOT NULL REFERENCES parts(id) ON DELETE CASCADE,
  team_id     INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  status      TEXT    NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started','in_progress','paused','done')),
  updated_by  INTEGER NULL REFERENCES users(id) ON DELETE SET NULL,
  updated_at  TEXT    NOT NULL,
  created_at  TEXT    NOT NULL,
  PRIMARY KEY (part_id, team_id)
);
CREATE INDEX IF NOT EXISTS idx_part_teams_team ON part_teams(team_id);

CREATE TABLE IF NOT EXISTS feedbacks (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  title            TEXT    NOT NULL DEFAULT '',
  content          TEXT    NOT NULL,
  status           TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open','reviewing','in_progress','done','needs_review','rejected')),
  ai_note          TEXT    NOT NULL DEFAULT '',
  commit_sha       TEXT    NOT NULL DEFAULT '',
  created_by       INTEGER NULL REFERENCES users(id) ON DELETE SET NULL,
  created_by_name  TEXT    NOT NULL DEFAULT '',
  created_at       TEXT    NOT NULL,
  updated_at       TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_feedbacks_status ON feedbacks(status);
`;

// ---------------------------------------------------------------------------
// 공통 유틸
// ---------------------------------------------------------------------------
function parsePort(raw) {
  if (raw === undefined || raw === '') return 3001;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 65535) {
    console.error(`[dev-server] invalid PORT: ${raw}`);
    process.exit(1);
  }
  return n;
}

function isoFromMs(ms) {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function nowIso() {
  return isoFromMs(Date.now());
}

function sha256Hex(s) {
  return crypto.createHash('sha256').update(s).digest('hex');
}

// PHP trim() 기본 문자 집합과 동일하게 맞춘 trim (" \t\n\r\0\x0B")
const TRIM_RE = /^[ \t\n\r\x00\x0B]+|[ \t\n\r\x00\x0B]+$/g;
function phpTrim(s) {
  return s.replace(TRIM_RE, '');
}

function codePointLength(s) {
  return [...s].length;
}

class ApiError extends Error {
  constructor(code, field, details) {
    super(code);
    this.code = code;
    this.status = ERRORS[code][0];
    this.field = field;
    this.details = details;
  }
}

function fail(code, field, details) {
  throw new ApiError(code, field, details);
}

function errorPayload(code, field, details) {
  const error = { code, message: ERRORS[code][1] };
  if (field !== undefined) error.field = field;
  if (details !== undefined) error.details = details;
  return { ok: false, error };
}

// ---------------------------------------------------------------------------
// PIN 해시 (3.1)
// ---------------------------------------------------------------------------
function hashPin(pin, salt = crypto.randomBytes(16), iterations = PBKDF2_ITERATIONS) {
  const dk = crypto.pbkdf2Sync(pin, salt, iterations, 32, 'sha256');
  return `pbkdf2_sha256$${iterations}$${salt.toString('base64')}$${dk.toString('base64')}`;
}

function verifyPin(pin, stored) {
  if (typeof pin !== 'string' || typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return false;
  if (!/^[1-9][0-9]{0,7}$/.test(parts[1])) return false;
  const iterations = Number(parts[1]);
  const salt = Buffer.from(parts[2], 'base64');
  const expected = Buffer.from(parts[3], 'base64');
  if (salt.length === 0 || expected.length === 0) return false;
  const dk = crypto.pbkdf2Sync(pin, salt, iterations, expected.length, 'sha256');
  return dk.length === expected.length && crypto.timingSafeEqual(dk, expected);
}

// ---------------------------------------------------------------------------
// DB
// ---------------------------------------------------------------------------
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA busy_timeout = 5000;');
db.exec(SCHEMA_SQL);

const stmtCache = new Map();
function stmt(sql) {
  let s = stmtCache.get(sql);
  if (!s) {
    s = db.prepare(sql);
    stmtCache.set(sql, s);
  }
  return s;
}
const all = (sql, ...params) => stmt(sql).all(...params);
const get = (sql, ...params) => stmt(sql).get(...params);
const run = (sql, ...params) => stmt(sql).run(...params);

// 모든 쓰기는 BEGIN IMMEDIATE … COMMIT (오류 시 ROLLBACK)
function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // 이미 롤백된 경우 무시
    }
    throw e;
  }
}

// 2.4 초기 시드 (사용자 0명일 때만, 멱등)
function seedIfEmpty() {
  if (Number(get('SELECT COUNT(*) AS c FROM users').c) > 0) return;
  const pinHash = hashPin('0000');
  tx(() => {
    if (Number(get('SELECT COUNT(*) AS c FROM users').c) > 0) return;
    const now = nowIso();
    let dept = get('SELECT id FROM departments WHERE name = ?', '관리부');
    let deptId;
    if (dept) {
      deptId = Number(dept.id);
    } else {
      deptId = Number(
        run('INSERT INTO departments (name, sort_order, created_at, updated_at) VALUES (?, 1, ?, ?)', '관리부', now, now)
          .lastInsertRowid,
      );
    }
    run(
      `INSERT INTO users (name, department_id, pin_hash, is_admin,
         can_project_create, can_project_edit, can_project_delete,
         can_team_create, can_team_edit, can_team_delete, created_at, updated_at)
       VALUES (?, ?, ?, 1, 1, 1, 1, 1, 1, 1, ?, ?)`,
      '관리자',
      deptId,
      pinHash,
      now,
      now,
    );
  });
}
seedIfEmpty();

// ---------------------------------------------------------------------------
// 조회 / 직렬화 (4.3)
// ---------------------------------------------------------------------------
const DEPARTMENT_SELECT = `SELECT d.id, d.name, d.sort_order,
  (SELECT COUNT(*) FROM users u WHERE u.department_id = d.id) AS user_count,
  (SELECT COUNT(*) FROM teams t WHERE t.department_id = d.id) AS team_count,
  d.created_at, d.updated_at
  FROM departments d`;

const USER_SELECT = `SELECT u.id, u.name, u.department_id, d.name AS department_name, u.is_admin,
  u.can_project_create, u.can_project_edit, u.can_project_delete,
  u.can_team_create, u.can_team_edit, u.can_team_delete,
  u.created_at, u.updated_at
  FROM users u JOIN departments d ON d.id = u.department_id`;

const USER_ORDER = ' ORDER BY d.sort_order ASC, d.id ASC, u.name ASC, u.id ASC';

function toDepartment(r) {
  return {
    id: Number(r.id),
    name: r.name,
    sort_order: Number(r.sort_order),
    user_count: Number(r.user_count),
    team_count: Number(r.team_count),
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

function toDepartmentBrief(r) {
  return { id: Number(r.id), name: r.name, sort_order: Number(r.sort_order) };
}

function toUserSummary(r) {
  return {
    id: Number(r.id),
    name: r.name,
    department_id: Number(r.department_id),
    department_name: r.department_name,
  };
}

function toUserDetail(r) {
  const u = toUserSummary(r);
  u.is_admin = Number(r.is_admin) === 1;
  for (const f of PERMISSION_FLAGS) u[f] = Number(r[f]) === 1;
  u.created_at = r.created_at;
  u.updated_at = r.updated_at;
  return u;
}

function toTeam(r, memberIds) {
  return {
    id: Number(r.id),
    department_id: Number(r.department_id),
    name: r.name,
    leader_user_id: r.leader_user_id === null || r.leader_user_id === undefined ? null : Number(r.leader_user_id),
    sort_order: Number(r.sort_order),
    member_ids: memberIds,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

function listDepartments() {
  return all(`${DEPARTMENT_SELECT} ORDER BY d.sort_order ASC, d.id ASC`).map(toDepartment);
}

function loadDepartment(id) {
  const r = get(`${DEPARTMENT_SELECT} WHERE d.id = ?`, id);
  return r ? toDepartment(r) : null;
}

function loadUserRow(id) {
  return get(`${USER_SELECT} WHERE u.id = ?`, id);
}

function listUserRows() {
  return all(`${USER_SELECT}${USER_ORDER}`);
}

function listTeams() {
  const rows = all(`SELECT t.id, t.department_id, t.name, t.leader_user_id, t.sort_order, t.created_at, t.updated_at
    FROM teams t JOIN departments d ON d.id = t.department_id
    ORDER BY d.sort_order ASC, d.id ASC, t.sort_order ASC, t.id ASC`);
  const members = new Map();
  for (const m of all('SELECT team_id, user_id FROM team_members ORDER BY created_at ASC, user_id ASC')) {
    const tid = Number(m.team_id);
    if (!members.has(tid)) members.set(tid, []);
    members.get(tid).push(Number(m.user_id));
  }
  return rows.map((r) => toTeam(r, members.get(Number(r.id)) || []));
}

function loadTeam(id) {
  const r = get(
    'SELECT id, department_id, name, leader_user_id, sort_order, created_at, updated_at FROM teams WHERE id = ?',
    id,
  );
  if (!r) return null;
  const memberIds = all(
    'SELECT user_id FROM team_members WHERE team_id = ? ORDER BY created_at ASC, user_id ASC',
    id,
  ).map((m) => Number(m.user_id));
  return toTeam(r, memberIds);
}

function countOtherAdmins(userId) {
  return Number(get('SELECT COUNT(*) AS c FROM users WHERE is_admin = 1 AND id <> ?', userId).c);
}

// ---------------------------------------------------------------------------
// 프로젝트 / 파트 / 흐름 연결 / 파트↔팀 조회·직렬화 (5.3)
// ---------------------------------------------------------------------------
const PROJECT_SELECT = `SELECT p.id, p.department_id, d.name AS department_name, p.name, p.description,
  p.is_secret, p.sort_order, p.created_by,
  (SELECT COUNT(*) FROM parts WHERE project_id = p.id) AS part_count,
  p.created_at, p.updated_at
  FROM projects p JOIN departments d ON d.id = p.department_id`;

const PART_SELECT = 'SELECT id, project_id, name, description, pos_x, pos_y, sort_order, created_at, updated_at FROM parts';
const EDGE_SELECT = 'SELECT id, project_id, from_part_id, to_part_id, created_at FROM part_edges';
const PART_TEAM_SELECT = 'SELECT part_id, team_id, status, updated_by, updated_at, created_at FROM part_teams';

function nullableInt(v) {
  return v === null || v === undefined ? null : Number(v);
}

function toProject(r) {
  return {
    id: Number(r.id),
    department_id: Number(r.department_id),
    department_name: r.department_name,
    name: r.name,
    description: r.description,
    is_secret: Number(r.is_secret) === 1,
    sort_order: Number(r.sort_order),
    created_by: nullableInt(r.created_by),
    part_count: Number(r.part_count),
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

function toPart(r) {
  return {
    id: Number(r.id),
    project_id: Number(r.project_id),
    name: r.name,
    description: r.description,
    pos_x: Number(r.pos_x),
    pos_y: Number(r.pos_y),
    sort_order: Number(r.sort_order),
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

function toEdge(r) {
  return {
    id: Number(r.id),
    project_id: Number(r.project_id),
    from_part_id: Number(r.from_part_id),
    to_part_id: Number(r.to_part_id),
    created_at: r.created_at,
  };
}

function toPartTeam(r) {
  return {
    part_id: Number(r.part_id),
    team_id: Number(r.team_id),
    status: r.status,
    updated_by: nullableInt(r.updated_by),
    updated_at: r.updated_at,
    created_at: r.created_at,
  };
}

function toTeamBrief(r) {
  return {
    id: Number(r.id),
    department_id: Number(r.department_id),
    name: r.name,
    leader_user_id: nullableInt(r.leader_user_id),
    leader_name: r.leader_name === null || r.leader_name === undefined ? null : r.leader_name,
    sort_order: Number(r.sort_order),
  };
}

// ---------------------------------------------------------------------------
// 개선 요청 조회·직렬화
// ---------------------------------------------------------------------------
const FEEDBACK_SELECT = 'SELECT id, title, content, status, ai_note, commit_sha, created_by, created_by_name, created_at, updated_at FROM feedbacks';

function toFeedback(r) {
  return {
    id: Number(r.id),
    title: r.title,
    content: r.content,
    status: r.status,
    ai_note: r.ai_note,
    commit_sha: r.commit_sha,
    created_by: nullableInt(r.created_by),
    created_by_name: r.created_by_name,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

function listDepartmentBriefs() {
  return all('SELECT id, name, sort_order FROM departments ORDER BY sort_order ASC, id ASC').map(toDepartmentBrief);
}

function listTeamBriefs() {
  return all(`SELECT t.id, t.department_id, t.name, t.leader_user_id, u.name AS leader_name, t.sort_order
    FROM teams t JOIN departments d ON d.id = t.department_id LEFT JOIN users u ON u.id = t.leader_user_id
    ORDER BY d.sort_order ASC, d.id ASC, t.sort_order ASC, t.id ASC`).map(toTeamBrief);
}

function loadProjectRow(id) {
  return get(`${PROJECT_SELECT} WHERE p.id = ?`, id);
}

// 비밀모드 열람 판정 (5.1)
function canViewProject(userRow, project) {
  return (
    Number(project.is_secret) === 0 ||
    Number(userRow.is_admin) === 1 ||
    Number(userRow.department_id) === Number(project.department_id)
  );
}

// 프로젝트가 없거나 열람 불가면 구분 없이 404 project_not_found
function loadVisibleProject(ctx, projectId) {
  const r = loadProjectRow(projectId);
  if (!r || !canViewProject(ctx.userRow, r)) fail('project_not_found', 'project_id');
  return r;
}

// 파트가 그 프로젝트 소속이 아니면 해당 필드의 404 not_found
function requirePartInProject(projectId, partId, field) {
  const r = get(`${PART_SELECT} WHERE id = ? AND project_id = ?`, partId, projectId);
  if (!r) fail('not_found', field);
  return r;
}

function requireTeamExists(teamId) {
  if (!get('SELECT id FROM teams WHERE id = ?', teamId)) fail('not_found', 'team_id');
}

function loadPartTeamRow(partId, teamId) {
  return get(`${PART_TEAM_SELECT} WHERE part_id = ? AND team_id = ?`, partId, teamId);
}

function touchProject(projectId, now) {
  run('UPDATE projects SET updated_at = ? WHERE id = ?', now, projectId);
}

// to_part_id 에서 BFS 로 from_part_id 에 도달하면 순환 (5.5, 프론트 wouldCreateCycle 과 동일 판정)
function edgeWouldCreateCycle(projectId, fromPartId, toPartId) {
  if (fromPartId === toPartId) return true;
  const adjacency = new Map();
  for (const e of all('SELECT from_part_id, to_part_id FROM part_edges WHERE project_id = ?', projectId)) {
    const from = Number(e.from_part_id);
    if (!adjacency.has(from)) adjacency.set(from, []);
    adjacency.get(from).push(Number(e.to_part_id));
  }
  const visited = new Set([toPartId]);
  const queue = [toPartId];
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i];
    if (current === fromPartId) return true;
    for (const next of adjacency.get(current) || []) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// 입력 검증 (4.1, 2.3)
// ---------------------------------------------------------------------------
function has(body, key) {
  return Object.hasOwn(body, key) && body[key] !== null;
}

function isId(v) {
  return typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= MAX_INT;
}

function requireId(body, field) {
  const v = body[field];
  if (!isId(v)) fail('validation_error', field);
  return v;
}

function requireName(body, field = 'name') {
  const v = body[field];
  if (typeof v !== 'string') fail('validation_error', field);
  const t = phpTrim(v);
  const len = codePointLength(t);
  if (len < 1 || len > 50) fail('validation_error', field);
  return t;
}

function requireFlag(body, field) {
  const v = body[field];
  if (v === true || v === 1) return 1;
  if (v === false || v === 0) return 0;
  fail('validation_error', field);
}

function requireDescription(body, field = 'description') {
  const v = body[field];
  if (typeof v !== 'string') fail('validation_error', field);
  const t = phpTrim(v);
  if (codePointLength(t) > MAX_DESCRIPTION_LENGTH) fail('validation_error', field);
  return t;
}

function requirePos(body, field) {
  const v = body[field];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > MAX_POS) fail('validation_error', field);
  return v;
}

function requireStatus(body, field = 'status') {
  const v = body[field];
  if (typeof v !== 'string' || !PART_STATUSES.includes(v)) fail('validation_error', field);
  return v;
}

// GET 쿼리스트링 id (5.1): ^[1-9][0-9]{0,9}$ 이고 2147483647 이하
function requireQueryId(ctx, field) {
  const v = ctx.query.get(field);
  if (v === null || !/^[1-9][0-9]{0,9}$/.test(v) || Number(v) > MAX_INT) fail('validation_error', field);
  return Number(v);
}

function requirePinFormat(body, field) {
  const v = body[field];
  if (typeof v !== 'string' || !/^[0-9]{4,6}$/.test(v)) fail('invalid_pin', field);
  return v;
}

function requireLoginPin(body, field) {
  const v = body[field];
  if (typeof v !== 'string' || codePointLength(v) > MAX_LOGIN_PIN_LENGTH) fail('validation_error', field);
  return v;
}

// 개선 요청 제목: trim 후 0~100자 ('' 이면 빈 제목)
function requireFeedbackTitle(body) {
  const v = body.title;
  if (typeof v !== 'string') fail('validation_error', 'title');
  const t = phpTrim(v);
  if (codePointLength(t) > MAX_FEEDBACK_TITLE_LENGTH) fail('validation_error', 'title');
  return t;
}

// 개선 요청 내용: trim 후 1~5000자
function requireFeedbackContent(body) {
  const v = body.content;
  if (typeof v !== 'string') fail('validation_error', 'content');
  const t = phpTrim(v);
  const len = codePointLength(t);
  if (len < 1 || len > MAX_FEEDBACK_CONTENT_LENGTH) fail('validation_error', 'content');
  return t;
}

function requireFeedbackStatus(body) {
  const v = body.status;
  if (typeof v !== 'string' || !FEEDBACK_STATUSES.includes(v)) fail('validation_error', 'status');
  return v;
}

function requireFeedbackNote(body) {
  const v = body.ai_note;
  if (typeof v !== 'string' || codePointLength(v) > MAX_FEEDBACK_NOTE_LENGTH) fail('validation_error', 'ai_note');
  return v;
}

function requireCommitSha(body) {
  const v = body.commit_sha;
  if (typeof v !== 'string' || (v !== '' && !/^[0-9a-f]{7,40}$/.test(v))) fail('validation_error', 'commit_sha');
  return v;
}

// ---------------------------------------------------------------------------
// 개선 요청 외부 호출 (Gemini 제목 생성, 자동 처리 웹훅) — 실패해도 예외를 던지지 않는다
// ---------------------------------------------------------------------------
function envValue(name) {
  const v = process.env[name];
  return typeof v === 'string' ? v : '';
}

const TITLE_QUOTE_RE = /^["'`“”‘’「」『』]+|["'`“”‘’「」『』]+$/gu;

// 응답 첫 줄을 trim, 앞뒤 따옴표 제거, 코드포인트 100자로 자른다
function normalizeGeneratedTitle(text) {
  if (typeof text !== 'string') return '';
  const firstLine = phpTrim(text).split(/\r\n|\r|\n/)[0];
  const unquoted = phpTrim(phpTrim(firstLine).replace(TITLE_QUOTE_RE, ''));
  return phpTrim([...unquoted].slice(0, MAX_FEEDBACK_TITLE_LENGTH).join(''));
}

async function generateFeedbackTitle(content) {
  const key = envValue('GEMINI_API_KEY');
  if (key === '') return '';
  try {
    const res = await fetch(GEMINI_TITLE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ contents: [{ parts: [{ text: `${GEMINI_TITLE_PROMPT}\n\n${content}` }] }] }),
      signal: AbortSignal.timeout(GEMINI_TITLE_TIMEOUT_MS),
    });
    if (!res.ok) {
      console.error(`[dev-server] gemini title failed: HTTP ${res.status}`);
      return '';
    }
    const data = await res.json();
    return normalizeGeneratedTitle(data?.candidates?.[0]?.content?.parts?.[0]?.text);
  } catch (e) {
    console.error('[dev-server] gemini title failed:', e && e.message ? e.message : e);
    return '';
  }
}

// 응답을 기다리지 않고 발신만 한다 (URL·토큰이 둘 다 있을 때만)
function sendFeedbackWebhook(event, feedbackId) {
  const url = envValue('AUTO_IMPROVE_WEBHOOK_URL');
  const token = envValue('AUTO_IMPROVE_WEBHOOK_TOKEN');
  if (url === '' || token === '') return;
  try {
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Webhook-Token': token },
      body: JSON.stringify({ event, feedback_id: feedbackId }),
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
    })
      .then((res) => res.body?.cancel())
      .catch((e) => {
        console.error('[dev-server] webhook failed:', e && e.message ? e.message : e);
      });
  } catch (e) {
    console.error('[dev-server] webhook failed:', e && e.message ? e.message : e);
  }
}

// ---------------------------------------------------------------------------
// 세션 / 쿠키 (3.2, 3.3)
// ---------------------------------------------------------------------------
function readCookie(header, name) {
  if (typeof header !== 'string') return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
  }
  return null;
}

function cookieTokenHash(req) {
  const token = readCookie(req.headers.cookie, SESSION_COOKIE);
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  return sha256Hex(token);
}

function loadSession(req) {
  const tokenHash = cookieTokenHash(req);
  if (!tokenHash) return null;
  const s = get('SELECT user_id, expires_at FROM sessions WHERE token = ?', tokenHash);
  if (!s) return null;
  if (s.expires_at <= nowIso()) {
    run('DELETE FROM sessions WHERE token = ?', tokenHash);
    return null;
  }
  const userRow = loadUserRow(Number(s.user_id));
  if (!userRow) return null;
  return { tokenHash, userRow, userId: Number(userRow.id) };
}

// 헤더나 서버 토큰이 비어 있으면 비교 없이 불일치. 비교는 SHA-256 다이제스트의 timingSafeEqual
function webhookTokenMatches(req) {
  const given = req.headers['x-webhook-token'];
  if (typeof given !== 'string' || given === '') return false;
  const expected = envValue('AUTO_IMPROVE_WEBHOOK_TOKEN');
  if (expected === '') return false;
  // Node 는 헤더를 latin1 로 해석하므로 원본 바이트로 되돌려 비교 (PHP hash_equals 와 같은 바이트 비교)
  const digest = (buf) => crypto.createHash('sha256').update(buf).digest();
  return crypto.timingSafeEqual(digest(Buffer.from(given, 'latin1')), digest(Buffer.from(expected, 'utf8')));
}

function setSessionCookie(res, token) {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${token}; Path=/; Max-Age=${SESSION_TTL_SECONDS}; HttpOnly; SameSite=Lax`);
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`);
}

// ---------------------------------------------------------------------------
// Action 핸들러 (4.4, 4.5)
// ---------------------------------------------------------------------------
function actionLoginUsers() {
  const departments = all('SELECT id, name, sort_order FROM departments ORDER BY sort_order ASC, id ASC').map(
    toDepartmentBrief,
  );
  const users = listUserRows().map(toUserSummary);
  return { departments, users };
}

function actionLogin(body, ctx, res) {
  const userId = requireId(body, 'user_id');
  const pin = requireLoginPin(body, 'pin');
  const row = get('SELECT pin_hash FROM users WHERE id = ?', userId);
  const ok = verifyPin(pin, row ? row.pin_hash : DUMMY_PIN_HASH);
  if (!row || !ok) fail('invalid_credentials');
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = sha256Hex(token);
  tx(() => {
    if (!get('SELECT id FROM users WHERE id = ?', userId)) fail('invalid_credentials');
    const now = nowIso();
    run('DELETE FROM sessions WHERE expires_at <= ?', now);
    run(
      'INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
      tokenHash,
      userId,
      isoFromMs(Date.now() + SESSION_TTL_SECONDS * 1000),
      now,
    );
  });
  setSessionCookie(res, token);
  return { user: toUserDetail(loadUserRow(userId)) };
}

function actionLogout(body, ctx, res, req) {
  const tokenHash = cookieTokenHash(req);
  if (tokenHash) {
    tx(() => {
      run('DELETE FROM sessions WHERE token = ?', tokenHash);
    });
  }
  clearSessionCookie(res);
  return {};
}

function actionMe(body, ctx) {
  let needsReviewCount = 0;
  if (Number(ctx.userRow.is_admin) === 1) {
    needsReviewCount = Number(get("SELECT COUNT(*) AS c FROM feedbacks WHERE status = 'needs_review'").c);
  }
  return { user: toUserDetail(ctx.userRow), needsReviewCount };
}

function actionChangePin(body, ctx) {
  const currentPin = requireLoginPin(body, 'current_pin');
  const newPin = requirePinFormat(body, 'new_pin');
  const row = get('SELECT pin_hash FROM users WHERE id = ?', ctx.userId);
  if (!row || !verifyPin(currentPin, row.pin_hash)) fail('wrong_current_pin', 'current_pin');
  const newHash = hashPin(newPin);
  tx(() => {
    run('UPDATE users SET pin_hash = ?, updated_at = ? WHERE id = ?', newHash, nowIso(), ctx.userId);
    run('DELETE FROM sessions WHERE user_id = ? AND token <> ?', ctx.userId, ctx.tokenHash);
  });
  return {};
}

function actionBoard() {
  return {
    departments: listDepartments(),
    users: listUserRows().map(toUserSummary),
    teams: listTeams(),
  };
}

function actionTeamCreate(body) {
  const departmentId = requireId(body, 'department_id');
  const name = requireName(body);
  const teamId = tx(() => {
    if (!get('SELECT id FROM departments WHERE id = ?', departmentId)) fail('not_found', 'department_id');
    if (get('SELECT id FROM teams WHERE department_id = ? AND name = ?', departmentId, name)) {
      fail('duplicate_name', 'name');
    }
    const next = Number(
      get('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM teams WHERE department_id = ?', departmentId).n,
    );
    const now = nowIso();
    return Number(
      run(
        'INSERT INTO teams (department_id, name, leader_user_id, sort_order, created_at, updated_at) VALUES (?, ?, NULL, ?, ?, ?)',
        departmentId,
        name,
        next,
        now,
        now,
      ).lastInsertRowid,
    );
  });
  return { team: loadTeam(teamId) };
}

function actionTeamUpdate(body) {
  const teamId = requireId(body, 'team_id');
  const hasName = has(body, 'name');
  const name = hasName ? requireName(body) : null;
  const hasLeader = Object.hasOwn(body, 'leader_user_id');
  let leaderId = null;
  if (hasLeader && body.leader_user_id !== null) leaderId = requireId(body, 'leader_user_id');
  tx(() => {
    const team = get('SELECT id, department_id, name, leader_user_id FROM teams WHERE id = ?', teamId);
    if (!team) fail('not_found', 'team_id');
    if (!hasName && !hasLeader) return;
    if (hasLeader && leaderId !== null) {
      if (!get('SELECT user_id FROM team_members WHERE team_id = ? AND user_id = ?', teamId, leaderId)) {
        fail('leader_not_member', 'leader_user_id');
      }
    }
    if (hasName && get('SELECT id FROM teams WHERE department_id = ? AND name = ? AND id <> ?', team.department_id, name, teamId)) {
      fail('duplicate_name', 'name');
    }
    const newName = hasName ? name : team.name;
    const newLeader = hasLeader ? leaderId : team.leader_user_id;
    run('UPDATE teams SET name = ?, leader_user_id = ?, updated_at = ? WHERE id = ?', newName, newLeader, nowIso(), teamId);
  });
  return { team: loadTeam(teamId) };
}

function actionTeamDelete(body) {
  const teamId = requireId(body, 'team_id');
  tx(() => {
    if (!get('SELECT id FROM teams WHERE id = ?', teamId)) fail('not_found', 'team_id');
    run('DELETE FROM part_teams WHERE team_id = ?', teamId);
    run('DELETE FROM team_members WHERE team_id = ?', teamId);
    run('DELETE FROM teams WHERE id = ?', teamId);
  });
  return {};
}

function actionTeamMemberAdd(body) {
  const teamId = requireId(body, 'team_id');
  const userId = requireId(body, 'user_id');
  const added = tx(() => {
    if (!get('SELECT id FROM teams WHERE id = ?', teamId)) fail('not_found', 'team_id');
    if (!get('SELECT id FROM users WHERE id = ?', userId)) fail('not_found', 'user_id');
    const now = nowIso();
    const changes = Number(
      run('INSERT OR IGNORE INTO team_members (team_id, user_id, created_at) VALUES (?, ?, ?)', teamId, userId, now)
        .changes,
    );
    if (changes > 0) run('UPDATE teams SET updated_at = ? WHERE id = ?', now, teamId);
    return changes > 0;
  });
  return { team: loadTeam(teamId), added };
}

function actionTeamMemberRemove(body) {
  const teamId = requireId(body, 'team_id');
  const userId = requireId(body, 'user_id');
  const removed = tx(() => {
    if (!get('SELECT id FROM teams WHERE id = ?', teamId)) fail('not_found', 'team_id');
    if (!get('SELECT id FROM users WHERE id = ?', userId)) fail('not_found', 'user_id');
    const changes = Number(run('DELETE FROM team_members WHERE team_id = ? AND user_id = ?', teamId, userId).changes);
    if (changes > 0) {
      const now = nowIso();
      run('UPDATE teams SET leader_user_id = NULL WHERE id = ? AND leader_user_id = ?', teamId, userId);
      run('UPDATE teams SET updated_at = ? WHERE id = ?', now, teamId);
    }
    return changes > 0;
  });
  return { team: loadTeam(teamId), removed };
}

function actionAdminUsers() {
  return {
    departments: listDepartments(),
    users: listUserRows().map(toUserDetail),
  };
}

function actionDepartmentCreate(body) {
  const name = requireName(body);
  const id = tx(() => {
    if (get('SELECT id FROM departments WHERE name = ?', name)) fail('duplicate_name', 'name');
    const next = Number(get('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM departments').n);
    const now = nowIso();
    return Number(
      run('INSERT INTO departments (name, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?)', name, next, now, now)
        .lastInsertRowid,
    );
  });
  return { department: loadDepartment(id) };
}

function actionDepartmentUpdate(body) {
  const departmentId = requireId(body, 'department_id');
  const hasName = has(body, 'name');
  const name = hasName ? requireName(body) : null;
  const hasSort = has(body, 'sort_order');
  let sortOrder = null;
  if (hasSort) {
    const v = body.sort_order;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > MAX_INT) fail('validation_error', 'sort_order');
    sortOrder = v;
  }
  tx(() => {
    const dept = get('SELECT id, name, sort_order FROM departments WHERE id = ?', departmentId);
    if (!dept) fail('not_found', 'department_id');
    if (!hasName && !hasSort) return;
    if (hasName && get('SELECT id FROM departments WHERE name = ? AND id <> ?', name, departmentId)) {
      fail('duplicate_name', 'name');
    }
    run(
      'UPDATE departments SET name = ?, sort_order = ?, updated_at = ? WHERE id = ?',
      hasName ? name : dept.name,
      hasSort ? sortOrder : Number(dept.sort_order),
      nowIso(),
      departmentId,
    );
  });
  return { department: loadDepartment(departmentId) };
}

function actionDepartmentDelete(body) {
  const departmentId = requireId(body, 'department_id');
  tx(() => {
    if (!get('SELECT id FROM departments WHERE id = ?', departmentId)) fail('not_found', 'department_id');
    const userCount = Number(get('SELECT COUNT(*) AS c FROM users WHERE department_id = ?', departmentId).c);
    const teamCount = Number(get('SELECT COUNT(*) AS c FROM teams WHERE department_id = ?', departmentId).c);
    const projectCount = Number(get('SELECT COUNT(*) AS c FROM projects WHERE department_id = ?', departmentId).c);
    if (userCount > 0 || teamCount > 0 || projectCount > 0) {
      fail('department_not_empty', undefined, {
        user_count: userCount,
        team_count: teamCount,
        project_count: projectCount,
      });
    }
    run('DELETE FROM departments WHERE id = ?', departmentId);
  });
  return {};
}

function actionUserCreate(body) {
  const name = requireName(body);
  const departmentId = requireId(body, 'department_id');
  const pin = requirePinFormat(body, 'pin');
  const isAdmin = has(body, 'is_admin') ? requireFlag(body, 'is_admin') : 0;
  const flags = {};
  for (const f of PERMISSION_FLAGS) flags[f] = has(body, f) ? requireFlag(body, f) : 0;
  if (isAdmin === 1) for (const f of PERMISSION_FLAGS) flags[f] = 1;
  const pinHash = hashPin(pin);
  const id = tx(() => {
    if (!get('SELECT id FROM departments WHERE id = ?', departmentId)) fail('not_found', 'department_id');
    if (get('SELECT id FROM users WHERE name = ?', name)) fail('duplicate_name', 'name');
    const now = nowIso();
    return Number(
      run(
        `INSERT INTO users (name, department_id, pin_hash, is_admin,
           can_project_create, can_project_edit, can_project_delete,
           can_team_create, can_team_edit, can_team_delete, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        name,
        departmentId,
        pinHash,
        isAdmin,
        flags.can_project_create,
        flags.can_project_edit,
        flags.can_project_delete,
        flags.can_team_create,
        flags.can_team_edit,
        flags.can_team_delete,
        now,
        now,
      ).lastInsertRowid,
    );
  });
  return { user: toUserDetail(loadUserRow(id)) };
}

function actionUserUpdate(body, ctx) {
  const userId = requireId(body, 'user_id');
  const hasName = has(body, 'name');
  const name = hasName ? requireName(body) : null;
  const hasDept = has(body, 'department_id');
  const departmentId = hasDept ? requireId(body, 'department_id') : null;
  const hasPin = has(body, 'pin');
  const pin = hasPin ? requirePinFormat(body, 'pin') : null;
  const hasAdmin = has(body, 'is_admin');
  const isAdminInput = hasAdmin ? requireFlag(body, 'is_admin') : null;
  const flagInput = {};
  for (const f of PERMISSION_FLAGS) if (has(body, f)) flagInput[f] = requireFlag(body, f);
  const pinHash = hasPin ? hashPin(pin) : null;

  tx(() => {
    const cur = get(
      `SELECT id, name, department_id, is_admin, can_project_create, can_project_edit, can_project_delete,
         can_team_create, can_team_edit, can_team_delete FROM users WHERE id = ?`,
      userId,
    );
    if (!cur) fail('not_found', 'user_id');
    if (hasDept && !get('SELECT id FROM departments WHERE id = ?', departmentId)) fail('not_found', 'department_id');
    if (hasName && get('SELECT id FROM users WHERE name = ? AND id <> ?', name, userId)) fail('duplicate_name', 'name');
    const curAdmin = Number(cur.is_admin);
    const newAdmin = hasAdmin ? isAdminInput : curAdmin;
    if (curAdmin === 1 && newAdmin === 0 && countOtherAdmins(userId) === 0) fail('last_admin');

    const changed = hasName || hasDept || hasPin || hasAdmin || Object.keys(flagInput).length > 0;
    if (!changed) return;
    const flags = {};
    for (const f of PERMISSION_FLAGS) flags[f] = f in flagInput ? flagInput[f] : Number(cur[f]);
    if (newAdmin === 1) for (const f of PERMISSION_FLAGS) flags[f] = 1;
    run(
      `UPDATE users SET name = ?, department_id = ?, is_admin = ?,
         can_project_create = ?, can_project_edit = ?, can_project_delete = ?,
         can_team_create = ?, can_team_edit = ?, can_team_delete = ?, updated_at = ?
       WHERE id = ?`,
      hasName ? name : cur.name,
      hasDept ? departmentId : Number(cur.department_id),
      newAdmin,
      flags.can_project_create,
      flags.can_project_edit,
      flags.can_project_delete,
      flags.can_team_create,
      flags.can_team_edit,
      flags.can_team_delete,
      nowIso(),
      userId,
    );
    if (hasPin) {
      run('UPDATE users SET pin_hash = ? WHERE id = ?', pinHash, userId);
      run('DELETE FROM sessions WHERE user_id = ? AND token <> ?', userId, ctx.tokenHash);
    }
  });
  return { user: toUserDetail(loadUserRow(userId)) };
}

function actionUserDelete(body, ctx) {
  const userId = requireId(body, 'user_id');
  tx(() => {
    const cur = get('SELECT id, is_admin FROM users WHERE id = ?', userId);
    if (!cur) fail('not_found', 'user_id');
    if (userId === ctx.userId) fail('cannot_delete_self');
    if (Number(cur.is_admin) === 1 && countOtherAdmins(userId) === 0) fail('last_admin');
    const now = nowIso();
    const teamIds = all(
      'SELECT DISTINCT team_id AS id FROM team_members WHERE user_id = ? UNION SELECT id FROM teams WHERE leader_user_id = ?',
      userId,
      userId,
    ).map((r) => Number(r.id));
    run('DELETE FROM team_members WHERE user_id = ?', userId);
    run('UPDATE teams SET leader_user_id = NULL WHERE leader_user_id = ?', userId);
    for (const tid of teamIds) run('UPDATE teams SET updated_at = ? WHERE id = ?', now, tid);
    run('DELETE FROM sessions WHERE user_id = ?', userId);
    run('UPDATE projects SET created_by = NULL WHERE created_by = ?', userId);
    run('UPDATE part_teams SET updated_by = NULL WHERE updated_by = ?', userId);
    run('UPDATE feedbacks SET created_by = NULL WHERE created_by = ?', userId);
    run('DELETE FROM users WHERE id = ?', userId);
  });
  return {};
}

// ---------------------------------------------------------------------------
// 프로젝트 / 파트 / 흐름 연결 / 파트↔팀 action (5.4, 5.5)
// ---------------------------------------------------------------------------
function actionProjects(body, ctx) {
  const projects = all(
    `${PROJECT_SELECT} WHERE p.is_secret = 0 OR ? = 1 OR p.department_id = ?
    ORDER BY d.sort_order ASC, d.id ASC, p.sort_order ASC, p.id ASC`,
    Number(ctx.userRow.is_admin),
    Number(ctx.userRow.department_id),
  ).map(toProject);
  return { departments: listDepartmentBriefs(), projects };
}

function actionProjectDetail(body, ctx) {
  const projectId = requireQueryId(ctx, 'project_id');
  const project = loadVisibleProject(ctx, projectId);
  return {
    project: toProject(project),
    parts: all(`${PART_SELECT} WHERE project_id = ? ORDER BY sort_order ASC, id ASC`, projectId).map(toPart),
    edges: all(`${EDGE_SELECT} WHERE project_id = ? ORDER BY id ASC`, projectId).map(toEdge),
    part_teams: all(
      `${PART_TEAM_SELECT} WHERE part_id IN (SELECT id FROM parts WHERE project_id = ?) ORDER BY part_id ASC, created_at ASC, team_id ASC`,
      projectId,
    ).map(toPartTeam),
    teams: listTeamBriefs(),
    departments: listDepartmentBriefs(),
  };
}

function actionProjectCreate(body, ctx) {
  const departmentId = requireId(body, 'department_id');
  const name = requireName(body);
  const description = has(body, 'description') ? requireDescription(body) : '';
  const isSecret = has(body, 'is_secret') ? requireFlag(body, 'is_secret') : 0;
  const projectId = tx(() => {
    if (!get('SELECT id FROM departments WHERE id = ?', departmentId)) fail('not_found', 'department_id');
    // 비관리자가 타 부서에 비밀 프로젝트를 만들면 본인이 못 보는 상태가 되므로 금지
    if (isSecret === 1 && Number(ctx.userRow.is_admin) !== 1 && departmentId !== Number(ctx.userRow.department_id)) {
      fail('forbidden');
    }
    if (get('SELECT id FROM projects WHERE department_id = ? AND name = ?', departmentId, name)) {
      fail('duplicate_name', 'name');
    }
    const next = Number(
      get('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM projects WHERE department_id = ?', departmentId).n,
    );
    const now = nowIso();
    return Number(
      run(
        'INSERT INTO projects (department_id, name, description, is_secret, sort_order, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        departmentId,
        name,
        description,
        isSecret,
        next,
        ctx.userId,
        now,
        now,
      ).lastInsertRowid,
    );
  });
  return { project: toProject(loadProjectRow(projectId)) };
}

function actionProjectUpdate(body, ctx) {
  const projectId = requireId(body, 'project_id');
  const hasName = has(body, 'name');
  const name = hasName ? requireName(body) : null;
  const hasDescription = has(body, 'description');
  const description = hasDescription ? requireDescription(body) : null;
  const hasSecret = has(body, 'is_secret');
  const isSecret = hasSecret ? requireFlag(body, 'is_secret') : null;
  tx(() => {
    const project = loadVisibleProject(ctx, projectId);
    if (!hasName && !hasDescription && !hasSecret) return;
    const departmentId = Number(project.department_id);
    if (
      hasSecret &&
      isSecret === 1 &&
      Number(ctx.userRow.is_admin) !== 1 &&
      departmentId !== Number(ctx.userRow.department_id)
    ) {
      fail('forbidden');
    }
    if (hasName && get('SELECT id FROM projects WHERE department_id = ? AND name = ? AND id <> ?', departmentId, name, projectId)) {
      fail('duplicate_name', 'name');
    }
    run(
      'UPDATE projects SET name = ?, description = ?, is_secret = ?, updated_at = ? WHERE id = ?',
      hasName ? name : project.name,
      hasDescription ? description : project.description,
      hasSecret ? isSecret : Number(project.is_secret),
      nowIso(),
      projectId,
    );
  });
  return { project: toProject(loadProjectRow(projectId)) };
}

function actionProjectDelete(body, ctx) {
  const projectId = requireId(body, 'project_id');
  tx(() => {
    loadVisibleProject(ctx, projectId);
    run('DELETE FROM part_teams WHERE part_id IN (SELECT id FROM parts WHERE project_id = ?)', projectId);
    run('DELETE FROM part_edges WHERE project_id = ?', projectId);
    run('DELETE FROM parts WHERE project_id = ?', projectId);
    run('DELETE FROM projects WHERE id = ?', projectId);
  });
  return {};
}

function actionPartCreate(body, ctx) {
  const projectId = requireId(body, 'project_id');
  const name = requireName(body);
  const description = has(body, 'description') ? requireDescription(body) : '';
  const posX = has(body, 'pos_x') ? requirePos(body, 'pos_x') : 0;
  const posY = has(body, 'pos_y') ? requirePos(body, 'pos_y') : 0;
  const partId = tx(() => {
    loadVisibleProject(ctx, projectId);
    const next = Number(
      get('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM parts WHERE project_id = ?', projectId).n,
    );
    const now = nowIso();
    const id = Number(
      run(
        'INSERT INTO parts (project_id, name, description, pos_x, pos_y, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        projectId,
        name,
        description,
        posX,
        posY,
        next,
        now,
        now,
      ).lastInsertRowid,
    );
    touchProject(projectId, now);
    return id;
  });
  return { part: toPart(requirePartInProject(projectId, partId, 'part_id')) };
}

function actionPartUpdate(body, ctx) {
  const projectId = requireId(body, 'project_id');
  const partId = requireId(body, 'part_id');
  const hasName = has(body, 'name');
  const name = hasName ? requireName(body) : null;
  const hasDescription = has(body, 'description');
  const description = hasDescription ? requireDescription(body) : null;
  const hasPosX = has(body, 'pos_x');
  const posX = hasPosX ? requirePos(body, 'pos_x') : null;
  const hasPosY = has(body, 'pos_y');
  const posY = hasPosY ? requirePos(body, 'pos_y') : null;
  tx(() => {
    loadVisibleProject(ctx, projectId);
    const part = requirePartInProject(projectId, partId, 'part_id');
    const newName = hasName ? name : part.name;
    const newDescription = hasDescription ? description : part.description;
    const newPosX = hasPosX ? posX : Number(part.pos_x);
    const newPosY = hasPosY ? posY : Number(part.pos_y);
    // 실제로 바뀐 값이 없으면 쓰지 않는다(프로젝트 updated_at 도 그대로)
    if (
      newName === part.name &&
      newDescription === part.description &&
      newPosX === Number(part.pos_x) &&
      newPosY === Number(part.pos_y)
    ) {
      return;
    }
    const now = nowIso();
    run(
      'UPDATE parts SET name = ?, description = ?, pos_x = ?, pos_y = ?, updated_at = ? WHERE id = ?',
      newName,
      newDescription,
      newPosX,
      newPosY,
      now,
      partId,
    );
    touchProject(projectId, now);
  });
  return { part: toPart(requirePartInProject(projectId, partId, 'part_id')) };
}

function actionPartDelete(body, ctx) {
  const projectId = requireId(body, 'project_id');
  const partId = requireId(body, 'part_id');
  tx(() => {
    loadVisibleProject(ctx, projectId);
    requirePartInProject(projectId, partId, 'part_id');
    run('DELETE FROM part_teams WHERE part_id = ?', partId);
    run('DELETE FROM part_edges WHERE from_part_id = ? OR to_part_id = ?', partId, partId);
    run('DELETE FROM parts WHERE id = ?', partId);
    touchProject(projectId, nowIso());
  });
  return {};
}

function actionEdgeCreate(body, ctx) {
  const projectId = requireId(body, 'project_id');
  const fromPartId = requireId(body, 'from_part_id');
  const toPartId = requireId(body, 'to_part_id');
  const result = tx(() => {
    loadVisibleProject(ctx, projectId);
    requirePartInProject(projectId, fromPartId, 'from_part_id');
    requirePartInProject(projectId, toPartId, 'to_part_id');
    if (fromPartId === toPartId) fail('edge_cycle', 'to_part_id');
    const existing = get(`${EDGE_SELECT} WHERE from_part_id = ? AND to_part_id = ?`, fromPartId, toPartId);
    if (existing) return { edge: toEdge(existing), created: false };
    if (edgeWouldCreateCycle(projectId, fromPartId, toPartId)) fail('edge_cycle', 'to_part_id');
    const now = nowIso();
    const edgeId = Number(
      run(
        'INSERT INTO part_edges (project_id, from_part_id, to_part_id, created_at) VALUES (?, ?, ?, ?)',
        projectId,
        fromPartId,
        toPartId,
        now,
      ).lastInsertRowid,
    );
    touchProject(projectId, now);
    return { edge: toEdge(get(`${EDGE_SELECT} WHERE id = ?`, edgeId)), created: true };
  });
  return result;
}

function actionEdgeDelete(body, ctx) {
  const projectId = requireId(body, 'project_id');
  const edgeId = requireId(body, 'edge_id');
  tx(() => {
    loadVisibleProject(ctx, projectId);
    if (!get('SELECT id FROM part_edges WHERE id = ? AND project_id = ?', edgeId, projectId)) fail('not_found', 'edge_id');
    run('DELETE FROM part_edges WHERE id = ?', edgeId);
    touchProject(projectId, nowIso());
  });
  return {};
}

function actionPartTeamAdd(body, ctx) {
  const projectId = requireId(body, 'project_id');
  const partId = requireId(body, 'part_id');
  const teamId = requireId(body, 'team_id');
  const added = tx(() => {
    loadVisibleProject(ctx, projectId);
    requirePartInProject(projectId, partId, 'part_id');
    requireTeamExists(teamId);
    const now = nowIso();
    const changes = Number(
      run(
        "INSERT OR IGNORE INTO part_teams (part_id, team_id, status, updated_by, updated_at, created_at) VALUES (?, ?, 'not_started', ?, ?, ?)",
        partId,
        teamId,
        ctx.userId,
        now,
        now,
      ).changes,
    );
    if (changes > 0) touchProject(projectId, now);
    return changes > 0;
  });
  return { part_team: toPartTeam(loadPartTeamRow(partId, teamId)), added };
}

function actionPartTeamRemove(body, ctx) {
  const projectId = requireId(body, 'project_id');
  const partId = requireId(body, 'part_id');
  const teamId = requireId(body, 'team_id');
  const removed = tx(() => {
    loadVisibleProject(ctx, projectId);
    requirePartInProject(projectId, partId, 'part_id');
    requireTeamExists(teamId);
    const changes = Number(run('DELETE FROM part_teams WHERE part_id = ? AND team_id = ?', partId, teamId).changes);
    if (changes > 0) touchProject(projectId, nowIso());
    return changes > 0;
  });
  return { removed };
}

function actionPartTeamMove(body, ctx) {
  const projectId = requireId(body, 'project_id');
  const fromPartId = requireId(body, 'from_part_id');
  const toPartId = requireId(body, 'to_part_id');
  const teamId = requireId(body, 'team_id');
  if (fromPartId === toPartId) fail('validation_error', 'to_part_id');
  const merged = tx(() => {
    loadVisibleProject(ctx, projectId);
    requirePartInProject(projectId, fromPartId, 'from_part_id');
    requirePartInProject(projectId, toPartId, 'to_part_id');
    requireTeamExists(teamId);
    if (!loadPartTeamRow(fromPartId, teamId)) fail('not_found', 'team_id');
    let isMerged;
    if (loadPartTeamRow(toPartId, teamId)) {
      // 대상 파트에 이미 같은 팀이 있으면 원본만 정리하고 대상 행(상태 포함)은 유지
      run('DELETE FROM part_teams WHERE part_id = ? AND team_id = ?', fromPartId, teamId);
      isMerged = true;
    } else {
      // 원본 행의 status·updated_by·updated_at·created_at 을 그대로 보존하고 파트만 옮긴다
      run('UPDATE part_teams SET part_id = ? WHERE part_id = ? AND team_id = ?', toPartId, fromPartId, teamId);
      isMerged = false;
    }
    touchProject(projectId, nowIso());
    return isMerged;
  });
  return { part_team: toPartTeam(loadPartTeamRow(toPartId, teamId)), merged };
}

function actionPartTeamStatus(body, ctx) {
  const projectId = requireId(body, 'project_id');
  const partId = requireId(body, 'part_id');
  const teamId = requireId(body, 'team_id');
  const status = requireStatus(body);
  tx(() => {
    // 비밀모드 판정이 팀장 판정보다 먼저
    loadVisibleProject(ctx, projectId);
    requirePartInProject(projectId, partId, 'part_id');
    if (!loadPartTeamRow(partId, teamId)) fail('not_found', 'team_id');
    // 팀장 또는 관리자만 상태 변경 가능 (can_project_edit 보유 여부와 무관)
    const team = get('SELECT leader_user_id FROM teams WHERE id = ?', teamId);
    const isLeader = team && team.leader_user_id !== null && Number(team.leader_user_id) === ctx.userId;
    if (Number(ctx.userRow.is_admin) !== 1 && !isLeader) fail('forbidden');
    const now = nowIso();
    run(
      'UPDATE part_teams SET status = ?, updated_by = ?, updated_at = ? WHERE part_id = ? AND team_id = ?',
      status,
      ctx.userId,
      now,
      partId,
      teamId,
    );
    touchProject(projectId, now);
  });
  return { part_team: toPartTeam(loadPartTeamRow(partId, teamId)) };
}

// ---------------------------------------------------------------------------
// 개선 요청·오류 신고 action
// ---------------------------------------------------------------------------
function actionFeedbacks() {
  return { feedbacks: all(`${FEEDBACK_SELECT} ORDER BY id DESC`).map(toFeedback) };
}

// ① 검증 → ② (제목이 비면) Gemini 제목 생성, 트랜잭션 밖 → ③ INSERT·재조회 → ④ 커밋 뒤 웹훅
async function actionFeedbackCreate(body, ctx) {
  let title = has(body, 'title') ? requireFeedbackTitle(body) : '';
  const content = requireFeedbackContent(body);
  if (title === '') title = await generateFeedbackTitle(content);
  const row = tx(() => {
    // 제목 생성 대기 중 작성자가 삭제됐으면 created_by 는 NULL 로 저장
    const author = get('SELECT id FROM users WHERE id = ?', ctx.userId);
    const now = nowIso();
    const id = Number(
      run(
        'INSERT INTO feedbacks (title, content, status, ai_note, commit_sha, created_by, created_by_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        title,
        content,
        'open',
        '',
        '',
        author ? ctx.userId : null,
        ctx.userRow.name,
        now,
        now,
      ).lastInsertRowid,
    );
    return get(`${FEEDBACK_SELECT} WHERE id = ?`, id);
  });
  sendFeedbackWebhook('feedback_created', Number(row.id));
  return { feedback: toFeedback(row) };
}

// 관리자: 모든 글 / 비관리자: 본인 글이면서 in_progress·done 이 아닐 때만
function actionFeedbackDelete(body, ctx) {
  const feedbackId = requireId(body, 'feedback_id');
  tx(() => {
    const cur = get('SELECT id, status, created_by FROM feedbacks WHERE id = ?', feedbackId);
    if (!cur) fail('not_found', 'feedback_id');
    if (Number(ctx.userRow.is_admin) !== 1) {
      const isOwner = cur.created_by !== null && Number(cur.created_by) === ctx.userId;
      if (!isOwner || cur.status === 'in_progress' || cur.status === 'done') fail('forbidden');
    }
    run('DELETE FROM feedbacks WHERE id = ?', feedbackId);
  });
  return {};
}

// 생략한 ai_note·commit_sha·title 은 기존 값 유지. 새 상태가 open 이면 커밋 뒤 웹훅 발신
function actionFeedbackUpdateStatus(body) {
  const feedbackId = requireId(body, 'feedback_id');
  const status = requireFeedbackStatus(body);
  const hasNote = has(body, 'ai_note');
  const aiNote = hasNote ? requireFeedbackNote(body) : null;
  const hasSha = has(body, 'commit_sha');
  const commitSha = hasSha ? requireCommitSha(body) : null;
  const hasTitle = has(body, 'title');
  const title = hasTitle ? requireFeedbackTitle(body) : null;
  const row = tx(() => {
    const cur = get(`${FEEDBACK_SELECT} WHERE id = ?`, feedbackId);
    if (!cur) fail('not_found', 'feedback_id');
    run(
      'UPDATE feedbacks SET title = ?, status = ?, ai_note = ?, commit_sha = ?, updated_at = ? WHERE id = ?',
      hasTitle ? title : cur.title,
      status,
      hasNote ? aiNote : cur.ai_note,
      hasSha ? commitSha : cur.commit_sha,
      nowIso(),
      feedbackId,
    );
    return get(`${FEEDBACK_SELECT} WHERE id = ?`, feedbackId);
  });
  if (status === 'open') sendFeedbackWebhook('feedback_reopened', feedbackId);
  return { feedback: toFeedback(row) };
}

// action 정의: 36개 (index.php와 동일 이름·메서드·권한)
// auth: 'public' | 'login', perm: 판정할 사용자 플래그(없으면 로그인만)
const ACTIONS = {
  'login_users': { method: 'GET', auth: 'public', handler: actionLoginUsers },
  'login': { method: 'POST', auth: 'public', handler: actionLogin },
  'logout': { method: 'POST', auth: 'public', handler: actionLogout },
  'me': { method: 'GET', auth: 'login', handler: actionMe },
  'change_pin': { method: 'POST', auth: 'login', handler: actionChangePin },
  'board': { method: 'GET', auth: 'login', handler: actionBoard },
  'team_create': { method: 'POST', auth: 'login', perm: 'can_team_create', handler: actionTeamCreate },
  'team_update': { method: 'POST', auth: 'login', perm: 'can_team_edit', handler: actionTeamUpdate },
  'team_delete': { method: 'POST', auth: 'login', perm: 'can_team_delete', handler: actionTeamDelete },
  'team_member_add': { method: 'POST', auth: 'login', perm: 'can_team_edit', handler: actionTeamMemberAdd },
  'team_member_remove': { method: 'POST', auth: 'login', perm: 'can_team_edit', handler: actionTeamMemberRemove },
  'admin_users': { method: 'GET', auth: 'login', perm: 'is_admin', handler: actionAdminUsers },
  'department_create': { method: 'POST', auth: 'login', perm: 'is_admin', handler: actionDepartmentCreate },
  'department_update': { method: 'POST', auth: 'login', perm: 'is_admin', handler: actionDepartmentUpdate },
  'department_delete': { method: 'POST', auth: 'login', perm: 'is_admin', handler: actionDepartmentDelete },
  'user_create': { method: 'POST', auth: 'login', perm: 'is_admin', handler: actionUserCreate },
  'user_update': { method: 'POST', auth: 'login', perm: 'is_admin', handler: actionUserUpdate },
  'user_delete': { method: 'POST', auth: 'login', perm: 'is_admin', handler: actionUserDelete },
  'projects': { method: 'GET', auth: 'login', handler: actionProjects },
  'project_detail': { method: 'GET', auth: 'login', handler: actionProjectDetail },
  'project_create': { method: 'POST', auth: 'login', perm: 'can_project_create', handler: actionProjectCreate },
  'project_update': { method: 'POST', auth: 'login', perm: 'can_project_edit', handler: actionProjectUpdate },
  'project_delete': { method: 'POST', auth: 'login', perm: 'can_project_delete', handler: actionProjectDelete },
  'part_create': { method: 'POST', auth: 'login', perm: 'can_project_edit', handler: actionPartCreate },
  'part_update': { method: 'POST', auth: 'login', perm: 'can_project_edit', handler: actionPartUpdate },
  'part_delete': { method: 'POST', auth: 'login', perm: 'can_project_edit', handler: actionPartDelete },
  'edge_create': { method: 'POST', auth: 'login', perm: 'can_project_edit', handler: actionEdgeCreate },
  'edge_delete': { method: 'POST', auth: 'login', perm: 'can_project_edit', handler: actionEdgeDelete },
  'part_team_add': { method: 'POST', auth: 'login', perm: 'can_project_edit', handler: actionPartTeamAdd },
  'part_team_remove': { method: 'POST', auth: 'login', perm: 'can_project_edit', handler: actionPartTeamRemove },
  'part_team_move': { method: 'POST', auth: 'login', perm: 'can_project_edit', handler: actionPartTeamMove },
  'part_team_status': { method: 'POST', auth: 'login', handler: actionPartTeamStatus },
  'feedbacks': { method: 'GET', auth: 'login', handler: actionFeedbacks },
  'feedback_create': { method: 'POST', auth: 'login', handler: actionFeedbackCreate },
  'feedback_delete': { method: 'POST', auth: 'login', handler: actionFeedbackDelete },
  'feedback_update_status': { method: 'POST', auth: 'login', perm: 'is_admin', handler: actionFeedbackUpdateStatus },
};

// X-Webhook-Token 이 일치하면 세션 없이 관리자 권한으로 통과하는 action (index.php와 동일).
// 토큰 경로의 ctx 에는 사용자 정보가 없으므로 이 목록의 핸들러는 ctx.userRow·ctx.userId 를 쓰면 안 된다.
const WEBHOOK_TOKEN_ACTIONS = ['feedbacks', 'feedback_update_status'];

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------
function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  res.end(body);
}

// 본문을 끝까지 읽되 1 MiB 초과분은 버린다(초과 여부만 표시)
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let overflow = false;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        overflow = true;
        chunks.length = 0;
      } else if (!overflow) {
        chunks.push(chunk);
      }
    });
    req.on('end', () => resolve(overflow ? null : Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const JSON_WS_RE = /^[ \t\n\r]*$/;
const utf8Decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function parseJsonObject(buf) {
  if (buf === null) fail('invalid_json');
  let text;
  try {
    text = utf8Decoder.decode(buf);
  } catch {
    fail('invalid_json');
  }
  if (JSON_WS_RE.test(text)) return {};
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    fail('invalid_json');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) fail('invalid_json');
  return parsed;
}

async function handleRequest(req, res) {
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  if (url.pathname !== '/api/index.php' && url.pathname !== '/api/') {
    req.resume();
    return sendJson(res, 404, errorPayload('not_found'));
  }
  // ① action 존재
  const actionName = url.searchParams.get('action');
  const def = actionName !== null && Object.hasOwn(ACTIONS, actionName) ? ACTIONS[actionName] : null;
  if (!def) fail('unknown_action');
  // ② 메서드
  if (req.method !== def.method) fail('method_not_allowed');
  // ③ POST 바디 형식
  let body = {};
  if (def.method === 'POST') {
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    if (!contentType.startsWith('application/json')) fail('invalid_json');
    body = parseJsonObject(await readBody(req));
  }
  // ④ 인증 ⑤ 권한
  let ctx = null;
  if (def.auth !== 'public') {
    if (WEBHOOK_TOKEN_ACTIONS.includes(actionName) && webhookTokenMatches(req)) {
      ctx = { tokenHash: null, userRow: null, userId: null, viaWebhookToken: true };
    } else {
      // 토큰 불일치·누락은 기존 세션 쿠키 인증으로 폴백
      ctx = loadSession(req);
      if (!ctx) fail('unauthorized');
      if (def.perm && Number(ctx.userRow[def.perm]) !== 1) fail('forbidden');
    }
    ctx.query = url.searchParams; // GET 쿼리 파라미터 (requireQueryId)
  }
  // ⑥~⑧ 필드 검증·참조·충돌은 핸들러 내부
  const result = await def.handler(body, ctx, res, req);
  return sendJson(res, 200, { ok: true, ...result });
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((e) => {
    if (!(e instanceof ApiError)) console.error('[dev-server] error:', e);
    if (!res.headersSent) {
      req.resume();
      if (e instanceof ApiError) {
        sendJson(res, e.status, errorPayload(e.code, e.field, e.details));
      } else {
        res.removeHeader('Set-Cookie');
        sendJson(res, 500, errorPayload('server_error'));
      }
    } else {
      res.end();
    }
  });
});

server.listen(PORT, HOST, () => {
  const { port } = server.address();
  console.log(`[dev-server] listening on http://${HOST}:${port}`);
});

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  server.close();
  try {
    db.close();
  } catch {
    // 이미 닫힌 경우 무시
  }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
