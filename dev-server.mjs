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
  'method_not_allowed': [405, '허용되지 않는 요청 방식입니다.'],
  'duplicate_name': [409, '같은 이름이 이미 있습니다.'],
  'department_not_empty': [409, '소속 사용자나 팀이 있어 삭제할 수 없습니다.'],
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
  return { user: toUserDetail(ctx.userRow) };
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
    if (userCount > 0 || teamCount > 0) {
      fail('department_not_empty', undefined, { user_count: userCount, team_count: teamCount });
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
    run('DELETE FROM users WHERE id = ?', userId);
  });
  return {};
}

// action 정의: 18개 (index.php와 동일 이름·메서드·권한)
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
};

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
    ctx = loadSession(req);
    if (!ctx) fail('unauthorized');
    if (def.perm && Number(ctx.userRow[def.perm]) !== 1) fail('forbidden');
  }
  // ⑥~⑧ 필드 검증·참조·충돌은 핸들러 내부
  const result = def.handler(body, ctx, res, req);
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
