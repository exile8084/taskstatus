// 1차 배포본(커밋 9e887cc~cdfde6f)의 SCHEMA_SQL 사본. 기존 5개 테이블 DDL 불변·무손실 확장 검증용.
export const SCHEMA_V1_SQL = `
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
