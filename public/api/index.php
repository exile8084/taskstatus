<?php
// taskstatus 운영 API (Synology DS214play, 32비트 PHP 7.4 호환).
// 로컬 개발 서버(dev-server.mjs)와 계약(.team/02_TASKS.md 2~4장)을 100% 동일하게 유지해야 한다.
// PHP 8 전용 문법·함수 사용 금지.

ini_set('display_errors', '0');
error_reporting(E_ALL);

define('TS_SESSION_COOKIE', 'taskstatus_session');
define('TS_SESSION_TTL_SECONDS', 2592000); // 30일
define('TS_PBKDF2_ITERATIONS', 60000);
define('TS_MAX_BODY_BYTES', 1048576); // 1 MiB
define('TS_MAX_LOGIN_PIN_LENGTH', 32);
// 존재하지 않는 사용자 로그인 시에도 해시 계산 시간을 맞추기 위한 더미 해시(3.1 테스트 벡터)
define('TS_DUMMY_PIN_HASH', 'pbkdf2_sha256$60000$dGFza3N0YXR1cy1zYWx0IQ==$tuz23KBg3HIHcyWA7vjrXWWmcxKkL6IYy3odnsDuMU4=');

$GLOBALS['TS_PERMISSION_FLAGS'] = array(
    'can_project_create',
    'can_project_edit',
    'can_project_delete',
    'can_team_create',
    'can_team_edit',
    'can_team_delete',
);

// 4.2 오류 코드 표 (code => [HTTP, message]) — dev-server.mjs와 글자 그대로 동일
$GLOBALS['TS_ERRORS'] = array(
    'invalid_json' => array(400, '요청 형식이 올바르지 않습니다.'),
    'validation_error' => array(400, '입력값이 올바르지 않습니다.'),
    'invalid_pin' => array(400, 'PIN은 4~6자리 숫자여야 합니다.'),
    'wrong_current_pin' => array(400, '현재 PIN이 일치하지 않습니다.'),
    'leader_not_member' => array(400, '팀장은 팀 구성원 중에서만 지정할 수 있습니다.'),
    'unauthorized' => array(401, '로그인이 필요합니다.'),
    'invalid_credentials' => array(401, '이름 또는 PIN이 올바르지 않습니다.'),
    'forbidden' => array(403, '권한이 없습니다.'),
    'unknown_action' => array(404, '알 수 없는 요청입니다.'),
    'not_found' => array(404, '대상을 찾을 수 없습니다.'),
    'method_not_allowed' => array(405, '허용되지 않는 요청 방식입니다.'),
    'duplicate_name' => array(409, '같은 이름이 이미 있습니다.'),
    'department_not_empty' => array(409, '소속 사용자나 팀이 있어 삭제할 수 없습니다.'),
    'last_admin' => array(409, '마지막 관리자는 삭제하거나 관리자 권한을 해제할 수 없습니다.'),
    'cannot_delete_self' => array(409, '자기 자신은 삭제할 수 없습니다.'),
    'server_error' => array(500, '서버 오류가 발생했습니다.'),
);

// 2.2 DDL — dev-server.mjs와 동일 문자열
define('TS_SCHEMA_SQL', <<<'SQL'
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
SQL
);

// ---------------------------------------------------------------------------
// 공통 유틸
// ---------------------------------------------------------------------------
class TsApiError extends Exception
{
    public $errorCode;
    public $httpStatus;
    public $field;
    public $details;

    public function __construct($code, $field = null, $details = null)
    {
        parent::__construct($code);
        $this->errorCode = $code;
        $this->httpStatus = $GLOBALS['TS_ERRORS'][$code][0];
        $this->field = $field;
        $this->details = $details;
    }
}

function ts_fail($code, $field = null, $details = null)
{
    throw new TsApiError($code, $field, $details);
}

function ts_now()
{
    return gmdate('Y-m-d\TH:i:s\Z');
}

function ts_code_point_length($s)
{
    $n = preg_match_all('/./us', $s);
    return $n === false ? -1 : $n;
}

function ts_error_payload($code, $field = null, $details = null)
{
    $error = array('code' => $code, 'message' => $GLOBALS['TS_ERRORS'][$code][1]);
    if ($field !== null) {
        $error['field'] = $field;
    }
    if ($details !== null) {
        $error['details'] = $details;
    }
    return array('ok' => false, 'error' => $error);
}

function ts_send_json($status, $payload)
{
    if (!headers_sent()) {
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
    }
    $json = json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if ($json === false) {
        if (!headers_sent()) {
            http_response_code(500);
        }
        $json = json_encode(ts_error_payload('server_error'), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }
    echo $json;
}

function ts_is_https()
{
    if (!empty($_SERVER['HTTPS']) && strtolower((string)$_SERVER['HTTPS']) !== 'off') {
        return true;
    }
    return isset($_SERVER['HTTP_X_FORWARDED_PROTO']) && $_SERVER['HTTP_X_FORWARDED_PROTO'] === 'https';
}

// ---------------------------------------------------------------------------
// PIN 해시 (3.1)
// ---------------------------------------------------------------------------
function ts_hash_pin($pin)
{
    $salt = random_bytes(16);
    $dk = hash_pbkdf2('sha256', $pin, $salt, TS_PBKDF2_ITERATIONS, 32, true);
    return 'pbkdf2_sha256$' . TS_PBKDF2_ITERATIONS . '$' . base64_encode($salt) . '$' . base64_encode($dk);
}

function ts_verify_pin($pin, $stored)
{
    if (!is_string($pin) || !is_string($stored)) {
        return false;
    }
    $parts = explode('$', $stored);
    if (count($parts) !== 4 || $parts[0] !== 'pbkdf2_sha256') {
        return false;
    }
    if (!preg_match('/^[1-9][0-9]{0,7}$/', $parts[1])) {
        return false;
    }
    $iterations = (int)$parts[1];
    $salt = base64_decode($parts[2], true);
    $expected = base64_decode($parts[3], true);
    if ($salt === false || $expected === false || $salt === '' || $expected === '') {
        return false;
    }
    $dk = hash_pbkdf2('sha256', $pin, $salt, $iterations, strlen($expected), true);
    return strlen($dk) === strlen($expected) && hash_equals($expected, $dk);
}

// ---------------------------------------------------------------------------
// DB
// ---------------------------------------------------------------------------
function ts_db_path()
{
    $env = getenv('TASKSTATUS_DB');
    if (is_string($env) && $env !== '') {
        return $env;
    }
    $dir = __DIR__ . '/data';
    if (!is_dir($dir)) {
        @mkdir($dir, 0775, true);
    }
    return $dir . '/taskstatus.sqlite';
}

function ts_db()
{
    static $pdo = null;
    if ($pdo === null) {
        $pdo = new PDO('sqlite:' . ts_db_path());
        $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
        $pdo->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
        $pdo->exec('PRAGMA foreign_keys = ON;');
        $pdo->exec('PRAGMA busy_timeout = 5000;');
        $pdo->exec(TS_SCHEMA_SQL);
        ts_seed_if_empty($pdo);
    }
    return $pdo;
}

function ts_query($sql, $params = array())
{
    $st = ts_db()->prepare($sql);
    foreach (array_values($params) as $i => $v) {
        if ($v === null) {
            $st->bindValue($i + 1, null, PDO::PARAM_NULL);
        } elseif (is_int($v)) {
            $st->bindValue($i + 1, $v, PDO::PARAM_INT);
        } else {
            $st->bindValue($i + 1, (string)$v, PDO::PARAM_STR);
        }
    }
    $st->execute();
    return $st;
}

function ts_all($sql, $params = array())
{
    return ts_query($sql, $params)->fetchAll();
}

function ts_get($sql, $params = array())
{
    $row = ts_query($sql, $params)->fetch();
    return $row === false ? null : $row;
}

// 변경된 행 수 반환
function ts_run($sql, $params = array())
{
    return (int)ts_query($sql, $params)->rowCount();
}

function ts_last_id()
{
    return (int)ts_db()->lastInsertId();
}

// 모든 쓰기는 BEGIN IMMEDIATE … COMMIT (오류 시 ROLLBACK)
function ts_tx($fn, $pdo = null)
{
    if ($pdo === null) {
        $pdo = ts_db();
    }
    $pdo->exec('BEGIN IMMEDIATE');
    try {
        $result = $fn();
        $pdo->exec('COMMIT');
        return $result;
    } catch (Throwable $e) {
        try {
            $pdo->exec('ROLLBACK');
        } catch (Throwable $ignored) {
            // 이미 롤백된 경우 무시
        }
        throw $e;
    }
}

// 2.4 초기 시드 (사용자 0명일 때만, 멱등)
function ts_seed_if_empty($pdo)
{
    $count = (int)$pdo->query('SELECT COUNT(*) AS c FROM users')->fetchColumn();
    if ($count > 0) {
        return;
    }
    $pinHash = ts_hash_pin('0000');
    ts_tx(function () use ($pdo, $pinHash) {
        if ((int)$pdo->query('SELECT COUNT(*) AS c FROM users')->fetchColumn() > 0) {
            return;
        }
        $now = ts_now();
        $st = $pdo->prepare('SELECT id FROM departments WHERE name = ?');
        $st->execute(array('관리부'));
        $dept = $st->fetch();
        if ($dept !== false) {
            $deptId = (int)$dept['id'];
        } else {
            $st = $pdo->prepare('INSERT INTO departments (name, sort_order, created_at, updated_at) VALUES (?, 1, ?, ?)');
            $st->execute(array('관리부', $now, $now));
            $deptId = (int)$pdo->lastInsertId();
        }
        $st = $pdo->prepare(
            'INSERT INTO users (name, department_id, pin_hash, is_admin,
               can_project_create, can_project_edit, can_project_delete,
               can_team_create, can_team_edit, can_team_delete, created_at, updated_at)
             VALUES (?, ?, ?, 1, 1, 1, 1, 1, 1, 1, ?, ?)'
        );
        $st->bindValue(1, '관리자', PDO::PARAM_STR);
        $st->bindValue(2, $deptId, PDO::PARAM_INT);
        $st->bindValue(3, $pinHash, PDO::PARAM_STR);
        $st->bindValue(4, $now, PDO::PARAM_STR);
        $st->bindValue(5, $now, PDO::PARAM_STR);
        $st->execute();
    }, $pdo);
}

// ---------------------------------------------------------------------------
// 조회 / 직렬화 (4.3)
// ---------------------------------------------------------------------------
define('TS_DEPARTMENT_SELECT', 'SELECT d.id, d.name, d.sort_order,
  (SELECT COUNT(*) FROM users u WHERE u.department_id = d.id) AS user_count,
  (SELECT COUNT(*) FROM teams t WHERE t.department_id = d.id) AS team_count,
  d.created_at, d.updated_at
  FROM departments d');

define('TS_USER_SELECT', 'SELECT u.id, u.name, u.department_id, d.name AS department_name, u.is_admin,
  u.can_project_create, u.can_project_edit, u.can_project_delete,
  u.can_team_create, u.can_team_edit, u.can_team_delete,
  u.created_at, u.updated_at
  FROM users u JOIN departments d ON d.id = u.department_id');

define('TS_USER_ORDER', ' ORDER BY d.sort_order ASC, d.id ASC, u.name ASC, u.id ASC');

function ts_to_department($r)
{
    return array(
        'id' => (int)$r['id'],
        'name' => (string)$r['name'],
        'sort_order' => (int)$r['sort_order'],
        'user_count' => (int)$r['user_count'],
        'team_count' => (int)$r['team_count'],
        'created_at' => (string)$r['created_at'],
        'updated_at' => (string)$r['updated_at'],
    );
}

function ts_to_department_brief($r)
{
    return array('id' => (int)$r['id'], 'name' => (string)$r['name'], 'sort_order' => (int)$r['sort_order']);
}

function ts_to_user_summary($r)
{
    return array(
        'id' => (int)$r['id'],
        'name' => (string)$r['name'],
        'department_id' => (int)$r['department_id'],
        'department_name' => (string)$r['department_name'],
    );
}

function ts_to_user_detail($r)
{
    $u = ts_to_user_summary($r);
    $u['is_admin'] = (bool)(int)$r['is_admin'];
    foreach ($GLOBALS['TS_PERMISSION_FLAGS'] as $f) {
        $u[$f] = (bool)(int)$r[$f];
    }
    $u['created_at'] = (string)$r['created_at'];
    $u['updated_at'] = (string)$r['updated_at'];
    return $u;
}

function ts_to_team($r, $memberIds)
{
    return array(
        'id' => (int)$r['id'],
        'department_id' => (int)$r['department_id'],
        'name' => (string)$r['name'],
        'leader_user_id' => $r['leader_user_id'] === null ? null : (int)$r['leader_user_id'],
        'sort_order' => (int)$r['sort_order'],
        'member_ids' => array_values($memberIds),
        'created_at' => (string)$r['created_at'],
        'updated_at' => (string)$r['updated_at'],
    );
}

function ts_list_departments()
{
    return array_map('ts_to_department', ts_all(TS_DEPARTMENT_SELECT . ' ORDER BY d.sort_order ASC, d.id ASC'));
}

function ts_load_department($id)
{
    $r = ts_get(TS_DEPARTMENT_SELECT . ' WHERE d.id = ?', array($id));
    return $r === null ? null : ts_to_department($r);
}

function ts_load_user_row($id)
{
    return ts_get(TS_USER_SELECT . ' WHERE u.id = ?', array($id));
}

function ts_list_user_rows()
{
    return ts_all(TS_USER_SELECT . TS_USER_ORDER);
}

function ts_list_teams()
{
    $rows = ts_all('SELECT t.id, t.department_id, t.name, t.leader_user_id, t.sort_order, t.created_at, t.updated_at
      FROM teams t JOIN departments d ON d.id = t.department_id
      ORDER BY d.sort_order ASC, d.id ASC, t.sort_order ASC, t.id ASC');
    $members = array();
    foreach (ts_all('SELECT team_id, user_id FROM team_members ORDER BY created_at ASC, user_id ASC') as $m) {
        $tid = (int)$m['team_id'];
        if (!isset($members[$tid])) {
            $members[$tid] = array();
        }
        $members[$tid][] = (int)$m['user_id'];
    }
    $teams = array();
    foreach ($rows as $r) {
        $tid = (int)$r['id'];
        $teams[] = ts_to_team($r, isset($members[$tid]) ? $members[$tid] : array());
    }
    return $teams;
}

function ts_load_team($id)
{
    $r = ts_get('SELECT id, department_id, name, leader_user_id, sort_order, created_at, updated_at FROM teams WHERE id = ?', array($id));
    if ($r === null) {
        return null;
    }
    $memberIds = array();
    foreach (ts_all('SELECT user_id FROM team_members WHERE team_id = ? ORDER BY created_at ASC, user_id ASC', array($id)) as $m) {
        $memberIds[] = (int)$m['user_id'];
    }
    return ts_to_team($r, $memberIds);
}

function ts_count_other_admins($userId)
{
    $r = ts_get('SELECT COUNT(*) AS c FROM users WHERE is_admin = 1 AND id <> ?', array($userId));
    return (int)$r['c'];
}

// ---------------------------------------------------------------------------
// 입력 검증 (4.1, 2.3)
// ---------------------------------------------------------------------------
function ts_has($body, $key)
{
    return array_key_exists($key, $body) && $body[$key] !== null;
}

function ts_is_id($v)
{
    return is_int($v) && $v > 0 && $v <= 2147483647;
}

function ts_require_id($body, $field)
{
    $v = array_key_exists($field, $body) ? $body[$field] : null;
    if (!ts_is_id($v)) {
        ts_fail('validation_error', $field);
    }
    return $v;
}

function ts_require_name($body, $field = 'name')
{
    $v = array_key_exists($field, $body) ? $body[$field] : null;
    if (!is_string($v)) {
        ts_fail('validation_error', $field);
    }
    $t = trim($v);
    $len = ts_code_point_length($t);
    if ($len < 1 || $len > 50) {
        ts_fail('validation_error', $field);
    }
    return $t;
}

function ts_require_flag($body, $field)
{
    $v = array_key_exists($field, $body) ? $body[$field] : null;
    if ($v === true || $v === 1) {
        return 1;
    }
    if ($v === false || $v === 0) {
        return 0;
    }
    ts_fail('validation_error', $field);
}

function ts_require_pin_format($body, $field)
{
    $v = array_key_exists($field, $body) ? $body[$field] : null;
    if (!is_string($v) || !preg_match('/^[0-9]{4,6}$/D', $v)) {
        ts_fail('invalid_pin', $field);
    }
    return $v;
}

function ts_require_login_pin($body, $field)
{
    $v = array_key_exists($field, $body) ? $body[$field] : null;
    if (!is_string($v)) {
        ts_fail('validation_error', $field);
    }
    $len = ts_code_point_length($v);
    if ($len < 0 || $len > TS_MAX_LOGIN_PIN_LENGTH) {
        ts_fail('validation_error', $field);
    }
    return $v;
}

// ---------------------------------------------------------------------------
// 세션 / 쿠키 (3.2, 3.3)
// ---------------------------------------------------------------------------
function ts_cookie_token_hash()
{
    if (!isset($_COOKIE[TS_SESSION_COOKIE]) || !is_string($_COOKIE[TS_SESSION_COOKIE])) {
        return null;
    }
    $token = $_COOKIE[TS_SESSION_COOKIE];
    if (!preg_match('/^[0-9a-f]{64}$/D', $token)) {
        return null;
    }
    return hash('sha256', $token);
}

function ts_load_session()
{
    $tokenHash = ts_cookie_token_hash();
    if ($tokenHash === null) {
        return null;
    }
    $s = ts_get('SELECT user_id, expires_at FROM sessions WHERE token = ?', array($tokenHash));
    if ($s === null) {
        return null;
    }
    if (strcmp((string)$s['expires_at'], ts_now()) <= 0) {
        ts_run('DELETE FROM sessions WHERE token = ?', array($tokenHash));
        return null;
    }
    $userRow = ts_load_user_row((int)$s['user_id']);
    if ($userRow === null) {
        return null;
    }
    return array('tokenHash' => $tokenHash, 'userRow' => $userRow, 'userId' => (int)$userRow['id']);
}

function ts_cookie_options($expires)
{
    return array(
        'expires' => $expires,
        'path' => '/',
        'secure' => ts_is_https(),
        'httponly' => true,
        'samesite' => 'Lax',
    );
}

function ts_set_session_cookie($token)
{
    setcookie(TS_SESSION_COOKIE, $token, ts_cookie_options(time() + TS_SESSION_TTL_SECONDS));
}

function ts_clear_session_cookie()
{
    setcookie(TS_SESSION_COOKIE, '', ts_cookie_options(time() - 3600));
}

// ---------------------------------------------------------------------------
// Action 핸들러 (4.4, 4.5)
// ---------------------------------------------------------------------------
function ts_action_login_users($body, $ctx)
{
    $departments = array_map('ts_to_department_brief', ts_all('SELECT id, name, sort_order FROM departments ORDER BY sort_order ASC, id ASC'));
    $users = array_map('ts_to_user_summary', ts_list_user_rows());
    return array('departments' => $departments, 'users' => $users);
}

function ts_action_login($body, $ctx)
{
    $userId = ts_require_id($body, 'user_id');
    $pin = ts_require_login_pin($body, 'pin');
    $row = ts_get('SELECT pin_hash FROM users WHERE id = ?', array($userId));
    $ok = ts_verify_pin($pin, $row !== null ? (string)$row['pin_hash'] : TS_DUMMY_PIN_HASH);
    if ($row === null || !$ok) {
        ts_fail('invalid_credentials');
    }
    $token = bin2hex(random_bytes(32));
    $tokenHash = hash('sha256', $token);
    ts_tx(function () use ($userId, $tokenHash) {
        if (ts_get('SELECT id FROM users WHERE id = ?', array($userId)) === null) {
            ts_fail('invalid_credentials');
        }
        $now = ts_now();
        ts_run('DELETE FROM sessions WHERE expires_at <= ?', array($now));
        ts_run(
            'INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
            array($tokenHash, $userId, gmdate('Y-m-d\TH:i:s\Z', time() + TS_SESSION_TTL_SECONDS), $now)
        );
    });
    ts_set_session_cookie($token);
    return array('user' => ts_to_user_detail(ts_load_user_row($userId)));
}

function ts_action_logout($body, $ctx)
{
    $tokenHash = ts_cookie_token_hash();
    if ($tokenHash !== null) {
        ts_tx(function () use ($tokenHash) {
            ts_run('DELETE FROM sessions WHERE token = ?', array($tokenHash));
        });
    }
    ts_clear_session_cookie();
    return array();
}

function ts_action_me($body, $ctx)
{
    return array('user' => ts_to_user_detail($ctx['userRow']));
}

function ts_action_change_pin($body, $ctx)
{
    $currentPin = ts_require_login_pin($body, 'current_pin');
    $newPin = ts_require_pin_format($body, 'new_pin');
    $row = ts_get('SELECT pin_hash FROM users WHERE id = ?', array($ctx['userId']));
    if ($row === null || !ts_verify_pin($currentPin, (string)$row['pin_hash'])) {
        ts_fail('wrong_current_pin', 'current_pin');
    }
    $newHash = ts_hash_pin($newPin);
    ts_tx(function () use ($ctx, $newHash) {
        ts_run('UPDATE users SET pin_hash = ?, updated_at = ? WHERE id = ?', array($newHash, ts_now(), $ctx['userId']));
        ts_run('DELETE FROM sessions WHERE user_id = ? AND token <> ?', array($ctx['userId'], $ctx['tokenHash']));
    });
    return array();
}

function ts_action_board($body, $ctx)
{
    return array(
        'departments' => ts_list_departments(),
        'users' => array_map('ts_to_user_summary', ts_list_user_rows()),
        'teams' => ts_list_teams(),
    );
}

function ts_action_team_create($body, $ctx)
{
    $departmentId = ts_require_id($body, 'department_id');
    $name = ts_require_name($body);
    $teamId = ts_tx(function () use ($departmentId, $name) {
        if (ts_get('SELECT id FROM departments WHERE id = ?', array($departmentId)) === null) {
            ts_fail('not_found', 'department_id');
        }
        if (ts_get('SELECT id FROM teams WHERE department_id = ? AND name = ?', array($departmentId, $name)) !== null) {
            ts_fail('duplicate_name', 'name');
        }
        $r = ts_get('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM teams WHERE department_id = ?', array($departmentId));
        $now = ts_now();
        ts_run(
            'INSERT INTO teams (department_id, name, leader_user_id, sort_order, created_at, updated_at) VALUES (?, ?, NULL, ?, ?, ?)',
            array($departmentId, $name, (int)$r['n'], $now, $now)
        );
        return ts_last_id();
    });
    return array('team' => ts_load_team($teamId));
}

function ts_action_team_update($body, $ctx)
{
    $teamId = ts_require_id($body, 'team_id');
    $hasName = ts_has($body, 'name');
    $name = $hasName ? ts_require_name($body) : null;
    $hasLeader = array_key_exists('leader_user_id', $body);
    $leaderId = null;
    if ($hasLeader && $body['leader_user_id'] !== null) {
        $leaderId = ts_require_id($body, 'leader_user_id');
    }
    ts_tx(function () use ($teamId, $hasName, $name, $hasLeader, $leaderId) {
        $team = ts_get('SELECT id, department_id, name, leader_user_id FROM teams WHERE id = ?', array($teamId));
        if ($team === null) {
            ts_fail('not_found', 'team_id');
        }
        if (!$hasName && !$hasLeader) {
            return;
        }
        if ($hasLeader && $leaderId !== null) {
            if (ts_get('SELECT user_id FROM team_members WHERE team_id = ? AND user_id = ?', array($teamId, $leaderId)) === null) {
                ts_fail('leader_not_member', 'leader_user_id');
            }
        }
        if ($hasName && ts_get('SELECT id FROM teams WHERE department_id = ? AND name = ? AND id <> ?', array((int)$team['department_id'], $name, $teamId)) !== null) {
            ts_fail('duplicate_name', 'name');
        }
        $newName = $hasName ? $name : (string)$team['name'];
        if ($hasLeader) {
            $newLeader = $leaderId;
        } else {
            $newLeader = $team['leader_user_id'] === null ? null : (int)$team['leader_user_id'];
        }
        ts_run('UPDATE teams SET name = ?, leader_user_id = ?, updated_at = ? WHERE id = ?', array($newName, $newLeader, ts_now(), $teamId));
    });
    return array('team' => ts_load_team($teamId));
}

function ts_action_team_delete($body, $ctx)
{
    $teamId = ts_require_id($body, 'team_id');
    ts_tx(function () use ($teamId) {
        if (ts_get('SELECT id FROM teams WHERE id = ?', array($teamId)) === null) {
            ts_fail('not_found', 'team_id');
        }
        ts_run('DELETE FROM team_members WHERE team_id = ?', array($teamId));
        ts_run('DELETE FROM teams WHERE id = ?', array($teamId));
    });
    return array();
}

function ts_action_team_member_add($body, $ctx)
{
    $teamId = ts_require_id($body, 'team_id');
    $userId = ts_require_id($body, 'user_id');
    $added = ts_tx(function () use ($teamId, $userId) {
        if (ts_get('SELECT id FROM teams WHERE id = ?', array($teamId)) === null) {
            ts_fail('not_found', 'team_id');
        }
        if (ts_get('SELECT id FROM users WHERE id = ?', array($userId)) === null) {
            ts_fail('not_found', 'user_id');
        }
        $now = ts_now();
        $changes = ts_run('INSERT OR IGNORE INTO team_members (team_id, user_id, created_at) VALUES (?, ?, ?)', array($teamId, $userId, $now));
        if ($changes > 0) {
            ts_run('UPDATE teams SET updated_at = ? WHERE id = ?', array($now, $teamId));
        }
        return $changes > 0;
    });
    return array('team' => ts_load_team($teamId), 'added' => $added);
}

function ts_action_team_member_remove($body, $ctx)
{
    $teamId = ts_require_id($body, 'team_id');
    $userId = ts_require_id($body, 'user_id');
    $removed = ts_tx(function () use ($teamId, $userId) {
        if (ts_get('SELECT id FROM teams WHERE id = ?', array($teamId)) === null) {
            ts_fail('not_found', 'team_id');
        }
        if (ts_get('SELECT id FROM users WHERE id = ?', array($userId)) === null) {
            ts_fail('not_found', 'user_id');
        }
        $changes = ts_run('DELETE FROM team_members WHERE team_id = ? AND user_id = ?', array($teamId, $userId));
        if ($changes > 0) {
            ts_run('UPDATE teams SET leader_user_id = NULL WHERE id = ? AND leader_user_id = ?', array($teamId, $userId));
            ts_run('UPDATE teams SET updated_at = ? WHERE id = ?', array(ts_now(), $teamId));
        }
        return $changes > 0;
    });
    return array('team' => ts_load_team($teamId), 'removed' => $removed);
}

function ts_action_admin_users($body, $ctx)
{
    return array(
        'departments' => ts_list_departments(),
        'users' => array_map('ts_to_user_detail', ts_list_user_rows()),
    );
}

function ts_action_department_create($body, $ctx)
{
    $name = ts_require_name($body);
    $id = ts_tx(function () use ($name) {
        if (ts_get('SELECT id FROM departments WHERE name = ?', array($name)) !== null) {
            ts_fail('duplicate_name', 'name');
        }
        $r = ts_get('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM departments');
        $now = ts_now();
        ts_run('INSERT INTO departments (name, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?)', array($name, (int)$r['n'], $now, $now));
        return ts_last_id();
    });
    return array('department' => ts_load_department($id));
}

function ts_action_department_update($body, $ctx)
{
    $departmentId = ts_require_id($body, 'department_id');
    $hasName = ts_has($body, 'name');
    $name = $hasName ? ts_require_name($body) : null;
    $hasSort = ts_has($body, 'sort_order');
    $sortOrder = null;
    if ($hasSort) {
        $v = $body['sort_order'];
        if (!is_int($v) || $v < 0 || $v > 2147483647) {
            ts_fail('validation_error', 'sort_order');
        }
        $sortOrder = $v;
    }
    ts_tx(function () use ($departmentId, $hasName, $name, $hasSort, $sortOrder) {
        $dept = ts_get('SELECT id, name, sort_order FROM departments WHERE id = ?', array($departmentId));
        if ($dept === null) {
            ts_fail('not_found', 'department_id');
        }
        if (!$hasName && !$hasSort) {
            return;
        }
        if ($hasName && ts_get('SELECT id FROM departments WHERE name = ? AND id <> ?', array($name, $departmentId)) !== null) {
            ts_fail('duplicate_name', 'name');
        }
        ts_run(
            'UPDATE departments SET name = ?, sort_order = ?, updated_at = ? WHERE id = ?',
            array(
                $hasName ? $name : (string)$dept['name'],
                $hasSort ? $sortOrder : (int)$dept['sort_order'],
                ts_now(),
                $departmentId,
            )
        );
    });
    return array('department' => ts_load_department($departmentId));
}

function ts_action_department_delete($body, $ctx)
{
    $departmentId = ts_require_id($body, 'department_id');
    ts_tx(function () use ($departmentId) {
        if (ts_get('SELECT id FROM departments WHERE id = ?', array($departmentId)) === null) {
            ts_fail('not_found', 'department_id');
        }
        $u = ts_get('SELECT COUNT(*) AS c FROM users WHERE department_id = ?', array($departmentId));
        $t = ts_get('SELECT COUNT(*) AS c FROM teams WHERE department_id = ?', array($departmentId));
        $userCount = (int)$u['c'];
        $teamCount = (int)$t['c'];
        if ($userCount > 0 || $teamCount > 0) {
            ts_fail('department_not_empty', null, array('user_count' => $userCount, 'team_count' => $teamCount));
        }
        ts_run('DELETE FROM departments WHERE id = ?', array($departmentId));
    });
    return array();
}

function ts_action_user_create($body, $ctx)
{
    $flagNames = $GLOBALS['TS_PERMISSION_FLAGS'];
    $name = ts_require_name($body);
    $departmentId = ts_require_id($body, 'department_id');
    $pin = ts_require_pin_format($body, 'pin');
    $isAdmin = ts_has($body, 'is_admin') ? ts_require_flag($body, 'is_admin') : 0;
    $flags = array();
    foreach ($flagNames as $f) {
        $flags[$f] = ts_has($body, $f) ? ts_require_flag($body, $f) : 0;
    }
    if ($isAdmin === 1) {
        foreach ($flagNames as $f) {
            $flags[$f] = 1;
        }
    }
    $pinHash = ts_hash_pin($pin);
    $id = ts_tx(function () use ($name, $departmentId, $pinHash, $isAdmin, $flags) {
        if (ts_get('SELECT id FROM departments WHERE id = ?', array($departmentId)) === null) {
            ts_fail('not_found', 'department_id');
        }
        if (ts_get('SELECT id FROM users WHERE name = ?', array($name)) !== null) {
            ts_fail('duplicate_name', 'name');
        }
        $now = ts_now();
        ts_run(
            'INSERT INTO users (name, department_id, pin_hash, is_admin,
               can_project_create, can_project_edit, can_project_delete,
               can_team_create, can_team_edit, can_team_delete, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            array(
                $name,
                $departmentId,
                $pinHash,
                $isAdmin,
                $flags['can_project_create'],
                $flags['can_project_edit'],
                $flags['can_project_delete'],
                $flags['can_team_create'],
                $flags['can_team_edit'],
                $flags['can_team_delete'],
                $now,
                $now,
            )
        );
        return ts_last_id();
    });
    return array('user' => ts_to_user_detail(ts_load_user_row($id)));
}

function ts_action_user_update($body, $ctx)
{
    $flagNames = $GLOBALS['TS_PERMISSION_FLAGS'];
    $userId = ts_require_id($body, 'user_id');
    $hasName = ts_has($body, 'name');
    $name = $hasName ? ts_require_name($body) : null;
    $hasDept = ts_has($body, 'department_id');
    $departmentId = $hasDept ? ts_require_id($body, 'department_id') : null;
    $hasPin = ts_has($body, 'pin');
    $pin = $hasPin ? ts_require_pin_format($body, 'pin') : null;
    $hasAdmin = ts_has($body, 'is_admin');
    $isAdminInput = $hasAdmin ? ts_require_flag($body, 'is_admin') : null;
    $flagInput = array();
    foreach ($flagNames as $f) {
        if (ts_has($body, $f)) {
            $flagInput[$f] = ts_require_flag($body, $f);
        }
    }
    $pinHash = $hasPin ? ts_hash_pin($pin) : null;

    ts_tx(function () use ($ctx, $flagNames, $userId, $hasName, $name, $hasDept, $departmentId, $hasPin, $pinHash, $hasAdmin, $isAdminInput, $flagInput) {
        $cur = ts_get(
            'SELECT id, name, department_id, is_admin, can_project_create, can_project_edit, can_project_delete,
               can_team_create, can_team_edit, can_team_delete FROM users WHERE id = ?',
            array($userId)
        );
        if ($cur === null) {
            ts_fail('not_found', 'user_id');
        }
        if ($hasDept && ts_get('SELECT id FROM departments WHERE id = ?', array($departmentId)) === null) {
            ts_fail('not_found', 'department_id');
        }
        if ($hasName && ts_get('SELECT id FROM users WHERE name = ? AND id <> ?', array($name, $userId)) !== null) {
            ts_fail('duplicate_name', 'name');
        }
        $curAdmin = (int)$cur['is_admin'];
        $newAdmin = $hasAdmin ? $isAdminInput : $curAdmin;
        if ($curAdmin === 1 && $newAdmin === 0 && ts_count_other_admins($userId) === 0) {
            ts_fail('last_admin');
        }

        $changed = $hasName || $hasDept || $hasPin || $hasAdmin || count($flagInput) > 0;
        if (!$changed) {
            return;
        }
        $flags = array();
        foreach ($flagNames as $f) {
            $flags[$f] = array_key_exists($f, $flagInput) ? $flagInput[$f] : (int)$cur[$f];
        }
        if ($newAdmin === 1) {
            foreach ($flagNames as $f) {
                $flags[$f] = 1;
            }
        }
        ts_run(
            'UPDATE users SET name = ?, department_id = ?, is_admin = ?,
               can_project_create = ?, can_project_edit = ?, can_project_delete = ?,
               can_team_create = ?, can_team_edit = ?, can_team_delete = ?, updated_at = ?
             WHERE id = ?',
            array(
                $hasName ? $name : (string)$cur['name'],
                $hasDept ? $departmentId : (int)$cur['department_id'],
                $newAdmin,
                $flags['can_project_create'],
                $flags['can_project_edit'],
                $flags['can_project_delete'],
                $flags['can_team_create'],
                $flags['can_team_edit'],
                $flags['can_team_delete'],
                ts_now(),
                $userId,
            )
        );
        if ($hasPin) {
            ts_run('UPDATE users SET pin_hash = ? WHERE id = ?', array($pinHash, $userId));
            ts_run('DELETE FROM sessions WHERE user_id = ? AND token <> ?', array($userId, $ctx['tokenHash']));
        }
    });
    return array('user' => ts_to_user_detail(ts_load_user_row($userId)));
}

function ts_action_user_delete($body, $ctx)
{
    $userId = ts_require_id($body, 'user_id');
    ts_tx(function () use ($ctx, $userId) {
        $cur = ts_get('SELECT id, is_admin FROM users WHERE id = ?', array($userId));
        if ($cur === null) {
            ts_fail('not_found', 'user_id');
        }
        if ($userId === $ctx['userId']) {
            ts_fail('cannot_delete_self');
        }
        if ((int)$cur['is_admin'] === 1 && ts_count_other_admins($userId) === 0) {
            ts_fail('last_admin');
        }
        $now = ts_now();
        $teamIds = array();
        foreach (ts_all(
            'SELECT DISTINCT team_id AS id FROM team_members WHERE user_id = ? UNION SELECT id FROM teams WHERE leader_user_id = ?',
            array($userId, $userId)
        ) as $r) {
            $teamIds[] = (int)$r['id'];
        }
        ts_run('DELETE FROM team_members WHERE user_id = ?', array($userId));
        ts_run('UPDATE teams SET leader_user_id = NULL WHERE leader_user_id = ?', array($userId));
        foreach ($teamIds as $tid) {
            ts_run('UPDATE teams SET updated_at = ? WHERE id = ?', array($now, $tid));
        }
        ts_run('DELETE FROM sessions WHERE user_id = ?', array($userId));
        ts_run('DELETE FROM users WHERE id = ?', array($userId));
    });
    return array();
}

// action 정의: 18개 (dev-server.mjs와 동일 이름·메서드·권한)
// auth: 'public' | 'login', perm: 판정할 사용자 플래그(없으면 로그인만)
$GLOBALS['TS_ACTIONS'] = array(
    'login_users' => array('method' => 'GET', 'auth' => 'public', 'perm' => null, 'handler' => 'ts_action_login_users'),
    'login' => array('method' => 'POST', 'auth' => 'public', 'perm' => null, 'handler' => 'ts_action_login'),
    'logout' => array('method' => 'POST', 'auth' => 'public', 'perm' => null, 'handler' => 'ts_action_logout'),
    'me' => array('method' => 'GET', 'auth' => 'login', 'perm' => null, 'handler' => 'ts_action_me'),
    'change_pin' => array('method' => 'POST', 'auth' => 'login', 'perm' => null, 'handler' => 'ts_action_change_pin'),
    'board' => array('method' => 'GET', 'auth' => 'login', 'perm' => null, 'handler' => 'ts_action_board'),
    'team_create' => array('method' => 'POST', 'auth' => 'login', 'perm' => 'can_team_create', 'handler' => 'ts_action_team_create'),
    'team_update' => array('method' => 'POST', 'auth' => 'login', 'perm' => 'can_team_edit', 'handler' => 'ts_action_team_update'),
    'team_delete' => array('method' => 'POST', 'auth' => 'login', 'perm' => 'can_team_delete', 'handler' => 'ts_action_team_delete'),
    'team_member_add' => array('method' => 'POST', 'auth' => 'login', 'perm' => 'can_team_edit', 'handler' => 'ts_action_team_member_add'),
    'team_member_remove' => array('method' => 'POST', 'auth' => 'login', 'perm' => 'can_team_edit', 'handler' => 'ts_action_team_member_remove'),
    'admin_users' => array('method' => 'GET', 'auth' => 'login', 'perm' => 'is_admin', 'handler' => 'ts_action_admin_users'),
    'department_create' => array('method' => 'POST', 'auth' => 'login', 'perm' => 'is_admin', 'handler' => 'ts_action_department_create'),
    'department_update' => array('method' => 'POST', 'auth' => 'login', 'perm' => 'is_admin', 'handler' => 'ts_action_department_update'),
    'department_delete' => array('method' => 'POST', 'auth' => 'login', 'perm' => 'is_admin', 'handler' => 'ts_action_department_delete'),
    'user_create' => array('method' => 'POST', 'auth' => 'login', 'perm' => 'is_admin', 'handler' => 'ts_action_user_create'),
    'user_update' => array('method' => 'POST', 'auth' => 'login', 'perm' => 'is_admin', 'handler' => 'ts_action_user_update'),
    'user_delete' => array('method' => 'POST', 'auth' => 'login', 'perm' => 'is_admin', 'handler' => 'ts_action_user_delete'),
);

// ---------------------------------------------------------------------------
// 요청 처리
// ---------------------------------------------------------------------------
function ts_parse_json_object()
{
    $contentType = '';
    if (isset($_SERVER['CONTENT_TYPE'])) {
        $contentType = (string)$_SERVER['CONTENT_TYPE'];
    } elseif (isset($_SERVER['HTTP_CONTENT_TYPE'])) {
        $contentType = (string)$_SERVER['HTTP_CONTENT_TYPE'];
    }
    if (strpos(strtolower($contentType), 'application/json') !== 0) {
        ts_fail('invalid_json');
    }
    if (isset($_SERVER['CONTENT_LENGTH']) && (int)$_SERVER['CONTENT_LENGTH'] > TS_MAX_BODY_BYTES) {
        ts_fail('invalid_json');
    }
    $raw = file_get_contents('php://input', false, null, 0, TS_MAX_BODY_BYTES + 1);
    if ($raw === false) {
        ts_fail('invalid_json');
    }
    if (strlen($raw) > TS_MAX_BODY_BYTES) {
        ts_fail('invalid_json');
    }
    $trimmed = trim($raw, " \t\n\r");
    if ($trimmed === '') {
        return array();
    }
    // json_decode(..., true)는 {}와 []를 모두 빈 배열로 만들므로 첫 문자로 객체 여부를 확인
    if ($trimmed[0] !== '{') {
        ts_fail('invalid_json');
    }
    $decoded = json_decode($raw, true);
    if (!is_array($decoded) || json_last_error() !== JSON_ERROR_NONE) {
        ts_fail('invalid_json');
    }
    return $decoded;
}

function ts_handle_request()
{
    // ① action 존재
    $actionName = isset($_GET['action']) && is_string($_GET['action']) ? $_GET['action'] : null;
    if ($actionName === null || !array_key_exists($actionName, $GLOBALS['TS_ACTIONS'])) {
        ts_fail('unknown_action');
    }
    $def = $GLOBALS['TS_ACTIONS'][$actionName];
    // ② 메서드
    $method = isset($_SERVER['REQUEST_METHOD']) ? (string)$_SERVER['REQUEST_METHOD'] : 'GET';
    if ($method !== $def['method']) {
        ts_fail('method_not_allowed');
    }
    // ③ POST 바디 형식
    $body = array();
    if ($def['method'] === 'POST') {
        $body = ts_parse_json_object();
    }
    // ④ 인증 ⑤ 권한
    $ctx = null;
    if ($def['auth'] !== 'public') {
        $ctx = ts_load_session();
        if ($ctx === null) {
            ts_fail('unauthorized');
        }
        if ($def['perm'] !== null && (int)$ctx['userRow'][$def['perm']] !== 1) {
            ts_fail('forbidden');
        }
    }
    // ⑥~⑧ 필드 검증·참조·충돌은 핸들러 내부
    $handler = $def['handler'];
    $result = $handler($body, $ctx);
    ts_send_json(200, array_merge(array('ok' => true), $result));
}

function ts_handle_throwable($e)
{
    if ($e instanceof TsApiError) {
        ts_send_json($e->httpStatus, ts_error_payload($e->errorCode, $e->field, $e->details));
        return;
    }
    error_log('[taskstatus] ' . get_class($e) . ': ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
    if (!headers_sent()) {
        header_remove('Set-Cookie');
    }
    ts_send_json(500, ts_error_payload('server_error'));
}

set_error_handler(function ($severity, $message, $file, $line) {
    if (!(error_reporting() & $severity)) {
        return false;
    }
    if ($severity === E_DEPRECATED || $severity === E_USER_DEPRECATED) {
        return false;
    }
    throw new ErrorException($message, 0, $severity, $file, $line);
});

set_exception_handler('ts_handle_throwable');

register_shutdown_function(function () {
    $err = error_get_last();
    if ($err !== null && in_array($err['type'], array(E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR), true)) {
        if (!headers_sent()) {
            http_response_code(500);
            header('Content-Type: application/json; charset=utf-8');
            header('Cache-Control: no-store');
            header_remove('Set-Cookie');
        }
        echo json_encode(ts_error_payload('server_error'), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }
});

try {
    ts_handle_request();
} catch (Throwable $e) {
    ts_handle_throwable($e);
}
